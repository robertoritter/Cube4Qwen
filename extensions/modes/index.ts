// Shift+Tab cycles modes (normal → plan → skills); /mode picks one from a list.
// The active mode is a section of the system prompt, so changing it costs one small
// prompt patch instead of a full cache miss. Tools never change, which keeps the cache too.

import { homedir } from "node:os";
import { Type } from "typebox";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext, BeforeAgentStartEvent } from "@earendil-works/pi-coding-agent";
import { projectRoot } from "../instructions/select.ts";
import { readableRoots, skillRoots } from "../shared/readable.ts";
import { agentDir } from "../server/config.ts";
import { loadServers, setModeModel } from "../server/servers.ts";
import { setCurrentMode } from "../shared/mode.ts";
import { looksLarge } from "./large.ts";
import { allModes, hasPlan, type Mode, modeName, modeSection, nextMode, planBlocks } from "./modes.ts";
import { inspectSkill, reviewText } from "./review.ts";
import { findSkills, isProjectSkill, parseSkill, type Skill, skillDirs } from "./skills.ts";
import { approvalState, approvalsPath, approveSkill, isBundled } from "./trust.ts";
import { doneMarkers, extractSteps, markDone, openStepsReminder, planSection, planWidget, type Step } from "./plan.ts";

function textOf(message: unknown): string {
  const m = message as { role?: string; content?: unknown };
  if (m?.role !== "assistant" || !Array.isArray(m.content)) return "";
  return m.content
    .map((c: { type?: string; text?: string }) => (c?.type === "text" ? (c.text ?? "") : ""))
    .join("\n");
}

const BUNDLED_SKILLS = fileURLToPath(new URL("../../skills", import.meta.url));

export default function modes(pi: ExtensionAPI): void {
  let list: Mode[] = allModes([]);
  let current: Mode = { kind: "normal" };

  function show(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    ctx.ui.setStatus(
      "mode",
      current.kind === "normal" ? undefined : `⏵⏵ ${modeName(current)} mode (shift+tab to change)`,
    );
  }

  // The model in use before a mode with its own model took over; restored when leaving it.
  let baseModel: { provider: string; id: string } | undefined;

  const USE = "Use this skill";
  // Skill folders refused in this session: Shift+Tab passes over them, /mode <name> asks again.
  const declined = new Set<string>();

  /**
   * Before a skill's text reaches the model, the user reviews what is in its folder.
   * Approved once per content: any change to the folder asks again.
   */
  async function reviewed(skill: Skill, ctx: ExtensionContext): Promise<boolean> {
    if (isBundled(skill.dir, BUNDLED_SKILLS)) return true;
    const report = inspectSkill(skill.dir);
    const file = approvalsPath(agentDir());
    const state = approvalState(file, skill.dir, report);
    if (state !== "approved") {
      if (!ctx.hasUI) {
        readableRoots().delete(skill.dir);
        return false;
      }
      const root = projectRoot(ctx.cwd, homedir());
      const answer = await ctx.ui.select(reviewText(skill, report, state, root), [USE, "Do not use it"]);
      if (answer !== USE) {
        readableRoots().delete(skill.dir);
        declined.add(skill.dir);
        return false;
      }
      approveSkill(file, skill.dir, skill.name, report);
      declined.delete(skill.dir);
    }
    // Use the text that was just checked, not the one read when the session started.
    if (report.skillMd !== undefined) skill.body = parseSkill(report.skillMd).body;
    // A review that cannot be remembered (report.complete false) still covers this session.
    readableRoots().add(skill.dir);
    return true;
  }

  /**
   * A project's skills come with the repository, so they stay out of Shift+Tab until the
   * user has reviewed them with /mode <name>, and leave it again when their files change.
   */
  function hidden(skill: Skill, ctx: ExtensionContext): boolean {
    if (!isProjectSkill(skill.dir, projectRoot(ctx.cwd, homedir()), homedir())) return false;
    return approvalState(approvalsPath(agentDir()), skill.dir, inspectSkill(skill.dir)) !== "approved";
  }

  /**
   * The skill to use for a name. A skill replaces one of the same name from a less specific
   * folder (in the end, one that ships with Castaway) only once the user has approved it;
   * until then the hidden one keeps working.
   */
  async function pick(first: Skill, ctx: ExtensionContext, cycling: boolean): Promise<Skill | undefined> {
    // One message for the whole outcome: Pi shows only the latest notification.
    let refused: Skill | undefined;
    for (let skill: Skill | undefined = first; skill; skill = skill.next) {
      // Shift+Tab never asks twice, nor about a project's skills; /mode <name> asks again
      // unless there is another skill of that name to fall back on.
      const pass = cycling ? declined.has(skill.dir) || hidden(skill, ctx) : declined.has(skill.dir) && skill.next !== undefined;
      if (pass) continue;
      if (!(await reviewed(skill, ctx))) {
        if (ctx.hasUI) refused = skill; // with a UI, only a refusal ends a review
        continue;
      }
      if (ctx.hasUI && refused) {
        ctx.ui.notify(`The "${skill.name}" in ${refused.dir} was not activated. Using the one from ${skill.dir}.`, "info");
      } else if (ctx.hasUI && skill !== first) {
        ctx.ui.notify(`Using the "${skill.name}" from ${skill.dir}.`, "info");
      }
      return skill;
    }
    if (refused) ctx.ui.notify(`"${refused.name}" was not activated.`, "info");
    return undefined;
  }

  /** False when the mode is a skill the user did not approve; the mode then stays as it was. */
  async function switchTo(mode: Mode, ctx: ExtensionContext, cycling = false): Promise<boolean> {
    if (mode.kind === "skill") {
      const skill = await pick(mode.skill, ctx, cycling);
      if (!skill) return false;
      mode = { kind: "skill", skill };
    }
    current = mode;
    show(ctx);
    const wanted = loadServers(agentDir())?.modeModels[modeName(mode)];
    let target: { provider: string; id: string } | undefined;
    if (wanted) {
      const slash = wanted.indexOf("/");
      target = { provider: wanted.slice(0, slash), id: wanted.slice(slash + 1) };
      if (!baseModel && ctx.model) baseModel = { provider: ctx.model.provider, id: ctx.model.id };
    } else if (baseModel) {
      target = baseModel;
      baseModel = undefined;
    }
    if (!target || (ctx.model?.provider === target.provider && ctx.model.id === target.id)) return true;
    const model = ctx.modelRegistry.find(target.provider, target.id);
    if (!model) {
      if (ctx.hasUI) ctx.ui.notify(`The model for ${modeName(mode)} mode (${target.provider}/${target.id}) is not available.`, "warning");
      return true;
    }
    await pi.setModel(model);
    if (ctx.hasUI) ctx.ui.notify(`${modeName(mode)} mode: using ${target.id}`, "info");
    return true;
  }

  pi.on("session_start", (_event, ctx) => {
    const agentDir = process.env.CASTAWAY_AGENT_DIR ?? join(homedir(), ".castaway");
    const root = projectRoot(ctx.cwd, homedir());
    const dirs = skillDirs(root, homedir(), agentDir, BUNDLED_SKILLS);
    const skills = findSkills(dirs);
    // Pi's own project folder is included because CASTAWAY_SKILLS=1 lets Pi load it.
    for (const dir of [...dirs, join(root, ".pi", "skills")]) skillRoots().add(dir);
    list = allModes(skills);
    // The model may read a skill's own files (templates, references) without asking,
    // but only for skills that ship with Castaway or that the user has approved.
    const approvals = approvalsPath(agentDir);
    for (const first of skills) {
      for (let skill: Skill | undefined = first; skill; skill = skill.next) {
        const trusted = isBundled(skill.dir, BUNDLED_SKILLS) || approvalState(approvals, skill.dir, inspectSkill(skill.dir)) === "approved";
        if (trusted) readableRoots().add(skill.dir);
        else readableRoots().delete(skill.dir);
      }
    }
    show(ctx);
    const waiting = skills.filter((skill) => hidden(skill, ctx)).map((skill) => skill.name);
    if (waiting.length > 0 && ctx.hasUI) {
      ctx.ui.notify(
        `This project comes with skills that are not in Shift+Tab until you review them: ${waiting.join(", ")}. Review one with /mode <name>.`,
        "info",
      );
    }
  });

  // The plan being executed, if any (see plan.ts).
  let plan: Step[] | undefined;
  let planText = "";

  function showPlan(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    ctx.ui.setWidget("plan", plan && plan.length > 0 ? planWidget(plan) : undefined);
  }

  // Plan suggested for big requests: asked once per request, before any edit.
  let suggestPlan = process.env.CASTAWAY_NO_PLAN_SUGGESTION !== "1";
  const PLAN_FIRST = "Plan first";
  const NO_PLAN = "Go ahead without a plan";
  const NEVER = "Do not suggest this again in this session";

  pi.on("before_agent_start", (event, ctx) => {
    const large = suggestPlan && ctx.hasUI && current.kind === "normal" && !plan && event.messageType === "user" && looksLarge(event.prompt);
    if (!large) return sections(event, ctx);
    return (async () => {
      const answer = await ctx.ui.select("This looks like a large request. Plan it before changing files?", [PLAN_FIRST, NO_PLAN, NEVER]);
      if (answer === PLAN_FIRST) await switchTo({ kind: "plan" }, ctx);
      else if (answer === NEVER) suggestPlan = false;
      return sections(event, ctx);
    })();
  });

  function sections(event: BeforeAgentStartEvent, ctx: ExtensionContext): undefined {
    if (event.messageType === "user") remindedOpenSteps = false;
    setCurrentMode(modeName(current));
    const text = modeSection(current);
    if (text) event.systemPromptOptions.sections.mode = text;
    else delete event.systemPromptOptions.sections.mode;
    // A finished plan is cleared when the user asks for something new.
    if (plan && plan.every((s) => s.done)) {
      plan = undefined;
      showPlan(ctx);
    }
    if (plan) event.systemPromptOptions.sections.plan = planSection(plan);
    else delete event.systemPromptOptions.sections.plan;
    return undefined;
  }

  pi.on("message_end", (event, ctx) => {
    if (!plan) return undefined;
    if (markDone(plan, doneMarkers(textOf(event.message)))) showPlan(ctx);
    return undefined;
  });

  pi.on("tool_call", (event, ctx) => {
    if (current.kind !== "plan") return undefined;
    const reason = planBlocks(event.toolName, event.input as Record<string, unknown>, ctx.cwd);
    return reason ? { block: true, reason } : undefined;
  });

  // agent_end only records that a plan arrived; the question waits until Pi is fully idle
  // (agent_settled), so the follow-up message can start a new run.
  let planReady = false;
  // The model stopped with plan steps still open: ask once per request to finish or mark them.
  let remindedOpenSteps = false;

  pi.on("agent_end", (event) => {
    const last = [...event.messages].reverse().find((m) => (m as { role?: string }).role === "assistant");
    if (current.kind !== "plan" && plan && !remindedOpenSteps && (last as { stopReason?: string } | undefined)?.stopReason === "stop") {
      const reminder = openStepsReminder(plan);
      if (reminder) {
        remindedOpenSteps = true;
        pi.sendMessage({ customType: "castaway-plan", content: reminder, display: false }, { triggerTurn: true });
      }
    }
    if (current.kind !== "plan") return;
    planText = textOf(last);
    planReady = hasPlan(planText);
  });

  // A finished plan stays on screen briefly, then gets out of the way.
  pi.on("agent_settled", (_event, ctx) => {
    if (!plan || !plan.every((s) => s.done)) return;
    const finished = plan;
    setTimeout(() => {
      if (plan !== finished) return;
      plan = undefined;
      showPlan(ctx);
    }, 15_000);
  });

  pi.on("agent_settled", async (_event, ctx) => {
    if (!planReady || current.kind !== "plan" || !ctx.hasUI) return;
    planReady = false;
    const go = "Execute the plan (switch to normal mode)";
    const answer = await ctx.ui.select("The plan is ready.", [go, "Keep planning"]);
    if (answer === go) {
      await switchTo({ kind: "normal" }, ctx);
      const steps = extractSteps(planText);
      plan = steps.length > 0 ? steps : undefined;
      showPlan(ctx);
      pi.sendUserMessage("Execute the plan.");
    }
  });

  pi.registerShortcut("shift+tab", {
    description: "Switch mode (normal, plan, skills)",
    handler: async (ctx) => {
      // A skill that is refused, now or earlier in the session, is passed over.
      let next = nextMode(list, current);
      for (let i = 0; i < list.length; i++) {
        if (await switchTo(next, ctx, true)) break;
        next = nextMode(list, next);
      }
      if (current.kind === "normal") ctx.ui.notify("normal mode", "info");
    },
  });

  // Always registered, so the tool list never changes and the server's prompt cache holds.
  pi.registerTool({
    name: "plan_step",
    label: "Plan step",
    description: "Mark a step of the approved plan as done.",
    parameters: Type.Object({ step: Type.Integer({ description: "Step number", minimum: 1 }) }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      if (!plan) return { content: [{ type: "text", text: "No plan is being executed." }], details: {} };
      const n = params.step;
      if (!plan[n - 1]) return { content: [{ type: "text", text: `There is no step ${n}; the plan has ${plan.length}.` }], details: {} };
      markDone(plan, [n]);
      showPlan(ctx);
      const next = plan.findIndex((s) => !s.done);
      const text = next < 0 ? "All steps are done. Report the result to the user." : `Step ${n} done. Next: step ${next + 1}.`;
      return { content: [{ type: "text", text }], details: {} };
    },
  });

  pi.registerCommand("plan", {
    description: "Show the plan being executed; 'clear' drops it",
    handler: async (args, ctx) => {
      if (args.trim() === "clear") {
        plan = undefined;
        showPlan(ctx);
        return ctx.ui.notify("Plan cleared.", "info");
      }
      if (!plan) return ctx.ui.notify("No plan is being executed. Shift+Tab to plan mode, then ask.", "info");
      ctx.ui.notify(planWidget(plan).join("\n"), "info");
      return undefined;
    },
  });

  pi.registerCommand("mode", {
    description: "Pick a mode: normal, plan, or one of your skills; 'model' uses the current model for this mode ('model clear' to stop)",
    handler: async (args, ctx) => {
      const wanted = args.trim();
      if (wanted === "model" || wanted === "model clear") {
        const name = modeName(current);
        if (!loadServers(agentDir())) return ctx.ui.notify("Run /setup first.", "warning");
        if (wanted === "model clear" || !ctx.model) {
          setModeModel(agentDir(), name, undefined);
          return ctx.ui.notify(`${name} mode no longer switches models.`, "info");
        }
        setModeModel(agentDir(), name, `${ctx.model.provider}/${ctx.model.id}`);
        return ctx.ui.notify(`${name} mode will use ${ctx.model.id}.`, "info");
      }
      if (wanted) {
        const mode = list.find((m) => modeName(m) === wanted);
        if (!mode) return ctx.ui.notify(`No mode "${wanted}". Modes: ${list.map(modeName).join(", ")}`, "warning");
        await switchTo(mode, ctx);
        return undefined;
      }
      const labels = list.map((m) => {
        const about =
          m.kind === "normal"
            ? "edits and runs commands"
            : m.kind === "plan"
              ? "reads and proposes a plan"
              : `${hidden(m.skill, ctx) ? "(from this project, not reviewed) " : ""}${m.skill.description}`;
        const short = about.length > 70 ? `${about.slice(0, 67)}…` : about;
        return `${modeName(m) === modeName(current) ? "● " : "  "}${modeName(m)}: ${short}`;
      });
      const answer = await ctx.ui.select("Mode", labels);
      const index = answer ? labels.indexOf(answer) : -1;
      const mode = list[index];
      if (mode) await switchTo(mode, ctx);
      return undefined;
    },
  });
}

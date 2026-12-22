// Shift+Tab cycles modes (normal → plan → skills); /mode picks one from a list.
// The active mode is a section of the system prompt, so changing it costs one small
// prompt patch instead of a full cache miss. Tools never change, which keeps the cache too.

import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { projectRoot } from "../instructions/select.ts";
import { readableRoots } from "../shared/readable.ts";
import { allModes, hasPlan, type Mode, modeName, modeSection, nextMode, planBlocks } from "./modes.ts";
import { findSkills, skillDirs } from "./skills.ts";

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

  function switchTo(mode: Mode, ctx: ExtensionContext): void {
    current = mode;
    show(ctx);
  }

  pi.on("session_start", (_event, ctx) => {
    const agentDir = process.env.CUBE4QWEN_AGENT_DIR ?? join(homedir(), ".cube4qwen");
    const root = projectRoot(ctx.cwd, homedir());
    const skills = findSkills(skillDirs(root, homedir(), agentDir, BUNDLED_SKILLS));
    list = allModes(skills);
    // The model may read a skill's own files (templates, references) without asking.
    for (const skill of skills) readableRoots().add(skill.dir);
    show(ctx);
  });

  pi.on("before_agent_start", (event) => {
    const text = modeSection(current);
    if (text) event.systemPromptOptions.sections.mode = text;
    else delete event.systemPromptOptions.sections.mode;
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
  pi.on("agent_end", (event) => {
    if (current.kind !== "plan") return;
    const last = [...event.messages].reverse().find((m) => (m as { role?: string }).role === "assistant");
    planReady = hasPlan(textOf(last));
  });

  pi.on("agent_settled", async (_event, ctx) => {
    if (!planReady || current.kind !== "plan" || !ctx.hasUI) return;
    planReady = false;
    const go = "Execute the plan (switch to normal mode)";
    const answer = await ctx.ui.select("The plan is ready.", [go, "Keep planning"]);
    if (answer === go) {
      switchTo({ kind: "normal" }, ctx);
      pi.sendUserMessage("Execute the plan.");
    }
  });

  pi.registerShortcut("shift+tab", {
    description: "Switch mode (normal, plan, skills)",
    handler: async (ctx) => {
      switchTo(nextMode(list, current), ctx);
      if (current.kind === "normal") ctx.ui.notify("normal mode", "info");
    },
  });

  pi.registerCommand("mode", {
    description: "Pick a mode: normal, plan, or one of your skills",
    handler: async (args, ctx) => {
      const wanted = args.trim();
      if (wanted) {
        const mode = list.find((m) => modeName(m) === wanted);
        if (!mode) return ctx.ui.notify(`No mode "${wanted}". Modes: ${list.map(modeName).join(", ")}`, "warning");
        return switchTo(mode, ctx);
      }
      const labels = list.map((m) => {
        const about =
          m.kind === "normal" ? "edits and runs commands" : m.kind === "plan" ? "reads and proposes a plan" : m.skill.description;
        const short = about.length > 70 ? `${about.slice(0, 67)}…` : about;
        return `${modeName(m) === modeName(current) ? "● " : "  "}${modeName(m)}: ${short}`;
      });
      const answer = await ctx.ui.select("Mode", labels);
      const index = answer ? labels.indexOf(answer) : -1;
      const mode = list[index];
      if (mode) switchTo(mode, ctx);
      return undefined;
    },
  });
}

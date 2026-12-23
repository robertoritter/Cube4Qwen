// Done only after checks: when the model finishes a request in which it edited files, the
// project's checks (type check, tests, lint) run. If one fails, the model gets the output
// and is asked to fix it or explain why, instead of the request ending.
//
// The commands come from the project's files (see detect.ts) and run only after the user
// allowed them, for the session or for the project. CASTAWAY_NO_CHECKS=1 turns this off;
// CASTAWAY_CHECK_TIMEOUT sets the time limit of each command in seconds (default 180).

import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { projectRoot } from "../instructions/select.ts";
import { trimOutput } from "../output-trim/trim.ts";
import { setChecksOutcome } from "../shared/checks-state.ts";
import { type Check, detectChecks, ranCheck } from "../project/profile.ts";
import { allowedChecks, checksPath, saveAllowedChecks } from "./store.ts";

/** How many times one request is sent back to the model with failing checks. */
const MAX_ROUNDS = 3;

const SESSION = "Yes, in this session";
const ALWAYS = "Always in this project";
const NO = "No";

interface Outcome {
  command: string;
  status: "passed" | "failed" | "timeout";
  code: number;
  output: string;
}

function lastStopReason(messages: unknown[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as { role?: string; stopReason?: string };
    if (m?.role === "assistant") return m.stopReason;
  }
  return undefined;
}

export default function checks(pi: ExtensionAPI): void {
  if (process.env.CASTAWAY_NO_CHECKS === "1") return;
  const seconds = Number(process.env.CASTAWAY_CHECK_TIMEOUT);
  const timeout = (Number.isFinite(seconds) && seconds > 0 ? seconds : 180) * 1000;

  let root: string | undefined;
  let file = "";
  /** Commands allowed in this session. */
  let allowed: string[] = [];
  let off = false;
  /** Files were edited and the checks have not run since. */
  let dirty = false;
  /** Checks the model ran itself, successfully, after the last edit. */
  const passed = new Set<string>();
  let rounds = 0;

  pi.on("session_start", (_event, ctx) => {
    const found = projectRoot(ctx.cwd, homedir());
    if (found === homedir()) return; // not a project
    root = found;
    file = checksPath(process.env.CASTAWAY_AGENT_DIR ?? join(homedir(), ".castaway"), root);
    allowed = allowedChecks(file);
  });

  pi.on("before_agent_start", (event) => {
    if (event.messageType === "user") {
      rounds = 0;
      setChecksOutcome(undefined);
    }
    return undefined;
  });

  pi.on("tool_result", (event) => {
    if (event.isError) return undefined;
    if (event.toolName === "edit" || event.toolName === "write") {
      dirty = true;
      passed.clear();
    } else if (event.toolName === "bash" && root) {
      const command = (event.input as { command?: unknown }).command;
      if (typeof command === "string") for (const check of detectChecks(root)) if (ranCheck(command, check.command)) passed.add(check.command);
    }
    return undefined;
  });

  /** Whether these commands may run; asks once when they were not allowed yet. */
  async function permitted(found: Check[], ctx: ExtensionContext): Promise<boolean> {
    const commands = found.map((c) => c.command);
    if (commands.every((c) => allowed.includes(c))) return true;
    if (!ctx.hasUI) return process.env.CASTAWAY_AUTO_APPROVE === "1";
    const list = commands.map((c) => `  ${c}`).join("\n");
    const answer = await ctx.ui.select(
      `Run this project's checks after the model edits files?\n${list}\nIf one fails, the model is asked to fix it before it finishes. /checks off stops this.`,
      [SESSION, ALWAYS, NO],
    );
    if (answer !== SESSION && answer !== ALWAYS) {
      off = true;
      return false;
    }
    allowed = commands;
    if (answer === ALWAYS && root) saveAllowedChecks(file, root, commands);
    return true;
  }

  async function run(found: Check[], ctx: ExtensionContext, signal?: AbortSignal): Promise<Outcome[]> {
    const outcomes: Outcome[] = [];
    for (const check of found) {
      if (ctx.hasUI) ctx.ui.setStatus("checks", `checking: ${check.command}`);
      try {
        // CI=1 keeps test runners out of watch mode.
        const result = await pi.exec("sh", ["-c", `CI=1 ${check.command}`], { cwd: root, timeout, maxBuffer: 4 * 1024 * 1024, signal });
        const output = [result.stdout, result.stderr].filter((part) => part.trim() !== "").join("\n");
        const status = result.code === 0 ? "passed" : result.killed ? "timeout" : "failed";
        outcomes.push({ command: check.command, status, code: result.code, output });
      } catch (error) {
        outcomes.push({ command: check.command, status: "failed", code: 127, output: (error as Error).message });
      }
    }
    if (ctx.hasUI) ctx.ui.setStatus("checks", undefined);
    return outcomes;
  }

  const report = (outcomes: Outcome[]): string =>
    outcomes
      .filter((o) => o.status === "failed")
      .map((o) => `$ ${o.command} (exit ${o.code})\n${trimOutput(o.output, true)?.text ?? o.output.trimEnd()}`)
      .join("\n\n");

  pi.on("agent_end", async (event, ctx) => {
    if (!root || off || !dirty) return;
    const reason = lastStopReason(event.messages);
    if (reason === "aborted" || reason === "error") return;
    const found = detectChecks(root);
    if (found.length === 0) return;
    // What the model already ran itself, successfully, after its last edit needs no second run.
    const pending = found.filter((check) => !passed.has(check.command));
    if (pending.length === 0) {
      dirty = false;
      setChecksOutcome("passed");
      return;
    }
    if (!(await permitted(found, ctx))) return;

    dirty = false;
    const outcomes = await run(pending, ctx, ctx.signal);
    const failed = outcomes.filter((o) => o.status === "failed");
    const slow = outcomes.filter((o) => o.status === "timeout").map((o) => o.command);
    setChecksOutcome(failed.length > 0 ? "failed" : slow.length > 0 ? undefined : "passed");
    const note = slow.length > 0 ? ` Not finished in ${timeout / 1000} s, skipped: ${slow.join(", ")}.` : "";
    if (failed.length === 0) {
      if (ctx.hasUI) ctx.ui.notify(`Checks passed: ${found.map((c) => c.command).join(", ")}.${note}`, slow.length > 0 ? "warning" : "info");
      return;
    }
    const names = failed.map((o) => o.command).join(", ");
    if (rounds >= MAX_ROUNDS) {
      if (ctx.hasUI) ctx.ui.notify(`Checks still failing after ${MAX_ROUNDS} attempts: ${names}.${note}`, "warning");
      return;
    }
    rounds++;
    pi.sendMessage(
      {
        customType: "castaway-checks",
        content: `The project's checks are failing after your changes:\n\n${report(outcomes)}\n\nThe checks are failing; fix them or explain why.`,
        display: true,
      },
      { triggerTurn: true },
    );
  });

  pi.registerCommand("checks", {
    description: "Run the project's checks now; 'off' and 'on' stop and resume running them after edits",
    handler: async (args, ctx) => {
      const arg = args.trim();
      if (arg === "off" || arg === "on") {
        off = arg === "off";
        return ctx.ui.notify(off ? "Checks will not run after edits in this session." : "Checks run after edits again.", "info");
      }
      const found = root ? detectChecks(root) : [];
      if (!root || found.length === 0) {
        return ctx.ui.notify("No checks found for this folder (looked for package.json scripts, Python tests, go.mod, Cargo.toml, Makefile).", "info");
      }
      if (!(await permitted(found, ctx))) return undefined;
      const outcomes = await run(found, ctx);
      const lines = outcomes.map((o) => `  ${o.status === "passed" ? "ok    " : o.status === "timeout" ? "slow  " : "FAILED"} ${o.command}`);
      const failures = report(outcomes);
      const state = off ? "\nRunning after edits is off (/checks on)." : "";
      ctx.ui.notify(`Checks:\n${lines.join("\n")}${failures ? `\n\n${failures}` : ""}${state}`, failures ? "warning" : "info");
      return undefined;
    },
  });
}

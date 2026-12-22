// Modes: how Cube4Qwen works for the next requests. "normal" is the default, "plan"
// only reads and proposes, and every skill found can be a mode of its own.

import { isSafeCommand, stripCdToRoot } from "../permissions/policy.ts";
import type { Skill } from "./skills.ts";

export type Mode = { kind: "normal" } | { kind: "plan" } | { kind: "skill"; skill: Skill };

export function modeName(mode: Mode): string {
  return mode.kind === "skill" ? mode.skill.name : mode.kind;
}

export function allModes(skills: Skill[]): Mode[] {
  return [{ kind: "normal" }, { kind: "plan" }, ...skills.map((skill) => ({ kind: "skill", skill }) as Mode)];
}

export function nextMode(modes: Mode[], current: Mode): Mode {
  const i = modes.findIndex((m) => modeName(m) === modeName(current));
  return modes[(i + 1) % modes.length] ?? { kind: "normal" };
}

export const PLAN_TEXT = [
  "PLAN MODE is on. Do not change anything: no edits, no new files, no commands that modify the system.",
  "Read files and run read-only commands to understand the task.",
  'Then answer with a short numbered plan under a line "Plan:" (which files change and how, and how to check the result), and stop.',
].join("\n");

/** The text for the system prompt's <mode> section; undefined in normal mode. */
export function modeSection(mode: Mode): string | undefined {
  if (mode.kind === "plan") return PLAN_TEXT;
  if (mode.kind === "skill") {
    return [
      `The user switched to the "${mode.skill.name}" mode. Follow these instructions for every request until the mode changes.`,
      `Files the instructions mention are in ${mode.skill.dir}.`,
      "",
      mode.skill.body,
    ].join("\n");
  }
  return undefined;
}

/** In plan mode, a reason to block a tool call; undefined when it may run. */
export function planBlocks(toolName: string, input: Record<string, unknown>, root: string): string | undefined {
  const reason = "Plan mode is read-only. Finish the plan instead; the user switches modes with Shift+Tab.";
  if (toolName === "edit" || toolName === "write") return reason;
  if (toolName === "bash") {
    const command = typeof input.command === "string" ? stripCdToRoot(input.command, root) : "";
    return isSafeCommand(command, root) ? undefined : reason;
  }
  return undefined;
}

/** Whether a reply contains a plan to offer for execution. */
export function hasPlan(text: string): boolean {
  return /^\s*(\*\*)?(plan|plano)(\*\*)?\s*:/im.test(text);
}

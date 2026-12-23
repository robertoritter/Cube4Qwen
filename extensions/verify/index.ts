// Verified edits: edit and write results say what really changed in the file, and a final
// answer that claims a change that did not happen is flagged (see verify.ts).

import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { toolPath } from "../permissions/policy.ts";
import { changedInRequest } from "../shared/changes.ts";
import { checksOutcome } from "../shared/checks-state.ts";
import { currentMode } from "../shared/mode.ts";
import { changeNote, claimedFiles, claimedOutcomes, type RanCommand, unbackedOutcomes, unchangedClaims } from "./verify.ts";

const MAX_BYTES = 2 * 1024 * 1024;

/** The file's text; undefined when it does not exist; null when it is too large or unreadable. */
function contentOf(file: string): string | undefined | null {
  try {
    if (!existsSync(file)) return undefined;
    if (statSync(file).size > MAX_BYTES) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function lastAssistantText(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as { role?: string; content?: unknown };
    if (m?.role !== "assistant") continue;
    if (!Array.isArray(m.content)) return "";
    return m.content.map((c: { type?: string; text?: string }) => (c?.type === "text" ? (c.text ?? "") : "")).join("\n");
  }
  return "";
}

export default function verify(pi: ExtensionAPI): void {
  // Files as they were just before each edit or write call, by call id.
  const before = new Map<string, { file: string; content: string | undefined }>();
  // What this request really changed through edit and write, and whether a command ran.
  let changed = new Set<string>();
  const ran: RanCommand[] = [];

  pi.on("before_agent_start", (event) => {
    if (event.messageType !== "user") return undefined;
    changed = new Set();
    ran.length = 0;
    before.clear();
    return undefined;
  });

  pi.on("tool_call", (event, ctx) => {
    if (event.toolName !== "edit" && event.toolName !== "write") return undefined;
    const input = event.input as Record<string, unknown>;
    if (typeof input.path !== "string") return undefined;
    const file = resolve(ctx.cwd, toolPath(input.path.replace(/^@/, "")));
    const content = contentOf(file);
    if (content !== null) before.set(event.toolCallId, { file, content });
    return undefined;
  });

  pi.on("tool_result", (event) => {
    if (event.toolName === "bash") {
      const command = (event.input as { command?: unknown }).command;
      if (typeof command === "string") ran.push({ command, failed: event.isError });
    }
    const was = before.get(event.toolCallId);
    before.delete(event.toolCallId);
    if (!was || event.isError || (event.toolName !== "edit" && event.toolName !== "write")) return undefined;
    const now = contentOf(was.file);
    if (now === null) return undefined;
    if (now !== was.content) changed.add(was.file);
    const note = changeNote(event.toolName, was.content, now);
    return { content: [...event.content, { type: "text" as const, text: note }] };
  });

  // When the request ends, compare what the answer says was changed with what changed.
  // When the request ends, compare what the answer claims with what happened.
  pi.on("agent_end", async (event, ctx) => {
    // A plan says what will be done and checked, not what was.
    if (currentMode() === "plan") return;
    const text = lastAssistantText(event.messages);
    const problems: string[] = [];

    const files = claimedFiles(text);
    let missing = unchangedClaims(files, [...changed]);
    if (missing.length > 0) {
      // Commands change files too; the project snapshot knows, when there is one.
      const snapshot = await changedInRequest();
      if (snapshot) missing = unchangedClaims(missing, snapshot);
      else if (ran.length > 0) missing = []; // cannot tell what the commands changed
    }
    if (missing.length > 0) {
      problems.push(`says it changed ${missing.join(", ")}, but ${missing.length === 1 ? "that file" : "those files"} did not change in this request`);
    }

    // Castaway's own checks, when they ran, already settled what the tests and the build say.
    const outcomes = claimedOutcomes(text).filter((kind) => kind === "run" || checksOutcome() === undefined);
    problems.push(...unbackedOutcomes(outcomes, ran));
    if (problems.length === 0) return;

    if (ctx.hasUI) ctx.ui.notify(`Not confirmed. The model ${problems.join("; and ")}.`, "warning");
    pi.sendMessage(
      {
        customType: "castaway-verify",
        content: `Note from the harness: your last answer ${problems.join("; and it ")}. Do not state as done what was not done or not checked; do it or check it before going on.`,
        display: false,
      },
      { deliverAs: "nextTurn" },
    );
  });
}

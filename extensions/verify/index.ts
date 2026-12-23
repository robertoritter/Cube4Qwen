// Verified edits: edit and write results say what really changed in the file, and a final
// answer that claims a change that did not happen is flagged (see verify.ts).

import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { toolPath } from "../permissions/policy.ts";
import { changedInRequest } from "../shared/changes.ts";
import { changeNote, claimedFiles, unchangedClaims } from "./verify.ts";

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
  let ranCommand = false;

  pi.on("before_agent_start", (event) => {
    if (event.messageType !== "user") return undefined;
    changed = new Set();
    ranCommand = false;
    before.clear();
    return undefined;
  });

  pi.on("tool_call", (event, ctx) => {
    if (event.toolName === "bash") ranCommand = true;
    if (event.toolName !== "edit" && event.toolName !== "write") return undefined;
    const input = event.input as Record<string, unknown>;
    if (typeof input.path !== "string") return undefined;
    const file = resolve(ctx.cwd, toolPath(input.path.replace(/^@/, "")));
    const content = contentOf(file);
    if (content !== null) before.set(event.toolCallId, { file, content });
    return undefined;
  });

  pi.on("tool_result", (event) => {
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
  pi.on("agent_end", async (event, ctx) => {
    const claims = claimedFiles(lastAssistantText(event.messages));
    if (claims.length === 0) return;
    let missing = unchangedClaims(claims, [...changed]);
    if (missing.length === 0) return;
    // Commands change files too; the project snapshot knows, when there is one.
    const snapshot = await changedInRequest();
    if (snapshot) missing = unchangedClaims(missing, snapshot);
    else if (ranCommand) return; // cannot tell what the commands changed
    if (missing.length === 0) return;

    const list = missing.join(", ");
    if (ctx.hasUI) ctx.ui.notify(`The model says it changed ${list}, but ${missing.length === 1 ? "that file" : "those files"} did not change in this request.`, "warning");
    pi.sendMessage(
      {
        customType: "castaway-verify",
        content: `Note from the harness: your last answer said these files were changed, but they did not change during that request: ${list}. If you meant to change them, the change was not applied; check the files before going on.`,
        display: false,
      },
      { deliverAs: "nextTurn" },
    );
  });
}

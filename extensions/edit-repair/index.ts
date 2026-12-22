// Repairs edit and write calls before they run (see repair.ts).
// CUBE4QWEN_NO_REPAIR=1 turns it off.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { editsOf, notFoundHint, repairEdits, repairWrite } from "./repair.ts";

export default function editRepair(pi: ExtensionAPI): void {
  if (process.env.CUBE4QWEN_NO_REPAIR === "1") return;

  pi.on("tool_call", (event, ctx) => {
    const input = event.input as Record<string, unknown>;
    if (event.toolName === "write") {
      repairWrite(input);
    } else if (event.toolName === "edit" && typeof input.path === "string") {
      const file = resolve(ctx.cwd, input.path.replace(/^@/, ""));
      if (!existsSync(file)) return undefined;
      try {
        repairEdits(readFileSync(file, "utf8").replace(/^\uFEFF/, ""), editsOf(input));
      } catch {
        // Unreadable file: let the edit tool report it.
      }
    }
    return undefined;
  });

  // When an edit's text is not found, show the model the closest text in the file,
  // so the next try can copy it exactly instead of guessing or re-reading everything.
  pi.on("tool_result", (event, ctx) => {
    if (event.toolName !== "edit" || !event.isError) return undefined;
    const input = event.input as Record<string, unknown>;
    const message = event.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    const failed = /Could not find (?:the exact text|edits\[(\d+)\])/.exec(message);
    if (!failed || typeof input.path !== "string") return undefined;
    const edit = editsOf(input)[Number(failed[1] ?? 0)];
    const file = resolve(ctx.cwd, input.path.replace(/^@/, ""));
    if (typeof edit?.oldText !== "string" || !existsSync(file)) return undefined;
    try {
      const hint = notFoundHint(input.path, readFileSync(file, "utf8").replace(/^\uFEFF/, ""), edit.oldText);
      return { content: [...event.content, { type: "text" as const, text: hint }] };
    } catch {
      return undefined;
    }
  });
}

// Read before edit, enforced: an edit or an overwrite of a file the model has not read in
// this session, or that changed since it read it, is refused with "read the file first".
// A written rule is a suggestion a small model forgets; a refusal is not.
//
// The folder name sorts before "permissions" on purpose: the refusal must come before the
// user is asked to approve an edit that would not run. CASTAWAY_NO_READ_FIRST=1 turns it off.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fileOf, filesShownBy, SeenFiles } from "./fresh.ts";

export default function freshRead(pi: ExtensionAPI): void {
  if (process.env.CASTAWAY_NO_READ_FIRST === "1") return;
  const seen = new SeenFiles();

  pi.on("session_start", () => seen.forget());
  pi.on("session_compact", () => seen.forget());

  pi.on("tool_call", (event, ctx) => {
    if (event.toolName !== "edit" && event.toolName !== "write") return undefined;
    const path = (event.input as Record<string, unknown>).path;
    if (typeof path !== "string") return undefined;
    const reason = seen.problem(fileOf(ctx.cwd, path), path);
    return reason ? { block: true, reason } : undefined;
  });

  pi.on("tool_result", (event, ctx) => {
    if (event.isError) return undefined;
    const input = event.input as Record<string, unknown>;
    if (event.toolName === "read" || event.toolName === "edit" || event.toolName === "write") {
      // After its own edit or write the model knows the content.
      if (typeof input.path === "string") seen.note(fileOf(ctx.cwd, input.path));
    } else if (event.toolName === "bash" && typeof input.command === "string") {
      for (const file of filesShownBy(input.command, ctx.cwd)) seen.note(file);
    }
    return undefined;
  });
}

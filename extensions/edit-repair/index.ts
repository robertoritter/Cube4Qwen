// Repairs edit and write calls before they run (see repair.ts).
// CUBE4QWEN_NO_REPAIR=1 turns it off.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { editsOf, repairEdits, repairWrite } from "./repair.ts";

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
}

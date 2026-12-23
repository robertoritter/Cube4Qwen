// Trims long command output before it reaches the model (see trim.ts). The full output is
// saved to a file the model may read and the user can open. CASTAWAY_NO_TRIM=1 turns it off.

import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readableRoots } from "../shared/readable.ts";
import { isNoisy, trimOutput } from "./trim.ts";

const KEEP_DAYS = 7;

export function outputDir(): string {
  return join(process.env.CASTAWAY_OUTPUT_DIR ?? tmpdir(), "castaway-output");
}

/** Removes saved outputs older than a week. */
function sweep(dir: string): void {
  try {
    const old = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
    for (const name of readdirSync(dir)) {
      const file = join(dir, name);
      if (statSync(file).mtimeMs < old) rmSync(file, { force: true });
    }
  } catch {
    // nothing saved yet
  }
}

export default function outputTrim(pi: ExtensionAPI): void {
  if (process.env.CASTAWAY_NO_TRIM === "1") return;
  const dir = outputDir();

  pi.on("session_start", () => {
    sweep(dir);
    readableRoots().add(dir); // the model may read the full output without asking
  });

  pi.on("tool_result", (event) => {
    if (event.toolName !== "bash") return undefined;
    const command = (event.input as { command?: unknown }).command;
    const output = event.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
    const noisy = typeof command === "string" && isNoisy(command);
    if (!trimOutput(output, noisy)) return undefined;

    // Pi saves the full output itself when it cut it; otherwise save what we got.
    let where = (event.details as { fullOutputPath?: string } | undefined)?.fullOutputPath;
    if (!where) {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        where = join(dir, `${event.toolCallId.replace(/[^\w.-]/g, "_")}.txt`);
        writeFileSync(where, output, { mode: 0o600 });
      } catch {
        return undefined; // without the full output saved, leave it as it is
      }
    }
    const trimmed = trimOutput(output, noisy, where);
    return trimmed ? { content: [{ type: "text" as const, text: trimmed.text }] } : undefined;
  });
}

// Core extension: identity and basic commands. Later phases add their own extensions.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

function packageVersion(): string {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: string };
    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

export default function core(pi: ExtensionAPI): void {
  const version = packageVersion();

  pi.registerCommand("cube4qwen", {
    description: "Show Cube4Qwen version and status",
    handler: async (_args, ctx) => {
      ctx.ui.notify(`Cube4Qwen ${version}`, "info");
    },
  });
}

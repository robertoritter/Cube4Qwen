// Describes the machine in a few words, so the model does not guess commands that are
// missing here (python vs python3, GNU options on macOS). Computed once per session,
// so the prompt stays byte-stable and the server's cache keeps working.

import { accessSync, constants, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";

const TOOLS = ["python3", "python", "pip3", "pip", "uv", "node", "npm", "pnpm", "yarn", "bun", "git", "rg", "cargo", "go", "docker", "make"];

/** Pairs where models often pick the missing name. */
const TRAPS: [missing: string, use: string][] = [
  ["python", "python3"],
  ["pip", "pip3"],
];

/** The endings a command may have on disk: Windows runs "node" from node.exe or node.cmd. */
export const commandEndings = (platform: NodeJS.Platform = process.platform): string[] => (platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""]);

export function onPath(command: string, path: string | undefined, exts: string[] = commandEndings()): boolean {
  for (const dir of (path ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      try {
        accessSync(join(dir, command + ext), constants.X_OK);
        return true;
      } catch {
        // not here
      }
    }
  }
  return false;
}

function osName(platform: NodeJS.Platform): string {
  if (platform === "darwin") return "macOS";
  if (platform === "win32") return "Windows";
  if (platform === "linux") {
    try {
      const m = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(readFileSync("/etc/os-release", "utf8"));
      if (m?.[1]) return m[1];
    } catch {
      // no os-release
    }
    return "Linux";
  }
  return platform;
}

export function describeEnvironment(
  platform: NodeJS.Platform = process.platform,
  has: (command: string) => boolean = (c) => onPath(c, process.env.PATH, commandEndings(platform)),
): string {
  const found = TOOLS.filter(has);
  const lines = [`OS: ${osName(platform)}. Commands run in bash.`];
  if (platform === "win32") lines.push("The shell is Git Bash: write paths with forward slashes (C:/Users/me or /c/Users/me), never backslashes, and use Unix commands (ls, cat, grep), not cmd or PowerShell ones.");
  if (platform === "darwin") lines.push("macOS uses BSD tools: no cat -A (use cat -e), sed -i needs '' (sed -i '' ...).");
  if (found.length > 0) lines.push(`Available: ${found.join(", ")}.`);
  const traps = TRAPS.filter(([missing, use]) => !found.includes(missing) && found.includes(use));
  for (const [missing, use] of traps) lines.push(`There is no ${missing} command; use ${use}.`);
  return lines.join("\n");
}

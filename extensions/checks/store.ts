// Check commands the user allowed to run after edits, per project ("always in this project").
// Stored in the user's agent dir, never inside the project.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export function checksPath(agentDir: string, root: string): string {
  const id = createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16);
  return join(agentDir, "projects", id, "checks.json");
}

/** The commands saved as allowed; empty when none or unreadable. */
export function allowedChecks(file: string): string[] {
  if (!existsSync(file)) return [];
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as { commands?: unknown };
    return Array.isArray(data.commands) ? data.commands.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

export function saveAllowedChecks(file: string, root: string, commands: string[]): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify({ project: resolve(root), commands }, null, 2)}\n`, { mode: 0o600 });
}

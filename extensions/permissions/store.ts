// Permissions remembered for a project across sessions ("always in this project").
// Stored in the user's agent dir, never inside the project: a downloaded repository must
// not be able to ship a file that pre-approves its own commands.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface ProjectRules {
  /** The project folder these rules belong to, for people reading the file. */
  project: string;
  edits: boolean;
  /** Command kinds, as commandFamily() names them ("python3 -m unittest", "node -e"). */
  commands: string[];
}

export function rulesPath(agentDir: string, root: string): string {
  const id = createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16);
  return join(agentDir, "projects", id, "permissions.json");
}

export function loadRules(file: string, root: string): ProjectRules {
  const empty: ProjectRules = { project: resolve(root), edits: false, commands: [] };
  if (!existsSync(file)) return empty;
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as Partial<ProjectRules>;
    return {
      project: resolve(root),
      edits: data.edits === true,
      commands: Array.isArray(data.commands) ? data.commands.filter((c): c is string => typeof c === "string" && c.trim() !== "") : [],
    };
  } catch {
    return empty; // unreadable: ask as usual
  }
}

export function saveRules(file: string, rules: ProjectRules): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const sorted = { ...rules, commands: [...new Set(rules.commands)].sort() };
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`, { mode: 0o600 });
}

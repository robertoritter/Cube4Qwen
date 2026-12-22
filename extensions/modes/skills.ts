// Finds Agent Skills (folders with a SKILL.md) that can become modes.
// Nothing is sent to the model until the user switches to a skill's mode.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface Skill {
  name: string;
  description: string;
  dir: string;
  /** Instructions after the frontmatter. */
  body: string;
}

/** Skill folders, most specific first: the project's own wins over the user's. */
export function skillDirs(projectRoot: string, home: string, agentDir: string, bundled?: string): string[] {
  return [
    join(projectRoot, ".cube4qwen", "skills"),
    join(projectRoot, ".agents", "skills"),
    join(projectRoot, ".claude", "skills"),
    join(agentDir, "skills"),
    join(home, ".agents", "skills"),
    join(home, ".claude", "skills"),
    // Skills that ship with Cube4Qwen come last, so the user's own skill of the same name wins.
    ...(bundled ? [bundled] : []),
  ];
}

/** Reads `name` and `description` from YAML frontmatter, including folded (>) and literal (|) values. */
export function parseSkill(text: string): { name?: string; description?: string; body: string } {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src);
  if (!m) return { body: src.trim() };
  const lines = (m[1] ?? "").split("\n");
  const fields: Record<string, string> = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i] ?? "");
    if (!kv?.[1]) continue;
    let value = (kv[2] ?? "").trim();
    if (/^[>|][-+]?$/.test(value)) {
      const parts: string[] = [];
      while (i + 1 < lines.length && /^(\s+|$)/.test(lines[i + 1] ?? "")) parts.push((lines[++i] ?? "").trim());
      value = parts.filter((p) => p !== "").join(" ");
    }
    fields[kv[1]] = value.replace(/^(["'])(.*)\1$/, "$2");
  }
  return { name: fields.name, description: fields.description, body: (m[2] ?? "").trim() };
}

export function findSkills(dirs: string[]): Skill[] {
  const found = new Map<string, Skill>();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const skillDir = join(dir, entry);
      const file = join(skillDir, "SKILL.md");
      try {
        if (!statSync(skillDir).isDirectory() || !existsSync(file)) continue;
        const parsed = parseSkill(readFileSync(file, "utf8"));
        const name = parsed.name ?? entry;
        if (!parsed.description || found.has(name)) continue;
        found.set(name, { name, description: parsed.description, dir: skillDir, body: parsed.body });
      } catch {
        // unreadable skill: skip it
      }
    }
  }
  return [...found.values()];
}

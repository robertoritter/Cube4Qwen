// Finds Agent Skills (folders with a SKILL.md) that can become modes.
// Nothing is sent to the model until the user switches to a skill's mode.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface Skill {
  name: string;
  description: string;
  dir: string;
  /** Instructions after the frontmatter. */
  body: string;
  /** The skill of the same name this one hides, from a less specific folder. */
  next?: Skill;
}

/** Skill folders that come with a project, which may be someone else's repository. */
export function projectSkillDirs(projectRoot: string): string[] {
  return [".castaway", ".agents", ".claude"].map((tool) => join(projectRoot, tool, "skills"));
}

/** True for a skill found in the project's own skill folders. Nothing is a project skill when started from the home folder. */
export function isProjectSkill(skillDir: string, projectRoot: string, home: string): boolean {
  if (resolve(projectRoot) === resolve(home)) return false;
  return projectSkillDirs(projectRoot).some((dir) => resolve(dir) === dirname(resolve(skillDir)));
}

/** Skill folders, most specific first: the project's own wins over the user's. */
export function skillDirs(projectRoot: string, home: string, agentDir: string, bundled?: string): string[] {
  return [
    ...projectSkillDirs(projectRoot),
    join(agentDir, "skills"),
    join(home, ".agents", "skills"),
    join(home, ".claude", "skills"),
    // Skills that ship with Castaway come last, so the user's own skill of the same name wins.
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
        if (!parsed.description) continue;
        const skill: Skill = { name, description: parsed.description, dir: skillDir, body: parsed.body };
        let last = found.get(name);
        if (!last) {
          found.set(name, skill);
          continue;
        }
        while (last.next) last = last.next;
        last.next = skill;
      } catch {
        // unreadable skill: skip it
      }
    }
  }
  return [...found.values()];
}

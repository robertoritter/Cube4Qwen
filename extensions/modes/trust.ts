// Skills the user has reviewed and approved, by folder and content hash.
// Stored in the user's agent dir, never inside the project: a downloaded repository must
// not be able to ship a file that approves its own skills.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { realPath, within } from "../shared/paths.ts";
import type { SkillReport } from "./review.ts";

interface Approvals {
  skills: Record<string, { name: string; hash: string; approved: string }>;
}

export function approvalsPath(agentDir: string): string {
  return join(agentDir, "skill-approvals.json");
}

function load(file: string): Approvals {
  if (!existsSync(file)) return { skills: {} };
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as Partial<Approvals>;
    return { skills: data.skills && typeof data.skills === "object" ? data.skills : {} };
  } catch {
    return { skills: {} }; // unreadable: review again
  }
}

/** "approved" only when this exact content was approved before. */
export function approvalState(file: string, dir: string, report: SkillReport): "approved" | "changed" | "new" {
  const entry = load(file).skills[realPath(dir)];
  if (!entry || typeof entry.hash !== "string") return "new";
  return report.complete && entry.hash === report.hash ? "approved" : "changed";
}

export function approveSkill(file: string, dir: string, name: string, report: SkillReport): void {
  if (!report.complete) return; // could not be read in full: ask every time
  const data = load(file);
  data.skills[realPath(dir)] = { name, hash: report.hash, approved: new Date().toISOString() };
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
}

/** Skills that ship with Castaway need no review. */
export function isBundled(dir: string, bundledRoot: string): boolean {
  const root = realPath(bundledRoot);
  const target = realPath(dir);
  return target !== root && within(root, target);
}

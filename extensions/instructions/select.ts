// Decides which instruction files reach the model, and in which form. No Pi imports: easy to test.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Same file names Pi looks for, in the same order. */
export const CANDIDATES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];

/** Files smaller than this are used as they are; condensing would not pay off. */
export const MIN_TOKENS_TO_CONDENSE = 150;

export interface ContextFile {
  path: string;
  content: string;
}

export interface Decision {
  /** sha256 of the original content the decision was made for. */
  hash: string;
  mode: "condensed" | "original";
  summary?: string;
}

export type Decisions = Record<string, Decision>;

export function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Reads a file the way Pi does (without a byte-order mark), so hashes match. */
export function readInstruction(file: string): string {
  return readFileSync(file, "utf8").replace(/^\uFEFF/, "");
}

/** Rough token estimate, good enough for reporting and thresholds. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function findInstructionFile(dir: string): string | undefined {
  for (const name of CANDIDATES) {
    const file = join(dir, name);
    try {
      if (existsSync(file) && statSync(file).isFile()) return file;
    } catch {
      // unreadable: skip
    }
  }
  return undefined;
}

/** Nearest folder with a .git entry, searching up to (not past) home. Falls back to cwd. */
export function projectRoot(cwd: string, home: string): string {
  let dir = resolve(cwd);
  const stop = resolve(home);
  while (true) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dir === stop) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(cwd);
}

export interface Sources {
  /** Hand-written Cube4Qwen file in the agent dir: used verbatim, replaces the personal file. */
  manual?: string;
  /** Personal file in the home folder (shared with other agents). */
  personal?: string;
  /** The project's file, at the project root. */
  project?: string;
}

export function findSources(cwd: string, home: string, agentDir: string): Sources {
  const manual = findInstructionFile(agentDir);
  const root = projectRoot(cwd, home);
  const project = resolve(root) === resolve(home) ? undefined : findInstructionFile(root);
  return {
    ...(manual ? { manual } : {}),
    ...(!manual ? withPersonal(home) : {}),
    ...(project ? { project } : {}),
  };
}

function withPersonal(home: string): Pick<Sources, "personal"> {
  const personal = findInstructionFile(home);
  return personal ? { personal } : {};
}

/** Sources that still need a decision: new files or files whose content changed. */
export function pendingSources(sources: Sources, decisions: Decisions): string[] {
  const out: string[] = [];
  for (const file of [sources.personal, sources.project]) {
    if (!file) continue;
    const content = readInstruction(file);
    if (estimateTokens(content) < MIN_TOKENS_TO_CONDENSE) continue;
    if (decisions[file]?.hash !== hashText(content)) out.push(file);
  }
  return out;
}

/**
 * Rewrites the list of files Pi is about to send:
 * - keeps only the manual file, the personal file and the project file (others dropped
 *   unless keepOthers is set);
 * - swaps in the approved condensed version when it matches the current content.
 */
export function selectContextFiles(
  files: ContextFile[],
  sources: Sources,
  decisions: Decisions,
  keepOthers = false,
): ContextFile[] {
  const wanted = new Set([sources.manual, sources.personal, sources.project].filter(Boolean).map((p) => resolve(p as string)));
  const out: ContextFile[] = [];
  for (const file of files) {
    const path = resolve(file.path);
    if (!wanted.has(path)) {
      if (keepOthers) out.push(file);
      continue;
    }
    const decision = decisions[path];
    if (decision?.mode === "condensed" && decision.summary && decision.hash === hashText(file.content)) {
      out.push({ path: `${file.path} (condensed by Cube4Qwen)`, content: decision.summary });
    } else {
      out.push(file);
    }
  }
  return out;
}

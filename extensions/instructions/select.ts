// Decides which instruction files reach the model, and in which form. No Pi imports: easy to test.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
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

function isFile(file: string): boolean {
  try {
    return existsSync(file) && statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The instruction file in a folder: the usual names first, then any spelling of them
 * (agents.md, Claude.md), which matters on case-sensitive file systems such as Linux.
 */
export function findInstructionFile(dir: string): string | undefined {
  for (const name of CANDIDATES) {
    const file = join(dir, name);
    if (isFile(file)) return file;
  }
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return undefined;
  }
  for (const wanted of ["agents.override.md", "agents.md", "claude.md"]) {
    const match = entries.find((e) => e.toLowerCase() === wanted);
    if (match && isFile(join(dir, match))) return join(dir, match);
  }
  return undefined;
}

/** The same path however it was spelled (case, symlinks); falls back to resolve(). */
export function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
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
  const wanted = [sources.manual, sources.personal, sources.project].filter((p): p is string => Boolean(p));
  const wantedKeys = new Set(wanted.map(canonical));
  const seen = new Set<string>();
  const out: ContextFile[] = [];
  const use = (file: ContextFile, key: string): void => {
    seen.add(key);
    const decision = decisions[resolve(file.path)] ?? decisions[key];
    if (decision?.mode === "condensed" && decision.summary && decision.hash === hashText(file.content)) {
      out.push({ path: `${file.path} (condensed by Cube4Qwen)`, content: decision.summary });
    } else {
      out.push(file);
    }
  };
  for (const file of files) {
    const key = canonical(file.path);
    if (wantedKeys.has(key)) use(file, key);
    else if (keepOthers) out.push(file);
  }
  // Files Pi did not pick up itself, such as a lowercase agents.md on Linux.
  for (const path of wanted) {
    const key = canonical(path);
    if (seen.has(key)) continue;
    try {
      use({ path, content: readInstruction(path) }, key);
    } catch {
      // unreadable: skip
    }
  }
  return out;
}

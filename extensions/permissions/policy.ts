// Permission rules. Pure functions: no Pi imports, easy to test.

import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

/** Commands that run without asking: read-only inspection, tests and type checks. */
const SAFE: RegExp[] = [
  /^(ls|pwd|cat|head|tail|wc|grep|rg|find|tree|file|stat|which|echo|diff|od|xxd|hexdump|sort|uniq|cut|basename|dirname|realpath)(\s|$)/,
  /^git (status|diff|log|show|branch|rev-parse)(\s|$)/,
  /^npm (test|run (test|typecheck|lint|check))(\s|$)/,
  /^(npx )?tsc --noEmit(\s|$)/,
  /^node --test(\s|$)/,
  /^(python3?|\.venv\/bin\/python3?) -m (pytest|unittest)(\s|$)/,
  /^(\.venv\/bin\/)?pytest(\s|$)/,
  /^(cargo (test|check|clippy)|go (test|vet))(\s|$)/,
];

/** Chaining, redirection, substitution or destructive find options: always ask. */
const RISKY_SYNTAX = /[;&|<>`$\n]|\bfind\b.*\s-(exec|execdir|delete|ok)\b/;

/** Commands that reach the network or install software. Never allowed silently. */
const DOWNLOADS =
  /(^|\s|;|&&|\|\|?)(curl|wget|npm (i|install|add|ci)|pnpm (i|install|add)|yarn (add|install)|bun (add|install|i)|pip3? install|uv (pip|add)|brew install|apt(-get)? install|cargo install|go install|git (clone|pull|fetch)|npx(?! tsc --noEmit))(\s|$)/;

/** Arguments that point outside the project folder: absolute, home-relative or going up. */
function pointsOutside(command: string): boolean {
  return command
    .split(/\s+/)
    .slice(1)
    .some((arg) => /^["']?(\/|~|\.\.(\/|$))/.test(arg) || arg.includes("/../"));
}

function isSafeSingle(command: string): boolean {
  const c = command.trim();
  if (c === "" || RISKY_SYNTAX.test(c) || pointsOutside(c)) return false;
  return SAFE.some((re) => re.test(c));
}

/** Only pipes and plain chaining; no redirection, substitution, background jobs or new lines. */
const CHAIN_ONLY = /^(?:[^;&|<>`$\n]|\|\|?|&&|;)+$/;

/** Read-only commands and test runs, alone or joined by |, &&, || or ;. */
export function isSafeCommand(command: string): boolean {
  const c = command.trim();
  if (c === "") return false;
  if (!RISKY_SYNTAX.test(c)) return isSafeSingle(c);
  if (!CHAIN_ONLY.test(c) || /(^|[^&])&([^&]|$)/.test(c)) return false;
  return c.split(/\|\||&&|\||;/).every(isSafeSingle);
}

export function downloadsOrInstalls(command: string): boolean {
  return DOWNLOADS.test(command);
}

function within(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/**
 * True when the path stays inside the project folder, following symlinks for the part
 * that already exists (a link inside the project may point outside it).
 */
export function insideProject(root: string, path: string): boolean {
  const realRoot = existsSync(root) ? realpathSync(root) : resolve(root);
  const target = resolve(realRoot, path);
  if (!within(realRoot, target)) return false;
  let existing = target;
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  return within(realRoot, realpathSync(existing));
}

/**
 * Drops a leading "cd <project root> &&" (models often add it although commands already
 * run there), so the rest of the command is judged on its own.
 */
export function stripCdToRoot(command: string, root: string): string {
  const realRoot = existsSync(root) ? realpathSync(root) : resolve(root);
  let c = command.trim();
  while (true) {
    const m = /^cd\s+("[^"]+"|'[^']+'|\S+)\s*&&\s*/.exec(c);
    if (!m?.[1]) return c;
    const target = m[1].replace(/^["']|["']$/g, "");
    const abs = resolve(realRoot, target);
    const real = existsSync(abs) ? realpathSync(abs) : abs;
    if (real !== realRoot) return c;
    c = c.slice(m[0].length).trim();
  }
}

/** Runners whose next word(s) say what is being run: "python3 -m unittest", "npm run build". */
const TWO_WORD = new Set(["git", "npm", "pnpm", "yarn", "bun", "cargo", "go", "docker", "uv", "poetry", "make"]);

/**
 * The kind of command an "always" answer covers, e.g. "python3 -m unittest" or "npm run build".
 * Commands with chaining, redirection or substitution only ever match themselves.
 */
export function commandFamily(command: string): string {
  const c = command.trim();
  if (RISKY_SYNTAX.test(c)) return c;
  const words = c.split(/\s+/);
  const first = words[0] ?? "";
  if (/^(\.venv\/bin\/)?python3?$/.test(first) && words[1] === "-m" && words[2]) return words.slice(0, 3).join(" ");
  if (["npm", "pnpm", "yarn", "bun"].includes(first) && words[1] === "run" && words[2]) return words.slice(0, 3).join(" ");
  if (TWO_WORD.has(first) && words[1]) return words.slice(0, 2).join(" ");
  return first;
}

/** Session memory of "always" answers. */
export class Grants {
  /** Every action inside the project (downloads and outside paths still ask). */
  all = false;
  edits = false;
  families = new Set<string>();

  reset(): void {
    this.all = false;
    this.edits = false;
    this.families.clear();
  }
}

export type Need =
  | { ask: false }
  | { ask: true; kind: "edit" | "command" | "outside"; title: string; warning?: string; family?: string; exact?: boolean };

/**
 * Decides whether a tool call needs the user's approval.
 * Unknown tools are allowed: they belong to extensions that handle their own safety.
 */
export function needsApproval(toolName: string, input: Record<string, unknown>, root: string, grants: Grants): Need {
  const path = typeof input.path === "string" ? input.path : undefined;

  if (toolName === "read" || toolName === "grep" || toolName === "find" || toolName === "ls") {
    if (path && !insideProject(root, path)) {
      return { ask: true, kind: "outside", title: `Read outside the project: ${path}` };
    }
    return { ask: false };
  }

  if (toolName === "edit" || toolName === "write") {
    if (!path) return { ask: false }; // Pi rejects it anyway
    if (!insideProject(root, path)) {
      return { ask: true, kind: "outside", title: `${toolName === "edit" ? "Edit" : "Write"} outside the project: ${path}` };
    }
    if (grants.edits || grants.all) return { ask: false };
    const edits = Array.isArray(input.edits) ? input.edits.length : 0;
    const what = toolName === "edit" ? `Edit ${path} (${edits} ${edits === 1 ? "change" : "changes"})` : `Write ${path}`;
    return { ask: true, kind: "edit", title: what };
  }

  if (toolName === "bash") {
    const raw = typeof input.command === "string" ? input.command.trim() : "";
    const command = stripCdToRoot(raw, root);
    const downloads = downloadsOrInstalls(command);
    const family = commandFamily(command);
    if (!downloads && (isSafeCommand(command) || grants.all || grants.families.has(family))) return { ask: false };
    return {
      ask: true,
      kind: "command",
      title: `Run: ${raw}`,
      family,
      exact: family === command,
      ...(downloads ? { warning: "This command downloads or installs software." } : {}),
    };
  }

  return { ask: false };
}

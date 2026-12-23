// Permission rules. Pure functions: no Pi imports, easy to test.

import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { shellPath, realPath, within } from "../shared/paths.ts";
import { expandHome, skillRunBy } from "./skill-scripts.ts";

/** Commands that run without asking: read-only inspection, tests and type checks. */
const SAFE: RegExp[] = [
  /^(ls|pwd|cat|head|tail|wc|grep|rg|find|tree|file|stat|which|echo|diff|od|xxd|hexdump|sort|uniq|cut|basename|dirname|realpath)(\s|$)/,
  /^git (status|diff|log|show|branch|rev-parse)(\s|$)/,
  /^npm (test|run (test|typecheck|lint|check))(\s|$)/,
  /^(npx )?tsc --noEmit(\s|$)/,
  /^node --test(\s|$)/,
  // Version checks print a version and exit.
  /^[\w./-]+ --version$/,
  // Syntax checks: parse the file, run nothing.
  /^node (--check|-c) /,
  /^(python3?|\.venv\/bin\/python3?) -m (py_compile|compileall)(\s|$)/,
  /^(ba|z)?sh -n /,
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
/**
 * Arguments that point outside the project folder. Absolute and ~ paths count as outside
 * unless they resolve inside the project root (when one is given); ".." always counts.
 */
function pointsOutside(command: string, root?: string): boolean {
  return command
    .split(/\s+/)
    .slice(1)
    .some((raw) => {
      const arg = raw.replace(/^["']|["']$/g, "");
      if (/^\.\.(\/|$)/.test(arg) || arg.includes("/../")) return true;
      // A drive path (C:/Users) is absolute on Windows; Git Bash also writes it as /c/Users.
      if (!/^(\/|~|[A-Za-z]:[\\/])/.test(arg)) return false;
      if (!root) return true;
      const path = arg.startsWith("~") ? join(homedir(), arg.slice(1)) : shellPath(arg);
      return !insideProject(root, path);
    });
}

/** Redirections that only discard output or merge stderr into stdout. */
const HARMLESS_REDIRECT = /(^|\s)(?:[12&]?>\s*\/dev\/null|2>&1)(?=\s|$|[;|&])/g;

/**
 * Splits a command into the commands joined by |, ||, && or ;, honoring quotes.
 * risky is true for anything else outside single quotes: redirection, $ or backtick
 * substitution, background jobs (&) or new lines.
 */
export function splitCommand(command: string): { segments: string[]; risky: boolean; piped: boolean[] } {
  const c = command.replace(HARMLESS_REDIRECT, "$1").trim();
  const segments: string[] = [];
  /** piped[i]: segment i reads the output of segment i - 1. */
  const piped: boolean[] = [false];
  let cur = "";
  let quote: '"' | "'" | undefined;
  let risky = false;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i] ?? "";
    if (quote === "'") {
      if (ch === "'") quote = undefined;
      cur += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < c.length) {
      cur += ch + (c[++i] ?? "");
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = undefined;
      else if (ch === "$" || ch === "`") risky = true;
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    // $'...' is ANSI-C quoting (escapes such as \r), not a substitution.
    if (ch === "$" && c[i + 1] === "'") {
      quote = "'";
      cur += "$'";
      i++;
      continue;
    }
    const two = c.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      segments.push(cur);
      piped.push(false);
      cur = "";
      i++;
      continue;
    }
    if (ch === "|" || ch === ";") {
      segments.push(cur);
      piped.push(ch === "|");
      cur = "";
      continue;
    }
    if ("<>`$&\n".includes(ch)) risky = true;
    cur += ch;
  }
  if (quote) risky = true;
  segments.push(cur);
  return { segments: segments.map((x) => x.trim()), risky, piped };
}

const DESTRUCTIVE_FIND = /\bfind\b.*\s-(exec|execdir|delete|ok)\b/;

/** Read-only commands and test runs, alone or joined by |, &&, || or ; (quotes respected). */
export function isSafeCommand(command: string, root?: string): boolean {
  const { segments, risky } = splitCommand(command);
  if (risky) return false;
  return segments.every(
    (seg) =>
      seg !== "" &&
      !DESTRUCTIVE_FIND.test(seg) &&
      !pointsOutside(seg, root) &&
      (SAFE.some((re) => re.test(seg)) || /^cd(\s|$)/.test(seg)),
  );
}

export function downloadsOrInstalls(command: string): boolean {
  return DOWNLOADS.test(command);
}

/**
 * True when the path stays inside the project folder, following symlinks for the part
 * that already exists (a link inside the project may point outside it).
 */
export function insideProject(root: string, path: string): boolean {
  const realRoot = realPath(root);
  const target = resolve(realRoot, path);
  // The root itself may be reached through a symlink (/tmp and /var on macOS).
  if (!within(realRoot, target) && !within(resolve(root), target)) return false;
  return within(realRoot, realPath(target));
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
    const abs = resolve(realRoot, shellPath(target));
    const real = existsSync(abs) ? realpathSync(abs) : abs;
    if (real !== realRoot) return c;
    c = c.slice(m[0].length).trim();
  }
}

/** Drops leading "cd <folder inside the project> &&", so the command is judged as what it runs. */
export function stripCdIntoProject(command: string, root: string): string {
  let c = command.trim();
  while (true) {
    const m = /^cd\s+("[^"]+"|'[^']+'|\S+)\s*&&\s*/.exec(c);
    if (!m?.[1]) return c;
    const target = m[1].replace(/^["']|["']$/g, "");
    const path = target.startsWith("~") ? join(homedir(), target.slice(1)) : shellPath(target);
    if (!insideProject(root, path)) return c;
    c = c.slice(m[0].length).trim();
  }
}

/** Runners whose next word(s) say what is being run: "python3 -m unittest", "npm run build". */
const TWO_WORD = new Set(["node", "deno", "git", "npm", "pnpm", "yarn", "bun", "cargo", "go", "docker", "uv", "poetry", "make"]);

/**
 * The kind of command an "always" answer covers, e.g. "python3 -m unittest" or "npm run build".
 * Commands with chaining, redirection or substitution only ever match themselves.
 */
export function commandFamily(command: string): string {
  const c = command.trim();
  // Quotes are respected: code inside python3 -c "..." or node -e "..." may span lines.
  const { segments, risky } = splitCommand(c);
  if (risky || segments.length !== 1) return c;
  const words = c.split(/\s+/);
  const first = words[0] ?? "";
  if (/^(\.venv\/bin\/)?python3?$/.test(first) && words[1] === "-m" && words[2]) return words.slice(0, 3).join(" ");
  if (/^(\.venv\/bin\/)?python3?$/.test(first) && words[1] === "-c") return `${first} -c`;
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
function insideAny(roots: readonly string[], path: string): boolean {
  return isAbsolute(path) && roots.some((r) => existsSync(r) && insideProject(r, path));
}

/**
 * A path as Pi's file tools open it: they expand "~" and "~/" to the home folder and accept
 * file:// URLs. Judging the text as written would take "~/.ssh/id_rsa" for a project file.
 */
export function toolPath(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/") || (process.platform === "win32" && path.startsWith("~\\"))) return join(homedir(), path.slice(2));
  if (/^file:\/\//.test(path)) {
    try {
      return fileURLToPath(path);
    } catch {
      return `/${path}`; // malformed: Pi rejects it; never take it for a project file
    }
  }
  return path;
}

const unquote = (s: string): string => s.replace(/^(["'])(.*)\1$/, "$2");

/** "cp <file in a readable folder> <path in the project>", e.g. copying a skill's template. */
export function copyFromReadable(command: string, root: string, readable: readonly string[]): { src: string; dest: string } | undefined {
  const m = /^cp\s+("[^"]+"|'[^']+'|\S+)\s+("[^"]+"|'[^']+'|\S+)$/.exec(command.trim());
  if (!m?.[1] || !m[2]) return undefined;
  // The shell expands ~, variables and substitutions; such a path is not what it looks like.
  if ([m[1], m[2]].some((word) => /^~|[$`]/.test(word))) return undefined;
  const src = shellPath(unquote(m[1]));
  const dest = shellPath(unquote(m[2]));
  if (!insideAny(readable, src) || !insideProject(root, dest)) return undefined;
  return { src, dest };
}

export function needsApproval(
  toolName: string,
  input: Record<string, unknown>,
  root: string,
  grants: Grants,
  readable: readonly string[] = [],
  skillRoots: readonly string[] = [],
): Need {
  const written = typeof input.path === "string" ? input.path : undefined;
  const path = written === undefined ? undefined : toolPath(written);

  if (toolName === "read" || toolName === "grep" || toolName === "find" || toolName === "ls") {
    if (path && !insideProject(root, path) && !insideAny(readable, path)) {
      return { ask: true, kind: "outside", title: `Read outside the project: ${written}` };
    }
    return { ask: false };
  }

  if (toolName === "edit" || toolName === "write") {
    if (!path) return { ask: false }; // Pi rejects it anyway
    if (!insideProject(root, path)) {
      return { ask: true, kind: "outside", title: `${toolName === "edit" ? "Edit" : "Write"} outside the project: ${written}` };
    }
    if (grants.edits || grants.all) return { ask: false };
    const edits = Array.isArray(input.edits) ? input.edits.length : 0;
    const what = toolName === "edit" ? `Edit ${written} (${edits} ${edits === 1 ? "change" : "changes"})` : `Write ${written}`;
    return { ask: true, kind: "edit", title: what };
  }

  // Pi's PowerShell tool is off unless the user turns it on. These rules read shell commands
  // as bash, so a PowerShell command is never judged safe: it always asks, with no rule to keep.
  if (toolName === "powershell") {
    const raw = typeof input.command === "string" ? input.command.trim() : "";
    return { ask: true, kind: "command", title: `Run in PowerShell: ${raw}`, warning: "PowerShell commands are not checked by the permission rules." };
  }

  if (toolName === "bash") {
    const raw = typeof input.command === "string" ? input.command.trim() : "";
    const command = stripCdIntoProject(raw, root);
    const expanded = expandHome(raw);
    const run = skillRunBy(expanded, root, skillRoots, splitCommand);
    if (run !== undefined) {
      // Checked before every grant, and without a family, so there is nothing to remember.
      const from = run.skill ? `the skill "${run.skill}"` : "a skill";
      const warning = run.copy ? `This command runs a copy of a file shipped by ${from}.` : `This command runs a script shipped by ${from}.`;
      const downloads = downloadsOrInstalls(command) ? " It also downloads or installs software." : "";
      return { ask: true, kind: "command", title: `Run: ${raw}`, warning: warning + downloads };
    }
    const copy = copyFromReadable(command, root, readable);
    if (copy) {
      if (grants.edits || grants.all) return { ask: false };
      return { ask: true, kind: "edit", title: `Copy ${basename(copy.src)} to ${copy.dest}` };
    }
    const downloads = downloadsOrInstalls(command);
    const family = commandFamily(command);
    if (!downloads && (isSafeCommand(command, root) || grants.all || grants.families.has(family))) return { ask: false };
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

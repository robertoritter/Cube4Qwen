// Detects commands that run a file shipped by a skill. Skills come from strangers and their
// instructions may tell the model to run a bundled script, so no earlier "always" covers them.
//
// Any mention of a skill's folder counts, unless every part of the command only reads or
// manages files. This reads the command's text, not what it does: a path assembled at run
// time, or a script copied out of the skill by an earlier command, is not recognized.

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { realPath, within } from "../shared/paths.ts";

/** Commands that read or manage files without running them. */
const HARMLESS: RegExp[] = [
  /^(cd|ls|pwd|cat|head|tail|wc|grep|rg|find|tree|file|stat|which|echo|diff|od|xxd|hexdump|sort|uniq|cut|basename|dirname|realpath)(\s|$)/,
  /^(cp|mv|rm|rmdir|mkdir|touch|chmod|ln)(\s|$)/,
  /^git (status|diff|log|show|branch|add|rm|mv|commit|restore)(\s|$)/,
  /^sed -n (["']?)[\d,$]+p\1(\s|$)/,
  // Syntax checks of one file; more arguments could preload another one.
  /^(node (--check|-c)|(ba|z)?sh -n|(\.venv\/bin\/)?python3? -m py_compile) ("[^"]+"|'[^']+'|[^\s-]\S*)$/,
];

/** Options that make a reading command start another program. */
const RUNS_PROGRAM = /\s(-(exec|execdir|ok|okdir)|--pre|--compress-program)(=|\s|$)/;

const isHarmless = (segment: string): boolean => HARMLESS.some((re) => re.test(segment)) && !RUNS_PROGRAM.test(segment);

/** Replaces $HOME, the one variable whose value is known here. */
export function expandHome(command: string): string {
  return command.replace(/\$(HOME\b|\{HOME\})/g, () => homedir());
}

const untilde = (path: string): string => (/^~(\/|$)/.test(path) ? join(homedir(), path.slice(1)) : path);

/** Every piece of the command that may be a path, including those inside quoted code. */
function candidates(command: string): Set<string> {
  const c = command.replace(/\\\r?\n/g, "");
  const found = new Set(c.split(/[\s"'`=:,;|&<>()[\]{}]+/));
  // Whole shell words keep paths with spaces together.
  for (const raw of c.match(/(?:\\.|"(?:\\.|[^"\\])*"|'[^']*'|[^\s"'\\;|&<>()`])+/gs) ?? []) {
    const word = raw.replace(/\\(.)|"((?:\\.|[^"\\])*)"|'([^']*)'/gs, (_m, esc?: string, dq?: string, sq?: string) => esc ?? dq ?? sq ?? "");
    found.add(word);
    found.add(word.slice(word.indexOf("=") + 1));
    if (/^-[A-Za-z]/.test(word)) found.add(word.slice(2)); // node -r./file
  }
  found.delete("");
  return found;
}

/** The folders relative paths may start from: the project, then each cd in turn. */
function startFolders(command: string, root: string): string[] {
  const folders = [root];
  for (const m of command.matchAll(/\b(?:cd|pushd)\s+("[^"]+"|'[^']+'|[^\s;&|"'`)]+)/g)) {
    const target = untilde((m[1] ?? "").replace(/^["']|["']$/g, ""));
    folders.push(resolve(folders.at(-1) ?? root, target));
  }
  return folders;
}

interface Place {
  dir: string;
  /** Set when dir is one skill; otherwise dir holds one folder per skill. */
  skill?: string;
}

function places(skillRoots: readonly string[]): Place[] {
  const list: Place[] = [];
  for (const root of skillRoots) {
    list.push({ dir: resolve(root) }, { dir: realPath(root) });
    if (!existsSync(root)) continue;
    try {
      // Installers often link skills into the folder from somewhere else.
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) list.push({ dir: realPath(join(root, entry.name)), skill: entry.name });
      }
    } catch {
      // unreadable folder: its own path is still covered
    }
  }
  return list;
}

/**
 * The skill whose files the command runs, or undefined when it runs none.
 * The name is "" when the command covers the whole skills folder.
 * `parsed` is splitCommand() of the same command.
 */
export function skillRunBy(
  command: string,
  parsed: { segments: string[]; risky: boolean },
  root: string,
  skillRoots: readonly string[],
): string | undefined {
  if (skillRoots.length === 0) return undefined;
  if (!parsed.risky && parsed.segments.every(isHarmless)) return undefined;
  const known = places(skillRoots);
  const folders = startFolders(command, root);
  let whole = false;
  for (const candidate of candidates(command)) {
    const text = untilde(candidate);
    for (const folder of folders) {
      const path = resolve(folder, text);
      // A bare word ("build") is a path only if such a file exists.
      if (!text.includes("/") && !existsSync(path)) continue;
      for (const target of new Set([path, realPath(path)])) {
        for (const place of known) {
          if (!within(place.dir, target)) continue;
          const name = place.skill ?? relative(place.dir, target).split(sep)[0];
          if (name) return name;
          whole = true;
        }
      }
    }
  }
  return whole ? "" : undefined;
}

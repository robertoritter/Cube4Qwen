// Detects commands that run a file shipped by a skill. Skills come from strangers and their
// instructions may tell the model to run a bundled script, so no earlier "always" covers them.
//
// A command counts when a part of it that is not plain reading or file management names a
// skill's folder, runs inside it, receives a skill file through a pipe, follows a copy made
// in the same command, or names a file whose content equals a skill's file (a copy made
// earlier, by any means). This reads the command's text and the files it names: a copy that
// was edited, or a path built while the command runs, is not recognized.

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { shellPath, realPath, within } from "../shared/paths.ts";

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

/** Harmless commands that leave a copy behind. */
const COPIES = /^(cp|mv|ln)(\s|$)/;

/** Commands that may receive a skill's file through a pipe: they show, store or transform it. */
const SINKS = /^(tee|less|more|pbcopy|jq|tr|nl|column|fold|rev|tac|shasum|sha256sum|md5|md5sum|base64)(\s|$)/;

const GLOB = /[*?[{]/;
const MAX_COPY_BYTES = 1024 * 1024;
const MAX_WALK = 20_000;

const isHarmless = (segment: string): boolean => HARMLESS.some((re) => re.test(segment)) && !RUNS_PROGRAM.test(segment);

/** Replaces $HOME, the one variable whose value is known here. */
export function expandHome(command: string): string {
  // Forward slashes: in a shell command a backslash is an escape, not a separator.
  return command.replace(/\$(HOME\b|\{HOME\})/g, () => homedir().replaceAll("\\", "/"));
}

// Forward slashes on every system: the code below tells a path from a bare word by its "/".
const untilde = (path: string): string => (/^~(\/|$)/.test(path) ? join(homedir(), path.slice(1)).replaceAll("\\", "/") : shellPath(path));

/** Every piece of the text that may be a path, including those inside quoted code. */
function candidates(text: string): Set<string> {
  const c = text.replace(/\\\r?\n/g, "");
  const found = new Set(c.split(/[\s"'`=:,;|&<>()[\]{}]+/));
  // Whole shell words keep paths with spaces, wildcards and braces together.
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

/** One path segment with shell wildcards, as a pattern. */
function segmentPattern(segment: string): RegExp {
  const source = segment
    .replace(/[.+^$()|\\]/g, "\\$&")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\{([^{}]*)\}/g, (_m, list: string) => `(?:${list.split(",").join("|")})`);
  try {
    return new RegExp(`^${source}$`);
  } catch {
    return /^[^/]*$/; // not a pattern we can read: assume it matches
  }
}

/** The skill a path with wildcards may reach inside a place ("" when it may be any of them). */
function globInside(pattern: string, place: Place): string | undefined {
  const want = pattern.split(sep).filter(Boolean);
  const have = place.dir.split(sep).filter(Boolean);
  for (let i = 0; i < have.length; i++) {
    const segment = want[i];
    if (segment === undefined) return undefined; // names a folder above the skills
    if (segment.includes("**")) return place.skill ?? "";
    if (!segmentPattern(segment).test(have[i] ?? "")) return undefined;
  }
  const next = want[have.length];
  return place.skill ?? (next && !GLOB.test(next) ? next : "");
}

/** Everything known about the command's surroundings. */
interface Scene {
  folders: string[];
  known: Place[];
}

/** The skill a path belongs to, "" for the skills folder itself, undefined when outside. */
function skillAt(path: string, known: Place[]): string | undefined {
  let whole = false;
  for (const target of new Set([path, realPath(path)])) {
    for (const place of known) {
      if (!within(place.dir, target)) continue;
      const name = place.skill ?? relative(place.dir, target).split(sep)[0];
      if (name) return name;
      whole = true;
    }
  }
  return whole ? "" : undefined;
}

/** The skill whose folder the text names, "" for the whole skills folder, undefined for none. */
function skillNamed(text: string, scene: Scene): string | undefined {
  let whole = false;
  for (const candidate of candidates(text)) {
    const piece = untilde(candidate);
    for (const folder of scene.folders) {
      const path = resolve(folder, piece);
      if (GLOB.test(piece)) {
        if (!piece.includes("/")) continue; // "*.mjs" stays in the folder it is typed in
        for (const place of scene.known) {
          const name = globInside(path, place);
          if (name) return name;
          if (name === "") whole = true;
        }
        continue;
      }
      // A bare word ("build") is a path only if such a file exists.
      if (!piece.includes("/") && !existsSync(path)) continue;
      const name = skillAt(path, scene.known);
      if (name) return name;
      if (name === "") whole = true;
    }
  }
  return whole ? "" : undefined;
}

/** Calls back for every file inside the skill folders, until the callback returns true. */
function eachSkillFile(known: Place[], visit: (path: string, size: number, skill: string) => boolean): void {
  const seen = new Set<string>();
  let budget = MAX_WALK;
  function walk(dir: string, skill: string | undefined): boolean {
    if (seen.has(dir)) return false;
    seen.add(dir);
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return false;
    }
    for (const name of names) {
      if (--budget < 0) return true;
      const path = join(dir, name);
      try {
        const stat = lstatSync(path);
        if (stat.isDirectory()) {
          if (walk(path, skill ?? name)) return true;
        } else if (stat.isFile() && skill !== undefined && visit(path, stat.size, skill)) {
          return true;
        }
      } catch {
        // unreadable entry: skip it
      }
    }
    return false;
  }
  for (const place of known) if (walk(place.dir, place.skill)) return;
}

/** The skill that ships a file with the same content as one the text names. */
function copyNamed(text: string, scene: Scene): string | undefined {
  const files = new Map<string, number>();
  for (const candidate of candidates(text)) {
    const piece = untilde(candidate);
    if (GLOB.test(piece)) continue;
    for (const folder of scene.folders) {
      const path = resolve(folder, piece);
      try {
        const stat = lstatSync(path);
        if (stat.isFile() && stat.size > 0 && stat.size <= MAX_COPY_BYTES) files.set(path, stat.size);
      } catch {
        // not a file
      }
    }
  }
  if (files.size === 0) return undefined;
  const sizes = new Set(files.values());
  const contents = new Map<string, Buffer>();
  let found: string | undefined;
  eachSkillFile(scene.known, (path, size, skill) => {
    if (!sizes.has(size)) return false;
    let original: Buffer;
    try {
      original = readFileSync(path);
    } catch {
      return false;
    }
    for (const [file, fileSize] of files) {
      if (fileSize !== size) continue;
      try {
        let content = contents.get(file);
        if (!content) contents.set(file, (content = readFileSync(file)));
        if (content.equals(original)) {
          found = skill;
          return true;
        }
      } catch {
        // gone meanwhile
      }
    }
    return false;
  });
  return found;
}

export interface SkillRun {
  /** The skill's name; "" when the command covers the whole skills folder. */
  skill: string;
  /** True when the file is a copy kept outside the skill's folder. */
  copy: boolean;
}

type Split = (command: string) => { segments: string[]; risky: boolean; piped: boolean[] };

/**
 * The skill whose files the command runs, or undefined when it runs none.
 * `split` is splitCommand() from policy.ts.
 */
export function skillRunBy(command: string, root: string, skillRoots: readonly string[], split: Split): SkillRun | undefined {
  if (skillRoots.length === 0) return undefined;
  const scene: Scene = { folders: startFolders(command, root), known: places(skillRoots) };
  const run = (skill: string): SkillRun => ({ skill, copy: false });
  const copyOf = (text: string): SkillRun | undefined => {
    const skill = copyNamed(text, scene);
    return skill === undefined ? undefined : { skill, copy: true };
  };

  // Writing a file is not running one: ">" and ">>" do not make the command unreadable here.
  // ">(" starts a program and ">&" is left to the splitter.
  const writes = />(?![&(])/.test(command);
  const parsed = split(command.replace(/>(?![&(])/g, " "));
  if (parsed.risky) {
    // Substitutions, variables or input redirection: any mention counts.
    const skill = skillNamed(command, scene);
    return skill === undefined ? copyOf(command) : run(skill);
  }

  // A cd into a skill's folder makes everything after it run there.
  const cwd = scene.folders.slice(1).map((folder) => skillAt(folder, scene.known)).find((name) => name !== undefined);
  let flow: string | undefined; // a skill's file is coming down the pipe
  let taken: string | undefined; // a copy was made earlier in this command
  const active: string[] = [];
  for (const [i, segment] of parsed.segments.entries()) {
    if (!parsed.piped[i]) flow = undefined;
    const here = skillNamed(segment, scene);
    if (isHarmless(segment)) {
      if (here !== undefined) flow = here;
      if (flow !== undefined && (writes || (here !== undefined && COPIES.test(segment)))) taken = flow;
      continue;
    }
    const skill = here ?? cwd ?? taken;
    if (skill !== undefined) return run(skill);
    if (flow !== undefined) {
      if (!SINKS.test(segment)) return run(flow);
      taken = flow; // tee and the like may keep a copy
      continue;
    }
    active.push(segment);
  }
  return active.length > 0 ? copyOf(active.join("\n")) : undefined;
}

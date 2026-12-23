// Read before edit: which files the model has seen, and whether they changed since.
// No Pi imports.

import { statSync } from "node:fs";
import { resolve } from "node:path";
import { toolPath } from "../permissions/policy.ts";

/** A file's state when the model last saw it. */
interface Seen {
  mtimeMs: number;
  size: number;
}

function stateOf(file: string): Seen | undefined {
  try {
    const stat = statSync(file);
    return stat.isFile() ? { mtimeMs: stat.mtimeMs, size: stat.size } : undefined;
  } catch {
    return undefined;
  }
}

/** The file a tool's path argument names, as Pi resolves it. */
export function fileOf(cwd: string, path: string): string {
  return resolve(cwd, toolPath(path.replace(/^@/, "")));
}

/** Files a shell command shows in full or in part: cat, head, tail, nl, sed -n. */
export function filesShownBy(command: string, cwd: string): string[] {
  const files: string[] = [];
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().split(/\s+/);
    const program = words[0] ?? "";
    const shows = /^(cat|head|tail|nl)$/.test(program) || (program === "sed" && words[1] === "-n");
    if (!shows) continue;
    for (const word of words.slice(1)) {
      if (word.startsWith("-") || /[<>$`*?]/.test(word)) continue;
      const file = fileOf(cwd, word.replace(/^(['"])(.*)\1$/, "$2"));
      if (stateOf(file)) files.push(file);
    }
  }
  return files;
}

export class SeenFiles {
  private readonly seen = new Map<string, Seen>();

  /** The model has the file's current content: it read it, or it just wrote it. */
  note(file: string): void {
    const state = stateOf(file);
    if (state) this.seen.set(file, state);
    else this.seen.delete(file);
  }

  /** The model no longer remembers what it read (the conversation was compacted). */
  forget(): void {
    this.seen.clear();
  }

  /** Why the file must be read before it is changed, or undefined when it may be changed. */
  problem(file: string, shown: string): string | undefined {
    const now = stateOf(file);
    if (!now) return undefined; // a new file: nothing to read
    const then = this.seen.get(file);
    if (!then) return `Read the file first: ${shown} has not been read in this session. Read it, then try again.`;
    if (then.mtimeMs !== now.mtimeMs || then.size !== now.size) {
      return `Read the file first: ${shown} changed since you last read it. Read it again, then try again.`;
    }
    return undefined;
  }
}

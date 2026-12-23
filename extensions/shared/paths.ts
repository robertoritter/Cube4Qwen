// Path helpers that follow symlinks.

import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export function within(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/**
 * A path as a command written for Git Bash names it, turned into one Windows understands:
 * "/c/Users/me" is C:/Users/me there. Anything else, and every path on other systems, is unchanged.
 */
export function shellPath(path: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32") return path;
  const drive = /^\/([A-Za-z])(\/.*)?$/.exec(path);
  return drive ? `${drive[1]}:${drive[2] ?? "/"}` : path;
}

/** The real path, following symlinks for the part that already exists. */
export function realPath(path: string): string {
  let existing = resolve(path);
  let rest = "";
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    rest = join(basename(existing), rest);
    existing = parent;
  }
  return join(realpathSync.native(existing), rest);
}

// The project map: a short list of files and their main symbols, so the model knows where
// to look instead of searching at every step. Kept small on purpose. Pure apart from
// reading the project folder.

import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { extname, join } from "node:path";

const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "target", "vendor", "venv", "env", "coverage", "__pycache__", "Pods", "DerivedData"]);
const SKIP_FILES = /\.(lock|log|map|min\.js|png|jpe?g|gif|ico|svg|webp|pdf|zip|gz|tgz|woff2?|ttf|pyc|so|dylib|dll|exe|bin|db|sqlite)$|^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i;

const MAX_ENTRIES = 3000;
const MAX_READ = 64 * 1024;
export const MAP_CHARS = 2400;

/** Top-level definitions, by file extension. The name is the last capture group. */
const SYMBOLS: Record<string, RegExp> = {
  ".py": /^(?:async )?(?:def|class) (\w+)/gm,
  ".go": /^(?:func (?:\([^)]*\) )?|type )(\w+)/gm,
  ".rs": /^(?:pub(?:\([a-z]+\))? )?(?:async )?(?:fn|struct|enum|trait) (\w+)/gm,
  ".rb": /^(?:class|module|def) ([\w.]+)/gm,
  ".java": /^(?:public |final |abstract )*(?:class|interface|enum|record) (\w+)/gm,
  ".kt": /^(?:public |internal |data |open |sealed )*(?:class|interface|object|fun) (\w+)/gm,
  ".cs": /^\s*(?:public |internal |static |sealed |abstract )*(?:class|interface|enum|record|struct) (\w+)/gm,
  ".php": /^(?:abstract |final )?(?:class|interface|trait|function) (\w+)/gm,
  ".swift": /^(?:public |final |open )*(?:class|struct|enum|protocol|func) (\w+)/gm,
};
const JS = /^(?:export (?:default )?)?(?:async )?(?:function\*?|class|interface|type|enum) (\w+)|^export (?:const|let) (\w+)/gm;
for (const ext of [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts"]) SYMBOLS[ext] = JS;

const isTest = (path: string): boolean => /(^|\/)(tests?|__tests__|spec)\/|(^|\/)test[_-][^/]*$|[._-](test|spec)\.[a-z]+$/i.test(path);

function head(file: string): string {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const buffer = Buffer.alloc(MAX_READ);
    return buffer.toString("utf8", 0, readSync(fd, buffer, 0, MAX_READ, 0));
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function symbolsOf(path: string, content: string): string[] {
  const pattern = SYMBOLS[extname(path).toLowerCase()];
  if (!pattern) return [];
  const found: string[] = [];
  for (const match of content.matchAll(pattern)) {
    const name = match[1] ?? match[2];
    if (name && !name.startsWith("_") && !found.includes(name)) found.push(name);
  }
  return found;
}

/** Project files, relative, in name order; hidden entries and dependency folders are skipped. */
export function listFiles(root: string): { files: string[]; complete: boolean } {
  const files: string[] = [];
  let seen = 0;
  let complete = true;
  const walk = (dir: string, prefix: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of entries) {
      if (name.startsWith(".") || SKIP_DIRS.has(name)) continue;
      if (++seen > MAX_ENTRIES) {
        complete = false;
        return;
      }
      const full = join(dir, name);
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) walk(full, `${prefix}${name}/`);
      else if (stat.isFile() && !SKIP_FILES.test(name)) files.push(prefix + name);
    }
  };
  walk(root, "");
  return { files, complete };
}

function render(root: string, files: string[], perFile: number): string[] {
  return files.map((path) => {
    if (perFile === 0 || isTest(path)) return path;
    const symbols = symbolsOf(path, head(join(root, path)));
    if (symbols.length === 0) return path;
    const shown = symbols.slice(0, perFile).join(", ");
    return `${path}: ${shown}${symbols.length > perFile ? ", …" : ""}`;
  });
}

/** Folders with their file counts, for projects too large to list file by file. */
function byFolder(files: string[]): string[] {
  const counts = new Map<string, number>();
  for (const path of files) {
    const parts = path.split("/");
    const key = parts.length === 1 ? path : `${parts.slice(0, Math.min(2, parts.length - 1)).join("/")}/`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([key, n]) => (key.endsWith("/") ? `${key} (${n} ${n === 1 ? "file" : "files"})` : key));
}

/** The map text, within `budget` characters; undefined for an empty folder. */
export function projectMap(root: string, budget = MAP_CHARS): string | undefined {
  const { files, complete } = listFiles(root);
  if (files.length === 0) return undefined;
  // Most detail first; give up symbols, then single files, to stay within the budget.
  let lines: string[] = [];
  for (const attempt of [() => render(root, files, 8), () => render(root, files, 3), () => render(root, files, 0), () => byFolder(files)]) {
    lines = attempt();
    if (lines.join("\n").length <= budget) break;
  }
  let dropped = 0;
  while (lines.join("\n").length > budget && lines.length > 1) {
    lines.pop();
    dropped++;
  }
  if (dropped > 0) lines.push(`… and ${dropped} more`);
  if (!complete) lines.push("(large project: only part of it was listed)");
  return lines.join("\n");
}

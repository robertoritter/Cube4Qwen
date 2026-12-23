// Folders outside the project the model may read without asking, such as skill folders.
// Kept on globalThis so every extension sees the same set, however Pi loads modules.

const KEY = Symbol.for("castaway.readableRoots");

export function readableRoots(): Set<string> {
  const g = globalThis as Record<symbol, Set<string> | undefined>;
  g[KEY] ??= new Set<string>();
  return g[KEY];
}

const SKILLS_KEY = Symbol.for("castaway.skillRoots");

/** Folders that hold skills, one subfolder each. Running anything inside them always asks. */
export function skillRoots(): Set<string> {
  const g = globalThis as Record<symbol, Set<string> | undefined>;
  g[SKILLS_KEY] ??= new Set<string>();
  return g[SKILLS_KEY];
}

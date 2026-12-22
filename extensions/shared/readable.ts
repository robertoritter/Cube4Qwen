// Folders outside the project the model may read without asking, such as skill folders.
// Kept on globalThis so every extension sees the same set, however Pi loads modules.

const KEY = Symbol.for("cube4qwen.readableRoots");

export function readableRoots(): Set<string> {
  const g = globalThis as Record<symbol, Set<string> | undefined>;
  g[KEY] ??= new Set<string>();
  return g[KEY];
}

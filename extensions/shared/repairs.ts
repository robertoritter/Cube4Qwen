// How many tool calls were repaired in this session, for /castaway.
// Kept on globalThis so every extension sees the same number, however Pi loads modules.

const KEY = Symbol.for("castaway.toolRepairs");

type Store = Record<symbol, number | undefined>;

export function countRepairs(n: number): void {
  const g = globalThis as Store;
  g[KEY] = (g[KEY] ?? 0) + n;
}

export function repairCount(): number {
  return (globalThis as Store)[KEY] ?? 0;
}

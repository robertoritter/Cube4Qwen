// Lets one extension ask which project files changed since the current request began.
// The undo extension answers from its snapshots. Kept on globalThis so every extension
// sees the same function, however Pi loads modules.

const KEY = Symbol.for("castaway.changeProbe");

/** Paths, relative to the project, changed since the request began; undefined when unknown. */
export type ChangeProbe = () => Promise<string[] | undefined>;

type Store = Record<symbol, ChangeProbe | undefined>;

export function setChangeProbe(probe: ChangeProbe | undefined): void {
  (globalThis as Store)[KEY] = probe;
}

export async function changedInRequest(): Promise<string[] | undefined> {
  try {
    return await (globalThis as Store)[KEY]?.();
  } catch {
    return undefined;
  }
}

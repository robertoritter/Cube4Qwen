// How the project's checks ended in the current request, when Castaway ran them itself.
// Kept on globalThis so every extension sees the same value, however Pi loads modules.

const KEY = Symbol.for("castaway.checksOutcome");

export type ChecksOutcome = "passed" | "failed";

type Store = Record<symbol, ChecksOutcome | undefined>;

export function setChecksOutcome(outcome: ChecksOutcome | undefined): void {
  (globalThis as Store)[KEY] = outcome;
}

export function checksOutcome(): ChecksOutcome | undefined {
  return (globalThis as Store)[KEY];
}

// The mode the current request runs in ("normal", "plan" or a skill's name), for extensions
// other than the one that owns modes. Kept on globalThis so all of them see the same value.

const KEY = Symbol.for("castaway.mode");

type Store = Record<symbol, string | undefined>;

export function setCurrentMode(name: string): void {
  (globalThis as Store)[KEY] = name;
}

export function currentMode(): string {
  return (globalThis as Store)[KEY] ?? "normal";
}

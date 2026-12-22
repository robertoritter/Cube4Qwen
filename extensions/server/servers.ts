// Several model servers in one file: <agent dir>/cube4qwen.json.
//   { "servers": { "main": {...}, "cascade": {...} }, "active": "main", "modeModels": { "plan": "cube4qwen-cascade/model" } }
// A file from earlier versions (one "server") is read as the "main" server.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Cube4QwenConfig } from "./config.ts";
import { configPath, parseProfile } from "./config.ts";

export const MAIN = "main";

export interface ServersFile {
  servers: Record<string, Cube4QwenConfig>;
  active: string;
  /** Mode name -> "provider/model" to switch to when that mode is picked. */
  modeModels: Record<string, string>;
}

export function isServerName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,23}$/.test(name);
}

/** Pi provider id: the main server keeps the original id, so saved model choices still match. */
export function providerId(name: string): string {
  return name === MAIN ? "cube4qwen" : `cube4qwen-${name}`;
}

export function serverOfProvider(provider: string | undefined): string | undefined {
  if (provider === "cube4qwen") return MAIN;
  return provider?.startsWith("cube4qwen-") ? provider.slice("cube4qwen-".length) : undefined;
}

/** Process-only variable holding a server's resolved key (never written to disk). */
export function runtimeKeyEnv(name: string): string {
  return name === MAIN ? "CUBE4QWEN_RUNTIME_KEY" : `CUBE4QWEN_RUNTIME_KEY_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export function emptyServers(): ServersFile {
  return { servers: {}, active: MAIN, modeModels: {} };
}

export function loadServers(dir: string): ServersFile | undefined {
  const file = configPath(dir);
  if (!existsSync(file)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as { servers?: unknown; active?: unknown; modeModels?: unknown };
  if (typeof r.servers === "object" && r.servers !== null) {
    const servers: Record<string, Cube4QwenConfig> = {};
    for (const [name, value] of Object.entries(r.servers)) {
      const profile = parseProfile(value);
      if (profile && isServerName(name)) servers[name] = profile;
    }
    const names = Object.keys(servers);
    if (names.length === 0) return undefined;
    const active = typeof r.active === "string" && r.active in servers ? r.active : (names[0] as string);
    const modeModels: Record<string, string> = {};
    if (typeof r.modeModels === "object" && r.modeModels !== null) {
      for (const [mode, model] of Object.entries(r.modeModels)) if (typeof model === "string") modeModels[mode] = model;
    }
    return { servers, active, modeModels };
  }
  const legacy = parseProfile(raw);
  return legacy ? { servers: { [MAIN]: legacy }, active: MAIN, modeModels: {} } : undefined;
}

export function saveServers(dir: string, data: ServersFile): void {
  const file = configPath(dir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
}

/** Remembers (or with undefined, forgets) the model to use in a mode. */
export function setModeModel(dir: string, mode: string, model: string | undefined): void {
  const data = loadServers(dir);
  if (!data) return;
  if (model) data.modeModels[mode] = model;
  else delete data.modeModels[mode];
  saveServers(dir, data);
}

// Several model servers in one file: <agent dir>/castaway.json.
//   { "servers": { "main": {...}, "cascade": {...} }, "active": "main", "modeModels": { "plan": "castaway-cascade/model" } }
// A file from earlier versions (one "server") is read as the "main" server.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CastawayConfig } from "./config.ts";
import { configPath, parseProfile } from "./config.ts";
import { parseSampling, type Sampling } from "./sampling.ts";

export const MAIN = "main";

export interface ServersFile {
  servers: Record<string, CastawayConfig>;
  active: string;
  /** Mode name -> "provider/model" to switch to when that mode is picked. */
  modeModels: Record<string, string>;
  /** Sampling values per mode, or "default" for all (see sampling.ts). */
  sampling?: Record<string, Sampling>;
}

export function isServerName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,23}$/.test(name);
}

/** Pi provider id: the main server keeps the original id, so saved model choices still match. */
/** Why a typed name can't be used for a new server, or undefined if it can. */
export function nameProblem(name: string, existing: string[]): string | undefined {
  if (/^(https?:\/\/|localhost\b|\d+\.\d+\.)/.test(name) || name.includes(":") || name.includes("/")) {
    return 'That looks like an address. First give the server a short name (like "mac"); the address comes next.';
  }
  if (existing.includes(name)) return `There is already a server named "${name}". Pick another name, or use /setup to change it.`;
  if (!isServerName(name)) {
    return `"${name}" can't be used as a name: use lowercase letters, digits and -, up to 24 characters (like "mac" or "office-pc").`;
  }
  return undefined;
}

export function providerId(name: string): string {
  return name === MAIN ? "castaway" : `castaway-${name}`;
}

export function serverOfProvider(provider: string | undefined): string | undefined {
  if (provider === "castaway") return MAIN;
  return provider?.startsWith("castaway-") ? provider.slice("castaway-".length) : undefined;
}

/**
 * Takes a server out of the file: its entry, the modes that were set to use its models, and
 * the active choice when it was this one. Returns why it can't be done, or undefined when done.
 */
export function removeServer(data: ServersFile, name: string): string | undefined {
  if (!(name in data.servers)) return `No server "${name}".`;
  if (Object.keys(data.servers).length === 1) return "That is the only server; use /setup to change it.";
  delete data.servers[name];
  const prefix = `${providerId(name)}/`;
  for (const [mode, model] of Object.entries(data.modeModels)) if (model.startsWith(prefix)) delete data.modeModels[mode];
  if (data.active === name) data.active = Object.keys(data.servers)[0] as string;
  return undefined;
}

/** Process-only variable holding a server's resolved key (never written to disk). */
export function runtimeKeyEnv(name: string): string {
  return name === MAIN ? "CASTAWAY_RUNTIME_KEY" : `CASTAWAY_RUNTIME_KEY_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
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
    const servers: Record<string, CastawayConfig> = {};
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
    const sampling = parseSampling((raw as { sampling?: unknown }).sampling);
    return { servers, active, modeModels, ...(Object.keys(sampling).length > 0 ? { sampling } : {}) };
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

/** Servers asked when Castaway starts: the active one and those a mode is set to use. */
export function neededAtStart(data: ServersFile): string[] {
  const names = new Set<string>();
  if (data.active in data.servers) names.add(data.active);
  for (const model of Object.values(data.modeModels)) {
    const name = serverOfProvider(model.slice(0, model.indexOf("/")));
    if (name && name in data.servers) names.add(name);
  }
  return [...names];
}

/**
 * The model a conversation was last using, read from its entries (root to leaf): undefined
 * for one with no messages yet, whose model was nobody's choice.
 */
export function conversationModel(entries: readonly unknown[]): { provider: string; id: string } | undefined {
  let found: { provider: string; id: string } | undefined;
  let talked = false;
  for (const raw of entries) {
    const entry = raw as { type?: string; provider?: unknown; modelId?: unknown; message?: { role?: string; provider?: unknown; model?: unknown } };
    if (entry.type === "model_change" && typeof entry.provider === "string" && typeof entry.modelId === "string") {
      found = { provider: entry.provider, id: entry.modelId };
    } else if (entry.type === "message") {
      talked = true;
      const m = entry.message;
      if (m?.role === "assistant" && typeof m.provider === "string" && typeof m.model === "string") found = { provider: m.provider, id: m.model };
    }
  }
  return talked ? found : undefined;
}

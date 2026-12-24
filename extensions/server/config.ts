// Castaway's own settings file: <agent dir>/castaway.json.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Reasoning } from "./probe.ts";

export type ServerType = "llamacpp" | "lmstudio" | "ollama" | "openai-compatible";

/**
 * Where the API key comes from:
 * - none: the server has no key
 * - stored: pasted during setup, kept in <agent dir>/auth.json (mode 600)
 * - env: read from the named environment variable
 * CASTAWAY_API_KEY, when set, always wins.
 */
export type KeySource = { from: "none" } | { from: "stored" } | { from: "env"; name: string };

export interface ServerConfig {
  type: ServerType;
  baseUrl: string;
  key: KeySource;
}

export interface Detected {
  model: string;
  reasoning: Reasoning;
}

export interface CastawayConfig {
  server: ServerConfig;
  model?: string;
  /** Cached results of probes that cost a model call. */
  detected?: Detected;
}

export const SERVER_LABELS: Record<ServerType, string> = {
  llamacpp: "llama.cpp (llama-server)",
  lmstudio: "LM Studio",
  ollama: "Ollama",
  "openai-compatible": "Other OpenAI-compatible server",
};

export const DEFAULT_URLS: Record<ServerType, string> = {
  llamacpp: "http://127.0.0.1:8080/v1",
  lmstudio: "http://127.0.0.1:1234/v1",
  ollama: "http://127.0.0.1:11434/v1",
  "openai-compatible": "http://127.0.0.1:8000/v1",
};

/** Same rule as the launcher, which also exports CASTAWAY_AGENT_DIR for us. */
export function agentDir(env: NodeJS.ProcessEnv = process.env): string {
  const fromLauncher = env.CASTAWAY_AGENT_DIR?.trim();
  if (fromLauncher) return resolve(fromLauncher);
  const custom = env.CASTAWAY_HOME?.trim();
  return custom ? resolve(custom) : join(homedir(), ".castaway");
}

export function configPath(dir: string): string {
  return join(dir, "castaway.json");
}

/** Adds /v1 when missing and drops trailing slashes. */
export function normalizeBaseUrl(url: string): string {
  let u = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  if (!/\/v1$/.test(u)) u = `${u}/v1`;
  return u;
}

function isServerType(value: unknown): value is ServerType {
  return typeof value === "string" && value in SERVER_LABELS;
}

/** One server's settings from parsed JSON; undefined when invalid. */
export function parseProfile(raw: unknown): CastawayConfig | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Partial<CastawayConfig>;
  const server = r.server;
  if (!server || !isServerType(server.type) || typeof server.baseUrl !== "string") return undefined;
  return {
    server: { type: server.type, baseUrl: normalizeBaseUrl(server.baseUrl), key: parseKeySource(server) },
    ...(typeof r.model === "string" ? { model: r.model } : {}),
    ...(r.detected ? { detected: r.detected } : {}),
  };
}

/** The single-server file of earlier versions. Returns undefined when the file is missing or invalid. */
export function loadConfig(dir: string): CastawayConfig | undefined {
  const file = configPath(dir);
  if (!existsSync(file)) return undefined;
  try {
    return parseProfile(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return undefined;
  }
}

export function saveConfig(dir: string, config: CastawayConfig): void {
  const file = configPath(dir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

function parseKeySource(server: Partial<ServerConfig> & { apiKeyEnv?: unknown }): KeySource {
  const key = server.key as Partial<KeySource> | undefined;
  if (key?.from === "stored") return { from: "stored" };
  if (key?.from === "env" && typeof (key as { name?: unknown }).name === "string" && isEnvName((key as { name: string }).name)) {
    return { from: "env", name: (key as { name: string }).name };
  }
  // Older config files stored only the variable name.
  if (typeof server.apiKeyEnv === "string" && isEnvName(server.apiKeyEnv)) return { from: "env", name: server.apiKeyEnv };
  return { from: "none" };
}

/** Fixed variable name that overrides every other key source. */
export const KEY_ENV = "CASTAWAY_API_KEY";

export function authPath(dir: string): string {
  return join(dir, "auth.json");
}

type AuthFile = { apiKey?: string; keys?: Record<string, string> };

function readAuth(dir: string): AuthFile {
  try {
    const raw = JSON.parse(readFileSync(authPath(dir), "utf8")) as AuthFile;
    return typeof raw === "object" && raw !== null ? raw : {};
  } catch {
    return {};
  }
}

/** Keys are stored per server; the main server keeps the original "apiKey" field. */
export function saveStoredKey(dir: string, key: string, server = "main"): void {
  mkdirSync(dir, { recursive: true });
  const auth = readAuth(dir);
  if (server === "main") auth.apiKey = key;
  else auth.keys = { ...(auth.keys ?? {}), [server]: key };
  writeFileSync(authPath(dir), `${JSON.stringify(auth)}\n`, { mode: 0o600 });
}

/** Forgets the key pasted for a server, when it is removed. */
export function forgetStoredKey(dir: string, server = "main"): void {
  if (!existsSync(authPath(dir))) return;
  const auth = readAuth(dir);
  if (server === "main") delete auth.apiKey;
  else if (auth.keys) delete auth.keys[server];
  writeFileSync(authPath(dir), `${JSON.stringify(auth)}\n`, { mode: 0o600 });
}

export function loadStoredKey(dir: string, server = "main"): string | undefined {
  const auth = readAuth(dir);
  const key = server === "main" ? auth.apiKey : auth.keys?.[server];
  return typeof key === "string" && key !== "" ? key : undefined;
}

/**
 * Resolves the key to use right now, or undefined when the server needs none.
 * CASTAWAY_API_KEY overrides the main server's key only.
 */
export function resolveKey(dir: string, source: KeySource, env: NodeJS.ProcessEnv = process.env, server = "main"): string | undefined {
  const fixed = env[KEY_ENV]?.trim();
  if (fixed && server === "main") return fixed;
  if (source.from === "stored") return loadStoredKey(dir, server);
  if (source.from === "env") return env[source.name]?.trim() || undefined;
  return undefined;
}

/** Variables already set in this terminal that look like API keys, for setup to offer. */
export function keyVariables(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.keys(env)
    .filter((name) => /API_KEY$/.test(name) && (env[name] ?? "").trim() !== "")
    .sort();
}

/** Valid environment variable name, e.g. LLAMACPP_API_KEY. */
export function isEnvName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}


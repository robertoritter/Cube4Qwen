// Server extension: first-run setup, provider registration and the /cube4qwen status command.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Cube4QwenConfig, KeySource, ServerType } from "./config.ts";
import {
  agentDir,
  DEFAULT_URLS,
  KEY_ENV,
  keyVariables,
  loadConfig,
  normalizeBaseUrl,
  resolveKey,
  saveConfig,
  saveStoredKey,
  SERVER_LABELS,
} from "./config.ts";
import { fetchContextSize, fetchModels, probeReasoning, ProbeError } from "./probe.ts";
import type { Reasoning } from "./probe.ts";
import type { ServerInfo } from "./provider.ts";
import {
  buildProvider,
  FALLBACK_CONTEXT,
  PLACEHOLDER_MODEL,
  placeholderProvider,
  PROVIDER_ID,
  RUNTIME_KEY_ENV,
  withThinkingOff,
} from "./provider.ts";
import { packageVersion } from "../shared/version.ts";

type Status =
  | { state: "unconfigured" }
  | { state: "error"; config: Cube4QwenConfig; message: string }
  | { state: "ready"; config: Cube4QwenConfig; info: ServerInfo; model: string };

function describeKey(source: KeySource): string {
  if (process.env[KEY_ENV]?.trim()) return `from $${KEY_ENV}`;
  if (source.from === "stored") return "stored by Cube4Qwen (auth.json)";
  if (source.from === "env") return `from $${source.name}`;
  return "none";
}

function describeReasoning(r: Reasoning): string {
  if (r.kind === "any") return "standard levels";
  if (r.kind === "levels") return r.levels.join(", ");
  return "server default (reasoning_effort not sent)";
}

/** Probes the server and registers the provider. Never throws. */
async function connect(pi: ExtensionAPI, dir: string, config: Cube4QwenConfig, forceProbe = false): Promise<Status> {
  const key = resolveKey(dir, config.server.key);
  const source = config.server.key;
  if (!key && source.from === "env") {
    return { state: "error", config, message: `Environment variable ${source.name} is not set in this terminal.` };
  }
  if (!key && source.from === "stored") {
    return { state: "error", config, message: "The stored API key is missing. Run /setup to enter it again." };
  }
  if (key) process.env[RUNTIME_KEY_ENV] = key;
  else delete process.env[RUNTIME_KEY_ENV];
  try {
    const models = await fetchModels(config.server.baseUrl, key);
    if (models.length === 0) return { state: "error", config, message: "The server lists no models." };
    const model = config.model && models.includes(config.model) ? config.model : (models[0] as string);
    const contextWindow = await fetchContextSize(config.server.baseUrl, key);

    let reasoning: Reasoning;
    if (!forceProbe && config.detected?.model === model) {
      reasoning = config.detected.reasoning;
    } else {
      reasoning = await probeReasoning(config.server.baseUrl, model, key);
      config = { ...config, model, detected: { model, reasoning } };
      saveConfig(dir, config);
    }

    const info: ServerInfo = { models, contextWindow, reasoning };
    pi.registerProvider(PROVIDER_ID, buildProvider({ ...config, model }, info, Boolean(key)));
    return { state: "ready", config, info, model };
  } catch (error) {
    const message = error instanceof ProbeError ? error.message : `Unexpected error: ${(error as Error).message}`;
    return { state: "error", config, message };
  }
}

async function useModel(pi: ExtensionAPI, ctx: ExtensionContext, status: Status): Promise<void> {
  if (status.state !== "ready") return;
  if (ctx.model?.provider === PROVIDER_ID && ctx.model.id === status.model) return;
  const model = ctx.modelRegistry.find(PROVIDER_ID, status.model);
  if (model) await pi.setModel(model);
}

const PASTE = "Yes, I'll paste the key";
const NO_KEY = "No, the server has no API key";

/** Asks where the API key comes from. Returns undefined if the user cancels. */
async function askKey(ctx: ExtensionContext, dir: string): Promise<KeySource | undefined> {
  if (process.env[KEY_ENV]?.trim()) {
    ctx.ui.notify(`Using the API key from $${KEY_ENV}.`, "info");
    return { from: "none" };
  }
  const found = keyVariables().filter((name) => name !== RUNTIME_KEY_ENV);
  const useVar = (name: string) => `Yes, use $${name} (already set in this terminal)`;
  const options = [NO_KEY, ...found.map(useVar), PASTE];
  const answer = await ctx.ui.select("Does your server require an API key?", options);
  if (!answer) return undefined;
  if (answer === NO_KEY) return { from: "none" };
  const chosenVar = found.find((name) => answer === useVar(name));
  if (chosenVar) return { from: "env", name: chosenVar };

  const pasted = await ctx.ui.input("Paste the API key (stored only on this computer, readable by you alone)");
  const value = pasted?.trim();
  if (!value) return undefined;
  saveStoredKey(dir, value);
  return { from: "stored" };
}

async function runSetup(pi: ExtensionAPI, ctx: ExtensionContext, dir: string): Promise<Status | undefined> {
  const types = Object.keys(SERVER_LABELS) as ServerType[];
  const labels = types.map((t) => SERVER_LABELS[t]);
  const chosen = await ctx.ui.select("Which model server do you use?", labels);
  if (!chosen) return undefined;
  const type = types[labels.indexOf(chosen)] as ServerType;

  const urlInput = await ctx.ui.input(`Server URL (Enter for ${DEFAULT_URLS[type]})`, DEFAULT_URLS[type]);
  if (urlInput === undefined) return undefined;
  const baseUrl = normalizeBaseUrl(urlInput.trim() || DEFAULT_URLS[type]);

  const key = await askKey(ctx, dir);
  if (!key) return undefined;
  const config: Cube4QwenConfig = { server: { type, baseUrl, key } };
  ctx.ui.notify(`Connecting to ${baseUrl}...`, "info");
  const status = await connect(pi, dir, config, true);
  if (status.state === "error") {
    saveConfig(dir, config);
    ctx.ui.notify(`Saved, but the connection failed: ${status.message}`, "error");
    return status;
  }
  if (status.state === "ready" && status.info.models.length > 1) {
    const pick = await ctx.ui.select("Which model?", status.info.models);
    if (pick && pick !== status.model) {
      const again = await connect(pi, dir, { ...status.config, model: pick }, true);
      await useModel(pi, ctx, again);
      return again;
    }
  }
  await useModel(pi, ctx, status);
  return status;
}

function statusText(status: Status): string {
  if (status.state === "unconfigured") return "Not configured. Run /setup.";
  const server = `${SERVER_LABELS[status.config.server.type]} at ${status.config.server.baseUrl}`;
  if (status.state === "error") return `${server}\nError: ${status.message}`;
  const ctxSize = status.info.contextWindow ?? FALLBACK_CONTEXT;
  const ctxNote = status.info.contextWindow ? "" : " (server did not report it; using default)";
  return [
    server,
    `Model: ${status.model}`,
    `Context: ${ctxSize.toLocaleString("en-US")} tokens${ctxNote}`,
    `Reasoning levels: ${describeReasoning(status.info.reasoning)}`,
    `API key: ${describeKey(status.config.server.key)}`,
  ].join("\n");
}

export default async function server(pi: ExtensionAPI): Promise<void> {
  const dir = agentDir();
  const saved = loadConfig(dir);
  let status: Status = saved ? await connect(pi, dir, saved) : { state: "unconfigured" };
  if (status.state !== "ready") pi.registerProvider(PROVIDER_ID, placeholderProvider(saved?.server.baseUrl ?? DEFAULT_URLS.llamacpp));

  // "/thinking off" really turns reasoning off (llama.cpp chat template switch).
  pi.on("before_provider_request", (event, ctx) => {
    if (ctx.model?.provider !== PROVIDER_ID || pi.getThinkingLevel() !== "off") return undefined;
    if (status.state !== "ready" || status.config.server.type !== "llamacpp") return undefined;
    return withThinkingOff(event.payload);
  });

  // Requests before the server is connected would fail with a confusing network error.
  pi.on("before_agent_start", (_event, ctx) => {
    if (ctx.model?.id === PLACEHOLDER_MODEL && ctx.hasUI) ctx.ui.notify("Not connected to a model server yet. Run /setup.", "warning");
    return undefined;
  });

  pi.on("session_start", async (_event, ctx) => {
    if (!ctx.hasUI) {
      if (status.state !== "ready") console.error(`Cube4Qwen: ${statusText(status)}`);
      return;
    }
    if (status.state === "unconfigured") {
      ctx.ui.notify("Welcome to Cube4Qwen. Let's connect to your model server.", "info");
      status = (await runSetup(pi, ctx, dir)) ?? status;
    } else if (status.state === "error") {
      ctx.ui.notify(`${statusText(status)}\nRun /setup to change the server.`, "error");
    } else {
      await useModel(pi, ctx, status);
    }
  });

  pi.registerCommand("setup", {
    description: "Connect Cube4Qwen to a model server",
    handler: async (_args, ctx) => {
      status = (await runSetup(pi, ctx, dir)) ?? status;
      ctx.ui.notify(statusText(status), status.state === "ready" ? "info" : "error");
    },
  });

  pi.registerCommand("cube4qwen", {
    description: "Show Cube4Qwen version, server, model, context size and reasoning levels",
    handler: async (_args, ctx) => {
      ctx.ui.notify(`Cube4Qwen ${packageVersion()}\n${statusText(status)}`, status.state === "error" ? "error" : "info");
    },
  });
}

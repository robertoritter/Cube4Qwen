// Server extension: first-run setup, one Pi provider per configured server, switching
// between servers, and the /castaway status command.
//
// The conversation goes only to a server somebody chose: the active one, one picked with
// /server or /model, a mode's model, or the one a resumed conversation was using. When that
// server does not answer, Castaway says so and waits; it never moves to another by itself.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { CastawayConfig, KeySource, ServerType } from "./config.ts";
import {
  agentDir,
  DEFAULT_URLS,
  KEY_ENV,
  keyVariables,
  normalizeBaseUrl,
  resolveKey,
  forgetStoredKey,
  saveStoredKey,
  SERVER_LABELS,
} from "./config.ts";
import { detectServerType, fetchModels, fetchServerFacts, probeMidSystem, probeReasoning, ProbeError } from "./probe.ts";
import type { Reasoning } from "./probe.ts";
import type { ServerInfo } from "./provider.ts";
import { addressOffered, buildProvider, FALLBACK_CONTEXT, PLACEHOLDER_MODEL, placeholderProvider, LOW_CONTEXT, withOllamaThinkingOff, withThinkingOff } from "./provider.ts";
import {
  conversationModel,
  emptyServers,
  isServerName,
  nameProblem,
  loadServers,
  MAIN,
  neededAtStart,
  providerId,
  removeServer,
  runtimeKeyEnv,
  saveServers,
  serverOfProvider,
  type ServersFile,
} from "./servers.ts";
import { currentMode } from "../shared/mode.ts";
import { repairCount } from "../shared/repairs.ts";
import { describeSampling, type Sampling, samplingFor, withSampling } from "./sampling.ts";
import { packageVersion } from "../shared/version.ts";

type Status =
  | { state: "error"; config: CastawayConfig; message: string }
  | { state: "ready"; config: CastawayConfig; info: ServerInfo; model: string };

function describeKey(source: KeySource, name: string): string {
  if (name === MAIN && process.env[KEY_ENV]?.trim()) return `from $${KEY_ENV}`;
  if (source.from === "stored") return "stored by Castaway (auth.json)";
  if (source.from === "env") return `from $${source.name}`;
  return "none";
}

function describeReasoning(r: Reasoning): string {
  if (r.kind === "any") return "standard levels";
  if (r.kind === "levels") return r.levels.join(", ");
  return "server default (reasoning_effort not sent)";
}

export default async function server(pi: ExtensionAPI): Promise<void> {
  const dir = agentDir();
  const file: ServersFile = loadServers(dir) ?? emptyServers();
  const statuses = new Map<string, Status>();

  /** Saves servers; mode-to-model choices are owned by the modes extension, so keep what is on disk. */
  function persist(): void {
    file.modeModels = loadServers(dir)?.modeModels ?? file.modeModels;
    saveServers(dir, file);
  }

  /** Probes one server and registers its provider. Never throws. */
  async function connect(name: string, config: CastawayConfig, forceProbe = false): Promise<Status> {
    const key = resolveKey(dir, config.server.key, process.env, name);
    const source = config.server.key;
    const keyEnv = runtimeKeyEnv(name);
    let status: Status;
    if (!key && source.from === "env") {
      status = { state: "error", config, message: `Environment variable ${source.name} is not set in this terminal.` };
    } else if (!key && source.from === "stored") {
      status = { state: "error", config, message: "The stored API key is missing. Run /setup to enter it again." };
    } else {
      if (key) process.env[keyEnv] = key;
      else delete process.env[keyEnv];
      try {
        const models = await fetchModels(config.server.baseUrl, key);
        if (models.length === 0) throw new ProbeError(0, "The server lists no models.");
        const model = config.model && models.includes(config.model) ? config.model : (models[0] as string);
        let reasoning: Reasoning;
        if (!forceProbe && config.detected?.model === model) {
          reasoning = config.detected.reasoning;
        } else {
          reasoning = await probeReasoning(config.server.baseUrl, model, key);
          config = { ...config, model, detected: { model, reasoning } };
          file.servers[name] = config;
          persist();
        }
        // Asked after the reasoning probe: on Ollama the model is only listed once it is loaded.
        const { contextWindow, vision } = await fetchServerFacts(config.server.baseUrl, config.server.type, model, key);
        const midSystem = config.server.type === "llamacpp" && (await probeMidSystem(config.server.baseUrl, key));
        const info: ServerInfo = { models, contextWindow, reasoning, midSystem, vision };
        const label = name === MAIN ? "Castaway" : `Castaway (${name})`;
        pi.registerProvider(providerId(name), buildProvider({ ...config, model }, info, Boolean(key), keyEnv, label));
        status = { state: "ready", config, info, model };
      } catch (error) {
        const message = error instanceof ProbeError ? error.message : `Unexpected error: ${(error as Error).message}`;
        status = { state: "error", config, message };
      }
    }
    statuses.set(name, status);
    return status;
  }

  /** Asks the servers that have not answered yet (all of them, or the ones named). */
  async function ask(names: string[] = Object.keys(file.servers)): Promise<void> {
    const waiting = names.filter((n) => file.servers[n] && statuses.get(n)?.state !== "ready");
    await Promise.all(waiting.map((n) => connect(n, file.servers[n] as CastawayConfig)));
  }

  /**
   * Moves the session to a server, asking it first if it has not answered yet. `modelId` is the
   * model to prefer there; `activate` makes it the server new sessions start on.
   */
  async function useServer(ctx: ExtensionContext, name: string, modelId?: string, activate = true): Promise<boolean> {
    await ask([name]);
    const status = statuses.get(name);
    if (status?.state !== "ready") return false;
    const model = (modelId && ctx.modelRegistry.find(providerId(name), modelId)) || ctx.modelRegistry.find(providerId(name), status.model);
    if (!model) return false;
    if (ctx.model?.provider !== model.provider || ctx.model.id !== model.id) await pi.setModel(model);
    if (activate && file.active !== name) {
      file.active = name;
      persist();
    }
    return true;
  }

  /**
   * A stand-in model at the server's own address, for while it does not answer: Pi has a model
   * to show, and a message sent anyway fails against that server instead of reaching another.
   */
  function standIn(name: string): void {
    const base = file.servers[name]?.server.baseUrl ?? DEFAULT_URLS.llamacpp;
    pi.registerProvider(providerId(name), placeholderProvider(base, name));
  }

  async function hold(ctx: ExtensionContext, name: string): Promise<void> {
    standIn(name);
    const model = ctx.modelRegistry.find(providerId(name), PLACEHOLDER_MODEL);
    if (model) await pi.setModel(model);
  }

  // Only the servers in use are asked now; the rest wait for /server or /castaway.
  await ask(neededAtStart(file));
  if (statuses.get(file.active)?.state !== "ready") standIn(file.active);

  // "/thinking off" really turns reasoning off on llama.cpp (chat template switch).
  // Sampling values for the model family and mode go with every request (see sampling.ts).
  const sendSampling = process.env.CASTAWAY_NO_SAMPLING !== "1";
  function samplingNow(name: string, modelId: string): Sampling | undefined {
    const status = statuses.get(name);
    if (!sendSampling || status?.state !== "ready") return undefined;
    return samplingFor({
      modelId,
      serverType: status.config.server.type,
      thinking: pi.getThinkingLevel() !== "off",
      mode: currentMode(),
      overrides: loadServers(dir)?.sampling,
    });
  }

  pi.on("before_provider_request", (event, ctx) => {
    const name = serverOfProvider(ctx.model?.provider);
    if (!name) return undefined;
    const status = statuses.get(name);
    if (status?.state !== "ready") return undefined;
    let payload = withSampling(event.payload, samplingNow(name, ctx.model?.id ?? ""));
    if (pi.getThinkingLevel() === "off" && status.config.server.type === "llamacpp") payload = withThinkingOff(payload);
    if (pi.getThinkingLevel() === "off" && status.config.server.type === "ollama") payload = withOllamaThinkingOff(payload);
    return payload === event.payload ? undefined : payload;
  });

  const warnedLowContext = new Set<string>();
  pi.on("before_agent_start", async (_event, ctx) => {
    let name = serverOfProvider(ctx.model?.provider);
    if (name && ctx.model?.id === PLACEHOLDER_MODEL) {
      // The server may be back: ask it again before this message goes out.
      // If it is not, the stand-in model answers with the error and nothing goes out.
      if (!(file.servers[name] && (await useServer(ctx, name, undefined, false)))) name = undefined;
    }
    // Ollama's default context is small and it gives no error when the conversation outgrows it.
    const status = name ? statuses.get(name) : undefined;
    if (name && !warnedLowContext.has(name) && status?.state === "ready" && status.config.server.type === "ollama") {
      const size = status.info.contextWindow;
      if (size !== undefined && size < LOW_CONTEXT) {
        warnedLowContext.add(name);
        if (ctx.hasUI) {
          ctx.ui.notify(
            `Ollama is running ${status.model} with a context of ${size.toLocaleString("en-US")} tokens, too small for a coding agent. Raise it with OLLAMA_CONTEXT_LENGTH or a Modelfile PARAMETER num_ctx, then restart Castaway.`,
            "warning",
          );
        }
      }
    }
    return undefined;
  });

  const PASTE = "Yes, I'll paste the key";
  const NO_KEY = "No, the server has no API key";

  async function askKey(ctx: ExtensionContext, name: string, saved?: KeySource): Promise<KeySource | undefined> {
    if (name === MAIN && process.env[KEY_ENV]?.trim()) {
      ctx.ui.notify(`Using the API key from $${KEY_ENV}.`, "info");
      return { from: "none" };
    }
    const found = keyVariables().filter((v) => !v.startsWith("CASTAWAY_RUNTIME_KEY"));
    const useVar = (v: string) => `Yes, use $${v} (already set in this terminal)`;
    const now = saved ? ` (now: ${describeKey(saved, name)})` : "";
    const answer = await ctx.ui.select(`Does "${name}" require an API key?${now}`, [NO_KEY, ...found.map(useVar), PASTE]);
    if (!answer) return undefined;
    if (answer === NO_KEY) return { from: "none" };
    const chosenVar = found.find((v) => answer === useVar(v));
    if (chosenVar) return { from: "env", name: chosenVar };
    const value = (await ctx.ui.input("Paste the API key (stored only on this computer, readable by you alone)"))?.trim();
    if (!value) return undefined;
    saveStoredKey(dir, value, name);
    return { from: "stored" };
  }

  /** Removes a server now: the file, its pasted key, its models in /model, and the model in use if it was one of them. */
  async function removeNamed(ctx: ExtensionContext, name: string): Promise<void> {
    file.modeModels = loadServers(dir)?.modeModels ?? file.modeModels;
    const problem = removeServer(file, name);
    if (problem) return ctx.ui.notify(problem, "warning");
    saveServers(dir, file);
    forgetStoredKey(dir, name);
    statuses.delete(name);
    pi.unregisterProvider(providerId(name));
    let note = "";
    if (serverOfProvider(ctx.model?.provider) === name) {
      // The removed server was in use: the session goes to the one now active, and nowhere else.
      const next = file.active;
      if (await useServer(ctx, next)) note = ` Now using "${next}".`;
      else {
        await hold(ctx, next);
        note = ` "${next}" is not answering: pick a server with /server.`;
      }
    }
    ctx.ui.notify(`Removed "${name}".${note}`, "info");
  }

  async function chooseRemoval(ctx: ExtensionContext): Promise<void> {
    const names = Object.keys(file.servers);
    const where = (n: string) => `${n}: ${file.servers[n]?.server.baseUrl ?? ""}`;
    const answer = await ctx.ui.select("Remove which server? (Esc to keep them all)", names.map(where));
    const name = names.find((n) => answer === where(n));
    if (!name) return;
    const YES = `Yes, remove "${name}"`;
    if ((await ctx.ui.select(`Remove "${name}" (${file.servers[name]?.server.baseUrl ?? ""})? Its saved key is forgotten too.`, ["No, keep it", YES])) !== YES) return;
    await removeNamed(ctx, name);
  }

  async function chooseName(ctx: ExtensionContext): Promise<string | undefined> {
    const names = Object.keys(file.servers);
    if (names.length === 0) return MAIN;
    const NEW = "Add another server";
    const REMOVE = "Remove a server";
    const answer = await ctx.ui.select("Set up which server?", [...names.map((n) => `Change "${n}"`), NEW, ...(names.length > 1 ? [REMOVE] : [])]);
    if (!answer) return undefined;
    if (answer === REMOVE) {
      await chooseRemoval(ctx);
      return undefined;
    }
    if (answer !== NEW) return names.find((n) => answer === `Change "${n}"`);
    for (;;) {
      const typed = (await ctx.ui.input('Short name for the new server, like "mac" or "office" (the address comes next)', "mac"))
        ?.trim()
        .toLowerCase();
      if (!typed) return undefined;
      const problem = nameProblem(typed, names);
      if (!problem) return typed;
      ctx.ui.notify(problem, "warning");
    }
  }

  async function runSetup(ctx: ExtensionContext, name: string): Promise<void> {
    const types = Object.keys(SERVER_LABELS) as ServerType[];
    const labels = types.map((t) => SERVER_LABELS[t]);
    const chosen = await ctx.ui.select(`What software runs the "${name}" server?`, labels);
    if (!chosen) return;
    const type = types[labels.indexOf(chosen)] as ServerType;
    // Changing a server keeps what was saved unless the user types something else.
    const before = file.servers[name]?.server;
    const offered = addressOffered(before?.baseUrl, DEFAULT_URLS[type]);
    const urlInput = await ctx.ui.input(`Address of "${name}" (Enter for ${offered})`, offered);
    if (urlInput === undefined) return;
    const baseUrl = normalizeBaseUrl(urlInput.trim() || offered);
    const key = await askKey(ctx, name, before?.key);
    if (!key) return;

    // The address says more than the menu: an endpoint only one server has settles the type.
    const detected = await detectServerType(baseUrl);
    if (detected && detected !== type) ctx.ui.notify(`That address answers as ${SERVER_LABELS[detected]}; set up as that.`, "info");
    file.servers[name] = { server: { type: detected ?? type, baseUrl, key } };
    persist();
    ctx.ui.notify(`Connecting to ${baseUrl}...`, "info");
    let status = await connect(name, file.servers[name] as CastawayConfig, true);
    if (status.state === "error") {
      ctx.ui.notify(`Saved, but the connection failed: ${status.message}`, "error");
      return;
    }
    if (status.info.models.length > 1) {
      const pick = await ctx.ui.select("Which model?", status.info.models);
      if (pick && pick !== status.model) status = await connect(name, { ...status.config, model: pick }, true);
    }
    await useServer(ctx, name);
    // Said here, so every way into setup (/setup, /server) ends with the result on screen.
    ctx.ui.notify(statusText(name), "info");
  }

  function statusText(name: string): string {
    const status = statuses.get(name);
    if (!status) return `${name}: not configured`;
    const where = `${SERVER_LABELS[status.config.server.type]} at ${status.config.server.baseUrl}`;
    if (status.state === "error") return `${name}: ${where} (offline)\n  ${status.message}`;
    const ctxSize = status.info.contextWindow ?? FALLBACK_CONTEXT;
    const low = status.config.server.type === "ollama" && ctxSize < LOW_CONTEXT;
    const ctxNote = !status.info.contextWindow
      ? " (server did not report it; using default)"
      : low
        ? " (too small for a coding agent: raise it with OLLAMA_CONTEXT_LENGTH or a Modelfile PARAMETER num_ctx)"
        : "";
    return [
      `${name}${name === file.active ? " (active)" : ""}: ${where}`,
      `  Model: ${status.model}`,
      `  Context: ${ctxSize.toLocaleString("en-US")} tokens${ctxNote}`,
      `  Images: ${status.info.vision ? "yes (paste with Ctrl+V or drag a file)" : "no"}`,
      `  Reasoning levels: ${describeReasoning(status.info.reasoning)}`,
      `  Sampling: ${describeSampling(samplingNow(name, status.model))}`,
      `  Prompt updates: ${status.info.midSystem ? "added at the end (cache kept)" : "rewrite the first message (cache lost when a mode or plan step changes)"}`,
      `  API key: ${describeKey(status.config.server.key, name)}`,
    ].join("\n");
  }

  const RETRY = "Try again";
  const QUIT = "Quit";
  const SET_UP = "Add or change a server";

  /** The wanted server does not answer: the user says what happens next. Nothing is sent meanwhile. */
  async function askOutage(ctx: ExtensionContext, wanted: string, modelId: string | undefined): Promise<void> {
    const others = Object.keys(file.servers).filter((n) => n !== wanted);
    const use = (n: string) => `Use "${n}" for this session (${file.servers[n]?.server.baseUrl ?? ""})`;
    for (;;) {
      const where = file.servers[wanted]?.server.baseUrl ?? "";
      const answer = await ctx.ui.select(`Can't reach the "${wanted}" server at ${where}. Nothing was sent to any other server.`, [RETRY, ...others.map(use), SET_UP, QUIT]);
      if (answer === QUIT) return ctx.shutdown();
      if (answer === SET_UP) {
        const name = await chooseName(ctx);
        if (name) await runSetup(ctx, name);
        // Connected through setup: done. Otherwise the question stands.
        if (ctx.model && ctx.model.id !== PLACEHOLDER_MODEL) return;
        continue;
      }
      if (!answer) {
        ctx.ui.notify(`Not connected.\n${statusText(wanted)}\nUse /server to try again or pick another server, or /setup to change this one's address.`, "error");
        return;
      }
      const target = answer === RETRY ? wanted : others.find((n) => answer === use(n));
      if (!target) return;
      if (await useServer(ctx, target, target === wanted ? modelId : undefined, false)) {
        ctx.ui.notify(target === wanted ? statusText(target) : `Using "${target}" for this session. "${wanted}" stays the server new sessions start on.\n${statusText(target)}`, "info");
        return;
      }
      ctx.ui.notify(statusText(target), "error");
    }
  }

  pi.on("session_start", async (event, ctx) => {
    if (Object.keys(file.servers).length === 0) {
      if (!ctx.hasUI) return;
      ctx.ui.notify("Welcome to Castaway. Let's connect to your model server.", "info");
      await runSetup(ctx, MAIN);
      return;
    }
    // Where this session belongs: on the server its conversation was using, else (while Castaway
    // runs) on the one in use, else on the active one. Never on one that merely happens to answer.
    const saved = conversationModel(ctx.sessionManager.getBranch());
    const inUse = event.reason === "startup" || ctx.model?.id === PLACEHOLDER_MODEL ? undefined : ctx.model;
    const chosen = [saved, inUse && { provider: inUse.provider, id: inUse.id }].find((m) => {
      const name = serverOfProvider(m?.provider);
      return name !== undefined && name in file.servers;
    });
    const wanted = serverOfProvider(chosen?.provider) ?? file.active;
    if (await useServer(ctx, wanted, chosen?.id, false)) return;
    await hold(ctx, wanted);
    if (ctx.mode === "tui") return askOutage(ctx, wanted, chosen?.id);
    // No one to ask (-p, RPC): say it and stay put, so a message fails instead of going elsewhere.
    const text = `Can't reach the "${wanted}" server, and nothing is sent to any other server.\n${statusText(wanted)}`;
    console.error(`Castaway: ${text}`);
    if (ctx.hasUI) ctx.ui.notify(text, "error");
  });

  pi.registerCommand("setup", {
    description: "Connect Castaway to a model server, add another one, or remove one",
    handler: async (args, ctx) => {
      const wanted = args.trim().toLowerCase();
      const name = wanted ? (isServerName(wanted) ? wanted : undefined) : await chooseName(ctx);
      if (!name) return;
      await runSetup(ctx, name);
    },
  });

  pi.registerCommand("server", {
    description: "Switch between your model servers; 'remove <name>' deletes one",
    handler: async (args, ctx) => {
      const [verb, target] = args.trim().split(/\s+/);
      if (verb === "remove" && target) return removeNamed(ctx, target);
      const names = Object.keys(file.servers);
      if (names.length === 0) return ctx.ui.notify("No servers yet. Run /setup.", "info");
      await ask(); // the ones not asked at startup, and any that was offline
      const label = (n: string) => {
        const s = statuses.get(n);
        const what = s?.state === "ready" ? s.model : `offline (${s?.message ?? "not connected"})`;
        return `${n === serverOfProvider(ctx.model?.provider) ? "●" : " "} ${n}: ${what}`;
      };
      const ADD = "  + Add a server";
      const REMOVE = "  - Remove a server";
      const answer = await ctx.ui.select("Model server", [...names.map(label), ADD, ...(names.length > 1 ? [REMOVE] : [])]);
      if (!answer) return;
      if (answer === REMOVE) return chooseRemoval(ctx);
      if (answer === ADD) {
        const name = await chooseName(ctx);
        if (name) await runSetup(ctx, name);
        return;
      }
      const name = names.find((n) => answer === label(n));
      if (!name) return;
      if (!(await useServer(ctx, name))) ctx.ui.notify(statusText(name), "error");
    },
  });

  pi.registerCommand("castaway", {
    description: "Show Castaway version and each server's model, context size and reasoning levels",
    handler: async (_args, ctx) => {
      const names = Object.keys(file.servers);
      await ask();
      const body = names.length > 0 ? names.map(statusText).join("\n") : "Not configured. Run /setup.";
      const anyError = names.some((n) => statuses.get(n)?.state !== "ready");
      const repairs = repairCount();
      const repaired = repairs > 0 ? `\nTool calls repaired in this session: ${repairs}` : "";
      ctx.ui.notify(`Castaway ${packageVersion()}\n${body}${repaired}`, anyError ? "warning" : "info");
    },
  });
}

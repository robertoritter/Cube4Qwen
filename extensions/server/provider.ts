// Builds the Pi provider definition from the config and what the server reported.

import type { AssistantMessage } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { ProviderConfig } from "@earendil-works/pi-coding-agent";
import type { CastawayConfig } from "./config.ts";
import type { Reasoning } from "./probe.ts";
import { thinkingLevelMap } from "./probe.ts";

export const PROVIDER_ID = "castaway";
export const FALLBACK_CONTEXT = 32_768;

export interface ServerInfo {
  models: string[];
  contextWindow: number | undefined;
  /** Reasoning support of the selected model. */
  reasoning: Reasoning;
  /** The chat template keeps mid-conversation system messages in place (see probeMidSystem). */
  midSystem?: boolean;
  /** The selected model takes images (see fetchServerFacts). */
  vision?: boolean;
}

export function maxOutputTokens(contextWindow: number): number {
  return Math.max(1024, Math.min(16_384, Math.floor(contextWindow / 4)));
}

/**
 * Internal variable holding the resolved key for this process only. Pi reads "$NAME"
 * at request time, so the key never has to be written into Pi's own config, and a key
 * that happens to start with "$" or "!" is never interpreted by Pi.
 */
export const RUNTIME_KEY_ENV = "CASTAWAY_RUNTIME_KEY";

export function buildProvider(config: CastawayConfig, info: ServerInfo, hasKey: boolean, keyEnv = RUNTIME_KEY_ENV, label = "Castaway"): ProviderConfig {
  const contextWindow = info.contextWindow ?? FALLBACK_CONTEXT;
  const selected = config.model ?? info.models[0];

  return {
    name: label,
    baseUrl: config.server.baseUrl,
    api: "openai-completions",
    // Pi needs some key value; local servers without auth ignore it.
    apiKey: hasKey ? `$${keyEnv}` : "local",
    authHeader: hasKey,
    models: info.models.map((id) => {
      const isSelected = id === selected;
      const map = isSelected ? thinkingLevelMap(info.reasoning) : undefined;
      const sendsEffort = isSelected && info.reasoning.kind !== "none";
      return {
        id,
        name: id,
        reasoning: true,
        input: isSelected && info.vision ? ["text", "image"] : ["text"],
        contextWindow,
        maxTokens: maxOutputTokens(contextWindow),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        ...(map ? { thinkingLevelMap: map } : {}),
        compat: {
          supportsDeveloperRole: false,
          supportsReasoningEffort: sendsEffort,
          maxTokensField: "max_tokens",
          // Prompt section updates go at the end instead of rewriting the first message.
          supportsMidConvoSystemMessages: info.midSystem === true && process.env.CASTAWAY_NO_MID_SYSTEM !== "1",
        },
      };
    }),
  };
}

/**
 * Stands in until the server is connected, so Pi starts with a model and does not warn
 * "No models available" while first-run setup is still asking questions.
 */
/** The address /setup offers on Enter: the one already saved for this server, else the software's usual one. */
export function addressOffered(saved: string | undefined, usual: string): string {
  return saved?.trim() || usual;
}

export const PLACEHOLDER_MODEL = "not-connected";
const OFFLINE_API = "castaway-offline";

/** What the stand-in model answers, instead of sending anything anywhere. */
export function notAnswering(server: string, baseUrl: string): string {
  return `The "${server}" server at ${baseUrl} is not answering. Nothing was sent, to it or to any other server. Turn it on and try again, or pick a server with /server.`;
}

export function placeholderProvider(baseUrl: string, server = "main"): ProviderConfig {
  return {
    name: "Castaway",
    baseUrl,
    // An API of its own: no request is made, and the error is not one Pi retries.
    api: OFFLINE_API,
    streamSimple: (model) => {
      const stream = createAssistantMessageEventStream();
      const error: AssistantMessage = {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "error",
        errorMessage: notAnswering(server, baseUrl),
        timestamp: Date.now(),
      };
      queueMicrotask(() => {
        stream.push({ type: "error", reason: "error", error });
        stream.end();
      });
      return stream;
    },
    apiKey: "local",
    authHeader: false,
    models: [
      {
        id: PLACEHOLDER_MODEL,
        name: "not connected (run /setup)",
        reasoning: false,
        input: ["text"],
        contextWindow: FALLBACK_CONTEXT,
        maxTokens: maxOutputTokens(FALLBACK_CONTEXT),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  };
}

/**
 * Pi sends nothing when thinking is "off", so the server keeps its default (thinking on).
 * llama.cpp turns thinking off through the chat template instead.
 */
/** Ollama turns thinking off with reasoning_effort "none" on its OpenAI-compatible endpoint. */
export function withOllamaThinkingOff(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return payload;
  const p = payload as Record<string, unknown>;
  return p.reasoning_effort === undefined ? { ...p, reasoning_effort: "none" } : payload;
}

/** Below this, a coding agent's conversation does not fit: Ollama's default for small GPUs is 4K. */
export const LOW_CONTEXT = 16_384;

export function withThinkingOff(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return payload;
  const p = payload as Record<string, unknown>;
  if (p.reasoning_effort !== undefined) return payload;
  const kwargs = typeof p.chat_template_kwargs === "object" && p.chat_template_kwargs !== null ? p.chat_template_kwargs : {};
  return { ...p, chat_template_kwargs: { ...kwargs, enable_thinking: false } };
}

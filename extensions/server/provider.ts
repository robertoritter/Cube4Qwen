// Builds the Pi provider definition from the config and what the server reported.

import type { ProviderConfig } from "@earendil-works/pi-coding-agent";
import type { Cube4QwenConfig } from "./config.ts";
import type { Reasoning } from "./probe.ts";
import { thinkingLevelMap } from "./probe.ts";

export const PROVIDER_ID = "cube4qwen";
export const FALLBACK_CONTEXT = 32_768;

export interface ServerInfo {
  models: string[];
  contextWindow: number | undefined;
  /** Reasoning support of the selected model. */
  reasoning: Reasoning;
}

export function maxOutputTokens(contextWindow: number): number {
  return Math.max(1024, Math.min(16_384, Math.floor(contextWindow / 4)));
}

/**
 * Internal variable holding the resolved key for this process only. Pi reads "$NAME"
 * at request time, so the key never has to be written into Pi's own config, and a key
 * that happens to start with "$" or "!" is never interpreted by Pi.
 */
export const RUNTIME_KEY_ENV = "CUBE4QWEN_RUNTIME_KEY";

export function buildProvider(config: Cube4QwenConfig, info: ServerInfo, hasKey: boolean, keyEnv = RUNTIME_KEY_ENV, label = "Cube4Qwen"): ProviderConfig {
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
        input: ["text"],
        contextWindow,
        maxTokens: maxOutputTokens(contextWindow),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        ...(map ? { thinkingLevelMap: map } : {}),
        compat: {
          supportsDeveloperRole: false,
          supportsReasoningEffort: sendsEffort,
          maxTokensField: "max_tokens",
        },
      };
    }),
  };
}

/**
 * Stands in until the server is connected, so Pi starts with a model and does not warn
 * "No models available" while first-run setup is still asking questions.
 */
export const PLACEHOLDER_MODEL = "not-connected";

export function placeholderProvider(baseUrl: string): ProviderConfig {
  return {
    name: "Cube4Qwen",
    baseUrl,
    api: "openai-completions",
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
        compat: { supportsDeveloperRole: false, supportsReasoningEffort: false, maxTokensField: "max_tokens" },
      },
    ],
  };
}

/**
 * Pi sends nothing when thinking is "off", so the server keeps its default (thinking on).
 * llama.cpp turns thinking off through the chat template instead.
 */
export function withThinkingOff(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return payload;
  const p = payload as Record<string, unknown>;
  if (p.reasoning_effort !== undefined) return payload;
  const kwargs = typeof p.chat_template_kwargs === "object" && p.chat_template_kwargs !== null ? p.chat_template_kwargs : {};
  return { ...p, chat_template_kwargs: { ...kwargs, enable_thinking: false } };
}

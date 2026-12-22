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

export function buildProvider(config: Cube4QwenConfig, info: ServerInfo, hasKey: boolean): ProviderConfig {
  const contextWindow = info.contextWindow ?? FALLBACK_CONTEXT;
  const selected = config.model ?? info.models[0];

  return {
    name: "Cube4Qwen",
    baseUrl: config.server.baseUrl,
    api: "openai-completions",
    // Pi needs some key value; local servers without auth ignore it.
    apiKey: hasKey ? `$${RUNTIME_KEY_ENV}` : "local",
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

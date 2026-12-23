// Sampling values per model family and mode, sent with each request so the result does not
// depend on what the server happens to default to. Pure: no Pi imports.
//
// Qwen: the values its model cards publish. With thinking: temperature 0.6, top_p 0.95,
// top_k 20, min_p 0. Without thinking: temperature 0.7, top_p 0.8, top_k 20, min_p 0.
// No per-mode values are published, so every mode starts from these; castaway.json may
// set its own per mode:  "sampling": { "translate": { "temperature": 0.3 } }
// ("default" applies to every mode). Other model families are left to the server.

import type { ServerType } from "./config.ts";

export type Sampling = Record<string, number>;

const QWEN_THINKING: Sampling = { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0 };
const QWEN_PLAIN: Sampling = { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 0 };

/** Parameters outside the OpenAI API; sent only to servers known to take them. */
const EXTENDED = ["top_k", "min_p"];
const TAKES_EXTENDED: ServerType[] = ["llamacpp"];

const ALLOWED = ["temperature", "top_p", "top_k", "min_p", "presence_penalty", "frequency_penalty", "repeat_penalty"];

/** The "sampling" object of castaway.json, keeping only known numeric settings. */
export function parseSampling(raw: unknown): Record<string, Sampling> {
  const out: Record<string, Sampling> = {};
  if (typeof raw !== "object" || raw === null) return out;
  for (const [mode, values] of Object.entries(raw)) {
    if (typeof values !== "object" || values === null) continue;
    const kept: Sampling = {};
    for (const [key, value] of Object.entries(values)) if (ALLOWED.includes(key) && typeof value === "number" && Number.isFinite(value)) kept[key] = value;
    if (Object.keys(kept).length > 0) out[mode] = kept;
  }
  return out;
}

export interface SamplingInput {
  modelId: string;
  serverType: ServerType;
  thinking: boolean;
  mode: string;
  overrides?: Record<string, Sampling>;
}

/** The values to send, or undefined when nothing is known for this model and nothing was set. */
export function samplingFor({ modelId, serverType, thinking, mode, overrides = {} }: SamplingInput): Sampling | undefined {
  const family = /qwen/i.test(modelId) ? (thinking ? QWEN_THINKING : QWEN_PLAIN) : {};
  const values: Sampling = { ...family, ...overrides.default, ...overrides[mode] };
  if (!TAKES_EXTENDED.includes(serverType)) for (const key of EXTENDED) delete values[key];
  return Object.keys(values).length > 0 ? values : undefined;
}

/** Adds the values to a request, never replacing one the request already carries. */
export function withSampling(payload: unknown, values: Sampling | undefined): unknown {
  if (!values || typeof payload !== "object" || payload === null || Array.isArray(payload)) return payload;
  const p = payload as Record<string, unknown>;
  const missing = Object.entries(values).filter(([key]) => p[key] === undefined);
  return missing.length > 0 ? { ...p, ...Object.fromEntries(missing) } : payload;
}

export function describeSampling(values: Sampling | undefined): string {
  return values ? Object.entries(values).map(([key, value]) => `${key} ${value}`).join(", ") : "server defaults";
}

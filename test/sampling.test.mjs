import { test } from "node:test";
import assert from "node:assert/strict";
import { describeSampling, parseSampling, samplingFor, withSampling } from "../extensions/server/sampling.ts";

/** @type {{ serverType: "llamacpp", mode: string }} */
const base = { serverType: "llamacpp", mode: "normal" };

test("Qwen gets its published values, by thinking state", () => {
  assert.deepEqual(samplingFor({ ...base, modelId: "unsloth/Qwen4-35B-A3B-GGUF:UD-IQ4_XS", thinking: true }), { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0, presence_penalty: 0 });
  assert.deepEqual(samplingFor({ ...base, modelId: "qwen4-35b-a3b", thinking: false }), { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, presence_penalty: 0 });
});

test("other model families are left to the server", () => {
  assert.equal(samplingFor({ ...base, modelId: "llama-3.3-70b", thinking: true }), undefined);
  assert.equal(describeSampling(undefined), "server defaults");
});

test("top_k and min_p go only to servers known to take them", () => {
  for (const serverType of /** @type {const} */ (["lmstudio", "ollama", "openai-compatible"])) {
    assert.deepEqual(samplingFor({ modelId: "qwen", serverType, thinking: true, mode: "normal" }), { temperature: 0.6, top_p: 0.95, presence_penalty: 0 }, serverType);
  }
});

test("castaway.json can set values for every mode or for one", () => {
  const overrides = parseSampling({ default: { temperature: 0.5 }, translate: { temperature: 0.2, top_p: 0.9, junk: 1, top_k: "x" }, bad: 3, empty: {} });
  assert.deepEqual(overrides, { default: { temperature: 0.5 }, translate: { temperature: 0.2, top_p: 0.9 } });
  assert.equal(samplingFor({ ...base, modelId: "qwen", thinking: true, overrides })?.temperature, 0.5);
  assert.deepEqual(samplingFor({ ...base, mode: "translate", modelId: "qwen", thinking: true, overrides }), { temperature: 0.2, top_p: 0.9, top_k: 20, min_p: 0, presence_penalty: 0 });
  assert.deepEqual(samplingFor({ ...base, modelId: "llama", thinking: true, overrides }), { temperature: 0.5 });
  assert.deepEqual(parseSampling("x"), {});
});

test("values are added to a request without replacing what it carries", () => {
  const payload = { model: "m", temperature: 0.1, messages: [] };
  assert.deepEqual(withSampling(payload, { temperature: 0.6, top_k: 20 }), { model: "m", temperature: 0.1, messages: [], top_k: 20 });
  assert.equal(withSampling(payload, undefined), payload);
  assert.equal(withSampling(payload, { temperature: 0.6 }), payload);
  assert.equal(describeSampling({ temperature: 0.6, top_k: 20 }), "temperature 0.6, top_k 20");
});

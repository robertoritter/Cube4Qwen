import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";

const WINDOWS = process.platform === "win32";
import {
  agentDir,
  isEnvName,
  keyVariables,
  loadConfig,
  loadStoredKey,
  normalizeBaseUrl,
  resolveKey,
  saveConfig,
  saveStoredKey,
} from "../extensions/server/config.ts";
import { addressOffered, buildProvider, maxOutputTokens } from "../extensions/server/provider.ts";

test("/setup offers the saved address when a server is changed", () => {
  assert.equal(addressOffered("http://192.168.0.132:8080/v1", "http://127.0.0.1:8080/v1"), "http://192.168.0.132:8080/v1");
  assert.equal(addressOffered(undefined, "http://127.0.0.1:8080/v1"), "http://127.0.0.1:8080/v1");
  assert.equal(addressOffered(" ", "http://127.0.0.1:8080/v1"), "http://127.0.0.1:8080/v1");
});

test("normalizes server URLs", () => {
  assert.equal(normalizeBaseUrl("10.0.0.5:8080"), "http://10.0.0.5:8080/v1");
  assert.equal(normalizeBaseUrl("http://localhost:1234/v1/"), "http://localhost:1234/v1");
  assert.equal(normalizeBaseUrl(" https://x.example/ "), "https://x.example/v1");
});

test("agent dir: launcher env first, then CASTAWAY_HOME, then ~/.castaway", () => {
  assert.equal(agentDir({ CASTAWAY_AGENT_DIR: "/a", CASTAWAY_HOME: "/b" }), resolve("/a"));
  assert.equal(agentDir({ CASTAWAY_HOME: "/b" }), resolve("/b"));
  assert.match(agentDir({}), /\.castaway$/);
});

test("saves privately and loads back; never stores the key itself", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-cfg-"));
  try {
    saveConfig(dir, { server: { type: "llamacpp", baseUrl: "http://h:8080/v1", key: { from: "env", name: "LLAMACPP_API_KEY" } } });
    const file = join(dir, "castaway.json");
    if (!WINDOWS) assert.equal(statSync(file).mode & 0o777, 0o600); // Windows has no such modes; the user profile protects the file
    assert.deepEqual(loadConfig(dir), {
      server: { type: "llamacpp", baseUrl: "http://h:8080/v1", key: { from: "env", name: "LLAMACPP_API_KEY" } },
    });
    assert.ok(!readFileSync(file, "utf8").includes("Bearer"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("invalid or missing config loads as undefined", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-cfg-"));
  try {
    assert.equal(loadConfig(dir), undefined);
    writeFileSync(join(dir, "castaway.json"), '{"server":{"type":"nope","baseUrl":"x"}}');
    assert.equal(loadConfig(dir), undefined);
    writeFileSync(join(dir, "castaway.json"), "not json");
    assert.equal(loadConfig(dir), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validates env var names", () => {
  assert.ok(isEnvName("LLAMACPP_API_KEY"));
  assert.ok(!isEnvName("1BAD"));
  assert.ok(!isEnvName("has space"));
});

test("provider: key from env var, restricted levels and no effort for 'none'", () => {
  /** @type {import("../extensions/server/config.ts").CastawayConfig} */
  const config = { server: { type: "llamacpp", baseUrl: "http://h/v1", key: { from: "env", name: "K" } }, model: "a" };
  const p = buildProvider(config, {
    models: ["a", "b"],
    contextWindow: 65536,
    reasoning: { kind: "levels", levels: ["low", "high"] },
  }, true);
  assert.equal(p.apiKey, "$CASTAWAY_RUNTIME_KEY");
  assert.equal(p.authHeader, true);
  /** @type {any[]} */
  const [a, b] = p.models ?? [];
  assert.equal(a?.contextWindow, 65536);
  assert.equal(a?.maxTokens, 16384);
  assert.equal(a?.thinkingLevelMap?.medium, null);
  assert.equal(a?.compat?.supportsReasoningEffort, true);
  assert.equal(b?.compat?.supportsReasoningEffort, false);

  const noKey = buildProvider({ server: { type: "ollama", baseUrl: "http://h/v1", key: { from: "none" } } }, {
    models: ["m"],
    contextWindow: undefined,
    reasoning: { kind: "none" },
  }, false);
  assert.equal(noKey.authHeader, false);
  /** @type {any} */
  const only = noKey.models?.[0];
  assert.equal(only?.contextWindow, 32768);
  assert.equal(only?.compat?.supportsReasoningEffort, false);

  // Prompt updates go mid-conversation only when the template was seen to keep them in place.
  assert.equal(a?.compat?.supportsMidConvoSystemMessages, false);
  /** @type {any} */
  const kept = buildProvider(config, { models: ["a"], contextWindow: 1, reasoning: { kind: "none" }, midSystem: true }, true).models?.[0];
  assert.equal(kept?.compat?.supportsMidConvoSystemMessages, true);

  // Images are offered only for the selected model of a server that takes them.
  assert.deepEqual(a?.input, ["text"]);
  const seeing = buildProvider(config, { models: ["a", "b"], contextWindow: 1, reasoning: { kind: "none" }, vision: true }, true).models ?? [];
  assert.deepEqual(seeing.map((m) => m.input), [["text", "image"], ["text"]]);
});

test("Ollama's way of turning thinking off", async () => {
  const { withOllamaThinkingOff } = await import("../extensions/server/provider.ts");
  assert.deepEqual(withOllamaThinkingOff({ model: "m" }), { model: "m", reasoning_effort: "none" });
  const set = { model: "m", reasoning_effort: "low" };
  assert.equal(withOllamaThinkingOff(set), set);
});

test("output budget scales with context, within limits", () => {
  assert.equal(maxOutputTokens(8192), 2048);
  assert.equal(maxOutputTokens(2048), 1024);
  assert.equal(maxOutputTokens(262144), 16384);
});

test("reads configs written before key sources existed", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-cfg-"));
  try {
    writeFileSync(join(dir, "castaway.json"), '{"server":{"type":"llamacpp","baseUrl":"h:1","apiKeyEnv":"OLD_KEY"}}');
    assert.deepEqual(loadConfig(dir)?.server.key, { from: "env", name: "OLD_KEY" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stored key is private and CASTAWAY_API_KEY overrides every source", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-key-"));
  try {
    saveStoredKey(dir, "pasted-secret");
    if (!WINDOWS) assert.equal(statSync(join(dir, "auth.json")).mode & 0o777, 0o600);
    assert.equal(loadStoredKey(dir), "pasted-secret");
    assert.equal(resolveKey(dir, { from: "stored" }, {}), "pasted-secret");
    assert.equal(resolveKey(dir, { from: "env", name: "MY_KEY" }, { MY_KEY: "from-env" }), "from-env");
    assert.equal(resolveKey(dir, { from: "none" }, {}), undefined);
    assert.equal(resolveKey(dir, { from: "stored" }, { CASTAWAY_API_KEY: "fixed" }), "fixed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("offers variables that look like API keys and are set", () => {
  assert.deepEqual(keyVariables({ LLAMACPP_API_KEY: "x", OPENAI_API_KEY: "z", GITHUB_TOKEN: "y", EMPTY_API_KEY: "", HOME: "/h" }), [
    "LLAMACPP_API_KEY",
    "OPENAI_API_KEY",
  ]);
});

import { PLACEHOLDER_MODEL, placeholderProvider, withThinkingOff } from "../extensions/server/provider.ts";

test("placeholder provider has one clearly named model", () => {
  const p = placeholderProvider("http://127.0.0.1:8080/v1");
  assert.equal(p.models?.length, 1);
  assert.equal(p.models?.[0]?.id, PLACEHOLDER_MODEL);
});

test("thinking off adds the chat-template switch, keeping other kwargs", () => {
  assert.deepEqual(withThinkingOff({ model: "m" }), { model: "m", chat_template_kwargs: { enable_thinking: false } });
  assert.deepEqual(withThinkingOff({ chat_template_kwargs: { a: 1 } }), { chat_template_kwargs: { a: 1, enable_thinking: false } });
  const withEffort = { reasoning_effort: "low" };
  assert.equal(withThinkingOff(withEffort), withEffort);
});

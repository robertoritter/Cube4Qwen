import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { forgetStoredKey, loadStoredKey, resolveKey, saveStoredKey } from "../extensions/server/config.ts";
import {
  isServerName,
  nameProblem,
  loadServers,
  providerId,
  removeServer,
  runtimeKeyEnv,
  saveServers,
  serverOfProvider,
  setModeModel,
} from "../extensions/server/servers.ts";

const llama = { server: { type: "llamacpp", baseUrl: "http://h:8080/v1", key: { from: "none" } }, model: "qwen" };

test("a file from earlier versions becomes the main server", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-srv-"));
  try {
    writeFileSync(join(dir, "castaway.json"), JSON.stringify(llama));
    const f = loadServers(dir);
    assert.deepEqual(Object.keys(f?.servers ?? {}), ["main"]);
    assert.equal(f?.active, "main");
    assert.equal(f?.servers.main?.model, "qwen");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("several servers, active server and mode models round-trip; bad entries are dropped", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-srv-"));
  try {
    // @ts-ignore test data
    saveServers(dir, { servers: { main: llama, cascade: { ...llama, model: "cascade" } }, active: "cascade", modeModels: {} });
    setModeModel(dir, "plan", "castaway-cascade/cascade");
    let f = loadServers(dir);
    assert.deepEqual(Object.keys(f?.servers ?? {}).sort(), ["cascade", "main"]);
    assert.equal(f?.active, "cascade");
    assert.equal(f?.modeModels.plan, "castaway-cascade/cascade");
    setModeModel(dir, "plan", undefined);
    assert.equal(loadServers(dir)?.modeModels.plan, undefined);
    writeFileSync(join(dir, "castaway.json"), JSON.stringify({ servers: { "Bad Name": llama, ok: llama, broken: {} }, active: "gone" }));
    f = loadServers(dir);
    assert.deepEqual(Object.keys(f?.servers ?? {}), ["ok"]);
    assert.equal(f?.active, "ok");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("names, provider ids and key variables", () => {
  assert.ok(isServerName("cascade-3"));
  assert.ok(!isServerName("Cascade"));
  assert.equal(providerId("main"), "castaway");
  assert.equal(providerId("cascade"), "castaway-cascade");
  assert.equal(serverOfProvider("castaway"), "main");
  assert.equal(serverOfProvider("castaway-cascade"), "cascade");
  assert.equal(serverOfProvider("openai"), undefined);
  assert.equal(runtimeKeyEnv("main"), "CASTAWAY_RUNTIME_KEY");
  assert.equal(runtimeKeyEnv("cascade-3"), "CASTAWAY_RUNTIME_KEY_CASCADE_3");
});

test("stored keys are per server, and CASTAWAY_API_KEY overrides only main", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-srv-"));
  try {
    saveStoredKey(dir, "main-secret");
    saveStoredKey(dir, "other-secret", "cascade");
    assert.equal(loadStoredKey(dir), "main-secret");
    assert.equal(loadStoredKey(dir, "cascade"), "other-secret");
    const env = { CASTAWAY_API_KEY: "fixed" };
    assert.equal(resolveKey(dir, { from: "stored" }, env, "main"), "fixed");
    assert.equal(resolveKey(dir, { from: "stored" }, env, "cascade"), "other-secret");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("explains why a new server name can't be used", () => {
  assert.equal(nameProblem("mac", ["main"]), undefined);
  assert.match(nameProblem("http://127.0.0.1:8080", ["main"]) ?? "", /looks like an address/);
  assert.match(nameProblem("192.168.0.10", ["main"]) ?? "", /looks like an address/);
  assert.match(nameProblem("localhost", ["main"]) ?? "", /looks like an address/);
  assert.match(nameProblem("main", ["main"]) ?? "", /already a server named "main"/);
  assert.match(nameProblem("my_server", ["main"]) ?? "", /lowercase letters, digits and -/);
});

test("removing a server drops its entry, its modes and the active choice", () => {
  /** @type {any} */
  const data = {
    servers: { main: structuredClone(llama), rog: structuredClone(llama), mac: structuredClone(llama) },
    active: "rog",
    modeModels: { plan: "castaway-rog/qwen/q4", review: "castaway/qwen", debug: "castaway-rog-2/qwen" },
  };
  assert.equal(removeServer(data, "nope"), 'No server "nope".');
  assert.equal(removeServer(data, "rog"), undefined);
  assert.deepEqual(Object.keys(data.servers), ["main", "mac"]);
  assert.equal(data.active, "main");
  // Only the modes that used this server's models are forgotten.
  assert.deepEqual(data.modeModels, { review: "castaway/qwen", debug: "castaway-rog-2/qwen" });

  assert.equal(removeServer(data, "mac"), undefined);
  assert.equal(data.active, "main", "the active one stays when another is removed");
  assert.match(removeServer(data, "main") ?? "", /only server/);
  assert.deepEqual(Object.keys(data.servers), ["main"]);
});

test("a removed server's pasted key is forgotten; the others stay", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-forget-"));
  try {
    forgetStoredKey(dir, "rog"); // nothing stored yet: no file is created
    assert.equal(loadStoredKey(dir, "rog"), undefined);
    saveStoredKey(dir, "main-key");
    saveStoredKey(dir, "rog-key", "rog");
    forgetStoredKey(dir, "rog");
    assert.equal(loadStoredKey(dir, "rog"), undefined);
    assert.equal(loadStoredKey(dir), "main-key");
    forgetStoredKey(dir);
    assert.equal(loadStoredKey(dir), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("at startup only the active server and the ones a mode uses are asked", async () => {
  const { neededAtStart } = await import("../extensions/server/servers.ts");
  /** @param {string} n */
  const entry = (n) => ({ server: { type: /** @type {const} */ ("llamacpp"), baseUrl: `http://${n}/v1`, key: { from: /** @type {const} */ ("none") } } });
  const servers = { mac: entry("mac"), rog: entry("rog"), office: entry("office") };
  assert.deepEqual(neededAtStart({ servers, active: "mac", modeModels: {} }), ["mac"]);
  assert.deepEqual(neededAtStart({ servers, active: "mac", modeModels: { plan: "castaway-rog/qwen:q4", review: "castaway-rog/qwen:q4" } }), ["mac", "rog"]);
  // A mode pointing at a server that is gone, or at another provider, asks nobody.
  assert.deepEqual(neededAtStart({ servers, active: "mac", modeModels: { plan: "castaway-gone/m", review: "openai/gpt" } }), ["mac"]);
  assert.deepEqual(neededAtStart({ servers: {}, active: "main", modeModels: {} }), []);
});

test("a conversation's model is the last one it used, and none before its first message", async () => {
  const { conversationModel } = await import("../extensions/server/servers.ts");
  const change = { type: "model_change", provider: "castaway-rog", modelId: "a" };
  const user = { type: "message", message: { role: "user" } };
  const reply = { type: "message", message: { role: "assistant", provider: "castaway-mac", model: "b" } };
  // The model a new session starts with was picked by Pi, not by the user.
  assert.equal(conversationModel([]), undefined);
  assert.equal(conversationModel([change]), undefined);
  assert.deepEqual(conversationModel([change, user]), { provider: "castaway-rog", id: "a" });
  assert.deepEqual(conversationModel([change, user, reply]), { provider: "castaway-mac", id: "b" });
  assert.deepEqual(conversationModel([user, reply, change]), { provider: "castaway-rog", id: "a" });
});

test("the stand-in model answers with an error and sends nothing", async () => {
  const { placeholderProvider, PLACEHOLDER_MODEL } = await import("../extensions/server/provider.ts");
  const provider = placeholderProvider("http://127.0.0.1:1/v1", "office");
  assert.ok(provider.streamSimple);
  const model = /** @type {any} */ ({ api: provider.api, provider: "castaway-office", id: PLACEHOLDER_MODEL });
  const result = await provider.streamSimple(model, /** @type {any} */ ({ messages: [] })).result();
  assert.equal(result.stopReason, "error");
  assert.match(result.errorMessage ?? "", /"office" server at http:\/\/127\.0\.0\.1:1\/v1 is not answering\. Nothing was sent/);
});

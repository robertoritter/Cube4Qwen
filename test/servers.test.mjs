import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadStoredKey, resolveKey, saveStoredKey } from "../extensions/server/config.ts";
import {
  isServerName,
  loadServers,
  providerId,
  runtimeKeyEnv,
  saveServers,
  serverOfProvider,
  setModeModel,
} from "../extensions/server/servers.ts";

const llama = { server: { type: "llamacpp", baseUrl: "http://h:8080/v1", key: { from: "none" } }, model: "qwen" };

test("a file from earlier versions becomes the main server", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-srv-"));
  try {
    writeFileSync(join(dir, "cube4qwen.json"), JSON.stringify(llama));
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
    setModeModel(dir, "plan", "cube4qwen-cascade/cascade");
    let f = loadServers(dir);
    assert.deepEqual(Object.keys(f?.servers ?? {}).sort(), ["cascade", "main"]);
    assert.equal(f?.active, "cascade");
    assert.equal(f?.modeModels.plan, "cube4qwen-cascade/cascade");
    setModeModel(dir, "plan", undefined);
    assert.equal(loadServers(dir)?.modeModels.plan, undefined);
    writeFileSync(join(dir, "cube4qwen.json"), JSON.stringify({ servers: { "Bad Name": llama, ok: llama, broken: {} }, active: "gone" }));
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
  assert.equal(providerId("main"), "cube4qwen");
  assert.equal(providerId("cascade"), "cube4qwen-cascade");
  assert.equal(serverOfProvider("cube4qwen"), "main");
  assert.equal(serverOfProvider("cube4qwen-cascade"), "cascade");
  assert.equal(serverOfProvider("openai"), undefined);
  assert.equal(runtimeKeyEnv("main"), "CUBE4QWEN_RUNTIME_KEY");
  assert.equal(runtimeKeyEnv("cascade-3"), "CUBE4QWEN_RUNTIME_KEY_CASCADE_3");
});

test("stored keys are per server, and CUBE4QWEN_API_KEY overrides only main", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-srv-"));
  try {
    saveStoredKey(dir, "main-secret");
    saveStoredKey(dir, "other-secret", "cascade");
    assert.equal(loadStoredKey(dir), "main-secret");
    assert.equal(loadStoredKey(dir, "cascade"), "other-secret");
    const env = { CUBE4QWEN_API_KEY: "fixed" };
    assert.equal(resolveKey(dir, { from: "stored" }, env, "main"), "fixed");
    assert.equal(resolveKey(dir, { from: "stored" }, env, "cascade"), "other-secret");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

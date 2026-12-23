import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { agentDir, buildPiArgs, bundledExtensions, migrateLegacyDir, nodeIsSupported, withLegacyEnv } from "../src/launcher.mjs";

test("checks the minimum Node version", () => {
  assert.equal(nodeIsSupported("v22.19.0"), true);
  assert.equal(nodeIsSupported("v22.24.1"), true);
  assert.equal(nodeIsSupported("v26.13.0"), true);
  assert.equal(nodeIsSupported("v22.18.9"), false);
  assert.equal(nodeIsSupported("v20.11.0"), false);
});

test("uses ~/.castaway unless CASTAWAY_HOME is set", () => {
  assert.match(agentDir({}), /\.castaway$/);
  assert.equal(agentDir({ CASTAWAY_HOME: "/tmp/c4q" }), resolve("/tmp/c4q"));
});

test("finds only extension folders that have an index.ts, sorted", () => {
  const root = mkdtempSync(join(tmpdir(), "c4q-"));
  try {
    for (const name of ["zeta", "alpha", "empty"]) mkdirSync(join(root, "extensions", name), { recursive: true });
    writeFileSync(join(root, "extensions", "zeta", "index.ts"), "");
    writeFileSync(join(root, "extensions", "alpha", "index.ts"), "");
    writeFileSync(join(root, "extensions", "loose.ts"), "");
    const found = bundledExtensions(root).map((f) => f.slice(root.length).replaceAll("\\", "/"));
    assert.deepEqual(found, ["/extensions/alpha/index.ts", "/extensions/zeta/index.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("builds Pi arguments with our defaults first and user arguments last", () => {
  const args = buildPiArgs({ extensions: ["/x/a.ts"], agentDir: "/home/u/.castaway", userArgs: ["-p", "hi"] });
  assert.deepEqual(args, ["--agent-dir", "/home/u/.castaway", "--no-skills", "--no-extensions", "--extension", "/x/a.ts", "-p", "hi"]);
});

test("respects a user-provided --agent-dir", () => {
  const args = buildPiArgs({ extensions: [], agentDir: "/default", userArgs: ["--agent-dir", "/mine"] });
  assert.ok(!args.includes("/default"));
  assert.deepEqual(args.slice(-2), ["--agent-dir", "/mine"]);
});

test("resolves Pi's CLI from the installed dependency", async () => {
  const { existsSync } = await import("node:fs");
  const { piCliPath } = await import("../src/launcher.mjs");
  const cli = piCliPath();
  assert.match(cli, /pi-coding-agent[\\/]dist[\\/]bundle[\\/]cli\.js$/);
  assert.ok(existsSync(cli));
});

test("child env: offline by default, downloads only when allowed", async () => {
  const { childEnv } = await import("../src/launcher.mjs");
  const off = childEnv({ PATH: "/bin" }, "/d");
  assert.equal(off.PI_OFFLINE, "1");
  assert.equal(off.CASTAWAY_AGENT_DIR, "/d");
  assert.equal(childEnv({ CASTAWAY_ALLOW_DOWNLOADS: "1" }, "/d").PI_OFFLINE, undefined);
});

test("passes our system prompt and keeps skills off unless asked", async () => {
  const { readSystemPrompt } = await import("../src/launcher.mjs");
  const prompt = readSystemPrompt();
  assert.ok(prompt && prompt.startsWith("You are Castaway"));
  const args = buildPiArgs({ extensions: [], agentDir: "/d", userArgs: [], systemPrompt: "P" });
  assert.deepEqual(args.slice(2, 5), ["--system-prompt", "P", "--no-skills"]);
  const withSkills = buildPiArgs({ extensions: [], agentDir: "/d", userArgs: [], skills: true });
  assert.ok(!withSkills.includes("--no-skills"));
  const own = buildPiArgs({ extensions: [], agentDir: "/d", userArgs: ["--system-prompt", "mine"], systemPrompt: "P" });
  assert.ok(!own.includes("P"));
});

test("default settings fill gaps but never override the user", async () => {
  const { ensureDefaultSettings } = await import("../src/launcher.mjs");
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "c4q-set-"));
  try {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ hideThinkingBlock: false, theme: "x" }));
    assert.equal(ensureDefaultSettings(dir), true);
    const s = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    assert.equal(s.hideThinkingBlock, false);
    assert.equal(s.quietStartup, "header");
    assert.equal(s.theme, "x");
    assert.equal(ensureDefaultSettings(dir), false);
    writeFileSync(join(dir, "settings.json"), "{broken");
    assert.equal(ensureDefaultSettings(dir), false);
    assert.equal(readFileSync(join(dir, "settings.json"), "utf8"), "{broken");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("old CUBE4QWEN_* variables still work, without overriding CASTAWAY_*", () => {
  const env = withLegacyEnv({ CUBE4QWEN_API_KEY: "old", CUBE4QWEN_HOME: "/h", CASTAWAY_HOME: "/new" });
  assert.equal(env.CASTAWAY_API_KEY, "old");
  assert.equal(env.CASTAWAY_HOME, "/new");
});

test("moves ~/.cube4qwen to the new folder once, renaming provider ids", () => {
  const base = mkdtempSync(join(tmpdir(), "castaway-migrate-"));
  try {
    const legacy = join(base, ".cube4qwen");
    const dir = join(base, ".castaway");
    mkdirSync(legacy);
    writeFileSync(join(legacy, "cube4qwen.json"), '{"active":"main","modeModels":{"plan":"cube4qwen-mac/qwen4"}}');
    writeFileSync(join(legacy, "settings.json"), '{"defaultProvider":"cube4qwen","defaultModel":"qwen4"}');
    assert.equal(migrateLegacyDir(dir, legacy), true);
    assert.equal(existsSync(legacy), false);
    assert.match(readFileSync(join(dir, "castaway.json"), "utf8"), /"castaway-mac\/qwen4"/);
    assert.match(readFileSync(join(dir, "settings.json"), "utf8"), /"defaultProvider":"castaway"/);
    assert.equal(migrateLegacyDir(dir, legacy), false, "runs only once");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

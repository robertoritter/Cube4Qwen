import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentDir, buildPiArgs, bundledExtensions, nodeIsSupported } from "../src/launcher.mjs";

test("checks the minimum Node version", () => {
  assert.equal(nodeIsSupported("v22.19.0"), true);
  assert.equal(nodeIsSupported("v22.24.1"), true);
  assert.equal(nodeIsSupported("v26.13.0"), true);
  assert.equal(nodeIsSupported("v22.18.9"), false);
  assert.equal(nodeIsSupported("v20.11.0"), false);
});

test("uses ~/.cube4qwen unless CUBE4QWEN_HOME is set", () => {
  assert.match(agentDir({}), /\.cube4qwen$/);
  assert.equal(agentDir({ CUBE4QWEN_HOME: "/tmp/c4q" }), "/tmp/c4q");
});

test("finds only extension folders that have an index.ts, sorted", () => {
  const root = mkdtempSync(join(tmpdir(), "c4q-"));
  try {
    for (const name of ["zeta", "alpha", "empty"]) mkdirSync(join(root, "extensions", name), { recursive: true });
    writeFileSync(join(root, "extensions", "zeta", "index.ts"), "");
    writeFileSync(join(root, "extensions", "alpha", "index.ts"), "");
    writeFileSync(join(root, "extensions", "loose.ts"), "");
    const found = bundledExtensions(root).map((f) => f.slice(root.length));
    assert.deepEqual(found, ["/extensions/alpha/index.ts", "/extensions/zeta/index.ts"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("builds Pi arguments with our defaults first and user arguments last", () => {
  const args = buildPiArgs({ extensions: ["/x/a.ts"], agentDir: "/home/u/.cube4qwen", userArgs: ["-p", "hi"] });
  assert.deepEqual(args, ["--agent-dir", "/home/u/.cube4qwen", "--no-skills", "--no-extensions", "--extension", "/x/a.ts", "-p", "hi"]);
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
  assert.equal(off.CUBE4QWEN_AGENT_DIR, "/d");
  assert.equal(childEnv({ CUBE4QWEN_ALLOW_DOWNLOADS: "1" }, "/d").PI_OFFLINE, undefined);
});

test("passes our system prompt and keeps skills off unless asked", async () => {
  const { readSystemPrompt } = await import("../src/launcher.mjs");
  const prompt = readSystemPrompt();
  assert.ok(prompt && prompt.startsWith("You are Cube4Qwen"));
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

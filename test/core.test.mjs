import { test } from "node:test";
import assert from "node:assert/strict";
import core from "../extensions/core/index.ts";

test("/exit closes Castaway through Pi's own shutdown", async () => {
  /** @type {Record<string, { description: string, handler: (args: string, ctx: unknown) => Promise<void> }>} */
  const commands = {};
  const pi = { on() {}, registerCommand: (/** @type {string} */ name, /** @type {any} */ c) => (commands[name] = c) };
  core(/** @type {any} */ (pi));
  assert.ok(commands.exit, "the command exists");
  assert.match(commands.exit.description, /Castaway/);
  let closed = 0;
  await commands.exit.handler("", { shutdown: () => closed++ });
  assert.equal(closed, 1);
});

test("commands get an environment that never waits for a pager, an editor or a password", async () => {
  const { default: core, NON_INTERACTIVE } = await import("../extensions/core/index.ts");
  const before = { ...process.env };
  try {
    delete process.env.GIT_PAGER;
    process.env.PAGER = "less -R";
    core(/** @type {any} */ ({ on() {}, registerCommand() {} }));
    assert.equal(process.env.GIT_PAGER, "cat");
    assert.equal(process.env.GIT_EDITOR, NON_INTERACTIVE.GIT_EDITOR);
    assert.equal(process.env.PAGER, "less -R", "the user's own value is kept");
  } finally {
    process.env = before;
  }
});

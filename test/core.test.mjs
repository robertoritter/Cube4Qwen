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

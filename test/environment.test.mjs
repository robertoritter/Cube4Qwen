import assert from "node:assert/strict";
import { test } from "node:test";
import { describeEnvironment, onPath } from "../extensions/environment/detect.ts";

test("macOS with python3 only", () => {
  const has = (/** @type {string} */ c) => ["python3", "pip3", "node", "npm", "git"].includes(c);
  const text = describeEnvironment("darwin", has);
  assert.match(text, /^OS: macOS\./);
  assert.match(text, /cat -e/);
  assert.match(text, /Available: python3, pip3, node, npm, git\./);
  assert.match(text, /There is no python command; use python3\./);
  assert.match(text, /There is no pip command; use pip3\./);
});

test("no trap line when both names exist", () => {
  const text = describeEnvironment("linux", (c) => ["python", "python3"].includes(c));
  assert.doesNotMatch(text, /There is no/);
  assert.doesNotMatch(text, /BSD/);
});

test("onPath finds real executables", () => {
  assert.equal(onPath("node", process.env.PATH), true);
  assert.equal(onPath("surely-not-a-command-c4q", process.env.PATH), false);
});

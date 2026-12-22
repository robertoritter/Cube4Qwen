import assert from "node:assert/strict";
import { test } from "node:test";
import { editsOf, repairEdits, repairWrite } from "../extensions/edit-repair/repair.ts";

test("oldText with a newline the file does not end with is trimmed", () => {
  const file = "def soma(a, b):\n    return a + b";
  const edits = [{ oldText: "    return a + b\n", newText: "    return a + b\n\n\ndef subtrai(a, b):\n    return a - b\n" }];
  assert.equal(repairEdits(file, edits), 1);
  assert.equal(edits[0]?.oldText, "    return a + b");
});

test("text that matches, or matches elsewhere, is left alone", () => {
  const ok = [{ oldText: "return a + b", newText: "x" }];
  assert.equal(repairEdits("return a + b\n", ok), 0);
  const notAtEnd = [{ oldText: "foo\n", newText: "x" }];
  assert.equal(repairEdits("foo bar", notAtEnd), 0);
  assert.equal(notAtEnd[0]?.oldText, "foo\n");
  const twice = [{ oldText: "a\n", newText: "x" }];
  assert.equal(repairEdits("a b a", twice), 0);
});

test("CRLF files compare as LF", () => {
  const edits = [{ oldText: "x = 1\n", newText: "x = 2\n" }];
  assert.equal(repairEdits("y = 0\r\nx = 1", edits), 1);
});

test("writes get a final newline", () => {
  const input = { content: "a" };
  assert.equal(repairWrite(input), true);
  assert.equal(input.content, "a\n");
  assert.equal(repairWrite({ content: "" }), false);
  assert.equal(repairWrite({ content: "b\n" }), false);
});

test("both edit shapes", () => {
  assert.equal(editsOf({ edits: [{ oldText: "a", newText: "b" }] }).length, 1);
  assert.equal(editsOf({ oldText: "a", newText: "b" }).length, 1);
  assert.equal(editsOf({}).length, 0);
});

import { closestSnippet, lineSimilarity, notFoundHint } from "../extensions/edit-repair/repair.ts";
import { LoopBreaker } from "../extensions/loop-breaker/breaker.ts";

test("closest snippet finds the text the model meant", () => {
  const file = "import os\n\ndef soma(a, b):\n    return a + b\n\ndef subtrai(a, b):\n    return a - b\n";
  const s = closestSnippet(file, "def soma(a,b):\n    return a+b\n");
  assert.equal(s?.start, 3);
  assert.equal(s?.end, 4);
  assert.equal(s?.text, "def soma(a, b):\n    return a + b");
  assert.equal(closestSnippet(file, "class Totally(Different):\n    pass"), undefined);
  assert.equal(lineSimilarity("  x = 1", "x = 1  "), 1);
});

test("not-found hint names the lines or says to read again", () => {
  assert.match(notFoundHint("a.py", "x = 1\ny = 2\n", "y = 3"), /line 2[\s\S]*y = 2/);
  assert.match(notFoundHint("a.py", "x = 1\n", "class Q:\n    def zzz(self): pass"), /Read the file again/);
});

test("loop breaker blocks the third identical call in a row", () => {
  const b = new LoopBreaker();
  assert.equal(b.check("bash", { command: "ls" }), undefined);
  assert.equal(b.check("bash", { command: "ls" }), undefined);
  assert.match(b.check("bash", { command: "ls" }) ?? "", /different approach/);
  assert.equal(b.check("read", { path: "a" }), undefined);
  assert.equal(b.check("bash", { command: "ls" }), undefined);
  b.reset();
});

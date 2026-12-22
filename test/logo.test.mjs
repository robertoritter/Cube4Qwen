import { test } from "node:test";
import assert from "node:assert/strict";
import { ansiColors, packGlyph, renderLogo } from "../extensions/core/logo.ts";

test("packs two pixel rows into one half-block line", () => {
  assert.deepEqual(packGlyph(["#.#.", "##.."]), ["█▄▀ "]);
});

test("renders the wordmark as 4 lines with purple and gray segments", () => {
  const lines = renderLogo({ purple: "<P>", gray: "<G>", reset: "</>" });
  assert.equal(lines.length, 4);
  for (const line of lines) {
    assert.ok(line.startsWith("<P>"));
    assert.equal((line.match(/<G>/g) ?? []).length, 1);
  }
  const plain = lines.map((l) => l.replace(/<\/?[PG]?>/g, ""));
  const widths = new Set(plain.map((l) => [...l].length));
  assert.equal(widths.size, 1, "all lines have the same width");
});

test("uses true color only when the terminal supports it", () => {
  assert.match(ansiColors({ COLORTERM: "truecolor" }).purple, /38;2;139;92;246/);
  assert.match(ansiColors({}).purple, /38;5;135/);
});

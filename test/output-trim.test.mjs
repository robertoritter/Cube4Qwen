import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import outputTrim, { outputDir } from "../extensions/output-trim/index.ts";
import { isNoisy, trimOutput } from "../extensions/output-trim/trim.ts";
import { readableRoots } from "../extensions/shared/readable.ts";

const range = (/** @type {number} */ n, /** @type {(i: number) => string} */ line) => Array.from({ length: n }, (_, i) => line(i)).join("\n");

test("commands known for long progress output", () => {
  for (const c of ["npm test", "python3 -m pytest -q", "npx tsc --noEmit", "make", "cargo build", "go test ./...", "pip install -r requirements.txt", "npm run lint"]) {
    assert.equal(isNoisy(c), true, c);
  }
  for (const c of ["cat soma.py", "ls -la", "grep -rn soma .", "git log"]) assert.equal(isNoisy(c), false, c);
});

test("short output is left as it is", () => {
  assert.equal(trimOutput("ok\n", true), undefined);
  assert.equal(trimOutput(range(60, (i) => `ok ${i}`), true), undefined);
  assert.equal(trimOutput(range(200, (i) => `row ${i}`), false), undefined, "not a test or build: larger limit");
});

test("a long test run reaches the model as its failures and the summary", () => {
  const output = [
    range(120, (i) => `ok ${i} - case ${i}`),
    "not ok 121 - soma of negatives",
    "  expected: -3",
    "  actual: 3",
    range(200, (i) => `ok ${122 + i} - case`),
    "# tests 321",
    "# pass 320",
    "# fail 1",
  ].join("\n");
  const trimmed = trimOutput(output, true, "/tmp/full.txt");
  assert.ok(trimmed);
  assert.match(trimmed.text, /ok 119 - case 119\nnot ok 121 - soma of negatives\n {2}expected: -3\n {2}actual: 3/);
  assert.match(trimmed.text, /# pass 320\n# fail 1\n/);
  assert.match(trimmed.text, /\[… 118 lines omitted …\]/);
  assert.doesNotMatch(trimmed.text, /ok 50 - case 50/);
  assert.match(trimmed.text, /\[Output trimmed: \d+ of 326 lines shown, the first failures and the end\. Full output: \/tmp\/full\.txt/);
  assert.ok(trimmed.text.split("\n").length < 40);
});

test("for a compiler, the first errors are kept, not the last", () => {
  const output = `${range(150, (i) => `src/a.ts(${i + 1},5): error TS2322: Type 'string' is not assignable to type 'number'. [${i}]`)}\n\nFound 150 errors.`;
  const trimmed = trimOutput(output, true);
  assert.ok(trimmed);
  assert.match(trimmed.text, /^src\/a\.ts\(1,5\): error TS2322/);
  assert.match(trimmed.text, /\[0\]\n.*\[1\]\n/);
  assert.match(trimmed.text, /Found 150 errors\./);
  assert.doesNotMatch(trimmed.text, /\[100\]/);
  assert.ok(trimmed.shown <= 60);
});

test("with no failure in sight, the start and the end are kept", () => {
  const trimmed = trimOutput(range(500, (i) => `line ${i}`), false);
  assert.ok(trimmed);
  assert.match(trimmed.text, /^line 0\n/);
  assert.match(trimmed.text, /line 14\n\[… 440 lines omitted …\]\nline 455\n/);
  assert.match(trimmed.text, /line 499\n\n\[Output trimmed: 60 of 500 lines shown, the start and the end\.\]$/);
});

test("warnings are kept only when there is no error; '0 errors' is not an error", () => {
  const warnings = `${range(100, (i) => `compiling ${i}`)}\nwarning: unused variable x\n${range(100, (i) => `linking ${i}`)}\nDone, 0 errors.`;
  assert.match(trimOutput(warnings, true)?.text ?? "", /compiling 99\nwarning: unused variable x\nlinking 0/);
  const both = `${range(100, (i) => `warning: w${i}`)}\nmain.c:3: error: boom\n${range(50, (i) => `note ${i}`)}`;
  const text = trimOutput(both, true)?.text ?? "";
  assert.match(text, /main\.c:3: error: boom/);
  assert.doesNotMatch(text, /warning: w10\n/);
});

test("very long lines and very long failure text stay within the budget", () => {
  const output = range(100, (i) => `ERROR ${i} ${"x".repeat(2000)}`);
  const text = trimOutput(output, true)?.text ?? "";
  assert.ok(text.length < 8000, String(text.length));
  assert.match(text, /^ERROR 0 x+…\n/);
  assert.match(text, /ERROR 99 /, "the end is always kept");
});

let dir = "";
const saved = { ...process.env };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "castaway-trim-"));
  process.env.CASTAWAY_OUTPUT_DIR = dir;
  delete process.env.CASTAWAY_NO_TRIM;
});
afterEach(() => {
  readableRoots().delete(outputDir());
  process.env = { ...saved };
  rmSync(dir, { recursive: true, force: true });
});

function load() {
  /** @type {Record<string, any>} */
  const handlers = {};
  outputTrim(/** @type {any} */ ({ on: (/** @type {string} */ name, /** @type {unknown} */ fn) => (handlers[name] = fn) }));
  const result = (/** @type {string} */ toolName, /** @type {string} */ command, /** @type {string} */ text, /** @type {any} */ details = undefined) =>
    handlers.tool_result({ toolName, toolCallId: "call/1", input: { command }, content: [{ type: "text", text }], details }, {});
  return { handlers, result };
}

test("long command output is trimmed and the full output is saved where the model may read it", () => {
  const s = load();
  s.handlers.session_start();
  assert.ok(readableRoots().has(outputDir()));
  const output = `${range(300, (i) => `ok ${i}`)}\nnot ok 300 - boom\n# fail 1`;
  const out = s.result("bash", "npm test", output);
  const file = join(outputDir(), "call_1.txt");
  assert.match(out.content[0].text, /not ok 300 - boom/);
  assert.ok(out.content[0].text.includes(`Full output: ${file}`));
  assert.equal(readFileSync(file, "utf8"), output);

  // Short output, other tools: untouched. Output Pi already saved: its file is used.
  assert.equal(s.result("bash", "npm test", "ok\n"), undefined);
  assert.equal(s.result("read", "", output), undefined);
  const again = s.result("bash", "npm test", output, { fullOutputPath: "/tmp/pi-full.log" });
  assert.match(again.content[0].text, /Full output: \/tmp\/pi-full\.log/);
});

test("CASTAWAY_NO_TRIM=1 registers nothing", () => {
  process.env.CASTAWAY_NO_TRIM = "1";
  assert.deepEqual(Object.keys(load().handlers), []);
  assert.equal(existsSync(outputDir()), false);
});

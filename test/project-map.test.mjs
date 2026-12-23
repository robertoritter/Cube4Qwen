import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import project from "../extensions/project/index.ts";
import { listFiles, projectMap, symbolsOf } from "../extensions/project/map.ts";

let dir = "";
const saved = { ...process.env };
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "castaway-map-"))));
afterEach(() => {
  process.env = { ...saved };
  rmSync(dir, { recursive: true, force: true });
});
const put = (/** @type {string} */ name, content = "") => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), content);
};

test("main symbols by language", () => {
  assert.deepEqual(symbolsOf("a.py", "import os\n\nclass Conta:\n    def saldo(self):\n        pass\n\ndef soma(a, b):\n    return a + b\n\nasync def busca():\n    pass\n\ndef _privado():\n    pass\n"), ["Conta", "soma", "busca"]);
  assert.deepEqual(
    symbolsOf("a.ts", "import x from 'y';\nexport function run() {}\nexport default class App {}\nexport const LIMIT = 3;\ninterface Opts {}\nexport type Id = string;\nconst local = 1;\n  function nested() {}\nasync function load() {}\n"),
    ["run", "App", "LIMIT", "Opts", "Id", "load"],
  );
  assert.deepEqual(symbolsOf("a.go", "package main\n\ntype Server struct{}\n\nfunc (s *Server) Start() {}\n\nfunc main() {}\n"), ["Server", "Start", "main"]);
  assert.deepEqual(symbolsOf("a.rs", "pub struct Conta;\nfn soma() {}\npub async fn busca() {}\n"), ["Conta", "soma", "busca"]);
  assert.deepEqual(symbolsOf("notes.md", "# def x\n"), []);
});

test("dependency folders, hidden entries and binary or lock files are not listed", () => {
  for (const name of ["src/a.py", "README.md", "node_modules/x/index.js", ".git/config", ".env", "dist/a.js", "logo.png", "package-lock.json", "venv/lib/x.py"]) put(name);
  assert.deepEqual(listFiles(dir), { files: ["README.md", "src/a.py"], complete: true });
});

test("the map lists files with their symbols; test files by name only", () => {
  put("soma.py", "def soma(a, b):\n    return a + b\n\ndef divide(a, b):\n    return a / b\n");
  put("test_soma.py", "def test_soma():\n    pass\n");
  put("test-parser.js", "function ok() {}\n");
  put("rotas/csv_export.py", "class Exportador:\n    pass\n");
  put("README.md", "# x\n");
  assert.equal(projectMap(dir), "README.md\nrotas/csv_export.py: Exportador\nsoma.py: soma, divide\ntest-parser.js\ntest_soma.py");
  assert.equal(projectMap(mkdtempSync(join(tmpdir(), "castaway-empty-"))), undefined);
});

test("a large project gives up detail to stay small", () => {
  for (let i = 0; i < 40; i++) put(`src/mod${i}/file${i}.py`, Array.from({ length: 12 }, (_, j) => `def function_number_${j}():\n    pass\n`).join("\n"));
  const withSymbols = projectMap(dir, 100000) ?? "";
  assert.match(withSymbols, /src\/mod0\/file0\.py: function_number_0, .*function_number_7, …/);
  const small = projectMap(dir, 1500) ?? "";
  assert.ok(small.length <= 1520, String(small.length));
  assert.doesNotMatch(small, /function_number/);
  const tiny = projectMap(dir, 300) ?? "";
  assert.match(tiny, /^src\/mod0\/ \(1 file\)/);
  assert.match(tiny, /… and \d+ more$/);
});

test("the map section is stable in a session; /map and compaction refresh it", async () => {
  /** @type {Record<string, any>} */
  const handlers = {};
  /** @type {Record<string, any>} */
  const commands = {};
  /** @type {string[]} */
  const notes = [];
  project(/** @type {any} */ ({ on: (/** @type {string} */ n, /** @type {unknown} */ fn) => (handlers[n] = fn), registerCommand: (/** @type {string} */ n, /** @type {any} */ spec) => (commands[n] = spec) }));
  const ctx = { cwd: dir, ui: { notify: (/** @type {string} */ text) => notes.push(text) } };
  const start = () => {
    /** @type {{ systemPromptOptions: { sections: Record<string, string> } }} */
    const event = { systemPromptOptions: { sections: {} } };
    handlers.before_agent_start(event, ctx);
    return event.systemPromptOptions.sections.project_map;
  };
  put("a.py", "def a():\n    pass\n");
  handlers.session_start();
  const first = start();
  assert.match(first ?? "", /^Files and main symbols when the session began.*\na\.py: a$/);
  put("b.py", "def b():\n    pass\n");
  assert.equal(start(), first, "a new file must not move the prompt");

  await commands.map.handler("", ctx);
  assert.match(notes.at(-1) ?? "", /refreshed[\s\S]*b\.py: b/);
  assert.match(start() ?? "", /b\.py: b$/);

  put("c.py", "");
  handlers.session_compact();
  assert.match(start() ?? "", /c\.py$/);
});

test("CASTAWAY_NO_MAP=1 leaves the map out", () => {
  process.env.CASTAWAY_NO_MAP = "1";
  /** @type {Record<string, any>} */
  const handlers = {};
  /** @type {string[]} */
  const commands = [];
  project(/** @type {any} */ ({ on: (/** @type {string} */ n, /** @type {unknown} */ fn) => (handlers[n] = fn), registerCommand: (/** @type {string} */ n) => commands.push(n) }));
  put("a.py", "");
  /** @type {{ systemPromptOptions: { sections: Record<string, string> } }} */
  const event = { systemPromptOptions: { sections: {} } };
  handlers.before_agent_start(event, { cwd: dir });
  assert.deepEqual([Object.keys(event.systemPromptOptions.sections), commands], [["project"].filter(() => false), []]);
});

import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import freshRead from "../extensions/fresh-read/index.ts";
import { filesShownBy, SeenFiles } from "../extensions/fresh-read/fresh.ts";

let dir = "";
const saved = { ...process.env };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "castaway-fresh-"));
  writeFileSync(join(dir, "a.py"), "x = 1\n");
  writeFileSync(join(dir, "b.py"), "y = 2\n");
});
afterEach(() => {
  process.env = { ...saved };
  rmSync(dir, { recursive: true, force: true });
});

/** Changes a file the way a command or the user would: new content and a later time. */
function touch(/** @type {string} */ name, content = "changed\n") {
  const file = join(dir, name);
  writeFileSync(file, content);
  const later = new Date(Date.now() + 5000);
  utimesSync(file, later, later);
}

test("a file must be read before it is changed, and again after it changes", () => {
  const seen = new SeenFiles();
  const a = join(dir, "a.py");
  assert.match(seen.problem(a, "a.py") ?? "", /^Read the file first: a\.py has not been read in this session/);
  seen.note(a);
  assert.equal(seen.problem(a, "a.py"), undefined);
  touch("a.py");
  assert.match(seen.problem(a, "a.py") ?? "", /^Read the file first: a\.py changed since you last read it/);
  seen.note(a);
  assert.equal(seen.problem(a, "a.py"), undefined);
  seen.forget();
  assert.match(seen.problem(a, "a.py") ?? "", /has not been read/);
  // New files and folders have nothing to read.
  assert.equal(seen.problem(join(dir, "new.py"), "new.py"), undefined);
  assert.equal(seen.problem(dir, "."), undefined);
});

test("files shown by a shell command count as read", () => {
  const a = join(dir, "a.py");
  const b = join(dir, "b.py");
  assert.deepEqual(filesShownBy("cat a.py", dir), [a]);
  assert.deepEqual(filesShownBy(`head -20 a.py && sed -n 1,5p "b.py"`, dir), [a, b]);
  assert.deepEqual(filesShownBy("ls; tail -n 3 ./b.py | wc -l", dir), [b]);
  // Not shown: other programs, files that do not exist, patterns, sed that edits.
  for (const command of ["grep x a.py", "python3 a.py", "cat missing.py", "cat *.py", "sed -i s/x/y/ a.py", "echo cat a.py"]) {
    assert.deepEqual(filesShownBy(command, dir), [], command);
  }
});

function load() {
  /** @type {Record<string, any>} */
  const handlers = {};
  freshRead(/** @type {any} */ ({ on: (/** @type {string} */ name, /** @type {unknown} */ fn) => (handlers[name] = fn) }));
  const ctx = { cwd: dir };
  const call = (/** @type {string} */ toolName, /** @type {Record<string, unknown>} */ input) => handlers.tool_call({ toolName, input }, ctx);
  const result = (/** @type {string} */ toolName, /** @type {Record<string, unknown>} */ input, isError = false) =>
    handlers.tool_result({ toolName, input, isError, content: [] }, ctx);
  return { handlers, call, result };
}

test("edits and overwrites of unread files are refused; new files are not", () => {
  const s = load();
  s.handlers.session_start();
  const refused = s.call("edit", { path: "a.py", edits: [] });
  assert.equal(refused.block, true);
  assert.match(refused.reason, /^Read the file first: a\.py/);
  assert.equal(s.call("write", { path: "a.py", content: "z" }).block, true);
  assert.equal(s.call("write", { path: "new.py", content: "z" }), undefined);
  assert.equal(s.call("read", { path: "a.py" }), undefined);
  assert.equal(s.call("bash", { command: "rm a.py" }), undefined);

  // A failed read does not count; a read does, by any spelling of the path.
  s.result("read", { path: "a.py" }, true);
  assert.equal(s.call("edit", { path: "a.py", edits: [] }).block, true);
  s.result("read", { path: "./a.py" });
  assert.equal(s.call("edit", { path: join(dir, "a.py"), edits: [] }), undefined);
  assert.equal(s.call("edit", { path: "@a.py", edits: [] }), undefined);
});

test("the model's own edits keep the file fresh; changes by anything else do not", () => {
  const s = load();
  s.result("read", { path: "a.py" });
  touch("a.py", "x = 2\n"); // the edit tool runs
  s.result("edit", { path: "a.py", edits: [] });
  assert.equal(s.call("edit", { path: "a.py", edits: [] }), undefined);

  touch("a.py", "formatted\n"); // a formatter or the user
  assert.match(s.call("edit", { path: "a.py", edits: [] }).reason, /changed since you last read it/);
  s.result("bash", { command: "cat a.py" });
  assert.equal(s.call("edit", { path: "a.py", edits: [] }), undefined);

  // A file the model wrote is known to it.
  touch("new.py", "n = 1\n");
  s.result("write", { path: "new.py", content: "n = 1\n" });
  assert.equal(s.call("edit", { path: "new.py", edits: [] }), undefined);
});

test("after compaction files must be read again", () => {
  const s = load();
  s.result("read", { path: "a.py" });
  s.handlers.session_compact();
  assert.equal(s.call("edit", { path: "a.py", edits: [] }).block, true);
});

test("CASTAWAY_NO_READ_FIRST=1 registers nothing", () => {
  process.env.CASTAWAY_NO_READ_FIRST = "1";
  assert.deepEqual(Object.keys(load().handlers), []);
});

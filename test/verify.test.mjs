import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import verify from "../extensions/verify/index.ts";
import { changeNote, claimedFiles, claimedOutcomes, lineDelta, unbackedOutcomes, unchangedClaims } from "../extensions/verify/verify.ts";
import { setChangeProbe } from "../extensions/shared/changes.ts";
import { setChecksOutcome } from "../extensions/shared/checks-state.ts";
import { setCurrentMode } from "../extensions/shared/mode.ts";

test("line counts between two versions of a file", () => {
  assert.deepEqual(lineDelta("a\nb\nc\n", "a\nB\nc\nd\n"), { added: 2, removed: 1 });
  assert.deepEqual(lineDelta("a\nb\n", "a\nb\n"), { added: 0, removed: 0 });
  assert.deepEqual(lineDelta("a\na\n", "a\n"), { added: 0, removed: 1 });
  assert.deepEqual(lineDelta("", "x\ny"), { added: 2, removed: 0 });
});

test("what an edit or write result says about the change", () => {
  assert.equal(changeNote("edit", "a\nb\n", "a\nc\n"), "Changed: +1 -1 lines.");
  assert.equal(changeNote("edit", "a\n", "a\n"), "Nothing changed: the file is identical to before this call.");
  assert.equal(changeNote("write", undefined, "a\nb\n"), "Created: 2 lines.");
  assert.equal(changeNote("write", undefined, "ok"), "Created: 1 line.");
  assert.equal(changeNote("write", "a\n", "a\nb\n"), "Overwrote: +1 -0 lines.");
  assert.equal(changeNote("write", "a\n", "a\n"), "Nothing changed: the file already had exactly this content.");
  assert.equal(changeNote("edit", "a\n", undefined), "Warning: the file does not exist after this call.");
});

test("files a final answer claims to have changed", () => {
  assert.deepEqual(claimedFiles("I updated `soma.py` and added tests to test_soma.py."), ["soma.py", "test_soma.py"]);
  assert.deepEqual(claimedFiles("Alterei rotas/csv_export.py e criei o arquivo docs/uso.md."), ["rotas/csv_export.py", "docs/uso.md"]);
  assert.deepEqual(claimedFiles("- **soma.py**: implemented `divide`\n- test_soma.py: 3 new cases"), ["soma.py"]);
  // Plans, conditions, negations, questions and code are not claims.
  for (const text of [
    "Plan:\n1. soma.py: add divide\n2. Run the tests",
    "I will update soma.py next.",
    "Vou alterar soma.py em seguida.",
    "soma.py was not changed.",
    "Não alterei soma.py.",
    "You should have updated soma.py first.",
    "Should I have updated soma.py?",
    "```\n# updated soma.py\n```",
    "The tests passed. See https://example.com/changed.html and version 1.2.",
    "I updated the function, e.g. the divide one.",
    "soma.py already had it, so nothing was updated.",
    'Dizer que "atualizei soma.py" era falso: nenhuma alteração foi feita.',
    "The harness said that “I updated soma.py” was wrong.",
  ]) assert.deepEqual(claimedFiles(text), [], text);
});

test("claims are checked against the files that really changed", () => {
  const changed = ["/p/soma.py", "rotas/csv_export.py"];
  assert.deepEqual(unchangedClaims(["soma.py", "test_soma.py", "rotas/csv_export.py", "./soma.py", "x/soma.py"], changed), ["test_soma.py", "x/soma.py"]);
  assert.deepEqual(unchangedClaims([], changed), []);
});

let dir = "";
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "castaway-verify-"))));
afterEach(() => {
  setChangeProbe(undefined);
  setChecksOutcome(undefined);
  setCurrentMode("normal");
  rmSync(dir, { recursive: true, force: true });
});

function load() {
  /** @type {Record<string, any>} */
  const handlers = {};
  /** @type {any[]} */
  const sent = [];
  /** @type {string[]} */
  const notes = [];
  const pi = {
    on: (/** @type {string} */ name, /** @type {unknown} */ fn) => (handlers[name] = fn),
    sendMessage: (/** @type {any} */ message, /** @type {any} */ options) => sent.push({ message, options }),
  };
  verify(/** @type {any} */ (pi));
  const ctx = { cwd: dir, hasUI: true, ui: { notify: (/** @type {string} */ text) => notes.push(text) } };
  /** Runs one tool call through the hooks; `act` stands for the tool itself. */
  const call = async (/** @type {string} */ toolName, /** @type {Record<string, unknown>} */ input, /** @type {() => void} */ act, isError = false) => {
    const id = `c${Math.random()}`;
    await handlers.tool_call({ toolName, toolCallId: id, input }, ctx);
    act();
    const result = await handlers.tool_result({ toolName, toolCallId: id, input, isError, content: [{ type: "text", text: "Successfully done." }] }, ctx);
    return result?.content.map((/** @type {any} */ c) => c.text).join("\n");
  };
  const finish = (/** @type {string} */ text) =>
    handlers.agent_end({ messages: [{ role: "user", content: "x" }, { role: "assistant", content: [{ type: "text", text }] }] }, ctx);
  const start = () => handlers.before_agent_start({ messageType: "user", prompt: "x" }, ctx);
  return { handlers, sent, notes, call, finish, start };
}

test("edit and write results say what really changed", async () => {
  const s = load();
  const file = join(dir, "a.py");
  s.start();
  assert.equal(await s.call("write", { path: "a.py", content: "x = 1\ny = 2\n" }, () => writeFileSync(file, "x = 1\ny = 2\n")), "Successfully done.\nCreated: 2 lines.");
  assert.match(await s.call("edit", { path: "a.py", edits: [] }, () => writeFileSync(file, "x = 1\ny = 3\nz = 4\n")), /Changed: \+2 -1 lines\.$/);
  assert.match(await s.call("edit", { path: file, edits: [] }, () => {}), /Nothing changed/);
  assert.match(await s.call("write", { path: "a.py", content: "same" }, () => {}), /Nothing changed/);
  // Failed calls and other tools are left as they are.
  assert.equal(await s.call("edit", { path: "a.py", edits: [] }, () => {}, true), undefined);
  assert.equal(await s.call("bash", { command: "ls" }, () => {}), undefined);
});

test("a final answer that claims a change that did not happen is flagged", async () => {
  const s = load();
  const file = join(dir, "soma.py");
  writeFileSync(file, "a\n");
  writeFileSync(join(dir, "test_soma.py"), "t\n");

  // Really changed with a tool: nothing to flag.
  s.start();
  await s.call("edit", { path: "soma.py", edits: [] }, () => writeFileSync(file, "b\n"));
  await s.finish("I updated soma.py.");
  assert.deepEqual([s.notes, s.sent], [[], []]);

  // Claimed, but untouched.
  s.start();
  await s.finish("I updated soma.py and added tests to test_soma.py.");
  assert.equal(s.notes.length, 1);
  assert.match(s.notes[0] ?? "", /soma\.py, test_soma\.py[\s\S]*did not change/);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].message.content, /soma\.py, test_soma\.py/);
  assert.deepEqual(s.sent[0].options, { deliverAs: "nextTurn" });
  assert.equal(s.sent[0].message.display, false);

  // An edit that changed nothing does not count as a change.
  s.start();
  await s.call("edit", { path: "soma.py", edits: [] }, () => {});
  await s.finish("Atualizei soma.py.");
  assert.equal(s.notes.length, 2);
});

test("changes made by commands count, when the project snapshot can tell", async () => {
  const s = load();
  writeFileSync(join(dir, "soma.py"), "a\n");

  // A command ran and nothing can tell what it changed: no flag.
  s.start();
  await s.call("bash", { command: "sed -i '' s/a/b/ soma.py" }, () => {});
  await s.finish("I updated soma.py.");
  assert.equal(s.notes.length, 0);

  // The snapshot says soma.py changed: no flag. It says nothing changed: flag.
  setChangeProbe(async () => ["soma.py"]);
  s.start();
  await s.call("bash", { command: "sed -i '' s/a/b/ soma.py" }, () => {});
  await s.finish("I updated soma.py.");
  assert.equal(s.notes.length, 0);
  setChangeProbe(async () => []);
  s.start();
  await s.call("bash", { command: "true" }, () => {});
  await s.finish("I updated soma.py.");
  assert.equal(s.notes.length, 1);
});

test("outcomes a final answer states as fact", () => {
  assert.deepEqual(claimedOutcomes("Done. All tests pass and it builds without errors."), ["tests", "build"]);
  assert.deepEqual(claimedOutcomes("Os testes passaram. Rodei o script e funcionou sem erros."), ["tests", "run"]);
  assert.deepEqual(claimedOutcomes("The script ran successfully."), ["run"]);
  for (const text of [
    "Run the tests to check that the tests pass.",
    "I did not check whether the tests pass.",
    "If the tests pass, we can merge.",
    "Os testes não passaram.",
    "The tests should pass now.",
    "4. Verificar: python3 -m unittest discover -q deve passar com todos os testes OK.",
    "All tests must pass before merging.",
    "```\nall tests passed\n```",
    "I added three tests.",
    'Dizer que "todos os testes passam" era falso: nenhum comando de teste foi executado.',
  ]) assert.deepEqual(claimedOutcomes(text), [], text);
});

test("outcome claims are checked against the commands that ran", () => {
  const ok = { command: "npm test", failed: false };
  const bad = { command: "python3 -m pytest -q", failed: true };
  assert.deepEqual(unbackedOutcomes(["tests"], [ok]), []);
  assert.deepEqual(unbackedOutcomes(["tests"], [bad, ok]), []);
  assert.deepEqual(unbackedOutcomes(["tests"], []), ["says the tests pass, but no test command ran in this request"]);
  assert.deepEqual(unbackedOutcomes(["tests"], [{ command: "ls", failed: false }]), ["says the tests pass, but no test command ran in this request"]);
  assert.deepEqual(unbackedOutcomes(["tests"], [ok, bad]), ["says the tests pass, but the last such command failed: python3 -m pytest -q"]);
  assert.deepEqual(unbackedOutcomes(["build"], [{ command: "npx tsc --noEmit", failed: false }]), []);
  assert.deepEqual(unbackedOutcomes(["run", "build"], []), ["says it ran without errors, but no command ran in this request", "says the build succeeds, but no build command ran in this request"]);
  assert.deepEqual(unbackedOutcomes(["run"], [{ command: "python3 soma.py", failed: true }]), ["says it ran without errors, but the last such command failed: python3 soma.py"]);
});

test("a 'tests pass' answer with no test run, or after a failed one, is flagged in one message", async () => {
  const s = load();
  s.start();
  await s.finish("Updated soma.py. All tests pass.");
  assert.equal(s.notes.length, 1, "one notification: Pi shows only the latest");
  assert.match(s.notes[0] ?? "", /^Not confirmed\. The model says it changed soma\.py, but that file did not change in this request; and says the tests pass, but no test command ran/);
  assert.match(s.sent[0].message.content, /your last answer says it changed soma\.py.*; and it says the tests pass/);

  s.start();
  await s.call("bash", { command: "npm test" }, () => {}, true);
  await s.finish("All tests pass.");
  assert.match(s.notes[1] ?? "", /the last such command failed: npm test/);

  s.start();
  await s.call("bash", { command: "npm test" }, () => {});
  await s.finish("All tests pass.");
  assert.equal(s.notes.length, 2);

  // Castaway ran the checks itself in this request: nothing to add.
  s.start();
  setChecksOutcome("passed");
  await s.finish("All tests pass.");
  assert.equal(s.notes.length, 2);
});

test("a plan is not a claim: nothing is flagged in plan mode", async () => {
  const s = load();
  setCurrentMode("plan");
  s.start();
  await s.finish("Plan:\n1. Updated soma.py.\n2. All tests pass.");
  assert.deepEqual([s.notes, s.sent], [[], []]);
});

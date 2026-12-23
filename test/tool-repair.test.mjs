import { test } from "node:test";
import assert from "node:assert/strict";
import toolRepair from "../extensions/tool-repair/index.ts";
import { rawArguments, renameKeys, repairJsonText, repairMessage } from "../extensions/tool-repair/repair.ts";
import { repairCount } from "../extensions/shared/repairs.ts";

test("malformed argument text is read when the intent is clear", () => {
  const want = { path: "a.py", edits: [{ oldText: "x = 1", newText: "x = 2" }] };
  const good = JSON.stringify(want);
  for (const text of [
    good,
    `\`\`\`json\n${good}\n\`\`\``,
    JSON.stringify(good), // the whole object sent as a string
    good.replace("}]}", "},],}"), // trailing commas
    good.slice(0, -1), // one closing brace missing
    good.slice(0, -2), // "]}" missing
    `${good}}`, // one closing brace too many
    `{'path': 'a.py', 'edits': [{'oldText': 'x = 1', 'newText': 'x = 2'}]}`,
    `{path: "a.py", edits: [{oldText: "x = 1", newText: "x = 2"}]}`,
    `  ${good}\n`,
  ]) assert.deepEqual(repairJsonText(text), want, text);

  assert.deepEqual(repairJsonText(`{'text': 'it\\'s "ok"', "n": 1,}`), { text: `it's "ok"`, n: 1 });
  assert.deepEqual(repairJsonText('{"a": True, "b": None, "c": "True, None"}'), { a: true, b: null, c: "True, None" });
  assert.deepEqual(repairJsonText('{"content": "line1\nline2\ttab"}'), { content: "line1\nline2\ttab" });
});

test("text that cannot be trusted is left alone", () => {
  for (const text of [
    '{"path": "a.py", "content": "print(1', // cut in the middle of a string: content would be incomplete
    "[1, 2]",
    '"just a string"',
    "42",
    "",
    "rm -rf x",
    '{"a": 1} {"b": 2}',
    '{"a": }',
  ]) assert.equal(repairJsonText(text), undefined, text);
});

test("the text the model sent is recovered from Pi's error", () => {
  assert.equal(rawArguments('Expected double-quoted property name\n\nReceived arguments:\n{"path":"a",}'), '{"path":"a",}');
  assert.equal(rawArguments("no marker here"), undefined);
});

test("argument names borrowed from other agents are renamed", () => {
  /** @type {Record<string, unknown>} */
  const edit = { file_path: "a.py", edits: [{ old_string: "a", new_string: "b" }, { oldText: "c", newText: "d", old_string: "zzz" }] };
  assert.equal(renameKeys("edit", edit), 3);
  assert.deepEqual(edit, { path: "a.py", edits: [{ oldText: "a", newText: "b" }, { oldText: "c", newText: "d", old_string: "zzz" }] });

  const single = { path: "a.py", old_string: "a", new_string: "b" };
  renameKeys("edit", single);
  assert.deepEqual(single, { path: "a.py", oldText: "a", newText: "b" });

  const write = { file_path: "a.py", contents: "x" };
  assert.equal(renameKeys("write", write), 2);
  assert.deepEqual(write, { path: "a.py", content: "x" });

  const bash = { cmd: "ls" };
  renameKeys("bash", bash);
  assert.deepEqual(bash, { command: "ls" });

  // The right name wins; other tools and correct calls are untouched.
  const both = { path: "a", file_path: "b" };
  assert.equal(renameKeys("read", both), 0);
  assert.deepEqual(both, { path: "a", file_path: "b" });
  assert.equal(renameKeys("some_tool", { file_path: "a" }), 0);
  assert.equal(renameKeys("bash", { command: "ls" }), 0);
});

/** @param {unknown[]} content */
const assistant = (content) => ({ role: "assistant", content, stopReason: "toolUse" });

test("a message is repaired without touching the original; good messages give nothing", () => {
  const broken = assistant([
    { type: "text", text: "Editing." },
    { type: "toolCall", id: "1", name: "edit", arguments: {}, argumentsError: 'bad\n\nReceived arguments:\n{"file_path": "a.py", "edits": [{"old_string": "a", "new_string": "b"},]}' },
    { type: "toolCall", id: "2", name: "read", arguments: { path: "a.py" } },
    { type: "toolCall", id: "3", name: "write", arguments: {}, argumentsError: 'bad\n\nReceived arguments:\n{"path": "a.py", "content": "cut' },
  ]);
  const copy = structuredClone(broken);
  const out = repairMessage(broken);
  assert.deepEqual(broken, copy, "the original is not changed");
  assert.equal(out?.repairs, 1);
  const calls = /** @type {any[]} */ (out?.message.content);
  assert.deepEqual(calls[1], { type: "toolCall", id: "1", name: "edit", arguments: { path: "a.py", edits: [{ oldText: "a", newText: "b" }] } });
  assert.deepEqual(calls[2], copy.content[2]);
  assert.deepEqual(calls[3], copy.content[3], "a truncated call keeps its error");

  assert.equal(repairMessage(assistant([{ type: "toolCall", id: "1", name: "read", arguments: { path: "a" } }])), undefined);
  assert.equal(repairMessage({ role: "user", content: [{ type: "text", text: "hi" }] }), undefined);
  assert.equal(repairMessage({ role: "assistant", content: "plain" }), undefined);
  // A message cut by the output limit is never repaired: its arguments may be incomplete.
  const cut = { ...structuredClone(broken), stopReason: "length" };
  assert.equal(repairMessage(cut), undefined);
});

test("the extension replaces the message, counts repairs and can be turned off", async () => {
  /** @type {Record<string, any>} */
  const handlers = {};
  toolRepair(/** @type {any} */ ({ on: (/** @type {string} */ name, /** @type {unknown} */ fn) => (handlers[name] = fn), getActiveTools: () => ["read", "edit", "write", "bash"] }));
  const before = repairCount();
  const message = assistant([{ type: "toolCall", id: "1", name: "bash", arguments: { cmd: "ls" } }]);
  const result = await handlers.message_end({ type: "message_end", message }, {});
  assert.deepEqual(result.message.content[0].arguments, { command: "ls" });
  assert.equal(result.message.role, "assistant");
  assert.equal(repairCount(), before + 1);
  assert.equal(await handlers.message_end({ type: "message_end", message: assistant([{ type: "text", text: "ok" }]) }, {}), undefined);

  const env = process.env.CASTAWAY_NO_REPAIR;
  process.env.CASTAWAY_NO_REPAIR = "1";
  try {
    /** @type {Record<string, any>} */
    const off = {};
    toolRepair(/** @type {any} */ ({ on: (/** @type {string} */ name, /** @type {unknown} */ fn) => (off[name] = fn) }));
    assert.equal(off.message_end, undefined);
  } finally {
    if (env === undefined) delete process.env.CASTAWAY_NO_REPAIR;
    else process.env.CASTAWAY_NO_REPAIR = env;
  }
});

test("a tool call written as text is found, in the formats local models use", async () => {
  const { findToolCalls } = await import("../extensions/tool-repair/rescue.ts");
  const tools = ["read", "bash", "edit"];
  const calls = (/** @type {string} */ text) => findToolCalls(text, tools).map((c) => [c.name, c.arguments]);
  assert.deepEqual(calls('Let me look.\n<tool_call>\n{"name": "read", "arguments": {"path": "a.py"}}\n</tool_call>'), [["read", { path: "a.py" }]]);
  assert.deepEqual(calls('<tool_call>{"name": "bash", "arguments": {"command": "ls",}}'), [["bash", { command: "ls" }]], "no closing tag, trailing comma");
  assert.deepEqual(calls('<tool_call>{"name": "bash", "arguments": "{\\"command\\": \\"ls\\"}"}</tool_call>'), [["bash", { command: "ls" }]]);
  assert.deepEqual(calls("<function=read>\n<parameter=path>\na.py\n</parameter>\n</function>"), [["read", { path: "a.py" }]]);
  assert.deepEqual(calls('<function=edit><parameter=path>a.py</parameter><parameter=edits>[{"oldText": "a", "newText": "b"}]</parameter></function>'), [
    ["edit", { path: "a.py", edits: [{ oldText: "a", newText: "b" }] }],
  ]);
  assert.deepEqual(calls('```json\n{"name": "read", "arguments": {"path": "a.py"}}\n```'), [["read", { path: "a.py" }]]);
  // Unknown tools, plain JSON and prose are not calls.
  for (const text of ['<tool_call>{"name": "launch", "arguments": {}}</tool_call>', '```json\n{"name": "x", "version": "1"}\n```', "I would call read on a.py.", '{"name": "read", "arguments": {"path": "a.py"}}']) {
    assert.deepEqual(calls(text), [], text);
  }
});

test("a call left in the answer, or at the end of the reasoning, becomes a real tool call", async () => {
  const { rescueToolCalls } = await import("../extensions/tool-repair/rescue.ts");
  const tools = ["read", "bash"];
  let n = 0;
  const id = () => `id${++n}`;
  const call = '<tool_call>\n{"name": "read", "arguments": {"path": "a.py"}}\n</tool_call>';
  const inText = { role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: `I will read it.\n${call}` }] };
  const out = rescueToolCalls(inText, tools, id);
  assert.deepEqual(out?.message.content, [
    { type: "thinking", thinking: "hm" },
    { type: "text", text: "I will read it." },
    { type: "toolCall", id: "id1", name: "read", arguments: { path: "a.py" } },
  ]);
  assert.equal(out?.message.stopReason, "toolUse");
  assert.equal(inText.content.length, 2, "the original is not touched");

  // Only reasoning, ending in a call: the last one is taken.
  const inThinking = { role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: `maybe ${call.replace("a.py", "b.py")} or rather ${call}` }, { type: "text", text: "" }] };
  const fromThinking = rescueToolCalls(inThinking, tools, id);
  assert.deepEqual(fromThinking?.message.content.at(-1), { type: "toolCall", id: "id2", name: "read", arguments: { path: "a.py" } });
  assert.equal(fromThinking?.rescued, 1);

  // An answer in words wins over a call the reasoning only considered.
  assert.equal(rescueToolCalls({ role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: call }, { type: "text", text: "Done." }] }, tools, id), undefined);
  // Messages that already call a tool, were cut, or are not the model's are left alone.
  assert.equal(rescueToolCalls({ role: "assistant", stopReason: "toolUse", content: [{ type: "text", text: call }, { type: "toolCall", id: "x", name: "read", arguments: {} }] }, tools, id), undefined);
  assert.equal(rescueToolCalls({ role: "assistant", stopReason: "length", content: [{ type: "text", text: call }] }, tools, id), undefined);
  assert.equal(rescueToolCalls({ role: "user", stopReason: "stop", content: [{ type: "text", text: call }] }, tools, id), undefined);
});

test("the extension rescues and repairs in one pass", () => {
  /** @type {Record<string, any>} */
  const handlers = {};
  toolRepair(/** @type {any} */ ({ on: (/** @type {string} */ name, /** @type {unknown} */ fn) => (handlers[name] = fn), getActiveTools: () => ["read"] }));
  const before = repairCount();
  const out = handlers.message_end({ message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: '<tool_call>{"name": "read", "arguments": {"file_path": "a.py"}}</tool_call>' }] } });
  assert.deepEqual(out.message.content.map((/** @type {any} */ c) => [c.type, c.name, c.arguments]), [["toolCall", "read", { path: "a.py" }]]);
  assert.equal(repairCount(), before + 2);
});

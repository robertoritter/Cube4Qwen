import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import followThrough from "../extensions/follow-through/index.ts";
import { announcesAction } from "../extensions/follow-through/announce.ts";
import loopBreaker from "../extensions/loop-breaker/index.ts";
import { endsInLoop, LoopWatch } from "../extensions/loop-breaker/reasoning.ts";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

test("a reply that ends by announcing an action", () => {
  for (const text of [
    "Now I'll run the tests.",
    "The function is in soma.py. Let me read it first:",
    "Entendi o problema. Agora vou rodar os testes.",
    "Vou verificar o arquivo de rotas…",
    "Ok, let's fix the import.",
  ]) assert.equal(announcesAction(text), true, text);
  for (const text of [
    "Done. The tests pass.",
    "I'll run the tests if you want. Should I?",
    "Plan:\n1. Read soma.py\n2. Add divide\n3. I will run the tests.",
    "Vou bem, obrigado.",
    "I will always prefer small functions.",
    "```\nlet me = 1\n```",
    "",
    "Now I'll run the tests. All 3 passed.",
  ]) assert.equal(announcesAction(text), false, text);
});

function loadFollow() {
  /** @type {Record<string, any>} */
  const handlers = {};
  /** @type {any[]} */
  const sent = [];
  followThrough(/** @type {any} */ ({ on: (/** @type {string} */ n, /** @type {unknown} */ fn) => (handlers[n] = fn), sendMessage: (/** @type {any} */ m, /** @type {any} */ o) => sent.push([m, o]) }));
  const end = (/** @type {string} */ text, stopReason = "stop", /** @type {any[]} */ extra = []) =>
    handlers.agent_end({ messages: [{ role: "user" }, { role: "assistant", stopReason, content: [{ type: "text", text }, ...extra] }] });
  return { handlers, sent, end };
}

test("an announced action that was not done is asked for, once per request", () => {
  const s = loadFollow();
  s.handlers.before_agent_start({ messageType: "user" });
  s.end("All done.");
  s.end("Now I'll run the tests.", "aborted");
  assert.equal(s.sent.length, 0);
  s.end("Now I'll run the tests.");
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0][0].content, /Do it now with a tool call/);
  assert.deepEqual(s.sent[0][1], { triggerTurn: true });
  s.end("Now I'll run the tests.");
  assert.equal(s.sent.length, 1, "not twice in one request");
  s.handlers.before_agent_start({ messageType: "custom" });
  s.end("Now I'll run the tests.");
  assert.equal(s.sent.length, 1);
  s.handlers.before_agent_start({ messageType: "user" });
  s.end("Now I'll run the tests.");
  assert.equal(s.sent.length, 2);

  process.env.CASTAWAY_NO_FOLLOW_THROUGH = "1";
  assert.deepEqual(Object.keys(loadFollow().handlers), []);
});

test("text that ends in the same passage again and again is a loop", () => {
  const sentence = "I should check whether the file exists before editing it. ";
  assert.equal(endsInLoop(`Let me think. ${sentence.repeat(5)}`), true);
  assert.equal(endsInLoop(`Let me think. ${sentence.repeat(4)}`), false);
  const long = `${sentence}Then I should read it again, compare both versions and only then decide what to change. `;
  assert.equal(endsInLoop(`Let me think. ${long.repeat(3)}`), true, "long passages need fewer repeats");
  assert.equal(endsInLoop(`Let me think. ${long.repeat(2)}`), false);
  assert.equal(endsInLoop("Wait, actually no. ".repeat(5)), true);
  assert.equal(endsInLoop("Wait, actually no. ".repeat(4)), false, "short passages need more repeats");
  assert.equal(endsInLoop(`${"Option A is fine. But option B is safer. ".repeat(5)}`), true, "A B A B A B");
  // Not loops: ordinary prose, rulers, lists with a common prefix, numbers counting up.
  assert.equal(endsInLoop("The quick brown fox jumps over the lazy dog. ".concat("Then it rests under the old oak tree by the river. ", "Later it hunts again.")), false);
  assert.equal(endsInLoop("-".repeat(500)), false);
  assert.equal(endsInLoop(Array.from({ length: 40 }, (_, i) => `- step ${i}: read file number ${i} and check it`).join("\n")), false);
  assert.equal(endsInLoop("ok"), false);
});

test("the watch notices a loop while the text streams, and starts over on reset", () => {
  const watch = new LoopWatch();
  let hit = false;
  for (let i = 0; i < 40 && !hit; i++) hit = watch.feed("Maybe I should read the file again to be sure. ");
  assert.equal(hit, true);
  watch.reset();
  let calm = false;
  for (let i = 0; i < 200; i++) calm ||= watch.feed(`Sentence number ${i} says something new about topic ${i * 7}. `);
  assert.equal(calm, false);
});

function loadBreaker() {
  /** @type {Record<string, any>} */
  const handlers = {};
  /** @type {any[]} */
  const sent = [];
  /** @type {string[]} */
  const notes = [];
  let aborts = 0;
  loopBreaker(/** @type {any} */ ({ on: (/** @type {string} */ n, /** @type {unknown} */ fn) => (handlers[n] = fn), sendMessage: (/** @type {any} */ m, /** @type {any} */ o) => sent.push([m, o]) }));
  const ctx = { hasUI: true, abort: () => aborts++, ui: { notify: (/** @type {string} */ t) => notes.push(t) } };
  const stream = (/** @type {string} */ type, /** @type {string} */ piece, times = 1) => {
    for (let i = 0; i < times; i++) handlers.message_update({ assistantMessageEvent: { type, delta: piece } }, ctx);
  };
  return { handlers, sent, notes, ctx, stream, aborts: () => aborts };
}

test("looping reasoning is stopped and the model is asked to decide, twice at most", () => {
  const s = loadBreaker();
  const loop = "I need to decide between editing and rewriting the file. ";
  s.handlers.before_agent_start({ messageType: "user" });
  s.stream("thinking_start", "");
  s.stream("thinking_delta", "Let me think about this carefully. ");
  s.stream("thinking_delta", loop, 30);
  assert.equal(s.aborts(), 1, "stopped once, not on every later piece");
  s.handlers.agent_settled({ aborted: true }, s.ctx);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0][0].content, /Decide now and act/);
  assert.deepEqual(s.sent[0][1], { triggerTurn: true });
  // A settle with no loop behind it sends nothing.
  s.handlers.agent_settled({ aborted: false }, s.ctx);
  assert.equal(s.sent.length, 1);

  // The same in the answer text; then a third time: the user is told instead.
  s.handlers.before_agent_start({ messageType: "custom" });
  s.stream("text_start", "");
  s.stream("text_delta", loop, 30);
  s.handlers.agent_settled({ aborted: true }, s.ctx);
  assert.equal(s.sent.length, 2);
  s.stream("thinking_start", "");
  s.stream("thinking_delta", loop, 30);
  s.handlers.agent_settled({ aborted: true }, s.ctx);
  assert.equal(s.sent.length, 2);
  assert.match(s.notes.at(-1) ?? "", /kept repeating itself/);
  assert.equal(s.aborts(), 3);
});

test("ordinary reasoning is never stopped; CASTAWAY_NO_WATCHDOG=1 removes the watchdog", () => {
  const s = loadBreaker();
  s.stream("thinking_start", "");
  for (let i = 0; i < 300; i++) s.stream("thinking_delta", `Step ${i}: file${i}.py imports module${i * 3} and exports handler${i}. `);
  assert.equal(s.aborts(), 0);
  process.env.CASTAWAY_NO_WATCHDOG = "1";
  assert.deepEqual(Object.keys(loadBreaker().handlers).sort(), ["before_agent_start", "tool_call"]);
});

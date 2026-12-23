import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fetchContextSize,
  fetchModels,
  parseSupportedLevels,
  probeMidSystem,
  probeReasoning,
  ProbeError,
  thinkingLevelMap,
} from "../extensions/server/probe.ts";
import { fakeServer } from "./helpers/fake-server.mjs";

test("lists models and sends the API key", async () => {
  const s = await fakeServer({ "GET /v1/models": () => ({ body: { data: [{ id: "qwen4" }, { id: "" }, {}] } }) });
  try {
    assert.deepEqual(await fetchModels(s.baseUrl, "secret"), ["qwen4"]);
    assert.equal(s.requests[0]?.headers.authorization, "Bearer secret");
  } finally {
    await s.close();
  }
});

test("a rejected key becomes a clear error", async () => {
  const s = await fakeServer({ "GET /v1/models": () => ({ status: 401, body: { message: "Invalid API Key" } }) });
  try {
    await assert.rejects(fetchModels(s.baseUrl, "bad"), (e) => e instanceof ProbeError && /rejected the API key/.test(e.message));
  } finally {
    await s.close();
  }
});

test("an unreachable server becomes a clear error", async () => {
  await assert.rejects(fetchModels("http://127.0.0.1:9/v1"), (e) => e instanceof ProbeError && /Could not reach/.test(e.message));
});

test("reads the context size from llama.cpp /props", async () => {
  const s = await fakeServer({ "GET /props": () => ({ body: { default_generation_settings: { n_ctx: 65536 } } }) });
  try {
    assert.equal(await fetchContextSize(s.baseUrl), 65536);
  } finally {
    await s.close();
  }
});

test("missing /props means unknown context size", async () => {
  const s = await fakeServer({});
  try {
    assert.equal(await fetchContextSize(s.baseUrl), undefined);
  } finally {
    await s.close();
  }
});

test("parses the levels a chat template accepts", () => {
  const msg = 'reasoning_effort "medium" is not supported by the chat template, supported levels: low, high, xhigh';
  assert.deepEqual(parseSupportedLevels(msg), ["low", "high", "xhigh"]);
  assert.equal(parseSupportedLevels("something else"), undefined);
});

test("probe: accepted, restricted levels, or not supported", async () => {
  /** @type {Array<[{ status: number, body: unknown }, unknown]>} */
  const cases = [
    [{ status: 200, body: { choices: [] } }, { kind: "any" }],
    [
      { status: 400, body: { message: 'reasoning_effort "medium" is not supported by the chat template, supported levels: low, high, xhigh' } },
      { kind: "levels", levels: ["low", "high", "xhigh"] },
    ],
    [{ status: 400, body: { message: "unknown field reasoning_effort" } }, { kind: "none" }],
  ];
  for (const [answer, expected] of cases) {
    const s = await fakeServer({ "POST /v1/chat/completions": () => answer });
    try {
      assert.deepEqual(await probeReasoning(s.baseUrl, "qwen4"), expected);
      const sent = s.requests[0]?.body;
      assert.equal(sent.reasoning_effort, "medium");
      assert.equal(sent.max_tokens, 1);
    } finally {
      await s.close();
    }
  }
});

test("maps Pi levels to the ones the model accepts", () => {
  assert.deepEqual(thinkingLevelMap({ kind: "levels", levels: ["low", "high", "xhigh"] }), {
    minimal: null,
    low: "low",
    medium: null,
    high: "high",
    xhigh: "xhigh",
    max: null,
  });
  assert.equal(thinkingLevelMap({ kind: "any" }), undefined);
});

test("a template that keeps mid-conversation system messages in place is recognized", async () => {
  const render = (/** @type {{ role: string, content: string }[]} */ messages) => messages.map((m) => `<|im_start|>${m.role}\n${m.content}<|im_end|>`).join("\n");
  const inPlace = await fakeServer({ "POST /apply-template": ({ body }) => ({ body: { prompt: render(body.messages) } }) });
  // A template that gathers every system message at the top.
  const hoisted = await fakeServer({
    "POST /apply-template": ({ body }) => ({
      body: { prompt: render([...body.messages.filter((/** @type {any} */ m) => m.role === "system"), ...body.messages.filter((/** @type {any} */ m) => m.role !== "system")]) },
    }),
  });
  const refuses = await fakeServer({ "POST /apply-template": () => ({ status: 400, body: { error: "System role must be first" } }) });
  const older = await fakeServer({});
  try {
    assert.equal(await probeMidSystem(inPlace.baseUrl, "k"), true);
    assert.equal(inPlace.requests[0]?.headers.authorization, "Bearer k");
    assert.equal(await probeMidSystem(hoisted.baseUrl), false);
    assert.equal(await probeMidSystem(refuses.baseUrl), false);
    assert.equal(await probeMidSystem(older.baseUrl), false, "a server without /apply-template");
    assert.equal(await probeMidSystem("http://127.0.0.1:9/v1"), false, "an unreachable server");
  } finally {
    for (const s of [inPlace, hoisted, refuses, older]) await s.close();
  }
});

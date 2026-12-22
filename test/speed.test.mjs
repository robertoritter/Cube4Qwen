import assert from "node:assert/strict";
import { test } from "node:test";
import { formatSpeed, measure } from "../extensions/speed/speed.ts";

test("speed: prompt time and tokens per second", () => {
  const s = measure({ start: 0, firstToken: 1500, end: 11500, outputTokens: 410 });
  assert.equal(s?.promptSeconds, 1.5);
  assert.equal(Math.round(s?.tokensPerSecond ?? 0), 41);
  assert.equal(formatSpeed(s ?? { promptSeconds: 0, tokensPerSecond: undefined }), "41 tok/s · prompt 1.5s");
});

test("speed: too little output gives no rate; no token gives nothing", () => {
  const s = measure({ start: 0, firstToken: 20000, end: 20100, outputTokens: 2 });
  assert.equal(s?.tokensPerSecond, undefined);
  assert.equal(formatSpeed(s ?? { promptSeconds: 0, tokensPerSecond: undefined }), "prompt 20s");
  assert.equal(measure({ start: 0, end: 10, outputTokens: 0 }), undefined);
});

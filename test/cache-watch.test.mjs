import assert from "node:assert/strict";
import { test } from "node:test";
import { CacheWatch, formatTokens } from "../extensions/cache-watch/watch.ts";

test("first response and responses after compaction are expected to miss", () => {
  const w = new CacheWatch();
  assert.equal(w.check({ input: 20000, cacheRead: 0, cacheWrite: 0 }), undefined);
  assert.equal(w.check({ input: 20000, cacheRead: 0, cacheWrite: 0 }), 20000);
  w.expectNextMiss();
  assert.equal(w.check({ input: 20000, cacheRead: 0, cacheWrite: 0 }), undefined);
});

test("good hits and small misses are not reported", () => {
  const w = new CacheWatch();
  w.check({ input: 1, cacheRead: 0, cacheWrite: 0 });
  assert.equal(w.check({ input: 800, cacheRead: 15000, cacheWrite: 0 }), undefined);
  assert.equal(w.check({ input: 3000, cacheRead: 0, cacheWrite: 0 }), undefined);
  assert.equal(w.check({ input: 9000, cacheRead: 1000, cacheWrite: 0 }), 9000);
});

test("token formatting", () => {
  assert.equal(formatTokens(950), "950");
  assert.equal(formatTokens(12345), "12.3k");
});

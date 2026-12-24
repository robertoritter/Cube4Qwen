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
  // Only 2,000 of these were there before; the rest is new.
  assert.equal(w.check({ input: 9000, cacheRead: 1000, cacheWrite: 0 }), undefined);
});

test("new text is not a miss, however much of it there is", () => {
  // Numbers from a real session: the model read six files, then nine more.
  const w = new CacheWatch();
  assert.equal(w.check({ input: 539, cacheRead: 1675, cacheWrite: 0 }), undefined);
  assert.equal(w.check({ input: 16592, cacheRead: 2420, cacheWrite: 0 }), undefined);
  assert.equal(w.check({ input: 94, cacheRead: 19327, cacheWrite: 0 }), undefined);
  assert.equal(w.check({ input: 21855, cacheRead: 19673, cacheWrite: 0 }), undefined);
});

test("a miss counts only what the last prompt already held", () => {
  const w = new CacheWatch();
  w.check({ input: 30000, cacheRead: 0, cacheWrite: 0 });
  // The cache was lost and 6,000 new tokens came with the request: 30,000 were read again.
  assert.equal(w.check({ input: 36000, cacheRead: 0, cacheWrite: 0 }), 30000);
  // Half lost: a third of the old prompt came from the cache.
  assert.equal(w.check({ input: 25000, cacheRead: 12000, cacheWrite: 0 }), 24000);
  assert.equal(w.check({ input: 500, cacheRead: 37000, cacheWrite: 0 }), undefined);
});

test("token formatting", () => {
  assert.equal(formatTokens(950), "950");
  assert.equal(formatTokens(12345), "12.3k");
});

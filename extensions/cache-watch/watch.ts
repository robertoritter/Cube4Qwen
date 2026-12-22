// Detects turns where the server's prompt cache missed. On local hybrid models (Qwen),
// a miss means the whole conversation is processed again, which can take many seconds.

export interface Usage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Below this many re-read tokens a miss costs little and is not reported. */
export const MIN_MISSED_TOKENS = 4000;

export class CacheWatch {
  /** The next response is expected to miss: first request, after compaction or a model change. */
  private expectMiss = true;

  expectNextMiss(): void {
    this.expectMiss = true;
  }

  /** Returns the number of tokens processed again when this response missed the cache unexpectedly. */
  check(usage: Usage): number | undefined {
    const expected = this.expectMiss;
    this.expectMiss = false;
    const missed = usage.input + usage.cacheWrite;
    const total = missed + usage.cacheRead;
    if (expected || total === 0 || missed < MIN_MISSED_TOKENS) return undefined;
    return usage.cacheRead / total < 0.5 ? missed : undefined;
  }
}

export function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

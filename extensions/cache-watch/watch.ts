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
  /** Size of the last prompt: what the server should have in its cache for the next one. */
  private lastPrompt = 0;

  expectNextMiss(): void {
    this.expectMiss = true;
  }

  /**
   * Returns the number of tokens processed again when this response missed the cache unexpectedly.
   * Only what the last prompt already held can be read "again": new text, such as the files the
   * model has just read, is processed for the first time however much of it there is.
   */
  check(usage: Usage): number | undefined {
    const expected = this.expectMiss;
    const before = this.lastPrompt;
    const processed = usage.input + usage.cacheWrite;
    this.expectMiss = false;
    this.lastPrompt = processed + usage.cacheRead;
    if (expected) return undefined;
    const again = Math.min(before - usage.cacheRead, processed);
    if (again < MIN_MISSED_TOKENS) return undefined;
    return usage.cacheRead < before * 0.5 ? again : undefined;
  }
}

export function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

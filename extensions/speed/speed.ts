// Per-turn speed: how long the server took to read the prompt before the first token,
// and how fast it then wrote. Measured on this side, so it includes network time.

export interface Timing {
  /** Request sent (turn start). */
  start: number;
  /** First streamed token. */
  firstToken?: number;
  /** Response finished. */
  end: number;
  outputTokens: number;
}

export interface Speed {
  promptSeconds: number;
  tokensPerSecond: number | undefined;
}

export function measure(t: Timing): Speed | undefined {
  if (t.firstToken === undefined || t.end <= t.start) return undefined;
  const promptSeconds = Math.max(0, (t.firstToken - t.start) / 1000);
  const writing = (t.end - t.firstToken) / 1000;
  // Too short to measure a rate: one or two tokens, or a cached reply.
  const tokensPerSecond = t.outputTokens >= 8 && writing > 0.2 ? t.outputTokens / writing : undefined;
  return { promptSeconds, tokensPerSecond };
}

export function formatSpeed(s: Speed): string {
  const read = s.promptSeconds < 10 ? s.promptSeconds.toFixed(1) : Math.round(s.promptSeconds).toString();
  const write = s.tokensPerSecond === undefined ? "" : `${Math.round(s.tokensPerSecond)} tok/s · `;
  return `${write}prompt ${read}s`;
}

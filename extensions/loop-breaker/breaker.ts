// Stops a model that repeats the exact same tool call, a common failure of small models.

export const MAX_REPEATS = 2;

export class LoopBreaker {
  private last = "";
  private count = 0;

  /** Returns a reason to block when this call repeats the previous one more than MAX_REPEATS times. */
  check(toolName: string, input: unknown): string | undefined {
    const key = `${toolName}\u0000${JSON.stringify(input)}`;
    if (key === this.last) this.count++;
    else {
      this.last = key;
      this.count = 1;
    }
    if (this.count <= MAX_REPEATS) return undefined;
    return `You already made this exact ${toolName} call ${MAX_REPEATS} times in a row. Repeating it will not change the result. Try a different approach, or stop and tell the user what is blocking you.`;
  }

  reset(): void {
    this.last = "";
    this.count = 0;
  }
}

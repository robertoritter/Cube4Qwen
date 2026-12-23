// Detects a model going round in circles while its reasoning or its answer streams:
// the end of the text is the same passage, again and again. Pure: no Pi imports.

/** How much of the end of the text is examined. */
const WINDOW = 2400;
/** A passage must be this long to count, and repeat this many times in a row. */
const MIN_UNIT = 16;
const REPEATS_SHORT = 5; // units under 80 characters
const REPEATS_LONG = 3;
/** Checked once per this many new characters. */
const STEP = 120;

/** True when the text ends with the same passage repeated enough times in a row. */
export function endsInLoop(text: string): boolean {
  const tail = text.replace(/\s+/g, " ").slice(-WINDOW);
  const probe = tail.slice(-MIN_UNIT);
  if (probe.length < MIN_UNIT) return false;
  // Each earlier place the last characters appear gives a candidate length of the passage.
  for (let at = tail.lastIndexOf(probe, tail.length - MIN_UNIT - 1); at >= 0; at = tail.lastIndexOf(probe, at - 1)) {
    const unit = tail.length - MIN_UNIT - at;
    if (unit < MIN_UNIT) continue;
    const repeats = unit < 80 ? REPEATS_SHORT : REPEATS_LONG;
    if (unit * repeats > tail.length) break;
    const last = tail.slice(-unit);
    // A passage of one repeated character (a ruler, dots) is not reasoning.
    if (new Set(last).size < 6) continue;
    let same = true;
    for (let k = 2; k <= repeats && same; k++) same = tail.slice(-unit * k, -unit * (k - 1)) === last;
    if (same) return true;
  }
  return false;
}

/** Fed with the text as it streams; says when it has become a loop. */
export class LoopWatch {
  private text = "";
  private checkedAt = 0;

  reset(): void {
    this.text = "";
    this.checkedAt = 0;
  }

  feed(delta: string): boolean {
    this.text += delta;
    if (this.text.length - this.checkedAt < STEP) return false;
    this.checkedAt = this.text.length;
    if (this.text.length > WINDOW * 4) {
      this.text = this.text.slice(-WINDOW * 2);
      this.checkedAt = this.text.length;
    }
    return endsInLoop(this.text);
  }
}

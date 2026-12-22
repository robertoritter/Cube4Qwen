// Small fixes to edit and write calls before they run, for mistakes local models make often.
// Each fix only applies when the call would otherwise fail or leave an unusual file.

type Edit = { oldText?: unknown; newText?: unknown };

const toLF = (text: string): string => text.replace(/\r\n/g, "\n");

/**
 * A file written without a final newline makes later edits fail: the model's oldText
 * usually ends with "\n". When the text is not found but matches the end of the file
 * without its trailing newlines, trim those newlines from oldText.
 * Returns how many edits were changed.
 */
export function repairEdits(fileContent: string, edits: Edit[]): number {
  const content = toLF(fileContent);
  let changed = 0;
  for (const edit of edits) {
    if (typeof edit.oldText !== "string") continue;
    const oldText = toLF(edit.oldText);
    if (oldText === "" || content.includes(oldText)) continue;
    const trimmed = oldText.replace(/\n+$/, "");
    if (trimmed !== oldText && trimmed !== "" && content.endsWith(trimmed) && content.split(trimmed).length === 2) {
      edit.oldText = trimmed;
      changed++;
    }
  }
  return changed;
}

/** New files get a final newline, as editors and most tools expect. */
export function repairWrite(input: { content?: unknown }): boolean {
  const c = input.content;
  if (typeof c !== "string" || c === "" || c.endsWith("\n")) return false;
  input.content = `${c}\n`;
  return true;
}

/** The edit list in either shape Pi accepts: edits[] or a single oldText/newText. */
export function editsOf(input: Record<string, unknown>): Edit[] {
  if (Array.isArray(input.edits)) return input.edits.filter((e): e is Edit => typeof e === "object" && e !== null);
  if (typeof input.oldText === "string") return [input as Edit];
  return [];
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const b = s.slice(i, i + 2);
    m.set(b, (m.get(b) ?? 0) + 1);
  }
  return m;
}

/** Similarity of two lines from 0 to 1, ignoring indentation and trailing spaces. */
export function lineSimilarity(a: string, b: string): number {
  const x = a.trim();
  const y = b.trim();
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const bx = bigrams(x);
  const by = bigrams(y);
  let shared = 0;
  for (const [k, n] of bx) shared += Math.min(n, by.get(k) ?? 0);
  return (2 * shared) / (x.length - 1 + (y.length - 1));
}

export interface Snippet {
  /** 1-based first line. */
  start: number;
  end: number;
  text: string;
  score: number;
}

/** The part of the file that looks most like oldText, line by line; undefined when nothing is close. */
export function closestSnippet(fileContent: string, oldText: string, minScore = 0.5): Snippet | undefined {
  const lines = toLF(fileContent).split("\n");
  const want = toLF(oldText).replace(/\n+$/, "").split("\n");
  const n = want.length;
  if (n === 0 || lines.length === 0) return undefined;
  let best: Snippet | undefined;
  const last = Math.max(0, lines.length - n);
  for (let i = 0; i <= last; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += lineSimilarity(want[j] ?? "", lines[i + j] ?? "");
    const score = sum / n;
    if (!best || score > best.score) {
      const end = Math.min(lines.length, i + n);
      best = { start: i + 1, end, text: lines.slice(i, end).join("\n"), score };
    }
  }
  return best && best.score >= minScore ? best : undefined;
}

/** Text to add to an edit's "not found" error: where the closest match is and what it looks like. */
export function notFoundHint(path: string, fileContent: string, oldText: string): string {
  const s = closestSnippet(fileContent, oldText);
  if (!s) return `Nothing in ${path} looks like that text. Read the file again before editing.`;
  const where = s.start === s.end ? `line ${s.start}` : `lines ${s.start}-${s.end}`;
  return `The closest text in ${path} is at ${where}. Copy oldText exactly from it:\n\`\`\`\n${s.text}\n\`\`\``;
}

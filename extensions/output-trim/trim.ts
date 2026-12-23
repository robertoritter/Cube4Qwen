// Smart output trimming: long command output reaches the model as its failures plus the
// summary at the end, instead of thousands of lines. Pure functions: no Pi imports.

/** Commands whose output is mostly progress: tests, builds, linters, installs. */
const NOISY =
  /\b(test|tests|pytest|unittest|jest|vitest|mocha|tsc|typecheck|type-check|lint|eslint|ruff|mypy|flake8|build|make|cargo|gradle|gradlew|mvn|compile|webpack|vite|go\s+(test|build|vet)|(npm|pnpm|yarn|bun)\s+(ci|i|install|add)|pip3?\s+install)\b/;

/** Output of a noisy command is trimmed above this size; any other output, above the large one. */
const NOISY_LIMIT = { lines: 60, chars: 4000 };
const LARGE_LIMIT = { lines: 300, chars: 16000 };

const KEEP_LINES = 60;
const KEEP_CHARS = 4000;
const LINE_CHARS = 300;
/** Lines kept around a failure: the header before it, the message or stack trace after it. */
const BEFORE = 2;
const AFTER = 8;
const END = 8;

const ERROR =
  /\b(FAIL|FAILED|FAILURE|ERROR|Error|Traceback|AssertionError|Exception|panicked)\b|\berror(:|\[| TS\d)|\bnot ok\b|\bfatal:|\bpanic:|[✖✗×]/;
const NO_ERROR = /\b0 (errors?|failed|failures|failing)\b|\bfail(ed|ures)? 0\b/i;
const WARNING = /\bwarning\b|\bWARN\b/;

export function isNoisy(command: string): boolean {
  return NOISY.test(command);
}

export interface Trimmed {
  text: string;
  /** Lines of the original output and lines shown. */
  total: number;
  shown: number;
}

const clip = (line: string): string => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line);

/**
 * The output cut down to failures and the summary, or undefined when it is short enough to
 * go as it is. `where` says where the full output is, for the note at the end.
 */
export function trimOutput(output: string, noisy: boolean, where?: string): Trimmed | undefined {
  const limit = noisy ? NOISY_LIMIT : LARGE_LIMIT;
  const lines = output.replace(/\r/g, "").trimEnd().split("\n");
  if (lines.length <= limit.lines && output.length <= limit.chars) return undefined;

  const isError = (line: string): boolean => ERROR.test(line) && !NO_ERROR.test(line);
  let marks = lines.flatMap((line, i) => (isError(line) ? [i] : []));
  if (marks.length === 0) marks = lines.flatMap((line, i) => (WARNING.test(line) ? [i] : []));

  const keep = new Set<number>();
  // The end first: runners and compilers print their summary there.
  for (let i = Math.max(0, lines.length - END); i < lines.length; i++) keep.add(i);
  if (marks.length === 0) {
    // Nothing looks like a failure: the start and the end.
    for (let i = 0; i < Math.min(15, lines.length); i++) keep.add(i);
    for (let i = Math.max(0, lines.length - (KEEP_LINES - 15)); i < lines.length; i++) keep.add(i);
  } else {
    // The first failures, each with its surroundings, until the budget is used.
    for (const mark of marks) {
      if (keep.size >= KEEP_LINES) break;
      for (let i = Math.max(0, mark - BEFORE); i <= Math.min(lines.length - 1, mark + AFTER) && keep.size < KEEP_LINES; i++) keep.add(i);
    }
  }

  const out: string[] = [];
  let chars = 0;
  let shown = 0;
  let last = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    const line = clip(lines[i] ?? "");
    // The end of the output is always kept; the middle gives way when the text is too long.
    if (chars + line.length > KEEP_CHARS && i < lines.length - END) continue;
    if (i > last + 1) out.push(`[… ${i - last - 1} lines omitted …]`);
    out.push(line);
    chars += line.length + 1;
    shown++;
    last = i;
  }
  if (last < lines.length - 1) out.push(`[… ${lines.length - 1 - last} lines omitted …]`);

  const what = marks.length > 0 ? "the first failures and the end" : "the start and the end";
  const full = where ? ` Full output: ${where} (read it with offset and limit if you need more).` : "";
  out.push(`\n[Output trimmed: ${shown} of ${lines.length} lines shown, ${what}.${full}]`);
  return { text: out.join("\n"), total: lines.length, shown };
}

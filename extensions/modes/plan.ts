// A plan being executed: its steps live outside the conversation, so compaction cannot
// lose them. The model marks progress with the plan_step tool ("[done N]" in text also works).

export interface Step {
  text: string;
  done: boolean;
}

/** Markdown bold and inline code markers removed; operators such as "**" are kept. */
export function plainText(text: string): string {
  // Inline code is set aside first, so "**" inside it (a power operator) is never touched
  // and bold may wrap code: **Create `x.py`**.
  const code: string[] = [];
  const masked = text.replace(/`([^`\n]*)`/g, (_m, inner: string) => `\u0000${code.push(inner) - 1}\u0000`);
  return masked
    .replace(/\*\*(\S(?:[^*\n]*?\S)?)\*\*/g, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_m, i: string) => code[Number(i)] ?? "")
    .trim();
}

/** Numbered steps after a "Plan:" line. */
export function extractSteps(text: string): Step[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => /^\s*(\*\*)?(plan|plano)(\*\*)?\s*:/i.test(l));
  if (start < 0) return [];
  const steps: Step[] = [];
  let inCode = false;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
    if (m?.[2]) steps.push({ text: plainText(m[2]), done: false });
    // Details of a step are indented; plain text after the list ends it.
    else if (steps.length > 0 && line.trim() !== "" && !/^\s/.test(line)) break;
  }
  return steps;
}

/** Step numbers the model marked as done, e.g. "[done 2]". */
export function doneMarkers(text: string): number[] {
  return [...text.matchAll(/\[done\s+(\d+)\]/gi)].map((m) => Number(m[1]));
}

export function markDone(steps: Step[], numbers: number[]): boolean {
  let changed = false;
  for (const n of numbers) {
    const step = steps[n - 1];
    if (step && !step.done) {
      step.done = true;
      changed = true;
    }
  }
  return changed;
}

export function planSection(steps: Step[]): string {
  return [
    "You are executing the plan below, which the user approved. Work through the steps in order.",
    "As soon as each step is finished and checked, call plan_step with its number, before starting the next step.",
    ...steps.map((s, i) => `${i + 1}. ${s.done ? "(done) " : ""}${s.text}`),
  ].join("\n");
}

/**
 * What to tell a model that stopped with steps of the plan still open, or undefined when
 * every step is marked. The model often does the work and forgets to mark it.
 */
export function openStepsReminder(steps: Step[]): string | undefined {
  const open = steps.flatMap((s, i) => (s.done ? [] : [i + 1]));
  if (open.length === 0) return undefined;
  const which = open.length === 1 ? `Step ${open[0]} of the plan is` : `Steps ${open.join(", ")} of the plan are`;
  return `${which} not marked as done. For each one: if it is finished, call plan_step with its number; if it is not, do it now and then call plan_step.`;
}

export function planWidget(steps: Step[]): string[] {
  const done = steps.filter((s) => s.done).length;
  const next = steps.findIndex((s) => !s.done);
  const lines = steps.map((s, i) => {
    const mark = s.done ? "✓" : i === next ? "▸" : " ";
    const text = s.text.length > 90 ? `${s.text.slice(0, 87)}…` : s.text;
    return ` ${mark} ${i + 1}. ${text}`;
  });
  return [`Plan ${done}/${steps.length}${done === steps.length ? " complete" : ""}`, ...lines];
}

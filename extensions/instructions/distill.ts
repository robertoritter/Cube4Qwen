// Asks the local model for a condensed version of an instruction file.

import type { Reasoning } from "../server/probe.ts";

export const DISTILL_SYSTEM = [
  "You condense instruction files for a coding agent that runs on a small local model.",
  "Output only the condensed instructions as a short markdown bullet list, nothing else.",
  "Keep every rule that says never, always, must, do not or is forbidden, with its exact meaning.",
  "Keep the user's name, language and writing-style preferences.",
  "Remove examples, explanations, repetition, and anything not about how the agent should behave,",
  "such as notes on how to install or test the file, or text pasted by mistake.",
  "If two rules contradict each other, do not copy both: keep the more specific one and, after the list,",
  'add one line per pair that starts with "CONFLICT:" (always this English word) and quotes the two rules briefly.',
  "Write in the same language as the source. Do not add rules that are not in the source.",
].join(" ");

export class DistillError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DistillError";
  }
}

/** Lowest reasoning level the model accepts, to keep condensing quick. */
export function quickEffort(reasoning: Reasoning | undefined): string | undefined {
  if (!reasoning || reasoning.kind === "none") return undefined;
  if (reasoning.kind === "any") return "low";
  for (const level of ["minimal", "low", "medium", "high"]) {
    if (reasoning.levels.includes(level)) return level;
  }
  return undefined;
}

export interface DistillTarget {
  baseUrl: string;
  model: string;
  apiKey?: string;
  reasoning?: Reasoning;
}

export async function distill(target: DistillTarget, source: string, timeoutMs = 180_000): Promise<string> {
  const effort = quickEffort(target.reasoning);
  let res: Response;
  try {
    res = await fetch(`${target.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: target.model,
        stream: false,
        max_tokens: 2048,
        messages: [
          { role: "system", content: DISTILL_SYSTEM },
          { role: "user", content: source },
        ],
        ...(effort ? { reasoning_effort: effort } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new DistillError(`Could not reach the model server: ${(error as Error).message}`);
  }
  if (!res.ok) throw new DistillError(`Model server answered HTTP ${res.status}.`);
  const body = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
  const text = body.choices?.[0]?.message?.content;
  const summary = typeof text === "string" ? stripFence(text.trim()) : "";
  if (summary === "") throw new DistillError("The model returned an empty summary.");
  return summary;
}

/**
 * Separates the "CONFLICT:" lines the model adds for contradictory rules from the condensed
 * text. They are for the user to see, not for the agent to read.
 */
export function splitConflicts(text: string): { summary: string; conflicts: string[] } {
  const kept: string[] = [];
  const conflicts: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^\s*(?:[-*]\s*)?\**conflict\**\s*:\**\s*(.+)$/i.exec(line);
    if (m?.[1]) conflicts.push(m[1].trim());
    else kept.push(line);
  }
  const summary = kept.join("\n").trim();
  // Nothing but markers: show the answer as it came rather than an empty text.
  return summary === "" ? { summary: text.trim(), conflicts: [] } : { summary, conflicts };
}

/** The question shown above the condensed text when the user reviews it. */
export function reviewTitle(file: string, before: number, after: number, conflicts: string[]): string {
  const head = `Condensed ${file}: ${before} → ${after} tokens.`;
  const tail = "Save to use it; cancel to keep the original.";
  if (conflicts.length === 0) return `${head} ${tail}`;
  const count = conflicts.length === 1 ? "1 rule in this file contradicts another" : `${conflicts.length} rules in this file contradict each other`;
  return [head, `${count}; one of each pair was kept. Check them here and fix the file:`, ...conflicts.map((c) => `⚠ ${c}`), tail].join("\n");
}

/** Removes a ```markdown fence the model may wrap the answer in. */
export function stripFence(text: string): string {
  const match = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(text);
  return match?.[1]?.trim() ?? text;
}

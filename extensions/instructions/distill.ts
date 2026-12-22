// Asks the local model for a condensed version of an instruction file.

import type { Reasoning } from "../server/probe.ts";

export const DISTILL_SYSTEM = [
  "You condense instruction files for a coding agent that runs on a small local model.",
  "Output only the condensed instructions as a short markdown bullet list, nothing else.",
  "Keep every rule that says never, always, must, do not or is forbidden, with its exact meaning.",
  "Keep the user's name, language and writing-style preferences.",
  "Remove examples, explanations, repetition, and anything not about how the agent should behave,",
  "such as notes on how to install or test the file, or text pasted by mistake.",
  "If two rules contradict each other, keep the more specific one.",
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

/** Removes a ```markdown fence the model may wrap the answer in. */
export function stripFence(text: string): string {
  const match = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(text);
  return match?.[1]?.trim() ?? text;
}

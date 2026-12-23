// Rescues a tool call the model wrote as text instead of sending it: left inside its answer
// or at the end of its reasoning, in the formats local models use. Pure: no Pi imports.

import { repairJsonText } from "./repair.ts";

type Json = Record<string, unknown>;

interface Found {
  name: string;
  arguments: Json;
  /** The text the call was written as, to take out of the answer. */
  source: string;
}

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function fromJson(text: string, tools: string[]): { name: string; arguments: Json } | undefined {
  const value = repairJsonText(text);
  if (!value || typeof value.name !== "string" || !tools.includes(value.name)) return undefined;
  const args = value.arguments ?? value.parameters;
  const parsed = typeof args === "string" ? repairJsonText(args) : args;
  return isObject(parsed) ? { name: value.name, arguments: parsed } : undefined;
}

/** Tool calls written in the text, for tools that exist. */
export function findToolCalls(text: string, tools: string[]): Found[] {
  const found: Found[] = [];
  // <tool_call>{"name": "read", "arguments": {...}}</tool_call>; the closing tag may be missing at the end.
  for (const match of text.matchAll(/<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|$)/g)) {
    const call = fromJson(match[1] ?? "", tools);
    if (call) found.push({ ...call, source: match[0] });
  }
  // <function=read><parameter=path>a.py</parameter></function>
  for (const match of text.matchAll(/<function=([\w.-]+)>([\s\S]*?)<\/function>/g)) {
    const name = match[1] ?? "";
    if (!tools.includes(name)) continue;
    const args: Json = {};
    for (const p of (match[2] ?? "").matchAll(/<parameter=([\w.-]+)>\n?([\s\S]*?)\n?<\/parameter>/g)) {
      const raw = p[2] ?? "";
      let value: unknown = raw;
      if (/^[[{]/.test(raw.trim())) {
        try {
          value = JSON.parse(raw);
        } catch {
          // keep it as text
        }
      }
      args[p[1] ?? ""] = value;
    }
    found.push({ name, arguments: args, source: match[0] });
  }
  if (found.length > 0) return found;
  // A fenced JSON block that is nothing but a call.
  for (const match of text.matchAll(/```(?:json)?\n([\s\S]*?)\n```/g)) {
    const call = fromJson(match[1] ?? "", tools);
    if (call) found.push({ ...call, source: match[0] });
  }
  return found;
}

interface Message {
  role?: unknown;
  content?: unknown;
  stopReason?: unknown;
}

/**
 * A copy of an assistant message that sent no tool call but wrote one, with the call made
 * real. Calls in the answer come first; the reasoning is searched only when there is no
 * answer at all, and only its last call is taken. Undefined when there is nothing to rescue.
 */
export function rescueToolCalls<T extends Message>(message: T, tools: string[], id: () => string): { message: T; rescued: number } | undefined {
  if (message.role !== "assistant" || !Array.isArray(message.content) || message.stopReason !== "stop") return undefined;
  const blocks = message.content as Json[];
  if (blocks.some((block) => isObject(block) && block.type === "toolCall")) return undefined;

  const textOf = (type: string, key: string): string =>
    blocks.map((b) => (isObject(b) && b.type === type && typeof b[key] === "string" ? (b[key] as string) : "")).join("\n");
  const answer = textOf("text", "text");
  let calls = findToolCalls(answer, tools);
  let fromAnswer = true;
  if (calls.length === 0 && answer.trim() === "") {
    calls = findToolCalls(textOf("thinking", "thinking"), tools).slice(-1);
    fromAnswer = false;
  }
  if (calls.length === 0) return undefined;

  const content: Json[] = [];
  for (const block of blocks) {
    if (fromAnswer && isObject(block) && block.type === "text" && typeof block.text === "string") {
      let text = block.text;
      for (const call of calls) text = text.replace(call.source, "");
      if (text.trim() !== "") content.push({ ...block, text: text.trim() });
    } else {
      content.push(block);
    }
  }
  for (const call of calls) content.push({ type: "toolCall", id: id(), name: call.name, arguments: call.arguments });
  return { message: { ...message, content, stopReason: "toolUse" }, rescued: calls.length };
}

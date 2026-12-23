// Repairs tool calls a local model got almost right, before Pi validates them.
// Pure functions: no Pi imports.
//
// Pi already fixes bad escapes inside strings, coerces types, accepts a stringified edits
// list and ignores unknown keys. What is left, and handled here:
// - argument text that is not valid JSON (trailing commas, single quotes, unquoted keys,
//   a code fence, the object sent as a string, a missing or extra closing bracket);
// - argument names borrowed from other agents' tools (file_path, old_string, cmd).

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

const PYTHON_WORDS: Record<string, string> = { True: "true", False: "false", None: "null" };

/**
 * Rewrites almost-JSON as JSON, or returns undefined when the text is cut inside a string
 * (the value would be incomplete) or its brackets do not match.
 */
function normalize(text: string): string | undefined {
  let out = "";
  const open: string[] = [];
  let done = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? "";
    if (done) {
      // After the object ends, only stray closing brackets are forgiven.
      if (!/[\s}\]]/.test(ch)) return undefined;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let value = "";
      let closed = false;
      i++;
      while (i < text.length) {
        const c = text[i] ?? "";
        if (c === "\\") {
          const next = text[i + 1];
          if (next === undefined) return undefined;
          value += next === "'" ? "'" : /["\\/bfnrtu]/.test(next) ? c + next : `\\\\${next}`;
          i += 2;
          continue;
        }
        if (c === ch) {
          closed = true;
          i++;
          break;
        }
        value += c === '"' ? '\\"' : c < " " ? JSON.stringify(c).slice(1, -1) : c;
        i++;
      }
      if (!closed) return undefined;
      out += `"${value}"`;
      continue;
    }
    if (ch === "{" || ch === "[") {
      open.push(ch);
      out += ch;
      i++;
      continue;
    }
    if (ch === "}" || ch === "]") {
      const opener = open.pop();
      if (!opener || (opener === "{") !== (ch === "}")) return undefined;
      out = out.replace(/,\s*$/, "") + ch;
      if (open.length === 0) done = true;
      i++;
      continue;
    }
    const word = /^[A-Za-z_$][\w$]*/.exec(text.slice(i))?.[0];
    if (word) {
      const isKey = open.at(-1) === "{" && /^\s*:/.test(text.slice(i + word.length));
      out += isKey ? `"${word}"` : (PYTHON_WORDS[word] ?? word);
      i += word.length;
      continue;
    }
    out += ch;
    i++;
  }
  out = out.replace(/,\s*$/, "");
  while (open.length > 0) out += open.pop() === "{" ? "}" : "]";
  return out;
}

/** The arguments object the text was meant to be, or undefined when that is not clear. */
export function repairJsonText(text: string, nested = false): Json | undefined {
  const trimmed = text.trim();
  const body = /^```[a-z]*\n([\s\S]*?)\n?```$/i.exec(trimmed)?.[1]?.trim() ?? trimmed;
  if (body === "") return undefined;
  for (const candidate of [body, normalize(body)]) {
    if (candidate === undefined) continue;
    try {
      const value: unknown = JSON.parse(candidate);
      if (isObject(value)) return value;
      // The whole object sent as one JSON string.
      if (typeof value === "string" && !nested) return repairJsonText(value, true);
      return undefined;
    } catch {
      // try the next form
    }
  }
  return undefined;
}

/** The text the model sent, as Pi quotes it in a tool call's argumentsError. */
export function rawArguments(argumentsError: string): string | undefined {
  const marker = "\n\nReceived arguments:\n";
  const at = argumentsError.indexOf(marker);
  return at < 0 ? undefined : argumentsError.slice(at + marker.length);
}

const PATH = ["file_path", "filePath", "filepath", "file", "filename"];
const OLD = ["old_string", "old_text", "oldString", "old_str"];
const NEW = ["new_string", "new_text", "newString", "new_str"];

/** For each of Pi's tools: the right argument name and the names models use instead. */
const ALIASES: Record<string, Record<string, string[]>> = {
  read: { path: PATH },
  write: { path: PATH, content: ["contents", "text", "file_text"] },
  edit: { path: PATH, oldText: OLD, newText: NEW },
  bash: { command: ["cmd", "script"] },
};

function rename(target: Json, names: Record<string, string[]>): number {
  let count = 0;
  for (const [right, wrong] of Object.entries(names)) {
    if (right in target) continue; // the right name wins
    const used = wrong.find((name) => name in target);
    if (!used) continue;
    target[right] = target[used];
    delete target[used];
    count++;
  }
  return count;
}

/** Renames borrowed argument names in place; returns how many were renamed. */
export function renameKeys(toolName: string, args: Json): number {
  const names = ALIASES[toolName];
  if (!names) return 0;
  let count = rename(args, names);
  if (toolName === "edit") {
    const edits = isObject(args.edits) ? [args.edits] : Array.isArray(args.edits) ? args.edits : [];
    for (const edit of edits) if (isObject(edit)) count += rename(edit, { oldText: OLD, newText: NEW });
  }
  return count;
}

interface Message {
  role?: unknown;
  content?: unknown;
  stopReason?: unknown;
}

/**
 * A copy of an assistant message with its tool calls repaired, and how many calls changed.
 * Undefined when nothing needed repair.
 */
export function repairMessage<T extends Message>(message: T): { message: T; repairs: number } | undefined {
  if (message.role !== "assistant" || !Array.isArray(message.content)) return undefined;
  // Cut by the output limit: the arguments may be incomplete, and Pi fails those calls itself.
  if (message.stopReason === "length") return undefined;
  let repairs = 0;
  const content = message.content.map((block: unknown) => {
    if (!isObject(block) || block.type !== "toolCall" || typeof block.name !== "string") return block;
    let call = block;
    let changed = false;
    if (typeof call.argumentsError === "string") {
      const raw = rawArguments(call.argumentsError);
      const parsed = raw === undefined ? undefined : repairJsonText(raw);
      if (!parsed) return block;
      const { argumentsError: _error, ...rest } = call;
      call = { ...rest, arguments: parsed };
      changed = true;
    }
    if (isObject(call.arguments)) {
      const args = structuredClone(call.arguments);
      if (renameKeys(block.name, args) > 0) {
        call = { ...call, arguments: args };
        changed = true;
      }
    }
    if (changed) repairs++;
    return call;
  });
  return repairs > 0 ? { message: { ...message, content }, repairs } : undefined;
}

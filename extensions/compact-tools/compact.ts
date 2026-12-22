// Shorter descriptions for Pi's built-in tools, applied to the request just before it is sent.
// Only text changes: tool names, parameters and behavior stay exactly as Pi defines them.
// A tool or parameter we do not know keeps Pi's own description.

interface Short {
  description: string;
  params: Record<string, string>;
  /** Descriptions for the fields of array items, e.g. edit's edits[]. */
  items?: Record<string, Record<string, string>>;
}

export const SHORT: Record<string, Short> = {
  read: {
    description: "Read a file (text or image). Long files stop at 2000 lines; continue with offset.",
    params: { path: "File path", offset: "First line, 1-based", limit: "Max lines" },
  },
  bash: {
    description: "Run a shell command in the working directory. Returns stdout and stderr; long output is cut.",
    params: { command: "Command to run", timeout: "Seconds before it is stopped" },
  },
  edit: {
    description: "Replace exact text in one file. Merge nearby changes into one edit.",
    params: { path: "File path", edits: "Replacements, each matched against the original file" },
    items: { edits: { oldText: "Current text, exact and unique in the file", newText: "New text" } },
  },
  write: {
    description: "Create or overwrite a whole file; creates folders.",
    params: { path: "File path", content: "Full file content" },
  },
};

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function setDescriptions(properties: unknown, texts: Record<string, string>): void {
  if (!isObject(properties)) return;
  for (const [name, text] of Object.entries(texts)) {
    const prop = properties[name];
    if (isObject(prop) && typeof prop.description === "string") prop.description = text;
  }
}

/** Returns a copy of the payload with shorter tool descriptions. Other fields are untouched. */
export function compactTools(payload: unknown): unknown {
  if (!isObject(payload) || !Array.isArray(payload.tools)) return payload;
  const copy = structuredClone(payload) as Json & { tools: unknown[] };
  for (const tool of copy.tools) {
    if (!isObject(tool) || !isObject(tool.function)) continue;
    const fn = tool.function;
    const short = typeof fn.name === "string" ? SHORT[fn.name] : undefined;
    if (!short || typeof fn.description !== "string") continue;
    fn.description = short.description;
    const params = isObject(fn.parameters) ? fn.parameters : undefined;
    setDescriptions(params?.properties, short.params);
    for (const [arrayName, fields] of Object.entries(short.items ?? {})) {
      const arr = isObject(params?.properties) ? params.properties[arrayName] : undefined;
      if (isObject(arr) && isObject(arr.items)) setDescriptions(arr.items.properties, fields);
    }
  }
  return copy;
}

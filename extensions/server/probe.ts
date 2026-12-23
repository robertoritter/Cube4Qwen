// Talks to the model server to learn what it offers. No Pi dependencies, so it is easy to test.

export type Reasoning =
  /** The server accepted reasoning_effort "medium": standard levels work. */
  | { kind: "any" }
  /** The server listed the levels it accepts. */
  | { kind: "levels"; levels: string[] }
  /** The server rejects reasoning_effort, or we could not tell: never send it. */
  | { kind: "none" };

export class ProbeError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ProbeError";
    this.status = status;
  }
}

const TIMEOUT_MS = 5000;

function headers(apiKey: string | undefined): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

export function serverRoot(baseUrl: string): string {
  return baseUrl.replace(/\/v1$/, "");
}

async function request(url: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const reason = error instanceof Error && error.name === "TimeoutError" ? "timed out" : (error as Error).message;
    throw new ProbeError(0, `Could not reach ${url}: ${reason}`);
  }
}

function describe(status: number, body: string): string {
  if (status === 401 || status === 403) return "The server rejected the API key.";
  if (status === 503) return "The server is still loading the model. Try again in a moment.";
  const snippet = body.trim().slice(0, 200);
  return `Server answered HTTP ${status}${snippet ? `: ${snippet}` : ""}`;
}

/** Model ids from GET /v1/models. */
export async function fetchModels(baseUrl: string, apiKey?: string): Promise<string[]> {
  const res = await request(`${baseUrl}/models`, { headers: headers(apiKey) });
  if (!res.ok) throw new ProbeError(res.status, describe(res.status, await res.text().catch(() => "")));
  const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
  return (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string" && id !== "");
}

/** Context size the server runs with. Only llama.cpp reports it (GET /props). */
export async function fetchContextSize(baseUrl: string, apiKey?: string): Promise<number | undefined> {
  try {
    const res = await request(`${serverRoot(baseUrl)}/props`, { headers: headers(apiKey) });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { n_ctx?: unknown; default_generation_settings?: { n_ctx?: unknown } };
    const n = body.default_generation_settings?.n_ctx ?? body.n_ctx;
    return typeof n === "number" && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the model's chat template keeps a system message that comes in the middle of the
 * conversation where it is. Asked from llama.cpp's /apply-template, which renders the
 * prompt without generating anything. False when the server cannot tell.
 *
 * It matters for the prompt cache: when a prompt section changes (a mode, a plan step),
 * Pi either adds a small system message at the end, or, for models that cannot take one,
 * rewrites the first message, and the server then processes the whole conversation again.
 */
export async function probeMidSystem(baseUrl: string, apiKey?: string): Promise<boolean> {
  try {
    const res = await request(`${serverRoot(baseUrl)}/apply-template`, {
      method: "POST",
      headers: headers(apiKey),
      body: JSON.stringify({
        messages: [
          { role: "system", content: "CASTAWAY-HEAD" },
          { role: "user", content: "CASTAWAY-U1" },
          { role: "assistant", content: "CASTAWAY-A1" },
          { role: "system", content: "CASTAWAY-MID" },
          { role: "user", content: "CASTAWAY-U2" },
        ],
      }),
    });
    if (!res.ok) return false;
    const prompt = ((await res.json()) as { prompt?: unknown }).prompt;
    if (typeof prompt !== "string") return false;
    const order = ["CASTAWAY-HEAD", "CASTAWAY-U1", "CASTAWAY-A1", "CASTAWAY-MID", "CASTAWAY-U2"].map((mark) => prompt.indexOf(mark));
    return order.every((at, i) => at >= 0 && (i === 0 || at > (order[i - 1] ?? -1))) && prompt.lastIndexOf("CASTAWAY-MID") === order[3];
  } catch {
    return false;
  }
}

/** Reads the accepted levels from an error such as: supported levels: low, high, xhigh */
export function parseSupportedLevels(message: string): string[] | undefined {
  const match = /supported levels?:\s*([a-z, ]+)/i.exec(message);
  if (!match?.[1]) return undefined;
  const levels = match[1].split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return levels.length > 0 ? levels : undefined;
}

/**
 * Asks for a 1-token answer with reasoning_effort "medium" to learn which levels the
 * model's chat template accepts. Costs one tiny generation, so callers cache the result.
 */
export async function probeReasoning(baseUrl: string, model: string, apiKey?: string): Promise<Reasoning> {
  const res = await request(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: headers(apiKey),
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "hi" }],
        max_tokens: 1,
        stream: false,
        reasoning_effort: "medium",
      }),
    },
    60_000,
  );
  if (res.ok) return { kind: "any" };
  const text = await res.text().catch(() => "");
  if (res.status === 401 || res.status === 403) throw new ProbeError(res.status, describe(res.status, text));
  const levels = parseSupportedLevels(text);
  return levels ? { kind: "levels", levels } : { kind: "none" };
}

const PI_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type PiLevel = (typeof PI_LEVELS)[number];

/** Pi level -> value sent to the server; null hides levels the model does not accept. */
export function thinkingLevelMap(reasoning: Reasoning): Partial<Record<PiLevel, string | null>> | undefined {
  if (reasoning.kind !== "levels") return undefined;
  const map: Partial<Record<PiLevel, string | null>> = {};
  for (const level of PI_LEVELS) map[level] = reasoning.levels.includes(level) ? level : null;
  return map;
}

// Shows the last turn's writing speed and prompt time in the footer.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { formatSpeed, measure } from "./speed.ts";

export default function speed(pi: ExtensionAPI): void {
  let start = 0;
  let firstToken: number | undefined;

  pi.on("turn_start", () => {
    start = Date.now();
    firstToken = undefined;
  });

  pi.on("message_update", (event) => {
    if (firstToken === undefined && (event.message as { role?: string }).role === "assistant") firstToken = Date.now();
  });

  pi.on("message_end", (event, ctx) => {
    const m = event.message as { role?: string; usage?: { output?: number } };
    if (m.role !== "assistant" || !ctx.hasUI || start === 0) return undefined;
    const s = measure({ start, firstToken, end: Date.now(), outputTokens: m.usage?.output ?? 0 });
    if (s) ctx.ui.setStatus("speed", formatSpeed(s));
    return undefined;
  });
}

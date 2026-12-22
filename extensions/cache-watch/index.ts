// Warns when a turn misses the server's prompt cache (see watch.ts).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CacheWatch, formatTokens, type Usage } from "./watch.ts";

function usageOf(message: unknown): Usage | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const m = message as { role?: unknown; usage?: Partial<Usage> };
  if (m.role !== "assistant" || !m.usage) return undefined;
  return { input: m.usage.input ?? 0, cacheRead: m.usage.cacheRead ?? 0, cacheWrite: m.usage.cacheWrite ?? 0 };
}

export default function cacheWatch(pi: ExtensionAPI): void {
  const watch = new CacheWatch();
  pi.on("session_compact", () => watch.expectNextMiss());
  pi.on("model_select", () => watch.expectNextMiss());

  pi.on("message_end", (event, ctx) => {
    const usage = usageOf(event.message);
    if (!usage) return undefined;
    const missed = watch.check(usage);
    if (missed !== undefined && ctx.hasUI) {
      ctx.ui.notify(
        `Prompt cache missed: the server processed ${formatTokens(missed)} tokens again this turn. ` +
          "Usual causes: another app used the server, the server restarted, or an earlier message changed.",
        "warning",
      );
    }
    return undefined;
  });
}

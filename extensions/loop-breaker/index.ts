// Two ways out of a loop:
// - the third identical tool call in a row is blocked, and the model is told to change course;
// - reasoning or text that repeats itself while it streams is stopped, and the model is
//   asked to decide and act (at most twice per request). CASTAWAY_NO_WATCHDOG=1 turns this off.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LoopBreaker } from "./breaker.ts";
import { LoopWatch } from "./reasoning.ts";

const MAX_NUDGES = 2;
const NUDGE =
  "Your reasoning was repeating itself, so it was stopped. Do not deliberate further. Decide now and act: make the next tool call, or give your answer.";

export default function loopBreaker(pi: ExtensionAPI): void {
  const breaker = new LoopBreaker();
  const watch = new LoopWatch();
  const watchdog = process.env.CASTAWAY_NO_WATCHDOG !== "1";
  let nudges = 0;
  /** A loop was just stopped: nudge the model once the interrupted run has settled. */
  let stopped = false;

  // A new request from the user starts fresh.
  pi.on("before_agent_start", (event) => {
    breaker.reset();
    if (event.messageType === "user") nudges = 0;
    return undefined;
  });
  pi.on("tool_call", (event) => {
    const reason = breaker.check(event.toolName, event.input);
    return reason ? { block: true, reason } : undefined;
  });

  if (!watchdog) return;
  pi.on("message_update", (event, ctx) => {
    const update = event.assistantMessageEvent;
    if (update.type === "thinking_start" || update.type === "text_start") watch.reset();
    if (update.type !== "thinking_delta" && update.type !== "text_delta") return;
    if (stopped || !watch.feed(update.delta)) return;
    watch.reset();
    stopped = true;
    ctx.abort();
  });

  pi.on("agent_settled", (_event, ctx) => {
    if (!stopped) return;
    stopped = false;
    if (nudges >= MAX_NUDGES) {
      if (ctx.hasUI) ctx.ui.notify("The model kept repeating itself and was stopped. Try rephrasing the request, or a lower thinking level.", "warning");
      return;
    }
    nudges++;
    if (ctx.hasUI) ctx.ui.notify("The model was repeating itself; stopped it and asked it to decide.", "info");
    pi.sendMessage({ customType: "castaway-watchdog", content: NUDGE, display: false }, { triggerTurn: true });
  });
}

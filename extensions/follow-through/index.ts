// When a reply ends by announcing an action and makes no tool call, the model is asked to
// do it, once per request (see announce.ts). CASTAWAY_NO_FOLLOW_THROUGH=1 turns it off.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { announcesAction } from "./announce.ts";

const NUDGE = "You said what you were going to do, but the reply ended without doing it. Do it now with a tool call. If nothing is left to do, say so.";

export default function followThrough(pi: ExtensionAPI): void {
  if (process.env.CASTAWAY_NO_FOLLOW_THROUGH === "1") return;
  let nudged = false;

  pi.on("before_agent_start", (event) => {
    if (event.messageType === "user") nudged = false;
    return undefined;
  });

  pi.on("agent_end", (event) => {
    if (nudged) return;
    const last = event.messages.at(-1) as { role?: string; stopReason?: string; content?: unknown } | undefined;
    if (last?.role !== "assistant" || last.stopReason !== "stop" || !Array.isArray(last.content)) return;
    const blocks = last.content as { type?: string; text?: string }[];
    if (blocks.some((b) => b.type === "toolCall")) return;
    const text = blocks.map((b) => (b.type === "text" ? (b.text ?? "") : "")).join("\n");
    if (!announcesAction(text)) return;
    nudged = true;
    pi.sendMessage({ customType: "castaway-follow-through", content: NUDGE, display: false }, { triggerTurn: true });
  });
}

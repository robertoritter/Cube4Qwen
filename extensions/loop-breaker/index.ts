// Blocks the third identical tool call in a row and tells the model to change course.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LoopBreaker } from "./breaker.ts";

export default function loopBreaker(pi: ExtensionAPI): void {
  const breaker = new LoopBreaker();
  // A new request from the user starts fresh.
  pi.on("before_agent_start", () => {
    breaker.reset();
    return undefined;
  });
  pi.on("tool_call", (event) => {
    const reason = breaker.check(event.toolName, event.input);
    return reason ? { block: true, reason } : undefined;
  });
}

// Compact tool descriptions: cuts the fixed cost of tool schemas on every request.
// Set CUBE4QWEN_FULL_TOOLS=1 to send Pi's original descriptions.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { compactTools } from "./compact.ts";

export default function compactToolsExtension(pi: ExtensionAPI): void {
  if (process.env.CUBE4QWEN_FULL_TOOLS === "1") return;
  pi.on("before_provider_request", (event) => compactTools(event.payload));
}

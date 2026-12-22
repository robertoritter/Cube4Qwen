// Adds an <environment> section to the system prompt (see detect.ts).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describeEnvironment } from "./detect.ts";

export default function environment(pi: ExtensionAPI): void {
  let text: string | undefined;
  pi.on("before_agent_start", (event) => {
    text ??= describeEnvironment();
    event.systemPromptOptions.sections.environment = text;
    return undefined;
  });
}

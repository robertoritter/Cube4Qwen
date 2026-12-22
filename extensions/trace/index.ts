// Request trace for debugging. Inactive unless CUBE4QWEN_DUMP_REQUEST is set.
// Named so it loads after the extensions that change the request, so the dump shows what is sent.
//
// CUBE4QWEN_DUMP_REQUEST=<file>: write each request sent to the model (system prompt,
// tools, messages) to <file> as JSON, overwriting it. Useful to measure fixed overhead.
// Requests carry no API key: Pi sends the key in headers, which are not included.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function trace(pi: ExtensionAPI): void {
  const target = process.env.CUBE4QWEN_DUMP_REQUEST?.trim();
  if (!target) return;
  const file = resolve(target);

  pi.on("before_provider_request", (event) => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(event.payload, null, 2)}\n`, { mode: 0o600 });
    } catch (error) {
      console.error(`Cube4Qwen: could not write ${file}: ${(error as Error).message}`);
    }
  });
}

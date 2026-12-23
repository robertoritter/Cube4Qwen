// Repairs malformed tool calls as soon as the model's message is complete, before Pi
// validates and runs them (see repair.ts). CASTAWAY_NO_REPAIR=1 turns it off.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { countRepairs } from "../shared/repairs.ts";
import { repairMessage } from "./repair.ts";

export default function toolRepair(pi: ExtensionAPI): void {
  if (process.env.CASTAWAY_NO_REPAIR === "1") return;

  pi.on("message_end", (event) => {
    const repaired = repairMessage(event.message);
    if (!repaired) return undefined;
    countRepairs(repaired.repairs);
    return { message: repaired.message };
  });
}

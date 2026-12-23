// Fixes the model's tool calls as soon as its message is complete, before Pi validates and
// runs them: malformed calls are repaired (see repair.ts) and calls written as text instead
// of sent are made real (see rescue.ts). CASTAWAY_NO_REPAIR=1 turns it off.

import { randomBytes } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { countRepairs } from "../shared/repairs.ts";
import { repairMessage } from "./repair.ts";
import { rescueToolCalls } from "./rescue.ts";

export default function toolRepair(pi: ExtensionAPI): void {
  if (process.env.CASTAWAY_NO_REPAIR === "1") return;

  pi.on("message_end", (event) => {
    let message = event.message;
    let count = 0;
    const rescued = rescueToolCalls(message, pi.getActiveTools(), () => `rescued_${randomBytes(6).toString("hex")}`);
    if (rescued) {
      message = rescued.message;
      count += rescued.rescued;
    }
    const repaired = repairMessage(message);
    if (repaired) {
      message = repaired.message;
      count += repaired.repairs;
    }
    if (count === 0) return undefined;
    countRepairs(count);
    return { message };
  });
}

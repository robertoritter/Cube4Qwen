// /undo: puts the project back as it was before the last request, including files changed
// by shell commands. Snapshots are taken before each request in a separate git repository
// under the agent dir; the project's own .git is never touched.

import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { projectRoot } from "../instructions/select.ts";
import { setChangeProbe } from "../shared/changes.ts";
import { type Change, canSnapshot, gitAvailable, ShadowRepo, type Snapshot } from "./snapshots.ts";

const MAX_LISTED = 12;

function describe(changes: Change[]): string {
  const verb = { added: "delete", modified: "restore", deleted: "bring back" } as const;
  const lines = changes.slice(0, MAX_LISTED).map((c) => `  ${verb[c.status]} ${c.path}`);
  if (changes.length > MAX_LISTED) lines.push(`  … and ${changes.length - MAX_LISTED} more`);
  return lines.join("\n");
}

function labelOf(prompt: string): string {
  const line = prompt.trim().split("\n")[0] ?? "";
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

export default function undo(pi: ExtensionAPI): void {
  let repo: ShadowRepo | undefined;
  let why = "Undo is not available.";
  const stack: Snapshot[] = [];
  let warned = false;

  pi.on("session_start", async (_event, ctx) => {
    const agentDir = process.env.CASTAWAY_AGENT_DIR ?? join(homedir(), ".castaway");
    const root = projectRoot(ctx.cwd, homedir());
    if (!canSnapshot(root, homedir())) {
      why = "Undo is off in the home folder. Start Castaway inside a project folder.";
    } else if (!(await gitAvailable())) {
      why = "Undo needs git, which was not found.";
    } else {
      repo = new ShadowRepo(root, join(agentDir, "snapshots"));
    }
    // Other extensions may ask what the current request changed so far.
    setChangeProbe(async () => {
      const snap = stack.at(-1);
      if (!repo || !snap) return undefined;
      return (await repo.changesSince(snap)).changes.map((c) => c.path);
    });
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (!repo || event.messageType !== "user") return undefined;
    try {
      stack.push(await repo.snapshot(labelOf(event.prompt)));
    } catch (error) {
      if (!warned && ctx.hasUI) ctx.ui.notify(`Could not save an undo point: ${(error as Error).message}`, "warning");
      warned = true;
    }
    return undefined;
  });

  pi.registerCommand("undo", {
    description: "Put the project back as it was before the last request",
    handler: async (_args, ctx) => {
      if (!repo) return ctx.ui.notify(why, "warning");
      if (!ctx.isIdle()) return ctx.ui.notify("Wait for the current request to finish (or press Esc), then run /undo.", "warning");
      const snap = stack.pop();
      if (!snap) return ctx.ui.notify("Nothing to undo in this session.", "info");

      const { changes } = await repo.changesSince(snap);
      if (changes.length === 0) {
        return ctx.ui.notify(`"${snap.label}" changed no files. Run /undo again for the request before it.`, "info");
      }
      const answer = await ctx.ui.select(`Undo "${snap.label}"?\n${describe(changes)}`, ["Undo", "Cancel"]);
      if (answer !== "Undo") {
        stack.push(snap);
        return undefined;
      }
      await repo.restore(snap);
      await repo.removeAdded(changes);
      ctx.ui.notify(`Undone: ${changes.length} file(s) are back as they were before "${snap.label}".`, "info");
      pi.sendMessage(
        {
          customType: "castaway-undo",
          content: `The user ran /undo. Every file change from the request "${snap.label}" was reverted:\n${describe(changes)}\nThose changes no longer exist. Read files again before relying on them.`,
          display: false,
        },
        { deliverAs: "nextTurn" },
      );
      return undefined;
    },
  });
}

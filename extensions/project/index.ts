// Adds two sections to the system prompt, both computed once per session so the prompt
// stays byte-stable and the server's cache keeps working:
// - <project>: the project's type and its real commands (see profile.ts);
// - <project_map>: files and their main symbols (see map.ts), refreshed only by /map or
//   after compaction, when the cache is rebuilt anyway.
// CASTAWAY_NO_PROFILE=1 and CASTAWAY_NO_MAP=1 turn them off.

import { homedir } from "node:os";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { projectRoot } from "../instructions/select.ts";
import { projectMap } from "./map.ts";
import { describeProject } from "./profile.ts";

const MAP_NOTE = "Files and main symbols when the session began (it may be out of date; new files are not listed):";

export default function project(pi: ExtensionAPI): void {
  const wantProfile = process.env.CASTAWAY_NO_PROFILE !== "1";
  const wantMap = process.env.CASTAWAY_NO_MAP !== "1";
  if (!wantProfile && !wantMap) return;
  // null: not computed yet
  let profile: string | undefined | null = null;
  let map: string | undefined | null = null;

  const rootOf = (cwd: string): string | undefined => {
    const root = projectRoot(cwd, homedir());
    return root === homedir() ? undefined : root;
  };

  pi.on("session_start", () => {
    profile = null;
    map = null;
  });
  pi.on("session_compact", () => {
    map = null;
  });

  pi.on("before_agent_start", (event, ctx) => {
    const root = rootOf(ctx.cwd);
    if (profile === null) profile = wantProfile && root ? describeProject(root) : undefined;
    if (map === null) map = wantMap && root ? projectMap(root) : undefined;
    if (profile) event.systemPromptOptions.sections.project = profile;
    if (map) event.systemPromptOptions.sections.project_map = `${MAP_NOTE}\n${map}`;
    return undefined;
  });

  if (!wantMap) return;
  pi.registerCommand("map", {
    description: "Show the project map the model sees, and refresh it",
    handler: async (_args, ctx) => {
      const root = rootOf(ctx.cwd);
      const fresh = root ? projectMap(root) : undefined;
      if (!fresh) return ctx.ui.notify("No project map: this folder is empty or is the home folder.", "info");
      const changed = map !== null && map !== fresh;
      map = fresh;
      ctx.ui.notify(`Project map${changed ? " (refreshed; the next request rebuilds the server's cache once)" : ""}:\n${fresh}`, "info");
      return undefined;
    },
  });
}

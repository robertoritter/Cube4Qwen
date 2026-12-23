// Core extension: startup logo, terminal title, /exit and a non-interactive environment for commands.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ansiColors, renderLogo } from "./logo.ts";
import { packageVersion } from "../shared/version.ts";

/**
 * Commands the model runs get no terminal to answer in, so nothing may stop to page output,
 * open an editor or ask for a password. Values the user already set are kept.
 */
export const NON_INTERACTIVE: Record<string, string> = {
  PAGER: "cat",
  GIT_PAGER: "cat",
  GIT_EDITOR: "true",
  GIT_TERMINAL_PROMPT: "0",
  DEBIAN_FRONTEND: "noninteractive",
};

export default function core(pi: ExtensionAPI): void {
  const version = packageVersion();
  for (const [name, value] of Object.entries(NON_INTERACTIVE)) process.env[name] ??= value;

  pi.on("session_start", (_event, ctx) => {
    if (!ctx.hasUI) return;
    ctx.ui.setTitle("Castaway");
    ctx.ui.setHiddenThinkingLabel("thinking… (ctrl+t to show)");
    ctx.ui.setHeader((_tui, theme) => {
      const logo = renderLogo(ansiColors());
      const info = theme.fg("dim", `v${version} · a lean local coding agent`);
      const keys = theme.fg("dim", "esc interrupt · ctrl+c clear/exit · / commands · ! bash · ctrl+o more");
      const lines = ["", ...logo.map((l) => ` ${l}`), "", ` ${info}`, ` ${keys}`, ""];
      return { render: () => lines, invalidate: () => {} };
    });
  });

  // Pi's own command is /quit; /exit is what people type first.
  pi.registerCommand("exit", {
    description: "Close Castaway (same as /quit)",
    handler: async (_args, ctx) => ctx.shutdown(),
  });
}

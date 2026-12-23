// Core extension: startup logo, terminal title and /exit.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ansiColors, renderLogo } from "./logo.ts";
import { packageVersion } from "../shared/version.ts";

export default function core(pi: ExtensionAPI): void {
  const version = packageVersion();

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

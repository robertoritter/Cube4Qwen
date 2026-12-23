// Instructions extension: sends the model a condensed version of the user's AGENTS.md /
// CLAUDE.md files, made once by the local model and approved by the user.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { agentDir, resolveKey } from "../server/config.ts";
import { loadServers } from "../server/servers.ts";
import { distill, DistillError, reviewTitle, splitConflicts } from "./distill.ts";
import type { Decisions, Sources } from "./select.ts";
import { estimateTokens, findSources, hashText, pendingSources, readInstruction, selectContextFiles } from "./select.ts";

function storePath(dir: string): string {
  return join(dir, "instructions.json");
}

function loadDecisions(dir: string): Decisions {
  try {
    return JSON.parse(readFileSync(storePath(dir), "utf8")) as Decisions;
  } catch {
    return {};
  }
}

function saveDecisions(dir: string, decisions: Decisions): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(storePath(dir), `${JSON.stringify(decisions, null, 2)}\n`, { mode: 0o600 });
}

function shortPath(file: string): string {
  const home = homedir();
  return file.startsWith(home) ? `~${file.slice(home.length)}` : file;
}

async function condense(ctx: ExtensionContext, dir: string, file: string, decisions: Decisions): Promise<void> {
  // Condensing uses the active server.
  const servers = loadServers(dir);
  const name = servers?.active;
  const config = name ? servers?.servers[name] : undefined;
  const model = config?.model ?? config?.detected?.model;
  if (!config || !model) return; // not connected yet: originals are used until next start

  const original = readInstruction(file);
  const before = estimateTokens(original);
  ctx.ui.notify(`Condensing ${shortPath(file)} (${before} tokens) for the local model...`, "info");

  let answer: string;
  try {
    answer = await distill(
      {
        baseUrl: config.server.baseUrl,
        model,
        apiKey: resolveKey(dir, config.server.key, process.env, name),
        ...(config.detected ? { reasoning: config.detected.reasoning } : {}),
      },
      original,
    );
  } catch (error) {
    const message = error instanceof DistillError ? error.message : (error as Error).message;
    ctx.ui.notify(`Could not condense ${shortPath(file)}: ${message} Using the original for now.`, "warning");
    return;
  }

  // Contradictions the model found are shown to the user and kept out of the condensed text.
  const { summary, conflicts } = splitConflicts(answer);
  const edited = await ctx.ui.editor(reviewTitle(shortPath(file), before, estimateTokens(summary), conflicts), summary);
  const hash = hashText(original);
  decisions[file] =
    edited !== undefined && edited.trim() !== ""
      ? { hash, mode: "condensed", summary: edited.trim() }
      : { hash, mode: "original" };
  saveDecisions(dir, decisions);
  ctx.ui.notify(
    decisions[file]?.mode === "condensed"
      ? `Using the condensed ${shortPath(file)}. /instructions shows it; /instructions redo makes a new one.`
      : `Keeping the original ${shortPath(file)}.`,
    "info",
  );
}

function describe(sources: Sources, decisions: Decisions): string {
  const lines: string[] = [];
  const add = (label: string, file: string | undefined, condensable: boolean) => {
    if (!file) return;
    const content = existsSync(file) ? readInstruction(file) : "";
    const decision = decisions[file];
    const current = condensable && decision?.mode === "condensed" && decision.hash === hashText(content);
    const tokens = current ? estimateTokens(decision?.summary ?? "") : estimateTokens(content);
    lines.push(`${label}: ${shortPath(file)} · ${current ? "condensed" : "original"} · ~${tokens} tokens`);
  };
  add("Castaway (manual)", sources.manual, false);
  add("Personal", sources.personal, true);
  add("Project", sources.project, true);
  return lines.length > 0 ? lines.join("\n") : "No instruction files in use.";
}

export default function instructions(pi: ExtensionAPI): void {
  const dir = agentDir();
  const home = homedir();
  const keepOthers = process.env.CASTAWAY_ALL_CONTEXT === "1";
  let decisions = loadDecisions(dir);

  async function review(ctx: ExtensionContext): Promise<void> {
    const sources = findSources(ctx.cwd, home, dir);
    for (const file of pendingSources(sources, decisions)) {
      await condense(ctx, dir, file, decisions);
    }
  }

  pi.on("session_start", async (_event, ctx) => {
    if (ctx.hasUI) await review(ctx);
  });

  pi.on("before_agent_start", (event, ctx) => {
    const sources = findSources(ctx.cwd, home, dir);
    const options = event.systemPromptOptions;
    options.contextFiles = selectContextFiles(options.contextFiles, sources, decisions, keepOthers);
  });

  pi.registerCommand("instructions", {
    description: "Show the instruction files sent to the model; 'redo' condenses them again",
    handler: async (args, ctx) => {
      const sources = findSources(ctx.cwd, home, dir);
      if (args.trim() === "redo") {
        for (const file of [sources.personal, sources.project]) if (file) delete decisions[file];
        saveDecisions(dir, decisions);
        await review(ctx);
        decisions = loadDecisions(dir);
      }
      ctx.ui.notify(describe(sources, decisions), "info");
    },
  });
}

# Cube4Qwen

A lean coding agent for **local models**, built on [Pi](https://pi.dev). Made for Qwen on llama.cpp, and works with any OpenAI-compatible local server.

[Português](README.pt-BR.md)

Small local models run well when the agent around them stays out of the way: a short prompt, a stable cache, clear errors and guard rails. Cube4Qwen is that agent.

## What it does

- **Small fixed context.** About 1.4k tokens before your first message (Pi's default is about 2.7k): a compact system prompt and shorter tool descriptions.
- **Condensed instructions.** Your `AGENTS.md` or `CLAUDE.md` is condensed once by your own model, you review the result, and only the approved version is sent.
- **Asks before acting.** Edits, new files and commands ask first. Read-only commands and test runs never ask. Downloads, installs and anything outside the project always ask. "Allow all edits" and "allow this kind of command" last for the session.
- **`/undo` for a whole request.** Before each request the project folder is snapshotted in a separate git repository (your `.git` is never touched). `/undo` puts back everything the last request changed, including changes made by shell commands.
- **Modes.** Shift+Tab cycles normal, plan and your skills. Plan mode only reads and proposes, then offers to execute. Any [Agent Skill](https://agentskills.io) can be a mode, loaded only when you pick it. Bundled: `translate` (with a project glossary), `slides` (one HTML file) and `summarize`.
- **Cache-friendly.** Nothing earlier in the conversation is rewritten, so hybrid models such as Qwen keep their prompt cache. A warning shows when a turn misses it.
- **Fewer wasted steps.** The model is told which commands exist (`python3`, not `python`; BSD tools on macOS). Failed edits show the closest text with line numbers. A third identical tool call in a row is stopped.
- **Quiet by default.** Reasoning is collapsed (Ctrl+T shows it). No network access at startup.

## Requirements

- Node.js 22.19 or newer
- git (for `/undo`)
- A local model server with an OpenAI-compatible API: llama.cpp `llama-server`, LM Studio or Ollama

## Install

```bash
npm install -g cube4qwen
cube4qwen
```

The first run asks for the server address and, if the server has one, its API key (stored in `~/.cube4qwen/auth.json`, readable only by you, or taken from `CUBE4QWEN_API_KEY`). `/setup` runs it again.

## Use

Start it in a project folder and ask for what you need.

| Key or command | What it does |
|---|---|
| Shift+Tab | Next mode: normal, plan, skills |
| `/mode` | Pick a mode from a list |
| `/undo` | Undo everything the last request changed |
| `/permissions` | What this session allows; `reset` asks again |
| `/instructions` | Condensed instruction files; `redo` condenses again |
| `/cube4qwen` | Server, model, context and key status |
| `/thinking` | Reasoning level, when the model has levels |
| Ctrl+T | Show or hide reasoning |

Skills are read from `.cube4qwen/skills`, `.agents/skills` and `.claude/skills` in the project and in your home folder. A skill of yours with the same name replaces a bundled one.

## Environment variables

| Variable | Effect |
|---|---|
| `CUBE4QWEN_API_KEY` | Server API key; wins over the stored key |
| `CUBE4QWEN_HOME` | Settings folder (default `~/.cube4qwen`) |
| `CUBE4QWEN_AUTO_APPROVE=1` | Non-interactive runs may edit and run commands inside the project |
| `CUBE4QWEN_ALL_CONTEXT=1` | Send every instruction file Pi finds, not only the selected ones |
| `CUBE4QWEN_FULL_TOOLS=1` | Keep Pi's full tool descriptions |
| `CUBE4QWEN_NO_REPAIR=1` | Turn off edit and write repairs |
| `CUBE4QWEN_ALLOW_DOWNLOADS=1` | Let Pi use the network at startup |
| `CUBE4QWEN_SKILLS=1` | Let Pi advertise skills to the model on its own |
| `CUBE4QWEN_DUMP_REQUEST=<file>` | Write each request to a file, for debugging |

## Develop

```bash
npm install
npm test
npm run typecheck
npm start
```

## License

MIT. Built on [Pi](https://github.com/earendil-works/pi) (MIT).

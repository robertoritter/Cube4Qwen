# Plan

Each phase ends with tests and type-check passing.

## F0: skeleton
- [x] `cube4qwen` CLI starts Pi with bundled extensions and its own config dir (`~/.cube4qwen`, or `CUBE4QWEN_HOME`).
- [x] `core` extension with a `/cube4qwen` command.
- [x] Launcher tests.
- [x] Verified by running on a real machine (macOS, Node 26, Pi 1.11.0).

## F1: setup and server connection
- [ ] First-run setup: server type (llama.cpp, LM Studio, Ollama), URL, optional API key (stored as an env var reference, never in plain text by default).
- [ ] Register the provider and model from Cube4Qwen's config.
- [ ] Read context size from the server (`/props` on llama.cpp).
- [ ] Detect which reasoning levels the model accepts and never send an unsupported one.
- [ ] `/cube4qwen` shows server, model, context size and status.
- [ ] Pi downloads `fd` on first run without asking. Find a way to disable it, or ask the user first.

## F2: lean prompt and tools
- [ ] Measure Pi's default fixed overhead (system prompt + tool schemas) on a real server.
- [ ] Compact system prompt; honor the user's AGENTS.md.
- [ ] Skills from other tools (e.g. `~/.agents`) are auto-discovered by Pi. Decide default: off, with an opt-in.
- [ ] Script that reports fixed overhead in tokens, run before each release.

## F3: interactive permissions
- [ ] Ask before write, edit and bash: yes / always this session / no / no with a reason for the model.
- [ ] Safe allowlist (read-only commands, tests, type-check); anything with chaining, redirection or substitution asks.
- [ ] Paths confined to the project, including symlinks.

## F4: small-model safeguards
- [ ] Repair malformed tool calls.
- [ ] Detect loops, empty and repeated output.
- [ ] Trim oversized reads and old tool output before compacting.

## F5: modes
- [ ] Translation (with a project glossary), HTML slides, summaries. Each mode loads its instructions only when active.

## F6: release
- [ ] README in English and Portuguese, UI translation, CI, npm publish with provenance.

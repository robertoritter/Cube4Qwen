# Plan

Each phase ends with tests and type-check passing.

## F0: skeleton
- [x] `cube4qwen` CLI starts Pi with bundled extensions and its own config dir (`~/.cube4qwen`, or `CUBE4QWEN_HOME`).
- [x] `core` extension with a `/cube4qwen` command.
- [x] Launcher tests.
- [x] Verified by running on a real machine (macOS, Node 26, Pi 1.11.0).

## F1: setup and server connection
- [x] First-run setup (`/setup`): server type (llama.cpp, LM Studio, Ollama, other), URL, and API key: none, a detected `*_API_KEY` variable, or a pasted key stored in `auth.json` (mode 600). `CUBE4QWEN_API_KEY` overrides everything.
- [x] Register the provider and model from `~/.cube4qwen/cube4qwen.json` (file mode 600).
- [x] Read context size from the server (`/props` on llama.cpp; 32K fallback elsewhere).
- [x] Detect which reasoning levels the model accepts (one 1-token probe, cached per model) and never send an unsupported one.
- [x] `/cube4qwen` shows version, server, model, context size, reasoning levels and key source.
- [x] Startup network operations (update check, `fd` download) are off by default; `CUBE4QWEN_ALLOW_DOWNLOADS=1` turns them on.
- [x] Verified against a real llama.cpp server with an API key (Qwen4 35B-A3B, 64K context, about 2.7K tokens of fixed context on the first message).
- [ ] Hide Pi's "No models available" warning while first-run setup is running.
- [ ] Check what Pi's "thinking off" sends to the server and whether it should map to the server default.

## F2: lean prompt and context
- [x] Measure the fixed overhead: dump the exact request with `CUBE4QWEN_DUMP_REQUEST=<file>`.
- [x] Compact system prompt (`assets/system-prompt.md`) replaces Pi's preamble, rules and docs section: 2.7K → 2.1K tokens.
- [x] Skills from other tools are off by default (`CUBE4QWEN_SKILLS=1` turns them on).
- [x] Instruction files: only the personal file (home) and the project file (git root) are sent; folders in between are dropped (`CUBE4QWEN_ALL_CONTEXT=1` keeps them). A hand-written `~/.cube4qwen/AGENTS.md` replaces the personal file.
- [x] Big instruction files are condensed once by the local model, shown in an editor for approval, cached by content hash, and redone when the file changes. `/instructions` shows what is in use; `/instructions redo` condenses again.
- [ ] Verify condensing on a real server and measure the new overhead.
- [ ] Condensing prompt: point out contradictory rules instead of copying both.
- [ ] Also accept lowercase names (`agents.md`, `claude.md`) on case-sensitive file systems (Linux).
- [ ] Shorter tool descriptions (about 750 tokens today), checked against real tasks.

## F3: interactive permissions
- [ ] Ask before write, edit and bash: yes / always this session / no / no with a reason for the model.
- [ ] Safe allowlist (read-only commands, tests, type-check); anything with chaining, redirection or substitution asks.
- [ ] Paths confined to the project, including symlinks.

## F4: small-model safeguards
- [ ] Repair malformed tool calls.
- [ ] Detect loops, empty and repeated output.
- [ ] Trim oversized reads and old tool output before compacting.

## F5: skill-based modes
- [ ] Generic mode system driven by skills: any skill can become a mode, loaded only when the user activates it.
- [ ] Skills are written in English.
- [ ] First bundled skills: translation (with a project glossary), HTML slides, summaries.

## F6: release
- [ ] README in English and Portuguese, UI translation, CI, npm publish with provenance.

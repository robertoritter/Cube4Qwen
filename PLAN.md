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

## F5: skill-based modes
- [ ] Generic mode system driven by skills: any skill can become a mode, loaded only when the user activates it.
- [ ] Skills are written in English.
- [ ] First bundled skills: translation (with a project glossary), HTML slides, summaries.

## F6: release
- [ ] README in English and Portuguese, UI translation, CI, npm publish with provenance.

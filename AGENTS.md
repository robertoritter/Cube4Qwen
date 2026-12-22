# Cube4Qwen

A lean, interactive coding agent for local Qwen models, distributed as a Pi package and a standalone CLI (`cube4qwen`). Built from scratch on top of Pi (`@earendil-works/pi-coding-agent`, MIT). Other agents may be studied for ideas, but no code is copied from them.

## Goals

- Interactive permissions: ask the user, never fail silently on a blocked action, never download or install anything without asking.
- Lean context: keep the fixed overhead (system prompt + tool schemas) small and measured.
- Modes beyond code (translation, HTML slides, summaries), loaded only when used.
- Works out of the box with llama.cpp, LM Studio and Ollama, with or without an API key.
- Public project: nothing may depend on one person's machine, server, key or files.

## Layout

- `bin/cube4qwen.mjs`: CLI entry.
- `src/launcher.mjs`: finds Pi, builds its arguments, starts it. Plain JavaScript with JSDoc types, because Node does not strip TypeScript types inside `node_modules`.
- `extensions/<name>/index.ts`: Pi extensions, loaded by Pi itself. One folder per feature.
- `test/`: tests with `node:test`. Tests never call a real model server.

## Commands

- `npm test`: run all tests.
- `npm run typecheck`: type-check JS (via JSDoc) and TS.
- `npm start`: run Cube4Qwen from the repo.

## Rules

- Code, comments and docs in English.
- Zero new runtime dependencies without discussion. Pi is the only one.
- TypeScript: relative imports end in `.ts`; use `import type`; no `enum`, `namespace`, parameter properties or decorators.
- A change is done only when `npm test` and `npm run typecheck` pass.
- Do not run git commands; the maintainer reviews and commits.

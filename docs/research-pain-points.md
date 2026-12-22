# Pain points of local coding agents (research, 2026-12-22)

What people running coding agents on local models complain about, and what Cube4Qwen could do about it. Ordered by priority for Cube4Qwen.

## 1. Cache-aware context (Qwen hybrid models)
- Pain: prefill gets slower every turn ("context snowball"); at ~65K tokens a turn can spend minutes just reading the prompt.
- Pain: llama.cpp forces full prompt re-processing on hybrid/recurrent models (Qwen 3.5+ family) when earlier history changes. Any edit to old messages, or a changing value early in the prompt (dates, times), throws the cache away.
- Idea: never rewrite earlier messages between turns; trim or compact only at a threshold, in one step; keep the system prompt byte-stable; show prompt-cache hits and warn when a turn misses the cache.
- Note: this changes F4. "Replace old tool output" on every turn would break the cache.

## 2. Loop breaker
- Pain: the model repeats the same tool call with the same arguments until it runs out of turns.
- Idea: fingerprint tool calls (name + arguments); after 3 identical calls in a row, return a synthetic result telling the model to change approach or stop.

## 3. Verified edits (no "hallucinated success")
- Pain: the model says it changed a file, but the call was malformed or did nothing.
- Idea: edit/write results report what actually changed (lines added/removed); a final check flags claims of changes to files that were not modified.

## 4. Tool-call repair
- Pain: small (and even large) models send malformed arguments: stringified JSON, trailing commas, invented keys inside edit's edits[] array.
- Idea: before validation, repair JSON and drop unknown keys in known tools; count repairs so they show in /cube4qwen.

## 5. Helpful edit failures
- Pain: when oldText does not match, models fall back to rewriting the whole file or to sed.
- Idea: on "oldText not found", return the closest matching snippet with line numbers so the next attempt can copy it exactly.

## 6. Run-level undo
- Pain: per-file undo is not enough; one request touches several files, and shell commands change files too. Codex removed its /undo; Claude Code's rewind does not cover changes made by shell commands.
- Idea: snapshot the working tree (git stash-like, or a shadow git dir) before each user request; /undo restores everything the last request changed, including shell-made changes.

## 7. Interactive permissions (F3)
- Already planned: ask instead of failing silently; allow-list for read-only commands and tests.

## 8. Short tool lists, modes on demand (F5)
- Small models choose better from a short tool list. Skills/modes loaded only when active.

## Already done in Cube4Qwen
- Condensed instruction files with approval (not seen in other agents).
- Lean system prompt and tool descriptions: 2.7K → 1.7K tokens on the first message.
- Setup that detects reasoning levels and API key sources.

## Not planned (for now)
- Escalation to cloud models when the local one fails (SmallCode does this). Conflicts with the local/private goal; maybe later as opt-in.

# Changelog

## Unreleased

- **Castaway no longer moves to another server by itself.** With two servers and the active one off, the conversation used to go to the other one without a question. Now the interactive screen asks (try again, use another one for this session, add or change a server, or quit) and sends nothing before the answer; `-p` ends with an error and a non-zero exit code; in RPC the prompt ends in an error. A message sent while the server is off fails at once, without a request to any server.
- A new session starts on the active server. A resumed conversation stays on the server it was using, and a mode's model, `/server` and `/model` work as before.
- At startup only the active server and the ones a mode uses are contacted, so a server that is off and not in use no longer slows the start or prints "offline". The others are contacted when `/server` or `/castaway` is opened; `/model` lists them after that.
- When the server comes back, the next message connects to it; no restart needed.

## 0.2.0

- **Windows (experimental).** Runs with Git for Windows: the model's commands go through Git Bash under the same permission rules. Drive paths (`C:/Users`, `/c/Users`) in a command count as outside the project unless they are inside it. Image paths are recognized the way Windows writes them. CI runs on Windows, with an end-to-end run against a stand-in model server.
- A PowerShell command (Pi's optional tool) always asks.
- `/setup` on an existing server offers the saved address and shows the current key choice, instead of the defaults.
- A server can be removed from the `/setup` and `/server` menus, after a confirmation. Removing one also forgets its pasted key and the modes set to its models, and takes effect without a restart.
- Adding a server through `/server` now ends with the server's status, like `/setup`.
- The "Prompt cache missed" warning no longer fires when the model has just read a lot of new text (several files at once). It counts only what the previous request already held.

## 0.1.0

Everything since 0.0.3. Version 0.0.4, published by hand on the same day, has the same code; 0.1.0 adds the README update, this changelog and the release workflow.

### Renamed from Cube4Qwen

- The project is Castaway since 0.0.3: the npm package is `castaway-cli` and the command is `castaway`.
- Settings in `~/.cube4qwen` are moved to `~/.castaway` on the first run, and `CUBE4QWEN_*` variables still work.

### Skills are reviewed before use

- A skill that did not come with Castaway is shown before its first use (where it is from, its scripts, warning signs) and again whenever its files change.
- Running a file shipped by a skill always asks; no saved rule covers it, and a copy of such a file is recognized.
- A skill folder is readable without asking only after approval. A skill replaces a bundled one of the same name only after approval.
- Skills that come inside a project stay out of Shift+Tab until reviewed with `/mode <name>`.
- Paths written with `~` or `file://` are judged as the place they really open.

### Staying on course in long tasks

- **Done only after checks.** After a request that edited files, the project's own checks run (type check, tests, lint); a failure goes back to the model. `/checks` runs them on demand.
- **Read before edit, enforced.** An edit of a file not read in the session, or changed since, is refused.
- **Long output, trimmed.** A long test or build run reaches the model as its first failures and the summary; the full output is kept in a file.
- **Project profile and map.** The model is told the project's type and real commands and gets a short map of files and symbols. `/map` shows it.
- **Claims are checked.** Edit and write results say what changed. An answer that claims a change, a passing test or a build that did not happen is flagged, and the model is told.
- **Plan mode.** Suggested for large requests. The model is reminded of plan steps it left unmarked.
- **Commands cannot wait for input.** Pagers and editors are turned off for the commands the model runs.
- **Keeps the model moving.** Reasoning that repeats itself is stopped; a tool call written as text is run; a reply that only announces an action is sent back to be done.
- **Tool-call repair.** Almost-valid arguments (a trailing comma, `file_path` for `path`) are repaired before validation.
- **Sampling.** Recommended values per model family are sent, with per-mode overrides in `castaway.json`.
- **New bundled skills:** `spec`, `debug` and `review`.
- **Prompt cache kept** when a mode or a plan step changes: on llama.cpp the update is added at the end of the conversation instead of rewriting its start.
- Condensing instruction files reports contradictory rules instead of copying both.

### Servers and input

- **Images.** On a server that takes them (llama.cpp with `--mmproj`, LM Studio), a pasted or dragged image is sent as an image and shows in the input box as `[image 1]`. Castaway's own paste files are read without asking. Text inside an image is treated as content, not as instructions. An image sent alone is described and the model asks what is wanted.
- **Ollama.** Detected in `/setup`; thinking off uses Ollama's own parameter; the real context length is read, with a warning when it is small. From Ollama's documentation, not yet run against a real server.
- **LM Studio.** Detected in `/setup`; the context the model was loaded with is read. Not yet run against a real server.

### Smaller changes

- `/exit` closes Castaway.
- The footer shows the normal mode too.
- `/castaway` shows image support, sampling values and how prompt updates are sent.
- README: measured fixed context (about 1.4k tokens), tested hardware, Portuguese section brought up to date.

## 0.0.3

- Renamed from Cube4Qwen to Castaway, with a new logo, automatic settings migration and clearer server messages.

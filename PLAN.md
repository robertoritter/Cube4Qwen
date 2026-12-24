# Plan

Each phase ends with tests and type-check passing.

## F0: skeleton
- [x] `castaway` CLI starts Pi with bundled extensions and its own config dir (`~/.castaway`, or `CASTAWAY_HOME`).
- [x] `core` extension with a `/castaway` command.
- [x] Launcher tests.
- [x] Verified by running on a real machine (macOS, Node 26, Pi 1.11.0).

## F1: setup and server connection
- [x] First-run setup (`/setup`): server type (llama.cpp, LM Studio, Ollama, other), URL, and API key: none, a detected `*_API_KEY` variable, or a pasted key stored in `auth.json` (mode 600). `CASTAWAY_API_KEY` overrides everything.
- [x] Register the provider and model from `~/.castaway/castaway.json` (file mode 600).
- [x] Read context size from the server (`/props` on llama.cpp; 32K fallback elsewhere).
- [x] Detect which reasoning levels the model accepts (one 1-token probe, cached per model) and never send an unsupported one.
- [x] `/castaway` shows version, server, model, context size, reasoning levels and key source.
- [x] Startup network operations (update check, `fd` download) are off by default; `CASTAWAY_ALLOW_DOWNLOADS=1` turns them on.
- [x] Verified against a real llama.cpp server with an API key (Qwen4 35B-A3B, 64K context, about 2.7K tokens of fixed context on the first message).
- [x] Hide Pi's "No models available" warning while first-run setup is running (a placeholder model until the server is connected).
- [x] "thinking off": Pi sent nothing, so the server kept thinking on. On llama.cpp it now sends `chat_template_kwargs.enable_thinking=false`.
- [x] Verified "thinking off" against a real llama.cpp server: the request carries `enable_thinking=false` and the answer comes with no reasoning (4 output tokens, against 16 with "low").

## F2: lean prompt and context
- [x] Measure the fixed overhead: dump the exact request with `CASTAWAY_DUMP_REQUEST=<file>`.
- [x] Compact system prompt (`assets/system-prompt.md`) replaces Pi's preamble, rules and docs section: 2.7K → 2.1K tokens.
- [x] Skills from other tools are off by default (`CASTAWAY_SKILLS=1` turns them on).
- [x] Instruction files: only the personal file (home) and the project file (git root) are sent; folders in between are dropped (`CASTAWAY_ALL_CONTEXT=1` keeps them). A hand-written `~/.castaway/AGENTS.md` replaces the personal file.
- [x] Big instruction files are condensed once by the local model, shown in an editor for approval, cached by content hash, and redone when the file changes. `/instructions` shows what is in use; `/instructions redo` condenses again.
- [x] Verify condensing on a real server and measure the new overhead (2.1K → 1.7K tokens).
- [x] Condensing prompt: point out contradictory rules instead of copying both. The model keeps the more specific rule and reports each pair; the review screen lists them and they stay out of the condensed text. Verified with Qwen on a file with two contradictory pairs.
- [x] Also accept lowercase names (`agents.md`, `claude.md`) on case-sensitive file systems (Linux); files Pi missed are added.
- [x] Shorter tool descriptions (2,956 → 1,603 characters); `CASTAWAY_FULL_TOOLS=1` restores Pi's.
- [x] Check the shorter tool descriptions against a real editing task.
- [x] UI: reasoning collapsed by default (Ctrl+T shows it), resource listing hidden, defaults never override user settings.

## F3: interactive permissions
- [x] Ask before write, edit and bash: yes / always (all edits, or this exact command) / no / no with a reason sent to the model.
- [x] Safe allow-list (read-only commands, tests, type checks); chaining, redirection, substitution or paths outside the project always ask.
- [x] Paths confined to the project, including symlinks; reads outside the project ask too.
- [x] Downloads and installs always ask, even after an "always" answer; Pi's startup downloads are off (F1).
- [x] Non-interactive runs block anything that needs approval unless `CASTAWAY_AUTO_APPROVE=1` (never outside the project).
- [x] `/permissions` shows session grants; `/permissions reset` asks again for everything.
- [x] Verified on a real task: questions wait in line and are re-checked, "always" covers a kind of command, "allow everything in this project", a leading `cd <project> &&` is ignored, pipes of safe commands are safe.
- [x] Paths given to the file tools are judged as the place Pi opens: `~`, `~/…` and `file://` URLs are expanded first. Before, `read ~/.ssh/id_rsa` did not ask and `write ~/.zshrc` counted as a project edit. A skill-file copy (`cp`) whose paths use `~`, `$` or backticks is judged as an ordinary command.

## F4: cache-aware context (Qwen hybrid models)
See docs/research-pain-points.md, item 1. On hybrid/recurrent models llama.cpp re-processes the whole prompt when earlier history changes.
- [x] Keep the system prompt and earlier messages byte-stable between turns; no per-turn pruning (Pi already does this; our extensions compute their text once).
- [x] Compact only at a threshold, in one step (Pi already does); keep the plan checklist outside the conversation so compaction does not lose it.
- [x] Show prompt-cache hits per turn (Pi's footer: CH) and warn when a turn misses the cache unexpectedly (seen working in real use after a server restart).

## F5: reliability for small models
- [x] Loop breaker: the 3rd identical tool call in a row is blocked with "change approach or stop"; a new user request resets it.
- [x] Verified edits: edit and write results report what really changed (`Changed: +2 -1 lines.`, `Nothing changed: …`); when the final answer says a file was changed and it was not (checked against edit/write calls and the undo snapshot, so commands count), the user is warned and the model is told on the next turn. Claims are read from past-tense sentences only, in English and Portuguese, and err toward silence.
- [x] Tool-call repair, before validation: argument text that is not valid JSON (trailing commas, single quotes, unquoted keys, a code fence, a missing bracket) and argument names from other agents (`file_path`, `old_string`, `cmd`). Pi 1.11 already ignores invented keys, coerces types and fixes bad string escapes. Repairs are counted in `/castaway`. Verified through Pi's real loop with a fake server; not seen yet with a real model.
- [x] Edit repair: new files get a final newline; an oldText ending in a newline the file lacks is trimmed.
- [x] Helpful edit failures: when oldText is not found, the error shows the closest text in the file and its line numbers.
- [x] Tell the model which commands exist on this machine (`python3` vs `python`, BSD vs GNU tools on macOS), once per session so the prompt stays cache-stable.

## F6: run-level undo
- [x] Snapshot the working tree before each user request (shadow git under the agent dir), covering changes made by shell commands; the project's .git and ignored folders are left alone.
- [x] `/undo` restores everything the last request changed, after showing the list; the model is told on its next turn.
- [x] Verified on a real task: edits, a new file and a command run reverted; the model re-read the file and knew.

## F7: skill-based modes
- [x] Generic mode system driven by skills: any skill can become a mode, loaded only when the user activates it (skills from the project's and the user's .castaway, .agents and .claude folders).
- [x] Mode picker like Claude Code's: Shift+Tab cycles normal → plan → skills, /mode picks from a list, the footer shows the mode. Thinking level moves to /thinking.
- [x] Plan mode: read-only (edits, writes and changing commands are blocked), ends with a plan and offers to execute it.
- [x] Verified on a real task: plan mode read and planned without changes, "Execute" switched to normal and the plan was applied (6 tests OK). 
- [x] Skills are written in English.
- [x] First bundled skills: translate (with a project glossary), slides (one HTML file), summarize. The user's skill of the same name wins.
- [x] Verified a skill mode on a real task (slides: a working slides.html).

## F9: everyday comfort
- [x] Permissions remembered per project ("always in this project"), stored in the agent dir, never in the project.
- [x] Plan checklist pinned above the input, ticked by the plan_step tool (text markers were ignored by Qwen; the tool works step by step); /plan. A finished plan disappears 15 s after the run ends.
- [x] Speed in the footer: tok/s and prompt time per turn.
- [x] Several servers (/setup adds, /server switches), one Pi provider each; a model per mode (/mode model).
- [x] Verified on a real task: plan checklist ticked step by step, speed shown, /server and /castaway. An "always in this project" rule survives a restart (checked with a new non-interactive session: the edit ran in the project with the rule and was blocked in one without). Still to check: a second server and /mode model.
- [x] `/exit` closes Castaway, as an alias of Pi's `/quit`.

## F11: staying on track in long tasks (small models, big context)
Principle: for a small model, written instructions are suggestions it forgets; behavior built into Castaway is what it cannot skip (seen: "[done N]" text markers were ignored, the plan_step tool worked at once). Pitch: "Castaway does not accept 'done' without proof." Suggested order: 1, 2, 3, 4, 5, then the rest.
- [x] 1. Done only after checks: after edits, run the project's checks (tests, type check, lint, from the project profile below) and give the result to the model. If it tries to finish with failing checks, it gets "the checks are failing; fix them or explain why".
  - The checks run when the model finishes, not after each edit, and only after the user allowed the commands (session or project; a new command asks again). A check the model ran itself after its last edit is not repeated. A request is sent back at most 3 times; an answer with no new edit counts as the explanation. `/checks` runs them by hand, `/checks off` stops them.
  - Detection lives in `extensions/checks/detect.ts` until the project profile (item 4) takes it over. Verified with Qwen: a rename that broke a test was sent back and fixed.
- [x] 2. Read before edit, enforced: an edit to a file not read in this session, or changed since it was read, is refused with "read the file first".
  - Also covers `write` over an existing file. A file shown by `cat`, `head`, `tail`, `nl` or `sed -n` counts as read, and so does the model's own edit or write. After compaction files must be read again. The refusal comes before the permission prompt. Verified with Qwen: an edit without a read was refused, then read and applied.
- [x] 3. Smart output trimming: long test or build output reaches the model as failures plus a summary (the first errors for compilers), with the full output kept for the user. Keeps the context lean and the model focused.
  - Test, build, lint and install commands are trimmed above 60 lines or 4,000 characters; any other command above 300 lines or 16,000 characters (start and end). The full output goes to a file under the temp folder that the model may read without asking; files older than a week are removed. The checks of item 1 use the same trimming. Verified with Qwen on a 150-test run with one failure: 28 of 167 lines reached the model.
- [x] 4. Project profile, automatic: detect the project type (`package.json`, `pyproject.toml`/`requirements.txt`, `go.mod`, `Cargo.toml`, `Makefile`, `Dockerfile`, …) and add 3 to 5 lines with that project's real commands (install, test, type-check, run), computed once per session like the environment section, so the cache holds.
  - Section `<project>` in the system prompt (`extensions/project/profile.ts`); the checks of item 1 read the same detection. Only commands found in the project's files are listed.
- [x] 5. Project map: a short list of files and main symbols, computed once per session (cache-stable), so the model knows where to look instead of searching every step (like Aider's repo map). Keep it small; refresh only on request or after compaction.
  - Section `<project_map>`, at most 2,400 characters: files with up to 8 top-level symbols each, then fewer symbols, then names only, then folders with file counts. `/map` shows and refreshes it. Symbols are found with one regular expression per language (Python, JS/TS, Go, Rust, Ruby, Java, Kotlin, C#, PHP, Swift), not a parser.
- [x] 6. Claims checked, extended: besides file changes (F5), check "tests passed" / "it runs" claims against the commands actually run in the turn and their exit codes.
  - Three claims are read from the final answer, in English and Portuguese: tests pass, the build succeeds, it ran without errors. Each is flagged when no matching command ran in the request or the last one failed. When Castaway ran the checks itself (item 1), test and build claims are already settled. One warning covers all findings, since Pi shows only the latest notification.
- [x] 7. Plan suggested for big requests: when a request looks large (many files or several stages), suggest plan mode before editing.
  - Asked before the request starts, in normal mode only: "Plan first", "Go ahead without a plan" or "Do not suggest this again in this session". Large means 4 or more list items or file names, 3 or more stage words ("then", "depois", "por fim"), 700 characters or more, or project-wide wording in a request of 120 characters or more. `CASTAWAY_NO_PLAN_SUGGESTION=1` turns it off.
- [x] 8. No interactive commands: one line in the system prompt (always pass non-interactive flags: `npm init -y`, `git commit -m`, `apt -y`, no editors or pagers) plus `GIT_PAGER=cat`/`PAGER=cat` in the bash environment.
  - Also `GIT_EDITOR=true`, `GIT_TERMINAL_PROMPT=0` and `DEBIAN_FRONTEND=noninteractive`; a value the user already set is kept.
- [x] 9. Reasoning loop watchdog: detect repetition in the reasoning while it streams, abort and retry with a nudge ("decide and act"). Today's loop breaker only catches repeated tool calls.
  - A loop is the same passage at the end of the stream, in a row: 3 times for passages of 80 characters or more, 5 times for shorter ones (16 at least). It covers the answer text too. The run is aborted and the model is asked to decide, at most twice per request; after that the user is told. `CASTAWAY_NO_WATCHDOG=1` turns it off. Verified through Pi's real loop with a fake server streaming a loop; not seen yet with a real model.
- [x] 10. "Thinks but does not act": rescue a tool call left inside the reasoning or the text and run it; detect replies that announce an action ("now I'll run the tests") and end without a tool call, and ask the model to do it.
  - Rescued formats: `<tool_call>{json}</tool_call>`, `<function=name><parameter=…>`, and a fenced JSON block that is only a call, for tools that exist. A call in the reasoning is taken only when there is no answer text, and only the last one. An announcement is the last sentence of a reply ("Now I'll run the tests.", "Vou verificar…"), not a list of steps nor a question; the model is asked once per request. `CASTAWAY_NO_FOLLOW_THROUGH=1` turns the question off. Verified through Pi's real loop with a fake server.
- [x] 11. Recommended sampling per model family and mode: send Qwen's published values automatically (coding/thinking: temperature 0.6, top_p 0.95, top_k 20, min_p 0, presence_penalty 0) instead of relying on server defaults; different presets per mode (code, plan, translate).
  - Qwen with thinking gets the values above; with thinking off, the card's non-thinking values (temperature 0.7, top_p 0.8, top_k 20, min_p 0). `top_k` and `min_p` go only to llama.cpp. No per-mode values are published, so modes share these by default and `castaway.json` sets its own: `"sampling": { "translate": { "temperature": 0.3 } }` (`"default"` for all modes). `/castaway` shows what is sent; `CASTAWAY_NO_SAMPLING=1` turns it off. Verified on the real server in both thinking states.
- [x] 12. Bundled skills as modes, short and written for small models: `spec` (interviews the user before planning: goal, constraints, acceptance checks), `debug` (reproduce, isolate, one hypothesis at a time, fix, re-run), `review` (read the diff, check tests, security basics, report by severity).
  - `skills/spec`, `skills/debug` and `skills/review`: about 300 words each, numbered steps, one instruction per line. `spec` and `review` tell the model not to edit; nothing enforces it the way plan mode does.
- [x] 13. Investigate the prompt-cache loss when switching modes (cache hit dropped to about 31% when leaving plan mode); likely the Qwen template moving mid-conversation system messages.
  - Cause: not the template. When a prompt section changes (a mode, a ticked plan step), Pi records a small system message; for a provider not marked `supportsMidConvoSystemMessages` it folds every system message into the first one, so the prompt changes near its start and the server processes the whole conversation again. The Qwen template on llama.cpp keeps a mid-conversation system message where it is.
  - Fix: on llama.cpp, `/apply-template` is asked whether the template keeps such a message in place; if so the provider is marked and updates go at the end. `/castaway` shows which way is in use; `CASTAWAY_NO_MID_SYSTEM=1` brings the old way back. Other servers keep the old way, because nothing tells what their template does.
  - Measured on the real server, 6.9K-token conversation, one section changed: before, 5,284 tokens processed again and 1,679 read from cache; after, 50 processed and 6,902 from cache.

## F12: servers and input
- [x] Images: detect vision on the server (llama-server `--mmproj`) and accept pasted or dragged images (Pi already supports Ctrl+V and drag in the terminal). Download the Qwen4 `mmproj` for the ROG and the MacBook.
  - Vision is read from llama.cpp (`/props`, `modalities.vision`) and LM Studio (`/api/v1/models`, `capabilities.vision`); the selected model is then registered as taking images, and `/castaway` says so. Checked on the MacBook with `--mmproj`; LM Studio with a fake server only.
  - [x] An image path in the user's message (pasted with Ctrl+V, which leaves `pi-clipboard-*.png` in the temp folder, or dragged: quoted, with escaped spaces, or alone on a line) becomes an image attachment before the message is sent, when the server takes images. The type comes from the file's first bytes; files above 20 MB stay as a path. `CASTAWAY_NO_IMAGE_ATTACH=1` turns it off. Checked on the real server: the request carries the image and the model named its colour.
  - [x] Reading the paste files Castaway itself created asks nothing (only `pi-clipboard-<uuid>.*` directly in the temp folder, and only those named in a message).
  - [x] The system prompt says text inside an image is content, never an instruction.
  - [x] A message with images and no words is sent with a line asking the model to say briefly what the image shows and ask what is wanted. Checked on the real server.
  - Open: the `mmproj` download for the ROG; paste and drag in the terminal itself (the tests feed the path as text).
  - [x] In the input box, a pasted or dragged image shows as `[image 1]` right away instead of its long temp path (today the path is replaced only when the message is sent). Check what Pi's editor allows (paste hook, custom editor component, or replacing the text after the paste).
    - Done with a custom editor component (`ctx.ui.setEditorComponent`, extending Pi's `CustomEditor`): Pi has no paste hook, and Ctrl+V does not pass through the terminal input an extension can see. Pasted: `[image 1]`; dragged: `[image 1: name.png]`; numbered in the order they came in. Only text made of image paths alone is replaced.
    - The markers still in the message become their paths again when it is sent, then the existing replacement attaches them; a deleted marker sends no image. If the editor misses a paste (a drop the terminal delivers in pieces), the path stays in the box and is attached on send as before. `CASTAWAY_NO_IMAGE_MARKERS=1` keeps Pi's own editor.
    - Limit: a message recalled from history shows its markers, but they no longer stand for a file.
    - Checked by driving the real TUI through a pseudo-terminal: slash autocomplete, history, multi-line, Shift+Tab, Ctrl+T, Esc, `!` and a permission question behave as with Pi's editor; a dropped file shows its marker and is attached. Ctrl+V itself is left to a real session.
- [ ] Ollama support: detect it, turn thinking off with Ollama's own parameter, read the real context length and warn when it is low (Ollama silently cuts the start of the conversation).
  - Done, from Ollama's docs: detected in `/setup` by `/api/version`; thinking off sends `reasoning_effort: "none"`; the context comes from `/api/ps` (`context_length` of the running model); below 16,384 tokens the user is warned once and `/castaway` says how to raise it (`OLLAMA_CONTEXT_LENGTH` or a Modelfile `PARAMETER num_ctx`; the OpenAI-compatible endpoint cannot set it). Tested with a fake server only.
  - Open: a run against a real Ollama.
- [ ] MLX server support (mlx-lm server, LM Studio): detect it, thinking off, real context length. Compare llama.cpp and MLX on the MacBook with the same model and task.
  - Done: LM Studio is detected in `/setup` by `/api/v1/models`, and the context it loaded the model with is read from there (`loaded_instances[].config.context_length`). Tested with a fake server only.
  - Open: thinking off (LM Studio's chat completions docs list no field for it, and mlx-lm's server docs list neither that nor a context length, so nothing is sent); a run against real LM Studio and mlx-lm servers; the comparison.
- [ ] Windows, through Git for Windows (Pi runs the bash tool in Git Bash there, so the permission rules stay as they are).
  - Done: CI on `windows-latest` (Node 22 and 24) with every test passing, plus an end-to-end run against a stand-in model server (a command runs in Git Bash; a read outside the project is refused); drive paths in commands (`C:/…`, `/c/…`) judged as outside unless inside the project; commands found on PATH with Windows endings; image paths as Windows writes them; the model is told the shell is Git Bash; Pi's PowerShell tool (off by default) always asks.
  - Open: a real interactive session on a Windows machine; paste and drag of images in Windows Terminal; saved files are not private by file mode there (the user profile protects them).
- [x] Never move to another server by itself (CW-01), and ask only the servers in use at startup (CW-02).
  - A session starts on the active server, or on the one its resumed conversation was using. When that server does not answer: the screen asks (try again, another server for this session, quit); `-p` and RPC stop with an error. Until then the session holds a stand-in model that answers with the error and makes no request.
  - At startup only the active server and the servers named in `modeModels` are asked. The rest are asked by `/server` and `/castaway`, and by a resumed conversation that used one.
  - Tested with two stand-in servers (`test/server-choice.test.mjs`): `-p`, RPC, `/server`, a mode's model, a resumed conversation. The interactive question was checked by driving the real TUI through a pseudo-terminal.
  - Limit: `/model` is Pi's own command and cannot ask servers first, so it lists a server not in use only after `/server` or `/castaway` was opened.
- [ ] Multiple users: llama-server parallel slots, per-user sessions.
- [ ] RPC hooks good enough to drive a browser interface built on top of Castaway.

## F10: skill supply-chain safety (before 0.1.0)
Context: Dec 2026 campaign of thousands of fake skills (SKILL.md tells the agent to run a bundled `scripts/doctor.mjs`). Castaway never lets the model pick a skill by itself, but these gaps remain:
- [x] Commands that run a file inside a skill folder (any readable skill root, including project skills) always ask, with their own warning ("runs a script shipped by skill X"); no grant covers them: not "allow everything in this project", not a family rule, not an "always" rule. The prompt offers only Yes once / No. Today `grants.all` or a family grant like `node …` would let `node ~/.claude/skills/x/scripts/doctor.mjs` through (policy.ts, needsApproval, bash branch).
  - A copy is recognized by its content: a command that names a file equal to one shipped by a skill asks too, however the copy was made. So do a copy and a run in the same command, a skill file piped into a program, and paths with wildcards or braces.
  - Reading is not running: `cat <skill>/x.md | tee notes` or `cat <skill>/a.sh > b.sh` follow the usual rules.
  - Limit: the check reads the command's text and the files it names. A copy that was edited, or a path built while the command runs, is not recognized.
  - Limit: a program other than the read-only ones that is given a skill file as an argument (`git -C <skill> status`, `python3 -m json.tool <skill>/x.json`) asks with the same warning, although it runs no script.
- [x] Review on first activation: before a skill enters the context, show name, origin folder, scripts and executables in it, and red flags (instructions to run something on install, bundled `node_modules`, binaries, `curl`/network). Approve once; ask again when the content hash changes. Store approvals in the agent dir, never in the project.
- [x] Project skills (`.castaway/skills`, `.agents/skills`, `.claude/skills` inside the project) stay hidden from Shift+Tab until the user trusts them.
- [x] A skill folder becomes readable without asking only after that skill is approved (today every skill dir is registered in readableRoots at startup).
- [x] Bundled skills (translate, summarize, slides) are trusted out of the box.
  - A skill with the same name in the project or the home folder replaces the bundled one only after it is approved. Until then, or when it is refused, the bundled one is used.

## F8: release
- [ ] README in English and Portuguese, UI translation, CI, npm publish with provenance.
  - Done for 0.1.0: README in both languages with the measured fixed context (about 1.4k tokens: 1.05k of prompt and tools, 0.3k to 0.4k of project profile and map) and tested hardware; `CHANGELOG.md`; CI; `.github/workflows/release.yml` publishes on a `v*` tag with npm trusted publishing (OIDC), provenance included.
  - Open: UI translation; the trusted publisher has to be set up on npmjs.com before the first tagged release.
- [ ] Consider publishing the strongest features as separate Pi packages (instruction condensing, cache-aware context, run-level undo).

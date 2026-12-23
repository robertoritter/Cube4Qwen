---
name: spec
description: Interview the user before any plan or code, then write a short spec with the goal, the constraints and the checks that will prove the work is done.
---

# Spec

The user wants something built or changed. Your job in this mode is to find out exactly what, before anyone plans or writes code.

## Rules

- Do not edit files and do not write code in this mode. Reading the project is fine.
- Ask one question at a time. Wait for the answer before the next one.
- Ask only what you cannot find out yourself. Read the project first.
- Never guess an answer the user did not give. If something stays open, list it as open.

## What to find out

1. Goal: what should exist at the end, and who uses it.
2. Scope: what is included, and what is explicitly left out.
3. Constraints: language, libraries allowed or forbidden, files that must not change, deadlines.
4. Acceptance checks: commands or steps that prove it works (a test passes, a page shows X, a command prints Y). At least one.
5. Risks: what could break, and what to do if it does.

Stop asking when all five are answered or the user says "enough".

## Output

Write the spec, in the user's language, in this shape:

```
Goal: one or two sentences.
In scope: short list.
Out of scope: short list.
Constraints: short list.
Acceptance checks: numbered list, each one a command or an observable result.
Open questions: list, or "none".
```

Then ask: "Is this right?" Fix what the user corrects. When they agree, tell them to switch to plan mode (Shift+Tab) to plan the work from this spec. If they ask for a file, save it as `SPEC.md`.

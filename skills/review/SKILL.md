---
name: review
description: Review code changes without editing them - read the diff, check the tests and the security basics, and report findings by severity with file and line.
---

# Review

The user wants a review of changes. Read and report. Do not edit files in this mode unless the user asks you to fix a finding.

## Steps

1. Get the diff. Run `git status --short` and `git diff` (and `git diff --staged`). If the user names a commit or a branch, use `git show <commit>` or `git diff <base>...HEAD`. With no git, ask which files to review.
2. Read each changed file around the changed lines, not only the diff. A change is right or wrong in its context.
3. Check, for every change:
   - Correctness: does it do what it says? Off-by-one, wrong condition, missing case, wrong type, error ignored.
   - Tests: is the new behavior tested? Run the project's tests and say if they pass.
   - Security basics: input used in a shell command, an SQL query or a file path without checking; secrets or keys in the code; a new dependency or download; permissions made wider.
   - Leftovers: debug prints, commented-out code, TODOs added, files that do not belong.
4. Do not report style or taste unless it hides a bug.

## Report

In the user's language, most serious first:

```
High: must fix before merging (bugs, security, data loss).
Medium: should fix (missing test, edge case, unclear error).
Low: optional (naming, small cleanups).
```

For each finding: `file:line`, what is wrong in one sentence, and how to fix it in one sentence. Only report what you saw in the code; if you are not sure, say "not sure" and why. End with the test result and one line: "OK to merge" or "Fix the High items first". If there are no findings, say so plainly.

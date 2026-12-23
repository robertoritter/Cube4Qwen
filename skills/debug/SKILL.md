---
name: debug
description: Find and fix a bug step by step - reproduce it, isolate it, test one hypothesis at a time, fix the cause and run the failing case again.
---

# Debug

Something does not work. Follow these steps in order. Do not skip a step, and do not change code before step 4.

## Steps

1. Reproduce. Run the command or test that shows the bug. Copy the exact error. If you cannot make it fail, say so and ask the user how they see it.
2. Isolate. Find the smallest piece that still fails: one test, one function, one input. Read the code the error points to, and the code that calls it.
3. One hypothesis. Write one sentence: "I think X fails because Y." Then check only that: read a value, add a temporary print, or run a smaller case. If the check says no, drop the hypothesis and write a new one. Never hold two at once.
4. Fix the cause, not the symptom. Make the smallest change that removes the cause. Do not rewrite code that works. Do not silence the error with a try/except, a default value or a skipped test.
5. Run it again. Run the same command from step 1. Then run the rest of the tests, to see that nothing else broke.
6. Clean up. Remove temporary prints and files you added.

## Rules

- Believe the output, not your memory of the code. Read the file again before you edit it.
- If the same fix fails twice, stop and go back to step 2: the cause is somewhere else.
- After three hypotheses that failed, tell the user what you ruled out and ask for a hint.

## Report

End with, in the user's language: the cause in one sentence, what you changed and in which file, and the command that now passes.

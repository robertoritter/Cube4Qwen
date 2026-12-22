---
name: translate
description: Translate files or text between languages, keeping a project glossary of fixed terms consistent across every file.
---

# Translate

The user asks for a translation of text or files. Translate meaning, not word by word.

## Glossary

1. Before translating, read `.cube4qwen/glossary.md` in the project root if it exists. Each line is `source term = translated term`. Always use those translations.
2. When you choose a translation for a recurring name or term that is not in the glossary, add it there (create the file if needed). Keep one term per line, sorted.
3. Product names, code, commands, file paths and URLs are never translated.

## Files

- Write the translation to a new file next to the original, with the language code before the extension (`guide.md` → `guide.pt-BR.md`), unless the user names another target.
- Keep the structure exactly: headings, lists, tables, links, Markdown and code blocks. Translate comments in code only if the user asks.
- For long files, translate section by section with edit or write, then read the result once to check nothing was skipped.

## Style

- Match the tone of the original (formal, casual, technical).
- If a sentence is ambiguous, pick the most likely reading and list the doubtful spots at the end of your reply.

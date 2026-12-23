// Tells a large request from a small one, to suggest plan mode before any edit.
// Errs toward silence: a wrong suggestion interrupts the user.

const SCOPE =
  /\b(entire|whole|all (the )?files|every file|across the (project|codebase|repo)|from scratch|refactor|migrate|rewrite|redesign|todo o projeto|projeto inteiro|todos os arquivos|do zero|refator[ae]r?|migr[ae]r?|reescrev[ae]r?)\b/i;
const STAGE = /\b(then|after that|afterwards|finally|and also|next,|depois|em seguida|por fim|por último|além disso)\b/gi;
const FILE = /(?<![\w/.:-])(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.[A-Za-z]\w{0,7}(?![\w/-])/g;

/** True when the request names many files, lists several steps or stages, or is long. */
export function looksLarge(prompt: string): boolean {
  const text = prompt.trim();
  if (text.startsWith("/") || text.startsWith("!")) return false;
  if (text.length >= 700) return true;
  const items = text.split("\n").filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(line)).length;
  if (items >= 4) return true;
  if (new Set(text.match(FILE) ?? []).size >= 4) return true;
  if ((text.match(STAGE) ?? []).length >= 3) return true;
  return text.length >= 120 && SCOPE.test(text);
}

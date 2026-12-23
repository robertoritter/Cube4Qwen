// Checks that what the model says it changed really changed. Pure functions: no Pi imports.

/** Lines added and removed between two versions, counted by content (moved lines count as none). */
export function lineDelta(before: string, after: string): { added: number; removed: number } {
  const lines = (text: string): string[] => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));
  const counts = new Map<string, number>();
  for (const line of lines(before)) counts.set(line, (counts.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of lines(after)) {
    const left = counts.get(line) ?? 0;
    if (left > 0) counts.set(line, left - 1);
    else added++;
  }
  let removed = 0;
  for (const left of counts.values()) removed += left;
  return { added, removed };
}

/** The sentence added to an edit or write result. `undefined` content means the file does not exist. */
export function changeNote(tool: "edit" | "write", before: string | undefined, after: string | undefined): string {
  if (after === undefined) return "Warning: the file does not exist after this call.";
  if (before === undefined) {
    const lines = lineDelta("", after).added;
    return `Created: ${lines} ${lines === 1 ? "line" : "lines"}.`;
  }
  if (before === after) {
    return tool === "write"
      ? "Nothing changed: the file already had exactly this content."
      : "Nothing changed: the file is identical to before this call.";
  }
  const { added, removed } = lineDelta(before, after);
  return `${tool === "write" ? "Overwrote" : "Changed"}: +${added} -${removed} lines.`;
}

const CLAIM =
  /\b(created|added|updated|modified|changed|edited|wrote|written|rewrote|rewritten|fixed|implemented|refactored|renamed|patched|criei|criad[oa]|adicionei|adicionad[oa]|atualizei|atualizad[oa]|modifiquei|modificad[oa]|alterei|alterad[oa]|editei|editad[oa]|escrevi|reescrevi|corrigi|corrigid[oa]|implementei|implementad[oa]|refatorei|renomeei)\b/i;

/** Words that turn a sentence into a plan, a condition, a denial or a question. */
const NOT_A_CLAIM =
  /\b(not|never|nothing|no|without|would|should|could|can|will|going to|need|needs|if|already|não|nao|nunca|nada|sem|vou|irei|preciso|precisa|se|caso|já)\b|n't|\?/i;

const FILE = /(?<![\w/.:-])((?:\.{1,2}\/)?(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.[A-Za-z]\w{0,7})(?![\w/-])/g;

/** Not file names, although they look like one. */
const NOT_A_FILE = /^(e\.g|i\.e|etc|vs|p\.ex|ex)$/i;

/**
 * Files the text says were changed: named in a sentence with a past-tense change verb.
 * Code blocks and sentences that plan, deny or ask are skipped, so this errs toward silence.
 */
export function claimedFiles(text: string): string[] {
  const prose = text.replace(/```[\s\S]*?(```|$)/g, "\n");
  const found: string[] = [];
  for (const sentence of prose.split(/\n|(?<=[.!?])\s+/)) {
    if (!CLAIM.test(sentence) || NOT_A_CLAIM.test(sentence)) continue;
    for (const match of sentence.matchAll(FILE)) {
      const name = (match[1] ?? "").replace(/\.$/, "");
      if (NOT_A_FILE.test(name) || /^\d/.test(name.split("/").at(-1) ?? "") || found.includes(name)) continue;
      found.push(name);
    }
  }
  return found;
}

/** The claimed files that are not among the changed ones (paths compared by their ending). */
export function unchangedClaims(claims: string[], changed: string[]): string[] {
  const norm = (path: string): string => path.replace(/\\/g, "/").replace(/^\.\//, "");
  const done = changed.map(norm);
  return claims.filter((claim) => {
    const c = norm(claim);
    return !done.some((path) => path === c || path.endsWith(`/${c}`));
  });
}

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

/** The text without code blocks and without quoted passages: a quoted sentence is talked about, not stated. */
function proseOf(text: string): string {
  return text.replace(/```[\s\S]*?(```|$)/g, "\n").replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, " ");
}

/**
 * Files the text says were changed: named in a sentence with a past-tense change verb.
 * Code blocks and sentences that plan, deny or ask are skipped, so this errs toward silence.
 */
export function claimedFiles(text: string): string[] {
  const prose = proseOf(text);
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

export type Outcome = "tests" | "build" | "run";

const OUTCOME_CLAIMS: Record<Outcome, RegExp> = {
  tests:
    /\b(all |the |unit )?tests? (now |all |still )?(pass(ed|es|ing)?|succeed(ed)?|are (all )?(passing|green))\b|\b(todos )?os testes (agora )?(passaram|passam|estão passando|passando)\b|\btestes? (passaram|passando|ok)\b/i,
  build:
    /\b(builds?|compiles?|compiled|built) (successfully|cleanly|without errors|with no errors|fine)\b|\bbuild (passed|succeeded|is green)\b|\bcompil(a|ou|ando) (sem erros?|com sucesso)\b/i,
  run: /\b(runs|ran|executes|executed) (successfully|without errors|with no errors|correctly|fine)\b|\b(rodou|rodei|executou|executei)[^.]{0,40}(sem erros?|com sucesso|corretamente)\b/i,
};

/** Narrower than NOT_A_CLAIM: "without errors" and "no errors" are part of these claims. */
const NOT_AN_OUTCOME =
  /\b(not|never|would|should|could|must|will|going to|need|needs|expect(ed)?|if|whether|make sure|to (check|see|verify|confirm)|não|nao|nunca|vou|irei|preciso|precisa|deve|devem|deveria|deveriam|se|caso|para (ver|verificar|conferir))\b|n't|\?/i;

/** Commands that can back each claim. */
const BACKS: Record<Outcome, RegExp> = {
  tests: /\b(tests?|pytest|unittest|jest|vitest|mocha|rspec|check)\b/,
  build: /\b(build|tsc|typecheck|type-check|compile|make|cargo|javac|gcc|cc|clang|go\s+(build|vet)|webpack|vite)\b/,
  run: /./,
};

/** Outcomes the text states as fact ("all tests pass", "it builds without errors"). */
export function claimedOutcomes(text: string): Outcome[] {
  const prose = proseOf(text);
  const found: Outcome[] = [];
  for (const sentence of prose.split(/\n|(?<=[.!?])\s+/)) {
    if (NOT_AN_OUTCOME.test(sentence)) continue;
    for (const kind of ["tests", "build", "run"] as const) {
      if (OUTCOME_CLAIMS[kind].test(sentence) && !found.includes(kind)) found.push(kind);
    }
  }
  return found;
}

export interface RanCommand {
  command: string;
  failed: boolean;
}

const SAID: Record<Outcome, string> = { tests: "the tests pass", build: "the build succeeds", run: "it ran without errors" };

/** What is wrong with each claim, given the commands that ran in the request, in order. */
export function unbackedOutcomes(claims: Outcome[], ran: RanCommand[]): string[] {
  const problems: string[] = [];
  for (const kind of claims) {
    const backing = ran.filter((r) => BACKS[kind].test(r.command));
    const last = backing.at(-1);
    if (!last) {
      const what = kind === "run" ? "no command ran" : `no ${kind === "tests" ? "test" : "build"} command ran`;
      problems.push(`says ${SAID[kind]}, but ${what} in this request`);
    } else if (last.failed) {
      problems.push(`says ${SAID[kind]}, but the last such command failed: ${last.command.length > 80 ? `${last.command.slice(0, 77)}…` : last.command}`);
    }
  }
  return problems;
}

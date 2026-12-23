import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allModes, hasPlan, modeName, modeSection, nextMode, planBlocks } from "../extensions/modes/modes.ts";
import { findSkills, parseSkill } from "../extensions/modes/skills.ts";
import { looksLarge } from "../extensions/modes/large.ts";

test("frontmatter: plain, quoted and folded values", () => {
  const a = parseSkill("---\nname: slides\ndescription: \"Make HTML slides\"\n---\n# Slides\nDo it.\n");
  assert.deepEqual(a, { name: "slides", description: "Make HTML slides", body: "# Slides\nDo it." });
  const b = parseSkill("---\nname: t\ndescription: >\n  Translate text,\n  keeping the glossary.\nlicense: MIT\n---\nBody");
  assert.equal(b.description, "Translate text, keeping the glossary.");
  assert.equal(parseSkill("no frontmatter").name, undefined);
});

test("skills: project first, no description means skipped, duplicates keep the first", () => {
  const base = mkdtempSync(join(tmpdir(), "c4q-skills-"));
  try {
    const mk = (/** @type {string} */ dir, /** @type {string} */ name, /** @type {string} */ fm) => {
      mkdirSync(join(base, dir, name), { recursive: true });
      writeFileSync(join(base, dir, name, "SKILL.md"), fm);
    };
    mk("project", "review", "---\nname: review\ndescription: project review\n---\nP");
    mk("user", "review", "---\nname: review\ndescription: user review\n---\nU");
    mk("user", "broken", "---\nname: broken\n---\nX");
    mk("user", "slides", "---\ndescription: slides\n---\nS");
    const skills = findSkills([join(base, "project"), join(base, "missing"), join(base, "user")]);
    assert.deepEqual(skills.map((s) => [s.name, s.description]), [["review", "project review"], ["slides", "slides"]]);
    // The skill it hides is kept, to be used while the first one is not trusted.
    assert.equal(skills[0]?.next?.description, "user review");
    assert.equal(skills[0]?.next?.next, undefined);
    assert.equal(skills[1]?.next, undefined);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("cycle: normal → plan → skills → normal", () => {
  const skill = { name: "slides", description: "d", dir: "/s", body: "B" };
  const modes = allModes([skill]);
  let m = modes[0];
  const names = [];
  for (let i = 0; i < 4; i++) {
    // @ts-ignore
    m = nextMode(modes, m);
    // @ts-ignore
    names.push(modeName(m));
  }
  assert.deepEqual(names, ["plan", "slides", "normal", "plan"]);
  assert.equal(modeSection({ kind: "normal" }), undefined);
  assert.match(modeSection({ kind: "skill", skill }) ?? "", /"slides" mode[\s\S]*\/s[\s\S]*B$/);
});

test("plan mode blocks changes but allows reading and tests", () => {
  assert.ok(planBlocks("edit", {}, "/p"));
  assert.ok(planBlocks("write", {}, "/p"));
  assert.ok(planBlocks("bash", { command: "rm -rf x" }, "/p"));
  assert.equal(planBlocks("bash", { command: "ls -la | head" }, "/p"), undefined);
  assert.equal(planBlocks("read", { path: "a" }, "/p"), undefined);
});

test("plan detection", () => {
  assert.equal(hasPlan("Some intro\n\nPlan:\n1. Do x"), true);
  assert.equal(hasPlan("**Plano:**\n1. x"), true);
  assert.equal(hasPlan("The plan is simple."), false);
});

test("bundled skills parse and come with descriptions", () => {
  const skills = findSkills([fileURLToPath(new URL("../skills", import.meta.url))]);
  assert.deepEqual(skills.map((s) => s.name).sort(), ["debug", "review", "slides", "spec", "summarize", "translate"]);
  for (const s of skills) assert.ok(s.description.length > 20 && s.body.length > 100, s.name);
});

import { doneMarkers, extractSteps, markDone, planSection, planWidget } from "../extensions/modes/plan.ts";

test("plan steps are read from the reply and ticked by [done N]", () => {
  const reply = ["Intro", "", "Plan:", "1. **soma.py**: add divide", "2. test_soma.py: add TestDivide", "   - normal case", "3. Run the tests", "", "Confirm?"].join("\n");
  const steps = extractSteps(reply);
  assert.deepEqual(steps.map((s) => s.text), ["soma.py: add divide", "test_soma.py: add TestDivide", "Run the tests"]);
  assert.deepEqual(doneMarkers("ok [done 1]\n[DONE 3]"), [1, 3]);
  assert.equal(markDone(steps, [1, 3, 9]), true);
  assert.equal(markDone(steps, [1]), false);
  assert.match(planSection(steps), /1\. \(done\) soma\.py[\s\S]*2\. test_soma/);
  const w = planWidget(steps);
  assert.equal(w[0], "Plan 2/3");
  assert.match(w[2] ?? "", /▸ 2\./);
  markDone(steps, [2]);
  assert.equal(planWidget(steps)[0], "Plan 3/3 complete");
  assert.deepEqual(extractSteps("no plan here\n1. x"), []);
});

test("plan steps survive code blocks and indented details", () => {
  const reply = ["Plano:", "", "1. **soma.py**: adicionar a função:", "  ```python", "  def potencia(a, b):", "      return a ** b", "  ```", "", "2. test_soma.py: TestPotencia", "", "3. Verificação: rodar os testes", "", "Confirma?"].join("\n");
  assert.deepEqual(extractSteps(reply).map((s) => s.text), ["soma.py: adicionar a função:", "test_soma.py: TestPotencia", "Verificação: rodar os testes"]);
});

test("plan mode allows absolute paths inside the project", () => {
  const root = process.cwd();
  assert.equal(planBlocks("bash", { command: `ls -la ${root}` }, root), undefined);
  assert.ok(planBlocks("bash", { command: "ls -la /etc" }, root));
});

import { plainText } from "../extensions/modes/plan.ts";

test("plan text: bold and code marks removed, power operator kept", () => {
  assert.equal(plainText("`soma.py`: retornar `a ** b`, **após** divide"), "soma.py: retornar a ** b, após divide");
});

test("plan text: bold around inline code", () => {
  assert.equal(plainText("**Novo arquivo `rotas/csv_export.py`**: função `a ** b`"), "Novo arquivo rotas/csv_export.py: função a ** b");
});

test("large requests: many files, several steps or stages, long text, project-wide scope", () => {
  for (const text of [
    "Do this:\n1. add the model\n2. add the route\n3. add the tests\n4. update the docs",
    "Update soma.py, rotas/csv_export.py, test_soma.py and docs/uso.md to use the new name.",
    "Crie o modelo, depois a rota, em seguida os testes e por fim a documentação.",
    "Refatore o projeto inteiro para separar as rotas da lógica de negócio, mantendo os testes passando e sem mudar a API pública.",
    "x ".repeat(400),
  ]) assert.equal(looksLarge(text), true, text.slice(0, 60));
  for (const text of [
    "fix the typo in README.md",
    "Adicione um comentário na primeira linha de soma.py.",
    "refactor soma()",
    "/mode plan",
    "!ls -la a.py b.py c.py d.py",
    "Why does test_soma.py fail? Then tell me what to change.",
  ]) assert.equal(looksLarge(text), false, text);
});

test("a model that stops with plan steps open is told which ones", async () => {
  const { openStepsReminder } = await import("../extensions/modes/plan.ts");
  const step = (/** @type {boolean} */ done) => ({ text: "x", done });
  assert.equal(openStepsReminder([step(true), step(true)]), undefined);
  assert.match(openStepsReminder([step(true), step(false)]) ?? "", /^Step 2 of the plan is not marked as done\..*call plan_step/);
  assert.match(openStepsReminder([step(false), step(true), step(false)]) ?? "", /^Steps 1, 3 of the plan are not marked/);
});

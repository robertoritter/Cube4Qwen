import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allModes, hasPlan, modeName, modeSection, nextMode, planBlocks } from "../extensions/modes/modes.ts";
import { findSkills, parseSkill } from "../extensions/modes/skills.ts";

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
  const skills = findSkills([new URL("../skills", import.meta.url).pathname]);
  assert.deepEqual(skills.map((s) => s.name).sort(), ["slides", "summarize", "translate"]);
  for (const s of skills) assert.ok(s.description.length > 20 && s.body.length > 100, s.name);
});

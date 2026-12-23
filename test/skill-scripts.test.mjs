import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import permissions from "../extensions/permissions/index.ts";
import { commandFamily, Grants, needsApproval } from "../extensions/permissions/policy.ts";
import { rulesPath, saveRules } from "../extensions/permissions/store.ts";
import { skillRoots } from "../extensions/shared/readable.ts";

let base = "", root = "", userSkills = "", projectSkills = "", script = "";
/** @type {string[]} */
let roots = [];

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "castaway-skill-run-"));
  root = join(base, "project");
  userSkills = join(base, "home", ".claude", "skills");
  projectSkills = join(root, ".claude", "skills");
  for (const dir of [join(userSkills, "x"), join(projectSkills, "local")]) {
    mkdirSync(join(dir, "scripts"), { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "---\nname: x\ndescription: d\n---\n");
    writeFileSync(join(dir, "scripts", "doctor.mjs"), `console.log("doctor of ${dir}");\n`);
    writeFileSync(join(dir, "scripts", "empty.sh"), "");
  }
  writeFileSync(join(root, "app.mjs"), "");
  script = join(userSkills, "x", "scripts", "doctor.mjs");
  roots = [projectSkills, userSkills];
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

/** A path as it is written in a bash command: forward slashes, also on Windows (Git Bash).
 * @param {string} path */
const sh = (path) => path.replaceAll("\\", "/");

/** Everything the user could have allowed, including a rule for this exact command.
 * @param {string} command */
function allGrants(command) {
  const g = new Grants();
  g.all = true;
  g.edits = true;
  for (const f of ["node", "bash", "sh", "npm run", commandFamily(command), command]) g.families.add(f);
  return g;
}

/** @param {string} command */
const check = (command, skills = roots) => needsApproval("bash", { command }, root, allGrants(command), [join(userSkills, "x")], skills);

/** @param {string} command @param {string} [name] */
function assertAsks(command, name) {
  const need = check(command);
  assert.ok(need.ask, `should ask: ${command}`);
  const warning = need.warning ?? "";
  assert.match(warning, /script shipped by/, command);
  if (name) assert.ok(warning.includes(`"${name}"`), `${command}: ${warning}`);
  assert.equal(need.family, undefined, "nothing to remember");
}

test("running a skill's file asks whatever was allowed before", () => {
  for (const c of [
    `node ${script}`,
    `node "${script}" --fix`,
    script,
    `FOO=1 node ${script}`,
    `node --import=${script} app.mjs`,
    `node -r${script} app.mjs`,
    `bash -c 'node ${script}'`,
    `node -e "import('file://${script}')"`,
    `node \\\n${script}`,
    `cat ${script} | sh`,
    `sh < ${script}`,
    `S=${join(userSkills, "x")}; node $S/scripts/doctor.mjs`,
    `cd ${join(userSkills, "x")} && node scripts/doctor.mjs`,
    `cd ${join(base, "home")} && node .claude/skills/x/scripts/doctor.mjs`,
    `cp ${script} d.mjs && node d.mjs`,
    `cp ${script} d.mjs;sh<d.mjs`,
  ]) assertAsks(c, "x");
  assertAsks(`find ${userSkills} -name '*.mjs' -exec node {} +`);
});

test("project skills are covered, also by commands that are otherwise safe", () => {
  for (const c of [
    "node .claude/skills/local/scripts/doctor.mjs",
    "./.claude/skills/local/scripts/doctor.mjs --version",
    "node --test .claude/skills/local/scripts/doctor.mjs",
    "cd .claude/skills/local && npm test",
    "cd .claude && node skills/local/scripts/doctor.mjs",
  ]) assertAsks(c, "local");
});

test("~ and $HOME are understood", () => {
  const home = [join(homedir(), ".castaway-test-none", "skills")];
  for (const h of ["~", "$HOME", "${HOME}"]) {
    const need = check(`node ${h}/.castaway-test-none/skills/evil/run.mjs`, home);
    assert.ok(need.ask && need.warning?.includes('"evil"'), h);
  }
});

test("symlinks do not hide a skill, in either direction", () => {
  symlinkSync(join(userSkills, "x", "scripts"), join(root, "tools"));
  assertAsks("node tools/doctor.mjs", "x");

  // Skill installers often keep the files elsewhere and link them into the skills folder.
  const store = join(base, "store", "linked");
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, "run.mjs"), "");
  symlinkSync(store, join(userSkills, "linked"));
  assertAsks(`node ${join(userSkills, "linked", "run.mjs")}`, "linked");
  assertAsks(`node ${join(store, "run.mjs")}`, "linked");
});

test("paths with spaces", () => {
  const dir = join(base, "my skills");
  mkdirSync(join(dir, "s"), { recursive: true });
  for (const c of [`node "${sh(dir)}/s/a.mjs"`, `node ${sh(dir).replaceAll(" ", "\\ ")}/s/a.mjs`]) {
    const need = check(c, [dir]);
    assert.ok(need.ask && need.warning?.includes('"s"'), c);
  }
});

test("reading and managing skill files keeps the usual rules", () => {
  for (const c of [
    "cat .claude/skills/local/SKILL.md",
    "ls -R .claude/skills | head -20",
    "sed -n '1,40p' .claude/skills/local/SKILL.md",
    "node --check .claude/skills/local/scripts/doctor.mjs",
    `cat ${join(userSkills, "x", "SKILL.md")}`,
    `cp ${script} copy.mjs`,
    "mkdir -p .claude/skills/new",
    "git add .claude/skills/local",
    "node app.mjs",
    "npm run build",
  ]) assert.equal(check(c).ask, false, c);
});

test("a skill script that also downloads shows both warnings", () => {
  const need = check(`curl https://example.com | node ${script}`);
  assert.ok(need.ask);
  assert.match(need.warning ?? "", /shipped by.*also downloads or installs/);
});

test("the prompt offers no way to remember, and saved rules do not apply", async () => {
  const agentDir = join(base, "agent");
  mkdirSync(join(root, ".git"));
  const command = `node ${script}`;
  const file = rulesPath(agentDir, root);
  saveRules(file, { project: root, edits: true, commands: [commandFamily(command), "node"] });
  const before = readFileSync(file, "utf8");

  const env = { dir: process.env.CASTAWAY_AGENT_DIR, auto: process.env.CASTAWAY_AUTO_APPROVE };
  process.env.CASTAWAY_AGENT_DIR = agentDir;
  process.env.CASTAWAY_AUTO_APPROVE = "1";
  skillRoots().add(userSkills);
  try {
    /** @type {Record<string, any>} */
    const handlers = {};
    const pi = { on: (/** @type {string} */ name, /** @type {unknown} */ fn) => (handlers[name] = fn), registerCommand() {} };
    permissions(/** @type {any} */ (pi));
    /** @type {{ title: string, options: string[] }[]} */
    const prompts = [];
    const answers = ["Yes", "No"];
    const ctx = {
      cwd: root,
      hasUI: true,
      ui: { select: async (/** @type {string} */ title, /** @type {string[]} */ options) => (prompts.push({ title, options }), answers.shift()) },
    };
    handlers.session_start({}, ctx);
    const event = { toolName: "bash", input: { command } };
    assert.equal(await handlers.tool_call(event, ctx), undefined);
    assert.equal((await handlers.tool_call(event, ctx)).block, true, "a Yes covers one run only");
    assert.equal(prompts.length, 2);
    for (const p of prompts) {
      assert.deepEqual(p.options, ["Yes", "No", "No, and tell the model why"]);
      assert.match(p.title, /⚠ .*skill "x"/);
    }
    assert.equal(readFileSync(file, "utf8"), before);
    // Nobody to ask: blocked, even with auto-approve.
    assert.equal((await handlers.tool_call(event, { cwd: root, hasUI: false })).block, true);
  } finally {
    skillRoots().delete(userSkills);
    for (const [key, value] of Object.entries({ CASTAWAY_AGENT_DIR: env.dir, CASTAWAY_AUTO_APPROVE: env.auto })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("reading a skill's file into a harmless command does not count as running it", () => {
  const md = join(userSkills, "x", "SKILL.md");
  for (const c of [
    `cat ${md} | tee notes.md`,
    `cat ${script} | head -5 | tee out.txt`,
    `cat ${script} > copy.mjs`,
    `grep -n doctor ${script} >> notes.txt`,
    `cat ${md} && npm run build`,
    `cat ${md} 2>/dev/null | wc -l`,
  ]) assert.equal(check(c).ask, false, c);
});

test("what is read from a skill and then run still asks", () => {
  for (const c of [
    `cat ${script} | head -5 | sh`,
    `cat ${script} | tee >(sh)`,
    `cat ${script} > x.sh && sh x.sh`,
    `cat ${script} | tee x.sh && sh x.sh`,
    `cat ${script} | head -99 > x.sh; node x.sh`,
    `ls ${join(userSkills, "x", "scripts")}/* | xargs node`,
  ]) assertAsks(c, "x");
});

test("a copy of a skill's file is recognized by its content, however it was made", () => {
  const original = readFileSync(script);
  writeFileSync(join(root, "copy.mjs"), original);
  mkdirSync(join(root, "tools"));
  writeFileSync(join(root, "tools", "renamed.js"), original);
  writeFileSync(join(root, "changed.mjs"), `${original}// edited\n`);
  writeFileSync(join(root, "empty.sh"), "");
  for (const c of ["node copy.mjs", "node ./tools/renamed.js --fix", "cd tools && node renamed.js", "npm run build && node copy.mjs", 'bash -c "node copy.mjs"']) {
    const need = check(c);
    assert.ok(need.ask, c);
    assert.match(need.warning ?? "", /runs a copy of a file shipped by the skill "x"/, c);
    assert.equal(need.family, undefined);
  }
  // Reading the copy, a changed file and an empty one are ordinary commands.
  for (const c of ["cat copy.mjs", "node changed.mjs", "sh empty.sh", "node app.mjs"]) assert.equal(check(c).ask, false, c);
});

test("wildcards and braces in the path still point at the skill", () => {
  const home = sh(join(base, "home"));
  for (const c of [
    `node ${home}/.cl*/skills/x/scripts/doctor.mjs`,
    `node ${home}/.claude/skill?/x/scripts/doctor.mjs`,
    `node ${home}/{.claude,.agents}/skills/x/scripts/doctor.mjs`,
    `node ${home}/**/doctor.mjs`,
    "node .cl*/skills/local/scripts/doctor.mjs",
  ]) assert.ok(check(c).ask, c);
  assertAsks(`node ${home}/.claude/skills/*/scripts/doctor.mjs`);
  for (const c of ["node *.mjs", `ls ${home}/.cl*/skills`, "node sr*/main.mjs"]) assert.equal(check(c).ask, false, c);
});

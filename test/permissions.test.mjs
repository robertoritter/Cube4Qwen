import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  commandFamily,
  stripCdIntoProject,
  downloadsOrInstalls,
  Grants,
  insideProject,
  isSafeCommand,
  copyFromReadable,
  needsApproval,
  stripCdToRoot,
} from "../extensions/permissions/policy.ts";

test("safe commands: read-only and tests, without chaining or outside paths", () => {
  for (const c of ["ls -la", "git diff src", "npm test", "npm run typecheck", "python3 -m unittest -v", ".venv/bin/pytest -q", "node --test test/a.test.mjs"]) {
    assert.ok(isSafeCommand(c), c);
  }
  for (const c of ["rm -rf build", "npm test && rm x", "cat a > b", "ls $(pwd)", "find . -delete", "cat ~/.ssh/id_rsa", "ls /etc", "cat ../secret", "git push", ""]) {
    assert.ok(!isSafeCommand(c), c);
  }
});

test("downloads and installs are detected", () => {
  for (const c of ["curl https://x", "npm install lodash", "pip install requests", "brew install fd", "git clone u", "npx create-app"]) {
    assert.ok(downloadsOrInstalls(c), c);
  }
  for (const c of ["npm test", "npx tsc --noEmit", "git status"]) assert.ok(!downloadsOrInstalls(c), c);
});

test("project confinement follows symlinks", () => {
  const root = mkdtempSync(join(tmpdir(), "c4q-root-"));
  const outside = mkdtempSync(join(tmpdir(), "c4q-out-"));
  try {
    mkdirSync(join(root, "src"));
    symlinkSync(outside, join(root, "link"));
    assert.ok(insideProject(root, "src/new.ts"));
    assert.ok(insideProject(root, join(root, "a.txt")));
    assert.ok(!insideProject(root, "../x"));
    assert.ok(!insideProject(root, "/etc/passwd"));
    assert.ok(!insideProject(root, "link/file.txt"));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("what needs approval", () => {
  const root = mkdtempSync(join(tmpdir(), "c4q-root-"));
  try {
    const g = new Grants();
    assert.equal(needsApproval("read", { path: "a.ts" }, root, g).ask, false);
    const outRead = needsApproval("read", { path: "/etc/hosts" }, root, g);
    assert.ok(outRead.ask && outRead.kind === "outside");

    const edit = needsApproval("edit", { path: "a.ts", edits: [{}, {}] }, root, g);
    assert.ok(edit.ask && edit.kind === "edit" && edit.title === "Edit a.ts (2 changes)");
    g.edits = true;
    assert.equal(needsApproval("write", { path: "b.ts", content: "" }, root, g).ask, false);
    const outWrite = needsApproval("write", { path: "/tmp/x", content: "" }, root, g);
    assert.ok(outWrite.ask && outWrite.kind === "outside", "the edit grant never covers outside paths");

    assert.equal(needsApproval("bash", { command: "npm test" }, root, g).ask, false);
    assert.ok(needsApproval("bash", { command: "make build" }, root, g).ask);
    g.families.add("make build");
    assert.equal(needsApproval("bash", { command: "make build -j4" }, root, g).ask, false);

    g.families.add("npm install");
    const install = needsApproval("bash", { command: "npm install x" }, root, g);
    assert.ok(install.ask && install.warning, "installs ask even after an 'always'");

    assert.equal(needsApproval("some_extension_tool", {}, root, g).ask, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a cd into the project root is ignored when judging a command", () => {
  const root = mkdtempSync(join(tmpdir(), "c4q-root-"));
  try {
    assert.equal(stripCdToRoot(`cd ${root} && python3 -m unittest -v`, root), "python3 -m unittest -v");
    assert.equal(stripCdToRoot(`cd "${root}" && cd . && ls`, root), "ls");
    assert.equal(stripCdToRoot("cd /tmp && ls", root), "cd /tmp && ls");
    assert.equal(needsApproval("bash", { command: `cd ${root} && python3 -m unittest test_soma -v` }, root, new Grants()).ask, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("command families", () => {
  assert.equal(commandFamily("python3 -m unittest test_soma -v"), "python3 -m unittest");
  assert.equal(commandFamily("npm run build -- --watch"), "npm run build");
  assert.equal(commandFamily("git commit -m x"), "git commit");
  assert.equal(commandFamily("make"), "make");
  assert.equal(commandFamily("rm -rf dist"), "rm");
  assert.equal(commandFamily("echo a > b"), "echo a > b");
});

test("'everything in this project' covers edits and commands, never downloads or outside paths", () => {
  const root = mkdtempSync(join(tmpdir(), "c4q-root-"));
  try {
    const g = new Grants();
    g.all = true;
    assert.equal(needsApproval("edit", { path: "a.ts", edits: [] }, root, g).ask, false);
    assert.equal(needsApproval("bash", { command: "make deploy" }, root, g).ask, false);
    assert.ok(needsApproval("bash", { command: "pip install x" }, root, g).ask);
    assert.ok(needsApproval("write", { path: "/tmp/x", content: "" }, root, g).ask);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pipes and chains of safe commands are safe; redirection and background jobs are not", () => {
  assert.equal(isSafeCommand("od -c soma.py | tail -5"), true);
  assert.equal(isSafeCommand("ls && python3 -m unittest -v"), true);
  assert.equal(isSafeCommand("cat a.py | sort | uniq"), true);
  assert.equal(isSafeCommand("cat a.py | sh"), false);
  assert.equal(isSafeCommand("ls; rm -rf x"), false);
  assert.equal(isSafeCommand("cat a > b"), false);
  assert.equal(isSafeCommand("ls & rm x"), false);
  assert.equal(isSafeCommand("echo $(rm x)"), false);
  assert.equal(isSafeCommand("cat /etc/passwd | head"), false);
});

test("a command that only matches itself is labeled as exact", () => {
  const need = needsApproval("bash", { command: "make a | tee log" }, "/tmp", new Grants());
  assert.ok(need.ask && need.exact);
  const need2 = needsApproval("bash", { command: "make build -j4" }, "/tmp", new Grants());
  assert.ok(need2.ask && !need2.exact);
});

test("quotes, harmless redirects and real risks", () => {
  assert.equal(isSafeCommand(`ls; rg -l "soma|subtrai" --type py -g '!soma.py' .`), true);
  assert.equal(isSafeCommand(`ls tests 2>/dev/null; rg -ln "soma"`), true);
  assert.equal(isSafeCommand("python3 -m unittest -v 2>&1 | tail -20"), true);
  assert.equal(isSafeCommand(`grep "a;b" x.py`), true);
  assert.equal(isSafeCommand(`echo "$(rm x)"`), false);
  assert.equal(isSafeCommand("echo 'unterminated"), false);
  assert.equal(isSafeCommand("cat x > /dev/nullx"), false);
  assert.equal(isSafeCommand("ls > out.txt"), false);
  assert.equal(isSafeCommand("find . -name x -delete"), false);
});

test("skill folders: reading is free, copying a template counts as an edit", () => {
  const base = mkdtempSync(join(tmpdir(), "c4q-skill-"));
  const root = join(base, "project");
  const skill = join(base, "skills", "slides");
  mkdirSync(root);
  mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, "template.html"), "x");
  try {
    const g = new Grants();
    const tpl = join(skill, "template.html");
    assert.ok(needsApproval("read", { path: tpl }, root, g).ask);
    assert.equal(needsApproval("read", { path: tpl }, root, g, [skill]).ask, false);
    assert.deepEqual(copyFromReadable(`cp "${tpl}" slides.html`, root, [skill]), { src: tpl, dest: "slides.html" });
    assert.equal(copyFromReadable(`cp "${tpl}" /tmp/x`, root, [skill]), undefined);
    assert.equal(copyFromReadable("cp /etc/passwd x", root, [skill]), undefined);
    const need = needsApproval("bash", { command: `cp "${tpl}" slides.html` }, root, g, [skill]);
    assert.ok(need.ask && need.kind === "edit");
    g.edits = true;
    assert.equal(needsApproval("bash", { command: `cp "${tpl}" slides.html` }, root, g, [skill]).ask, false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("the slides template has the placeholder exactly once", () => {
  const t = readFileSync(new URL("../skills/slides/template.html", import.meta.url), "utf8");
  assert.equal(t.split("<!-- SLIDES -->").length, 2);
  assert.equal(t.split('<html lang="en">').length, 2);
});

test("cd into a project folder and syntax checks are safe", () => {
  assert.equal(isSafeCommand("cd calculadora-graficos && node --check app.js && echo SYNTAX_OK"), true);
  assert.equal(isSafeCommand("python3 -m py_compile soma.py"), true);
  assert.equal(isSafeCommand("bash -n run.sh"), true);
  assert.equal(isSafeCommand("cd /tmp && ls"), false);
  assert.equal(isSafeCommand("cd .. && ls"), false);
  assert.equal(isSafeCommand("cd src && rm -rf x"), false);
  assert.equal(isSafeCommand("node app.js"), false);
});

import { loadRules, rulesPath, saveRules } from "../extensions/permissions/store.ts";

test("project rules live in the agent dir, keyed by project, and survive a reload", () => {
  const base = mkdtempSync(join(tmpdir(), "c4q-rules-"));
  try {
    const project = join(base, "proj");
    mkdirSync(project);
    const file = rulesPath(join(base, "agent"), project);
    assert.ok(file.startsWith(join(base, "agent", "projects")));
    assert.notEqual(file, rulesPath(join(base, "agent"), join(base, "other")));
    assert.deepEqual(loadRules(file, project).commands, []);
    saveRules(file, { project, edits: true, commands: ["node -e", "python3 -m unittest", "node -e"] });
    const back = loadRules(file, project);
    assert.equal(back.edits, true);
    assert.deepEqual(back.commands, ["node -e", "python3 -m unittest"]);
    writeFileSync(file, "{broken");
    assert.deepEqual(loadRules(file, project), { project, edits: false, commands: [] });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("node -e is its own kind of command", () => {
  assert.equal(commandFamily(`node -e "console.log(1)"`), "node -e");
});

test("version checks are safe", () => {
  assert.equal(isSafeCommand("ls -la && pwd && python3 --version"), true);
  assert.equal(isSafeCommand("node --version"), true);
  assert.equal(isSafeCommand("npm version patch"), false);
});

test("cd into a project folder is dropped; multi-line python3 -c is its own kind", () => {
  const root = process.cwd();
  assert.equal(stripCdIntoProject(`cd ${root}/test && ls`, root), "ls");
  assert.equal(stripCdIntoProject("cd /tmp && ls", root), "cd /tmp && ls");
  const cmd = `cd ${root}/test && python3 -c "\nfrom x import y\nprint(y)\n"`;
  const need = needsApproval("bash", { command: cmd }, root, new Grants());
  assert.ok(need.ask && need.family === "python3 -c" && !need.exact);
  assert.equal(commandFamily("echo a > b"), "echo a > b");
});

test("$'...' quoting is not a substitution", () => {
  assert.equal(isSafeCommand("grep -c $'\\r' rotas/x.py; cat rotas/x.py"), true);
  assert.equal(isSafeCommand("echo $(id)"), false);
  assert.equal(isSafeCommand("echo $HOME"), false);
});

import { homedir } from "node:os";
import { isAbsolute, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { toolPath } from "../extensions/permissions/policy.ts";

test("~ and file:// paths are judged as the place Pi's tools open", () => {
  assert.equal(toolPath("~"), homedir());
  assert.equal(toolPath("~/.ssh/id_rsa"), join(homedir(), ".ssh", "id_rsa"));
  // A file URL needs a drive on Windows; without one it is malformed there.
  if (process.platform !== "win32") assert.equal(toolPath("file:///etc/hosts"), "/etc/hosts");
  assert.equal(toolPath("src/~/a.ts"), "src/~/a.ts");
  assert.equal(toolPath("~user/a"), "~user/a");

  const root = mkdtempSync(join(tmpdir(), "c4q-root-"));
  try {
    const all = new Grants();
    all.all = true;
    all.edits = true;
    for (const path of ["~/.ssh/id_rsa", "~", "file:///etc/hosts", "file://%zz"]) {
      for (const tool of ["read", "grep", "find", "ls", "edit", "write"]) {
        const need = needsApproval(tool, { path, edits: [] }, root, all);
        assert.ok(need.ask && need.kind === "outside", `${tool} ${path}`);
        assert.ok(need.title.includes(path), "the title shows the path as the model wrote it");
      }
    }
    const inside = pathToFileURL(join(root, "a.ts")).href;
    assert.equal(needsApproval("read", { path: inside }, root, new Grants()).ask, false);
    const edit = needsApproval("write", { path: inside }, root, new Grants());
    assert.ok(edit.ask && edit.kind === "edit");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  // A project under the home folder may be named through ~.
  const rel = relative(homedir(), process.cwd());
  if (!rel.startsWith("..") && !isAbsolute(rel)) {
    assert.equal(needsApproval("read", { path: `~/${rel.replaceAll("\\", "/")}/package.json` }, process.cwd(), new Grants()).ask, false);
  }
});

test("copying a skill's file never reaches outside the project through ~ or a variable", () => {
  const base = mkdtempSync(join(tmpdir(), "c4q-skill-"));
  const root = join(base, "project");
  const skill = join(base, "skills", "slides");
  mkdirSync(root);
  mkdirSync(skill, { recursive: true });
  const tpl = join(skill, "template.html");
  writeFileSync(tpl, "x");
  try {
    const g = new Grants();
    g.edits = true;
    for (const dest of ["~/.zshrc", "$HOME/.zshrc", "${HOME}/.zshrc", "`pwd`/../x", "~"]) {
      const command = `cp ${tpl} ${dest}`;
      assert.equal(copyFromReadable(command, root, [skill]), undefined, command);
      assert.ok(needsApproval("bash", { command }, root, g, [skill]).ask, command);
    }
    assert.equal(needsApproval("bash", { command: `cp ${tpl} out.html` }, root, g, [skill]).ask, false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a PowerShell command always asks, whatever was granted", () => {
  const root = mkdtempSync(join(tmpdir(), "castaway-ps-"));
  try {
    const g = new Grants();
    g.all = true;
    g.edits = true;
    g.families.add("Get-ChildItem");
    for (const command of ["Get-ChildItem", "ls", "Remove-Item -Recurse C:\\Users"]) {
      const need = needsApproval("powershell", { command }, root, g);
      assert.equal(need.ask, true, command);
      assert.deepEqual(need.ask && [need.kind, need.title, need.family, typeof need.warning], ["command", `Run in PowerShell: ${command}`, undefined, "string"]);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Git Bash paths: /c/Users is C:/Users on Windows, and only there", async () => {
  const { shellPath } = await import("../extensions/shared/paths.ts");
  assert.equal(shellPath("/c/Users/me", "win32"), "c:/Users/me");
  assert.equal(shellPath("/d", "win32"), "d:/");
  assert.equal(shellPath("/etc/hosts", "win32"), "/etc/hosts");
  assert.equal(shellPath("src/c/a.ts", "win32"), "src/c/a.ts");
  assert.equal(shellPath("/c/Users/me", "linux"), "/c/Users/me");
});

test("on Windows a drive path outside the project asks, however it is written", { skip: process.platform !== "win32" }, () => {
  const root = mkdtempSync(join(tmpdir(), "castaway-win-"));
  try {
    writeFileSync(join(root, "a.txt"), "x");
    const drive = root.slice(0, 1).toLowerCase();
    const bash = `/${drive}${root.slice(2).replaceAll("\\", "/")}`; // /c/Users/...
    const asks = (/** @type {string} */ command) => needsApproval("bash", { command }, root, new Grants()).ask;
    for (const c of ["cat C:/Windows/win.ini", "cat /c/Windows/win.ini", "cat c:\\\\Windows\\\\win.ini", `cat ${bash}/../outside.txt`]) assert.equal(asks(c), true, c);
    for (const c of ["cat a.txt", `cat ${bash}/a.txt`, `cat ${root.replaceAll("\\", "/")}/a.txt`, `cd ${bash} && cat a.txt`]) assert.equal(asks(c), false, c);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

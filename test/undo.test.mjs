import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { canSnapshot, ShadowRepo } from "../extensions/undo/snapshots.ts";

function setup() {
  const base = mkdtempSync(join(tmpdir(), "c4q-undo-"));
  const root = join(base, "project");
  mkdirSync(root);
  return { base, root, repo: new ShadowRepo(root, join(base, "store")) };
}

test("undo restores edits, deletes new files and brings back deleted ones", async () => {
  const { base, root, repo } = setup();
  try {
    writeFileSync(join(root, "a.py"), "a = 1\n");
    writeFileSync(join(root, "gone.txt"), "keep me\n");
    const snap = await repo.snapshot("change things");

    writeFileSync(join(root, "a.py"), "a = 2\n");
    rmSync(join(root, "gone.txt"));
    mkdirSync(join(root, "new", "deep"), { recursive: true });
    writeFileSync(join(root, "new", "deep", "b.py"), "b\n");

    const { changes } = await repo.changesSince(snap);
    const byPath = Object.fromEntries(changes.map((c) => [c.path, c.status]));
    assert.deepEqual(byPath, { "a.py": "modified", "gone.txt": "deleted", "new/deep/b.py": "added" });

    await repo.restore(snap);
    await repo.removeAdded(changes);
    assert.equal(readFileSync(join(root, "a.py"), "utf8"), "a = 1\n");
    assert.equal(readFileSync(join(root, "gone.txt"), "utf8"), "keep me\n");
    assert.equal(existsSync(join(root, "new")), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("the project's own .git and ignored folders are left alone", async () => {
  const { base, root, repo } = setup();
  try {
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    mkdirSync(join(root, "node_modules"));
    const snap = await repo.snapshot("x");
    writeFileSync(join(root, "node_modules", "big.js"), "x\n");
    writeFileSync(join(root, ".git", "HEAD"), "changed\n");
    const { changes } = await repo.changesSince(snap);
    assert.deepEqual(changes, []);
    assert.equal(existsSync(join(root, ".git", "HEAD")), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("no snapshots of the home folder or /", () => {
  assert.equal(canSnapshot("/Users/x", "/Users/x"), false);
  assert.equal(canSnapshot("/", "/Users/x"), false);
  assert.equal(canSnapshot("/Users/x/Dev/p", "/Users/x"), true);
});

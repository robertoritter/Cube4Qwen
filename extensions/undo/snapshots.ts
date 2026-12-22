// Snapshots of the project folder in a separate ("shadow") git repository, so /undo can
// restore everything a request changed, including files changed by shell commands.
// The project's own .git is never touched. Files the project ignores are not snapshotted.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Never snapshotted, even when the project has no .gitignore. */
export const DEFAULT_EXCLUDES = [
  ".git/",
  "node_modules/",
  ".venv/",
  "venv/",
  "__pycache__/",
  ".cube4qwen/",
  ".DS_Store",
  "dist/",
  "build/",
  "target/",
  ".next/",
];

export interface Snapshot {
  commit: string;
  label: string;
}

export interface Change {
  status: "added" | "modified" | "deleted";
  path: string;
}

/** Folders too broad to snapshot: the home folder and the file system root. */
export function canSnapshot(root: string, home: string): boolean {
  const r = resolve(root);
  return r !== resolve(home) && r !== resolve("/");
}

export class ShadowRepo {
  readonly root: string;
  readonly gitDir: string;
  private ready = false;

  constructor(root: string, storeDir: string) {
    this.root = root;
    const id = createHash("sha256").update(resolve(root)).digest("hex").slice(0, 16);
    this.gitDir = join(storeDir, id);
  }

  private async git(args: string[]): Promise<string> {
    const { stdout } = await run("git", [`--git-dir=${this.gitDir}`, `--work-tree=${this.root}`, ...args], {
      cwd: this.root,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined },
    });
    return stdout;
  }

  private async init(): Promise<void> {
    if (this.ready) return;
    mkdirSync(this.gitDir, { recursive: true, mode: 0o700 });
    await run("git", ["init", "--quiet", "--bare", this.gitDir]);
    await this.git(["config", "core.bare", "false"]);
    await this.git(["config", "core.autocrlf", "false"]);
    await this.git(["config", "core.quotepath", "false"]);
    await this.git(["config", "user.name", "Cube4Qwen"]);
    await this.git(["config", "user.email", "snapshots@cube4qwen.local"]);
    mkdirSync(join(this.gitDir, "info"), { recursive: true });
    writeFileSync(join(this.gitDir, "info", "exclude"), `${DEFAULT_EXCLUDES.join("\n")}\n`);
    writeFileSync(join(this.gitDir, "ROOT"), `${resolve(this.root)}\n`);
    this.ready = true;
  }

  /** Records the current state of the project and returns the commit. */
  async snapshot(label: string): Promise<Snapshot> {
    await this.init();
    await this.git(["add", "--all", "--", "."]);
    const tree = (await this.git(["write-tree"])).trim();
    let parent: string | undefined;
    try {
      parent = (await this.git(["rev-parse", "--verify", "--quiet", "HEAD"])).trim() || undefined;
    } catch {
      parent = undefined;
    }
    const commit = (await this.git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", label])).trim();
    await this.git(["update-ref", "HEAD", commit]);
    return { commit, label };
  }

  /** What changed in the project since a snapshot (takes a new snapshot of the current state). */
  async changesSince(snap: Snapshot): Promise<{ current: Snapshot; changes: Change[] }> {
    const current = await this.snapshot(`before undo of: ${snap.label}`);
    const out = await this.git(["diff", "--name-status", "--no-renames", "-z", snap.commit, current.commit]);
    const parts = out.split("\0").filter((p) => p !== "");
    const changes: Change[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const code = parts[i];
      const path = parts[i + 1] ?? "";
      const status = code === "A" ? "added" : code === "D" ? "deleted" : "modified";
      changes.push({ status, path });
    }
    return { current, changes };
  }

  /** Puts the project back exactly as it was in the snapshot (ignored files are left alone). */
  async restore(snap: Snapshot): Promise<void> {
    await this.init();
    await this.git(["read-tree", snap.commit]);
    await this.git(["checkout-index", "--all", "--force"]);
  }

  /** Removes files that exist now but not in the snapshot. */
  async removeAdded(changes: Change[]): Promise<void> {
    const { rm, rmdir } = await import("node:fs/promises");
    const root = resolve(this.root);
    for (const c of changes) {
      if (c.status !== "added") continue;
      const file = join(root, c.path);
      await rm(file, { force: true });
      // Remove folders the request created and that are now empty.
      for (let dir = dirname(file); dir.startsWith(root + sep) && dir !== root; dir = dirname(dir)) {
        try {
          await rmdir(dir);
        } catch {
          break;
        }
      }
    }
  }
}

export async function gitAvailable(): Promise<boolean> {
  try {
    await run("git", ["--version"]);
    return true;
  } catch {
    return false;
  }
}

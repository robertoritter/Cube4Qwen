// Finds the commands that check a project (tests, type check, lint) from its own files.
// Pure apart from reading the project folder. No command is run here.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface Check {
  kind: "typecheck" | "test" | "lint";
  command: string;
}

function text(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function names(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function nodeChecks(root: string): Check[] {
  let scripts: Record<string, unknown> = {};
  try {
    const pkg = JSON.parse(text(join(root, "package.json"))) as { scripts?: unknown };
    if (typeof pkg.scripts === "object" && pkg.scripts !== null) scripts = pkg.scripts as Record<string, unknown>;
  } catch {
    return [];
  }
  const has = (file: string): boolean => existsSync(join(root, file));
  const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lock") || has("bun.lockb") ? "bun" : "npm";
  const script = (name: string): string | undefined => (typeof scripts[name] === "string" ? (scripts[name] as string) : undefined);
  const checks: Check[] = [];
  const typecheck = ["typecheck", "type-check", "check-types", "tsc"].find((name) => script(name));
  if (typecheck) checks.push({ kind: "typecheck", command: `${pm} run ${typecheck}` });
  // "npm init" writes a test script that only fails.
  const test = script("test");
  if (test && !test.includes("no test specified")) checks.push({ kind: "test", command: `${pm} test` });
  if (script("lint")) checks.push({ kind: "lint", command: `${pm} run lint` });
  return checks;
}

const isPythonTest = (name: string): boolean => /^test_.*\.py$|_test\.py$/.test(name);

function pythonChecks(root: string): Check[] {
  const here = names(root);
  const config = ["pyproject.toml", "setup.cfg", "tox.ini", "pytest.ini", "requirements.txt", "requirements-dev.txt"]
    .filter((file) => here.includes(file))
    .map((file) => text(join(root, file)))
    .join("\n");
  const testFiles = [...here.filter(isPythonTest), ...names(join(root, "tests")).filter(isPythonTest).map((n) => join("tests", n))];
  const isPython = config !== "" || here.includes("setup.py") || testFiles.length > 0;
  if (!isPython) return [];
  const checks: Check[] = [];
  if (/\[tool\.mypy\]|^\[mypy\]/m.test(config) || here.includes("mypy.ini")) checks.push({ kind: "typecheck", command: "mypy ." });
  if (testFiles.length > 0 || here.includes("pytest.ini")) {
    // unittest only when the tests are written for it and nothing asks for pytest.
    const sample = testFiles.slice(0, 5).map((file) => text(join(root, file))).join("\n");
    const unittest = !/pytest/.test(config) && !here.includes("pytest.ini") && /^\s*import unittest/m.test(sample) && !/^\s*import pytest/m.test(sample);
    checks.push({ kind: "test", command: unittest ? "python3 -m unittest discover -q" : "python3 -m pytest -q" });
  }
  if (/\[tool\.ruff/.test(config) || here.includes("ruff.toml") || here.includes(".ruff.toml")) checks.push({ kind: "lint", command: "ruff check ." });
  return checks;
}

function makeChecks(root: string): Check[] {
  const makefile = text(join(root, "Makefile"));
  const target = (name: string): boolean => new RegExp(`^${name}\\s*:`, "m").test(makefile);
  const checks: Check[] = [];
  if (target("test")) checks.push({ kind: "test", command: "make test" });
  if (target("lint")) checks.push({ kind: "lint", command: "make lint" });
  return checks;
}

/** The project's check commands, fastest kind first. Empty when none can be told from its files. */
export function detectChecks(root: string): Check[] {
  const has = (file: string): boolean => existsSync(join(root, file));
  let checks: Check[] = [];
  if (has("package.json")) checks = nodeChecks(root);
  if (checks.length === 0) checks = pythonChecks(root);
  if (checks.length === 0 && has("go.mod")) {
    checks = [
      { kind: "typecheck", command: "go vet ./..." },
      { kind: "test", command: "go test ./..." },
    ];
  }
  if (checks.length === 0 && has("Cargo.toml")) checks = [{ kind: "test", command: "cargo test" }];
  if (checks.length === 0 && has("Makefile")) checks = makeChecks(root);
  const order = { typecheck: 0, test: 1, lint: 2 } as const;
  return checks.sort((a, b) => order[a.kind] - order[b.kind]);
}

const MAX_LINES = 40;
const MAX_CHARS = 3000;

/** The end of a command's output, where test runners and compilers put the failures. */
export function tail(output: string): string {
  const lines = output.replace(/\r/g, "").trimEnd().split("\n");
  let kept = lines.slice(-MAX_LINES).join("\n");
  if (kept.length > MAX_CHARS) kept = kept.slice(-MAX_CHARS);
  const cut = lines.length > MAX_LINES || kept.length < output.trimEnd().length;
  return cut ? `…\n${kept}` : kept;
}

/** True when the model's own command ran this check and its exit code can be trusted. */
export function ranCheck(command: string, check: string): boolean {
  if (command.includes("|")) return false; // a pipe hides the exit code
  return command.split(/&&|;|\n/).some((part) => part.trim().replace(/\s+2>&1$/, "") === check);
}

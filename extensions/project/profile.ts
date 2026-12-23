// The project profile: what kind of project this is and its real commands (install, type
// check, test, lint, run), told from its own files. Pure apart from reading the project
// folder. No command is run here.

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

/** True when the model's own command ran this check and its exit code can be trusted. */
export function ranCheck(command: string, check: string): boolean {
  if (command.includes("|")) return false; // a pipe hides the exit code
  return command.split(/&&|;|\n/).some((part) => part.trim().replace(/\s+2>&1$/, "") === check);
}

function nodeProfile(root: string): string[] {
  const has = (file: string): boolean => existsSync(join(root, file));
  let scripts: Record<string, unknown> = {};
  try {
    const pkg = JSON.parse(text(join(root, "package.json"))) as { scripts?: unknown };
    if (typeof pkg.scripts === "object" && pkg.scripts !== null) scripts = pkg.scripts as Record<string, unknown>;
  } catch {
    // unreadable: the type alone
  }
  const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lock") || has("bun.lockb") ? "bun" : "npm";
  const lines = [`Type: Node.js (${pm})${has("tsconfig.json") ? ", TypeScript" : ""}`, `Install: ${pm} install`];
  if (typeof scripts.start === "string") lines.push(`Run: ${pm} start`);
  else if (typeof scripts.dev === "string") lines.push(`Run: ${pm} run dev`);
  if (typeof scripts.build === "string") lines.push(`Build: ${pm} run build`);
  return lines;
}

function pythonProfile(root: string): string[] {
  const here = names(root);
  const install = here.includes("uv.lock")
    ? "uv sync"
    : here.includes("poetry.lock")
      ? "poetry install"
      : here.includes("requirements.txt")
        ? "pip3 install -r requirements.txt"
        : here.includes("pyproject.toml") || here.includes("setup.py")
          ? "pip3 install -e ."
          : undefined;
  const lines = ["Type: Python"];
  if (install) lines.push(`Install: ${install}`);
  if (here.includes("manage.py")) lines.push("Run: python3 manage.py runserver");
  else {
    const entry = ["main.py", "app.py", "__main__.py"].find((file) => here.includes(file));
    if (entry) lines.push(`Run: python3 ${entry}`);
  }
  return lines;
}

const LABEL = { typecheck: "Type check", test: "Test", lint: "Lint" } as const;

/**
 * A few lines about the project for the system prompt, or undefined when its type cannot
 * be told. Only commands found in the project's files are listed.
 */
export function describeProject(root: string): string | undefined {
  const has = (file: string): boolean => existsSync(join(root, file));
  const checks = detectChecks(root);
  let lines: string[] = [];
  if (has("package.json")) lines = nodeProfile(root);
  else if (has("go.mod")) lines = ["Type: Go", "Install: go mod download", "Run: go run ."];
  else if (has("Cargo.toml")) lines = ["Type: Rust", "Build: cargo build", "Run: cargo run"];
  else if (["pyproject.toml", "requirements.txt", "setup.py"].some(has) || checks.some((c) => c.command.startsWith("python3"))) {
    lines = pythonProfile(root);
  }
  for (const check of checks) lines.push(`${LABEL[check.kind]}: ${check.command}`);
  if (has("Makefile")) {
    const targets = [...text(join(root, "Makefile")).matchAll(/^([A-Za-z][\w-]*)\s*:(?!=)/gm)].map((m) => m[1] ?? "").filter((t) => t !== "");
    if (targets.length > 0) lines.push(`Make targets: ${[...new Set(targets)].slice(0, 8).join(", ")}`);
  }
  if (has("docker-compose.yml") || has("docker-compose.yaml") || has("compose.yaml") || has("compose.yml")) lines.push("Containers: docker compose up");
  else if (has("Dockerfile")) lines.push("Containers: Dockerfile (docker build .)");
  return lines.length > 0 ? lines.join("\n") : undefined;
}

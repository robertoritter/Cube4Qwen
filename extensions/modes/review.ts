// What the user sees before a skill is used for the first time: where it comes from, the
// scripts and programs in its folder, and signs that it may do more than it says.
// Pure functions: no Pi imports. The flags are hints read from the text, not a verdict.

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { realPath, within } from "../shared/paths.ts";

export interface SkillReport {
  /** sha256 of every file's path, kind, executable bit and content. */
  hash: string;
  /** False when the folder could not be read in full; such a review is never remembered. */
  complete: boolean;
  files: number;
  scripts: string[];
  /** Files with the executable bit that are neither scripts nor compiled programs. */
  executables: string[];
  flags: string[];
  /** SKILL.md as it was hashed. */
  skillMd?: string;
}

const MAX_ENTRIES = 20_000;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_TEXT = 512 * 1024;

const SCRIPT_EXT = new Set([".sh", ".bash", ".zsh", ".fish", ".js", ".mjs", ".cjs", ".ts", ".mts", ".py", ".rb", ".pl", ".php", ".lua", ".ps1", ".bat", ".cmd"]);
const BINARY_EXT = new Set([".exe", ".dll", ".so", ".dylib", ".node", ".wasm", ".jar", ".class", ".pyc"]);
const BINARY_MAGIC = ["7f454c46", "feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe", "0061736d"];

const NETWORK_COMMAND = /\b(curl|wget|ncat|netcat|scp|sftp|rsync|ssh)\s|\bnc\s+-|Invoke-WebRequest|Invoke-RestMethod/;
const NETWORK_CODE = /https?:\/\/|\bfetch\(|XMLHttpRequest|WebSocket|urllib|\brequests\.(get|post|put)|http\.(get|request)|https\.(get|request)|net\.connect|socket\.(socket|connect)/;
const INSTALLS = /\b(npm (i|install|ci|add)|npx|pnpm (i|install|add|dlx)|yarn (add|install|dlx)|bunx?|pip3? install|uvx?|brew install|apt(-get)? install|cargo install|go install|gem install)\s/;
const HIDDEN_CODE = /\|\s*(sudo\s+)?(ba|z)?sh\b|base64\s+(-d|-D|--decode)|\beval\b|atob\(|["']base64["']|python3? -c|node -e|osascript/;
const SECRETS = /\.ssh\b|\bid_(rsa|ed25519|ecdsa)\b|\.aws\b|\.npmrc|\.netrc|\.gnupg|[Kk]eychain|find-(generic|internet)-password|\.env\b|wallet|printenv|\/etc\/passwd/;
const RUN_INSTRUCTION = /\b(run|execute|launch|invoke|start)\b[^\n]{0,80}(\b(node|python3?|bash|sh|zsh|npx|npm|deno|bun|ruby|perl)\s|\.\/|\.(sh|mjs|cjs|js|py|rb|pl)\b)/i;
const INSTALL_HOOKS = ["preinstall", "install", "postinstall", "prepare"];

const short = (text: string, max = 100): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** "a, b, c and 4 more" */
function some(items: string[], max = 6): string {
  return items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} and ${items.length - max} more`;
}

export function inspectSkill(dir: string): SkillReport {
  const root = realPath(dir);
  const hash = createHash("sha256");
  const report: SkillReport = { hash: "", complete: true, files: 0, scripts: [], executables: [], flags: [] };
  const found: Record<"network" | "installs" | "hidden" | "secrets" | "binaries" | "links", string[]> = {
    network: [],
    installs: [],
    hidden: [],
    secrets: [],
    binaries: [],
    links: [],
  };
  const runLines: string[] = [];
  let bundledModules = 0;
  let entries = 0;
  let bytes = 0;

  function file(path: string, rel: string, executable: boolean): void {
    const data = readFileSync(path);
    bytes += data.length;
    hash.update(`${data.length}\0`).update(data);
    report.files++;
    if (rel === "SKILL.md") report.skillMd = data.toString("utf8");
    const inModules = rel.split("/").includes("node_modules");
    if (inModules) {
      bundledModules++;
      return; // counted and hashed, not listed one by one
    }
    const ext = extname(rel).toLowerCase();
    const isText = !data.subarray(0, 8192).includes(0);
    if (BINARY_EXT.has(ext) || BINARY_MAGIC.includes(data.subarray(0, 4).toString("hex")) || (ext === "" && data.subarray(0, 2).toString() === "MZ")) {
      found.binaries.push(rel);
      return;
    }
    const isScript = isText && (SCRIPT_EXT.has(ext) || data.subarray(0, 2).toString() === "#!");
    if (isScript) report.scripts.push(rel);
    else if (executable) report.executables.push(rel);
    if (!isText || data.length > MAX_TEXT) return;
    const text = data.toString("utf8");
    const isDoc = ext === ".md" || ext === ".txt";
    if (!isScript && !isDoc && !executable && rel !== "package.json") return;
    // Documents link to pages all the time; only commands count there.
    if (NETWORK_COMMAND.test(text) || (!isDoc && NETWORK_CODE.test(text))) found.network.push(rel);
    if (INSTALLS.test(text)) found.installs.push(rel);
    if (HIDDEN_CODE.test(text)) found.hidden.push(rel);
    if (SECRETS.test(text)) found.secrets.push(rel);
    if (isDoc) {
      for (const line of text.split("\n")) {
        if (RUN_INSTRUCTION.test(line) && runLines.length < 3) runLines.push(`${rel === "SKILL.md" ? "" : `${rel}: `}${short(line.trim())}`);
      }
    }
    if (rel === "package.json") {
      try {
        const scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {};
        const hooks = INSTALL_HOOKS.filter((h) => typeof scripts[h] === "string");
        if (hooks.length > 0) report.flags.push(`package.json runs a command on install (${hooks.join(", ")}).`);
      } catch {
        // not JSON: nothing to read
      }
    }
  }

  function walk(folder: string, prefix: string): void {
    let names: string[];
    try {
      names = readdirSync(folder).sort();
    } catch {
      report.complete = false;
      return;
    }
    for (const name of names) {
      if (!report.complete) return;
      if (++entries > MAX_ENTRIES || bytes > MAX_BYTES) {
        report.complete = false;
        report.flags.push("Too large to review in full.");
        return;
      }
      const path = join(folder, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      try {
        const stat = lstatSync(path);
        const executable = (stat.mode & 0o111) !== 0;
        if (stat.isSymbolicLink()) {
          const target = readlinkSync(path);
          hash.update(`${rel}\0link\0${target}\0`);
          if (!within(root, realPath(resolve(dirname(path), target)))) {
            // What it points to can change without this folder changing.
            found.links.push(rel);
            report.complete = false;
          }
        } else if (stat.isDirectory()) {
          hash.update(`${rel}\0dir\0`);
          walk(path, rel);
        } else if (stat.isFile()) {
          hash.update(`${rel}\0file\0${executable ? "x" : "-"}\0`);
          file(path, rel, executable);
        } else {
          hash.update(`${rel}\0other\0`);
        }
      } catch {
        report.complete = false;
      }
    }
  }

  walk(root, "");
  const flags: string[] = [];
  if (runLines.length > 0) flags.push(`SKILL.md tells the model to run: ${runLines.map((l) => `"${l}"`).join("; ")}`);
  if (found.network.length > 0) flags.push(`Uses the network: ${some(found.network)}`);
  if (found.installs.length > 0) flags.push(`Installs software: ${some(found.installs)}`);
  if (found.hidden.length > 0) flags.push(`Runs code that is downloaded or decoded: ${some(found.hidden)}`);
  if (found.secrets.length > 0) flags.push(`Mentions keys or passwords: ${some(found.secrets)}`);
  if (found.binaries.length > 0) flags.push(`Compiled programs, which cannot be read: ${some(found.binaries)}`);
  if (bundledModules > 0) flags.push(`Ships its own node_modules (${bundledModules} files).`);
  if (found.links.length > 0) flags.push(`Links outside its folder: ${some(found.links)}`);
  report.flags = [...flags, ...report.flags];
  report.hash = hash.digest("hex");
  return report;
}

/** The question shown before a skill is used. */
export function reviewText(
  skill: { name: string; dir: string },
  report: SkillReport,
  state: "new" | "changed",
  projectRoot: string,
): string {
  const inProject = within(realPath(projectRoot), realPath(skill.dir));
  const lines = [
    state === "changed" ? `The skill "${skill.name}" changed since you approved it. Review it again:` : `Review the skill "${skill.name}" before using it:`,
    `From: ${skill.dir}${inProject ? " (inside this project)" : ""}`,
    `Files: ${report.files}`,
    report.scripts.length > 0 ? `Scripts (${report.scripts.length}): ${some(report.scripts)}` : "Scripts: none",
  ];
  if (report.executables.length > 0) lines.push(`Other executable files (${report.executables.length}): ${some(report.executables)}`);
  for (const flag of report.flags) lines.push(`⚠ ${flag}`);
  if (!report.complete) lines.push("This review cannot be remembered, so it is shown every time.");
  lines.push("Its instructions are sent to the model. Running any of its files still asks first.");
  return lines.join("\n");
}

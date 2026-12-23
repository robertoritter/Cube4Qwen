// Launcher: starts Pi with Castaway's bundled extensions and its own config directory.
// Kept as plain JavaScript (with JSDoc types) because Node does not strip TypeScript
// types for files inside node_modules, which is where a global npm install puts us.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { constants, homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MIN_NODE = [22, 19, 0];

/** Root folder of the installed castaway package. */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @param {string} version e.g. "v22.24.0"
 * @param {number[]} [minimum]
 * @returns {boolean}
 */
export function nodeIsSupported(version, minimum = MIN_NODE) {
  const parts = version.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < minimum.length; i++) {
    const have = parts[i] ?? 0;
    const need = minimum[i] ?? 0;
    if (have !== need) return have > need;
  }
  return true;
}

/**
 * Directory where Castaway keeps its settings, sessions and model config.
 * Separate from Pi's own ~/.pi/agent so the two never interfere.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function agentDir(env = process.env) {
  const custom = env.CASTAWAY_HOME?.trim();
  return custom ? resolve(custom) : join(homedir(), ".castaway");
}

/** Castaway was called Cube4Qwen before 0.0.3: its environment variables still work. */
const LEGACY_ENV = "CUBE4QWEN_";

/**
 * Copies each CUBE4QWEN_* variable to its CASTAWAY_* name when that one is not set.
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function withLegacyEnv(env) {
  /** @type {NodeJS.ProcessEnv} */
  const out = { ...env };
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(LEGACY_ENV) || value === undefined) continue;
    const name = `CASTAWAY_${key.slice(LEGACY_ENV.length)}`;
    if (out[name] === undefined) out[name] = value;
  }
  return out;
}

/**
 * One-time move of the old ~/.cube4qwen folder to the new one, renaming the servers file
 * and the provider ids saved in it and in Pi's settings.
 * @param {string} dir new folder
 * @param {string} [legacy] old folder
 * @returns {boolean} whether it moved something
 */
export function migrateLegacyDir(dir, legacy = join(homedir(), ".cube4qwen")) {
  if (existsSync(dir) || !existsSync(legacy)) return false;
  renameSync(legacy, dir);
  const oldFile = join(dir, "cube4qwen.json");
  if (existsSync(oldFile)) renameSync(oldFile, join(dir, "castaway.json"));
  for (const name of ["castaway.json", "settings.json"]) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    const updated = text.replace(/"cube4qwen((?:-[a-z0-9-]+)?)(\/|")/g, '"castaway$1$2');
    if (updated !== text) writeFileSync(file, updated);
  }
  return true;
}

/**
 * Bundled extensions: every extensions/<name>/index.ts, in name order.
 * @param {string} [root]
 * @returns {string[]}
 */
export function bundledExtensions(root = PACKAGE_ROOT) {
  const dir = join(root, "extensions");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(dir, entry.name, "index.ts"))
    .filter((file) => existsSync(file))
    .sort();
}

/**
 * Walks up from a file to the folder holding the package.json with the given name.
 * @param {string} file
 * @param {string} name
 * @returns {string}
 */
export function findPackageRoot(file, name) {
  let dir = dirname(file);
  while (true) {
    const candidate = join(dir, "package.json");
    if (existsSync(candidate)) {
      /** @type {{ name?: string }} */
      const pkg = JSON.parse(readFileSync(candidate, "utf8"));
      if (pkg.name === name) return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`Could not find the root of package ${name}.`);
    dir = parent;
  }
}

const PI_PACKAGE = "@earendil-works/pi-coding-agent";

/**
 * Path of Pi's CLI script, resolved from our own dependency.
 * Pi's package.json is not in its "exports", so we resolve its ESM entry
 * and walk up to the package root.
 * @returns {string}
 */
export function piCliPath() {
  // Pi exports only an ESM entry, so resolve it the way an import would.
  const entry = fileURLToPath(import.meta.resolve(PI_PACKAGE));
  const root = findPackageRoot(entry, PI_PACKAGE);
  /** @type {{ bin?: string | Record<string, string> }} */
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.pi;
  if (!bin) throw new Error("Could not find Pi's CLI entry in its package.json.");
  return join(root, bin);
}

/**
 * Builds the argument list passed to Pi.
 * User arguments come last so they can override our defaults.
 * @param {{ extensions: string[], agentDir: string, userArgs: string[], systemPrompt?: string, skills?: boolean }} options
 * @returns {string[]}
 */
export function buildPiArgs({ extensions, agentDir: dir, userArgs, systemPrompt, skills = false }) {
  const args = [];
  if (!userArgs.includes("--agent-dir")) args.push("--agent-dir", dir);
  // Our compact prompt replaces Pi's default preamble, tool list, rules and docs section.
  // Pi still appends AGENTS.md files, the model name and the working directory.
  if (systemPrompt && !userArgs.includes("--system-prompt")) args.push("--system-prompt", systemPrompt);
  // Skills installed for other tools are not loaded unless the user opts in.
  if (!skills) args.push("--no-skills");
  // Only our extensions load by default; Pi's auto-discovered ones stay off.
  args.push("--no-extensions");
  for (const file of extensions) args.push("--extension", file);
  return [...args, ...userArgs];
}

/** Pi settings Castaway prefers. Applied only when the user has not set them. */
export const DEFAULT_SETTINGS = {
  // Reasoning stays collapsed; Ctrl+T shows it.
  hideThinkingBlock: true,
  // Keep our header, hide Pi's list of loaded resources (/instructions shows what matters).
  quietStartup: "header",
};

/** Shift+Tab switches Castaway modes; the thinking level stays available as /thinking. */
export const DEFAULT_KEYBINDINGS = {
  "app.thinking.cycle": [],
};

/**
 * Adds missing keys to a JSON file in the agent dir without touching user choices.
 * @param {string} dir
 * @param {string} name
 * @param {Record<string, unknown>} defaults
 * @returns {boolean} true when the file was written
 */
export function mergeDefaults(dir, name, defaults) {
  const file = join(dir, name);
  /** @type {Record<string, unknown>} */
  let current = {};
  if (existsSync(file)) {
    try {
      current = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return false; // never overwrite a file we cannot read
    }
  }
  let changed = false;
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in current)) {
      current[key] = value;
      changed = true;
    }
  }
  if (changed) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `${JSON.stringify(current, null, 2)}\n`);
  }
  return changed;
}

/**
 * Adds missing default settings to <agent dir>/settings.json without touching user choices.
 * @param {string} dir
 * @returns {boolean} true when the file was written
 */
export function ensureDefaultSettings(dir) {
  return mergeDefaults(dir, "settings.json", DEFAULT_SETTINGS);
}

/**
 * Castaway's compact system prompt.
 * @param {string} [root]
 * @returns {string | undefined}
 */
export function readSystemPrompt(root = PACKAGE_ROOT) {
  const file = join(root, "assets", "system-prompt.md");
  return existsSync(file) ? readFileSync(file, "utf8").trim() : undefined;
}

/**
 * Environment for Pi. Startup network operations (update checks, tool downloads such as
 * `fd`) are off unless the user opts in with CASTAWAY_ALLOW_DOWNLOADS=1.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} dir
 * @returns {NodeJS.ProcessEnv}
 */
export function childEnv(env, dir) {
  const allowDownloads = env.CASTAWAY_ALLOW_DOWNLOADS === "1";
  return {
    ...env,
    CASTAWAY_AGENT_DIR: dir,
    PI_SKIP_VERSION_CHECK: "1",
    ...(allowDownloads ? {} : { PI_OFFLINE: "1" }),
  };
}

/**
 * @param {string[]} userArgs
 * @returns {Promise<number>} exit code
 */
export function run(userArgs) {
  if (!nodeIsSupported(process.version)) {
    console.error(`Castaway needs Node.js ${MIN_NODE.join(".")} or newer (found ${process.version}).`);
    return Promise.resolve(1);
  }

  const env = withLegacyEnv(process.env);
  const dir = agentDir(env);
  if (!env.CASTAWAY_HOME?.trim() && migrateLegacyDir(dir)) {
    console.error(`Castaway: moved your settings from ~/.cube4qwen to ${dir}.`);
  }
  ensureDefaultSettings(dir);
  mergeDefaults(dir, "keybindings.json", DEFAULT_KEYBINDINGS);
  const args = buildPiArgs({
    extensions: bundledExtensions(),
    agentDir: dir,
    userArgs,
    systemPrompt: readSystemPrompt(),
    skills: env.CASTAWAY_SKILLS === "1",
  });
  const child = spawn(process.execPath, [piCliPath(), ...args], {
    stdio: "inherit",
    env: childEnv(env, dir),
  });

  // Ctrl+C reaches Pi directly from the terminal (same process group), so the
  // launcher only ignores it. Signals aimed at the launcher itself are relayed.
  const ignore = () => {};
  /** @type {NodeJS.Signals[]} */
  const relayed = ["SIGTERM", "SIGHUP"];
  const relay = (/** @type {NodeJS.Signals} */ signal) => child.kill(signal);
  process.on("SIGINT", ignore);
  for (const signal of relayed) process.on(signal, relay);

  return new Promise((resolveExit) => {
    child.on("exit", (code, signal) => {
      process.off("SIGINT", ignore);
      for (const s of relayed) process.off(s, relay);
      resolveExit(code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1));
    });
    child.on("error", (error) => {
      console.error(`Failed to start Pi: ${error.message}`);
      resolveExit(1);
    });
  });
}

// The real thing, end to end, with a stand-in for the model server: the launcher starts Pi,
// Pi loads the extensions, a command the model asks for runs in the system's bash (Git Bash on
// Windows) and one that reaches outside the project is refused.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const OUTSIDE = process.platform === "win32" ? "cat C:/Windows/win.ini" : "cat /etc/hosts";

/** One streamed chunk of a chat completion. @param {object} delta @param {string | null} finish */
const chunk = (delta, finish = null) => ({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] });

/** @param {string} id @param {string} command */
const bashCall = (id, command) => [
  chunk({ role: "assistant", tool_calls: [{ index: 0, id, type: "function", function: { name: "bash", arguments: JSON.stringify({ command }) } }] }),
  chunk({}, "tool_calls"),
];

test("a real run: a command runs in bash, and one outside the project is refused", { timeout: 120_000 }, async () => {
  const base = mkdtempSync(join(tmpdir(), "castaway-e2e-"));
  const home = join(base, "home");
  const project = join(base, "project");
  mkdirSync(home);
  mkdirSync(project);
  writeFileSync(join(project, "marker-file.txt"), "x");

  /** @type {any[]} */
  const chats = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      if (req.method === "GET" && req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "m" }] }));
        return;
      }
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
        res.writeHead(404).end("no");
        return;
      }
      const body = JSON.parse(raw);
      const results = body.messages.filter((/** @type {any} */ m) => m.role === "tool").length;
      const withTools = Array.isArray(body.tools) && body.tools.length > 0;
      if (withTools) chats.push(body);
      const chunks = !withTools || results >= 2 ? [chunk({ role: "assistant", content: "all done" }), chunk({}, "stop")] : bashCall(`call_${results}`, results === 0 ? "ls" : OUTSIDE);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(undefined)));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/v1`;
  writeFileSync(
    join(home, "castaway.json"),
    JSON.stringify({ servers: { main: { server: { type: "openai-compatible", baseUrl, key: { from: "none" } }, model: "m" } }, active: "main", modeModels: {} }),
  );

  try {
    const cli = fileURLToPath(new URL("../bin/castaway.mjs", import.meta.url));
    // A home of its own: nobody's instruction files or saved rules take part.
    const env = { ...process.env, CASTAWAY_HOME: home, HOME: home, USERPROFILE: home, CASTAWAY_AUTO_APPROVE: "", CASTAWAY_NO_CHECKS: "1" };
    const child = spawn(process.execPath, [cli, "--no-session", "-p", "list the files"], { cwd: project, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const code = await new Promise((ok) => child.on("exit", ok));

    const last = chats.at(-1);
    const results = (last?.messages ?? []).filter((/** @type {any} */ m) => m.role === "tool").map((/** @type {any} */ m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    const seen = `exit ${code}\n${out}\nresults: ${JSON.stringify(results)}`;
    assert.equal(code, 0, seen);
    assert.match(out, /all done/, seen);
    assert.equal(results.length, 2, seen);
    assert.match(results[0] ?? "", /marker-file\.txt/, seen); // ls ran, in the project folder
    assert.match(results[1] ?? "", /Not allowed without approval/, seen); // the outside read did not
  } finally {
    await new Promise((ok) => server.close(() => ok(undefined)));
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  }
});

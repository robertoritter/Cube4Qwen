// The conversation goes only to a server somebody chose. Two stand-in servers: "principal"
// (the active one) and "outro", which counts what it is asked. With "principal" off, nothing
// may reach "outro" unless the user picks it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../bin/castaway.mjs", import.meta.url));

/** One streamed chunk of a chat completion. @param {object} delta @param {string | null} finish */
const chunk = (delta, finish = null) => ({ id: "c", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] });

/**
 * A stand-in model server that counts its requests.
 * @param {string} name
 * @returns {Promise<{ name: string, url: string, seen: { chats: number, lists: number }, stop: () => Promise<void> }>}
 */
async function standIn(name) {
  const seen = { chats: 0, lists: 0 };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      if (req.method === "GET" && req.url === "/v1/models") {
        seen.lists++;
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: `m-${name}` }] }));
        return;
      }
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
        res.writeHead(404).end("no");
        return;
      }
      // Requests with tools are the conversation; the others are Castaway's own probes.
      const body = JSON.parse(raw);
      if (Array.isArray(body.tools) && body.tools.length > 0) seen.chats++;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const c of [chunk({ role: "assistant", content: `answer from ${name}` }), chunk({}, "stop")]) res.write(`data: ${JSON.stringify(c)}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(undefined)));
  const address = server.address();
  const url = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/v1`;
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    server.closeAllConnections();
    await new Promise((ok) => server.close(() => ok(undefined)));
  };
  return { name, url, seen, stop };
}

/**
 * Two servers and a home whose settings name both, "principal" active.
 * @param {(world: { principal: Awaited<ReturnType<typeof standIn>>, outro: Awaited<ReturnType<typeof standIn>>, home: string, project: string, env: NodeJS.ProcessEnv, save: (more?: object) => void }) => Promise<void>} body
 */
async function withTwoServers(body) {
  const base = mkdtempSync(join(tmpdir(), "castaway-choice-"));
  const home = join(base, "home");
  const project = join(base, "project");
  mkdirSync(home);
  mkdirSync(project);
  const principal = await standIn("principal");
  const outro = await standIn("outro");
  /** @param {Awaited<ReturnType<typeof standIn>>} s */
  const entry = (s) => ({ server: { type: "openai-compatible", baseUrl: s.url, key: { from: "none" } }, model: `m-${s.name}` });
  const save = (more = {}) =>
    writeFileSync(join(home, "castaway.json"), JSON.stringify({ servers: { principal: entry(principal), outro: entry(outro) }, active: "principal", modeModels: {}, ...more }));
  save();
  // A home of its own: nobody's instruction files or saved rules take part.
  const env = { ...process.env, CASTAWAY_HOME: home, HOME: home, USERPROFILE: home, CASTAWAY_AUTO_APPROVE: "", CASTAWAY_NO_CHECKS: "1" };
  try {
    await body({ principal, outro, home, project, env, save });
  } finally {
    await principal.stop();
    await outro.stop();
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  }
}

/**
 * Runs the CLI to its end.
 * @param {string[]} args @param {string} cwd @param {NodeJS.ProcessEnv} env
 * @returns {Promise<{ code: number | null, out: string, err: string }>}
 */
function run(args, cwd, env) {
  const child = spawn(process.execPath, [CLI, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  return new Promise((ok) => child.on("exit", (code) => ok({ code, out, err })));
}

/**
 * An RPC session: send commands, wait for events.
 * @param {string} cwd @param {NodeJS.ProcessEnv} env
 */
function rpc(cwd, env) {
  const child = spawn(process.execPath, [CLI, "--no-session", "--mode", "rpc"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  /** @type {any[]} */
  const events = [];
  /** @type {(() => void)[]} */
  let waiting = [];
  let pending = "";
  child.stdout.on("data", (d) => {
    pending += d;
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) events.push(JSON.parse(line));
    for (const wake of waiting.splice(0)) wake();
  });
  child.stderr.resume();
  let next = 0;
  return {
    /** @param {object} command */
    send: (command) => child.stdin.write(`${JSON.stringify(command)}\n`),
    /** The first event not yet returned that passes the test. @param {(event: any) => boolean} wanted @returns {Promise<any>} */
    async until(wanted) {
      const deadline = Date.now() + 30_000;
      for (;;) {
        for (; next < events.length; next++) if (wanted(events[next])) return events[next++];
        if (Date.now() > deadline) throw new Error(`no such event; got: ${JSON.stringify(events.map((e) => e.type)).slice(0, 600)}`);
        await new Promise((ok) => {
          waiting.push(() => ok(undefined));
          setTimeout(ok, 500);
        });
      }
    },
    async close() {
      child.stdin.end();
      setTimeout(() => child.kill(), 3000).unref();
      await new Promise((ok) => child.on("exit", ok));
    },
  };
}

/** @param {any} event */
const assistantEnd = (event) => event.type === "message_end" && event.message?.role === "assistant";

test("-p with the active server off: an error, and nothing reaches the other server", { timeout: 120_000 }, async () => {
  await withTwoServers(async ({ principal, outro, project, env }) => {
    await principal.stop();
    const { code, out, err } = await run(["--no-session", "-p", "teste"], project, env);
    const seen = `exit ${code}\nout: ${out}\nerr: ${err}`;
    assert.notEqual(code, 0, seen);
    assert.equal(outro.seen.chats, 0, seen);
    assert.match(err, /"principal" server/, seen);
    assert.match(err, /[Nn]othing (was|is) sent/, seen);
    assert.doesNotMatch(out, /answer from/, seen);
  });
});

test("RPC with the active server off: the prompt ends in an error, and nothing reaches the other server", { timeout: 120_000 }, async () => {
  await withTwoServers(async ({ principal, outro, project, env }) => {
    await principal.stop();
    const session = rpc(project, env);
    try {
      session.send({ id: "1", type: "get_state" });
      const state = await session.until((e) => e.type === "response" && e.command === "get_state");
      assert.equal(state.data.model.provider, "castaway-principal", JSON.stringify(state.data.model));
      session.send({ id: "2", type: "prompt", message: "teste" });
      const answer = await session.until(assistantEnd);
      assert.equal(answer.message.stopReason, "error");
      assert.match(answer.message.errorMessage, /"principal" server/);
      assert.equal(outro.seen.chats, 0);
    } finally {
      await session.close();
    }
  });
});

test("the active server on and the other off: it works, the other is not asked and not mentioned", { timeout: 120_000 }, async () => {
  await withTwoServers(async ({ principal, outro, project, env }) => {
    const listsBefore = outro.seen.lists;
    const first = await run(["--no-session", "-p", "teste"], project, env);
    assert.equal(first.code, 0, first.err);
    assert.match(first.out, /answer from principal/);
    assert.equal(outro.seen.lists, listsBefore, "the other server was asked at startup");

    await outro.stop();
    const second = await run(["--no-session", "-p", "teste"], project, env);
    assert.equal(second.code, 0, second.err);
    assert.match(second.out, /answer from principal/);
    assert.doesNotMatch(second.out + second.err, /outro/);
    assert.equal(principal.seen.chats, 2);
  });
});

test("picking the other server in /server works, also when the active one is off", { timeout: 120_000 }, async () => {
  await withTwoServers(async ({ principal, outro, project, env }) => {
    await principal.stop();
    const session = rpc(project, env);
    try {
      session.send({ id: "1", type: "prompt", message: "/server" });
      const menu = await session.until((e) => e.type === "extension_ui_request" && e.method === "select");
      const choice = menu.options.find((/** @type {string} */ o) => o.includes("outro: m-outro"));
      assert.ok(choice, JSON.stringify(menu.options));
      session.send({ type: "extension_ui_response", id: menu.id, value: choice });
      await session.until((e) => e.type === "response" && e.command === "prompt");
      session.send({ id: "2", type: "prompt", message: "teste" });
      const answer = await session.until(assistantEnd);
      assert.equal(answer.message.provider, "castaway-outro");
      assert.equal(outro.seen.chats, 1);
    } finally {
      await session.close();
    }
  });
});

test("a mode set to the other server's model still switches to it, and back", { timeout: 120_000 }, async () => {
  await withTwoServers(async ({ principal, outro, project, env, save }) => {
    save({ modeModels: { plan: "castaway-outro/m-outro" } });
    const session = rpc(project, env);
    try {
      session.send({ id: "1", type: "prompt", message: "/mode plan" });
      await session.until((e) => e.type === "response" && e.command === "prompt");
      session.send({ id: "2", type: "prompt", message: "teste" });
      assert.equal((await session.until(assistantEnd)).message.provider, "castaway-outro");
      await session.until((e) => e.type === "agent_settled");
      session.send({ id: "3", type: "prompt", message: "/mode normal" });
      await session.until((e) => e.type === "response" && e.command === "prompt" && e.id === "3");
      session.send({ id: "4", type: "prompt", message: "teste" });
      assert.equal((await session.until(assistantEnd)).message.provider, "castaway-principal");
      assert.deepEqual([principal.seen.chats, outro.seen.chats], [1, 1]);
    } finally {
      await session.close();
    }
  });
});

test("a resumed conversation stays on the server it was using", { timeout: 120_000 }, async () => {
  await withTwoServers(async ({ principal, outro, project, env, save }) => {
    save({ active: "outro" });
    const first = await run(["-p", "teste"], project, env);
    assert.equal(first.code, 0, first.err);
    assert.match(first.out, /answer from outro/);

    save({ active: "principal" });
    const again = await run(["-c", "-p", "teste"], project, env);
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /answer from outro/);
    assert.equal(principal.seen.chats, 0);

    // Its server off: an error, and the conversation does not move to the active one.
    await outro.stop();
    const off = await run(["-c", "-p", "teste"], project, env);
    assert.notEqual(off.code, 0, off.out);
    assert.match(off.err, /"outro" server/);
    assert.equal(principal.seen.chats, 0);
  });
});

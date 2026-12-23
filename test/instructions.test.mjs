import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findSources,
  hashText,
  pendingSources,
  projectRoot,
  selectContextFiles,
} from "../extensions/instructions/select.ts";
import { distill, quickEffort, stripFence } from "../extensions/instructions/distill.ts";
import { fakeServer } from "./helpers/fake-server.mjs";

const BIG = "- rule\n".repeat(200);

function layout() {
  const home = mkdtempSync(join(tmpdir(), "c4q-home-"));
  const agent = join(home, ".castaway");
  const repo = join(home, "Dev", "proj");
  const sub = join(repo, "src", "deep");
  mkdirSync(agent, { recursive: true });
  mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(home, "AGENTS.md"), BIG);
  writeFileSync(join(home, "Dev", "AGENTS.md"), "middle folder rules");
  writeFileSync(join(repo, "CLAUDE.md"), BIG + "project");
  return { home, agent, repo, sub, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

test("project root is the nearest git folder, never above home", () => {
  const l = layout();
  try {
    assert.equal(projectRoot(l.sub, l.home), l.repo);
    assert.equal(projectRoot(join(l.home, "Dev"), l.home), join(l.home, "Dev"));
  } finally {
    l.cleanup();
  }
});

test("sources: personal + project; a manual Castaway file replaces the personal one", () => {
  const l = layout();
  try {
    assert.deepEqual(findSources(l.sub, l.home, l.agent), {
      personal: join(l.home, "AGENTS.md"),
      project: join(l.repo, "CLAUDE.md"),
    });
    writeFileSync(join(l.agent, "AGENTS.md"), "short rules");
    assert.deepEqual(findSources(l.sub, l.home, l.agent), {
      manual: join(l.agent, "AGENTS.md"),
      project: join(l.repo, "CLAUDE.md"),
    });
  } finally {
    l.cleanup();
  }
});

test("pending: big files without a decision for their current content", () => {
  const l = layout();
  try {
    const sources = findSources(l.sub, l.home, l.agent);
    assert.equal(pendingSources(sources, {}).length, 2);
    const decided = { [join(l.home, "AGENTS.md")]: { hash: hashText(BIG), mode: "original" } };
    assert.deepEqual(pendingSources(sources, /** @type {any} */ (decided)), [join(l.repo, "CLAUDE.md")]);
    writeFileSync(join(l.home, "AGENTS.md"), BIG + "changed");
    assert.equal(pendingSources(sources, /** @type {any} */ (decided)).length, 2);
  } finally {
    l.cleanup();
  }
});

test("selection drops middle folders and swaps in approved summaries", () => {
  const l = layout();
  try {
    const sources = findSources(l.sub, l.home, l.agent);
    const files = [
      { path: join(l.home, "AGENTS.md"), content: BIG },
      { path: join(l.home, "Dev", "AGENTS.md"), content: "middle folder rules" },
      { path: join(l.repo, "CLAUDE.md"), content: BIG + "project" },
    ];
    /** @type {any} */
    const decisions = {
      [join(l.home, "AGENTS.md")]: { hash: hashText(BIG), mode: "condensed", summary: "- short" },
      [join(l.repo, "CLAUDE.md")]: { hash: "stale", mode: "condensed", summary: "- old" },
    };
    const out = selectContextFiles(files, sources, decisions);
    assert.equal(out.length, 2);
    assert.equal(out[0]?.content, "- short");
    assert.match(out[0]?.path ?? "", /condensed by Castaway/);
    assert.equal(out[1]?.content, BIG + "project", "stale summary is ignored");
    assert.equal(selectContextFiles(files, sources, decisions, true).length, 3);
  } finally {
    l.cleanup();
  }
});

test("quick effort picks the lowest accepted level", () => {
  assert.equal(quickEffort({ kind: "levels", levels: ["high", "low", "xhigh"] }), "low");
  assert.equal(quickEffort({ kind: "any" }), "low");
  assert.equal(quickEffort({ kind: "none" }), undefined);
});

test("distill sends the file and returns the model's text without fences", async () => {
  const s = await fakeServer({
    "POST /v1/chat/completions": () => ({ body: { choices: [{ message: { content: "```markdown\n- Call the user Ritter\n```" } }] } }),
  });
  try {
    const out = await distill({ baseUrl: s.baseUrl, model: "m", apiKey: "k", reasoning: { kind: "any" } }, "long file");
    assert.equal(out, "- Call the user Ritter");
    const sent = s.requests[0]?.body;
    assert.equal(sent.messages[1].content, "long file");
    assert.equal(sent.reasoning_effort, "low");
    assert.equal(s.requests[0]?.headers.authorization, "Bearer k");
  } finally {
    await s.close();
  }
});

test("strips only a wrapping fence", () => {
  assert.equal(stripFence("- a\n```js\nx\n```"), "- a\n```js\nx\n```");
});

import { canonical, findInstructionFile as findFile, selectContextFiles as select } from "../extensions/instructions/select.ts";

test("lowercase instruction files are found and added when Pi missed them", () => {
  const dir = mkdtempSync(join(tmpdir(), "c4q-lower-"));
  try {
    writeFileSync(join(dir, "agents.md"), "Use tabs.");
    const found = findFile(dir);
    assert.ok(found && canonical(found).toLowerCase().endsWith("agents.md"));
    const out = select([], { project: found }, {});
    assert.equal(out.length, 1);
    assert.equal(out[0]?.content, "Use tabs.");
    // When Pi also lists it under another spelling, it is still sent once.
    const again = select([{ path: join(dir, "AGENTS.md"), content: "Use tabs." }], { project: found }, {});
    assert.equal(again.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

import { DISTILL_SYSTEM, reviewTitle, splitConflicts } from "../extensions/instructions/distill.ts";

test("contradictory rules are reported apart from the condensed text", () => {
  assert.match(DISTILL_SYSTEM, /contradict[\s\S]*CONFLICT:/);
  const out = splitConflicts(
    [
      "- Always answer in Portuguese.",
      "- Never use em dashes.",
      "",
      'CONFLICT: "Always answer in Portuguese" / "Reply in English"',
      '- **Conflict:** "Use tabs" vs "Use two spaces"',
      "conflict : short",
    ].join("\n"),
  );
  assert.equal(out.summary, "- Always answer in Portuguese.\n- Never use em dashes.");
  assert.deepEqual(out.conflicts, ['"Always answer in Portuguese" / "Reply in English"', '"Use tabs" vs "Use two spaces"', "short"]);

  // No marker: nothing changes. A rule that merely mentions conflicts stays.
  const plain = "- Resolve merge conflicts: ask first.\n- Be brief.";
  assert.deepEqual(splitConflicts(plain), { summary: plain, conflicts: [] });
  // Only markers: the text is kept as it came, so the user still sees something to edit.
  assert.deepEqual(splitConflicts("CONFLICT: a / b"), { summary: "CONFLICT: a / b", conflicts: [] });
});

test("the review question lists the contradictions found", () => {
  const none = reviewTitle("~/AGENTS.md", 900, 200, []);
  assert.equal(none, "Condensed ~/AGENTS.md: 900 → 200 tokens. Save to use it; cancel to keep the original.");
  const some = reviewTitle("~/AGENTS.md", 900, 200, ['"Use tabs" / "Use two spaces"', "a / b"]);
  assert.match(some, /^Condensed ~\/AGENTS\.md: 900 → 200 tokens\./);
  assert.match(some, /2 rules in this file contradict each other[\s\S]*⚠ "Use tabs" \/ "Use two spaces"\n⚠ a \/ b/);
  assert.match(some, /Save to use it; cancel to keep the original\.$/);
  assert.match(reviewTitle("f", 1, 1, ["a / b"]), /1 rule in this file contradicts another/);
});

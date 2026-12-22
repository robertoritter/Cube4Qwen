import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compactTools, SHORT } from "../extensions/compact-tools/compact.ts";

const original = {
  model: "m",
  messages: [{ role: "user", content: "hi" }],
  tools: [
    {
      type: "function",
      function: {
        name: "edit",
        description: "A very long original description ".repeat(10),
        parameters: {
          type: "object",
          required: ["path", "edits"],
          properties: {
            path: { type: "string", description: "Path to the file to edit (relative or absolute)" },
            edits: {
              type: "array",
              description: "long",
              items: {
                type: "object",
                properties: {
                  oldText: { type: "string", description: "long old" },
                  newText: { type: "string", description: "long new" },
                },
              },
            },
            future: { type: "string", description: "a parameter Pi may add later" },
          },
        },
      },
    },
    { type: "function", function: { name: "custom_tool", description: "keep me", parameters: {} } },
  ],
};

test("shortens known tools and leaves everything else as it was", () => {
  /** @type {any} */
  const out = compactTools(original);
  const edit = out.tools[0].function;
  assert.equal(edit.description, SHORT.edit?.description);
  assert.equal(edit.parameters.properties.path.description, "File path");
  assert.equal(edit.parameters.properties.edits.items.properties.oldText.description, "Current text, exact and unique in the file");
  assert.equal(edit.parameters.properties.future.description, "a parameter Pi may add later");
  assert.deepEqual(edit.parameters.required, ["path", "edits"]);
  assert.equal(out.tools[1].function.description, "keep me");
  assert.deepEqual(out.messages, original.messages);
  assert.match(original.tools[0]?.function.description ?? "", /very long/, "input is not mutated");
});

test("payloads without tools pass through", () => {
  const p = { model: "m", messages: [] };
  assert.equal(compactTools(p), p);
  assert.equal(compactTools(null), null);
});

test("on a real Pi request dump, tool text shrinks by at least 40%", (t) => {
  let dump;
  try {
    dump = JSON.parse(readFileSync(".debug/request.json", "utf8"));
  } catch {
    return t.skip("no local dump (e.g. CI)");
  }
  /** @type {any} */
  const edit = dump.tools?.find((/** @type {any} */ x) => x.function?.name === "edit");
  if (edit?.function?.description === SHORT.edit?.description) return t.skip("dump already has the short descriptions");
  const before = JSON.stringify(dump.tools).length;
  /** @type {any} */
  const out = compactTools(dump);
  const after = JSON.stringify(out.tools).length;
  assert.ok(after < before * 0.6, `${before} -> ${after}`);
});

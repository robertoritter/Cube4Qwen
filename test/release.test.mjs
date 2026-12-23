import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (/** @type {string} */ path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("the release workflow publishes with OIDC, after the checks, with no stored token", () => {
  const workflow = read(".github/workflows/release.yml");
  assert.match(workflow, /tags: \["v\*"\]/);
  assert.match(workflow, /id-token: write/);
  assert.doesNotMatch(workflow, /NODE_AUTH_TOKEN|NPM_TOKEN|secrets\.|registry-url:/);
  const steps = ["npm ci\n", "npm run typecheck\n", "npm test\n", "npm publish"].map((step) => workflow.indexOf(`run: ${step}`));
  assert.ok(steps.every((at) => at > 0), "every step is there");
  assert.deepEqual(steps, [...steps].sort((a, b) => a - b), "publish comes last");
});

test("package.json names the repository npm checks the publisher against", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.repository?.url, "git+https://github.com/robertoritter/castaway.git");
});

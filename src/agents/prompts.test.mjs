import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "prompts.ts"), "utf8");

test("SuperMeLiaison prompt requires a human gate and never approximates missing profiles", () => {
  assert.match(src, /SuperMeLiaison:/);
  assert.match(src, /Wait for Marquis to say yes/);
  assert.match(src, /never approximated/);
  assert.match(src, /prior_ask_ref/);
  assert.match(src, /Adaption is out of scope/);
});

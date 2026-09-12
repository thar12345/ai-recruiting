import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  syntheticPromptVersionFloor,
  syntheticPromptVersionNumber,
} from "./synthetic-prompt-versions.ts";

const postgresIntegerMaximum = 2_147_483_647;

test("synthetic prompt versions stay inside the reserved integer range", () => {
  assert.equal(
    syntheticPromptVersionNumber("00000000-0000-4000-8000-000000000000"),
    syntheticPromptVersionFloor,
  );
  const highest = syntheticPromptVersionNumber(
    "ffffffff-ffff-4fff-bfff-ffffffffffff",
  );
  assert.equal(highest, syntheticPromptVersionFloor + 0x0fffffff);
  assert.ok(highest <= postgresIntegerMaximum);
});

test("a synthetic prompt version refuses an identifier that is not a UUID", () => {
  for (const identifier of ["", "strategy", "FFFFFFF-uppercase"])
    assert.throws(() => syntheticPromptVersionNumber(identifier));
});

test("every reviewed seed prompt is numbered below the reserved range", () => {
  const directory = fileURLToPath(
    new URL("../../supabase/migrations/", import.meta.url),
  );
  let seeded = 0;
  for (const file of readdirSync(directory)) {
    if (!file.endsWith(".sql")) continue;
    const sql = readFileSync(`${directory}${file}`, "utf8");
    for (const statement of sql.matchAll(
      /insert\s+into\s+app\.ai_prompt_versions\s*\(([^)]*)\)\s*(?:values|select)\s*\(?([\s\S]*?);/giu,
    )) {
      const columns = (statement[1] ?? "")
        .split(",")
        .map((column) => column.trim());
      const versionIndex = columns.indexOf("version_number");
      if (versionIndex === -1) continue;
      for (const literal of (statement[2] ?? "").matchAll(/\b\d+\b/gu)) {
        seeded++;
        assert.ok(Number(literal[0]) < syntheticPromptVersionFloor);
      }
    }
  }
  assert.ok(seeded > 0);
});

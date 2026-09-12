import assert from "node:assert/strict";
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";

const input = {
  caseId: "search_semantics",
  requestChecksum: "a".repeat(64),
  sourceSha: "b".repeat(40),
};

test("a crashed canary retains its claim across handles and source revisions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "provena-a5-journal-"));
  try {
    const first = createA5CanaryJournal(directory, undefined);
    assert.equal(await first.claim(input), true);
    await first.close();
    const second = createA5CanaryJournal(directory, undefined);
    assert.equal(
      await second.claim({ ...input, sourceSha: "c".repeat(40) }),
      false,
    );
    await second.close();
    const names = await readdir(directory);
    assert.equal(names.length, 1);
    const lines = (await readFile(join(directory, names[0]!), "utf8"))
      .trim()
      .split("\n");
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]!).state, "possible_dispatch");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("journal appends aggregate evidence without removing the dispatch claim", async () => {
  const directory = await mkdtemp(join(tmpdir(), "provena-a5-journal-"));
  const journal = createA5CanaryJournal(directory, undefined);
  try {
    assert.equal(await journal.claim(input), true);
    await journal.finish({ calls: 1, actualMilliCredits: null });
    const names = await readdir(directory);
    const lines = (await readFile(join(directory, names[0]!), "utf8"))
      .trim()
      .split("\n");
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[0]!).state, "possible_dispatch");
    assert.deepEqual(JSON.parse(lines[1]!).report, {
      calls: 1,
      actualMilliCredits: null,
    });
  } finally {
    await journal.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("versioned case ids claim while path-like case ids write nothing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "provena-a5-journal-"));
  try {
    for (const caseId of ["projection_v2_shape", "prompt_v3_engineer"]) {
      const journal = createA5CanaryJournal(directory, undefined);
      assert.equal(await journal.claim({ ...input, caseId }), true);
      await journal.close();
    }
    for (const caseId of ["../escape", "case.v2", "Case_v2", "2_case", ""]) {
      const journal = createA5CanaryJournal(directory, undefined);
      assert.equal(await journal.claim({ ...input, caseId }), false);
      await journal.close();
    }
    assert.deepEqual((await readdir(directory)).sort(), [
      `projection_v2_shape-${input.requestChecksum}.jsonl`,
      `prompt_v3_engineer-${input.requestChecksum}.jsonl`,
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("journal refuses public permissions and symbolic directories", async () => {
  const parent = await mkdtemp(join(tmpdir(), "provena-a5-journal-"));
  const alias = `${parent}-alias`;
  try {
    await chmod(parent, 0o755);
    await assert.rejects(
      createA5CanaryJournal(parent, undefined).claim(input),
      /Unsafe canary journal directory/u,
    );
    await chmod(parent, 0o700);
    await symlink(parent, alias);
    await assert.rejects(
      createA5CanaryJournal(alias, undefined).claim(input),
      /Unsafe canary journal directory/u,
    );
  } finally {
    await rm(alias, { force: true });
    await rm(parent, { recursive: true, force: true });
  }
});

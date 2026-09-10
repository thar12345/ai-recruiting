import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";

const sourceFiles = [
  "scripts/providers/a5-canary-source.ts",
  "scripts/providers/a5-canary-journal.ts",
  "scripts/providers/a5-crustdata-canary-account.ts",
  "scripts/providers/a5-import-canary.ts",
  "scripts/providers/a5-import-canary-core.ts",
  "scripts/providers/a5-crustdata-probe.ts",
  "scripts/providers/a5-crustdata-probe-configuration.ts",
  "packages/config/src/crust-probe.ts",
  "packages/config/src/a5-scoring-probe.ts",
  "packages/integrations/src/crust/candidate-import-lookup.ts",
  "packages/application/src/sourcing-strategy-ai-policy.ts",
  "scripts/providers/a5-search-canary.ts",
  "scripts/providers/a5-search-canary-core.ts",
  "scripts/providers/a5-scoring-canary.ts",
  "scripts/providers/a5-scoring-canary-core.ts",
  "supabase/migrations/20260909010000_activate_candidate_scoring.sql",
];
const failure = /^Canary source verification unavailable\.$/u;

function git(root: string, args: readonly string[]) {
  return execFileSync(
    "git",
    [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgSign=false",
      "-c",
      "user.name=Synthetic Canary Test",
      "-c",
      "user.email=canary@example.invalid",
      ...args,
    ],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
}

async function fixture(untracked?: string) {
  const parent = await mkdtemp(join(tmpdir(), "provena-a5-source-"));
  const root = join(parent, "repository");
  await mkdir(root);
  git(root, ["init", "--quiet"]);
  for (const name of sourceFiles) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), "// Synthetic source fixture.\n");
  }
  git(root, ["add", "--", ...sourceFiles.filter((name) => name !== untracked)]);
  git(root, ["commit", "--quiet", "-m", "create synthetic source fixture"]);
  return { parent, root, sourceSha: git(root, ["rev-parse", "HEAD"]) };
}

test("two worktrees and source revisions share one non-repeatable canary journal", async () => {
  const source = await fixture();
  const secondRoot = join(source.parent, "second-worktree");
  let firstJournal: ReturnType<typeof createA5CanaryJournal> | undefined;
  let secondJournal: ReturnType<typeof createA5CanaryJournal> | undefined;
  try {
    git(source.root, ["worktree", "add", "--quiet", "--detach", secondRoot]);
    await writeFile(
      join(source.root, "README.md"),
      "Synthetic new revision.\n",
    );
    git(source.root, ["add", "--", "README.md"]);
    git(source.root, ["commit", "--quiet", "-m", "record synthetic revision"]);
    const currentSha = git(source.root, ["rev-parse", "HEAD"]);
    const first = verifyA5CanarySource({
      root: source.root,
      kind: "search",
      expectedSourceSha: currentSha,
    });
    const second = verifyA5CanarySource({
      root: secondRoot,
      kind: "search",
      expectedSourceSha: source.sourceSha,
    });
    assert.equal(first.journalDirectory, second.journalDirectory);
    assert.equal(first.sourceSha, currentSha);
    assert.equal(second.sourceSha, source.sourceSha);
    firstJournal = createA5CanaryJournal(first.journalDirectory, undefined);
    secondJournal = createA5CanaryJournal(second.journalDirectory, undefined);
    const request = {
      caseId: "search_semantics",
      requestChecksum: "a".repeat(64),
    };
    assert.equal(
      await firstJournal.claim({ ...request, sourceSha: first.sourceSha }),
      true,
    );
    await firstJournal.close();
    assert.equal(
      await secondJournal.claim({ ...request, sourceSha: second.sourceSha }),
      false,
    );
  } finally {
    await firstJournal?.close();
    await secondJournal?.close();
    await rm(source.parent, { recursive: true, force: true });
  }
});

for (const kind of ["search", "scoring", "import"] as const) {
  for (const helper of [
    "scripts/providers/a5-crustdata-probe.ts",
    "scripts/providers/a5-crustdata-probe-configuration.ts",
  ]) {
    test(`${kind} refuses an untracked required ${helper}`, async () => {
      const source = await fixture(helper);
      try {
        assert.equal(git(source.root, ["diff", "HEAD", "--"]), "");
        assert.throws(
          () =>
            verifyA5CanarySource({
              root: source.root,
              kind,
              expectedSourceSha: source.sourceSha,
            }),
          { message: failure },
        );
      } finally {
        await rm(source.parent, { recursive: true, force: true });
      }
    });
  }
}

test("source mismatch and modified credential helper return one fixed error", async () => {
  const source = await fixture();
  try {
    assert.throws(
      () =>
        verifyA5CanarySource({
          root: source.root,
          kind: "search",
          expectedSourceSha: "0".repeat(40),
        }),
      { message: failure },
    );
    await writeFile(
      join(
        source.root,
        "scripts/providers/a5-crustdata-probe-configuration.ts",
      ),
      "PRIVATE_SOURCE_SENTINEL\n",
    );
    assert.throws(
      () =>
        verifyA5CanarySource({
          root: source.root,
          kind: "search",
          expectedSourceSha: source.sourceSha,
        }),
      { message: failure },
    );
  } finally {
    await rm(source.parent, { recursive: true, force: true });
  }
});

test("an untracked transitive provider helper cannot escape source verification", async () => {
  const source = await fixture();
  try {
    await writeFile(
      join(source.root, "packages/integrations/src/crust/untracked-helper.ts"),
      "// Synthetic unreviewed helper.\n",
    );
    assert.throws(
      () =>
        verifyA5CanarySource({
          root: source.root,
          kind: "import",
          expectedSourceSha: source.sourceSha,
        }),
      { message: failure },
    );
  } finally {
    await rm(source.parent, { recursive: true, force: true });
  }
});

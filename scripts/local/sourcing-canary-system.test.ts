import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import {
  failedPredecessorEvidenceVerified,
  firstSourcingCanaryAttemptNumber,
  localSourcingCanaryAttemptEvidenceRepoPath,
  localSourcingCanaryEvidencePath,
  localSourcingCanaryExecuteEvidenceRepoPath,
  parseSourcingCanaryAttemptNumber,
  prepareSourcingCanaryRehearsalOutput,
  resolveSourcingCanaryRehearsalOutput,
  sourcingCanaryAttemptFormat,
  sourcingCanaryAttemptTarget,
  sourcingCanaryExecuteFormat,
  sourcingCanaryOwnEvidencePath,
  sourcingCanaryRehearsalFormat,
} from "./sourcing-canary-system.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import { writeCanaryEvidenceFile } from "./ai-account-canary.js";

function sha256(contents: string | Buffer): string {
  return createHash("sha256").update(contents).digest("hex");
}

describe("sourcing canary execute predecessor", () => {
  let directory: string;
  before(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "sourcing-canary-system-"));
  });
  after(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  async function evidence(
    name: string,
    body: Record<string, unknown>,
  ): Promise<{ contents: string; file: string }> {
    const file = path.join(directory, name);
    const contents = `${JSON.stringify(body, null, 2)}\n`;
    await writeFile(file, contents);
    return { contents, file };
  }

  it("names the Exa cohort's formats and starts a fresh chain", () => {
    assert.equal(sourcingCanaryExecuteFormat, "local-sourcing-canary-v2");
    assert.equal(
      sourcingCanaryAttemptFormat,
      "local-sourcing-canary-attempt-v2",
    );
    assert.equal(
      path.basename(localSourcingCanaryEvidencePath),
      "LOCAL_SOURCING_CANARY_EVIDENCE.json",
    );
  });

  it("accepts a failed local-sourcing-canary-v2 report whose hash matches", async () => {
    const { contents, file } = await evidence("failed.json", {
      formatVersion: "local-sourcing-canary-v2",
      status: "failed",
    });
    assert.equal(
      await failedPredecessorEvidenceVerified(file, sha256(contents)),
      true,
    );
  });

  it("refuses a Crust-era report, whose format is the previous cohort's", async () => {
    const { contents, file } = await evidence("crust-era.json", {
      formatVersion: "local-sourcing-canary-v1",
      status: "failed",
    });
    assert.equal(
      await failedPredecessorEvidenceVerified(file, sha256(contents)),
      false,
    );
  });

  it("refuses a hash mismatch", async () => {
    const { file } = await evidence("altered.json", {
      formatVersion: "local-sourcing-canary-v2",
      status: "failed",
    });
    assert.equal(
      await failedPredecessorEvidenceVerified(file, sha256("other")),
      false,
    );
  });

  for (const status of ["passed", "running", "blocked", "preview"]) {
    it(`refuses a ${status} predecessor even when its hash matches`, async () => {
      const { contents, file } = await evidence(`${status}.json`, {
        formatVersion: "local-sourcing-canary-v2",
        status,
      });
      assert.equal(
        await failedPredecessorEvidenceVerified(file, sha256(contents)),
        false,
      );
    });
  }

  it("refuses a report of another format", async () => {
    const { contents, file } = await evidence("format.json", {
      formatVersion: "local-ai-account-canary-v1",
      status: "failed",
    });
    assert.equal(
      await failedPredecessorEvidenceVerified(file, sha256(contents)),
      false,
    );
  });

  it("refuses a missing file, malformed JSON and a symlink", async () => {
    assert.equal(
      await failedPredecessorEvidenceVerified(
        path.join(directory, "absent.json"),
        sha256(""),
      ),
      false,
    );
    const malformed = path.join(directory, "malformed.json");
    await writeFile(malformed, "{not json");
    assert.equal(
      await failedPredecessorEvidenceVerified(malformed, sha256("{not json")),
      false,
    );
    const { contents, file } = await evidence("target.json", {
      formatVersion: "local-sourcing-canary-v2",
      status: "failed",
    });
    const link = path.join(directory, "link.json");
    await symlink(file, link);
    assert.equal(
      await failedPredecessorEvidenceVerified(link, sha256(contents)),
      false,
    );
  });
});

describe("sourcing canary attempt chain", () => {
  const pinned = "a".repeat(64);

  it("serves attempt numbers from two up, as plain integers only", () => {
    assert.equal(firstSourcingCanaryAttemptNumber, 2);
    assert.equal(parseSourcingCanaryAttemptNumber("2"), 2);
    assert.equal(parseSourcingCanaryAttemptNumber("3"), 3);
    assert.equal(parseSourcingCanaryAttemptNumber("99"), 99);
    for (const value of [
      "",
      "0",
      "1",
      "02",
      "03",
      "3.0",
      "-3",
      "+3",
      "3 ",
      "0x3",
      "100",
      "1e1",
      "three",
    ]) {
      assert.equal(parseSourcingCanaryAttemptNumber(value), null, value);
    }
  });

  it("names each attempt's own evidence file", () => {
    assert.equal(
      localSourcingCanaryAttemptEvidenceRepoPath(3),
      "scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_ATTEMPT_3_EVIDENCE.json",
    );
    assert.equal(
      path.basename(sourcingCanaryAttemptTarget(7, pinned).evidencePath),
      "LOCAL_SOURCING_CANARY_ATTEMPT_7_EVIDENCE.json",
    );
  });

  it("makes the execute file the predecessor of attempt 2", () => {
    const target = sourcingCanaryAttemptTarget(2, pinned);
    assert.equal(target.attempt, 2);
    assert.equal(
      target.predecessorRepoPath,
      localSourcingCanaryExecuteEvidenceRepoPath,
    );
    assert.equal(
      target.predecessorRepoPath,
      "scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_EVIDENCE.json",
    );
    assert.equal(target.predecessorPath, localSourcingCanaryEvidencePath);
    assert.equal(target.predecessorFormat, sourcingCanaryExecuteFormat);
    assert.equal(target.predecessorAttempt, null);
    assert.equal(target.predecessorSha256, pinned);
  });

  it("makes attempt N-1's own file the predecessor of attempt N from three up", () => {
    for (const attempt of [3, 4, 12]) {
      const target = sourcingCanaryAttemptTarget(attempt, pinned);
      assert.equal(
        target.predecessorRepoPath,
        `scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_ATTEMPT_${attempt - 1}_EVIDENCE.json`,
      );
      assert.equal(target.predecessorFormat, sourcingCanaryAttemptFormat);
      assert.equal(target.predecessorAttempt, attempt - 1);
      assert.notEqual(target.predecessorPath, target.evidencePath);
    }
  });

  it("guards a phase by its own evidence file", () => {
    const target = sourcingCanaryAttemptTarget(4, pinned);
    assert.equal(
      sourcingCanaryOwnEvidencePath("attempt", target),
      target.evidencePath,
    );
    assert.equal(
      sourcingCanaryOwnEvidencePath("initial", undefined),
      localSourcingCanaryEvidencePath,
    );
    assert.throws(() => sourcingCanaryOwnEvidencePath("attempt", undefined));
  });

  describe("predecessor verification", () => {
    let directory: string;
    before(async () => {
      directory = await mkdtemp(path.join(tmpdir(), "sourcing-canary-chain-"));
    });
    after(async () => {
      await rm(directory, { force: true, recursive: true });
    });

    async function evidence(
      name: string,
      body: Record<string, unknown>,
    ): Promise<{ contents: string; file: string }> {
      const file = path.join(directory, name);
      const contents = `${JSON.stringify(body, null, 2)}\n`;
      await writeFile(file, contents);
      return { contents, file };
    }

    it("accepts a failed execute report for attempt 2 and nothing else's format", async () => {
      const { contents, file } = await evidence("execute.json", {
        formatVersion: sourcingCanaryExecuteFormat,
        status: "failed",
      });
      assert.equal(
        await failedPredecessorEvidenceVerified(file, sha256(contents), {
          formatVersion: sourcingCanaryExecuteFormat,
        }),
        true,
      );
      assert.equal(
        await failedPredecessorEvidenceVerified(file, sha256(contents), {
          attempt: 2,
          formatVersion: sourcingCanaryAttemptFormat,
        }),
        false,
      );
    });

    it("accepts a failed attempt report only when it names the expected attempt", async () => {
      const { contents, file } = await evidence("attempt-3.json", {
        attempt: 3,
        formatVersion: sourcingCanaryAttemptFormat,
        status: "failed",
      });
      const expected = {
        attempt: 3,
        formatVersion: sourcingCanaryAttemptFormat,
      };
      assert.equal(
        await failedPredecessorEvidenceVerified(
          file,
          sha256(contents),
          expected,
        ),
        true,
      );
      assert.equal(
        await failedPredecessorEvidenceVerified(file, sha256(contents), {
          ...expected,
          attempt: 4,
        }),
        false,
      );
      assert.equal(
        await failedPredecessorEvidenceVerified(file, sha256(contents), {
          formatVersion: sourcingCanaryExecuteFormat,
        }),
        false,
      );
    });

    for (const status of ["passed", "running", "blocked", "preview"]) {
      it(`refuses a ${status} attempt predecessor even when its hash matches`, async () => {
        const { contents, file } = await evidence(`attempt-${status}.json`, {
          attempt: 3,
          formatVersion: sourcingCanaryAttemptFormat,
          status,
        });
        assert.equal(
          await failedPredecessorEvidenceVerified(file, sha256(contents), {
            attempt: 3,
            formatVersion: sourcingCanaryAttemptFormat,
          }),
          false,
        );
      });
    }

    it("refuses a hash the operator mistyped, a symlink and a missing file", async () => {
      const { contents, file } = await evidence("attempt-typo.json", {
        attempt: 3,
        formatVersion: sourcingCanaryAttemptFormat,
        status: "failed",
      });
      const expected = {
        attempt: 3,
        formatVersion: sourcingCanaryAttemptFormat,
      };
      assert.equal(
        await failedPredecessorEvidenceVerified(file, "f".repeat(64), expected),
        false,
      );
      const link = path.join(directory, "attempt-link.json");
      await symlink(file, link);
      assert.equal(
        await failedPredecessorEvidenceVerified(
          link,
          sha256(contents),
          expected,
        ),
        false,
      );
      assert.equal(
        await failedPredecessorEvidenceVerified(
          path.join(directory, "attempt-absent.json"),
          sha256(contents),
          expected,
        ),
        false,
      );
    });
  });
});

describe("sourcing canary rehearsal output", () => {
  let directory: string;
  before(async () => {
    directory = await mkdtemp(
      path.join(tmpdir(), "sourcing-canary-rehearsal-"),
    );
  });
  after(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it("names its own report format", () => {
    assert.equal(
      sourcingCanaryRehearsalFormat,
      "local-sourcing-canary-rehearsal-v2",
    );
  });

  it("accepts a .json file outside scripts/local/canary-evidence/, relative to the repository or absolute", () => {
    const relative = resolveSourcingCanaryRehearsalOutput(
      ".canary-rehearsal/nyc.json",
    );
    assert.equal(
      relative,
      path.join(localSupabaseIdentity.workdir, ".canary-rehearsal", "nyc.json"),
    );
    const absolute = path.join(directory, "report.json");
    assert.equal(resolveSourcingCanaryRehearsalOutput(absolute), absolute);
    // A name that merely starts like the evidence directory is not inside it.
    assert.notEqual(
      resolveSourcingCanaryRehearsalOutput(
        "scripts/local/canary-evidence-scratch/report.json",
      ),
      null,
    );
  });

  it("refuses anything inside scripts/local/canary-evidence/, however it is spelled, and anything not a .json file", () => {
    for (const out of [
      "scripts/local/canary-evidence/report.json",
      "scripts/local/canary-evidence/LOCAL_SOURCING_CANARY_ATTEMPT_4_EVIDENCE.json",
      "./scripts/local/canary-evidence/report.json",
      "scripts/local/canary-evidence/../canary-evidence/report.json",
      "scripts/local/canary-evidence/a/b/report.json",
      path.join(
        localSupabaseIdentity.workdir,
        "scripts/local/canary-evidence",
        "report.json",
      ),
      ".canary-rehearsal/report.txt",
      ".canary-rehearsal/report",
      "scripts/local/canary-evidence",
      "",
    ]) {
      assert.equal(resolveSourcingCanaryRehearsalOutput(out), null, out);
    }
  });

  it("creates the report directory and lets every write replace the last", async () => {
    const out = path.join(directory, "nested", "deeper", "report.json");
    await prepareSourcingCanaryRehearsalOutput(out);
    await writeCanaryEvidenceFile(out, '{"n":1}\n', false);
    await writeCanaryEvidenceFile(out, '{"n":2}\n', false);
    assert.equal(await readFile(out, "utf8"), '{"n":2}\n');
  });

  it("refuses a directory that reaches scripts/local/canary-evidence/ through a symlink", async () => {
    const link = path.join(directory, "into-evidence");
    await symlink(
      path.join(
        localSupabaseIdentity.workdir,
        "scripts",
        "local",
        "canary-evidence",
      ),
      link,
    );
    await assert.rejects(
      prepareSourcingCanaryRehearsalOutput(path.join(link, "report.json")),
      /canary-evidence\//u,
    );
  });

  it("gives a rehearsal no evidence file of its own", () => {
    assert.throws(() => sourcingCanaryOwnEvidencePath("rehearsal", undefined));
  });
});

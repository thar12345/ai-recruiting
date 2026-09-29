import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import {
  failedPredecessorEvidenceVerified,
  localSourcingCanaryContinuationEvidencePath,
  localSourcingCanaryEvidencePath,
  localSourcingCanaryPredecessorEvidenceRepoPath,
  localSourcingCanaryPredecessorEvidenceSha256,
} from "./sourcing-canary-system.js";

function sha256(contents: string | Buffer): string {
  return createHash("sha256").update(contents).digest("hex");
}

describe("sourcing canary continuation predecessor", () => {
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

  it("pins the committed first-attempt evidence to its exact bytes", async () => {
    assert.equal(
      localSourcingCanaryPredecessorEvidenceRepoPath,
      "docs/LOCAL_SOURCING_CANARY_EVIDENCE.json",
    );
    assert.equal(
      sha256(await readFile(localSourcingCanaryEvidencePath)),
      localSourcingCanaryPredecessorEvidenceSha256,
    );
    assert.equal(
      await failedPredecessorEvidenceVerified(
        localSourcingCanaryEvidencePath,
        localSourcingCanaryPredecessorEvidenceSha256,
      ),
      true,
    );
  });

  it("keeps the continuation's own evidence path distinct", () => {
    assert.equal(
      path.basename(localSourcingCanaryContinuationEvidencePath),
      "LOCAL_SOURCING_CANARY_CONTINUATION_EVIDENCE.json",
    );
    assert.notEqual(
      localSourcingCanaryContinuationEvidencePath,
      localSourcingCanaryEvidencePath,
    );
  });

  it("accepts a failed local-sourcing-canary-v1 report whose hash matches", async () => {
    const { contents, file } = await evidence("failed.json", {
      formatVersion: "local-sourcing-canary-v1",
      status: "failed",
    });
    assert.equal(
      await failedPredecessorEvidenceVerified(file, sha256(contents)),
      true,
    );
  });

  it("refuses a hash mismatch", async () => {
    const { file } = await evidence("altered.json", {
      formatVersion: "local-sourcing-canary-v1",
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
        formatVersion: "local-sourcing-canary-v1",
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
      formatVersion: "local-sourcing-canary-v1",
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

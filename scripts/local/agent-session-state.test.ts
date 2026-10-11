import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  AgentSessionActiveError,
  agentSessionDirectory,
  agentSessionRecordFor,
  agentSessionRecordName,
  agentStorageStateName,
  claimAgentSession,
  parseAgentSessionRecord,
  readAgentSession,
  releaseAgentSession,
  writeAgentStorageState,
} from "./agent-session-state.js";

function newRecord() {
  return agentSessionRecordFor({
    authUserId: randomUUID(),
    identityId: randomUUID(),
    memberId: randomUUID(),
  });
}

describe("agent session state", () => {
  let root: string;
  let directory: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "agent-session-"));
    directory = agentSessionDirectory(root);
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it("names synthetic addresses after the Member id", () => {
    const record = newRecord();
    assert.equal(record.email, `agent-${record.memberId}@example.invalid`);
    assert.equal(
      record.allowlistEmail,
      `agent-allowlist-${record.memberId}@example.invalid`,
    );
  });

  it("claims one session at a time and reads it back", async () => {
    const record = newRecord();
    await claimAgentSession(directory, record);

    assert.deepEqual(await readAgentSession(directory), record);
    await assert.rejects(
      claimAgentSession(directory, newRecord()),
      AgentSessionActiveError,
    );
    const mode = (await stat(path.join(directory, agentSessionRecordName)))
      .mode;
    assert.equal(mode & 0o777, 0o600);
  });

  it("reads no session when none was claimed", async () => {
    assert.equal(await readAgentSession(directory), null);
  });

  it("releases the record and storage state but keeps evidence", async () => {
    await claimAgentSession(directory, newRecord());
    const storageFile = await writeAgentStorageState(directory, {
      cookies: [],
      origins: [],
    });
    assert.equal((await stat(storageFile)).mode & 0o777, 0o600);
    const evidence = path.join(directory, "evidence.png");
    await writeFile(evidence, "synthetic");

    await releaseAgentSession(directory);

    assert.equal(await readAgentSession(directory), null);
    await assert.rejects(
      stat(path.join(directory, agentStorageStateName)),
      /ENOENT/u,
    );
    assert.equal(await readFile(evidence, "utf8"), "synthetic");
    await releaseAgentSession(directory);
  });

  it("rejects a record that could name a real Member", () => {
    const record = newRecord();
    for (const tampered of [
      { ...record, email: "person@example.com" },
      { ...record, allowlistEmail: "person@example.com" },
      { ...record, memberId: "not-a-uuid" },
      { ...record, version: 2 },
      { ...record, extra: true },
      null,
      [],
    ]) {
      assert.throws(() => parseAgentSessionRecord(tampered));
    }
  });
});

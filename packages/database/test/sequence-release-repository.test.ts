import { describe, expect, it, vi } from "vitest";

import {
  createSequenceReleaseRepository,
  SequenceReleaseRepositoryError,
  type SequenceReleaseQueryExecutor,
} from "../src/sequence-release-repository.ts";

const id = (suffix: number) =>
  `ab000000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const command = {
  sendingInboxId: id(1),
  providerCampaignId: id(2),
  candidateMemberIds: [id(3), id(4)],
  runId: id(5),
  slotKey: "2026-09-08T12:00Z",
  correlationId: id(6),
};
const result = {
  outcome: "released",
  batchId: id(7),
  releasedCount: 2,
  excluded: { schemaVersion: 1, excluded: [] },
  ledgerDay: "2026-09-08",
};

// vi.fn() erases the executor's generic row type, so wrap a typed property in a
// spy. A driver hands back unvalidated rows typed by the caller; the single
// widening cast below stands in for that and is exactly what the repository
// must not trust.
function executorReturning(rows: readonly unknown[] = []) {
  const host: { execute: SequenceReleaseQueryExecutor } = {
    execute: async <T = unknown>() => rows as readonly T[],
  };
  const spy = vi.spyOn(host, "execute");
  return { execute: host.execute, spy };
}

describe("sequence release repository", () => {
  it("binds the complete frozen release identity in one protected call", async () => {
    const { execute, spy } = executorReturning([result]);
    await expect(
      createSequenceReleaseRepository(execute).releaseMembers(command),
    ).resolves.toEqual(result);
    expect(spy).toHaveBeenCalledTimes(1);
    const call = spy.mock.calls[0]!;
    expect(call[0].join("?").replace(/\s+/gu, " ").trim()).toBe(
      'select released.outcome, released.batch_id as "batchId", released.released_count as "releasedCount", released.excluded_json as "excluded", released.ledger_day::text as "ledgerDay" from private.release_members( ?::uuid, ?::uuid, ?::uuid[], ?::uuid, ?::text, ?::uuid ) as released',
    );
    expect(call.slice(1)).toEqual([
      command.sendingInboxId,
      command.providerCampaignId,
      command.candidateMemberIds,
      command.runId,
      command.slotKey,
      command.correlationId,
    ]);
  });

  it("rejects malformed input without querying", async () => {
    const { execute, spy } = executorReturning();
    await expect(
      createSequenceReleaseRepository(execute).releaseMembers({
        ...command,
        candidateMemberIds: [],
      }),
    ).rejects.toEqual(new SequenceReleaseRepositoryError("invalid_input"));
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    { rows: [] },
    { rows: [result, result] },
    { rows: [{ ...result, providerPayload: "private" }] },
  ])("rejects malformed protected output", async ({ rows }) => {
    const { execute } = executorReturning(rows);
    await expect(
      createSequenceReleaseRepository(execute).releaseMembers(command),
    ).rejects.toEqual(new SequenceReleaseRepositoryError("invalid_result"));
  });
});

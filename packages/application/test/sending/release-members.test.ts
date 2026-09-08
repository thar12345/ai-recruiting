import { describe, expect, it, vi } from "vitest";

import {
  parseReleaseMembersCommand,
  parseReleaseMembersResult,
  releaseSequenceMembers,
  type SequenceReleaseStore,
} from "../../src/sending/release-members.ts";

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
const released = {
  outcome: "released" as const,
  batchId: id(7),
  releasedCount: 1,
  excluded: {
    schemaVersion: 1 as const,
    excluded: [{ membershipId: id(4), reason: "first_name_unusable" }],
  },
  ledgerDay: "2026-09-08",
};

describe("release sequence members", () => {
  it("accepts the exact worker command and preserves the frozen result", async () => {
    const store: SequenceReleaseStore = {
      releaseMembers: vi.fn(async () => released),
    };
    await expect(releaseSequenceMembers(store, command)).resolves.toEqual(
      released,
    );
    expect(store.releaseMembers).toHaveBeenCalledWith(command);
  });

  it.each([
    { ...command, candidateMemberIds: [] },
    { ...command, candidateMemberIds: [id(3), id(3)] },
    { ...command, slotKey: " " },
    { ...command, correlationId: "invalid" },
    { ...command, providerPayload: "private" },
  ])("rejects malformed or extra commands before the store", async (input) => {
    const store: SequenceReleaseStore = { releaseMembers: vi.fn() };
    expect(parseReleaseMembersCommand(input)).toBeNull();
    await expect(releaseSequenceMembers(store, input)).resolves.toMatchObject({
      outcome: "invalid_request",
    });
    expect(store.releaseMembers).not.toHaveBeenCalled();
  });

  it.each([
    { ...released, batchId: null },
    { ...released, releasedCount: -1 },
    { ...released, ledgerDay: "09/08/2026" },
    {
      ...released,
      excluded: {
        schemaVersion: 1,
        excluded: [{ membershipId: id(4), reason: "Bad reason" }],
      },
    },
    { ...released, providerResponse: "private" },
  ])("rejects malformed protected results", (result) => {
    expect(parseReleaseMembersResult(result)).toBeNull();
  });

  it("returns unavailable without retrying an uncertain committed command", async () => {
    const store: SequenceReleaseStore = {
      releaseMembers: vi.fn(async () => {
        throw new Error("connection lost after commit");
      }),
    };
    await expect(releaseSequenceMembers(store, command)).resolves.toMatchObject(
      { outcome: "unavailable" },
    );
    expect(store.releaseMembers).toHaveBeenCalledTimes(1);
  });

  it("preserves controlled exclusion accounting on an invalid mixed selection", () => {
    const result = {
      outcome: "invalid_request",
      batchId: null,
      releasedCount: null,
      excluded: {
        schemaVersion: 1,
        excluded: [
          { membershipId: id(8), reason: "membership_not_found" },
          { membershipId: id(9), reason: "membership_not_found" },
        ],
      },
      ledgerDay: "2026-09-08",
    };
    expect(parseReleaseMembersResult(result)).toEqual(result);
  });
});

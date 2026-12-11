import { describe, expect, it, vi } from "vitest";

import { createGoogleCalendarWorkerRepository } from "../src/google-calendar-repository.ts";

const connectionId = "10000000-0000-4000-8000-000000000001";
const claimToken = "10000000-0000-4000-8000-000000000002";
const publicId = "10000000-0000-4000-8000-000000000003";
const otherId = "10000000-0000-4000-8000-000000000004";
const channelId = "20000000-0000-4000-8000-0000000000c2";
const error = () => new Error("database_unavailable");
const value = (result: unknown) =>
  vi.fn().mockResolvedValue([{ value: result }]);
const repo = (
  execute: Parameters<typeof createGoogleCalendarWorkerRepository>[0],
) => createGoogleCalendarWorkerRepository(execute, error);
function call(execute: ReturnType<typeof vi.fn>) {
  const [strings, ...values] = execute.mock.calls[0] as [
    TemplateStringsArray,
    ...unknown[],
  ];
  return { text: strings.join("$"), values };
}

describe("Google Calendar sync database boundary", () => {
  it("claims one connection by id, identifiers only", async () => {
    const lettered = "abcdef00-0000-4000-8000-000000000005";
    const execute = value([{ connectionId: lettered }]);
    await expect(
      repo(execute).claimGoogleCalendarSync(lettered.toUpperCase(), claimToken),
    ).resolves.toEqual([{ connectionId: lettered }]);
    expect(call(execute)).toEqual({
      text: "select private.claim_google_calendar_sync($::uuid, $::uuid, $::integer) as value",
      values: [lettered, claimToken, 1],
    });
    await expect(
      repo(value([])).claimGoogleCalendarSync(connectionId, claimToken),
    ).resolves.toEqual([]);
  });

  it("refuses a claim result the door could not have produced", async () => {
    for (const result of [
      [{ connectionId, extra: 1 }],
      [{ connectionId: "not-a-uuid" }],
      [{ connectionId: "10000000-0000-4000-8000-00000000000A" }],
      [{ connectionId: otherId }],
      [{ connectionId }, { connectionId }],
      { connectionId },
    ]) {
      await expect(
        repo(value(result)).claimGoogleCalendarSync(connectionId, claimToken),
      ).rejects.toThrow("database_unavailable");
    }
  });

  it("refuses a malformed connection id or claim token before the database", async () => {
    for (const [id, token] of [
      ["nope", claimToken],
      [connectionId, "nope"],
    ] as const) {
      const execute = vi.fn();
      await expect(
        repo(execute).claimGoogleCalendarSync(id, token),
      ).rejects.toThrow("database_unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("requests the due syncs and reads back how many", async () => {
    const execute = value(3);
    await expect(repo(execute).requestDueGoogleCalendarSyncs(50)).resolves.toBe(
      3,
    );
    expect(call(execute)).toEqual({
      text: "select private.request_due_google_calendar_syncs($::integer) as value",
      values: [50],
    });
    await expect(
      repo(value(0)).requestDueGoogleCalendarSyncs(50),
    ).resolves.toBe(0);
  });

  it("refuses a due count the door could not have produced", async () => {
    for (const result of [51, -1, 1.5, "3", null]) {
      await expect(
        repo(value(result)).requestDueGoogleCalendarSyncs(50),
      ).rejects.toThrow("database_unavailable");
    }
  });

  it("refuses a malformed due limit before the database", async () => {
    for (const limit of [0, 101, 1.5]) {
      const execute = vi.fn();
      await expect(
        repo(execute).requestDueGoogleCalendarSyncs(limit),
      ).rejects.toThrow("database_unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("loads the candidate filter while the claim is held, or null", async () => {
    const filter = {
      candidateEmails: ["ada@example.test", "grace@example.test"],
      storedUids: ["abc123_20261201T150000Z", "evt-2"],
    };
    const execute = value(filter);
    await expect(
      repo(execute).loadGoogleCalendarSyncFilter(connectionId, claimToken),
    ).resolves.toEqual(filter);
    expect(call(execute)).toEqual({
      text: "select private.load_google_calendar_sync_filter($::uuid, $::uuid) as value",
      values: [connectionId, claimToken],
    });
    await expect(
      repo(value(null)).loadGoogleCalendarSyncFilter(connectionId, claimToken),
    ).resolves.toBeNull();
    await expect(
      repo(
        value({ candidateEmails: [], storedUids: [] }),
      ).loadGoogleCalendarSyncFilter(connectionId, claimToken),
    ).resolves.toEqual({ candidateEmails: [], storedUids: [] });
  });

  it("drops an address no filter could match rather than failing the sync", async () => {
    await expect(
      repo(
        value({
          candidateEmails: [
            "ada@example.test",
            "Ada@example.test",
            "",
            `${"a".repeat(243)}@example.test`,
          ],
          storedUids: [],
        }),
      ).loadGoogleCalendarSyncFilter(connectionId, claimToken),
    ).resolves.toEqual({
      candidateEmails: ["ada@example.test"],
      storedUids: [],
    });
  });

  it("refuses a filter with an unexpected key, a non-string email or a bad event id", async () => {
    for (const filter of [
      { candidateEmails: [], storedUids: [], extra: [] },
      { candidateEmails: [1], storedUids: [] },
      { candidateEmails: [], storedUids: ["evt 1"] },
      { candidateEmails: [], storedUids: ["e".repeat(1025)] },
      { candidateEmails: "ada@example.test", storedUids: [] },
    ]) {
      await expect(
        repo(value(filter)).loadGoogleCalendarSyncFilter(
          connectionId,
          claimToken,
        ),
      ).rejects.toThrow("database_unavailable");
    }
  });

  it("resets a refused sync token through the claim fence", async () => {
    for (const outcome of ["reset", "claim_lost"]) {
      const execute = value(outcome);
      await expect(
        repo(execute).resetGoogleCalendarSyncToken(connectionId, claimToken),
      ).resolves.toBe(outcome);
      expect(call(execute)).toEqual({
        text: "select private.reset_google_calendar_sync_token($::uuid, $::uuid) as value",
        values: [connectionId, claimToken],
      });
    }
    await expect(
      repo(value("settled")).resetGoogleCalendarSyncToken(
        connectionId,
        claimToken,
      ),
    ).rejects.toThrow("database_unavailable");
  });

  it("requests a sync for a ping and reads every door answer", async () => {
    for (const outcome of ["requested", "already_pending", "unknown"]) {
      const execute = value(outcome);
      await expect(
        repo(execute).requestBookingSync(publicId, channelId),
      ).resolves.toBe(outcome);
      expect(call(execute)).toEqual({
        text: "select private.request_booking_sync($::uuid, $::text) as value",
        values: [publicId, channelId],
      });
    }
    await expect(
      repo(value("ignored")).requestBookingSync(publicId, channelId),
    ).rejects.toThrow("database_unavailable");
  });

  it("answers unknown for a malformed ping without a query", async () => {
    for (const [id, channel] of [
      ["nope", channelId],
      [publicId, "has space"],
      [publicId, ""],
      [publicId, "c".repeat(65)],
    ] as const) {
      const execute = vi.fn();
      await expect(repo(execute).requestBookingSync(id, channel)).resolves.toBe(
        "unknown",
      );
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("turns a database failure into the runtime error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("connection reset"));
    await expect(
      repo(execute).requestBookingSync(publicId, channelId),
    ).rejects.toThrow("database_unavailable");
  });
});

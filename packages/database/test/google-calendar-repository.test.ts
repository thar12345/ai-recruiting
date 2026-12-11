import { describe, expect, it, vi } from "vitest";

import { createGoogleCalendarWorkerRepository } from "../src/google-calendar-repository.ts";

const connectionId = "10000000-0000-4000-8000-000000000001";
const claimToken = "10000000-0000-4000-8000-000000000002";
const publicId = "10000000-0000-4000-8000-000000000003";
const otherId = "10000000-0000-4000-8000-000000000004";
const channelId = "20000000-0000-4000-8000-0000000000c2";
const envelope = `v1.1.${"A".repeat(16)}.${"B".repeat(22)}`;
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

describe("Google Calendar channel renewal database boundary", () => {
  it("claims due renewals with their public ids", async () => {
    const claims = [
      { connectionId, publicId },
      { connectionId: otherId, publicId: claimToken },
    ];
    const execute = value(claims);
    await expect(
      repo(execute).claimGoogleCalendarRenewals(claimToken, 10),
    ).resolves.toEqual(claims);
    expect(call(execute)).toEqual({
      text: "select private.claim_google_calendar_renewals($::uuid, $::integer) as value",
      values: [claimToken, 10],
    });
    await expect(
      repo(value([])).claimGoogleCalendarRenewals(claimToken, 10),
    ).resolves.toEqual([]);
  });

  it("refuses a renewal claim the door could not have produced", async () => {
    for (const result of [
      [{ connectionId }],
      [{ connectionId, publicId, subscriptionId: channelId }],
      [{ connectionId, publicId: "nope" }],
      [
        { connectionId, publicId },
        { connectionId: otherId, publicId },
      ],
    ]) {
      await expect(
        repo(value(result)).claimGoogleCalendarRenewals(claimToken, 1),
      ).rejects.toThrow("database_unavailable");
    }
    const execute = vi.fn();
    await expect(
      repo(execute).claimGoogleCalendarRenewals(claimToken, 51),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("stages a new channel and reads every door answer", async () => {
    for (const outcome of [
      "stored",
      "unavailable",
      "claim_lost",
      "invalid_request",
    ]) {
      const execute = value({ outcome });
      await expect(
        repo(execute).storeGoogleCalendarChannel(
          connectionId,
          claimToken,
          channelId,
          envelope,
        ),
      ).resolves.toBe(outcome);
      expect(call(execute)).toEqual({
        text: "select private.store_google_calendar_channel($::uuid, $::uuid, $::text, $::text) as value",
        values: [connectionId, claimToken, channelId, envelope],
      });
    }
  });

  it("refuses a store result the door could not have produced", async () => {
    for (const result of [
      {
        outcome: "stored",
        previousChannelId: "old-channel",
        previousResourceId: "resource-old",
      },
      { outcome: "settled" },
      { outcome: "discarded" },
      { outcome: "claim_lost", previousChannelId: null },
      "stored",
      null,
    ]) {
      await expect(
        repo(value(result)).storeGoogleCalendarChannel(
          connectionId,
          claimToken,
          channelId,
          envelope,
        ),
      ).rejects.toThrow("database_unavailable");
    }
  });

  it("refuses a plaintext channel token or malformed channel id before the database", async () => {
    for (const [channel, token] of [
      [channelId, "plain-channel-token"],
      ["has space", envelope],
      ["c".repeat(65), envelope],
    ] as const) {
      const execute = vi.fn();
      await expect(
        repo(execute).storeGoogleCalendarChannel(
          connectionId,
          claimToken,
          channel,
          token,
        ),
      ).rejects.toThrow("database_unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("settles the watched channel and reads the live channel it replaced", async () => {
    const channel = {
      channelId,
      resourceId: "resource-new",
      expiresAt: "2026-12-17T03:00:00.000Z",
    };
    for (const result of [
      {
        outcome: "settled",
        previousChannelId: "old-channel",
        previousResourceId: "resource-old",
      },
      {
        outcome: "settled",
        previousChannelId: "old-channel",
        previousResourceId: null,
      },
      { outcome: "settled", previousChannelId: null, previousResourceId: null },
      { outcome: "superseded" },
      { outcome: "claim_lost" },
      { outcome: "invalid_request" },
    ]) {
      const execute = value(result);
      await expect(
        repo(execute).settleGoogleCalendarChannel(
          connectionId,
          claimToken,
          channel,
        ),
      ).resolves.toEqual(result);
      expect(call(execute)).toEqual({
        text: "select private.settle_google_calendar_channel($::uuid, $::uuid, $::text, $::text, $::timestamptz) as value",
        values: [
          connectionId,
          claimToken,
          channelId,
          "resource-new",
          "2026-12-17T03:00:00.000Z",
        ],
      });
    }
  });

  it("refuses a settle result the door could not have produced", async () => {
    const channel = {
      channelId,
      resourceId: "resource-new",
      expiresAt: "2026-12-17T03:00:00.000Z",
    };
    for (const result of [
      "settled",
      { outcome: "settled" },
      { outcome: "settled", previousChannelId: null },
      {
        outcome: "settled",
        previousChannelId: "old channel",
        previousResourceId: null,
      },
      {
        outcome: "settled",
        previousChannelId: null,
        previousResourceId: "r".repeat(513),
      },
      { outcome: "superseded", previousChannelId: null },
      { outcome: "stored" },
    ]) {
      await expect(
        repo(value(result)).settleGoogleCalendarChannel(
          connectionId,
          claimToken,
          channel,
        ),
      ).rejects.toThrow("database_unavailable");
    }
  });

  it("refuses a malformed watched channel before the database", async () => {
    const channel = {
      channelId,
      resourceId: "resource-new",
      expiresAt: "2026-12-17T03:00:00.000Z",
    };
    for (const bad of [
      { ...channel, channelId: "has space" },
      { ...channel, resourceId: "" },
      { ...channel, resourceId: "has space" },
      { ...channel, expiresAt: "next week" },
      { ...channel, expiresAt: "2026-13-40T00:00:00Z" },
    ]) {
      const execute = vi.fn();
      await expect(
        repo(execute).settleGoogleCalendarChannel(
          connectionId,
          claimToken,
          bad,
        ),
      ).rejects.toThrow("database_unavailable");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("discards a staged channel and reads every door answer", async () => {
    for (const outcome of ["discarded", "claim_lost"]) {
      const execute = value(outcome);
      await expect(
        repo(execute).discardGoogleCalendarChannel(
          connectionId,
          claimToken,
          channelId,
        ),
      ).resolves.toBe(outcome);
      expect(call(execute)).toEqual({
        text: "select private.discard_google_calendar_channel($::uuid, $::uuid, $::text) as value",
        values: [connectionId, claimToken, channelId],
      });
    }
    for (const result of [{ outcome: "discarded" }, "superseded", null]) {
      await expect(
        repo(value(result)).discardGoogleCalendarChannel(
          connectionId,
          claimToken,
          channelId,
        ),
      ).rejects.toThrow("database_unavailable");
    }
    const execute = vi.fn();
    await expect(
      repo(execute).discardGoogleCalendarChannel(
        connectionId,
        claimToken,
        "has space",
      ),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("Google Calendar channel risk database boundary", () => {
  it("flags a failed renewal by claim, permanence and code", async () => {
    for (const outcome of [
      "flagged",
      "not_due",
      "claim_lost",
      "invalid_request",
    ]) {
      const execute = value(outcome);
      await expect(
        repo(execute).flagGoogleCalendarChannelAtRisk(
          connectionId,
          claimToken,
          {
            permanent: true,
            errorCode: "google_calendar_forbidden",
          },
        ),
      ).resolves.toBe(outcome);
      expect(call(execute)).toEqual({
        text: "select private.flag_google_calendar_channel_at_risk($::uuid, $::uuid, $::boolean, $::text) as value",
        values: [connectionId, claimToken, true, "google_calendar_forbidden"],
      });
    }
    await expect(
      repo(value("lost")).flagGoogleCalendarChannelAtRisk(
        connectionId,
        claimToken,
        {
          permanent: false,
          errorCode: "google_calendar_unavailable",
        },
      ),
    ).rejects.toThrow("database_unavailable");
    const execute = vi.fn();
    await expect(
      repo(execute).flagGoogleCalendarChannelAtRisk(connectionId, claimToken, {
        permanent: true,
        errorCode: "Not A Code",
      }),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("Google Calendar channel token database boundary", () => {
  it("loads the token envelope of a live or staged channel, or null", async () => {
    const lettered = "abcdef00-0000-4000-8000-000000000005";
    const execute = value(envelope);
    await expect(
      repo(execute).loadGoogleCalendarChannelToken(
        lettered.toUpperCase(),
        channelId,
      ),
    ).resolves.toBe(envelope);
    expect(call(execute)).toEqual({
      text: "select private.load_google_calendar_channel_token($::uuid, $::text) as value",
      values: [lettered, channelId],
    });
    await expect(
      repo(value(null)).loadGoogleCalendarChannelToken(publicId, channelId),
    ).resolves.toBeNull();
  });

  it("answers null for a malformed ping without a query", async () => {
    for (const [id, channel] of [
      ["not-a-uuid", channelId],
      [publicId, "has space"],
      [publicId, "c".repeat(65)],
      [publicId, ""],
    ] as const) {
      const execute = vi.fn();
      await expect(
        repo(execute).loadGoogleCalendarChannelToken(id, channel),
      ).resolves.toBeNull();
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it("refuses a token the door could not have produced", async () => {
    for (const result of ["plain-channel-token", 42, { envelope }]) {
      await expect(
        repo(value(result)).loadGoogleCalendarChannelToken(publicId, channelId),
      ).rejects.toThrow("database_unavailable");
    }
    const execute = vi.fn().mockRejectedValue(new Error("connection reset"));
    await expect(
      repo(execute).loadGoogleCalendarChannelToken(publicId, channelId),
    ).rejects.toThrow("database_unavailable");
  });
});

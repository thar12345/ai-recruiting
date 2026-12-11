import { describe, expect, it, vi } from "vitest";

import {
  renewGoogleCalendarChannel,
  type GoogleCalendarChannelSettled,
  type GoogleCalendarRenewalClaim,
  type GoogleCalendarRenewalDependencies,
  type GoogleCalendarRenewalStore,
} from "../src/booking-sync/google-calendar-renewal.ts";
import type { BookingSecretCipher } from "../src/booking-sync/ports.ts";

const connectionId = "30000000-0000-4000-8000-000000000001";
const claimToken = "30000000-0000-4000-8000-000000000002";
const newChannelId = "30000000-0000-4000-8000-0000000000c2";
const now = new Date("2026-12-10T03:00:00.000Z");

const cipher: BookingSecretCipher = {
  provider: "google_calendar",
  encrypt: (purpose, plaintext) => `enc:${purpose}:${plaintext}`,
  decrypt: (purpose, envelope) =>
    envelope.startsWith(`enc:${purpose}:`)
      ? envelope.slice(`enc:${purpose}:`.length)
      : null,
};

const claim: GoogleCalendarRenewalClaim = {
  connectionId,
  publicId: "30000000-0000-4000-8000-0000000000aa",
};
const oldChannelId = "30000000-0000-4000-8000-0000000000c1";

function rig(accessTokenExpiresAt = "2026-12-10T04:00:00.000Z") {
  const calls: string[] = [];
  const store: GoogleCalendarRenewalStore = {
    claimGoogleCalendarRenewals: vi.fn(),
    takeBookingTokenLease: vi.fn(async () => ({
      outcome: "taken" as const,
      provider: "google_calendar" as const,
      authKind: "oauth" as const,
      accessTokenEnvelope: "enc:access_token:access-1",
      refreshTokenEnvelope: "enc:refresh_token:refresh-1",
      accessTokenExpiresAt,
    })),
    storeBookingTokens: vi.fn(async () => "stored" as const),
    releaseBookingTokenLease: vi.fn(async () => "released" as const),
    storeGoogleCalendarChannel: vi.fn(async () => {
      calls.push("store");
      return "stored" as const;
    }),
    settleGoogleCalendarChannel: vi.fn(
      async (): Promise<GoogleCalendarChannelSettled> => {
        calls.push("settle");
        return {
          outcome: "settled",
          previousChannelId: oldChannelId,
          previousResourceId: "resource-old",
        };
      },
    ),
    discardGoogleCalendarChannel: vi.fn(async () => {
      calls.push("discard");
      return "discarded" as const;
    }),
    flagGoogleCalendarChannelAtRisk: vi.fn(async () => {
      calls.push("flag");
      return "not_due" as const;
    }),
  };
  const provider: GoogleCalendarRenewalDependencies["provider"] = {
    refreshTokens: vi.fn(async () => ({
      outcome: "ok" as const,
      value: {
        accessToken: "access-2",
        refreshToken: null,
        expiresAt: new Date("2026-12-10T04:00:00.000Z"),
      },
    })),
    watchCalendar: vi.fn(async () => {
      calls.push("watch");
      return {
        outcome: "ok" as const,
        value: {
          resourceId: "resource-new",
          expiresAt: new Date("2026-12-17T03:00:00.000Z"),
        },
      };
    }),
    stopChannel: vi.fn(async () => {
      calls.push("stop");
      return { outcome: "ok" as const, value: null };
    }),
  };
  const deps: GoogleCalendarRenewalDependencies = {
    store,
    provider,
    cipher,
    webhookUrl: (publicId) =>
      `https://workflows.example.test/api/webhooks/google-calendar/${publicId}`,
    newChannelId: () => newChannelId,
    newChannelToken: () => "channel-token-secret",
    newLeaseToken: () => "30000000-0000-4000-8000-000000000003",
    now: () => now,
  };
  return { calls, store, provider, deps };
}

describe("renewGoogleCalendarChannel", () => {
  it("stages the new channel before watching, then settles it and stops the one it replaced", async () => {
    const r = rig();
    const result = await renewGoogleCalendarChannel(
      r.deps,
      claim,
      claimToken,
      true,
    );
    expect(result).toEqual({
      outcome: "renewed",
      connectionId,
      errorCode: null,
      retryable: false,
      stopErrorCode: null,
    });
    expect(r.calls).toEqual(["store", "watch", "settle", "stop"]);
    expect(r.store.storeGoogleCalendarChannel).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      newChannelId,
      "enc:webhook_secret:channel-token-secret",
    );
    expect(r.provider.watchCalendar).toHaveBeenCalledWith("access-1", {
      channelId: newChannelId,
      token: "channel-token-secret",
      address: `https://workflows.example.test/api/webhooks/google-calendar/${claim.publicId}`,
    });
    expect(r.store.settleGoogleCalendarChannel).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      {
        channelId: newChannelId,
        resourceId: "resource-new",
        expiresAt: "2026-12-17T03:00:00.000Z",
      },
    );
    expect(r.provider.stopChannel).toHaveBeenCalledWith("access-1", {
      channelId: oldChannelId,
      resourceId: "resource-old",
    });
    expect(r.store.discardGoogleCalendarChannel).not.toHaveBeenCalled();
    expect(r.store.releaseBookingTokenLease).toHaveBeenCalledTimes(1);
  });

  it("treats a failed stop as harmless overlap: the old channel lapses on its own", async () => {
    const r = rig();
    vi.mocked(r.provider.stopChannel).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({
      outcome: "renewed",
      stopErrorCode: "google_calendar_unavailable",
    });
  });

  it("reports a refused stop as a credential code without failing the renewal", async () => {
    const r = rig();
    vi.mocked(r.provider.stopChannel).mockResolvedValueOnce({
      outcome: "unauthorized",
      status: 401,
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({
      outcome: "renewed",
      stopErrorCode: "google_calendar_credential_rejected",
    });
  });

  it("skips the stop when there was no live channel, or its resource id was never known", async () => {
    for (const previous of [
      { previousChannelId: null, previousResourceId: null },
      { previousChannelId: oldChannelId, previousResourceId: null },
    ]) {
      const r = rig();
      vi.mocked(r.store.settleGoogleCalendarChannel).mockResolvedValueOnce({
        outcome: "settled",
        ...previous,
      });
      expect(
        await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
      ).toMatchObject({ outcome: "renewed", stopErrorCode: null });
      expect(r.provider.stopChannel).not.toHaveBeenCalled();
    }
  });

  it("stops only the channel it opened when a setup or teardown superseded it", async () => {
    const r = rig();
    vi.mocked(r.store.settleGoogleCalendarChannel).mockResolvedValueOnce({
      outcome: "superseded",
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({ outcome: "superseded", stopErrorCode: null });
    expect(vi.mocked(r.provider.stopChannel).mock.calls).toEqual([
      ["access-1", { channelId: newChannelId, resourceId: "resource-new" }],
    ]);
  });

  it("stops only the channel it opened when another renewal took the claim", async () => {
    const r = rig();
    vi.mocked(r.store.settleGoogleCalendarChannel).mockResolvedValueOnce({
      outcome: "claim_lost",
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({ outcome: "claim_lost" });
    expect(vi.mocked(r.provider.stopChannel).mock.calls).toEqual([
      ["access-1", { channelId: newChannelId, resourceId: "resource-new" }],
    ]);
  });

  it("reports a failed stop of its own channel after a superseded settle", async () => {
    const r = rig();
    vi.mocked(r.store.settleGoogleCalendarChannel).mockResolvedValueOnce({
      outcome: "superseded",
    });
    vi.mocked(r.provider.stopChannel).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({
      outcome: "superseded",
      stopErrorCode: "google_calendar_unavailable",
    });
    expect(r.provider.stopChannel).toHaveBeenCalledTimes(1);
  });

  it("refreshes an expiring token under the lease before watching", async () => {
    const r = rig("2026-12-10T03:00:30.000Z");
    await renewGoogleCalendarChannel(r.deps, claim, claimToken, true);
    expect(r.provider.refreshTokens).toHaveBeenCalledWith("refresh-1");
    expect(r.provider.watchCalendar).toHaveBeenCalledWith(
      "access-2",
      expect.anything(),
    );
  });

  it("does nothing further with a dead token", async () => {
    const r = rig("2026-12-10T03:00:30.000Z");
    vi.mocked(r.provider.refreshTokens).mockResolvedValueOnce({
      outcome: "unauthorized",
      status: 401,
      step: "refresh",
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({
      outcome: "credential_rejected",
      errorCode: "google_calendar_credential_rejected",
    });
    expect(r.calls).toEqual([]);
  });

  it("a failed watch discards the staged channel and never stops the live one", async () => {
    const r = rig();
    vi.mocked(r.provider.watchCalendar).mockImplementationOnce(async () => {
      r.calls.push("watch");
      return {
        outcome: "failed",
        errorCode: "google_calendar_unavailable",
        retryable: true,
      };
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toEqual({
      outcome: "failed",
      connectionId,
      errorCode: "google_calendar_unavailable",
      retryable: true,
      stopErrorCode: null,
    });
    expect(r.calls).toEqual(["store", "watch", "discard", "flag"]);
    expect(r.store.discardGoogleCalendarChannel).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      newChannelId,
    );
    expect(r.store.settleGoogleCalendarChannel).not.toHaveBeenCalled();
    expect(r.provider.stopChannel).not.toHaveBeenCalled();
  });

  it("flags a permanent watch failure, and a transient one for the door to judge", async () => {
    for (const retryable of [false, true]) {
      const r = rig();
      vi.mocked(r.provider.watchCalendar).mockResolvedValueOnce({
        outcome: "failed",
        errorCode: "google_calendar_forbidden",
        retryable,
      });
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true);
      expect(r.store.flagGoogleCalendarChannelAtRisk).toHaveBeenCalledWith(
        connectionId,
        claimToken,
        { permanent: !retryable, errorCode: "google_calendar_forbidden" },
      );
    }
  });

  it("flags a retryable failure only on the last attempt, and a permanent one at once", async () => {
    const busy = rig();
    vi.mocked(busy.store.takeBookingTokenLease).mockResolvedValueOnce({
      outcome: "busy",
    });
    await renewGoogleCalendarChannel(busy.deps, claim, claimToken, false);
    const transient = rig();
    vi.mocked(transient.provider.watchCalendar).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
    await renewGoogleCalendarChannel(transient.deps, claim, claimToken, false);
    for (const r of [busy, transient])
      expect(r.store.flagGoogleCalendarChannelAtRisk).not.toHaveBeenCalled();
    const permanent = rig();
    vi.mocked(permanent.provider.watchCalendar).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_forbidden",
      retryable: false,
    });
    await renewGoogleCalendarChannel(permanent.deps, claim, claimToken, false);
    expect(
      permanent.store.flagGoogleCalendarChannelAtRisk,
    ).toHaveBeenCalledWith(connectionId, claimToken, {
      permanent: true,
      errorCode: "google_calendar_forbidden",
    });
  });

  it("flags a token refresh that will never pass at once", async () => {
    const r = rig("2026-12-10T03:00:30.000Z");
    vi.mocked(r.provider.refreshTokens).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_forbidden",
      retryable: false,
    });
    await renewGoogleCalendarChannel(r.deps, claim, claimToken, false);
    expect(r.store.flagGoogleCalendarChannelAtRisk).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      { permanent: true, errorCode: "google_calendar_forbidden" },
    );
  });

  it("leaves a refused credential to the sync and flags nothing", async () => {
    const r = rig();
    vi.mocked(r.provider.watchCalendar).mockResolvedValueOnce({
      outcome: "unauthorized",
      status: 401,
    });
    await renewGoogleCalendarChannel(r.deps, claim, claimToken, true);
    expect(r.store.flagGoogleCalendarChannelAtRisk).not.toHaveBeenCalled();
  });

  it("still reports the watch failure when flagging fails", async () => {
    const r = rig();
    vi.mocked(r.provider.watchCalendar).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_forbidden",
      retryable: false,
    });
    vi.mocked(r.store.flagGoogleCalendarChannelAtRisk).mockRejectedValueOnce(
      new Error("database_unavailable"),
    );
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "google_calendar_forbidden",
    });
  });

  it("discards the staged channel after a refused watch", async () => {
    const r = rig();
    vi.mocked(r.provider.watchCalendar).mockImplementationOnce(async () => {
      r.calls.push("watch");
      return { outcome: "unauthorized", status: 401 };
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({
      outcome: "credential_rejected",
      errorCode: "google_calendar_credential_rejected",
    });
    expect(r.calls).toEqual(["store", "watch", "discard"]);
    expect(r.provider.stopChannel).not.toHaveBeenCalled();
  });

  it("still reports the watch failure when the discard fails or the claim is gone", async () => {
    for (const discard of [
      () => Promise.reject(new Error("database_unavailable")),
      () => Promise.resolve("claim_lost" as const),
    ]) {
      const r = rig();
      vi.mocked(r.provider.watchCalendar).mockResolvedValueOnce({
        outcome: "failed",
        errorCode: "google_calendar_unavailable",
        retryable: true,
      });
      vi.mocked(r.store.discardGoogleCalendarChannel).mockImplementationOnce(
        discard,
      );
      expect(
        await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
      ).toMatchObject({
        outcome: "failed",
        errorCode: "google_calendar_unavailable",
        retryable: true,
      });
      expect(r.provider.stopChannel).not.toHaveBeenCalled();
    }
  });

  it("never calls Google once the claim is lost", async () => {
    const r = rig();
    vi.mocked(r.store.storeGoogleCalendarChannel).mockResolvedValueOnce(
      "claim_lost",
    );
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({ outcome: "claim_lost" });
    expect(r.provider.watchCalendar).not.toHaveBeenCalled();
  });

  it("never calls Google when a setup or teardown holds the connection", async () => {
    const r = rig();
    vi.mocked(r.store.storeGoogleCalendarChannel).mockResolvedValueOnce(
      "unavailable",
    );
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({ outcome: "unavailable" });
    expect(r.provider.watchCalendar).not.toHaveBeenCalled();
  });

  it("fails without a retry when the door refuses the channel it would store", async () => {
    const r = rig();
    vi.mocked(r.store.storeGoogleCalendarChannel).mockResolvedValueOnce(
      "invalid_request",
    );
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "google_calendar_channel_invalid",
      retryable: false,
    });
    expect(r.provider.watchCalendar).not.toHaveBeenCalled();
    expect(r.store.flagGoogleCalendarChannelAtRisk).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      { permanent: true, errorCode: "google_calendar_channel_invalid" },
    );
  });

  it("discards and stops the watched channel when the door refuses it, and flags it", async () => {
    const r = rig();
    vi.mocked(r.store.settleGoogleCalendarChannel).mockImplementationOnce(
      async () => {
        r.calls.push("settle");
        return { outcome: "invalid_request" };
      },
    );
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "google_calendar_channel_invalid",
      retryable: false,
      stopErrorCode: null,
    });
    expect(r.calls).toEqual([
      "store",
      "watch",
      "settle",
      "discard",
      "stop",
      "flag",
    ]);
    expect(vi.mocked(r.provider.stopChannel).mock.calls).toEqual([
      ["access-1", { channelId: newChannelId, resourceId: "resource-new" }],
    ]);
    expect(r.store.flagGoogleCalendarChannelAtRisk).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      { permanent: true, errorCode: "google_calendar_channel_invalid" },
    );
  });

  it("stops the watched channel when a settle throws and the discard proves it never went live", async () => {
    const r = rig();
    vi.mocked(r.store.settleGoogleCalendarChannel).mockRejectedValueOnce(
      new Error("database_unavailable"),
    );
    await expect(
      renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).rejects.toThrow("database_unavailable");
    expect(r.store.discardGoogleCalendarChannel).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      newChannelId,
    );
    expect(vi.mocked(r.provider.stopChannel).mock.calls).toEqual([
      ["access-1", { channelId: newChannelId, resourceId: "resource-new" }],
    ]);
  });

  it("leaves the watched channel when a thrown settle may have committed", async () => {
    for (const discard of [
      () => Promise.resolve("claim_lost" as const),
      () => Promise.reject(new Error("database_unavailable")),
    ]) {
      const r = rig();
      vi.mocked(r.store.settleGoogleCalendarChannel).mockRejectedValueOnce(
        new Error("connection_reset"),
      );
      vi.mocked(r.store.discardGoogleCalendarChannel).mockImplementationOnce(
        discard,
      );
      await expect(
        renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
      ).rejects.toThrow("connection_reset");
      expect(r.provider.stopChannel).not.toHaveBeenCalled();
    }
  });

  it("flags a token failure for the door to judge", async () => {
    const r = rig("2026-12-10T03:00:30.000Z");
    vi.mocked(r.provider.refreshTokens).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({ outcome: "failed", retryable: true });
    expect(r.store.flagGoogleCalendarChannelAtRisk).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      { permanent: false, errorCode: "google_calendar_unavailable" },
    );
    expect(r.provider.watchCalendar).not.toHaveBeenCalled();
  });

  it("asks for a retry while another run holds the token lease", async () => {
    const r = rig();
    vi.mocked(r.store.takeBookingTokenLease).mockResolvedValueOnce({
      outcome: "busy",
    });
    expect(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    ).toMatchObject({ outcome: "retry", retryable: true });
    expect(r.calls).toEqual(["flag"]);
    expect(r.store.flagGoogleCalendarChannelAtRisk).toHaveBeenCalledWith(
      connectionId,
      claimToken,
      { permanent: false, errorCode: expect.any(String) },
    );
  });

  it("returns no token or address", async () => {
    const r = rig();
    const serialized = JSON.stringify(
      await renewGoogleCalendarChannel(r.deps, claim, claimToken, true),
    );
    for (const secret of [
      "channel-token",
      "access-",
      "refresh-",
      "example.test",
    ])
      expect(serialized).not.toContain(secret);
  });
});

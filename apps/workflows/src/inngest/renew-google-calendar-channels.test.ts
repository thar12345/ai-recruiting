// @vitest-environment node
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  BookingSecretCipher,
  GoogleCalendarChannelSettled,
  GoogleCalendarRenewalDependencies,
  GoogleCalendarRenewalStore,
} from "@provena/application";

import type { GoogleCalendarRuntime } from "../lib/google-calendar";
import {
  createRenewGoogleCalendarChannels,
  renewGoogleCalendarChannelsRetries,
  renewGoogleCalendarChannelsSchedule,
} from "./renew-google-calendar-channels";

const connectionA = "00000000-0000-4000-8000-000000000f01";
const connectionB = "00000000-0000-4000-8000-000000000f02";
const publicId = (connectionId: string) => connectionId.replace("0f0", "0fa");

const cipher: BookingSecretCipher = {
  provider: "google_calendar",
  encrypt: (purpose, plaintext) => `enc:${purpose}:${plaintext}`,
  decrypt: (purpose, envelope) =>
    envelope.startsWith(`enc:${purpose}:`)
      ? envelope.slice(`enc:${purpose}:`.length)
      : null,
};

function rig() {
  const store: GoogleCalendarRenewalStore = {
    claimGoogleCalendarRenewals: vi.fn(async () =>
      [connectionA, connectionB].map((connectionId) => ({
        connectionId,
        publicId: publicId(connectionId),
      })),
    ),
    takeBookingTokenLease: vi.fn(async () => ({
      outcome: "taken" as const,
      provider: "google_calendar" as const,
      authKind: "oauth" as const,
      accessTokenEnvelope: "enc:access_token:access-secret",
      refreshTokenEnvelope: "enc:refresh_token:refresh-secret",
      accessTokenExpiresAt: "2026-12-10T06:00:00.000Z",
    })),
    storeBookingTokens: vi.fn(),
    releaseBookingTokenLease: vi.fn(async () => "released" as const),
    storeGoogleCalendarChannel: vi.fn(async () => "stored" as const),
    settleGoogleCalendarChannel: vi.fn(
      async (): Promise<GoogleCalendarChannelSettled> => ({
        outcome: "settled",
        previousChannelId: "00000000-0000-4000-8000-0000000000c1",
        previousResourceId: "resource-old",
      }),
    ),
    discardGoogleCalendarChannel: vi.fn(async () => "discarded" as const),
    flagGoogleCalendarChannelAtRisk: vi.fn(async () => "not_due" as const),
  };
  const provider: GoogleCalendarRenewalDependencies["provider"] = {
    refreshTokens: vi.fn(),
    watchCalendar: vi.fn(async () => ({
      outcome: "ok" as const,
      value: {
        resourceId: "resource-new",
        expiresAt: new Date("2026-12-17T04:43:00.000Z"),
      },
    })),
    stopChannel: vi.fn(async () => ({
      outcome: "failed" as const,
      errorCode: "google_calendar_unavailable",
      retryable: true,
    })),
  };
  let channel = 0;
  const runtime: GoogleCalendarRuntime = {
    available: true,
    sync: null,
    renewal: {
      store,
      provider,
      cipher,
      webhookUrl: (id) =>
        `https://workflows.example.test/api/webhooks/google-calendar/${id}`,
      newChannelId: () => `00000000-0000-4000-8000-0000000000d${++channel}`,
      newChannelToken: () => "channel-token-secret",
      newLeaseToken: () => "00000000-0000-4000-8000-000000000f03",
      now: () => new Date("2026-12-10T04:43:00.000Z"),
    },
  };
  const fn = createRenewGoogleCalendarChannels(
    new Inngest({ id: "t", isDev: true }),
    runtime,
  );
  return { store, provider, fn };
}

const tick = {
  name: "inngest/scheduled.timer",
  data: { cron: renewGoogleCalendarChannelsSchedule },
};

describe("renew-google-calendar-channels-v1", () => {
  it("declares a daily off-peak cron, two retries and one run at a time", () => {
    const options = (rig().fn as unknown as { opts: Record<string, unknown> })
      .opts;
    expect(options.id).toBe("renew-google-calendar-channels-v1");
    expect(options.retries).toBe(renewGoogleCalendarChannelsRetries);
    expect(options.concurrency).toEqual({ limit: 1 });
    expect(options.triggers).toEqual([
      { cron: renewGoogleCalendarChannelsSchedule },
    ]);
    expect(renewGoogleCalendarChannelsSchedule).toBe("43 4 * * *");
  });

  it("renews each claimed connection in its own step and keeps a failed stop as a code", async () => {
    const r = rig();
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [tick as never],
      transformCtx: mockCtx,
    });
    expect(run.error).toBeUndefined();
    expect(run.result).toEqual({
      available: true,
      connections: 2,
      outcomes: { renewed: 2 },
    });
    const stepIds = [
      ...new Set(
        vi
          .mocked(
            (run.ctx as unknown as { step: { run: (id: string) => unknown } })
              .step.run,
          )
          .mock.calls.map(([id]) => id),
      ),
    ];
    expect(stepIds).toEqual([
      "claim-google-calendar-renewals-0",
      `renew-${connectionA}`,
      `renew-${connectionB}`,
    ]);
    expect(r.provider.watchCalendar).toHaveBeenCalledWith("access-secret", {
      channelId: "00000000-0000-4000-8000-0000000000d1",
      token: "channel-token-secret",
      address: `https://workflows.example.test/api/webhooks/google-calendar/${publicId(connectionA)}`,
    });
    const outputs = await Promise.all(Object.values(run.state));
    const persisted = JSON.stringify([run.result, outputs]);
    for (const secret of ["-secret", "example.test", "resource-"])
      expect(persisted).not.toContain(secret);
  });

  it("claims again while a batch comes back full", async () => {
    const r = rig();
    const full = Array.from({ length: 25 }, (_, index) => ({
      connectionId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      publicId: publicId(connectionA),
    }));
    vi.mocked(r.store.claimGoogleCalendarRenewals)
      .mockResolvedValueOnce(full)
      .mockResolvedValueOnce([]);
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [tick as never],
      transformCtx: mockCtx,
    });
    expect(run.result).toMatchObject({ connections: 25 });
    expect(r.store.claimGoogleCalendarRenewals).toHaveBeenCalledTimes(2);
  });

  it("settles a connection that keeps throwing on the last attempt and renews the next", async () => {
    const r = rig();
    vi.mocked(r.store.storeGoogleCalendarChannel).mockRejectedValueOnce(
      new Error("driver failure"),
    );
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [tick as never],
      transformCtx: (ctx) => ({
        ...mockCtx(ctx),
        attempt: renewGoogleCalendarChannelsRetries,
      }),
    });
    expect(run.result).toEqual({
      available: true,
      connections: 2,
      outcomes: { failed: 1, renewed: 1 },
    });
    expect(r.store.flagGoogleCalendarChannelAtRisk).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      { permanent: false, errorCode: "google_calendar_renewal_failed" },
    );
  });

  it("retries a transient watch failure", async () => {
    const r = rig();
    vi.mocked(r.provider.watchCalendar).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [tick as never],
      transformCtx: mockCtx,
    });
    expect(run.error).toMatchObject({ message: "google_calendar_unavailable" });
    expect(r.store.discardGoogleCalendarChannel).toHaveBeenCalledWith(
      connectionA,
      expect.any(String),
      "00000000-0000-4000-8000-0000000000d1",
    );
    expect(r.store.settleGoogleCalendarChannel).not.toHaveBeenCalled();
    expect(r.provider.stopChannel).not.toHaveBeenCalled();
    expect(r.store.flagGoogleCalendarChannelAtRisk).not.toHaveBeenCalled();
  });

  it("flags a transient watch failure that outlasts its retries", async () => {
    const r = rig();
    vi.mocked(r.provider.watchCalendar).mockResolvedValueOnce({
      outcome: "failed",
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
    const run = await new InngestTestEngine({ function: r.fn }).execute({
      events: [tick as never],
      transformCtx: (ctx) => ({
        ...mockCtx(ctx),
        attempt: renewGoogleCalendarChannelsRetries,
      }),
    });
    expect(run.result).toMatchObject({ outcomes: { failed: 1, renewed: 1 } });
    expect(r.store.flagGoogleCalendarChannelAtRisk).toHaveBeenCalledWith(
      connectionA,
      expect.any(String),
      { permanent: false, errorCode: "google_calendar_unavailable" },
    );
  });

  it("does nothing where Google Calendar is unavailable", async () => {
    const fn = createRenewGoogleCalendarChannels(
      new Inngest({ id: "t", isDev: true }),
      { available: false, sync: null, renewal: null },
    );
    const run = await new InngestTestEngine({ function: fn }).execute({
      events: [tick as never],
      transformCtx: mockCtx,
    });
    expect(run.result).toEqual({ available: false });
  });
});

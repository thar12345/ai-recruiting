import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  BookingTokenLeaseStore,
  GoogleCalendarRenewalStore,
  GoogleCalendarSyncStore,
} from "@provena/application";

import { createBookingSyncRuntime } from "./booking-sync";
import {
  createGoogleCalendarRuntime,
  googleCalendarProviderRuntime,
} from "./google-calendar";

const key = Buffer.alloc(32, 7).toString("base64");
const publicId = "00000000-0000-4000-8000-0000000000aa";
const hosted = {
  appEnv: "staging" as const,
  appOrigin: "https://app.example.test",
  workflowsOrigin: "https://workflows.example.test",
  googleCalendarTokenEncryptionKey: key,
  googleCalendarOAuth: {
    clientId: "synthetic-client.apps.googleusercontent.com",
    clientSecret: "synthetic-secret",
  },
};
const store = {} as GoogleCalendarSyncStore &
  GoogleCalendarRenewalStore &
  BookingTokenLeaseStore;

describe("Google Calendar runtime", () => {
  it("never builds the real adapter outside a hosted environment", () => {
    for (const appEnv of ["local", "test"] as const) {
      expect(googleCalendarProviderRuntime({ ...hosted, appEnv })).toBeNull();
      expect(
        createGoogleCalendarRuntime({ ...hosted, appEnv }, store).available,
      ).toBe(false);
    }
  });

  it.each([
    "googleCalendarTokenEncryptionKey",
    "googleCalendarOAuth",
    "workflowsOrigin",
  ] as const)("stays unavailable without %s", (missing) => {
    const config = Object.fromEntries(
      Object.entries(hosted).filter(([name]) => name !== missing),
    ) as Partial<typeof hosted> & Pick<typeof hosted, "appEnv" | "appOrigin">;
    expect(googleCalendarProviderRuntime(config)).toBeNull();
    expect(createGoogleCalendarRuntime(config, store)).toMatchObject({
      available: false,
      sync: null,
    });
  });

  it("pings its own route, stays out of the shared catch-up and returns to web's callback", async () => {
    const fetchApi = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        }),
    );
    const runtime = googleCalendarProviderRuntime(hosted, fetchApi);
    expect(runtime?.webhookUrl(publicId)).toBe(
      `https://workflows.example.test/api/webhooks/google-calendar/${publicId}`,
    );
    expect(runtime?.catchUp).toBe(false);
    expect(runtime?.needsCandidateEmails).toBe(false);
    expect(runtime?.cipher.provider).toBe("google_calendar");
    await runtime?.adapter.obtainTokens({
      kind: "authorization_code",
      code: "synthetic-code",
      verifier: "v".repeat(43),
    });
    const [, init] = fetchApi.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URLSearchParams(String(init.body)).get("redirect_uri")).toBe(
      "https://app.example.test/connect/google-calendar/callback",
    );
  });

  it("joins the shared setup and teardown runtime beside cal.com", () => {
    const runtime = createBookingSyncRuntime(
      { ...hosted, calcomTokenEncryptionKey: key },
      {} as Parameters<typeof createBookingSyncRuntime>[1],
      vi.fn(),
    );
    const providers = runtime.connectionWork?.providers;
    expect(Object.keys(providers ?? {})).toEqual(["calcom", "google_calendar"]);
    expect(providers?.calcom?.catchUp).toBe(true);
    expect(providers?.google_calendar?.catchUp).toBe(false);
  });

  it("builds the sync dependencies over the same cipher when hosted", () => {
    const runtime = createGoogleCalendarRuntime(hosted, store, vi.fn());
    expect(runtime.available).toBe(true);
    expect(runtime.sync?.cipher.provider).toBe("google_calendar");
    expect(runtime.renewal?.webhookUrl(publicId)).toBe(
      `https://workflows.example.test/api/webhooks/google-calendar/${publicId}`,
    );
  });
});

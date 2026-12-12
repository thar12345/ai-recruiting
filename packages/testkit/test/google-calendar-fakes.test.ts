import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createGoogleCalendarFromSender } from "@provena/integrations/google-calendar/execution";

import {
  FakeGoogleCalendarApi,
  googleCalendarEventFixtures,
  googleCalendarFixtureEmails,
} from "../src/index.ts";

const client = {
  clientId: "synthetic-client.apps.googleusercontent.example.test",
  clientSecret: "synthetic-client-secret",
  redirectUri: "https://app.example.test/connect/google-calendar/callback",
};
const verifier = "v".repeat(43);

function setup() {
  const api = new FakeGoogleCalendarApi(client);
  const adapter = createGoogleCalendarFromSender(api.fetch, client);
  api.addAuthorizationCode("synthetic-code", verifier, {
    sub: "100000000000000000001",
    email: googleCalendarFixtureEmails.hiringManager,
  });
  return { api, adapter };
}

async function connect(adapter: ReturnType<typeof setup>["adapter"]) {
  const tokens = await adapter.obtainTokens({
    kind: "authorization_code",
    code: "synthetic-code",
    verifier,
  });
  if (tokens.outcome !== "ok") throw new Error("expected tokens");
  return tokens.value;
}

describe("FakeGoogleCalendarApi", () => {
  it("serves a whole connect, sync and disconnect through the real adapter", async () => {
    const { api, adapter } = setup();
    const tokens = await connect(adapter);
    await expect(adapter.readProfile(tokens.accessToken)).resolves.toEqual({
      outcome: "ok",
      value: {
        id: "100000000000000000001",
        email: googleCalendarFixtureEmails.hiringManager,
      },
    });

    api.queueEventsPage({
      items: Object.values(googleCalendarEventFixtures),
      nextSyncToken: "sync-1",
    });
    const page = await adapter.listChanges(tokens.accessToken, {
      cursor: null,
      windowStart: "2026-11-10T12:00:00.000Z",
      pageToken: null,
      providerUserId: null,
      candidateEmails: [googleCalendarFixtureEmails.candidate],
    });
    if (page.outcome !== "ok") throw new Error("expected a page");
    expect(page.value.nextCursor).toBe("sync-1");
    const serialized = JSON.stringify(page);
    expect(serialized).not.toContain(googleCalendarFixtureEmails.colleague);
    expect(serialized).not.toContain(googleCalendarFixtureEmails.hiringManager);
    expect(serialized).not.toContain("Synthetic");

    api.queueEventsPage({ status: 410, body: { error: { code: 410 } } });
    await expect(
      adapter.listChanges(tokens.accessToken, {
        cursor: "sync-1",
        windowStart: "2026-11-10T12:00:00.000Z",
        pageToken: null,
        providerUserId: null,
        candidateEmails: [],
      }),
    ).resolves.toEqual({ outcome: "cursor_invalid" });

    const subscription = await adapter.createSubscription(tokens.accessToken, {
      authKind: "oauth",
      callbackUrl:
        "https://workers.example.test/api/webhooks/google-calendar/x",
      secret: "synthetic-channel-token",
      profile: { id: "100000000000000000001", email: null },
    });
    if (subscription.outcome !== "ok") throw new Error("expected a channel");
    expect(api.channels.get(subscription.value.id)).toBe(
      subscription.value.resourceId,
    );
    const stored = {
      authKind: "oauth" as const,
      callbackUrl: "https://workers.example.test/hook",
      id: subscription.value.id,
      creator: null,
      resourceId: subscription.value.resourceId,
    };
    await expect(
      adapter.deleteSubscription(tokens.accessToken, stored),
    ).resolves.toEqual({ outcome: "ok", value: null });
    await expect(
      adapter.deleteSubscription(tokens.accessToken, stored),
    ).resolves.toEqual({ outcome: "ok", value: null });

    await expect(adapter.revokeTokens(tokens)).resolves.toEqual({
      outcome: "ok",
      value: null,
    });
    expect(api.isRevoked(tokens.accessToken)).toBe(true);
    await expect(adapter.revokeTokens(tokens)).resolves.toEqual({
      outcome: "ok",
      value: null,
    });
    await expect(
      adapter.refreshTokens(tokens.refreshToken ?? ""),
    ).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
      step: "refresh",
    });
  });

  it("truncates a large meeting like Google, and the sync neither books nor cancels it", async () => {
    const { api, adapter } = setup();
    const tokens = await connect(adapter);
    api.queueEventsPage({
      items: [googleCalendarEventFixtures.largeMeeting],
      nextSyncToken: "sync-1",
    });
    const page = await adapter.listChanges(tokens.accessToken, {
      cursor: null,
      windowStart: "2026-11-10T12:00:00.000Z",
      pageToken: null,
      providerUserId: null,
      candidateEmails: [googleCalendarFixtureEmails.candidate],
    });
    expect(page).toMatchObject({ outcome: "ok", value: { changes: [] } });
    expect(api.calls.at(-1)?.query.maxAttendees).toBe("250");
    api.queueEventsPage({ items: [googleCalendarEventFixtures.largeMeeting] });
    const raw = (await (
      await api.fetch(
        "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxAttendees=250",
        { headers: { authorization: `Bearer ${tokens.accessToken}` } },
      )
    ).json()) as {
      items: { attendees: unknown[]; attendeesOmitted?: boolean }[];
    };
    expect(raw.items[0]?.attendeesOmitted).toBe(true);
    expect(raw.items[0]?.attendees).toHaveLength(1);
  });

  it("records calls with every secret replaced", async () => {
    const { api, adapter } = setup();
    const tokens = await connect(adapter);
    await adapter.createSubscription(tokens.accessToken, {
      authKind: "oauth",
      callbackUrl: "https://workers.example.test/hook",
      secret: "synthetic-channel-token",
      profile: { id: "100000000000000000001", email: null },
    });
    const recorded = JSON.stringify(api.calls);
    for (const value of [
      client.clientSecret,
      verifier,
      "synthetic-code",
      "synthetic-channel-token",
      tokens.accessToken,
      tokens.refreshToken ?? "",
    ])
      expect(recorded).not.toContain(value);
    expect(api.calls[0]?.form).toMatchObject({
      client_id: client.clientId,
      code_verifier: "[secret]",
      client_secret: "[secret]",
    });
  });

  it("refuses a wrong verifier or client secret like Google", async () => {
    const { adapter } = setup();
    await expect(
      adapter.obtainTokens({
        kind: "authorization_code",
        code: "synthetic-code",
        verifier: createHash("sha256").update(verifier).digest("base64url"),
      }),
    ).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
      step: "exchange",
    });
    const api = new FakeGoogleCalendarApi(client);
    api.addAuthorizationCode("synthetic-code", verifier, {
      sub: "1",
      email: googleCalendarFixtureEmails.hiringManager,
    });
    const wrongSecret = createGoogleCalendarFromSender(api.fetch, {
      ...client,
      clientSecret: "other",
    });
    await expect(
      wrongSecret.obtainTokens({
        kind: "authorization_code",
        code: "synthetic-code",
        verifier,
      }),
    ).resolves.toMatchObject({ errorCode: "google_calendar_client_rejected" });
  });

  it("scripts a missing scope, an outage and a dropped connection", async () => {
    const { api, adapter } = setup();
    api.addAuthorizationCode("narrow-code", verifier, {
      sub: "100000000000000000002",
      email: googleCalendarFixtureEmails.hiringManager,
      scope: "openid https://www.googleapis.com/auth/userinfo.email",
    });
    await expect(
      adapter.obtainTokens({
        kind: "authorization_code",
        code: "narrow-code",
        verifier,
      }),
    ).resolves.toMatchObject({ errorCode: "google_calendar_scope_missing" });
    const tokens = await connect(adapter);
    api.failNext("userinfo", { status: 503 });
    await expect(
      adapter.readProfile(tokens.accessToken),
    ).resolves.toMatchObject({
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
    api.failNext("userinfo", "unreachable");
    await expect(
      adapter.readProfile(tokens.accessToken),
    ).resolves.toMatchObject({
      errorCode: "google_calendar_unreachable",
      retryable: true,
    });
  });
});

import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { FakeCalendlyApi } from "../src/calendly-fakes.ts";

const basic = `Basic ${Buffer.from("cid:secret").toString("base64")}`;
const redirectUri = "https://app.example.test/connect/calendly/callback";

function setup() {
  let clock = new Date("2026-12-10T12:00:00.000Z");
  const fake = new FakeCalendlyApi({
    clientId: "cid",
    clientSecret: "secret",
    now: () => clock,
  });
  const user = fake.addUser({ email: "host@example.test" });
  return {
    fake,
    user,
    advance: (seconds: number) => {
      clock = new Date(clock.getTime() + seconds * 1000);
    },
  };
}

const token = (fake: FakeCalendlyApi, form: Record<string, string>) =>
  fake.fetch("https://auth.calendly.com/oauth/token", {
    method: "POST",
    headers: { authorization: basic },
    body: new URLSearchParams(form).toString(),
  });

const get = (fake: FakeCalendlyApi, url: string, accessToken: string) =>
  fake.fetch(url, { headers: { authorization: `Bearer ${accessToken}` } });

describe("FakeCalendlyApi", () => {
  it("exchanges a code only with the matching PKCE verifier, once", async () => {
    const { fake, user } = setup();
    const verifier = "v".repeat(43);
    const codeChallenge = createHash("sha256")
      .update(verifier)
      .digest("base64url");
    fake.addAuthorizationCode("code-1", { user, codeChallenge, redirectUri });
    const missing = await token(fake, {
      grant_type: "authorization_code",
      code: "code-1",
      redirect_uri: redirectUri,
    });
    expect(missing.status).toBe(400);
    fake.addAuthorizationCode("code-1", { user, codeChallenge, redirectUri });
    const granted = await token(fake, {
      grant_type: "authorization_code",
      code: "code-1",
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    expect(granted.status).toBe(200);
    expect(await granted.json()).toMatchObject({
      owner: user,
      organization: fake.organizationOf(user),
      expires_in: 7200,
    });
    const reused = await token(fake, {
      grant_type: "authorization_code",
      code: "code-1",
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });
    expect(await reused.json()).toEqual({ error: "invalid_grant" });
  });

  it("spends each refresh token once and refuses a wrong client", async () => {
    const { fake, user } = setup();
    const { refreshToken } = fake.issueTokens(user);
    const first = await token(fake, {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    expect(first.status).toBe(200);
    expect(fake.isRefreshTokenLive(refreshToken)).toBe(false);
    const second = await token(fake, {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
    expect(second.status).toBe(400);
    expect(await second.json()).toEqual({ error: "invalid_grant" });
    const wrongClient = await fake.fetch(
      "https://auth.calendly.com/oauth/token",
      { method: "POST", body: "grant_type=refresh_token" },
    );
    expect(wrongClient.status).toBe(401);
  });

  it("serves 403 per endpoint, a one-off 429 with reset, and a request log", async () => {
    const { fake, user } = setup();
    const { accessToken } = fake.issueTokens(user);
    fake.forbid("webhook_subscriptions_list");
    fake.rateLimitNext("users_me", 30);
    const limited = await get(
      fake,
      "https://api.calendly.com/users/me",
      accessToken,
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("x-ratelimit-reset")).toBe("30");
    expect(
      (await get(fake, "https://api.calendly.com/users/me", accessToken))
        .status,
    ).toBe(200);
    const listUrl = `https://api.calendly.com/webhook_subscriptions?organization=${encodeURIComponent(fake.organizationOf(user))}&scope=user`;
    expect((await get(fake, listUrl, accessToken)).status).toBe(403);
    expect((await get(fake, listUrl, "unknown")).status).toBe(401);
    expect(
      fake.requests.map((request) => [request.endpoint, request.status]),
    ).toEqual([
      ["users_me", 429],
      ["users_me", 200],
      ["webhook_subscriptions_list", 403],
      ["webhook_subscriptions_list", 401],
    ]);
  });

  it("enforces a per-user budget with rate-limit headers", async () => {
    const { fake, user, advance } = setup();
    const { accessToken } = fake.issueTokens(user);
    fake.setRateLimit({ limit: 2, windowSeconds: 60 });
    const url = "https://api.calendly.com/users/me";
    const first = await get(fake, url, accessToken);
    expect(first.headers.get("x-ratelimit-remaining")).toBe("1");
    expect((await get(fake, url, accessToken)).status).toBe(200);
    const over = await get(fake, url, accessToken);
    expect(over.status).toBe(429);
    expect(over.headers.get("x-ratelimit-reset")).toBe("60");
    advance(60);
    expect((await get(fake, url, accessToken)).status).toBe(200);
  });

  it("filters events by invitee and inclusive start, with cancelled ones", async () => {
    const { fake, user } = setup();
    const { accessToken } = fake.issueTokens(user);
    const kept = fake.addEvent(user, {
      status: "canceled",
      startTime: "2026-12-12T15:00:00.000Z",
      endTime: "2026-12-12T15:30:00.000Z",
    });
    fake.addInvitee(kept, {
      email: "candidate@example.test",
      utmContent: "ref",
    });
    const other = fake.addEvent(user, {
      startTime: "2026-12-13T15:00:00.000Z",
      endTime: "2026-12-13T15:30:00.000Z",
    });
    fake.addInvitee(other, { email: "someone@example.test" });
    const params = new URLSearchParams({
      user,
      invitee_email: "Candidate@example.test",
      min_start_time: "2026-12-12T15:00:00.000Z",
      count: "10",
    });
    const response = await get(
      fake,
      `https://api.calendly.com/scheduled_events?${params.toString()}`,
      accessToken,
    );
    const body = (await response.json()) as {
      collection: { uri: string; status: string; start_time: string }[];
    };
    expect(body.collection.map((event) => [event.uri, event.status])).toEqual([
      [kept, "canceled"],
    ]);
    expect(body.collection[0]?.start_time).toBe("2026-12-12T15:00:00.000000Z");
  });

  it("refuses a duplicate subscription and lets a test disable one", async () => {
    const { fake, user } = setup();
    const { accessToken } = fake.issueTokens(user);
    const create = () =>
      fake.fetch("https://api.calendly.com/webhook_subscriptions", {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          url: "https://workflows.example.test/hook",
          events: ["invitee.created", "invitee.canceled"],
          organization: fake.organizationOf(user),
          user,
          scope: "user",
          signing_key: "key-1",
        }),
      });
    const created = await create();
    expect(created.status).toBe(201);
    const { resource } = (await created.json()) as {
      resource: { uri: string; creator: string };
    };
    expect(resource.creator).toBe(user);
    expect(JSON.stringify(resource)).not.toContain("key-1");
    expect(fake.signingKeyFor(resource.uri)).toBe("key-1");
    expect((await create()).status).toBe(409);
    fake.setSubscriptionState(resource.uri, "disabled");
    const read = await get(fake, resource.uri, accessToken);
    expect(await read.json()).toMatchObject({
      resource: { state: "disabled" },
    });
    const remove = () =>
      fake.fetch(resource.uri, {
        method: "DELETE",
        headers: { authorization: `Bearer ${accessToken}` },
      });
    expect((await remove()).status).toBe(204);
    expect((await remove()).status).toBe(404);
  });
});

// @vitest-environment node
import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  BookingChangePage,
  BookingChangeQuery,
  BookingProviderAdapter,
  BookingProviderProfile,
  BookingProviderResult,
  StoredBookingSubscription,
} from "@provena/application";
import type { MeetingBookingChange } from "@provena/contracts";
import { createCalendlyBookingAdapter } from "@provena/integrations/calendly/execution";
import { FakeCalendlyApi } from "@provena/testkit";

const clientId = "synthetic-client-id";
const clientSecret = "synthetic-client-secret";
const redirectUri = "https://app.example.test/connect/calendly/callback";
const callbackUrl =
  "https://workflows.example.test/api/webhooks/calendly/00000000-0000-4000-8000-000000000c01";
const otherCallbackUrl = "https://elsewhere.example.test/hooks/calendly";
const secret = "s".repeat(43);
const verifier = "v".repeat(43);
const now = new Date("2026-12-10T12:00:00.000Z");
const windowStart = "2026-12-01T00:00:00.000Z";
const reference = "ref_abcdefghijklmnopqr";
const candidate = "ada.candidate@example.test";

function setup() {
  const fake = new FakeCalendlyApi({ clientId, clientSecret, now: () => now });
  const adapter = createCalendlyBookingAdapter({
    fetchApi: fake.fetch,
    oauth: { clientId, clientSecret, redirectUri },
    now: () => now,
  });
  const user = fake.addUser({ email: "host@example.test" });
  const tokens = fake.issueTokens(user);
  return { fake, adapter, user, tokens };
}

function challenge(value: string): string {
  return createHash("sha256").update(value, "ascii").digest("base64url");
}

function ok<T>(result: BookingProviderResult<T> | { outcome: string }): T {
  if (result.outcome !== "ok")
    throw new Error(`expected ok: ${result.outcome}`);
  return (result as Readonly<{ outcome: "ok"; value: T }>).value;
}

async function profileOf(
  adapter: BookingProviderAdapter,
  accessToken: string,
): Promise<BookingProviderProfile> {
  return ok(await adapter.readProfile(accessToken));
}

function stored(id: string | null): StoredBookingSubscription {
  return {
    authKind: "oauth",
    callbackUrl,
    id,
    creator: null,
    resourceId: null,
  };
}

function query(
  user: string,
  candidateEmails: readonly string[],
  cursor: string | null = null,
): BookingChangeQuery {
  return {
    cursor,
    windowStart,
    pageToken: null,
    providerUserId: user,
    candidateEmails,
  };
}

async function changePage(
  adapter: BookingProviderAdapter,
  accessToken: string,
  request: BookingChangeQuery,
): Promise<BookingChangePage> {
  return ok<BookingChangePage>(await adapter.listChanges(accessToken, request));
}

function uidOf(change: MeetingBookingChange): string {
  return change.uid;
}

describe("Calendly booking adapter", () => {
  describe("obtainTokens", () => {
    it("exchanges an authorization code with its PKCE S256 verifier once", async () => {
      const { fake, adapter, user } = setup();
      fake.addAuthorizationCode("synthetic-code-1", {
        user,
        codeChallenge: challenge(verifier),
        redirectUri,
      });
      const credential = {
        kind: "authorization_code" as const,
        code: "synthetic-code-1",
        verifier,
      };

      const tokens = ok(await adapter.obtainTokens(credential));
      expect(fake.isAccessTokenLive(tokens.accessToken)).toBe(true);
      expect(tokens.refreshToken).not.toBeNull();
      expect(fake.isRefreshTokenLive(tokens.refreshToken!)).toBe(true);
      expect(tokens.expiresAt?.toISOString()).toBe("2026-12-10T14:00:00.000Z");

      await expect(adapter.obtainTokens(credential)).resolves.toEqual({
        outcome: "unauthorized",
        status: 401,
        step: "token",
      });
    });

    it("refuses a code whose verifier does not match its challenge", async () => {
      const { fake, adapter, user } = setup();
      fake.addAuthorizationCode("synthetic-code-2", {
        user,
        codeChallenge: challenge(verifier),
        redirectUri,
      });
      await expect(
        adapter.obtainTokens({
          kind: "authorization_code",
          code: "synthetic-code-2",
          verifier: "w".repeat(43),
        }),
      ).resolves.toEqual({
        outcome: "unauthorized",
        status: 401,
        step: "token",
      });
    });

    it("refuses a pasted key or a code without a verifier before calling Calendly", async () => {
      const { fake, adapter } = setup();
      const unsupported = {
        outcome: "failed",
        errorCode: "calendly_credential_unsupported",
        retryable: false,
      };
      await expect(
        adapter.obtainTokens({ kind: "api_key", apiKey: "synthetic-key" }),
      ).resolves.toEqual(unsupported);
      await expect(
        adapter.obtainTokens({
          kind: "authorization_code",
          code: "synthetic-code-3",
          verifier: null,
        }),
      ).resolves.toEqual(unsupported);
      expect(fake.requests).toHaveLength(0);
    });
  });

  describe("refreshTokens", () => {
    it("rotates the pair once and refuses the spent refresh token", async () => {
      const { fake, adapter, tokens } = setup();
      const rotated = ok(await adapter.refreshTokens(tokens.refreshToken));
      expect(rotated.accessToken).not.toBe(tokens.accessToken);
      expect(rotated.refreshToken).not.toBe(tokens.refreshToken);
      expect(fake.isAccessTokenLive(rotated.accessToken)).toBe(true);

      await expect(adapter.refreshTokens(tokens.refreshToken)).resolves.toEqual(
        {
          outcome: "unauthorized",
          status: 401,
          step: "refresh",
        },
      );
    });
  });

  describe("readProfile", () => {
    it("returns the user URI, email, organization and own scheduling page", async () => {
      const { fake, adapter, user, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      expect(profile).toEqual({
        id: user,
        email: "host@example.test",
        organizationId: fake.organizationOf(user),
        schedulingUrl: "https://calendly.com/synthetic-host",
      });
      expect(fake.requests.map((request) => request.endpoint)).toEqual([
        "users_me",
        "scheduled_events",
        "webhook_subscriptions_list",
      ]);
    });

    it("reads only the user for a repair, never one of their meetings", async () => {
      const { fake, adapter, user, tokens } = setup();
      await expect(
        adapter.readProfile(tokens.accessToken, { verifyAccess: false }),
      ).resolves.toMatchObject({ outcome: "ok", value: { id: user } });
      expect(fake.requests.map((request) => request.endpoint)).toEqual([
        "users_me",
      ]);
    });

    it("keeps no scheduling page the database would refuse, and still connects", async () => {
      const fake = new FakeCalendlyApi({
        clientId,
        clientSecret,
        now: () => now,
      });
      const adapter = createCalendlyBookingAdapter({
        fetchApi: fake.fetch,
        oauth: { clientId, clientSecret, redirectUri },
        now: () => now,
      });
      const user = fake.addUser({ email: "host@example.test", slug: "hôte" });
      const tokens = fake.issueTokens(user);
      await expect(profileOf(adapter, tokens.accessToken)).resolves.toEqual({
        id: user,
        email: "host@example.test",
        organizationId: fake.organizationOf(user),
        schedulingUrl: null,
      });
    });

    it.each([
      "users_me",
      "scheduled_events",
      "webhook_subscriptions_list",
    ] as const)(
      "fails setup without retry when %s answers 403",
      async (endpoint) => {
        const { fake, adapter, tokens } = setup();
        fake.forbid(endpoint);
        await expect(adapter.readProfile(tokens.accessToken)).resolves.toEqual({
          outcome: "failed",
          errorCode: "calendly_scope_missing",
          retryable: false,
        });
      },
    );

    it("reports a refused access token as unauthorized", async () => {
      const { fake, adapter, user, tokens } = setup();
      fake.revokeUser(user);
      await expect(adapter.readProfile(tokens.accessToken)).resolves.toEqual({
        outcome: "unauthorized",
        status: 401,
        step: "profile",
      });
    });
  });

  describe("createSubscription", () => {
    it("creates a user-scope invitee subscription signed with the request secret", async () => {
      const { fake, adapter, user, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      const created = ok(
        await adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile,
        }),
      );
      const [subscription, ...others] = fake.subscriptions();
      expect(others).toHaveLength(0);
      expect(created).toEqual({
        id: subscription!.uri,
        creator: user,
        resourceId: null,
        expiresAt: null,
      });
      expect(subscription).toMatchObject({
        callbackUrl,
        events: ["invitee.created", "invitee.canceled"],
        organization: profile.organizationId,
        user,
        state: "active",
      });
      expect(fake.signingKeyFor(subscription!.uri)).toBe(secret);
    });

    it("removes a subscription Calendly returns without its creator and fails setup", async () => {
      const { fake, adapter, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      fake.omitCreatorNext();
      await expect(
        adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile,
        }),
      ).resolves.toEqual({
        outcome: "failed",
        errorCode: "calendly_subscription_creator_missing",
        retryable: false,
      });
      expect(fake.subscriptions()).toHaveLength(0);
    });

    it("fails setup the same way when removing a creatorless subscription fails", async () => {
      const { fake, adapter, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      fake.omitCreatorNext();
      fake.failNext("webhook_subscription_delete", 503);
      await expect(
        adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile,
        }),
      ).resolves.toEqual({
        outcome: "failed",
        errorCode: "calendly_subscription_creator_missing",
        retryable: false,
      });
    });

    it("says when it failed after deleting the earlier subscription, and only then", async () => {
      const { fake, adapter, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      const request = {
        authKind: "oauth" as const,
        callbackUrl,
        secret,
        profile,
      };
      fake.failNext("webhook_subscription_create", 503);
      await expect(
        adapter.createSubscription(tokens.accessToken, request),
      ).resolves.not.toHaveProperty("subscriptionRemoved");
      ok(await adapter.createSubscription(tokens.accessToken, request));

      fake.failNext("webhook_subscriptions_list", 503);
      await expect(
        adapter.createSubscription(tokens.accessToken, request),
      ).resolves.not.toHaveProperty("subscriptionRemoved");
      expect(fake.subscriptions()).toHaveLength(1);

      fake.failNext("webhook_subscription_delete", 503);
      await expect(
        adapter.createSubscription(tokens.accessToken, request),
      ).resolves.toMatchObject({
        outcome: "failed",
        subscriptionRemoved: true,
      });

      fake.failNext("webhook_subscription_create", 503);
      await expect(
        adapter.createSubscription(tokens.accessToken, request),
      ).resolves.toMatchObject({
        outcome: "failed",
        retryable: true,
        subscriptionRemoved: true,
      });
      expect(fake.subscriptions()).toHaveLength(0);

      ok(await adapter.createSubscription(tokens.accessToken, request));
      fake.omitCreatorNext();
      await expect(
        adapter.createSubscription(tokens.accessToken, request),
      ).resolves.toEqual({
        outcome: "failed",
        errorCode: "calendly_subscription_creator_missing",
        retryable: false,
        subscriptionRemoved: true,
      });
    });

    it("replaces its own earlier subscription and leaves another URL's alone", async () => {
      const { fake, adapter, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      const other = ok(
        await adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl: otherCallbackUrl,
          secret: "o".repeat(43),
          profile,
        }),
      );
      const first = ok(
        await adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile,
        }),
      );
      const mark = fake.requests.length;
      const second = ok(
        await adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret: "t".repeat(43),
          profile,
        }),
      );

      expect(second.id).not.toBe(first.id);
      expect(
        fake.requests
          .slice(mark)
          .map((request) => [request.endpoint, request.status]),
      ).toEqual([
        ["webhook_subscriptions_list", 200],
        ["webhook_subscription_delete", 204],
        ["webhook_subscription_create", 201],
      ]);
      expect(
        fake
          .subscriptions()
          .map((item) => item.uri)
          .sort(),
      ).toEqual([other.id, second.id].sort());
      expect(fake.signingKeyFor(other.id)).toBe("o".repeat(43));
      expect(fake.signingKeyFor(second.id)).toBe("t".repeat(43));
    });

    it("clears and retries once when Calendly answers 409", async () => {
      const { fake, adapter, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      fake.failNext("webhook_subscription_create", 409);
      const mark = fake.requests.length;
      const created = ok(
        await adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile,
        }),
      );
      expect(
        fake.requests
          .slice(mark)
          .map((request) => [request.endpoint, request.status]),
      ).toEqual([
        ["webhook_subscriptions_list", 200],
        ["webhook_subscription_create", 409],
        ["webhook_subscriptions_list", 200],
        ["webhook_subscription_create", 201],
      ]);
      expect(fake.subscriptions().map((item) => item.uri)).toEqual([
        created.id,
      ]);
    });

    it.each([
      "webhook_subscription_delete",
      "webhook_subscription_create",
    ] as const)(
      "fails setup with calendly_scope_missing when %s is refused, never as revoked",
      async (endpoint) => {
        const { fake, adapter, tokens } = setup();
        const profile = await profileOf(adapter, tokens.accessToken);
        ok(
          await adapter.createSubscription(tokens.accessToken, {
            authKind: "oauth",
            callbackUrl,
            secret,
            profile,
          }),
        );
        fake.forbid(endpoint);
        await expect(
          adapter.createSubscription(tokens.accessToken, {
            authKind: "oauth",
            callbackUrl,
            secret: "t".repeat(43),
            profile,
          }),
        ).resolves.toEqual({
          outcome: "failed",
          errorCode: "calendly_scope_missing",
          retryable: false,
          // A refused delete removed nothing; a refused create follows one
          // that did.
          ...(endpoint === "webhook_subscription_create"
            ? { subscriptionRemoved: true }
            : {}),
        });
      },
    );

    it("fails setup with calendly_access_refused when Calendly refuses without naming a scope", async () => {
      const { fake, adapter, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      fake.refuse("webhook_subscription_create");
      await expect(
        adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile,
        }),
      ).resolves.toEqual({
        outcome: "failed",
        errorCode: "calendly_access_refused",
        retryable: false,
      });
    });

    it("fails without calling Calendly when the profile has no organization", async () => {
      const { fake, adapter, user, tokens } = setup();
      await expect(
        adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile: { id: user, email: null, organizationId: null },
        }),
      ).resolves.toEqual({
        outcome: "failed",
        errorCode: "calendly_organization_missing",
        retryable: false,
      });
      expect(fake.requests).toHaveLength(0);
    });
  });

  describe("checkSubscription", () => {
    async function subscribed() {
      const context = setup();
      const profile = await profileOf(
        context.adapter,
        context.tokens.accessToken,
      );
      const created = ok(
        await context.adapter.createSubscription(context.tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile,
        }),
      );
      return { ...context, id: created.id };
    }

    it("reads an active subscription with the stored creator as active", async () => {
      const { adapter, tokens, id, user } = await subscribed();
      await expect(
        adapter.checkSubscription(tokens.accessToken, {
          ...stored(id),
          creator: user,
        }),
      ).resolves.toEqual({ outcome: "ok", value: "active" });
    });

    it("reads one with another creator as missing, and one it cannot match as unknown", async () => {
      const { adapter, tokens, id } = await subscribed();
      await expect(
        adapter.checkSubscription(tokens.accessToken, {
          ...stored(id),
          creator: "https://api.calendly.com/users/SOMEONEELSE",
        }),
      ).resolves.toEqual({ outcome: "ok", value: "missing" });
      await expect(
        adapter.checkSubscription(tokens.accessToken, stored(id)),
      ).resolves.toEqual({ outcome: "ok", value: "unknown" });
    });

    it("reads a disabled subscription as missing", async () => {
      const { fake, adapter, tokens, id } = await subscribed();
      fake.setSubscriptionState(id, "disabled");
      await expect(
        adapter.checkSubscription(tokens.accessToken, stored(id)),
      ).resolves.toEqual({ outcome: "ok", value: "missing" });
    });

    it("reads a deleted subscription as missing", async () => {
      const { adapter, tokens, id } = await subscribed();
      ok(await adapter.deleteSubscription(tokens.accessToken, stored(id)));
      await expect(
        adapter.checkSubscription(tokens.accessToken, stored(id)),
      ).resolves.toEqual({ outcome: "ok", value: "missing" });
    });

    it("reads no stored subscription as missing without calling Calendly", async () => {
      const { fake, adapter, tokens } = setup();
      await expect(
        adapter.checkSubscription(tokens.accessToken, stored(null)),
      ).resolves.toEqual({ outcome: "ok", value: "missing" });
      expect(fake.requests).toHaveLength(0);
    });

    it("reads a refused scope as unknown", async () => {
      const { fake, adapter, tokens, id } = await subscribed();
      fake.forbid("webhook_subscription_get");
      await expect(
        adapter.checkSubscription(tokens.accessToken, stored(id)),
      ).resolves.toEqual({ outcome: "ok", value: "unknown" });
    });
  });

  describe("deleteSubscription", () => {
    it("deletes, tolerates a second delete, and ignores a null id", async () => {
      const { fake, adapter, tokens } = setup();
      const profile = await profileOf(adapter, tokens.accessToken);
      const created = ok(
        await adapter.createSubscription(tokens.accessToken, {
          authKind: "oauth",
          callbackUrl,
          secret,
          profile,
        }),
      );
      const done = { outcome: "ok", value: null };
      await expect(
        adapter.deleteSubscription(tokens.accessToken, stored(created.id)),
      ).resolves.toEqual(done);
      expect(fake.subscriptions()).toHaveLength(0);
      await expect(
        adapter.deleteSubscription(tokens.accessToken, stored(created.id)),
      ).resolves.toEqual(done);
      expect(fake.requests.at(-1)).toMatchObject({
        endpoint: "webhook_subscription_delete",
        status: 404,
      });
      const mark = fake.requests.length;
      await expect(
        adapter.deleteSubscription(tokens.accessToken, stored(null)),
      ).resolves.toEqual(done);
      expect(fake.requests).toHaveLength(mark);
    });
  });

  describe("revokeTokens", () => {
    it("revokes both tokens so neither works afterwards", async () => {
      const { fake, adapter, tokens } = setup();
      const revokeTokens = adapter.revokeTokens!;
      await expect(revokeTokens(tokens)).resolves.toEqual({
        outcome: "ok",
        value: null,
      });
      expect(fake.isAccessTokenLive(tokens.accessToken)).toBe(false);
      expect(fake.isRefreshTokenLive(tokens.refreshToken)).toBe(false);
      expect(
        fake.requests.filter((request) => request.endpoint === "revoke"),
      ).toHaveLength(2);
      await expect(
        adapter.readProfile(tokens.accessToken),
      ).resolves.toMatchObject({
        outcome: "unauthorized",
        status: 401,
      });
      await expect(
        adapter.refreshTokens(tokens.refreshToken),
      ).resolves.toMatchObject({
        outcome: "unauthorized",
        status: 401,
      });
    });

    it("still revokes the access token when Calendly refuses the refresh token for good", async () => {
      const { fake, adapter, tokens } = setup();
      fake.failNext("revoke", 403);
      await expect(adapter.revokeTokens!(tokens)).resolves.toEqual({
        outcome: "failed",
        errorCode: "calendly_revoke_refused",
        retryable: false,
      });
      expect(fake.isAccessTokenLive(tokens.accessToken)).toBe(false);
    });

    it.each([429, 500])(
      "stops at a revoke a retry can change (%i)",
      async (status) => {
        const { fake, adapter, tokens } = setup();
        fake.failNext("revoke", status);
        await expect(adapter.revokeTokens!(tokens)).resolves.toMatchObject({
          outcome: "failed",
          retryable: true,
        });
        expect(fake.isAccessTokenLive(tokens.accessToken)).toBe(true);
      },
    );

    it("counts an already revoked token as revoked", async () => {
      const { adapter, tokens } = setup();
      const revokeTokens = adapter.revokeTokens!;
      ok(await revokeTokens(tokens));
      await expect(revokeTokens(tokens)).resolves.toEqual({
        outcome: "ok",
        value: null,
      });
      await expect(
        revokeTokens({ accessToken: tokens.accessToken, refreshToken: null }),
      ).resolves.toEqual({ outcome: "ok", value: null });
    });
  });

  describe("listChanges", () => {
    it("replays a candidate's booking in the common shape and never asks about anyone else", async () => {
      const { fake, adapter, user, tokens } = setup();
      const event = fake.addEvent(user, {
        startTime: "2026-12-12T15:00:00.000Z",
        endTime: "2026-12-12T15:30:00.000Z",
      });
      const invitee = fake.addInvitee(event, {
        email: "Ada.Candidate@Example.TEST",
        utmContent: reference,
      });
      const unrelated = fake.addEvent(user, {
        startTime: "2026-12-11T09:00:00.000Z",
        endTime: "2026-12-11T09:30:00.000Z",
      });
      fake.addInvitee(unrelated, { email: "stranger@example.test" });

      const result = await changePage(
        adapter,
        tokens.accessToken,
        query(user, [candidate]),
      );

      expect(result.nextPageToken).toBeNull();
      expect(result.nextCursor).toBe("calendly.v1.0.0");
      expect(result.changes).toHaveLength(1);
      const change = result.changes[0]!;
      expect(change).toEqual({
        uid: invitee,
        previousUid: null,
        successorUid: null,
        status: "accepted",
        startAt: "2026-12-12T15:00:00.000000Z",
        endAt: "2026-12-12T15:30:00.000000Z",
        eventTypeRef: "https://api.calendly.com/event_types/fake-event-type",
        attendeeEmails: [candidate],
        declinedAttendeeEmails: [],
        provenaRef: reference,
        providerUpdatedAt: expect.any(String),
      });
      expect(JSON.stringify(change)).not.toMatch(
        /Synthetic (Candidate|answer)/u,
      );

      const eventRequests = fake.requests.filter(
        (request) => request.endpoint === "scheduled_events",
      );
      expect(eventRequests.length).toBeGreaterThan(0);
      for (const request of eventRequests) {
        expect([candidate]).toContain(request.query.invitee_email);
        expect(request.query.sort).toBe("start_time:asc");
        expect(request.query.user).toBe(user);
        expect(request.query.min_start_time).toBe(windowStart);
        expect(request.query).not.toHaveProperty("status");
      }
      const inviteeRequests = fake.requests.filter(
        (request) => request.endpoint === "event_invitees",
      );
      expect(inviteeRequests).toHaveLength(1);
      expect(inviteeRequests[0]!.query.email).toBe(candidate);
    });

    it("reaches back seven days from now when the sync window starts later", async () => {
      const { fake, adapter, user, tokens } = setup();
      const event = fake.addEvent(user, {
        startTime: "2026-12-05T15:00:00.000Z",
        endTime: "2026-12-05T15:30:00.000Z",
      });
      const invitee = fake.addInvitee(event, { email: candidate });

      const result = await changePage(adapter, tokens.accessToken, {
        ...query(user, [candidate]),
        windowStart: "2026-12-09T00:00:00.000Z",
      });

      expect(result.changes.map(uidOf)).toEqual([invitee]);
      const eventRequests = fake.requests.filter(
        (request) => request.endpoint === "scheduled_events",
      );
      expect(eventRequests.length).toBeGreaterThan(0);
      for (const request of eventRequests)
        expect(request.query.min_start_time).toBe("2026-12-03T12:00:00.000Z");
    });

    it("reports a reschedule as the cancelled original pointing at its successor", async () => {
      const { fake, adapter, user, tokens } = setup();
      const original = fake.addEvent(user, {
        startTime: "2026-12-12T15:00:00.000Z",
        endTime: "2026-12-12T15:30:00.000Z",
      });
      const before = fake.addInvitee(original, {
        email: candidate,
        utmContent: reference,
      });
      const moved = fake.addEvent(user, {
        startTime: "2026-12-14T10:00:00.000Z",
        endTime: "2026-12-14T10:30:00.000Z",
      });
      const after = fake.addInvitee(moved, {
        email: candidate,
        oldInvitee: before,
        utmContent: reference,
      });
      fake.cancelInvitee(before, { newInvitee: after });
      fake.setEventStatus(original, "canceled");

      const result = await changePage(
        adapter,
        tokens.accessToken,
        query(user, [candidate]),
      );

      expect(result.changes).toHaveLength(2);
      expect(result.changes[0]).toMatchObject({
        uid: before,
        status: "rescheduled",
        successorUid: after,
        previousUid: null,
        providerUpdatedAt: null,
        provenaRef: reference,
      });
      expect(result.changes[1]).toMatchObject({
        uid: after,
        status: "accepted",
        previousUid: before,
        successorUid: null,
        provenaRef: reference,
      });
    });

    it("keeps its position without failing when Calendly answers 429 with a distant reset", async () => {
      const { fake, adapter, user, tokens } = setup();
      const event = fake.addEvent(user, {
        startTime: "2026-12-12T15:00:00.000Z",
        endTime: "2026-12-12T15:30:00.000Z",
      });
      fake.addInvitee(event, { email: candidate });
      fake.rateLimitNext("scheduled_events", 30);

      await expect(
        adapter.listChanges(tokens.accessToken, query(user, [candidate])),
      ).resolves.toEqual({
        outcome: "ok",
        value: {
          changes: [],
          nextPageToken: null,
          nextCursor: "calendly.v1.0.0",
          rateLimit: { remaining: 0, resetAt: "2026-12-10T12:00:30.000Z" },
          skippedCandidates: 0,
          failure: null,
        },
      });
      expect(
        fake.requests.filter(
          (request) =>
            request.endpoint === "scheduled_events" ||
            request.endpoint === "event_invitees",
        ),
      ).toHaveLength(1);
    });

    it("waits once for a reset seconds away and sends the request again", async () => {
      const { fake, user, tokens } = setup();
      const sleeps: number[] = [];
      const adapter = createCalendlyBookingAdapter({
        fetchApi: fake.fetch,
        oauth: { clientId, clientSecret, redirectUri },
        now: () => now,
        sleep: async (milliseconds) => {
          sleeps.push(milliseconds);
        },
      });
      const event = fake.addEvent(user, {
        startTime: "2026-12-12T15:00:00.000Z",
        endTime: "2026-12-12T15:30:00.000Z",
      });
      const invitee = fake.addInvitee(event, { email: candidate });
      fake.rateLimitNext("scheduled_events", 10);

      const page = await changePage(
        adapter,
        tokens.accessToken,
        query(user, [candidate]),
      );
      expect(sleeps).toEqual([10_000]);
      expect(page.changes.map(uidOf)).toEqual([invitee]);
      expect(page.nextCursor).toBe("calendly.v1.0.0");
    });

    it("resumes from its stored position across candidates once the request cap stops it", async () => {
      const { fake, adapter, user, tokens } = setup();
      const candidates = Array.from(
        { length: 25 },
        (_, index) =>
          `candidate-${String(index).padStart(2, "0")}@example.test`,
      );
      const expected = candidates.map((email, index) => {
        const start =
          Date.parse("2026-12-11T09:00:00.000Z") + index * 3_600_000;
        const event = fake.addEvent(user, {
          startTime: new Date(start).toISOString(),
          endTime: new Date(start + 1_800_000).toISOString(),
        });
        return fake.addInvitee(event, { email });
      });

      const first = await changePage(
        adapter,
        tokens.accessToken,
        query(user, candidates),
      );
      expect(first.nextPageToken).toBeNull();
      expect(first.nextCursor).toBe("calendly.v1.20.0");
      expect(first.changes).toHaveLength(20);

      const second = await changePage(
        adapter,
        tokens.accessToken,
        query(user, candidates, first.nextCursor),
      );
      // The second run reads to the end, then carries on from the start.
      expect(second.nextCursor).toBe("calendly.v1.15.0");
      expect(new Set([...first.changes, ...second.changes].map(uidOf))).toEqual(
        new Set(expected),
      );
    });

    it("follows Calendly's own page tokens and reads every event exactly once", async () => {
      const { fake, adapter, user, tokens } = setup();
      const expected: string[] = [];
      for (let index = 0; index < 101; index += 1) {
        const start = new Date(
          Date.parse("2026-12-11T00:00:00.000Z") + index * 3_600_000,
        );
        const event = fake.addEvent(user, {
          startTime: start.toISOString(),
          endTime: new Date(start.getTime() + 1_800_000).toISOString(),
        });
        expected.push(fake.addInvitee(event, { email: candidate }));
      }

      const seen: string[] = [];
      let cursor: string | null = null;
      let runs = 0;
      do {
        runs += 1;
        const result = await changePage(
          adapter,
          tokens.accessToken,
          query(user, [candidate], cursor),
        );
        seen.push(...result.changes.map(uidOf));
        cursor = result.nextCursor;
      } while (cursor !== "calendly.v1.0.0" && runs < 20);

      expect(cursor).toBe("calendly.v1.0.0");
      expect(runs).toBeGreaterThan(1);
      expect(seen).toEqual(expected);
      expect(
        fake.requests.some(
          (request) =>
            request.endpoint === "scheduled_events" &&
            request.query.page_token !== undefined,
        ),
      ).toBe(true);
    });

    it("skips an address Calendly cannot filter on without asking about it", async () => {
      const { fake, adapter, user, tokens } = setup();
      const unfilterable = `${"x".repeat(65)}@example.test`;
      const page = ok(
        await adapter.listChanges(
          tokens.accessToken,
          query(user, [unfilterable]),
        ),
      );
      expect(page.changes).toEqual([]);
      expect(page.nextPageToken).toBeNull();
      expect(fake.requests).toHaveLength(0);
    });

    it.each([
      ["forbid", "calendly_scope_missing"],
      ["refuse", "calendly_access_refused"],
    ] as const)(
      "reports a catch-up 403 (%s) as a failure that degrades, never as a revoked credential",
      async (refusal, errorCode) => {
        const { fake, adapter, user, tokens } = setup();
        fake[refusal]("scheduled_events");
        await expect(
          adapter.listChanges(tokens.accessToken, query(user, [candidate])),
        ).resolves.toEqual({ outcome: "failed", errorCode, retryable: false });
      },
    );

    it("answers an empty candidate list with an empty last page", async () => {
      const { fake, adapter, user, tokens } = setup();
      await expect(
        adapter.listChanges(tokens.accessToken, query(user, [])),
      ).resolves.toEqual({
        outcome: "ok",
        value: {
          changes: [],
          nextPageToken: null,
          nextCursor: "calendly.v1.0.0",
          rateLimit: null,
          skippedCandidates: 0,
          failure: null,
        },
      });
      expect(fake.requests).toHaveLength(0);
    });
  });

  describe("projectPayload", () => {
    it("projects a webhook invitee payload with the shared projection", () => {
      const { adapter } = setup();
      const uid =
        "https://api.calendly.com/scheduled_events/EEEE-event/invitees/IIII-invitee";
      expect(
        adapter.projectPayload({
          uri: uid,
          email: "Ada.Candidate@Example.TEST",
          name: "Synthetic Candidate",
          status: "active",
          rescheduled: false,
          old_invitee: null,
          new_invitee: null,
          tracking: { utm_content: reference },
          questions_and_answers: [
            { question: "q", answer: "Synthetic answer" },
          ],
          created_at: "2026-12-10T11:00:00.000000Z",
          updated_at: "2026-12-10T11:00:00.000000Z",
          scheduled_event: {
            uri: "https://api.calendly.com/scheduled_events/EEEE-event",
            name: "Synthetic intro",
            start_time: "2026-12-12T15:00:00.000000Z",
            end_time: "2026-12-12T15:30:00.000000Z",
            event_type: "https://api.calendly.com/event_types/TTTT-type",
          },
        }),
      ).toEqual({
        uid,
        previousUid: null,
        successorUid: null,
        status: "accepted",
        startAt: "2026-12-12T15:00:00.000000Z",
        endAt: "2026-12-12T15:30:00.000000Z",
        eventTypeRef: "https://api.calendly.com/event_types/TTTT-type",
        attendeeEmails: [candidate],
        declinedAttendeeEmails: [],
        provenaRef: reference,
        providerUpdatedAt: "2026-12-10T11:00:00.000000Z",
      });
    });
  });
});

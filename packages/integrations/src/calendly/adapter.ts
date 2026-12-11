import "server-only";

import {
  listCalendlyChanges,
  type BookingProviderAdapter,
  type BookingProviderProfile,
  type BookingProviderResult,
  type BookingRateLimit,
  type BookingSubscription,
  type CalendlyCallResult,
} from "@provena/application";
import { projectCalendlyInvitee } from "@provena/contracts";

import {
  createCalendlyClient,
  type CalendlyClient,
  type CalendlyClientOptions,
  type CalendlyInvitee,
  type CalendlyRateLimit,
  type CalendlyResult,
  type CalendlyScheduledEvent,
} from "./client.ts";
import { calendlyMaxPageSize } from "./contract.ts";

const calendlyFilterableEmail = /^[^\s@]{1,64}@[^\s@]{1,189}$/u;

/**
 * The user's own page as the database stores it. Calendly serves every user
 * page from calendly.com; anything else is not kept, so an unexpected value
 * only silences the Role link-ownership warning instead of failing setup.
 */
const calendlyOwnSchedulingUrl = /^https:\/\/calendly\.com\/[\x21-\x7e]+$/u;

function ownSchedulingUrl(value: string): string | null {
  return value.length <= 2048 && calendlyOwnSchedulingUrl.test(value)
    ? value
    : null;
}

type NotOk = Exclude<CalendlyResult<unknown>, { outcome: "ok" }>;

function failed<T>(
  errorCode: string,
  retryable: boolean,
): BookingProviderResult<T> {
  return Object.freeze({ outcome: "failed", errorCode, retryable });
}

function rateLimitOf(
  rateLimit: CalendlyRateLimit | null,
): BookingRateLimit | null {
  return rateLimit === null
    ? null
    : {
        remaining: rateLimit.remaining,
        resetAt: rateLimit.resetAt?.toISOString() ?? null,
      };
}

/** A 403 is a scope the hiring manager unticked; a 429 is retried later. */
function refusal<T>(result: NotOk, step: string): BookingProviderResult<T> {
  switch (result.outcome) {
    case "unauthorized":
      return { outcome: "unauthorized", status: 401, step };
    case "forbidden":
      return { outcome: "unauthorized", status: 403, step };
    case "rate_limited":
      return {
        outcome: "failed",
        errorCode: result.errorCode,
        retryable: true,
        rateLimit: rateLimitOf(result.rateLimit),
      };
    case "failed":
      return failed(result.errorCode, result.retryable);
  }
}

/** During setup a refused scope fails setup with a code the page explains. */
function setupRefusal<T>(
  result: NotOk,
  step: string,
): BookingProviderResult<T> {
  if (result.outcome !== "forbidden") return refusal(result, step);
  // A refusal that names no scope (an account or plan Calendly will not let
  // add webhooks) cannot be fixed by connecting again with every permission.
  return failed(
    result.scopeMissing ? "calendly_scope_missing" : "calendly_access_refused",
    false,
  );
}

function callResult<T>(result: CalendlyResult<T>): CalendlyCallResult<T> {
  switch (result.outcome) {
    case "ok":
      return {
        outcome: "ok",
        value: result.value,
        rateLimit: rateLimitOf(result.rateLimit),
      };
    case "rate_limited":
      return {
        outcome: "rate_limited",
        rateLimit: rateLimitOf(result.rateLimit),
      };
    case "unauthorized":
      return { outcome: "unauthorized", status: result.status };
    // A 403 is a scope or an account refusal, not a dead credential: the
    // connection turns degraded, never revoked, so its webhook route keeps
    // answering and Calendly keeps a subscription that still delivers.
    case "forbidden":
      return {
        outcome: "refused",
        errorCode: result.scopeMissing
          ? "calendly_scope_missing"
          : "calendly_access_refused",
      };
    case "failed":
      return {
        outcome: "failed",
        errorCode: result.errorCode,
        retryable: result.retryable,
      };
  }
}

/** The invitee as a webhook delivers it, so the catch-up and the webhook share
 * one projection. */
function inviteePayload(
  event: CalendlyScheduledEvent,
  invitee: CalendlyInvitee,
): unknown {
  return {
    uri: invitee.uri,
    email: invitee.email,
    status: invitee.status,
    rescheduled: invitee.rescheduled,
    old_invitee: invitee.oldInvitee,
    new_invitee: invitee.newInvitee,
    tracking: { utm_content: invitee.utmContent },
    created_at: invitee.createdAt,
    updated_at: invitee.updatedAt,
    scheduled_event: {
      uri: event.uri,
      start_time: event.startTime,
      end_time: event.endTime,
      event_type: event.eventType,
    },
  };
}

/** Deletes every subscription of this user at Provena's URL. */
async function deleteOurSubscriptions(
  client: CalendlyClient,
  accessToken: string,
  query: Readonly<{ organization: string; user: string; callbackUrl: string }>,
  onDelete: () => void = () => undefined,
): Promise<BookingProviderResult<null>> {
  let pageToken: string | null = null;
  const ours: string[] = [];
  for (let page = 0; page < 10; page += 1) {
    const listed = await client.listWebhookSubscriptions(accessToken, {
      organization: query.organization,
      user: query.user,
      scope: "user",
      count: calendlyMaxPageSize,
      pageToken,
    });
    if (listed.outcome !== "ok")
      return setupRefusal(listed, "list_subscriptions");
    for (const subscription of listed.value.items)
      if (subscription.callbackUrl === query.callbackUrl)
        ours.push(subscription.uri);
    pageToken = listed.value.nextPageToken;
    if (pageToken === null) break;
  }
  for (const uri of ours) {
    const deleted = await client.deleteWebhookSubscription(accessToken, uri);
    // A refusal is known not to have deleted it; a timeout or 5xx may have.
    if (
      deleted.outcome === "ok" ||
      (deleted.outcome === "failed" && deleted.retryable)
    )
      onDelete();
    if (deleted.outcome !== "ok")
      return setupRefusal(deleted, "delete_subscription");
  }
  return { outcome: "ok", value: null };
}

/** How far back every catch-up reads, so a booking whose webhook was lost is
 * still found however recently the cursor last advanced. */
const calendlyCatchUpLookbackMs = 7 * 24 * 60 * 60 * 1000;

/** The earlier of the sync window and seven days before now. */
function catchUpWindowStart(windowStart: string, now: Date): string {
  const lookback = new Date(now.getTime() - calendlyCatchUpLookbackMs);
  return Date.parse(windowStart) <= lookback.getTime()
    ? windowStart
    : lookback.toISOString();
}

/** The clock and the wait the catch-up uses before retrying a 429 whose
 * window resets within seconds; tests inject both. */
export type CalendlyAdapterTiming = Readonly<{
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
}>;

function sleepFor(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function createCalendlyBookingAdapterFromClient(
  client: CalendlyClient,
  timing: CalendlyAdapterTiming = {},
): BookingProviderAdapter {
  const now = timing.now ?? (() => new Date());
  const sleep = timing.sleep ?? sleepFor;
  const adapter: BookingProviderAdapter = {
    provider: "calendly",
    setupRemovesSubscription: true,

    async obtainTokens(credential) {
      // Calendly takes OAuth only, and always with PKCE.
      if (
        credential.kind !== "authorization_code" ||
        credential.verifier === null
      )
        return failed("calendly_credential_unsupported", false);
      const tokens = await client.exchangeCode(
        credential.code,
        credential.verifier,
      );
      return tokens.outcome === "ok"
        ? { outcome: "ok", value: tokens.value }
        : refusal(tokens, "token");
    },

    async refreshTokens(refreshToken) {
      const tokens = await client.refreshTokens(refreshToken);
      return tokens.outcome === "ok"
        ? { outcome: "ok", value: tokens.value }
        : refusal(tokens, "refresh");
    },

    // The token's `scope` field is not reliable and a user can untick scopes,
    // so setup probes one endpoint of each scope it needs.
    async readProfile(accessToken, options) {
      const user = await client.getCurrentUser(accessToken);
      if (user.outcome !== "ok") return setupRefusal(user, "profile");
      const profile: BookingProviderProfile = {
        id: user.value.uri,
        email: user.value.email,
        organizationId: user.value.currentOrganization,
        schedulingUrl: ownSchedulingUrl(user.value.schedulingUrl),
      };
      // The probe lists one of the user's meetings, so only setup sends it.
      if (options?.verifyAccess === false)
        return { outcome: "ok", value: profile };
      const events = await client.listScheduledEvents(accessToken, {
        user: user.value.uri,
        count: 1,
      });
      if (events.outcome !== "ok")
        return setupRefusal(events, "scheduled_events");
      const subscriptions = await client.listWebhookSubscriptions(accessToken, {
        organization: user.value.currentOrganization,
        user: user.value.uri,
        scope: "user",
        count: 1,
      });
      if (subscriptions.outcome !== "ok")
        return setupRefusal(subscriptions, "list_subscriptions");
      return { outcome: "ok", value: profile };
    },

    async createSubscription(accessToken, request) {
      const organization = request.profile.organizationId ?? null;
      if (organization === null)
        return failed("calendly_organization_missing", false);
      const target = {
        organization,
        user: request.profile.id,
        callbackUrl: request.callbackUrl,
      };
      // A second subscription for the same user and URL is refused with 409,
      // so any earlier one of Provena's is removed first. Once a delete has
      // succeeded, or may have, a failure says so: the live connection's
      // subscription may be gone.
      let removedAny = false;
      const onDelete = () => {
        removedAny = true;
      };
      const removing = <T>(
        result: BookingProviderResult<T>,
      ): BookingProviderResult<T> =>
        result.outcome === "ok" || !removedAny
          ? result
          : { ...result, subscriptionRemoved: true };
      const cleared = await deleteOurSubscriptions(
        client,
        accessToken,
        target,
        onDelete,
      );
      if (cleared.outcome !== "ok") return removing(cleared);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const created = await client.createWebhookSubscription(accessToken, {
          url: request.callbackUrl,
          organization,
          user: request.profile.id,
          scope: "user",
          signingKey: request.secret,
        });
        if (created.outcome === "ok") {
          // Without its creator a delivery cannot be checked, so every one
          // would be refused; the subscription is removed and setup fails.
          if (created.value.creator === null) {
            await client.deleteWebhookSubscription(
              accessToken,
              created.value.uri,
            );
            return removing(
              failed("calendly_subscription_creator_missing", false),
            );
          }
          const subscription: BookingSubscription = {
            id: created.value.uri,
            creator: created.value.creator,
            resourceId: null,
            expiresAt: null,
          };
          return { outcome: "ok", value: subscription };
        }
        if (created.outcome !== "already_exists")
          return removing(setupRefusal(created, "create_subscription"));
        const retried = await deleteOurSubscriptions(
          client,
          accessToken,
          target,
          onDelete,
        );
        if (retried.outcome !== "ok") return removing(retried);
      }
      return removing(failed("calendly_subscription_conflict", true));
    },

    async checkSubscription(accessToken, subscription) {
      if (subscription.id === null) return { outcome: "ok", value: "missing" };
      const read = await client.getWebhookSubscription(
        accessToken,
        subscription.id,
      );
      if (read.outcome === "forbidden")
        return { outcome: "ok", value: "unknown" };
      if (read.outcome !== "ok") return refusal(read, "read_subscription");
      // Calendly disables a subscription after a day of failed deliveries; it
      // then delivers nothing, as if it were gone.
      if (read.value === null || read.value.state === "disabled")
        return { outcome: "ok", value: "missing" };
      // Deliveries are checked against the stored creator: one that differs
      // would refuse them all, and one Calendly does not name cannot be
      // confirmed.
      if (subscription.creator === null || read.value.creator === null)
        return { outcome: "ok", value: "unknown" };
      return {
        outcome: "ok",
        value:
          read.value.creator === subscription.creator ? "active" : "missing",
      };
    },

    async deleteSubscription(accessToken, subscription) {
      if (subscription.id === null) return { outcome: "ok", value: null };
      const deleted = await client.deleteWebhookSubscription(
        accessToken,
        subscription.id,
      );
      return deleted.outcome === "ok"
        ? { outcome: "ok", value: null }
        : refusal(deleted, "delete_subscription");
    },

    async revokeTokens(tokens) {
      let refused: string | null = null;
      for (const token of [tokens.refreshToken, tokens.accessToken]) {
        if (token === null) continue;
        const revoked = await client.revokeToken(token);
        // A token Calendly already refuses is as good as revoked.
        if (revoked.outcome === "ok" || revoked.outcome === "unauthorized")
          continue;
        if (
          revoked.outcome === "rate_limited" ||
          (revoked.outcome === "failed" && revoked.retryable)
        )
          return refusal(revoked, "revoke");
        // A refusal a retry cannot change still tries the other token.
        refused ??=
          revoked.outcome === "forbidden"
            ? "calendly_revoke_refused"
            : revoked.errorCode;
      }
      return refused === null
        ? { outcome: "ok", value: null }
        : failed(refused, false);
    },

    listChanges(accessToken, query) {
      return listCalendlyChanges<CalendlyScheduledEvent, CalendlyInvitee>(
        {
          listScheduledEvents: async (request) =>
            callResult(
              await client.listScheduledEvents(accessToken, {
                user: request.userUri,
                inviteeEmail: request.inviteeEmail,
                minStartTime: request.minStartTime,
                count: calendlyMaxPageSize,
                pageToken: request.pageToken,
              }),
            ),
          listEventInvitees: async (request) =>
            callResult(
              await client.listEventInvitees(accessToken, request.eventUri, {
                email: request.inviteeEmail,
                count: calendlyMaxPageSize,
                pageToken: request.pageToken,
              }),
            ),
          project: (event, invitee) =>
            projectCalendlyInvitee(inviteePayload(event, invitee)),
        },
        {
          ...query,
          windowStart: catchUpWindowStart(query.windowStart, now()),
          // An address Calendly cannot filter on is skipped rather than
          // failing the whole catch-up.
          candidateEmails: query.candidateEmails.filter((email) =>
            calendlyFilterableEmail.test(email),
          ),
        },
        { now, sleep },
      );
    },

    projectPayload(payload) {
      return projectCalendlyInvitee(payload);
    },
  };
  return Object.freeze(adapter);
}

export function createCalendlyBookingAdapter(
  options: CalendlyClientOptions & Pick<CalendlyAdapterTiming, "sleep">,
): BookingProviderAdapter {
  return createCalendlyBookingAdapterFromClient(createCalendlyClient(options), {
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
  });
}

import { ResponseError, type Instantly } from "@instantlyai/sdk";
import type {
  MailboxConfiguration,
  MailboxObservation,
  SendingInfrastructurePort,
  WarmupAnalytics,
} from "@provena/application";

import { parseResponse, type InstantlyCallRunner } from "./client.ts";
import { mapAccountStatus, mapWarmupStatus } from "./mapping.ts";
import {
  accountSchema,
  backgroundJobSchema,
  warmupAnalyticsSchema,
  type AccountResponse,
  type WarmupAnalyticsAggregate,
} from "./schemas.ts";
import type { UnknownEnumTally } from "./telemetry.ts";

type AccountOperations = Pick<
  SendingInfrastructurePort,
  "configureMailbox" | "enableWarmup" | "readMailboxes" | "readWarmupAnalytics"
>;

function toMailboxObservation(
  account: AccountResponse,
  tally: UnknownEnumTally,
): MailboxObservation {
  return Object.freeze({
    accountStatus: mapAccountStatus(account.status, tally),
    // A newly provisioned managed account can warm before Instantly reports a
    // campaign sending limit, so preserve that absence as unknown.
    dailyLimit: account.daily_limit,
    email: account.email,
    firstName: account.first_name,
    lastName: account.last_name,
    setupPending: account.setup_pending,
    slowRampEnabled: account.enable_slow_ramp ?? null,
    warmupScore: account.stat_warmup_score ?? null,
    warmupStartedAt:
      account.timestamp_warmup_start === null
        ? null
        : new Date(account.timestamp_warmup_start),
    warmupStatus: mapWarmupStatus(account.warmup_status, tally),
  });
}

function toWarmupAnalytics(
  email: string,
  aggregate: WarmupAnalyticsAggregate,
): WarmupAnalytics {
  return Object.freeze({
    email,
    healthScore: aggregate.health_score ?? null,
    landedInbox: aggregate.landed_inbox ?? 0,
    landedSpam: aggregate.landed_spam ?? 0,
    received: aggregate.received ?? 0,
    sent: aggregate.sent ?? 0,
  });
}

/**
 * Only the fields the caller set are sent, so an omitted field is left as the
 * provider has it. Two fields have no way in. `daily_limit`, because Provena's
 * cap is a stored policy row and is never written to the provider. And
 * `signature`, because Provena composes the closing into the message body: the
 * account's signature is nullable at Instantly and is left at the null a new
 * account starts with, so this never writes it either way.
 */
function toPatchBody(input: MailboxConfiguration) {
  return {
    ...(input.firstName === undefined ? {} : { first_name: input.firstName }),
    ...(input.lastName === undefined ? {} : { last_name: input.lastName }),
    ...(input.slowRamp === undefined
      ? {}
      : { enable_slow_ramp: input.slowRamp }),
  };
}

export function createAccountOperations(
  client: Instantly,
  execute: InstantlyCallRunner,
): AccountOperations {
  return {
    readMailboxes: (input, context) =>
      execute("readMailboxes", context, async (signal, tally) => {
        const observations: MailboxObservation[] = [];
        for (const email of input.emails) {
          try {
            const account = parseResponse(
              accountSchema,
              await client.accounts.get(email, { signal }),
            );
            observations.push(toMailboxObservation(account, tally));
          } catch (error: unknown) {
            // An accepted order can precede the account's availability. Its
            // absence must not discard observations for existing mailboxes.
            if (error instanceof ResponseError && error.response.status === 404)
              continue;
            throw error;
          }
        }
        return Object.freeze(observations);
      }),

    readWarmupAnalytics: (input, context) =>
      execute("readWarmupAnalytics", context, async (signal) => {
        const response = parseResponse(
          warmupAnalyticsSchema,
          await client.accounts.getWarmupAnalytics(
            { GetWarmupAnalyticsRequest: { emails: [...input.emails] } },
            { signal },
          ),
        );
        const aggregates = response.aggregate_data ?? {};
        const analytics: WarmupAnalytics[] = [];
        for (const email of input.emails) {
          const aggregate = aggregates[email];
          if (aggregate !== undefined) {
            analytics.push(toWarmupAnalytics(email, aggregate));
          }
        }
        return Object.freeze(analytics);
      }),

    configureMailbox: (input, context) =>
      execute("configureMailbox", context, async (signal) => {
        await client.accounts.update(input.email, toPatchBody(input), {
          signal,
        });
        return null;
      }),

    enableWarmup: (input, context) =>
      execute("enableWarmup", context, async (signal) => {
        const job = parseResponse(
          backgroundJobSchema,
          await client.accounts.enableWarmupFor(
            { emails: [...input.emails] },
            { signal },
          ),
        );
        return Object.freeze({ jobId: job.id });
      }),
  };
}

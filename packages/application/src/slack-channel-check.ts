import type {
  SlackChannelObservation,
  SlackChannelToCheck,
  SlackChannelWorkerStore,
} from "./slack-channel-store.ts";
import {
  isRetryableSlackError,
  safeSlackCode,
} from "./slack-channel-provisioning.ts";
import type { SlackChannelInfo, SlackPort, SlackResult } from "./slack-port.ts";
import type { TelemetryRecord } from "./telemetry.ts";

/**
 * The Slack estate's reconciliation, in two reads a worker runs as two
 * steps: probe the bot's token, then look at every live channel (or the one
 * a Member asked about) and tell the database what Slack said. Neither takes
 * a provider-effect claim, because neither changes anything at Slack; the
 * database function owns every edge — the task it raises or completes, the
 * held deliveries it re-requests — and answers the same to a repeated
 * observation, which is what makes a rerun of either step safe.
 *
 * Slack refusing the token is a connection fact, not a channel fact: the
 * probe records it and the pass stops, because the database marks every
 * channel `token_invalid` from that one row and a per-channel read would
 * only say the same thing again. Neither step's result carries a Slack
 * identifier; the installation's own team id, which `conversations.info`
 * lists among a shared channel's teams, comes with each listed row.
 */

export type SlackChannelCheckTelemetryEventName =
  "slack_connection_probe" | "slack_channel_check_completed";

export interface SlackChannelCheckTelemetryPort {
  readonly record: (
    name: SlackChannelCheckTelemetryEventName,
    fields: TelemetryRecord,
  ) => void;
}

export type CheckSlackChannelsPorts = Readonly<{
  slack: SlackPort;
  store: SlackChannelWorkerStore;
  telemetry: SlackChannelCheckTelemetryPort;
}>;

export type SlackConnectionProbeOutcome =
  | Readonly<{ outcome: "connected" }>
  | Readonly<{ outcome: "not_configured" }>
  | Readonly<{ outcome: "token_invalid"; errorCode: string }>
  | Readonly<{
      outcome: "retry";
      reasonCode: string;
      retryAfterSeconds: number | null;
    }>;

export type ObserveSlackChannelsCommand = Readonly<{
  correlationId: string;
  /** Null observes every live channel; an id observes only that one. */
  channelId: string | null;
}>;

export type SlackChannelCheckCounts = Readonly<{
  listed: number;
  healthy: number;
  unhealthy: number;
  notFound: number;
  /** A refused read that says nothing about the channel; the next pass asks again. */
  skipped: number;
}>;

export type ObserveSlackChannelsResult =
  | Readonly<{ outcome: "observed"; counts: SlackChannelCheckCounts }>
  | Readonly<{
      outcome: "retry";
      reasonCode: string;
      retryAfterSeconds: number | null;
      counts: SlackChannelCheckCounts;
    }>;

/**
 * Slack's answers that mean the bot's token is no good, as `auth.test` and
 * every other method report them. `provider_not_configured` is the
 * unavailable port's own answer and is kept apart: it is a configuration
 * fact, not a refusal.
 */
const tokenInvalidErrors: ReadonlySet<string> = new Set([
  "account_inactive",
  "invalid_auth",
  "not_authed",
  "token_expired",
  "token_revoked",
]);

const providerNotConfiguredError = "provider_not_configured";

/**
 * The one code the connection row stores for a refused token, whichever of
 * Slack's five names it arrived under: the database fans that literal out to
 * every live channel's `health_reason`. The probe outcome keeps Slack's own
 * word for the log.
 */
export const slackTokenInvalidErrorCode = "token_invalid";

export function isSlackTokenInvalidError(error: string): boolean {
  return tokenInvalidErrors.has(error);
}

type Failure =
  | Readonly<{ kind: "thrown" }>
  | Readonly<{
      kind: "refused";
      error: string;
      retryAfterSeconds: number | null;
    }>;

type Attempt<T> =
  Readonly<{ ok: true; value: T }> | Readonly<{ ok: false; failure: Failure }>;

async function attempt<T>(
  call: () => Promise<SlackResult<T>>,
): Promise<Attempt<T>> {
  let result: SlackResult<T>;
  try {
    result = await call();
  } catch {
    return Object.freeze({
      ok: false,
      failure: Object.freeze({ kind: "thrown" }),
    });
  }
  if (result.ok) return Object.freeze({ ok: true, value: result.value });
  return Object.freeze({
    ok: false,
    failure: Object.freeze({
      kind: "refused",
      error: result.error,
      retryAfterSeconds: result.retryAfterSeconds ?? null,
    }),
  });
}

type Retry = Readonly<{
  outcome: "retry";
  reasonCode: string;
  retryAfterSeconds: number | null;
}>;

function retryOf(failure: Failure): Retry {
  return failure.kind === "thrown"
    ? Object.freeze({
        outcome: "retry",
        reasonCode: "transport_failed",
        retryAfterSeconds: null,
      })
    : Object.freeze({
        outcome: "retry",
        reasonCode: safeSlackCode(failure.error, "provider_error"),
        retryAfterSeconds:
          failure.error === "ratelimited" ? failure.retryAfterSeconds : null,
      });
}

/** A read that did not answer — thrown, rate-limited, or Slack's own transient error. */
function isRetryable(failure: Failure): boolean {
  return failure.kind === "thrown" || isRetryableSlackError(failure.error);
}

export async function probeSlackConnection(
  ports: CheckSlackChannelsPorts,
  correlationId: string,
): Promise<SlackConnectionProbeOutcome> {
  const probed = await attempt(() => ports.slack.authTest());
  let reRequestedDeliveryCount: number | null = null;
  const disconnected = async (errorCode: string): Promise<void> => {
    await ports.store.recordSlackConnectionProbe({
      appId: null,
      botUserId: null,
      enterpriseId: null,
      errorCode,
      status: "disconnected",
      teamId: null,
      teamName: null,
    });
  };
  const finish = (
    outcome: SlackConnectionProbeOutcome,
  ): SlackConnectionProbeOutcome => {
    ports.telemetry.record(
      "slack_connection_probe",
      Object.freeze({
        correlation_id: correlationId,
        error_code:
          outcome.outcome === "token_invalid"
            ? outcome.errorCode
            : outcome.outcome === "not_configured"
              ? providerNotConfiguredError
              : null,
        outcome: outcome.outcome,
        re_requested_delivery_count: reRequestedDeliveryCount,
        reason_code: outcome.outcome === "retry" ? outcome.reasonCode : null,
      }),
    );
    return outcome;
  };

  if (probed.ok) {
    const recorded = await ports.store.recordSlackConnectionProbe({
      // `auth.test` does not name the app, and the manifest's id is not
      // configured anywhere; the database keeps what it has.
      appId: null,
      botUserId: probed.value.botUserId,
      enterpriseId: probed.value.enterpriseId,
      errorCode: null,
      status: "connected",
      teamId: probed.value.teamId,
      teamName: probed.value.teamName,
    });
    reRequestedDeliveryCount = recorded.reRequestedDeliveryCount;
    return finish({ outcome: "connected" });
  }
  const failure = probed.failure;
  if (failure.kind === "refused") {
    if (failure.error === providerNotConfiguredError) {
      await disconnected(providerNotConfiguredError);
      return finish({ outcome: "not_configured" });
    }
    if (isSlackTokenInvalidError(failure.error)) {
      await disconnected(slackTokenInvalidErrorCode);
      return finish({ errorCode: failure.error, outcome: "token_invalid" });
    }
  }
  if (isRetryable(failure)) return finish(retryOf(failure));
  // A definite refusal that is not about the token — a scope the manifest
  // lacks, say — still means Provena cannot reach Slack as itself.
  const errorCode = safeSlackCode(
    failure.kind === "thrown" ? "transport_failed" : failure.error,
    "provider_error",
  );
  await disconnected(errorCode);
  return finish({ errorCode, outcome: "token_invalid" });
}

function observationOf(
  target: SlackChannelToCheck,
  correlationId: string,
  info: SlackChannelInfo,
): SlackChannelObservation {
  // The installation's own team is listed among a shared channel's teams and
  // is not a client presence. A channel with no remote team — never shared,
  // or shared with nobody left — reads as healthy with none: the bot is in
  // it and it is not archived, and the database lets an observation carrying
  // no remote team neither promote the channel nor treat it as lost, because
  // only a remote team or a member's join says the client is there.
  const remoteTeamIds = info.sharedTeamIds.filter(
    (id) => id !== target.installationTeamId,
  );
  if (info.isArchived) {
    return Object.freeze({
      channelId: target.channelId,
      correlationId,
      healthReason: "archived",
      observed: "unhealthy",
      remoteTeamIds,
    });
  }
  return Object.freeze({
    channelId: target.channelId,
    correlationId,
    healthReason: null,
    observed: "healthy",
    remoteTeamIds: info.isExtShared ? remoteTeamIds : [],
  });
}

/**
 * Observe every listed channel, or the one asked for. A refused read that
 * says nothing about the channel — a rate limit, a transport failure — stops
 * the pass as `retry` with what was observed so far already recorded, since
 * each observation is its own write; a definite `channel_not_found` is a
 * fact about the channel and is recorded as one.
 */
export async function observeSlackChannels(
  ports: CheckSlackChannelsPorts,
  command: ObserveSlackChannelsCommand,
): Promise<ObserveSlackChannelsResult> {
  const listed = await ports.store.listSlackChannelsToCheck();
  const targets =
    command.channelId === null
      ? listed
      : listed.filter(({ channelId }) => channelId === command.channelId);
  const counts = {
    healthy: 0,
    listed: targets.length,
    notFound: 0,
    skipped: 0,
    unhealthy: 0,
  };
  const finish = (
    result: ObserveSlackChannelsResult,
  ): ObserveSlackChannelsResult => {
    ports.telemetry.record(
      "slack_channel_check_completed",
      Object.freeze({
        correlation_id: command.correlationId,
        healthy_count: result.counts.healthy,
        listed_count: result.counts.listed,
        not_found_count: result.counts.notFound,
        outcome: result.outcome,
        reason_code: result.outcome === "retry" ? result.reasonCode : null,
        requested_channel_id: command.channelId,
        skipped_count: result.counts.skipped,
        unhealthy_count: result.counts.unhealthy,
      }),
    );
    return result;
  };
  const stopped = (retry: Retry): ObserveSlackChannelsResult =>
    finish({
      ...retry,
      counts: Object.freeze({
        ...counts,
        skipped:
          counts.listed - counts.healthy - counts.unhealthy - counts.notFound,
      }),
    });

  for (const target of targets) {
    const read = await attempt(() =>
      ports.slack.getChannelInfo({ channelId: target.externalId }),
    );
    let observation: SlackChannelObservation;
    if (read.ok) {
      observation = observationOf(target, command.correlationId, read.value);
    } else if (
      read.failure.kind === "refused" &&
      read.failure.error === "channel_not_found"
    ) {
      observation = Object.freeze({
        channelId: target.channelId,
        correlationId: command.correlationId,
        healthReason: null,
        observed: "not_found",
        remoteTeamIds: [],
      });
    } else if (
      read.failure.kind === "refused" &&
      isSlackTokenInvalidError(read.failure.error)
    ) {
      // The probe that ran first passed; a token that went bad mid-pass is
      // the next probe's to record, not a per-channel fact.
      return stopped({
        outcome: "retry",
        reasonCode: read.failure.error,
        retryAfterSeconds: null,
      });
    } else if (isRetryable(read.failure)) {
      return stopped(retryOf(read.failure));
    } else {
      // A definite refusal about this channel that is not "gone" — the bot
      // lacks a scope to read it, say. Nothing true can be said about it.
      counts.skipped += 1;
      continue;
    }
    await ports.store.recordSlackChannelObservation(observation);
    if (observation.observed === "healthy") counts.healthy += 1;
    else if (observation.observed === "unhealthy") counts.unhealthy += 1;
    else counts.notFound += 1;
  }
  return finish({ counts: Object.freeze({ ...counts }), outcome: "observed" });
}

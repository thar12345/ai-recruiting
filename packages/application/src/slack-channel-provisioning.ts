import {
  deriveEffectSubject,
  provenaEffectSubjectNamespace,
  type ProviderEffectFingerprint,
  type ProviderReconciliationOutcome,
} from "@provena/domain";

import type { OperatorAlertPort } from "./operator-alerts.ts";
import type { ProviderCallOutcome } from "./outreach-ports.ts";
import {
  executeProviderEffect,
  raiseProviderEffectAlert,
  type ExecuteProviderEffectResult,
  type ProviderIdempotencyPort,
} from "./provider-effects.ts";
import type { SlackChannelWorkerStore } from "./slack-channel-store.ts";
import type { SlackCallFailure, SlackPort, SlackResult } from "./slack-port.ts";
import type { TelemetryRecord } from "./telemetry.ts";

/**
 * Creating a Company's Slack Connect channel and inviting the client into
 * it. Both are durable provider effects keyed on the outbox event that asked
 * for them: a retried dispatch replays the completed effect instead of
 * creating a second channel, and a lost answer to `conversations.create` is
 * reconciled against Slack's own channel list by name, which is also how a
 * channel made by a run that crashed before recording it is adopted.
 *
 * An invite has no list to reconcile against. A second invite to the same
 * address supersedes the first at Slack and reaches the same person, so a
 * lost answer is treated as not sent and the invite is sent again; nothing
 * here can reach a candidate.
 */

export type SlackChannelTelemetryEventName =
  | "slack_channel_effect"
  | "slack_channel_provision_completed"
  | "slack_channel_invite_completed";

export interface SlackChannelTelemetryPort {
  readonly record: (
    name: SlackChannelTelemetryEventName,
    fields: TelemetryRecord,
  ) => void;
}

export type SlackChannelPorts = Readonly<{
  alerts: OperatorAlertPort;
  idempotency: ProviderIdempotencyPort;
  /** The unavailable port answers `provider_not_configured`; the run then fails closed. */
  slack: SlackPort;
  store: SlackChannelWorkerStore;
  telemetry: SlackChannelTelemetryPort;
}>;

export type ProvisionSlackChannelCommand = Readonly<{
  correlationId: string;
  /** Exact internal users in the bot's workspace, independent of Role/CPL assignment. */
  coreMemberUserIds: readonly string[];
  now: () => Date;
  /** The provision event's id: the effects' subject and their idempotency. */
  outboxEventId: string;
  requestId: string;
}>;

export type ProvisionSlackChannelResult =
  | Readonly<{
      outcome: "created";
      /** True when no channel was created this run because the effect had completed. */
      replayed: boolean;
      reRequestedDeliveryCount: number;
    }>
  | Readonly<{ outcome: "already_settled"; status: string }>
  | Readonly<{ outcome: "failed"; failureCode: string }>
  | Readonly<{
      outcome: "retry";
      reasonCode: string;
      retryAfterSeconds: number | null;
    }>
  | Readonly<{ outcome: "not_found" }>;

export type InviteSlackChannelMemberCommand = Readonly<{
  channelId: string;
  correlationId: string;
  inviteKind: "email" | "user";
  now: () => Date;
  /** The invite event's id: the effect's subject and its idempotency. */
  outboxEventId: string;
  /**
   * For a user invite, the ids the caller pinned before the effect ran and
   * carries across its retries. The effect invites exactly these and settles
   * exactly these; the channel's pending list is never re-read for it, so an
   * id a Member adds between attempts stays pending for its own event. The
   * set is also bound into the effect's request fingerprint, so a replay
   * naming a different set is refused rather than settled.
   */
  pendingMemberUserIds: readonly string[] | null;
}>;

export type InviteSlackChannelMemberResult =
  | Readonly<{
      outcome: "invited";
      inviteKind: "email" | "user";
      invitedCount: number;
      replayed: boolean;
    }>
  | Readonly<{ outcome: "nothing_pending"; inviteKind: "user" }>
  | Readonly<{ outcome: "channel_retired" }>
  | Readonly<{ outcome: "invite_email_missing" }>
  | Readonly<{
      outcome: "failed";
      inviteKind: "email" | "user";
      failureCode: string;
    }>
  | Readonly<{
      outcome: "retry";
      reasonCode: string;
      retryAfterSeconds: number | null;
    }>
  | Readonly<{ outcome: "not_found" }>;

export const slackChannelCreateEffectName = "slack_channel_create";
export const slackChannelInviteEmailEffectName = "slack_channel_invite_email";
export const slackChannelInviteUsersEffectName = "slack_channel_invite_users";
export const slackChannelInviteCoreMemberEffectName =
  "slack_channel_invite_core_member";
/** Stored when every attempt ended retryable: Slack never gave a definite answer. */
export const slackProviderUnavailableFailureCode = "provider_unavailable";

const channelResourceType = "slack_channel";
const inviteResourceType = "slack_invite";
const effectLeaseSeconds = 300;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;

/**
 * Slack's own transient errors, and the two the adapter produces when it
 * cannot read an answer. None says the request was refused; every one is
 * worth asking again.
 */
const retryableSlackErrors: ReadonlySet<string> = new Set([
  "fatal_error",
  "internal_error",
  "ratelimited",
  "request_timeout",
  "service_unavailable",
]);

/**
 * An answer the adapter could not read may have followed a request Slack
 * acted on, so for an effect it is undecided rather than refused.
 */
const undecidedSlackErrors: ReadonlySet<string> = new Set([
  "response_malformed",
  "response_not_json",
]);

/** A code fit for a row or a log: Slack's labels pass, prose does not. */
export function safeSlackCode(code: string, fallback: string): string {
  return labelPattern.test(code) ? code : fallback;
}

export function isRetryableSlackError(error: string): boolean {
  return retryableSlackErrors.has(error);
}

function rejected(failure: SlackCallFailure): ProviderCallOutcome {
  const retryable = isRetryableSlackError(failure.error);
  return Object.freeze({
    errorCode: safeSlackCode(failure.error, "provider_error"),
    kind: retryable ? "transient" : "permanent",
    outcome: "rejected",
    retryable,
  });
}

function undecided(reasonCode: string): ProviderCallOutcome {
  return Object.freeze({ outcome: "ambiguous", reasonCode });
}

/**
 * One Slack call as the effect executor sees it. A transport failure is the
 * injected fetch's own error and says nothing about whether Slack acted, so
 * it is undecided; the reconciliation decides.
 */
async function performSlackCall<T>(
  run: EffectRun,
  call: () => Promise<SlackResult<T>>,
  accepted: (value: T) => ProviderCallOutcome,
): Promise<ProviderCallOutcome> {
  let result: SlackResult<T>;
  try {
    result = await call();
  } catch {
    return undecided("transport_failed");
  }
  if (result.ok) return accepted(result.value);
  if (result.error === "ratelimited") {
    run.ratelimitSeconds = result.retryAfterSeconds ?? null;
  }
  if (undecidedSlackErrors.has(result.error)) return undecided(result.error);
  return rejected(result);
}

/**
 * One Slack read inside an effect. A read has no side effect, so a thrown
 * fetch says only that the answer is owed again: it is a retryable
 * rejection, never an undecided one the reconciliation would have to settle.
 */
async function performSlackRead<T>(
  run: EffectRun,
  call: () => Promise<SlackResult<T>>,
  accepted: (value: T) => ProviderCallOutcome,
): Promise<ProviderCallOutcome> {
  let result: SlackResult<T>;
  try {
    result = await call();
  } catch {
    return Object.freeze({
      errorCode: "transport_failed",
      kind: "transient",
      outcome: "rejected",
      retryable: true,
    });
  }
  if (result.ok) return accepted(result.value);
  if (result.error === "ratelimited") {
    run.ratelimitSeconds = result.retryAfterSeconds ?? null;
  }
  return rejected(result);
}

type EffectRun = {
  readonly correlationId: string;
  readonly now: () => Date;
  readonly outboxEventId: string;
  readonly ports: SlackChannelPorts;
  readonly recordId: string;
  /**
   * The seconds Slack asked for on the last rate limit a perform met. The
   * effect executor's outcome has no field for them, so they travel beside
   * the run; one effect makes at most one rate-limited call.
   */
  ratelimitSeconds: number | null;
};

type SlackEffectOutcome =
  | Readonly<{ outcome: "done"; externalId: string; replayed: boolean }>
  | Readonly<{ outcome: "failed"; failureCode: string }>
  | Readonly<{
      outcome: "retry";
      reasonCode: string;
      retryAfterSeconds: number | null;
    }>;

function alertReason(result: ExecuteProviderEffectResult): string {
  switch (result.outcome) {
    case "ambiguous":
      return result.reasonCode;
    case "blocked":
      return result.reason;
    case "failed":
      return result.errorCode;
    case "accepted":
    case "confirmed":
    case "in_flight":
    case "reconciled_absent":
      return result.outcome;
  }
}

/**
 * Run one Slack effect and settle it: a completed effect names its resource,
 * a final rejection carries Slack's code, a retryable one comes back for the
 * caller to schedule, and an outcome only a person can settle raises a task
 * and reads as failed so the request does not wait on a retry that will not
 * come.
 */
async function runSlackEffect(
  run: EffectRun,
  effect: Readonly<{
    fingerprint: ProviderEffectFingerprint;
    perform: () => Promise<ProviderCallOutcome>;
    reconcile: () => Promise<ProviderReconciliationOutcome>;
    resourceType: string;
    requestFingerprintToken?: string;
  }>,
): Promise<SlackEffectOutcome> {
  run.ratelimitSeconds = null;
  const result = await executeProviderEffect(
    { idempotency: run.ports.idempotency },
    {
      fingerprint: effect.fingerprint,
      perform: effect.perform,
      reconcile: effect.reconcile,
      resourceType: effect.resourceType,
      ...(effect.requestFingerprintToken === undefined
        ? {}
        : { requestFingerprintToken: effect.requestFingerprintToken }),
    },
    { leaseSeconds: effectLeaseSeconds, now: run.now() },
  );
  run.ports.telemetry.record(
    "slack_channel_effect",
    Object.freeze({
      correlation_id: run.correlationId,
      effect_name: effect.fingerprint.effectName,
      outbox_event_id: run.outboxEventId,
      outcome: result.outcome,
      reason_code: alertReason(result),
      record_id: run.recordId,
      replayed:
        result.outcome === "accepted" || result.outcome === "confirmed"
          ? String(result.replayed)
          : null,
    }),
  );

  switch (result.outcome) {
    case "accepted":
    case "confirmed":
      if (result.externalId === null) {
        // Every Slack effect names its resource; an effect completed without
        // one was not written by this module.
        return Object.freeze({
          failureCode: "provider_effect_unnamed",
          outcome: "failed",
        });
      }
      return Object.freeze({
        externalId: result.externalId,
        outcome: "done",
        replayed: result.replayed,
      });
    case "failed":
      return result.retryable
        ? Object.freeze({
            outcome: "retry",
            reasonCode: result.errorCode,
            retryAfterSeconds:
              result.errorCode === "ratelimited" ? run.ratelimitSeconds : null,
          })
        : Object.freeze({ failureCode: result.errorCode, outcome: "failed" });
    case "in_flight":
    case "reconciled_absent":
      return Object.freeze({
        outcome: "retry",
        reasonCode: `effect_${result.outcome}`,
        retryAfterSeconds: null,
      });
    case "ambiguous":
    case "blocked":
      await raiseProviderEffectAlert(
        { alerts: run.ports.alerts },
        {
          effectName: effect.fingerprint.effectName,
          reasonCode: alertReason(result),
          subjectId: effect.fingerprint.subjectId,
          subjectType: "outbox_event",
        },
      );
      return Object.freeze({
        failureCode: alertReason(result),
        outcome: "failed",
      });
  }
}

function fingerprint(
  effectName: string,
  subjectId: string,
): ProviderEffectFingerprint {
  return Object.freeze({ effectName, provider: "slack", subjectId });
}

/**
 * Slack lists what the bot can see; a channel it made is one of them. The
 * channel this request replaces still carries its name until the request
 * settles, so finding it proves only that the create never happened.
 */
async function reconcileChannelByName(
  slack: SlackPort,
  name: string,
  replacedExternalId: string | null,
  now: () => Date,
): Promise<ProviderReconciliationOutcome> {
  let found: SlackResult<Readonly<{ channelId: string | null }>>;
  try {
    found = await slack.findChannelByName({ name });
  } catch {
    return Object.freeze({
      reasonCode: "transport_failed",
      state: "indeterminate",
    });
  }
  const observedAt = now();
  if (!found.ok) {
    return Object.freeze({
      reasonCode: safeSlackCode(found.error, "provider_error"),
      state: "indeterminate",
    });
  }
  return found.value.channelId === null ||
    found.value.channelId === replacedExternalId
    ? Object.freeze({ observedAt, state: "absent" })
    : Object.freeze({
        externalId: found.value.channelId,
        observedAt,
        state: "confirmed",
      });
}

/**
 * Create the channel, adopting one of that name the bot can already see: a
 * run that crashed after `conversations.create` left one behind, and Slack
 * would answer `name_taken` for it. The one channel never adopted is the
 * one this request replaces: it is retired, not reused, so its name is
 * taken exactly as Slack would say.
 */
async function performCreateChannel(
  run: EffectRun,
  slack: SlackPort,
  name: string,
  replacedExternalId: string | null,
): Promise<ProviderCallOutcome> {
  // The lookup is a read: an accepted answer with no id means nothing of
  // that name is visible, and the create then follows.
  const found = await performSlackRead(
    run,
    () => slack.findChannelByName({ name }),
    (value) =>
      Object.freeze({ externalId: value.channelId, outcome: "accepted" }),
  );
  if (found.outcome !== "accepted") return found;
  if (found.externalId !== null) {
    return found.externalId === replacedExternalId
      ? rejected({ error: "name_taken", ok: false })
      : found;
  }
  return performSlackCall(
    run,
    () => slack.createPrivateChannel({ name }),
    (value) =>
      Object.freeze({ externalId: value.channelId, outcome: "accepted" }),
  );
}

/** An invite cannot be listed through the port; see the module comment. */
async function reconcileInviteAbsent(
  now: () => Date,
): Promise<ProviderReconciliationOutcome> {
  return Object.freeze({ observedAt: now(), state: "absent" });
}

/** A repeated single-user invite reports membership as success after a lost answer. */
async function performCoreMemberInvite(
  run: EffectRun,
  channelId: string,
  userId: string,
): Promise<ProviderCallOutcome> {
  return performSlackCall(
    run,
    async () => {
      const result = await run.ports.slack.inviteMembers({
        channelId,
        userIds: [userId],
      });
      return !result.ok && result.error === "already_in_channel"
        ? Object.freeze({ ok: true as const, value: {} })
        : result;
    },
    () => Object.freeze({ externalId: userId, outcome: "accepted" }),
  );
}

async function finishProvision(
  run: EffectRun,
  result: ProvisionSlackChannelResult,
): Promise<ProvisionSlackChannelResult> {
  run.ports.telemetry.record(
    "slack_channel_provision_completed",
    Object.freeze({
      correlation_id: run.correlationId,
      failure_code: result.outcome === "failed" ? result.failureCode : null,
      outbox_event_id: run.outboxEventId,
      outcome: result.outcome,
      reason_code: result.outcome === "retry" ? result.reasonCode : null,
      request_id: run.recordId,
    }),
  );
  return result;
}

export async function provisionSlackChannel(
  ports: SlackChannelPorts,
  command: ProvisionSlackChannelCommand,
): Promise<ProvisionSlackChannelResult> {
  const run: EffectRun = {
    correlationId: command.correlationId,
    now: command.now,
    outboxEventId: command.outboxEventId,
    ports,
    ratelimitSeconds: null,
    recordId: command.requestId,
  };
  const request = await ports.store.loadSlackChannelRequest(command.requestId);
  if (request === null) return finishProvision(run, { outcome: "not_found" });
  if (request.status !== "requested") {
    return finishProvision(run, {
      outcome: "already_settled",
      status: request.status,
    });
  }

  const retry = (
    outcome: Readonly<{ reasonCode: string; retryAfterSeconds: number | null }>,
  ): Promise<ProvisionSlackChannelResult> =>
    finishProvision(run, {
      outcome: "retry",
      reasonCode: outcome.reasonCode,
      retryAfterSeconds: outcome.retryAfterSeconds,
    });
  const settleFailed = async (
    failureCode: string,
  ): Promise<ProvisionSlackChannelResult> => {
    const settled = await ports.store.settleSlackChannelRequest({
      correlationId: command.correlationId,
      failureCode,
      outcome: "failed",
      requestId: request.requestId,
    });
    if (settled.outcome === "installation_missing") {
      return retry({
        reasonCode: "installation_missing",
        retryAfterSeconds: null,
      });
    }
    return finishProvision(run, { failureCode, outcome: "failed" });
  };

  if (
    command.coreMemberUserIds.length !== 3 ||
    new Set(command.coreMemberUserIds).size !== 3 ||
    command.coreMemberUserIds.some((id) => !/^[UW][A-Z0-9]{8,}$/u.test(id))
  ) {
    return settleFailed("core_members_not_configured");
  }

  // The replaced channel keeps its name until this request settles; its
  // external id is what the by-name lookup must refuse to adopt.
  const replaced =
    request.replacesChannelId === null
      ? null
      : await ports.store.loadSlackChannelForWorker(request.replacesChannelId);
  const replacedExternalId = replaced?.externalId ?? null;

  const created = await runSlackEffect(run, {
    fingerprint: fingerprint(
      slackChannelCreateEffectName,
      command.outboxEventId,
    ),
    // The first attempt pins the whole trio to this durable request. A
    // deployment changing the configured users between retries cannot add a
    // second set to a channel the prior attempt already created.
    requestFingerprintToken: deriveEffectSubject(
      provenaEffectSubjectNamespace,
      [...command.coreMemberUserIds].sort(),
    ),
    perform: () =>
      performCreateChannel(
        run,
        ports.slack,
        request.requestedName,
        replacedExternalId,
      ),
    reconcile: () =>
      reconcileChannelByName(
        ports.slack,
        request.requestedName,
        replacedExternalId,
        command.now,
      ),
    resourceType: channelResourceType,
  });
  if (created.outcome === "failed") return settleFailed(created.failureCode);
  if (created.outcome === "retry") return retry(created);

  const channelExternalId = created.externalId;
  let coreMembersReplayed = true;
  for (const userId of command.coreMemberUserIds) {
    const member = await runSlackEffect(run, {
      fingerprint: fingerprint(
        slackChannelInviteCoreMemberEffectName,
        deriveEffectSubject(provenaEffectSubjectNamespace, [
          command.outboxEventId,
          userId,
        ]),
      ),
      perform: () => performCoreMemberInvite(run, channelExternalId, userId),
      reconcile: () => reconcileInviteAbsent(command.now),
      resourceType: inviteResourceType,
    });
    if (member.outcome === "failed") return settleFailed(member.failureCode);
    if (member.outcome === "retry") return retry(member);
    coreMembersReplayed &&= member.replayed;
  }

  const invited = await runSlackEffect(run, {
    fingerprint: fingerprint(
      slackChannelInviteEmailEffectName,
      command.outboxEventId,
    ),
    perform: () =>
      performSlackCall(
        run,
        () =>
          ports.slack.inviteSharedByEmail({
            channelId: channelExternalId,
            email: request.inviteEmail,
          }),
        (value) =>
          Object.freeze({ externalId: value.inviteId, outcome: "accepted" }),
      ),
    reconcile: () => reconcileInviteAbsent(command.now),
    resourceType: inviteResourceType,
  });
  if (invited.outcome === "failed") return settleFailed(invited.failureCode);
  if (invited.outcome === "retry") return retry(invited);

  const settled = await ports.store.settleSlackChannelRequest({
    channelExternalId,
    channelName: request.requestedName,
    correlationId: command.correlationId,
    inviteId: invited.externalId,
    outcome: "created",
    requestId: request.requestId,
  });
  if (settled.outcome === "already_settled") {
    return finishProvision(run, {
      outcome: "already_settled",
      status: "created",
    });
  }
  if (settled.outcome === "installation_missing") {
    // The probe has not recorded the installation yet; the effects are
    // complete and replay, so the settle is simply owed again.
    return retry({
      reasonCode: "installation_missing",
      retryAfterSeconds: null,
    });
  }
  if (settled.outcome !== "created") {
    throw new Error(`slack_channel_request_settle_${settled.outcome}`);
  }
  return finishProvision(run, {
    outcome: "created",
    reRequestedDeliveryCount: settled.reRequestedDeliveryCount,
    replayed: created.replayed && coreMembersReplayed && invited.replayed,
  });
}

async function finishInvite(
  run: EffectRun,
  result: InviteSlackChannelMemberResult,
): Promise<InviteSlackChannelMemberResult> {
  run.ports.telemetry.record(
    "slack_channel_invite_completed",
    Object.freeze({
      channel_id: run.recordId,
      correlation_id: run.correlationId,
      failure_code: result.outcome === "failed" ? result.failureCode : null,
      outbox_event_id: run.outboxEventId,
      outcome: result.outcome,
      reason_code: result.outcome === "retry" ? result.reasonCode : null,
    }),
  );
  return result;
}

/**
 * Resend the client's email invite, or invite the Slack users a Member
 * asked for. The address and the user ids are the channel row's, never the
 * event's. A resend that Slack refuses for good has nowhere on the row to
 * go, so it raises an operator task; a refused user invite is settled on the
 * row, which clears the pending list.
 */
export async function inviteSlackChannelMember(
  ports: SlackChannelPorts,
  command: InviteSlackChannelMemberCommand,
): Promise<InviteSlackChannelMemberResult> {
  const run: EffectRun = {
    correlationId: command.correlationId,
    now: command.now,
    outboxEventId: command.outboxEventId,
    ports,
    ratelimitSeconds: null,
    recordId: command.channelId,
  };
  const channel = await ports.store.loadSlackChannelForWorker(
    command.channelId,
  );
  if (channel === null) return finishInvite(run, { outcome: "not_found" });
  if (channel.retired) return finishInvite(run, { outcome: "channel_retired" });

  const retry = (
    outcome: Extract<SlackEffectOutcome, { outcome: "retry" }>,
  ): Promise<InviteSlackChannelMemberResult> =>
    finishInvite(run, {
      outcome: "retry",
      reasonCode: outcome.reasonCode,
      retryAfterSeconds: outcome.retryAfterSeconds,
    });

  if (command.inviteKind === "email") {
    const email = channel.invitedEmail;
    if (email === null) {
      return finishInvite(run, { outcome: "invite_email_missing" });
    }
    const effectFingerprint = fingerprint(
      slackChannelInviteEmailEffectName,
      command.outboxEventId,
    );
    const invited = await runSlackEffect(run, {
      fingerprint: effectFingerprint,
      perform: () =>
        performSlackCall(
          run,
          () =>
            ports.slack.inviteSharedByEmail({
              channelId: channel.externalId,
              email,
            }),
          (value) =>
            Object.freeze({ externalId: value.inviteId, outcome: "accepted" }),
        ),
      reconcile: () => reconcileInviteAbsent(command.now),
      resourceType: inviteResourceType,
    });
    if (invited.outcome === "retry") return retry(invited);
    if (invited.outcome === "failed") {
      await raiseProviderEffectAlert(
        { alerts: ports.alerts },
        {
          effectName: effectFingerprint.effectName,
          reasonCode: invited.failureCode,
          subjectId: effectFingerprint.subjectId,
          subjectType: "outbox_event",
        },
      );
      return finishInvite(run, {
        failureCode: invited.failureCode,
        inviteKind: "email",
        outcome: "failed",
      });
    }
    await ports.store.recordSlackInviteResent({
      channelId: channel.channelId,
      correlationId: command.correlationId,
      inviteId: invited.externalId,
    });
    return finishInvite(run, {
      inviteKind: "email",
      invitedCount: 1,
      outcome: "invited",
      replayed: invited.replayed,
    });
  }

  const userIds = command.pendingMemberUserIds ?? [];
  if (userIds.length === 0) {
    return finishInvite(run, {
      inviteKind: "user",
      outcome: "nothing_pending",
    });
  }
  const invited = await runSlackEffect(run, {
    fingerprint: fingerprint(
      slackChannelInviteUsersEffectName,
      command.outboxEventId,
    ),
    requestFingerprintToken: deriveEffectSubject(
      provenaEffectSubjectNamespace,
      [...userIds].sort(),
    ),
    perform: () =>
      performSlackCall(
        run,
        async () => {
          for (const userId of userIds) {
            const user = await ports.slack.getUserInfo({ userId });
            if (!user.ok) return user;
            if (user.value.teamId !== channel.installationTeamId) {
              return Object.freeze({
                ok: false as const,
                error: "user_workspace_mismatch",
              });
            }
          }
          // Single-user calls make partial retries safe: an existing member
          // must not prevent the remaining teammates from being added.
          for (const userId of userIds) {
            const result = await ports.slack.inviteMembers({
              channelId: channel.externalId,
              userIds: [userId],
            });
            if (!result.ok && result.error !== "already_in_channel")
              return result;
          }
          return Object.freeze({ ok: true as const, value: {} });
        },
        () =>
          Object.freeze({
            externalId: channel.externalId,
            outcome: "accepted",
          }),
      ),
    reconcile: () => reconcileInviteAbsent(command.now),
    resourceType: inviteResourceType,
  });
  if (invited.outcome === "retry") return retry(invited);
  await ports.store.settleSlackChannelMemberInvite({
    channelId: channel.channelId,
    correlationId: command.correlationId,
    externalUserIds: userIds,
    failureCode: invited.outcome === "failed" ? invited.failureCode : null,
    outcome: invited.outcome === "failed" ? "failed" : "invited",
  });
  if (invited.outcome === "failed") {
    return finishInvite(run, {
      failureCode: invited.failureCode,
      inviteKind: "user",
      outcome: "failed",
    });
  }
  return finishInvite(run, {
    inviteKind: "user",
    invitedCount: userIds.length,
    outcome: "invited",
    replayed: invited.replayed,
  });
}

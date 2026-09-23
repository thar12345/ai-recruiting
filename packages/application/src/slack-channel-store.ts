import type {
  SlackChannelHealthReason,
  SlackChannelRequestStatus,
} from "@provena/domain";

/**
 * What the Slack channel workers read and write in PostgreSQL. Every member
 * is one `private.*` function the worker role may call; the database owns
 * the edges (a task raised or completed, a held delivery re-requested) and
 * the adapter answers with what the function returned, so the workers only
 * report what Slack said.
 */

export type SlackChannelRequestIntent = Readonly<{
  requestId: string;
  companyId: string;
  /** The `#name` asked for, already shaped by the request command's check. */
  requestedName: string;
  /** Personal data: reloaded inside the step that invites, never persisted by a worker. */
  inviteEmail: string;
  replacesChannelId: string | null;
  status: SlackChannelRequestStatus;
}>;

export type SlackChannelWorkerView = Readonly<{
  channelId: string;
  /** Slack's own channel id. */
  externalId: string;
  /** The Provena workspace's team id, which Slack lists among a shared channel's teams. */
  installationTeamId: string;
  invitedEmail: string | null;
  status: string;
  retired: boolean;
  /** Slack user ids a member invite is still owed to, in the order they were asked. */
  pendingMemberUserIds: readonly string[];
}>;

export type SlackChannelToCheck = Readonly<{
  channelId: string;
  externalId: string;
  installationTeamId: string;
}>;

export type SlackChannelRequestSettlement =
  | Readonly<{
      outcome: "created";
      requestId: string;
      channelExternalId: string;
      channelName: string;
      inviteId: string;
      correlationId: string;
    }>
  | Readonly<{
      outcome: "failed";
      requestId: string;
      failureCode: string;
      correlationId: string;
    }>;

export type SlackChannelRequestSettlementResult = Readonly<{
  /** `installation_missing`: no probe has recorded the installation yet; the settle is owed again. */
  outcome:
    | "created"
    | "failed"
    | "already_settled"
    | "not_found"
    | "installation_missing";
  slackChannelId: string | null;
  reRequestedDeliveryCount: number;
}>;

export type SlackChannelMemberInviteSettlement = Readonly<{
  channelId: string;
  externalUserIds: readonly string[];
  outcome: "invited" | "failed";
  failureCode: string | null;
  correlationId: string;
}>;

export type SlackConnectionProbe = Readonly<{
  status: "connected" | "disconnected";
  errorCode: string | null;
  teamId: string | null;
  enterpriseId: string | null;
  botUserId: string | null;
  teamName: string | null;
  appId: string | null;
}>;

export type SlackConnectionProbeResult = Readonly<{
  reRequestedDeliveryCount: number;
}>;

export type SlackChannelObservation = Readonly<{
  channelId: string;
  observed: "healthy" | "unhealthy" | "not_found";
  /** Set exactly for `unhealthy`; the database names `not_found`'s reason itself. */
  healthReason: SlackChannelHealthReason | null;
  remoteTeamIds: readonly string[];
  correlationId: string;
}>;

export type SlackChannelObservationResult = Readonly<{
  outcome: string;
  transitioned: string | null;
  reRequestedDeliveryCount: number;
}>;

export interface SlackChannelWorkerStore {
  readonly loadSlackChannelRequest: (
    requestId: string,
  ) => Promise<SlackChannelRequestIntent | null>;
  readonly settleSlackChannelRequest: (
    settlement: SlackChannelRequestSettlement,
  ) => Promise<SlackChannelRequestSettlementResult>;
  readonly loadSlackChannelForWorker: (
    channelId: string,
  ) => Promise<SlackChannelWorkerView | null>;
  /** The email invite was sent again: the channel carries the new invite id. */
  readonly recordSlackInviteResent: (
    record: Readonly<{
      channelId: string;
      inviteId: string;
      correlationId: string;
    }>,
  ) => Promise<void>;
  readonly settleSlackChannelMemberInvite: (
    settlement: SlackChannelMemberInviteSettlement,
  ) => Promise<void>;
  readonly listSlackChannelsToCheck: () => Promise<
    readonly SlackChannelToCheck[]
  >;
  /** A connected probe re-requests the deliveries held for the gate and says how many. */
  readonly recordSlackConnectionProbe: (
    probe: SlackConnectionProbe,
  ) => Promise<SlackConnectionProbeResult>;
  readonly recordSlackChannelObservation: (
    observation: SlackChannelObservation,
  ) => Promise<SlackChannelObservationResult>;
}

/**
 * The rules the `private.*` functions enforce, applied here first so a bad
 * input is refused before any query runs instead of surfacing as a SQL
 * `22023` that looks like an outage. Slack's ids are upper-case
 * alphanumerics with a kind prefix: `T`/`E` for a team, `C`/`G` for a
 * channel, `U`/`W` for a user, `A` for an app.
 */
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const labelPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const slackIdPattern = /^[A-Z][A-Z0-9]{1,31}$/u;
const slackTeamIdPattern = /^[TE][A-Z0-9]{1,31}$/u;
const slackChannelIdPattern = /^[CG][A-Z0-9]{1,31}$/u;
const slackUserIdPattern = /^[UW][A-Z0-9]{1,31}$/u;
const slackChannelNamePattern = /^[a-z0-9][a-z0-9_-]{0,79}$/u;
const maximumInviteIdLength = 200;
const maximumTeamNameLength = 200;
const maximumPendingMemberInvites = 20;

export function isValidSlackId(value: unknown): value is string {
  return typeof value === "string" && slackIdPattern.test(value);
}

export function isValidSlackTeamId(value: unknown): value is string {
  return typeof value === "string" && slackTeamIdPattern.test(value);
}

export function isValidSlackChannelId(value: unknown): value is string {
  return typeof value === "string" && slackChannelIdPattern.test(value);
}

export function isValidSlackUserId(value: unknown): value is string {
  return typeof value === "string" && slackUserIdPattern.test(value);
}

export function isValidSlackLabel(value: unknown): value is string {
  return typeof value === "string" && labelPattern.test(value);
}

export function isValidSlackUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

export function isValidSlackChannelRequestSettlement(
  settlement: SlackChannelRequestSettlement,
): boolean {
  if (
    !isValidSlackUuid(settlement.requestId) ||
    !isValidSlackUuid(settlement.correlationId)
  ) {
    return false;
  }
  if (settlement.outcome === "failed") {
    return isValidSlackLabel(settlement.failureCode);
  }
  return (
    isValidSlackChannelId(settlement.channelExternalId) &&
    slackChannelNamePattern.test(settlement.channelName) &&
    typeof settlement.inviteId === "string" &&
    settlement.inviteId.length > 0 &&
    settlement.inviteId.length <= maximumInviteIdLength
  );
}

export function isValidSlackChannelMemberInviteSettlement(
  settlement: SlackChannelMemberInviteSettlement,
): boolean {
  return (
    isValidSlackUuid(settlement.channelId) &&
    isValidSlackUuid(settlement.correlationId) &&
    settlement.externalUserIds.length > 0 &&
    settlement.externalUserIds.length <= maximumPendingMemberInvites &&
    settlement.externalUserIds.every(isValidSlackUserId) &&
    (settlement.outcome === "invited"
      ? settlement.failureCode === null
      : isValidSlackLabel(settlement.failureCode))
  );
}

export function isValidSlackConnectionProbe(
  probe: SlackConnectionProbe,
): boolean {
  const nullableId = (value: string | null, pattern: RegExp) =>
    value === null || pattern.test(value);
  return (
    (probe.status === "connected"
      ? probe.errorCode === null &&
        (probe.teamId !== null || probe.enterpriseId !== null) &&
        probe.botUserId !== null
      : isValidSlackLabel(probe.errorCode)) &&
    nullableId(probe.teamId, /^T[A-Z0-9]{1,31}$/u) &&
    nullableId(probe.enterpriseId, /^E[A-Z0-9]{1,31}$/u) &&
    nullableId(probe.botUserId, slackUserIdPattern) &&
    nullableId(probe.appId, /^A[A-Z0-9]{1,31}$/u) &&
    (probe.teamName === null ||
      (probe.teamName.trim() !== "" &&
        probe.teamName.length <= maximumTeamNameLength))
  );
}

export function isValidSlackChannelObservation(
  observation: SlackChannelObservation,
): boolean {
  return (
    isValidSlackUuid(observation.channelId) &&
    isValidSlackUuid(observation.correlationId) &&
    (observation.observed === "unhealthy"
      ? observation.healthReason !== null
      : observation.healthReason === null) &&
    observation.remoteTeamIds.every(isValidSlackTeamId)
  );
}

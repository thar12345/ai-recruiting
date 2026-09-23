import type {
  OperatorAlert,
  OperatorAlertPort,
  ProviderIdempotencyPort,
  SlackChannelMemberInviteSettlement,
  SlackChannelObservation,
  SlackChannelObservationResult,
  SlackChannelRequestIntent,
  SlackChannelRequestSettlement,
  SlackChannelRequestSettlementResult,
  SlackChannelToCheck,
  SlackChannelWorkerView,
  SlackConnectionProbe,
  SlackConnectionProbeResult,
} from "@provena/application";

import type { CheckSlackChannelsDatabase } from "../inngest/check-slack-channels";
import type { InviteSlackChannelMemberDatabase } from "../inngest/invite-slack-channel-member";
import type { ProvisionSlackChannelDatabase } from "../inngest/provision-slack-channel";

export const slackFixtureInstallationTeamId = "T0PROVENA";

/** Deterministic ids, on the same terms as the testkit's `testUuid`. */
export const slackFixtureId = (seed: number) =>
  `00000000-0000-4000-8000-${seed.toString(16).padStart(12, "0")}`;

/** The testkit fakes a test constructs; this file may not import them itself. */
export type FakeSlackChannelDatabasePorts = Readonly<{
  alerts: OperatorAlertPort & Readonly<{ alerts: readonly OperatorAlert[] }>;
  idempotency: ProviderIdempotencyPort;
}>;

export type FakeSlackChannelRequestRow = {
  companyId: string;
  failureCode: string | null;
  inviteEmail: string;
  replacesChannelId: string | null;
  requestId: string;
  requestedName: string;
  slackChannelId: string | null;
  status: "requested" | "created" | "failed";
};

export type FakeSlackChannelRow = {
  channelId: string;
  channelName: string;
  externalId: string;
  inviteId: string | null;
  invitedEmail: string | null;
  pendingMemberUserIds: readonly string[];
  retired: boolean;
  status: string;
};

/**
 * The worker handle's flat members over in-memory rows: the request and
 * channel tables the Slack channel `private.*` functions read and write,
 * recording every probe, observation and settlement so a test can assert
 * what the database was told, in order.
 */
export class FakeSlackChannelDatabase<
  Ports extends FakeSlackChannelDatabasePorts = FakeSlackChannelDatabasePorts,
>
  implements
    ProvisionSlackChannelDatabase,
    InviteSlackChannelMemberDatabase,
    CheckSlackChannelsDatabase
{
  readonly alerts: Ports["alerts"];
  readonly idempotency: Ports["idempotency"];
  readonly requests = new Map<string, FakeSlackChannelRequestRow>();
  readonly channels = new Map<string, FakeSlackChannelRow>();
  readonly probes: SlackConnectionProbe[] = [];
  readonly observations: SlackChannelObservation[] = [];
  readonly resent: { channelId: string; inviteId: string }[] = [];
  readonly memberSettlements: SlackChannelMemberInviteSettlement[] = [];
  #nextChannelSeed = 0x5a00;

  constructor(ports: Ports) {
    this.alerts = ports.alerts;
    this.idempotency = ports.idempotency;
  }

  raise = (...arguments_: Parameters<OperatorAlertPort["raise"]>) =>
    this.alerts.raise(...arguments_);

  claimProviderEffect = (
    ...arguments_: Parameters<ProviderIdempotencyPort["claim"]>
  ) => this.idempotency.claim(...arguments_);
  completeProviderEffect = (
    ...arguments_: Parameters<ProviderIdempotencyPort["complete"]>
  ) => this.idempotency.complete(...arguments_);
  failProviderEffect = (
    ...arguments_: Parameters<ProviderIdempotencyPort["fail"]>
  ) => this.idempotency.fail(...arguments_);
  markProviderEffectAmbiguous = (
    ...arguments_: Parameters<ProviderIdempotencyPort["markAmbiguous"]>
  ) => this.idempotency.markAmbiguous(...arguments_);
  releaseProviderEffect = (
    ...arguments_: Parameters<ProviderIdempotencyPort["release"]>
  ) => this.idempotency.release(...arguments_);

  addRequest(
    row: Omit<
      FakeSlackChannelRequestRow,
      "failureCode" | "slackChannelId" | "status"
    > &
      Partial<Pick<FakeSlackChannelRequestRow, "status">>,
  ): FakeSlackChannelRequestRow {
    const stored: FakeSlackChannelRequestRow = {
      ...row,
      failureCode: null,
      slackChannelId: null,
      status: row.status ?? "requested",
    };
    this.requests.set(row.requestId, stored);
    return stored;
  }

  addChannel(
    row: Pick<FakeSlackChannelRow, "channelId" | "externalId"> &
      Partial<FakeSlackChannelRow>,
  ): FakeSlackChannelRow {
    const stored: FakeSlackChannelRow = {
      channelName: row.channelName ?? "provena-fixture",
      inviteId: row.inviteId ?? null,
      invitedEmail: row.invitedEmail ?? null,
      pendingMemberUserIds: row.pendingMemberUserIds ?? [],
      retired: row.retired ?? false,
      status: row.status ?? "pending",
      ...row,
    };
    this.channels.set(row.channelId, stored);
    return stored;
  }

  loadSlackChannelRequest = async (
    requestId: string,
  ): Promise<SlackChannelRequestIntent | null> => {
    const row = this.requests.get(requestId);
    if (row === undefined) return null;
    return Object.freeze({
      companyId: row.companyId,
      inviteEmail: row.inviteEmail,
      replacesChannelId: row.replacesChannelId,
      requestId: row.requestId,
      requestedName: row.requestedName,
      status: row.status,
    });
  };

  settleSlackChannelRequest = async (
    settlement: SlackChannelRequestSettlement,
  ): Promise<SlackChannelRequestSettlementResult> => {
    const row = this.requests.get(settlement.requestId);
    if (row === undefined) {
      return {
        outcome: "not_found",
        reRequestedDeliveryCount: 0,
        slackChannelId: null,
      };
    }
    if (row.status !== "requested") {
      return {
        outcome: "already_settled",
        reRequestedDeliveryCount: 0,
        slackChannelId: row.slackChannelId,
      };
    }
    if (settlement.outcome === "failed") {
      row.status = "failed";
      row.failureCode = settlement.failureCode;
      return {
        outcome: "failed",
        reRequestedDeliveryCount: 0,
        slackChannelId: null,
      };
    }
    this.#nextChannelSeed += 1;
    const channel = this.addChannel({
      channelId: slackFixtureId(this.#nextChannelSeed),
      channelName: settlement.channelName,
      externalId: settlement.channelExternalId,
      inviteId: settlement.inviteId,
      invitedEmail: row.inviteEmail,
      status: "pending",
    });
    row.status = "created";
    row.slackChannelId = channel.channelId;
    return {
      outcome: "created",
      reRequestedDeliveryCount: 0,
      slackChannelId: channel.channelId,
    };
  };

  loadSlackChannelForWorker = async (
    channelId: string,
  ): Promise<SlackChannelWorkerView | null> => {
    const row = this.channels.get(channelId);
    if (row === undefined) return null;
    return Object.freeze({
      channelId: row.channelId,
      externalId: row.externalId,
      installationTeamId: slackFixtureInstallationTeamId,
      invitedEmail: row.invitedEmail,
      pendingMemberUserIds: row.pendingMemberUserIds,
      retired: row.retired,
      status: row.status,
    });
  };

  recordSlackInviteResent = async (
    record: Readonly<{
      channelId: string;
      inviteId: string;
      correlationId: string;
    }>,
  ): Promise<void> => {
    const row = this.channels.get(record.channelId);
    if (row === undefined) return;
    row.inviteId = record.inviteId;
    this.resent.push({
      channelId: record.channelId,
      inviteId: record.inviteId,
    });
  };

  settleSlackChannelMemberInvite = async (
    settlement: SlackChannelMemberInviteSettlement,
  ): Promise<void> => {
    this.memberSettlements.push(settlement);
    // The function removes the ids only when they were invited; a failed
    // settlement leaves them so a retry can read them again.
    const row = this.channels.get(settlement.channelId);
    if (row === undefined || settlement.outcome !== "invited") return;
    row.pendingMemberUserIds = row.pendingMemberUserIds.filter(
      (id) => !settlement.externalUserIds.includes(id),
    );
  };

  listSlackChannelsToCheck = async (): Promise<
    readonly SlackChannelToCheck[]
  > =>
    [...this.channels.values()]
      .filter((row) => !row.retired)
      .map((row) =>
        Object.freeze({
          channelId: row.channelId,
          externalId: row.externalId,
          installationTeamId: slackFixtureInstallationTeamId,
        }),
      );

  recordSlackConnectionProbe = async (
    probe: SlackConnectionProbe,
  ): Promise<SlackConnectionProbeResult> => {
    this.probes.push(probe);
    return { reRequestedDeliveryCount: 0 };
  };

  recordSlackChannelObservation = async (
    observation: SlackChannelObservation,
  ): Promise<SlackChannelObservationResult> => {
    this.observations.push(observation);
    const row = this.channels.get(observation.channelId);
    if (row === undefined) {
      return {
        outcome: "not_found",
        reRequestedDeliveryCount: 0,
        transitioned: null,
      };
    }
    if (row.retired) {
      return {
        outcome: "ignored_retired",
        reRequestedDeliveryCount: 0,
        transitioned: null,
      };
    }
    const previous = row.status;
    row.status = observation.observed === "healthy" ? previous : "disconnected";
    return {
      outcome: "recorded",
      reRequestedDeliveryCount: 0,
      transitioned: previous === row.status ? null : row.status,
    };
  };
}

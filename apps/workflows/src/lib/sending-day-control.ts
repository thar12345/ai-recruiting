import type { OutboxEventEnvelope } from "@provena/contracts";
import type {
  CampaignBodySanitizerPort,
  SendingCampaignSnapshot,
  SendingCampaignPort,
  SendingDayAuthorizationRequest,
  SendingReleaseEffectAdmissionPort,
} from "@provena/application";
import {
  ensureProviderCampaignDayAuthorization,
  executeSendingControl,
} from "@provena/application";
import type { SendingDayAuthorizationDatabaseStore } from "@provena/database";
import { sendingDayAuthorizationPortsFor } from "@provena/database";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createInstantlySendingCampaign,
  type InstantlyFetch,
} from "@provena/integrations/outreach/instantly";

import {
  providerCampaignControlRetries,
  unavailableProviderCampaignControlRunner,
  type ProviderCampaignControlExecution,
  type ProviderCampaignControlExhaustion,
  type ProviderCampaignControlRunner,
  type ProviderCampaignControlSummary,
  type ProviderCampaignControlRenewal,
} from "../inngest/provider-campaign-control";
import { workflowsLogger } from "../observability";
import { bindSendingDayReleaseAuthority } from "./sending-day-release-authority";
import type { SendingDayControlRecovery } from "./sending-day-control-recovery";
import {
  bindSendingReleaseEffectAdmission,
  unavailableSendingReleaseEffectAdmission,
} from "./sending-release-admission";

type DayProvider = Pick<
  SendingCampaignPort,
  | "pauseCampaign"
  | "updateCampaignSequence"
  | "configureCampaignDay"
  | "activateCampaign"
  | "readCampaign"
>;

function isOwnedPausedCampaign(
  snapshot: SendingCampaignSnapshot,
  intent: Readonly<{ campaignId: string; sendingInboxId: string }>,
  source: Readonly<{ externalId: string; mailboxEmail: string }>,
): boolean {
  return (
    snapshot.id === source.externalId &&
    snapshot.name === `provena:${intent.campaignId}:${intent.sendingInboxId}` &&
    snapshot.mailboxEmails?.length === 1 &&
    snapshot.mailboxEmails[0]?.toLowerCase() ===
      source.mailboxEmail.toLowerCase() &&
    snapshot.status === "paused" &&
    snapshot.rawStatus === 2
  );
}

export function createSendingDayProvider(
  config: Pick<
    WorkflowsConfig,
    "instantlyApiKey" | "instantlyProviderExecutionEnabled"
  >,
  fetchApi: InstantlyFetch,
): DayProvider | null {
  if (
    !config.instantlyProviderExecutionEnabled ||
    config.instantlyApiKey === undefined
  )
    return null;
  const adapter = createInstantlySendingCampaign({
    apiKey: config.instantlyApiKey,
    fetchApi,
    telemetry: {
      record: (event) => workflowsLogger.info(event, "sending_campaign_call"),
    },
  });
  return Object.freeze({
    pauseCampaign: adapter.pauseCampaign,
    updateCampaignSequence: adapter.updateCampaignSequence,
    configureCampaignDay: adapter.configureCampaignDay,
    activateCampaign: adapter.activateCampaign,
    readCampaign: adapter.readCampaign,
  });
}

function summary(
  command: ProviderCampaignControlSummary["command"],
  outcome:
    | "complete"
    | "waiting_window"
    | "blocked"
    | "retry"
    | "failed"
    | "unavailable",
  controlsVisited: number,
  failureCode: ProviderCampaignControlSummary["failureCode"] = null,
): ProviderCampaignControlSummary {
  return { command, outcome, controlsVisited, failureCode };
}

function transition(envelope: OutboxEventEnvelope) {
  if (envelope.outboxEventId === null || envelope.correlationId === null)
    return null;
  return {
    transitionId: envelope.recordId,
    outboxEventId: envelope.outboxEventId,
    correlationId: envelope.correlationId,
  };
}

export function createProviderCampaignControlRunner(
  input: Readonly<{
    store: SendingDayAuthorizationDatabaseStore;
    provider: DayProvider | null;
    releaseAdmission?: SendingReleaseEffectAdmissionPort;
    recovery?: SendingDayControlRecovery;
    sanitizer: CampaignBodySanitizerPort;
    now?: () => Date;
  }>,
): ProviderCampaignControlRunner {
  if (input.provider === null) return unavailableProviderCampaignControlRunner;
  const ports = sendingDayAuthorizationPortsFor(input.store);
  const controls = bindSendingReleaseEffectAdmission(
    ports.controls,
    input.releaseAdmission ?? unavailableSendingReleaseEffectAdmission,
  );
  const clock = { now: input.now ?? (() => new Date()) };

  async function run(
    request: SendingDayAuthorizationRequest,
    attempt: number,
    transitionId: string,
    priorUnknownSettlement: ProviderCampaignControlExecution["priorUnknownSettlement"],
  ): Promise<ProviderCampaignControlSummary> {
    if (priorUnknownSettlement === null && input.recovery !== undefined) {
      const recovery = await input.recovery.recover(
        request.providerCampaignId,
        5,
      );
      if (recovery.operatorRequired > 0)
        return summary(request.caller, "blocked", 0);
      if (recovery.unavailable > 0) return summary(request.caller, "retry", 0);
    }
    const applicationPorts = {
      ...ports,
      controls,
      provider: input.provider as DayProvider,
      sanitizer: input.sanitizer,
    };
    const result = await ensureProviderCampaignDayAuthorization(
      applicationPorts,
      { request, priorUnknownSettlement },
      clock,
    );
    const command = request.caller;
    const visited =
      result.outcome === "continue"
        ? 4
        : result.outcome === "control_result" ||
            result.outcome === "settlement_unknown"
          ? 1
          : 0;
    if (result.outcome === "settlement_unknown")
      return {
        command,
        continuation: result.continuation,
        controlsVisited: visited,
        failureCode: null,
        outcome: "settlement_unknown",
      };
    if (["complete", "waiting_window", "blocked"].includes(result.outcome))
      return summary(
        command,
        result.outcome as "complete" | "waiting_window" | "blocked",
        visited,
      );
    if (
      result.outcome === "control_result" &&
      result.result.outcome === "blocked"
    ) {
      workflowsLogger.info(
        {
          provider_campaign_id: request.providerCampaignId,
          transition_id: transitionId,
          reason_code: result.result.reason,
        },
        "sending_day_control_blocked",
      );
      if (
        (result.intent.operation === "activate" &&
          result.result.reason === "day_authorization_required") ||
        ["held", "review_required", "lifecycle_unavailable"].includes(
          result.result.reason,
        )
      )
        return summary(command, "blocked", visited);
    }
    if (
      result.outcome === "control_result" &&
      result.result.outcome === "settled"
    ) {
      if (result.result.resolution === "rejected_permanently") {
        await input.store.failSendingDayCommand(
          transitionId,
          "provider_unavailable",
        );
        return summary(command, "failed", visited, "provider_unavailable");
      }
      if (
        result.result.resolution === "confirmed" &&
        result.result.projection === "current"
      )
        return summary(command, "complete", visited);
    }
    if (attempt >= providerCampaignControlRetries) {
      // A release admission that ran out of database time never reached the
      // provider, so it is not recorded as the provider being unavailable.
      const failureCode =
        result.outcome === "control_result" &&
        result.result.outcome === "blocked" &&
        result.result.reason === "release_authority_timeout"
          ? "release_authority_timeout"
          : "provider_unavailable";
      await input.store.failSendingDayCommand(transitionId, failureCode);
      return summary(command, "failed", visited, failureCode);
    }
    return summary(command, "retry", visited);
  }

  async function runPause(
    execution: ProviderCampaignControlExecution,
    providerCampaignId: string,
  ): Promise<ProviderCampaignControlSummary> {
    if (
      execution.priorUnknownSettlement === null &&
      input.recovery !== undefined
    ) {
      const recovery = await input.recovery.recover(providerCampaignId, 5);
      if (recovery.operatorRequired > 0) return summary("pause", "blocked", 0);
      if (recovery.unavailable > 0) return summary("pause", "retry", 0);
    }
    if (execution.priorUnknownSettlement !== null) {
      const { intent, fence } = execution.priorUnknownSettlement;
      if (
        intent.operation !== "pause" ||
        intent.providerCampaignId !== providerCampaignId ||
        intent.subject.kind !== "provider_campaign_transition" ||
        intent.subject.transitionKind !== execution.transitionKind ||
        intent.subject.id !== execution.envelope.recordId
      )
        return summary("pause", "unavailable", 0);
      const recovered = await executeSendingControl(
        {
          store: controls,
          effect: {
            intent,
            perform: async () => ({
              outcome: "ambiguous",
              reasonCode: "settlement_read_only",
            }),
            reconcile: async () => ({
              state: "indeterminate",
              reasonCode: "settlement_read_only",
            }),
          },
        },
        {
          intent,
          correlationId: execution.envelope.correlationId,
          priorUnknownSettlement: fence,
        },
        clock,
      );
      if (recovered.outcome === "settlement_unknown")
        return {
          command: "pause",
          continuation: { intent, fence: recovered.settlementFence },
          controlsVisited: 0,
          failureCode: null,
          outcome: "settlement_unknown",
        };
      if (
        recovered.outcome === "settled" &&
        recovered.resolution === "confirmed" &&
        recovered.projection === "current"
      )
        return summary("pause", "complete", 0);
      if (
        recovered.outcome === "settled" &&
        recovered.resolution === "rejected_permanently"
      ) {
        await input.store.failSendingDayCommand(
          execution.envelope.recordId,
          "provider_unavailable",
        );
        return summary("pause", "failed", 0, "provider_unavailable");
      }
      return summary("pause", "retry", 0);
    }
    const loaded = await input.store.loadPauseSendingDayControl({
      providerCampaignId,
      requestOutboxId: execution.envelope.outboxEventId as string,
      caller: execution.transitionKind === "halt" ? "halt" : "pause",
      correlationId: execution.envelope.correlationId,
    });
    if (loaded.outcome !== "control")
      return summary(
        "pause",
        loaded.outcome === "complete" ? "complete" : "blocked",
        0,
      );
    const intent = loaded.intent;
    const source = loaded.source;
    const result = await executeSendingControl(
      {
        store: controls,
        effect: {
          intent,
          perform: async (context) => {
            const response = await (
              input.provider as DayProvider
            ).pauseCampaign(source.externalId, context);
            if (response.outcome === "accepted")
              return { outcome: "accepted", externalId: response.value.id };
            if (response.outcome === "rejected")
              return {
                outcome: "rejected",
                errorCode: "pause_rejected",
                kind: response.kind,
                retryable: response.retryable,
              };
            return { outcome: "ambiguous", reasonCode: "pause_unverified" };
          },
          reconcile: async (context) => {
            const response = await (input.provider as DayProvider).readCampaign(
              source.externalId,
              context,
            );
            return response.outcome === "accepted" &&
              isOwnedPausedCampaign(response.value, intent, source)
              ? {
                  state: "confirmed",
                  externalId: response.value.id,
                  observedAt: clock.now(),
                }
              : { state: "indeterminate", reasonCode: "pause_unverified" };
          },
        },
      },
      {
        intent,
        correlationId: execution.envelope.correlationId,
        priorUnknownSettlement: null,
      },
      clock,
    );
    if (result.outcome === "settlement_unknown")
      return {
        command: "pause",
        continuation: { intent, fence: result.settlementFence },
        controlsVisited: 1,
        failureCode: null,
        outcome: "settlement_unknown",
      };
    if (
      result.outcome === "settled" &&
      result.resolution === "confirmed" &&
      result.projection === "current"
    )
      return summary("pause", "complete", 1);
    if (
      result.outcome === "settled" &&
      result.resolution === "rejected_permanently"
    ) {
      await input.store.failSendingDayCommand(
        execution.envelope.recordId,
        "provider_unavailable",
      );
      return summary("pause", "failed", 1, "provider_unavailable");
    }
    if (execution.attempt >= providerCampaignControlRetries) {
      await input.store.failSendingDayCommand(
        execution.envelope.recordId,
        "provider_unavailable",
      );
      return summary("pause", "failed", 1, "provider_unavailable");
    }
    return summary("pause", "retry", 1);
  }

  return Object.freeze({
    async loadTransition(envelope: OutboxEventEnvelope) {
      const identity = transition(envelope);
      if (identity === null) return { outcome: "unavailable" as const };
      const loaded = await input.store.loadSendingDayCommand(identity);
      return loaded.outcome === "ready"
        ? { outcome: "ready" as const, transitionKind: loaded.transitionKind }
        : { outcome: "unavailable" as const };
    },
    async execute(execution: ProviderCampaignControlExecution) {
      const identity = transition(execution.envelope);
      if (identity === null) return summary(null, "unavailable", 0);
      const loaded = await input.store.loadSendingDayCommand(identity);
      if (loaded.outcome !== "ready") return summary(null, "unavailable", 0);
      if (execution.command === "pause")
        return runPause(execution, loaded.providerCampaignId);
      return run(
        {
          providerCampaignId: loaded.providerCampaignId,
          requestOutboxId: execution.envelope.outboxEventId as string,
          caller: execution.command,
          correlationId: execution.envelope.correlationId as string,
        },
        execution.attempt,
        loaded.transitionId,
        execution.priorUnknownSettlement,
      );
    },
    async renew(renewal: ProviderCampaignControlRenewal) {
      if (renewal.priorUnknownSettlement !== null) {
        const intent = renewal.priorUnknownSettlement.intent;
        return run(
          {
            providerCampaignId: intent.providerCampaignId,
            requestOutboxId: intent.subject.id,
            caller: "daily_opening",
            correlationId: renewal.correlationId,
          },
          renewal.attempt,
          intent.subject.id,
          renewal.priorUnknownSettlement,
        );
      }
      const candidates = await input.store.listSendingDayRenewals(
        renewal.batchSize,
      );
      let visited = 0;
      for (const candidate of candidates) {
        const result = await run(
          {
            providerCampaignId: candidate.providerCampaignId,
            requestOutboxId: candidate.transitionId,
            caller: "daily_opening",
            correlationId: renewal.correlationId,
          },
          renewal.attempt,
          candidate.transitionId,
          null,
        );
        visited += result.controlsVisited;
        if (result.outcome === "settlement_unknown")
          return { ...result, controlsVisited: visited };
        if (result.outcome === "retry" || result.outcome === "failed")
          return summary(
            "daily_opening",
            result.outcome,
            visited,
            result.failureCode,
          );
      }
      return summary("daily_opening", "complete", visited);
    },
    async recordExhausted(exhaustion: ProviderCampaignControlExhaustion) {
      if (exhaustion.trigger === "interactive") {
        await input.store.failSendingDayCommand(
          exhaustion.envelope.recordId,
          exhaustion.failureCode,
        );
      }
      return summary(exhaustion.command, "failed", 0, exhaustion.failureCode);
    },
  });
}

export function createSendingDayControlRunner(
  input: Readonly<{
    config: Pick<
      WorkflowsConfig,
      | "instantlyApiKey"
      | "instantlyProviderExecutionEnabled"
      | "sendingReleaseEnabled"
      | "sendingScopedAcceptance"
    >;
    fetchApi: InstantlyFetch;
    store: SendingDayAuthorizationDatabaseStore;
    releaseAdmission?: SendingReleaseEffectAdmissionPort;
    recovery?: SendingDayControlRecovery;
    scopedStore?: Parameters<typeof bindSendingDayReleaseAuthority>[2];
    provider?: DayProvider | null;
    sanitizer: CampaignBodySanitizerPort;
    now?: () => Date;
  }>,
): ProviderCampaignControlRunner {
  return createProviderCampaignControlRunner({
    store: bindSendingDayReleaseAuthority(
      input.store,
      input.config,
      input.scopedStore,
    ),
    provider:
      input.provider === undefined
        ? createSendingDayProvider(input.config, input.fetchApi)
        : input.provider,
    releaseAdmission:
      input.releaseAdmission ?? unavailableSendingReleaseEffectAdmission,
    ...(input.recovery === undefined ? {} : { recovery: input.recovery }),
    sanitizer: input.sanitizer,
    ...(input.now === undefined ? {} : { now: input.now }),
  });
}

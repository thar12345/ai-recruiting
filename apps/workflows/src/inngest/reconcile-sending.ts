import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  acceptDueReplyHandoffs,
  processEnrollmentControl,
  recoverSendingProviderState,
  recoverReplyHandoffs,
  ensureSendingWebhookSubscription,
  type EnrollmentControlProvider,
  type EnrollmentControlStore,
  type OperatorAlertPort,
  type ProviderIdempotencyPort,
  reconcileSendingHistory,
  retryRetainedSendingAttribution,
  type RetainedSendingAttributionPort,
  type ReconcileSendingHistorySummary,
  type ReplyClassificationDuePort,
  type ReplyClassificationJobStorePort,
  type ReplyHandoffDuePort,
  type ReplyIntakeStorePort,
  type RecoverReplyHandoffsResult,
  type ReplyHandoffRecoveryStorePort,
  type SendingHistoryCursorStore,
  type SendingHistoryPageProcessor,
  type SendingHistoryResourceKind,
  type SendingProviderStateRecoveryStore,
  type SendingProviderStateRecoverySummary,
  type SendingCampaignPort,
  type SendingReleaseEffectAdmissionPort,
  type SendingReplyPort,
  ambiguousTriageReplySendPageBudget,
  recoverStuckTriageReplySends,
  settleAmbiguousTriageReplySends,
  type SettleAmbiguousTriageReplySendsStopReason,
  stuckTriageReplySendBatchLimit,
  type TriageReplySendStorePort,
  type SendingWebhookRecoveryStore,
} from "@provena/application";

import { workflowsLogger } from "../observability";
import {
  isTriageClassifierAvailable,
  requestTriageClassificationForArrivedContent,
} from "../lib/triage-classifier-ai";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  bindSendingReleaseEffectAdmission,
  unavailableSendingReleaseEffectAdmission,
} from "../lib/sending-release-admission";
import type { SendingWebhookRecoveryRuntime } from "../lib/sending-history";
import type { SendingDayControlRecovery } from "../lib/sending-day-control-recovery";
import type { PendingSendingDayCommandsStore } from "@provena/database";
import type { ProviderCampaignControlRunner } from "./provider-campaign-control";

const reconcileRequestedTrigger = Object.freeze({
  event: "provena/sending.reconcile.requested.v1",
});

const runBudgetMilliseconds = 200_000;
/**
 * The durable sixty-second connection window
 * `private.admit_sending_email_endpoint_read_internal` enforces.
 */
const emailEndpointWindowSize = 20;
/**
 * Held back from Sending for Triage's ambiguity settlement. Both lanes reserve
 * from the one ledger and Sending's three resources run first in this run, so
 * an unreserved window lets them spend all twenty; Triage's first admission is
 * then refused every run and `provider_lost_no_evidence` never fires. The slice
 * is one ambiguous send's whole page budget, because a smaller one could never
 * read a thread's history to its end and so could never conclude anything.
 */
const triageReplyHistoryEndpointReservation =
  ambiguousTriageReplySendPageBudget;
const emailEndpointBudget =
  emailEndpointWindowSize - triageReplyHistoryEndpointReservation;
const leaseSeconds = 240;
const overlapMilliseconds = 15 * 60_000;
const pageSize = 100;
const controlRecoveryScanLimit = 25;
const historyReserveMilliseconds = 20_000;
const controlAttemptMaximumMilliseconds = 30_000;
// HTTP admission estimate: 30s recovery plus four 30s controls. Database
// latency is additional; like the existing reconciler budget, this is not an
// in-flight cancellation deadline. Never abandon a possibly dispatched effect.
const interactiveCommandEstimatedMilliseconds = 150_000;
export type ReconcileSendingDayCommands = Readonly<{
  store: PendingSendingDayCommandsStore;
  runner: ProviderCampaignControlRunner;
}>;

export type ReconcileSendingDatabase = SendingHistoryCursorStore;
export type ReconcileSendingWebhookPorts = Readonly<{
  alerts: OperatorAlertPort;
  idempotency: ProviderIdempotencyPort;
  store: SendingWebhookRecoveryStore;
}>;
export type ReconcileSendingRecoveryDatabase = ReplyHandoffRecoveryStorePort;
export type ReconcileSendingControlDatabase = Omit<
  EnrollmentControlStore,
  "admit"
>;
export type ReconcileSendingProviderStateRuntime = Readonly<{
  provider: Pick<SendingCampaignPort, "listLeads" | "readCampaign"> | null;
  store: SendingProviderStateRecoveryStore;
}>;

/**
 * The reply-send hooks' runtime (SND-T2b). `available` is
 * `isTriageReplySendAvailable`: with any gate off neither step claims a send,
 * calls the provider or reads its history.
 */
export type ReconcileTriageReplySendRuntime = Readonly<{
  available: boolean;
  idempotency: ProviderIdempotencyPort;
  reply: SendingReplyPort;
  store: Pick<
    TriageReplySendStorePort,
    | "admitTriageReplyHistoryRead"
    | "recordTriageReplyHistoryCooldown"
    | "claimTriageReplySend"
    | "listAmbiguousTriageReplySendsDue"
    | "listTriageReplySendsDue"
    | "recordAmbiguousTriageReplySent"
    | "recordTriageReplySent"
    | "settleTriageReplySend"
    | "settleUnmatchedAmbiguousTriageReplySend"
  >;
}>;

/**
 * Triage's hooks (architecture X2). The store is the worker database: the due
 * lists and the one-reply commands behind them. The config supplies the
 * classifier gate and key, read through the same availability predicate that
 * selects the classifier adapter.
 *
 * `sweepStuckTriageReplySends` and `sweepStaleAmbiguousTriageReplySends` sit
 * here rather than on the reply-send runtime because they must not be gated:
 * one expires sends nobody can deliver and raises their operator task, the
 * other stops waiting on a send whose outcome was never learned, and neither
 * touches a provider, so a worker whose reply sending is off still has to run
 * them.
 */
export type ReconcileSendingTriageRuntime = Readonly<{
  config: Pick<WorkflowsConfig, "openAiApiKey" | "triageClassifierEnabled">;
  store: ReplyClassificationDuePort &
    Pick<ReplyClassificationJobStorePort, "requestReplyClassification"> &
    Pick<
      TriageReplySendStorePort,
      "sweepStaleAmbiguousTriageReplySends" | "sweepStuckTriageReplySends"
    > &
    ReplyHandoffDuePort &
    ReplyIntakeStorePort;
  replySend?: ReconcileTriageReplySendRuntime;
}>;

/** Counts only: no reply identifier leaves either Triage step. */
export type ReconcileTriageHandoffSummary = Readonly<{
  /** Rows whose acceptance threw and rolled back; the pass moved past them. */
  acceptFailures: number;
  accepted: number;
  acknowledged: number;
  alreadyAccepted: number;
  /** The run budget was spent before or during the pass; the rest stay due. */
  deferred: boolean;
  /** The due list could not be read; nothing was accepted. */
  failed: boolean;
  notFound: number;
  scanned: number;
  staleGeneration: number;
}>;

export type ReconcileTriageContentArrivedSummary = Readonly<{
  /** The run budget was spent before or during the step; the rest stay due. */
  deferred: boolean;
  failed: boolean;
  listed: number;
  requestFailures: number;
  requested: number;
  skipped: number;
}>;

/** Counts only: no send identifier leaves the step. */
export type ReconcileTriageStuckSweepSummary = Readonly<{
  expired: number;
  /** The sweep threw; nothing was expired or tasked this run. */
  failed: boolean;
  scanned: number;
  tasked: number;
}>;

/** Counts only: no send identifier leaves the step. */
export type ReconcileTriageAmbiguitySweepSummary = Readonly<{
  /** The sweep threw; nothing stopped waiting this run. */
  failed: boolean;
  resolved: number;
  scanned: number;
}>;

/** Counts only: no send identifier leaves the step. */
export type ReconcileTriageStuckSendsSummary = Readonly<{
  ambiguous: number;
  deferred: boolean;
  enabled: boolean;
  failed: boolean;
  listed: number;
  refusedOrFailed: number;
  rowFailures: number;
  sent: number;
  unchanged: number;
}>;

/** Counts only: no send, thread or email identifier leaves the step. */
export type ReconcileTriageAmbiguousSendsSummary = Readonly<{
  admissionRefused: number;
  deferred: boolean;
  duplicateEvidence: number;
  enabled: boolean;
  endpointCalls: number;
  failed: boolean;
  failedLost: number;
  historyUnavailable: number;
  inconclusiveEvidence: number;
  listed: number;
  pendingSecondPass: number;
  recorded: number;
  /** ISO-8601: a step result crosses Inngest as JSON, so never a `Date`. */
  retryAt: string | null;
  rowFailures: number;
  settledElsewhere: number;
  stopReason: SettleAmbiguousTriageReplySendsStopReason | null;
  threadUnbound: number;
}>;

export type ReconcileSendingSummary = ReconcileSendingHistorySummary &
  Readonly<{
    replyHandoffsExhausted: number;
    replyHandoffsQueued: number;
    replyHandoffsScanned: number;
    controlCandidates: number;
    controlOperatorRequired: number;
    controlProcessed: number;
    controlRetries: number;
    providerCampaignDrifts: number;
    providerCampaignsExamined: number;
    providerCampaignsMissing: number;
    providerLeadGroupsExamined: number;
    providerLeadsExamined: number;
    providerStateRetries: number;
    suppressedStopsQueued: number;
  }>;

export interface ReconcileSendingDependencies {
  readonly now: () => Date;
  readonly token: () => string;
}

const productionDependencies: ReconcileSendingDependencies = Object.freeze({
  now: () => new Date(),
  token: randomUUID,
});

/**
 * Full-history Sending recovery owner. Provider and database composition are
 * injected so missing provider configuration remains a fail-closed runtime
 * decision rather than an alternate code path in the orchestrator.
 */
export function createReconcileSending(
  inngest: Inngest,
  database: ReconcileSendingDatabase,
  processors: Readonly<
    Record<SendingHistoryResourceKind, SendingHistoryPageProcessor>
  > | null,
  recoveryDatabase: ReconcileSendingRecoveryDatabase | null,
  controlDatabase: ReconcileSendingControlDatabase | null,
  controlProvider: EnrollmentControlProvider | null,
  dependencies: ReconcileSendingDependencies = productionDependencies,
  webhookRuntime: SendingWebhookRecoveryRuntime | null = null,
  webhookPorts: ReconcileSendingWebhookPorts | null = null,
  providerStateRuntime: ReconcileSendingProviderStateRuntime | null = null,
  releaseAdmission: SendingReleaseEffectAdmissionPort = unavailableSendingReleaseEffectAdmission,
  dayControlRecovery: SendingDayControlRecovery | null = null,
  dayCommands: ReconcileSendingDayCommands | null = null,
  triage: ReconcileSendingTriageRuntime | null = null,
  retainedAttribution: RetainedSendingAttributionPort | null = null,
) {
  const applicationControlDatabase =
    controlDatabase === null
      ? null
      : bindSendingReleaseEffectAdmission(controlDatabase, releaseAdmission);
  return inngest.createFunction(
    {
      // Provider status readback evidence (provider_campaigns.
      // status_readback_generation) counts a read as fetched after a generation
      // existed only because the previous mapped read was recorded at it. That
      // holds while recovery runs one pass at a time.
      concurrency: 1,
      id: "reconcile-sending-v1",
      name: "Reconcile Sending history",
      retries: 3,
      triggers: [reconcileRequestedTrigger, cron("*/5 * * * *")],
    },
    async ({ step }) => {
      // This checkpoint is part of the run's durable history. A replay after
      // completed recovery must retain the original wall-clock budget.
      const runStartedAt = await step.run("capture-reconcile-run-start", () =>
        dependencies.now().valueOf(),
      );
      // Retained proofs get a small independent slice so a provider backlog
      // cannot starve them. Failures stay in the reported retry queue.
      const retainedAttributionSummary = await step.run(
        "retry-retained-sending-attribution",
        async () =>
          retainedAttribution === null
            ? null
            : retryRetainedSendingAttribution(
                retainedAttribution,
                dependencies.now,
                new Date(runStartedAt + 10_000),
              ),
      );

      const webhookSummary = await step.run(
        "ensure-instantly-webhooks",
        async () => {
          if (webhookRuntime === null || webhookPorts === null) {
            return Object.freeze({ examined: 0, incomplete: true });
          }
          const candidates = await webhookPorts.store.listConnections(100);
          let incomplete = false;
          for (const candidate of candidates) {
            const result = await ensureSendingWebhookSubscription(
              {
                alerts: webhookPorts.alerts,
                idempotency: webhookPorts.idempotency,
                provider: webhookRuntime.provider,
                store: webhookPorts.store,
              },
              {
                bearerSecret: webhookRuntime.bearerSecret,
                candidate,
                correlationId: dependencies.token(),
                maxPages: 10,
                now: dependencies.now(),
                pageSize: 100,
                targetUrl: `${webhookRuntime.workflowsOrigin}/api/webhooks/instantly/${candidate.publicId}`,
              },
            );
            if (result.outcome === "incomplete" || result.outcome === "retry") {
              incomplete = true;
            }
          }
          return Object.freeze({ examined: candidates.length, incomplete });
        },
      );
      // M11's transition is the durable safety intent. Recover it before any
      // history work, but isolate every bounded candidate so one unavailable
      // provider read cannot starve the oldest history resource indefinitely.
      const controls = await step.run(
        "recover-enrollment-controls",
        async () => {
          let candidates = 0;
          let operatorRequired = 0;
          let processed = 0;
          let retries = 0;
          if (applicationControlDatabase === null)
            return { candidates, operatorRequired, processed, retries };

          try {
            operatorRequired = (
              await applicationControlDatabase.listEnrollmentControlOperatorAttention(
                25,
              )
            ).length;
          } catch {
            retries += 1;
          }

          let recovery: Awaited<
            ReturnType<EnrollmentControlStore["listEnrollmentControlRecovery"]>
          > = [];
          try {
            // Scan a wider bounded inventory than one provider-timeout window.
            // Normal failures persist backoff in M11; immediate exceptional
            // failures are skipped for this run so they cannot hide row six.
            recovery =
              await applicationControlDatabase.listEnrollmentControlRecovery(
                controlRecoveryScanLimit,
              );
            candidates = recovery.length;
          } catch {
            retries += 1;
          }

          for (const candidate of recovery) {
            if (
              dependencies.now().valueOf() + controlAttemptMaximumMilliseconds >
              runStartedAt + runBudgetMilliseconds - historyReserveMilliseconds
            )
              break;
            try {
              const applicationPorts = {
                clock: { now: dependencies.now },
                provider: controlProvider,
                store: applicationControlDatabase,
              };
              const result = await processEnrollmentControl(applicationPorts, {
                claimToken: dependencies.token(),
                effectToken: dependencies.token(),
                now: dependencies.now(),
                transitionId: candidate.transitionId,
                workerId: "reconcile-sending-v1",
              });
              if (result.outcome === "settled") processed += 1;
              else if (
                result.outcome === "retry" ||
                result.outcome === "unavailable"
              )
                retries += 1;
            } catch {
              retries += 1;
            }
          }
          return { candidates, operatorRequired, processed, retries };
        },
      );
      const dayControls = await step.run(
        "recover-superseded-day-controls",
        async () => {
          if (
            dayControlRecovery === null ||
            dependencies.now().valueOf() + controlAttemptMaximumMilliseconds >
              runStartedAt + runBudgetMilliseconds - historyReserveMilliseconds
          )
            return {
              visited: 0,
              resolved: 0,
              retired: 0,
              operatorRequired: 0,
              unavailable: 0,
            };
          try {
            return await dayControlRecovery.recover(null, 5);
          } catch {
            // A failed recovery scan must not hide replies or starve history.
            return {
              visited: 0,
              resolved: 0,
              retired: 0,
              operatorRequired: 0,
              unavailable: 1,
            };
          }
        },
      );
      const interactive = await step.run(
        "recover-current-campaign-commands",
        async () => {
          const counts = {
            visited: 0,
            completed: 0,
            pending: 0,
            unavailable: 0,
          };
          if (
            dayCommands === null ||
            dependencies.now().valueOf() +
              interactiveCommandEstimatedMilliseconds >
              runStartedAt + runBudgetMilliseconds - historyReserveMilliseconds
          )
            return counts;
          try {
            // The protected selector rotates a durable cursor so a slow
            // campaign cannot monopolize every subsequent sweep.
            const commands =
              await dayCommands.store.listPendingSendingDayCommands(1);
            for (const command of commands) {
              counts.visited++;
              const loaded = await dayCommands.runner.loadTransition(
                command.envelope,
              );
              if (
                loaded.outcome !== "ready" ||
                loaded.transitionKind !== command.transitionKind
              ) {
                counts.unavailable++;
                continue;
              }
              // Discovery and loading can consume the remaining margin too.
              // Leave this durable command for the next sweep if the remaining
              // admission estimate no longer leaves history's planned reserve.
              if (
                dependencies.now().valueOf() +
                  interactiveCommandEstimatedMilliseconds >
                runStartedAt +
                  runBudgetMilliseconds -
                  historyReserveMilliseconds
              ) {
                counts.pending++;
                break;
              }
              const result = await dayCommands.runner.execute({
                attempt: 1,
                command: command.transitionKind,
                transitionKind: command.transitionKind,
                envelope: command.envelope,
                priorUnknownSettlement: null,
              });
              // Unknown settlement remains durable queue/receipt work, not a new
              // command or a reason to mark the current transition done here.
              if (result.outcome === "complete") counts.completed++;
              else counts.pending++;
            }
          } catch {
            counts.unavailable++;
          }
          return counts;
        },
      );
      const replyHandoffs = await step.run(
        "recover-pending-reply-handoffs",
        async (): Promise<RecoverReplyHandoffsResult> =>
          recoveryDatabase === null
            ? Object.freeze({ exhausted: 0, queued: 0, scanned: 0 })
            : recoverReplyHandoffs(recoveryDatabase, {
                now: dependencies.now(),
              }),
      );
      const providerState = await step.run(
        "recover-provider-campaigns-and-leads",
        async (): Promise<SendingProviderStateRecoverySummary> =>
          providerStateRuntime === null
            ? Object.freeze({
                campaignDrifts: 0,
                campaignsExamined: 0,
                campaignsMissing: 0,
                sequencesCompleted: 0,
                leadGroupsExamined: 0,
                leadsExamined: 0,
                retries: 0,
                stopsQueued: 0,
              })
            : recoverSendingProviderState(providerStateRuntime, {
                deadline: new Date(
                  runStartedAt +
                    runBudgetMilliseconds -
                    historyReserveMilliseconds,
                ),
                now: dependencies.now,
                token: dependencies.token,
              }),
      );
      const elapsedMilliseconds = Math.max(
        0,
        dependencies.now().valueOf() - runStartedAt,
      );
      const remainingBudgetMilliseconds = Math.max(
        0,
        runBudgetMilliseconds - elapsedMilliseconds,
      );
      const summary = await step.run(
        "reconcile-complete-history",
        async (): Promise<ReconcileSendingHistorySummary> =>
          reconcileSendingHistory(
            {
              processors: remainingBudgetMilliseconds === 0 ? null : processors,
              store: database,
            },
            {
              deadlineMs: Math.max(1, remainingBudgetMilliseconds),
              emailEndpointBudget,
              leaseSeconds,
              now: dependencies.now,
              overlapMs: overlapMilliseconds,
              pageSize,
              token: dependencies.token,
              workerId: "reconcile-sending-v1",
            },
          ),
      );

      // Triage's hooks run after history and inside the same run budget, each
      // in its own step that never throws: a Triage failure is reported as a
      // flag and cannot fail, retry or starve Sending's reconcile. Each hook
      // lists at most fifty stored rows. The run budget is checked before rows
      // and steps; reply history additionally admits every physical page through
      // the shared endpoint quota. Ordinary row failures are isolated, while
      // exhausted admission or a provider cooldown stops that history pass.
      const triageBudgetSpent = () =>
        dependencies.now().valueOf() >= runStartedAt + runBudgetMilliseconds;
      const triageHandoffs = await step.run(
        "accept-due-triage-reply-handoffs",
        async (): Promise<ReconcileTriageHandoffSummary> => {
          const empty = {
            acceptFailures: 0,
            accepted: 0,
            acknowledged: 0,
            alreadyAccepted: 0,
            deferred: false,
            failed: false,
            notFound: 0,
            scanned: 0,
            staleGeneration: 0,
          };
          if (triage === null) return Object.freeze(empty);
          if (triageBudgetSpent())
            return Object.freeze({ ...empty, deferred: true });
          try {
            const pass = await acceptDueReplyHandoffs(
              {
                due: triage.store,
                newCorrelationId: dependencies.token,
                now: dependencies.now,
                store: triage.store,
              },
              {
                classifierEnabled: isTriageClassifierAvailable(triage.config),
                shouldContinue: () => !triageBudgetSpent(),
              },
            );
            return Object.freeze({
              acceptFailures: pass.failed,
              accepted: pass.outcome.accepted,
              acknowledged: pass.acknowledgement.accepted,
              alreadyAccepted: pass.outcome.already_accepted,
              deferred: pass.deferred > 0,
              failed: false,
              notFound: pass.outcome.not_found,
              scanned: pass.scanned,
              staleGeneration: pass.acknowledgement.stale_generation,
            });
          } catch {
            return Object.freeze({ ...empty, failed: true });
          }
        },
      );
      const triageContentArrived = await step.run(
        "request-triage-classification-for-arrived-content",
        async (): Promise<ReconcileTriageContentArrivedSummary> => {
          const empty = {
            deferred: false,
            failed: false,
            listed: 0,
            requestFailures: 0,
            requested: 0,
            skipped: 0,
          };
          if (triage === null) return Object.freeze(empty);
          if (triageBudgetSpent())
            return Object.freeze({ ...empty, deferred: true });
          try {
            const result = await requestTriageClassificationForArrivedContent(
              triage.config,
              triage.store,
              dependencies.token(),
              () => !triageBudgetSpent(),
            );
            return Object.freeze({
              deferred: result.deferred > 0,
              failed: false,
              listed: result.listed,
              requestFailures: result.failed,
              requested: result.requested,
              skipped: Object.values(result.skipped).reduce(
                (total, count) => total + (count ?? 0),
                0,
              ),
            });
          } catch {
            return Object.freeze({ ...empty, failed: true });
          }
        },
      );

      // Before anything that asks whether replies can be sent. Expiry and the
      // stuck operator task make no provider call, so they must not sit behind
      // the reply-send gates: a send queued while only the web's gate is on
      // would otherwise stay `queued` for ever and its candidacy's live key
      // would refuse every later reply, with no operator task to say so. One
      // bounded statement, so the run budget does not gate it either.
      const triageStuckSweep = await step.run(
        "sweep-stuck-triage-reply-sends",
        async (): Promise<ReconcileTriageStuckSweepSummary> => {
          const empty = { expired: 0, failed: false, scanned: 0, tasked: 0 };
          if (triage === null) return Object.freeze(empty);
          try {
            return Object.freeze({
              ...(await triage.store.sweepStuckTriageReplySends({
                limit: stuckTriageReplySendBatchLimit,
                now: dependencies.now(),
              })),
              failed: false,
            });
          } catch {
            return Object.freeze({ ...empty, failed: true });
          }
        },
      );

      // Gate-free for the same reason, and for one more: the ambiguity
      // settlement below runs only when Instantly is reachable, so a send left
      // ambiguous before the key was removed would never be looked at again.
      // The dwell reads no history and calls nothing; it only stops waiting.
      const triageAmbiguitySweep = await step.run(
        "sweep-stale-ambiguous-triage-reply-sends",
        async (): Promise<ReconcileTriageAmbiguitySweepSummary> => {
          const empty = { failed: false, resolved: 0, scanned: 0 };
          if (triage === null) return Object.freeze(empty);
          try {
            return Object.freeze({
              ...(await triage.store.sweepStaleAmbiguousTriageReplySends({
                limit: stuckTriageReplySendBatchLimit,
                now: dependencies.now(),
              })),
              failed: false,
            });
          } catch {
            return Object.freeze({ ...empty, failed: true });
          }
        },
      );

      const replySend = triage?.replySend;
      // Sends that never settled go through the worker's own claim, which
      // settles a lapsed attempt from its effect row and calls the provider
      // only for a send no attempt reached. An ambiguous send is never listed.
      const triageStuckSends = await step.run(
        "recover-stuck-triage-reply-sends",
        async (): Promise<ReconcileTriageStuckSendsSummary> => {
          const empty = {
            ambiguous: 0,
            deferred: false,
            enabled: replySend?.available ?? false,
            failed: false,
            listed: 0,
            refusedOrFailed: 0,
            rowFailures: 0,
            sent: 0,
            unchanged: 0,
          };
          if (replySend === undefined || !replySend.available)
            return Object.freeze(empty);
          if (triageBudgetSpent())
            return Object.freeze({ ...empty, deferred: true });
          try {
            const result = await recoverStuckTriageReplySends(
              {
                idempotency: replySend.idempotency,
                now: dependencies.now,
                reply: replySend.reply,
                store: replySend.store,
              },
              { shouldContinue: () => !triageBudgetSpent() },
            );
            const count = (
              ...outcomes: (keyof typeof result.outcomes)[]
            ): number =>
              outcomes.reduce(
                (total, outcome) => total + (result.outcomes[outcome] ?? 0),
                0,
              );
            return Object.freeze({
              ...empty,
              ambiguous: count("ambiguous"),
              deferred: result.deferred > 0,
              listed: result.listed,
              refusedOrFailed: count("failed", "refused"),
              rowFailures: result.rowFailures,
              sent: count("sent", "sent_after_settlement"),
              unchanged: count("busy", "not_found", "stale"),
            });
          } catch {
            return Object.freeze({ ...empty, failed: true });
          }
        },
      );
      // Captured once so a replayed settlement step counts its pass against the
      // same run; the database also spaces counted passes apart.
      const triageReconcileRunId =
        replySend === undefined
          ? null
          : await step.run("capture-triage-reply-reconcile-run-id", () =>
              dependencies.token(),
            );
      const triageAmbiguousSends = await step.run(
        "settle-ambiguous-triage-reply-sends",
        async (): Promise<ReconcileTriageAmbiguousSendsSummary> => {
          const empty = {
            admissionRefused: 0,
            deferred: false,
            duplicateEvidence: 0,
            enabled: replySend?.available ?? false,
            endpointCalls: 0,
            failed: false,
            failedLost: 0,
            historyUnavailable: 0,
            inconclusiveEvidence: 0,
            listed: 0,
            pendingSecondPass: 0,
            recorded: 0,
            retryAt: null,
            rowFailures: 0,
            settledElsewhere: 0,
            stopReason: null,
            threadUnbound: 0,
          } satisfies ReconcileTriageAmbiguousSendsSummary;
          if (
            replySend === undefined ||
            !replySend.available ||
            triageReconcileRunId === null
          )
            return Object.freeze(empty);
          if (triageBudgetSpent())
            return Object.freeze({
              ...empty,
              deferred: true,
              stopReason: "deadline" as const,
            });
          try {
            const result = await settleAmbiguousTriageReplySends(
              { reply: replySend.reply, store: replySend.store },
              {
                now: dependencies.now,
                reconcileRunId: triageReconcileRunId,
                // Whatever Sending left of the shared window, never below the
                // slice held back for this lane.
                endpointBudget: Math.max(
                  triageReplyHistoryEndpointReservation,
                  emailEndpointWindowSize - summary.endpointCalls,
                ),
                deadlineAt: new Date(runStartedAt + runBudgetMilliseconds),
                shouldContinue: () => !triageBudgetSpent(),
              },
            );
            return Object.freeze({
              ...empty,
              ...result,
              deferred: result.deferred > 0,
              retryAt: result.retryAt?.toISOString() ?? null,
            });
          } catch {
            return Object.freeze({ ...empty, failed: true });
          }
        },
      );

      await step.run("record-reconcile-sending-summary", () => {
        workflowsLogger.info(
          {
            retained_attribution_failure_count:
              retainedAttributionSummary?.failures ?? 0,
            retained_attribution_deferred:
              retainedAttributionSummary?.deferred ?? false,
            retained_attribution_examined_count:
              retainedAttributionSummary?.examined ?? 0,
            retained_attribution_attributed_count:
              retainedAttributionSummary?.attributed ?? 0,
            retained_attribution_fulfilled_count:
              retainedAttributionSummary?.fulfilled ?? 0,
            retained_attribution_unresolved_count:
              retainedAttributionSummary?.unresolved ?? 0,
            endpoint_call_count: summary.endpointCalls,
            endpoint_window_deferred: summary.endpointWindowDeferred,
            lease_lost_count: summary.leaseLost,
            observations_persisted_count: summary.observationsPersisted,
            pages_committed_count: summary.pagesCommitted,
            pages_incomplete_count: summary.pagesIncomplete,
            rate_limited: summary.rateLimited,
            reply_handoffs_exhausted_count: replyHandoffs.exhausted,
            reply_handoffs_queued_count: replyHandoffs.queued,
            reply_handoffs_scanned_count: replyHandoffs.scanned,
            control_candidates_count: controls.candidates,
            control_operator_required_count: controls.operatorRequired,
            control_processed_count: controls.processed,
            control_retry_count: controls.retries,
            day_control_visited_count: dayControls.visited,
            day_control_resolved_count: dayControls.resolved,
            day_control_retired_count: dayControls.retired,
            day_control_operator_required_count: dayControls.operatorRequired,
            day_control_unavailable_count: dayControls.unavailable,
            interactive_command_visited_count: interactive.visited,
            interactive_command_completed_count: interactive.completed,
            interactive_command_pending_count: interactive.pending,
            interactive_command_unavailable_count: interactive.unavailable,
            provider_campaign_drift_count: providerState.campaignDrifts,
            provider_campaign_examined_count: providerState.campaignsExamined,
            provider_campaign_missing_count: providerState.campaignsMissing,
            provider_lead_group_examined_count:
              providerState.leadGroupsExamined,
            provider_lead_examined_count: providerState.leadsExamined,
            provider_state_retry_count: providerState.retries,
            suppressed_stop_queued_count: providerState.stopsQueued,
            resources_claimed_count: summary.resourcesClaimed,
            webhook_connection_count: webhookSummary.examined,
            webhook_incomplete: webhookSummary.incomplete,
            triage_handoff_scanned_count: triageHandoffs.scanned,
            triage_handoff_accept_failure_count: triageHandoffs.acceptFailures,
            triage_handoff_accepted_count: triageHandoffs.accepted,
            triage_handoff_already_accepted_count:
              triageHandoffs.alreadyAccepted,
            triage_handoff_not_found_count: triageHandoffs.notFound,
            triage_handoff_acknowledged_count: triageHandoffs.acknowledged,
            triage_handoff_stale_generation_count:
              triageHandoffs.staleGeneration,
            triage_handoff_deferred: triageHandoffs.deferred,
            triage_handoff_failed: triageHandoffs.failed,
            triage_content_arrived_listed_count: triageContentArrived.listed,
            triage_content_arrived_requested_count:
              triageContentArrived.requested,
            triage_content_arrived_skipped_count: triageContentArrived.skipped,
            triage_content_arrived_request_failure_count:
              triageContentArrived.requestFailures,
            triage_content_arrived_deferred: triageContentArrived.deferred,
            triage_content_arrived_failed: triageContentArrived.failed,
            triage_reply_stuck_sweep_scanned_count: triageStuckSweep.scanned,
            triage_reply_stuck_sweep_expired_count: triageStuckSweep.expired,
            triage_reply_stuck_sweep_tasked_count: triageStuckSweep.tasked,
            triage_reply_stuck_sweep_failed: triageStuckSweep.failed,
            triage_reply_ambiguity_sweep_scanned_count:
              triageAmbiguitySweep.scanned,
            triage_reply_ambiguity_sweep_resolved_count:
              triageAmbiguitySweep.resolved,
            triage_reply_ambiguity_sweep_failed: triageAmbiguitySweep.failed,
            triage_reply_stuck_enabled: triageStuckSends.enabled,
            triage_reply_stuck_listed_count: triageStuckSends.listed,
            triage_reply_stuck_sent_count: triageStuckSends.sent,
            triage_reply_stuck_ambiguous_count: triageStuckSends.ambiguous,
            triage_reply_stuck_refused_or_failed_count:
              triageStuckSends.refusedOrFailed,
            triage_reply_stuck_unchanged_count: triageStuckSends.unchanged,
            triage_reply_stuck_row_failure_count: triageStuckSends.rowFailures,
            triage_reply_stuck_deferred: triageStuckSends.deferred,
            triage_reply_stuck_failed: triageStuckSends.failed,
            triage_reply_ambiguous_enabled: triageAmbiguousSends.enabled,
            triage_reply_ambiguous_listed_count: triageAmbiguousSends.listed,
            triage_reply_ambiguous_recorded_count:
              triageAmbiguousSends.recorded,
            triage_reply_ambiguous_pending_second_pass_count:
              triageAmbiguousSends.pendingSecondPass,
            triage_reply_ambiguous_failed_lost_count:
              triageAmbiguousSends.failedLost,
            triage_reply_ambiguous_history_unavailable_count:
              triageAmbiguousSends.historyUnavailable,
            triage_reply_ambiguous_duplicate_evidence_count:
              triageAmbiguousSends.duplicateEvidence,
            triage_reply_ambiguous_inconclusive_evidence_count:
              triageAmbiguousSends.inconclusiveEvidence,
            triage_reply_ambiguous_thread_unbound_count:
              triageAmbiguousSends.threadUnbound,
            triage_reply_ambiguous_settled_elsewhere_count:
              triageAmbiguousSends.settledElsewhere,
            triage_reply_ambiguous_row_failure_count:
              triageAmbiguousSends.rowFailures,
            triage_reply_ambiguous_admission_refused_count:
              triageAmbiguousSends.admissionRefused,
            triage_reply_ambiguous_endpoint_call_count:
              triageAmbiguousSends.endpointCalls,
            triage_reply_ambiguous_deferred: triageAmbiguousSends.deferred,
            // `window_held` is starvation by the Sending lane; `budget_spent`
            // is this lane spending its own reserved slice.
            triage_reply_ambiguous_stop_reason: triageAmbiguousSends.stopReason,
            triage_reply_ambiguous_retry_at: triageAmbiguousSends.retryAt,
            triage_reply_ambiguous_failed: triageAmbiguousSends.failed,
          },
          "reconcile_sending_completed",
        );
        return null;
      });
      return Object.freeze({
        ...summary,
        replyHandoffsExhausted: replyHandoffs.exhausted,
        replyHandoffsQueued: replyHandoffs.queued,
        replyHandoffsScanned: replyHandoffs.scanned,
        controlCandidates: controls.candidates,
        controlOperatorRequired: controls.operatorRequired,
        controlProcessed: controls.processed,
        controlRetries: controls.retries,
        providerCampaignDrifts: providerState.campaignDrifts,
        providerCampaignsExamined: providerState.campaignsExamined,
        providerCampaignsMissing: providerState.campaignsMissing,
        providerLeadGroupsExamined: providerState.leadGroupsExamined,
        providerLeadsExamined: providerState.leadsExamined,
        providerStateRetries: providerState.retries,
        suppressedStopsQueued: providerState.stopsQueued,
      }) satisfies ReconcileSendingSummary;
    },
  );
}

import { ReadDiagnosticPool } from "./read-diagnostic-pool.ts";
import {
  diagnoseReadFailure,
  observeRead,
  reportReadDiagnostic,
  type ReadDiagnosticReporter,
} from "@provena/application";
import type {
  HeyReachExportPorts,
  HeyReachExportReadPort,
} from "@provena/application";
import { PrismaPg } from "@prisma/adapter-pg";
import type {
  ApprovedStrategyForSourcingStore,
  CompanyEventsCommandStore,
  CompanyEventsIngestStore,
  CompanyEventsReadStore,
  CandidateSignalsStore,
  CompanyCohortPersonPoolStore,
  CompanyCohortStore,
  EmployerFactsRecoveryStore,
  EmployerFactsStore,
  SourcingRunEmployerFactsReadStore,
  SourcingEnrichmentStore,
  SourcingSignalProbeStore,
  SourcingEnrichmentRequestStore,
  ContactInvalidationStore,
  CrustCapabilityDiscoveryProbePort,
  CrustCapabilityReadPort,
  EnrichmentWorkPort,
  EnrichmentConnectionReadPort,
  EnrichmentDiscoveryProbePort,
  EnrichmentRecoveryPort,
  EnrichmentIntentReadPort,
  EnrollmentControlStore,
  InboundObservationStorePort,
  RetryEnrichmentBatchPort,
  CampaignCopyDraftPort,
  CampaignCopyDraftStatePort,
  CampaignReviewPort,
  CampaignSendingStatePort,
  PublishCampaignMembersPort,
  ReadyPoolPort,
  PublicationBatchDismissalPort,
  CampaignMembersSnapshotPort,
  CampaignSequencePort,
  CandidatePipelinePort,
  CandidateImportCommandStore,
  CandidateImportReadStore,
  CandidateImportRepairStore,
  CompanyBrainEditPort,
  CompanyBrainGenerationPort,
  CompanyBrainRefreshPort,
  CompanyBrainOutboxDispatchPort,
  CompanyBrainReadPort,
  CompanyBrainRecoveryPort,
  MemberAccessPort,
  MemberAdministrationPort,
  CompanyOverviewPort,
  CompanySuppressionPort,
  OutreachSendingPort,
  OperatorAlertPort,
  OutboundEvidenceAcknowledgementPort,
  ProvisionalSendPort,
  OutboxDispatchPort,
  ProviderIdempotencyPort,
  ProvisioningStore,
  RoleBrainDiffPort,
  RoleBrainPort,
  RoleBrainGenerationPort,
  RoleBrainReviewPort,
  RoleDashboardPort,
  RoleIntakePort,
  ReplyCaptureStorePort,
  ReplyHandoffAcknowledgementStorePort,
  ReplyHandoffRecoveryStorePort,
  ReplyClassificationDuePort,
  ReplyClassificationJobStorePort,
  ReplyHandoffDuePort,
  ReplyIntakeStorePort,
  TriageInboxReadPort,
  TriageThreadCommandStorePort,
  SendingFactStore,
  RoleSourcingActivationStore,
  SendingConnectionPort,
  MailboxSendingHealthPort,
  SettingsSendingHealthPort,
  MailboxHealthEvaluationPort,
  SendingHistoryCursorStore,
  SendingMailHistoryStore,
  SendingProviderStateRecoveryStore,
  StopEnrollmentPort,
  ResumeEnrollmentPort,
  ReassignEnrollmentPort,
  ResumeMailboxSendsPort,
  SendingSyncStore,
  SendingWebhookDeliveryHealthStore,
  SendingWebhookRecoveryStore,
  SendingWebhookSubscriptionStore,
  SourcingEvaluationDeliveryStore,
  SourcingEvaluationReadStore,
  SourcingEvaluationStore,
  SourcingRecoveryStore,
  SourcingSearchReplacementStore,
  SourcingSearchStore,
  SourcingSurfaceCommandStore,
  SourcingSurfaceReadStore,
  SourcingSurfaceWorkerStore,
  SourcingRunCommandStore,
  SourcingRunControlStore,
  SourcingRunProgressStore,
  SourcingRunReadStore,
  SourcingRunRoutesReadStore,
  SourcingRunReconciliationStore,
  SourcingRunRetryQuoteStore,
  StrategyAgentCommandStore,
  StrategyAgentProposalCommandStore,
  StrategyAgentStore,
  StrategyConversationReadStore,
  StrategyExpansionCommandStore,
  StrategyExpansionReadStore,
  StrategyExpansionWorkerStore,
  StrategyIndexedPreflightStore,
  StrategyFeedbackReviewCommandStore,
  StrategyFeedbackReviewReadStore,
  StrategyFeedbackReviewWorkerStore,
  StrategyCompatibilityReviewStore,
  StrategyGenerationCommandStore,
  StrategyGenerationRefinementStore,
  StrategyGenerationStore,
  StrategyLocationRuleCoverageStore,
  SourcingRunHardExclusionStore,
  StrategyPoolProbeStore,
  StrategyReviewCommandStore,
  StrategyReadStore,
  StrategyRecoveryStore,
} from "@provena/application";
import type { PoolConfig } from "pg";

import {
  Prisma,
  PrismaClient,
  type PrismaClient as GeneratedPrismaClient,
} from "./generated/prisma/client.ts";
import {
  evaluateSchemaCompatibility,
  type SchemaCompatibility,
  WEB_MIN_SCHEMA_REVISION,
  WORKER_MIN_SCHEMA_REVISION,
} from "./schema-compatibility.ts";
import {
  createEnrichmentWorkRepository,
  createRetryEnrichmentBatchRepository,
} from "./enrichment-work-repository.ts";
import {
  createEnrichmentConnectionRepository,
  createEnrichmentDiscoveryProbeRepository,
} from "./enrichment-connection-repository.ts";
import { createStrategyIndexedPreflightRepository } from "./strategy-indexed-preflight-repository.ts";
import { createStrategyPoolProbeRepository } from "./strategy-pool-probe-repository.ts";
import { createStrategyRetrievalBoundaryRepository } from "./strategy-retrieval-boundary-repository.ts";
import { createSourcingRunHardExclusionRepository } from "./sourcing-hard-exclusion-repository.ts";
import {
  createCompanyEventsIngestRepository,
  createCompanyEventsRepository,
} from "./company-events-repository.ts";
import {
  createEmployerFactsRepository,
  createSourcingRunEmployerFactsReadRepository,
} from "./employer-facts-repository.ts";
import { createCompanyCohortRepository } from "./company-cohort-repository.ts";
import { createCandidateSignalsRepository } from "./candidate-signals-repository.ts";
import { createSourcingSignalProbeRepository } from "./sourcing-signal-probe-repository.ts";
import { createSourcingEnrichmentRepository } from "./sourcing-enrichment-repository.ts";
import { createCrustCapabilityRepository } from "./crust-capability-repository.ts";
import { createEnrichmentRecoveryRepository } from "./enrichment-recovery-repository.ts";
import { createContactInvalidationRepository } from "./contact-invalidation-repository.ts";
import { createEnrollmentControlRepository } from "./enrollment-control-repository.ts";
import { createEnrichmentMemberFacetsRepository } from "./enrichment-member-facets-repository.ts";
import {
  createRoleContactCountsRepository,
  createSendingMemberFacetsRepository,
} from "./sending-member-facets-repository.ts";
import {
  createStopEnrollmentRepository,
  createResumeEnrollmentRepository,
  createReassignEnrollmentRepository,
  createResumeMailboxSendsRepository,
} from "./sending-member-controls-repository.ts";
import {
  createCampaignCopyDraftRepository,
  createCampaignCopyDraftStateRepository,
} from "./campaign-copy-draft-repository.ts";
import { createCampaignReviewRepository } from "./campaign-review-repository.ts";
import { createCampaignSendingStateRepository } from "./campaign-sending-state-repository.ts";
import { createCampaignSequenceRepository } from "./campaign-sequence-repository.ts";
import { createCandidatePipelineRepository } from "./candidate-pipeline-repository.ts";
import { createCompanyBrainReadRepository } from "./company-brain-repository.ts";
import { createCompanyBrainEditRepository } from "./company-brain-edit-repository.ts";
import { createCompanyBrainGenerationRepository } from "./company-brain-generation-repository.ts";
import { createCompanyBrainRefreshRepository } from "./company-brain-refresh-repository.ts";
import { createCompanyBrainOutboxRepository } from "./company-brain-outbox-repository.ts";
import { createCompanyBrainRecoveryRepository } from "./company-brain-recovery-repository.ts";
import {
  createMemberAccessRepository,
  type MemberAccessQueryExecutor,
} from "./member-access-repository.ts";
import { createMemberAdministrationRepository } from "./member-administration-repository.ts";
import { createCompanyOverviewRepository } from "./company-overview-repository.ts";
import {
  createCompanySuppressionRepository,
  type CompanySuppressionActorSession,
} from "./company-suppression-repository.ts";
import { createOutreachSendingRepository } from "./outreach-sending-repository.ts";
import { createSendingConnectionRepository } from "./sending-connection-repository.ts";
import {
  createMailboxSendingHealthRepository,
  createMailboxHealthEvaluationRepository,
} from "./sending-mailbox-health-repository.ts";
import { createRoleDashboardRepository } from "./role-dashboard-repository.ts";
import { createRoleBrainRepository } from "./role-brain-repository.ts";
import { createRoleBrainDiffRepository } from "./role-brain-diff-repository.ts";
import { createRoleBrainGenerationRepository } from "./role-brain-generation-repository.ts";
import { createRoleBrainReviewRepository } from "./role-brain-review-repository.ts";
import {
  createOperatorAlertRepository,
  createOutboxRepository,
} from "./outbox-repository.ts";
import {
  createProviderEffectRepository,
  type ProviderEffectStore,
} from "./provider-effect-repository.ts";
import {
  createProvisioningRepository,
  type ProvisioningDatabaseStore,
} from "./provisioning-repository.ts";
import { createRoleIntakeRepository } from "./role-intake-repository.ts";
import {
  createSendingHistoryCandidateSource,
  createSendingHistoryRepository,
} from "./sending-history-repository.ts";
import { createSendingProviderStateRepository } from "./sending-provider-state-repository.ts";
import {
  createSendingOutboundEvidenceRepository,
  type SendingOutboundEvidenceMaintenanceStore,
} from "./sending-outbound-evidence-repository.ts";
import { createSendingProvisionalSendRepository } from "./sending-provisional-send-repository.ts";
import { createSendingWebhookStateRepository } from "./sending-webhook-state-repository.ts";
import {
  createSendingWebhookRepository,
  type SendingWebhookMaintenanceStore,
  type SendingWebhookStore,
} from "./sending-webhook-repository.ts";
import { createSettingsSendingHealthRepository } from "./sending-settings-health-repository.ts";
import {
  createSendingReplyRepository,
  type SendingReplyStore,
} from "./sending-reply-repository.ts";
import { createTriageClassificationRepository } from "./triage-classification-repository.ts";
import { createTriageIntakeRepository } from "./triage-intake-repository.ts";
import { createTriageReadRepository } from "./triage-read-repository.ts";
import { createTriageThreadRepository } from "./triage-thread-repository.ts";
import {
  createSendingSyncRepository,
  type SendingSyncDatabaseStore,
} from "./sending-sync-repository.ts";
import {
  createSendingReleaseRepository,
  type SendingReleaseDatabaseStore,
} from "./sending-release-repository.ts";
import {
  createSendingLaunchRepository,
  type SendingLaunchDatabaseStore,
} from "./sending-launch-repository.ts";
import {
  createSendingDayAuthorizationRepository,
  type SendingDayAuthorizationDatabaseStore,
} from "./sending-day-authorization-repository.ts";
import {
  createSendingDayControlRecoveryRepository,
  type SendingDayControlRecoveryStore,
} from "./sending-day-control-recovery-repository.ts";
import {
  createPendingSendingDayCommandsRepository,
  type PendingSendingDayCommandsStore,
} from "./sending-pending-day-commands-repository.ts";
import type { CampaignBodySanitizerPort } from "@provena/application";
import { createStrategyGenerationCommandRepository } from "./strategy-generation-command-repository.ts";
import { createStrategyGenerationRepository } from "./strategy-generation-repository.ts";
import { createStrategyGenerationRefinementRepository } from "./strategy-generation-refinement-repository.ts";
import { createStrategyAgentRepository } from "./strategy-agent-repository.ts";
import { createStrategyCompatibilityRepository } from "./strategy-compatibility-repository.ts";
import {
  createStrategyExecutionRepository,
  type StrategyExecutionReadinessStore,
} from "./strategy-execution-repository.ts";
import { createStrategyReadinessRepository } from "./strategy-readiness-repository.ts";
import { createStrategyReviewRepository } from "./strategy-review-repository.ts";
import { createStrategyWorkspaceRepository } from "./strategy-workspace-repository.ts";
import { createStrategyExpansionRepository } from "./strategy-expansion-repository.ts";
import { createStrategyFeedbackReviewRepository } from "./strategy-feedback-review-repository.ts";
import { createSourcingRunRepository } from "./sourcing-run-repository.ts";
import { createSourcingRunRoutesRepository } from "./sourcing-run-routes-repository.ts";
import { createSourcingEvaluationRepository } from "./sourcing-evaluation-repository.ts";
import { createSourcingBatchRepository } from "./sourcing-batch-repository.ts";
import {
  createSourcingSearchRepository,
  type SourcingSearchWorkflowStore,
} from "./sourcing-search-repository.ts";
import { createSourcingSurfaceRepository } from "./sourcing-surface-repository.ts";
import { createSourcingEnrichmentRequestRepository } from "./sourcing-enrichment-request-repository.ts";
import {
  createCandidateImportRepository,
  type CandidateImportWorkerRepository,
} from "./candidate-import-repository.ts";
import { verifiedPostgresConnection } from "./transport-security.ts";

import { createHeyReachExportRepository } from "./heyreach-export-repository.ts";

import { createCampaignPublicationRepository } from "./campaign-publication-repository.ts";
import {
  createCampaignMembersRepository,
  type CampaignMembersOptionalReaderFactories,
} from "./campaign-members-repository.ts";

export type DatabaseRuntime =
  "web-readiness" | "worker-readiness" | "web" | "worker";

export interface CreateDatabaseOptions {
  readonly readDiagnostics?: ReadDiagnosticReporter | undefined;
  readonly onError?: () => void;
  readonly runtime: DatabaseRuntime;
  /**
   * The authenticated session the guarded suppression functions verify as a
   * pair. Suppression commands are unavailable without it, because
   * `SuppressionActor` carries only a member id and a member id alone proves
   * nothing about who is calling.
   */
  readonly suppressionActor?: CompanySuppressionActorSession;
  /** Optional database repositories receive the exact read-only snapshot handle. */
  readonly campaignMembersReaders?: CampaignMembersOptionalReaderFactories;
  readonly campaignBodySanitizer?: CampaignBodySanitizerPort;
}

export interface Database
  extends
    SendingDayControlRecoveryStore,
    Pick<
      HeyReachExportPorts,
      "loadExportReplay" | "loadExportCandidates" | "commitExport"
    >,
    HeyReachExportReadPort,
    ApprovedStrategyForSourcingStore,
    ContactInvalidationStore,
    CrustCapabilityDiscoveryProbePort,
    CrustCapabilityReadPort,
    EnrichmentWorkPort,
    EnrichmentConnectionReadPort,
    EnrichmentDiscoveryProbePort,
    EnrichmentRecoveryPort,
    EnrichmentIntentReadPort,
    EnrollmentControlStore,
    RetryEnrichmentBatchPort,
    CampaignCopyDraftPort,
    CampaignCopyDraftStatePort,
    CampaignReviewPort,
    CampaignSendingStatePort,
    PublishCampaignMembersPort,
    ReadyPoolPort,
    PublicationBatchDismissalPort,
    CampaignMembersSnapshotPort,
    CampaignSequencePort,
    CandidateImportCommandStore,
    CandidateImportRepairStore,
    CandidateImportReadStore,
    CandidateImportWorkerRepository,
    CandidatePipelinePort,
    CompanyBrainEditPort,
    CompanyBrainGenerationPort,
    CompanyBrainRefreshPort,
    CompanyBrainOutboxDispatchPort,
    CompanyBrainReadPort,
    CompanyBrainRecoveryPort,
    MemberAccessPort,
    CompanyOverviewPort,
    CompanySuppressionPort,
    MemberAdministrationPort,
    OutreachSendingPort,
    OperatorAlertPort,
    SendingConnectionPort,
    MailboxSendingHealthPort,
    SettingsSendingHealthPort,
    MailboxHealthEvaluationPort,
    OutboxDispatchPort,
    ProviderEffectStore,
    ProvisioningDatabaseStore,
    RoleBrainDiffPort,
    RoleBrainGenerationPort,
    RoleBrainPort,
    RoleBrainReviewPort,
    RoleDashboardPort,
    RoleIntakePort,
    ReplyCaptureStorePort,
    ReplyHandoffAcknowledgementStorePort,
    ReplyHandoffRecoveryStorePort,
    ReplyIntakeStorePort,
    ReplyHandoffDuePort,
    ReplyClassificationJobStorePort,
    ReplyClassificationDuePort,
    TriageThreadCommandStorePort,
    TriageInboxReadPort,
    SendingWebhookStore,
    SendingWebhookMaintenanceStore,
    SendingHistoryCursorStore,
    SendingMailHistoryStore,
    InboundObservationStorePort,
    SendingProviderStateRecoveryStore,
    StopEnrollmentPort,
    ResumeEnrollmentPort,
    ReassignEnrollmentPort,
    ResumeMailboxSendsPort,
    ProvisionalSendPort,
    Partial<SendingWebhookRecoveryStore>,
    SendingWebhookDeliveryHealthStore,
    OutboundEvidenceAcknowledgementPort,
    SendingOutboundEvidenceMaintenanceStore,
    SendingReplyStore,
    SendingFactStore,
    SendingReleaseDatabaseStore,
    SendingSyncDatabaseStore,
    SendingLaunchDatabaseStore,
    Partial<SendingDayAuthorizationDatabaseStore>,
    Partial<PendingSendingDayCommandsStore>,
    RoleSourcingActivationStore,
    SourcingEvaluationDeliveryStore,
    SourcingEvaluationReadStore,
    SourcingEvaluationStore,
    SourcingRecoveryStore,
    SourcingSearchReplacementStore,
    SourcingSearchStore,
    SourcingSearchWorkflowStore,
    SourcingSurfaceCommandStore,
    SourcingSurfaceReadStore,
    SourcingSurfaceWorkerStore,
    SourcingRunCommandStore,
    SourcingRunControlStore,
    SourcingRunProgressStore,
    SourcingRunReadStore,
    SourcingRunRoutesReadStore,
    SourcingRunReconciliationStore,
    SourcingRunRetryQuoteStore,
    StrategyAgentCommandStore,
    StrategyAgentProposalCommandStore,
    StrategyAgentStore,
    StrategyConversationReadStore,
    StrategyExpansionCommandStore,
    StrategyExpansionReadStore,
    StrategyExpansionWorkerStore,
    StrategyIndexedPreflightStore,
    StrategyFeedbackReviewCommandStore,
    StrategyFeedbackReviewReadStore,
    StrategyFeedbackReviewWorkerStore,
    StrategyCompatibilityReviewStore,
    StrategyExecutionReadinessStore,
    StrategyGenerationCommandStore,
    StrategyGenerationStore,
    StrategyGenerationRefinementStore,
    StrategyLocationRuleCoverageStore,
    SourcingRunHardExclusionStore,
    StrategyPoolProbeStore,
    StrategyReviewCommandStore,
    StrategyReadStore,
    StrategyRecoveryStore,
    EmployerFactsStore,
    EmployerFactsRecoveryStore,
    CompanyCohortStore,
    CompanyCohortPersonPoolStore,
    SourcingRunEmployerFactsReadStore,
    CandidateSignalsStore,
    CompanyEventsCommandStore,
    CompanyEventsReadStore,
    CompanyEventsIngestStore,
    SourcingEnrichmentRequestStore,
    SourcingEnrichmentStore,
    SourcingSignalProbeStore {
  readonly checkSchemaCompatibility: () => Promise<SchemaCompatibility>;
  readonly close: () => Promise<void>;
}

const idleTimeoutMilliseconds = 30_000;
const lockTimeoutMilliseconds = 2_000;
const runtimeFailureMessage = "The runtime database is unavailable.";

export class RuntimeDatabaseError extends Error {
  constructor() {
    super(runtimeFailureMessage);
    this.name = "RuntimeDatabaseError";
  }
}

function runtimeSettings(runtime: DatabaseRuntime) {
  if (runtime === "web-readiness" || runtime === "worker-readiness") {
    return {
      applicationName:
        runtime === "web-readiness"
          ? "provena_web_readiness"
          : "provena_workflows_readiness",
      connectionTimeout: 1_000,
      idleTransactionTimeout: 1_000,
      maximumConnections: 1,
      statementTimeout: 1_000,
      transactionMaxWait: 1_000,
      transactionTimeout: 1_000,
    };
  }

  return runtime === "web"
    ? {
        applicationName: "provena_web",
        connectionTimeout: 10_000,
        idleTransactionTimeout: 10_000,
        maximumConnections: 3,
        statementTimeout: 10_000,
        transactionMaxWait: 2_000,
        transactionTimeout: 10_000,
      }
    : {
        applicationName: "provena_workflows",
        connectionTimeout: 10_000,
        idleTransactionTimeout: 60_000,
        maximumConnections: 5,
        statementTimeout: 60_000,
        transactionMaxWait: 2_000,
        transactionTimeout: 60_000,
      };
}

function runtimeMinimumSchemaRevision(runtime: DatabaseRuntime): string {
  return runtime === "web" || runtime === "web-readiness"
    ? WEB_MIN_SCHEMA_REVISION
    : WORKER_MIN_SCHEMA_REVISION;
}

/** The exact node-postgres pool contract used by the Prisma adapter. */
export function createDatabasePoolConfig(
  connectionString: string,
  runtime: DatabaseRuntime,
): Readonly<PoolConfig> {
  const settings = runtimeSettings(runtime);
  const transport = verifiedPostgresConnection(connectionString);
  const poolConfig: PoolConfig = {
    allowExitOnIdle: true,
    application_name: settings.applicationName,
    ...transport,
    connectionTimeoutMillis: settings.connectionTimeout,
    idle_in_transaction_session_timeout: settings.idleTransactionTimeout,
    idleTimeoutMillis: idleTimeoutMilliseconds,
    keepAlive: true,
    max: settings.maximumConnections,
    min: 0,
    query_timeout: settings.statementTimeout,
    statement_timeout: settings.statementTimeout,
  };
  if (runtime === "web") poolConfig.lock_timeout = lockTimeoutMilliseconds;
  return Object.freeze(poolConfig);
}

function reportPoolError(callback: (() => void) | undefined): void {
  try {
    callback?.();
  } catch {
    // A reporting hook must not turn an idle connection failure into a crash.
  }
}

/**
 * Construct one server-runtime Prisma client backed by a deliberately small
 * node-postgres pool. Callers own the returned handle and must close it.
 */
export function createDatabase(
  connectionString: string,
  options: CreateDatabaseOptions,
): Database {
  const poolConfig = createDatabasePoolConfig(
    connectionString,
    options.runtime,
  );
  const settings = runtimeSettings(options.runtime);
  let client: GeneratedPrismaClient;
  const observedPool =
    options.readDiagnostics === undefined
      ? undefined
      : new ReadDiagnosticPool(poolConfig, options.readDiagnostics);
  try {
    const adapter = new PrismaPg(observedPool ?? poolConfig, {
      disposeExternalPool: true,
      onPoolError: () => reportPoolError(options.onError),
      schema: "app",
    });
    client = new PrismaClient({
      adapter,
      errorFormat: "minimal",
      transactionOptions: {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: settings.transactionMaxWait,
        timeout: settings.transactionTimeout,
      },
    });
  } catch (error) {
    if (options.readDiagnostics === undefined) throw new RuntimeDatabaseError();
    throw diagnoseReadFailure(
      error,
      options.readDiagnostics,
      "database_handle",
      "acquisition",
      performance.now(),
    );
  }

  reportReadDiagnostic(options.readDiagnostics, {
    operation: "database_handle",
    stage: "handle",
    outcome: "success",
    elapsedMs: 0,
  });
  let closed = false;
  let closing: Promise<void> | undefined;
  const executeMemberAccessQuery: MemberAccessQueryExecutor = (
    query,
    ...values
  ) => {
    if (options.readDiagnostics === undefined)
      return client.$queryRaw(query, ...values);
    // SQL identifiers are compiled source; values and raw query text never cross.
    const name = query[0]?.match(
      /^\s*select\s+private\.([a-z][a-z0-9_]*)\s*\(/u,
    )?.[1];
    return observedPool!.withOperation(name ?? "database_query", () =>
      observeRead(
        options.readDiagnostics,
        name ?? "database_query",
        "sql",
        () => client.$queryRaw(query, ...values),
      ),
    );
  };
  const publication = createCampaignPublicationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const heyReachExports = createHeyReachExportRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const campaignMembers = createCampaignMembersRepository(
    (read) =>
      client.$transaction(
        async (transaction) => {
          await transaction.$executeRaw`set transaction read only`;
          return read((query, ...values) =>
            transaction.$queryRaw(query, ...values),
          );
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      ),
    {
      exports: (execute) =>
        createHeyReachExportRepository(
          execute,
          () => new RuntimeDatabaseError(),
        ).loadExportHistory,
      enrichment: (execute) => createEnrichmentMemberFacetsRepository(execute),
      sending: (execute) => createSendingMemberFacetsRepository(execute),
      ...options.campaignMembersReaders,
    },
  );
  const memberAccess = createMemberAccessRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const memberAdministration = createMemberAdministrationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const candidatePipeline = createCandidatePipelineRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyBrainRead = createCompanyBrainReadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyBrainEdit = createCompanyBrainEditRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyBrainGeneration = createCompanyBrainGenerationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyBrainRefresh = createCompanyBrainRefreshRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyBrainOutbox = createCompanyBrainOutboxRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyBrainRecovery = createCompanyBrainRecoveryRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const campaignSequence = createCampaignSequenceRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const campaignCopyDraft = createCampaignCopyDraftRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const campaignCopyDraftState = createCampaignCopyDraftStateRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const campaignReview = createCampaignReviewRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const campaignSendingState = createCampaignSendingStateRepository(
    executeMemberAccessQuery,
  );
  const outreachSending = createOutreachSendingRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sendingConnection = createSendingConnectionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const mailboxSendingHealth = createMailboxSendingHealthRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const settingsSendingHealth = createSettingsSendingHealthRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const mailboxHealthEvaluation = createMailboxHealthEvaluationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleContactCounts = createRoleContactCountsRepository(
    executeMemberAccessQuery,
  );
  const roleDashboard = createRoleDashboardRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
    roleContactCounts,
  );
  const roleBrain = createRoleBrainRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleBrainDiff = createRoleBrainDiffRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleBrainGeneration = createRoleBrainGenerationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleBrainReview = createRoleBrainReviewRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const outbox = createOutboxRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const operatorAlerts = createOperatorAlertRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const enrichmentConnection = createEnrichmentConnectionRepository(
    executeMemberAccessQuery,
  );
  const enrichmentProbe = createEnrichmentDiscoveryProbeRepository(
    executeMemberAccessQuery,
  );
  const crustCapabilities = createCrustCapabilityRepository(
    executeMemberAccessQuery,
  );
  const enrichmentWork = createEnrichmentWorkRepository(
    executeMemberAccessQuery,
  );
  const enrichmentRecovery = createEnrichmentRecoveryRepository(
    executeMemberAccessQuery,
  );
  const enrichmentRetry = createRetryEnrichmentBatchRepository(
    executeMemberAccessQuery,
  );
  const contactInvalidation = createContactInvalidationRepository(
    executeMemberAccessQuery,
  );
  const providerEffects = createProviderEffectRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleIntake = createRoleIntakeRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sendingSync = createSendingSyncRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sendingRelease = createSendingReleaseRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sendingLaunch = createSendingLaunchRepository(executeMemberAccessQuery);
  const sendingDayAuthorization = createSendingDayAuthorizationRepository(
    executeMemberAccessQuery,
    options.campaignBodySanitizer ?? {
      sanitizeBody: () => ({ ok: false, refusals: [] }),
    },
  );
  const sendingDayControlRecovery = createSendingDayControlRecoveryRepository(
    executeMemberAccessQuery,
  );
  const pendingSendingDayCommands = createPendingSendingDayCommandsRepository(
    executeMemberAccessQuery,
  );
  const sendingWebhooks = createSendingWebhookRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sendingHistory = createSendingHistoryRepository(
    executeMemberAccessQuery,
    createSendingHistoryCandidateSource(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    ),
    () => new RuntimeDatabaseError(),
  );
  const sendingProviderState = createSendingProviderStateRepository(
    executeMemberAccessQuery,
  );
  const sendingWebhookState = createSendingWebhookStateRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sendingOutboundEvidence = createSendingOutboundEvidenceRepository(
    executeMemberAccessQuery,
  );
  const sendingProvisionalSends = createSendingProvisionalSendRepository(
    executeMemberAccessQuery,
  );
  const sendingReplies = createSendingReplyRepository(executeMemberAccessQuery);
  const triageIntake = createTriageIntakeRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const triageClassification = createTriageClassificationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const triageThreads = createTriageThreadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const triageReads = createTriageReadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const provisioning = createProvisioningRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyGenerationCommands = createStrategyGenerationCommandRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyGeneration = createStrategyGenerationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyGenerationRefinement =
    createStrategyGenerationRefinementRepository(executeMemberAccessQuery);
  const strategyAgent = createStrategyAgentRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyCompatibility = createStrategyCompatibilityRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyIndexedPreflight = createStrategyIndexedPreflightRepository(
    executeMemberAccessQuery,
  );
  const strategyPoolProbe = createStrategyPoolProbeRepository(
    executeMemberAccessQuery,
  );
  const strategyRetrievalBoundary = createStrategyRetrievalBoundaryRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingRunHardExclusions = createSourcingRunHardExclusionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const employerFacts = createEmployerFactsRepository(executeMemberAccessQuery);
  const companyCohorts = createCompanyCohortRepository(
    executeMemberAccessQuery,
  );
  const candidateSignals = createCandidateSignalsRepository(
    executeMemberAccessQuery,
  );
  const sourcingSignalProbes = createSourcingSignalProbeRepository(
    executeMemberAccessQuery,
  );
  const sourcingEnrichment = createSourcingEnrichmentRepository(
    executeMemberAccessQuery,
  );
  const employerFactsSummary = createSourcingRunEmployerFactsReadRepository(
    executeMemberAccessQuery,
  );
  const companyEvents = createCompanyEventsRepository(executeMemberAccessQuery);
  const companyEventsIngest = createCompanyEventsIngestRepository(
    executeMemberAccessQuery,
  );
  const strategyExecution = createStrategyExecutionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyReadiness = createStrategyReadinessRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyReview = createStrategyReviewRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyWorkspace = createStrategyWorkspaceRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyExpansion = createStrategyExpansionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const strategyFeedbackReview = createStrategyFeedbackReviewRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingRuns = createSourcingRunRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingRunRoutes = createSourcingRunRoutesRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingEvaluation = createSourcingEvaluationRepository(
    executeMemberAccessQuery,
  );
  const sourcingBatch = createSourcingBatchRepository(executeMemberAccessQuery);
  const sourcingSearch = createSourcingSearchRepository(
    executeMemberAccessQuery,
  );
  const sourcingSurface = createSourcingSurfaceRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
    options.readDiagnostics,
  );
  const sourcingEnrichmentRequest = createSourcingEnrichmentRequestRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const candidateImports = createCandidateImportRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const suppressionActor = options.suppressionActor;
  const companySuppression =
    suppressionActor === undefined
      ? null
      : createCompanySuppressionRepository(
          executeMemberAccessQuery,
          () => new RuntimeDatabaseError(),
          suppressionActor,
        );
  const enrollmentControls = createEnrollmentControlRepository(
    executeMemberAccessQuery,
  );
  const stopEnrollment = createStopEnrollmentRepository(
    executeMemberAccessQuery,
  );
  const resumeEnrollment = createResumeEnrollmentRepository(
    executeMemberAccessQuery,
  );
  const reassignEnrollment = createReassignEnrollmentRepository(
    executeMemberAccessQuery,
  );
  const resumeMailboxSends = createResumeMailboxSendsRepository(
    executeMemberAccessQuery,
  );

  const companyOverview =
    suppressionActor === undefined
      ? null
      : createCompanyOverviewRepository(
          executeMemberAccessQuery,
          () => new RuntimeDatabaseError(),
          suppressionActor,
        );

  function requireCompanyOverview(): CompanyOverviewPort {
    if (closed || options.runtime !== "web" || companyOverview === null) {
      throw new RuntimeDatabaseError();
    }
    return companyOverview;
  }

  function requireCompanySuppression(): CompanySuppressionPort {
    if (closed || options.runtime !== "web" || companySuppression === null) {
      throw new RuntimeDatabaseError();
    }
    return companySuppression;
  }
  const database = Object.freeze({
    bindsPreparedRequestHash: true as const,
    stopEnrollment: async (
      ...arguments_: Parameters<StopEnrollmentPort["stopEnrollment"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return stopEnrollment.stopEnrollment(...arguments_);
    },
    resumeEnrollment: async (
      ...arguments_: Parameters<ResumeEnrollmentPort["resumeEnrollment"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return resumeEnrollment.resumeEnrollment(...arguments_);
    },
    reassignEnrollment: async (
      ...arguments_: Parameters<ReassignEnrollmentPort["reassignEnrollment"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return reassignEnrollment.reassignEnrollment(...arguments_);
    },
    resumeMailboxSends: async (
      ...arguments_: Parameters<ResumeMailboxSendsPort["resumeMailboxSends"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return resumeMailboxSends.resumeMailboxSends(...arguments_);
    },
    claimEnrollmentControl: async (
      ...arguments_: Parameters<
        EnrollmentControlStore["claimEnrollmentControl"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrollmentControls.claimEnrollmentControl(...arguments_);
    },
    listEnrollmentControlRecovery: async (
      ...arguments_: Parameters<
        EnrollmentControlStore["listEnrollmentControlRecovery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrollmentControls.listEnrollmentControlRecovery(...arguments_);
    },
    listEnrollmentControlOperatorAttention: async (
      ...arguments_: Parameters<
        EnrollmentControlStore["listEnrollmentControlOperatorAttention"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrollmentControls.listEnrollmentControlOperatorAttention(
        ...arguments_,
      );
    },
    markEnrollmentControlDispatched: async (
      ...arguments_: Parameters<
        EnrollmentControlStore["markEnrollmentControlDispatched"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrollmentControls.markEnrollmentControlDispatched(...arguments_);
    },
    releaseEnrollmentControlClaim: async (
      ...arguments_: Parameters<
        EnrollmentControlStore["releaseEnrollmentControlClaim"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrollmentControls.releaseEnrollmentControlClaim(...arguments_);
    },
    recordEnrollmentControlFailure: async (
      ...arguments_: Parameters<
        EnrollmentControlStore["recordEnrollmentControlFailure"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrollmentControls.recordEnrollmentControlFailure(...arguments_);
    },
    settleEnrollmentControl: async (
      ...arguments_: Parameters<
        EnrollmentControlStore["settleEnrollmentControl"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrollmentControls.settleEnrollmentControl(...arguments_);
    },
    approve: async (
      ...arguments_: Parameters<StrategyReviewCommandStore["approve"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyReview.approve(...arguments_);
    },
    claimStrategyAgentTurn: async (
      ...arguments_: Parameters<StrategyAgentStore["claimStrategyAgentTurn"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.claimStrategyAgentTurn(...arguments_);
    },
    claimStrategyGeneration: async (
      ...arguments_: Parameters<
        StrategyGenerationStore["claimStrategyGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyGeneration.claimStrategyGeneration(...arguments_);
    },
    completeStrategyGeneration: async (
      ...arguments_: Parameters<
        StrategyGenerationStore["completeStrategyGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyGeneration.completeStrategyGeneration(...arguments_);
    },
    loadStrategyGenerationRefinement: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.loadStrategyGenerationRefinement(
        input,
      );
    },
    recordStrategyGenerationCandidate: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.recordStrategyGenerationCandidate(
        input,
      );
    },
    advanceStrategyGenerationRefinement: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.advanceStrategyGenerationRefinement(
        input,
      );
    },
    loadStrategyGenerationCandidate: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.loadStrategyGenerationCandidate(
        input,
      );
    },
    supersedeStrategyGenerationCandidates: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.supersedeStrategyGenerationCandidates(
        input,
      );
    },
    admitStrategyCandidatePoolProbe: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.admitStrategyCandidatePoolProbe(
        input,
      );
    },
    loadStrategyCandidatePoolEvidence: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.loadStrategyCandidatePoolEvidence(
        input,
      );
    },
    recordStrategyGenerationRoutePools: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.recordStrategyGenerationRoutePools(
        input,
      );
    },
    failStrategyGenerationAfterRefusals: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyGenerationRefinement.failStrategyGenerationAfterRefusals(
        input,
      );
    },
    completeStrategyAgentTurn: async (
      ...arguments_: Parameters<StrategyAgentStore["completeStrategyAgentTurn"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.completeStrategyAgentTurn(...arguments_);
    },
    settleStrategyExpansion: async (
      ...arguments_: Parameters<
        StrategyExpansionWorkerStore["settleStrategyExpansion"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyExpansion.settleStrategyExpansion(...arguments_);
    },
    settleStrategyFeedbackReview: async (
      ...arguments_: Parameters<
        StrategyFeedbackReviewWorkerStore["settleStrategyFeedbackReview"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyFeedbackReview.settleStrategyFeedbackReview(...arguments_);
    },
    deadLetterStrategyExpansion: async (
      ...arguments_: Parameters<
        StrategyExpansionWorkerStore["deadLetterStrategyExpansion"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyExpansion.deadLetterStrategyExpansion(...arguments_);
    },
    deadLetterStrategyFeedbackReview: async (
      ...arguments_: Parameters<
        StrategyFeedbackReviewWorkerStore["deadLetterStrategyFeedbackReview"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyFeedbackReview.deadLetterStrategyFeedbackReview(
        ...arguments_,
      );
    },
    confirm: async (
      ...arguments_: Parameters<StrategyAgentProposalCommandStore["confirm"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.confirm(...arguments_);
    },
    confirmStrategyExpansion: async (
      ...arguments_: Parameters<
        StrategyExpansionCommandStore["confirmStrategyExpansion"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyExpansion.confirmStrategyExpansion(...arguments_);
    },
    acceptStrategyFeedbackReview: async (
      ...arguments_: Parameters<
        StrategyFeedbackReviewCommandStore["acceptStrategyFeedbackReview"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyFeedbackReview.acceptStrategyFeedbackReview(...arguments_);
    },
    claimStrategyExpansion: async (
      ...arguments_: Parameters<
        StrategyExpansionWorkerStore["claimStrategyExpansion"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyExpansion.claimStrategyExpansion(...arguments_);
    },
    claimStrategyFeedbackReview: async (
      ...arguments_: Parameters<
        StrategyFeedbackReviewWorkerStore["claimStrategyFeedbackReview"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyFeedbackReview.claimStrategyFeedbackReview(...arguments_);
    },
    deadLetterStrategyGeneration: async (
      ...arguments_: Parameters<
        StrategyGenerationStore["deadLetterStrategyGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyGeneration.deadLetterStrategyGeneration(...arguments_);
    },
    deadLetterStrategyAgentTurn: async (
      ...arguments_: Parameters<
        StrategyAgentStore["deadLetterStrategyAgentTurn"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.deadLetterStrategyAgentTurn(...arguments_);
    },
    enqueueDueCompanyBrainRefreshes: async (
      ...arguments_: Parameters<
        CompanyBrainRefreshPort["enqueueDueCompanyBrainRefreshes"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainRefresh.enqueueDueCompanyBrainRefreshes(...arguments_);
    },
    failStrategyGeneration: async (
      ...arguments_: Parameters<
        StrategyGenerationStore["failStrategyGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyGeneration.failStrategyGeneration(...arguments_);
    },
    failStrategyAgentTurn: async (
      ...arguments_: Parameters<StrategyAgentStore["failStrategyAgentTurn"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.failStrategyAgentTurn(...arguments_);
    },
    editCompanyBrain: async (
      ...arguments_: Parameters<CompanyBrainEditPort["editCompanyBrain"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyBrainEdit.editCompanyBrain(...arguments_);
    },
    claimCompanyBrainGeneration: async (
      ...arguments_: Parameters<
        CompanyBrainGenerationPort["claimCompanyBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainGeneration.claimCompanyBrainGeneration(...arguments_);
    },
    claimCompanyBrainOutboxEvents: async (
      ...arguments_: Parameters<
        CompanyBrainOutboxDispatchPort["claimCompanyBrainOutboxEvents"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainOutbox.claimCompanyBrainOutboxEvents(...arguments_);
    },
    loadCompanyBrain: async (
      ...arguments_: Parameters<CompanyBrainReadPort["loadCompanyBrain"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyBrainRead.loadCompanyBrain(...arguments_);
    },
    loadConversation: async (
      ...arguments_: Parameters<
        StrategyConversationReadStore["loadConversation"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.loadConversation(...arguments_);
    },
    loadStrategyAgentInput: async (
      ...arguments_: Parameters<StrategyAgentStore["loadStrategyAgentInput"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.loadStrategyAgentInput(...arguments_);
    },
    requestCompanyBrainRefresh: async (
      ...arguments_: Parameters<
        CompanyBrainRefreshPort["requestCompanyBrainRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainRefresh.requestCompanyBrainRefresh(...arguments_);
    },
    loadCompanyIdentity: async (
      ...arguments_: Parameters<CompanyBrainReadPort["loadCompanyIdentity"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyBrainRead.loadCompanyIdentity(...arguments_);
    },
    loadCompanyRoles: async (
      ...arguments_: Parameters<CompanyBrainReadPort["loadCompanyRoles"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyBrainRead.loadCompanyRoles(...arguments_);
    },
    applyRoleBrainDiff: async (
      ...arguments_: Parameters<RoleBrainDiffPort["applyRoleBrainDiff"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainDiff.applyRoleBrainDiff(...arguments_);
    },
    approveRoleBrain: async (
      ...arguments_: Parameters<RoleBrainReviewPort["approveRoleBrain"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainReview.approveRoleBrain(...arguments_);
    },
    claim: async (...arguments_: Parameters<OutboxDispatchPort["claim"]>) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outbox.claim(...arguments_);
    },
    // The provider-effect store keeps its own member names because the port's
    // `claim` shares a name with the outbox dispatch claim above;
    // `providerIdempotencyFor(database)` presents them as the port.
    loadEnrichmentConnectionSummary: async (
      ...arguments_: Parameters<
        EnrichmentConnectionReadPort["loadEnrichmentConnectionSummary"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return enrichmentConnection.loadEnrichmentConnectionSummary(
        ...arguments_,
      );
    },
    loadCrustCapabilitySummary: async (
      ...arguments_: Parameters<
        CrustCapabilityReadPort["loadCrustCapabilitySummary"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return crustCapabilities.loadCrustCapabilitySummary(...arguments_);
    },
    reserveCrustCapabilityProbe: async (
      ...arguments_: Parameters<
        CrustCapabilityDiscoveryProbePort["reserveCrustCapabilityProbe"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return crustCapabilities.reserveCrustCapabilityProbe(...arguments_);
    },
    settleCrustCapabilityProbe: async (
      ...arguments_: Parameters<
        CrustCapabilityDiscoveryProbePort["settleCrustCapabilityProbe"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return crustCapabilities.settleCrustCapabilityProbe(...arguments_);
    },
    reserveEnrichmentDiscoveryProbe: async (
      ...arguments_: Parameters<
        EnrichmentDiscoveryProbePort["reserveEnrichmentDiscoveryProbe"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentProbe.reserveEnrichmentDiscoveryProbe(...arguments_);
    },
    settleEnrichmentDiscoveryProbe: async (
      ...arguments_: Parameters<
        EnrichmentDiscoveryProbePort["settleEnrichmentDiscoveryProbe"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentProbe.settleEnrichmentDiscoveryProbe(...arguments_);
    },
    latchEnrichmentDiscoveryBilling: async (
      ...arguments_: Parameters<
        EnrichmentDiscoveryProbePort["latchEnrichmentDiscoveryBilling"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentProbe.latchEnrichmentDiscoveryBilling(...arguments_);
    },
    registerEnrichmentWork: async (
      ...arguments_: Parameters<EnrichmentWorkPort["registerEnrichmentWork"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentWork.registerEnrichmentWork(...arguments_);
    },
    claimEnrichmentAttempt: async (
      ...arguments_: Parameters<EnrichmentWorkPort["claimEnrichmentAttempt"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentWork.claimEnrichmentAttempt(...arguments_);
    },
    completeEnrichmentAttempt: async (
      ...arguments_: Parameters<EnrichmentWorkPort["completeEnrichmentAttempt"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentWork.completeEnrichmentAttempt(...arguments_);
    },
    failEnrichmentAttempt: async (
      ...arguments_: Parameters<EnrichmentWorkPort["failEnrichmentAttempt"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentWork.failEnrichmentAttempt(...arguments_);
    },
    failUnadmittedEnrichmentWork: async (
      ...arguments_: Parameters<
        EnrichmentWorkPort["failUnadmittedEnrichmentWork"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentWork.failUnadmittedEnrichmentWork(...arguments_);
    },
    haltEnrichmentBatch: async (
      ...arguments_: Parameters<EnrichmentWorkPort["haltEnrichmentBatch"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentWork.haltEnrichmentBatch(...arguments_);
    },
    currentEnrichmentPolicy: async (
      ...arguments_: Parameters<EnrichmentWorkPort["currentEnrichmentPolicy"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentWork.currentEnrichmentPolicy(...arguments_);
    },
    invalidateContactMethodForBounce: async (
      ...arguments_: Parameters<
        ContactInvalidationStore["invalidateContactMethodForBounce"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contactInvalidation.invalidateContactMethodForBounce(
        ...arguments_,
      );
    },
    reserveEnrichmentDelivery: async (
      ...arguments_: Parameters<
        EnrichmentRecoveryPort["reserveEnrichmentDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentRecovery.reserveEnrichmentDelivery(...arguments_);
    },
    acknowledgeEnrichmentDelivery: async (
      ...arguments_: Parameters<
        EnrichmentRecoveryPort["acknowledgeEnrichmentDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentRecovery.acknowledgeEnrichmentDelivery(...arguments_);
    },
    recoverEnrichmentWork: async (
      ...arguments_: Parameters<EnrichmentRecoveryPort["recoverEnrichmentWork"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentRecovery.recoverEnrichmentWork(...arguments_);
    },
    loadEnrichmentIntent: async (
      ...arguments_: Parameters<
        EnrichmentIntentReadPort["loadEnrichmentIntent"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentRecovery.loadEnrichmentIntent(...arguments_);
    },
    listEnrichmentWork: async (
      ...arguments_: Parameters<EnrichmentIntentReadPort["listEnrichmentWork"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return enrichmentRecovery.listEnrichmentWork(...arguments_);
    },
    retryEnrichmentBatch: async (
      ...arguments_: Parameters<
        RetryEnrichmentBatchPort["retryEnrichmentBatch"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return enrichmentRetry.retryEnrichmentBatch(...arguments_);
    },
    claimProviderEffect: async (
      ...arguments_: Parameters<ProviderIdempotencyPort["claim"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return providerEffects.claimProviderEffect(...arguments_);
    },
    claimCampaignCopyDraft: async (
      ...arguments_: Parameters<CampaignCopyDraftPort["claimCampaignCopyDraft"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return campaignCopyDraft.claimCampaignCopyDraft(...arguments_);
    },
    completeCampaignCopyDraft: async (
      ...arguments_: Parameters<
        CampaignCopyDraftPort["completeCampaignCopyDraft"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return campaignCopyDraft.completeCampaignCopyDraft(...arguments_);
    },
    failCampaignCopyDraft: async (
      ...arguments_: Parameters<CampaignCopyDraftPort["failCampaignCopyDraft"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return campaignCopyDraft.failCampaignCopyDraft(...arguments_);
    },
    deadLetterCampaignCopyDraft: async (
      ...arguments_: Parameters<
        CampaignCopyDraftPort["deadLetterCampaignCopyDraft"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return campaignCopyDraft.deadLetterCampaignCopyDraft(...arguments_);
    },
    claimRoleBrainGeneration: async (
      ...arguments_: Parameters<
        RoleBrainGenerationPort["claimRoleBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleBrainGeneration.claimRoleBrainGeneration(...arguments_);
    },
    claimRoleBrainDiff: async (
      ...arguments_: Parameters<RoleBrainDiffPort["claimRoleBrainDiff"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleBrainDiff.claimRoleBrainDiff(...arguments_);
    },
    completeProviderEffect: async (
      ...arguments_: Parameters<ProviderIdempotencyPort["complete"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return providerEffects.completeProviderEffect(...arguments_);
    },
    completeRoleBrainDiff: async (
      ...arguments_: Parameters<RoleBrainDiffPort["completeRoleBrainDiff"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleBrainDiff.completeRoleBrainDiff(...arguments_);
    },
    completeCompanyBrainGeneration: async (
      ...arguments_: Parameters<
        CompanyBrainGenerationPort["completeCompanyBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainGeneration.completeCompanyBrainGeneration(
        ...arguments_,
      );
    },
    completeRoleBrainGeneration: async (
      ...arguments_: Parameters<
        RoleBrainGenerationPort["completeRoleBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleBrainGeneration.completeRoleBrainGeneration(...arguments_);
    },
    loadCompanyOverview: async (
      ...arguments_: Parameters<CompanyOverviewPort["loadCompanyOverview"]>
    ) => requireCompanyOverview().loadCompanyOverview(...arguments_),
    loadCompanySendingInfrastructure: async (
      ...arguments_: Parameters<
        CompanyOverviewPort["loadCompanySendingInfrastructure"]
      >
    ) =>
      requireCompanyOverview().loadCompanySendingInfrastructure(...arguments_),
    loadCompanySuppressionList: async (
      ...arguments_: Parameters<
        CompanyOverviewPort["loadCompanySuppressionList"]
      >
    ) => requireCompanyOverview().loadCompanySuppressionList(...arguments_),
    applyCompanySuppression: async (
      ...arguments_: Parameters<
        CompanySuppressionPort["applyCompanySuppression"]
      >
    ) => requireCompanySuppression().applyCompanySuppression(...arguments_),
    findActiveCompanySuppressions: async (
      ...arguments_: Parameters<
        CompanySuppressionPort["findActiveCompanySuppressions"]
      >
    ) =>
      requireCompanySuppression().findActiveCompanySuppressions(...arguments_),
    revokeCompanySuppression: async (
      ...arguments_: Parameters<
        CompanySuppressionPort["revokeCompanySuppression"]
      >
    ) => requireCompanySuppression().revokeCompanySuppression(...arguments_),
    addAllowlistMember: async (
      ...arguments_: Parameters<MemberAdministrationPort["addAllowlistMember"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return memberAdministration.addAllowlistMember(...arguments_);
    },
    addRoleSendingMailbox: async (
      ...arguments_: Parameters<OutreachSendingPort["addRoleSendingMailbox"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return outreachSending.addRoleSendingMailbox(...arguments_);
    },
    retireRoleSending: async (
      ...arguments_: Parameters<OutreachSendingPort["retireRoleSending"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return outreachSending.retireRoleSending(...arguments_);
    },
    updateSendingInboxIdentity: async (
      ...arguments_: Parameters<
        OutreachSendingPort["updateSendingInboxIdentity"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return outreachSending.updateSendingInboxIdentity(...arguments_);
    },
    bindAuthenticatedMember: async (
      ...arguments_: Parameters<MemberAccessPort["bindAuthenticatedMember"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return memberAccess.bindAuthenticatedMember(...arguments_);
    },
    checkSendingDomainAvailability: async (
      ...arguments_: Parameters<
        OutreachSendingPort["checkSendingDomainAvailability"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return outreachSending.checkSendingDomainAvailability(...arguments_);
    },
    hasInstantlyWebhookConnection: async (
      ...arguments_: Parameters<
        SendingWebhookStore["hasInstantlyWebhookConnection"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.hasInstantlyWebhookConnection(...arguments_);
    },
    admitEmailRead: async (
      ...arguments_: Parameters<SendingHistoryCursorStore["admitEmailRead"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingHistory.admitEmailRead(...arguments_);
    },
    claimNext: async (
      ...arguments_: Parameters<SendingHistoryCursorStore["claimNext"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingHistory.claimNext(...arguments_);
    },
    settle: async (
      ...arguments_: Parameters<SendingHistoryCursorStore["settle"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingHistory.settle(...arguments_);
    },
    commitPage: async (
      ...arguments_: Parameters<SendingMailHistoryStore["commitPage"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingHistory.commitPage(...arguments_);
    },
    recordInboundObservation: async (
      ...arguments_: Parameters<
        InboundObservationStorePort["recordInboundObservation"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingHistory.recordInboundObservation(...arguments_);
    },
    reconcileSequenceCompletions: async (
      ...arguments_: Parameters<
        SendingProviderStateRecoveryStore["reconcileSequenceCompletions"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingProviderState.reconcileSequenceCompletions(...arguments_);
    },
    listProviderCampaignRecoveryCandidates: async (
      ...arguments_: Parameters<
        SendingProviderStateRecoveryStore["listProviderCampaignRecoveryCandidates"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingProviderState.listProviderCampaignRecoveryCandidates(
        ...arguments_,
      );
    },
    recordProviderCampaignRecovery: async (
      ...arguments_: Parameters<
        SendingProviderStateRecoveryStore["recordProviderCampaignRecovery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingProviderState.recordProviderCampaignRecovery(...arguments_);
    },
    listSuppressedLeadRecoveryCandidates: async (
      ...arguments_: Parameters<
        SendingProviderStateRecoveryStore["listSuppressedLeadRecoveryCandidates"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingProviderState.listSuppressedLeadRecoveryCandidates(
        ...arguments_,
      );
    },
    recordSuppressedLeadRecovery: async (
      ...arguments_: Parameters<
        SendingProviderStateRecoveryStore["recordSuppressedLeadRecovery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingProviderState.recordSuppressedLeadRecovery(...arguments_);
    },
    listConnections: async (
      ...arguments_: Parameters<SendingWebhookRecoveryStore["listConnections"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingWebhookState.listConnections(...arguments_);
    },
    completeResume: async (
      ...arguments_: Parameters<SendingWebhookRecoveryStore["completeResume"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingWebhookState.completeResume(...arguments_);
    },
    adopt: async (
      ...arguments_: Parameters<SendingWebhookSubscriptionStore["adopt"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingWebhookState.adopt(...arguments_);
    },
    load: async (
      ...arguments_: Parameters<SendingWebhookSubscriptionStore["load"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingWebhookState.load(...arguments_);
    },
    refreshLifecycle: async (
      ...arguments_: Parameters<
        SendingWebhookSubscriptionStore["refreshLifecycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingWebhookState.refreshLifecycle(...arguments_);
    },
    mergeDeliveryLag: async (
      ...arguments_: Parameters<
        SendingWebhookDeliveryHealthStore["mergeDeliveryLag"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingWebhookState.mergeDeliveryLag(...arguments_);
    },
    acknowledgeEvidence: async (
      ...arguments_: Parameters<
        OutboundEvidenceAcknowledgementPort["acknowledgeEvidence"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingOutboundEvidence.acknowledgeEvidence(...arguments_);
    },
    listRelevant: async (
      ...arguments_: Parameters<ProvisionalSendPort["listRelevant"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingProvisionalSends.listRelevant(...arguments_);
    },
    redactExpiredSendingOutboundEvidence: async (
      ...arguments_: Parameters<
        SendingOutboundEvidenceMaintenanceStore["redactExpiredSendingOutboundEvidence"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingOutboundEvidence.redactExpiredSendingOutboundEvidence(
        ...arguments_,
      );
    },
    acceptInstantlyWebhook: async (
      ...arguments_: Parameters<SendingWebhookStore["acceptInstantlyWebhook"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.acceptInstantlyWebhook(...arguments_);
    },
    claimSendingWebhooks: async (
      ...arguments_: Parameters<SendingWebhookStore["claimSendingWebhooks"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.claimSendingWebhooks(...arguments_);
    },
    redactExpiredSendingWebhookPayloads: async (
      ...arguments_: Parameters<
        SendingWebhookMaintenanceStore["redactExpiredSendingWebhookPayloads"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.redactExpiredSendingWebhookPayloads(...arguments_);
    },
    findSendingEnrollment: async (
      ...arguments_: Parameters<SendingWebhookStore["findSendingEnrollment"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.findSendingEnrollment(...arguments_);
    },
    recordSendingObservation: async (
      ...arguments_: Parameters<SendingWebhookStore["recordSendingObservation"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.recordSendingObservation(...arguments_);
    },
    recordHardBounceEvidence: async (
      ...arguments_: Parameters<SendingWebhookStore["recordHardBounceEvidence"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.recordHardBounceEvidence(...arguments_);
    },
    markSendingObservationApplied: async (
      ...arguments_: Parameters<
        SendingWebhookStore["markSendingObservationApplied"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.markSendingObservationApplied(...arguments_);
    },
    finalizeSendingWebhook: async (
      ...arguments_: Parameters<SendingWebhookStore["finalizeSendingWebhook"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.finalizeSendingWebhook(...arguments_);
    },
    recordSendingWebhookFailure: async (
      ...arguments_: Parameters<
        SendingWebhookStore["recordSendingWebhookFailure"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.recordSendingWebhookFailure(...arguments_);
    },
    ensureConversation: async (
      ...arguments_: Parameters<ReplyCaptureStorePort["ensureConversation"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingReplies.ensureConversation(...arguments_);
    },
    bindConversationThread: async (
      ...arguments_: Parameters<ReplyCaptureStorePort["bindConversationThread"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingReplies.bindConversationThread(...arguments_);
    },
    recordReply: async (
      ...arguments_: Parameters<ReplyCaptureStorePort["recordReply"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingReplies.recordReply(...arguments_);
    },
    recordUnattributedInbound: async (
      ...arguments_: Parameters<SendingReplyStore["recordUnattributedInbound"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingReplies.recordUnattributedInbound(...arguments_);
    },
    acknowledge: async (
      ...arguments_: Parameters<
        ReplyHandoffAcknowledgementStorePort["acknowledge"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingReplies.acknowledge(...arguments_);
    },
    recoverDue: async (
      ...arguments_: Parameters<ReplyHandoffRecoveryStorePort["recoverDue"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingReplies.recoverDue(...arguments_);
    },
    backfill: async (
      ...arguments_: Parameters<ReplyHandoffRecoveryStorePort["backfill"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingReplies.backfill(...arguments_);
    },
    acceptReplyHandoff: async (
      ...arguments_: Parameters<ReplyIntakeStorePort["acceptReplyHandoff"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageIntake.acceptReplyHandoff(...arguments_);
    },
    listReplyHandoffsDueForTriage: async (
      ...arguments_: Parameters<
        ReplyHandoffDuePort["listReplyHandoffsDueForTriage"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageIntake.listReplyHandoffsDueForTriage(...arguments_);
    },
    // A Member's "Classify again" is a web command and content arrival is the
    // worker's, so each runtime may make only its own kind of request.
    requestReplyClassification: async (
      ...arguments_: Parameters<
        ReplyClassificationJobStorePort["requestReplyClassification"]
      >
    ) => {
      const runtime = arguments_[0].triggerKind === "retry" ? "web" : "worker";
      if (closed || options.runtime !== runtime)
        throw new RuntimeDatabaseError();
      return triageClassification.requestReplyClassification(...arguments_);
    },
    claimReplyClassification: async (
      ...arguments_: Parameters<
        ReplyClassificationJobStorePort["claimReplyClassification"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageClassification.claimReplyClassification(...arguments_);
    },
    completeReplyClassification: async (
      ...arguments_: Parameters<
        ReplyClassificationJobStorePort["completeReplyClassification"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageClassification.completeReplyClassification(...arguments_);
    },
    failReplyClassification: async (
      ...arguments_: Parameters<
        ReplyClassificationJobStorePort["failReplyClassification"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageClassification.failReplyClassification(...arguments_);
    },
    deadLetterReplyClassification: async (
      ...arguments_: Parameters<
        ReplyClassificationJobStorePort["deadLetterReplyClassification"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageClassification.deadLetterReplyClassification(...arguments_);
    },
    listRepliesDueForClassification: async (
      ...arguments_: Parameters<
        ReplyClassificationDuePort["listRepliesDueForClassification"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageClassification.listRepliesDueForClassification(
        ...arguments_,
      );
    },
    openTriageThread: async (
      ...arguments_: Parameters<
        TriageThreadCommandStorePort["openTriageThread"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageThreads.openTriageThread(...arguments_);
    },
    relabelTriageThread: async (
      ...arguments_: Parameters<
        TriageThreadCommandStorePort["relabelTriageThread"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageThreads.relabelTriageThread(...arguments_);
    },
    annotateReplyLabelEvent: async (
      ...arguments_: Parameters<
        TriageThreadCommandStorePort["annotateReplyLabelEvent"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageThreads.annotateReplyLabelEvent(...arguments_);
    },
    tagTriageThread: async (
      ...arguments_: Parameters<TriageThreadCommandStorePort["tagTriageThread"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageThreads.tagTriageThread(...arguments_);
    },
    loadTriageInbox: async (
      ...arguments_: Parameters<TriageInboxReadPort["loadTriageInbox"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageReads.loadTriageInbox(...arguments_);
    },
    loadTriageCounts: async (
      ...arguments_: Parameters<TriageInboxReadPort["loadTriageCounts"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageReads.loadTriageCounts(...arguments_);
    },
    loadTriageBadge: async (
      ...arguments_: Parameters<TriageInboxReadPort["loadTriageBadge"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageReads.loadTriageBadge(...arguments_);
    },
    loadTriageThread: async (
      ...arguments_: Parameters<TriageInboxReadPort["loadTriageThread"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageReads.loadTriageThread(...arguments_);
    },
    loadSendSnapshot: async (
      ...arguments_: Parameters<SendingFactStore["loadSendSnapshot"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.loadSendSnapshot(...arguments_);
    },
    loadCompletionSnapshot: async (
      ...arguments_: Parameters<SendingFactStore["loadCompletionSnapshot"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.loadCompletionSnapshot(...arguments_);
    },
    markObservationApplied: async (
      ...arguments_: Parameters<SendingFactStore["markObservationApplied"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.markObservationApplied(...arguments_);
    },
    recordSendConfirmed: async (
      ...arguments_: Parameters<SendingFactStore["recordSendConfirmed"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.recordSendConfirmed(...arguments_);
    },
    recordSequenceCompleted: async (
      ...arguments_: Parameters<SendingFactStore["recordSequenceCompleted"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.recordSequenceCompleted(...arguments_);
    },
    settleAttribution: async (
      ...arguments_: Parameters<SendingFactStore["settleAttribution"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sendingWebhooks.settleAttribution(...arguments_);
    },
    checkSchemaCompatibility: async (): Promise<SchemaCompatibility> => {
      if (closed) throw new RuntimeDatabaseError();
      try {
        const rows = await client.$queryRaw<
          readonly {
            readonly currentRevision: string | null;
            readonly minimumRuntimeRevision: string | null;
          }[]
        >`select current_revision as "currentRevision", minimum_runtime_revision as "minimumRuntimeRevision" from private.current_schema_state()`;
        if (
          !Array.isArray(rows) ||
          rows.length !== 1 ||
          (typeof rows[0]?.currentRevision !== "string" &&
            rows[0]?.currentRevision !== null) ||
          (typeof rows[0]?.minimumRuntimeRevision !== "string" &&
            rows[0]?.minimumRuntimeRevision !== null)
        ) {
          throw new RuntimeDatabaseError();
        }
        return evaluateSchemaCompatibility(
          rows[0],
          runtimeMinimumSchemaRevision(options.runtime),
        );
      } catch {
        throw new RuntimeDatabaseError();
      }
    },
    close: async (): Promise<void> => {
      if (closing !== undefined) return closing;
      closed = true;
      closing = client.$disconnect().catch(() => {
        throw new RuntimeDatabaseError();
      });
      return closing;
    },
    createDraftRole: async (
      ...arguments_: Parameters<RoleIntakePort["createDraftRole"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleIntake.createDraftRole(...arguments_);
    },
    preflightDraftRole: async (
      ...arguments_: Parameters<RoleIntakePort["preflightDraftRole"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleIntake.preflightDraftRole(...arguments_);
    },
    findActiveMember: async (
      ...arguments_: Parameters<MemberAccessPort["findActiveMember"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return memberAccess.findActiveMember(...arguments_);
    },
    launchCampaign: async (
      ...arguments_: Parameters<OutreachSendingPort["launchCampaign"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return outreachSending.launchCampaign(...arguments_);
    },
    listActiveMembers: async (
      ...arguments_: Parameters<MemberAdministrationPort["listActiveMembers"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return memberAdministration.listActiveMembers(...arguments_);
    },
    admit: async () => Object.freeze({ outcome: "unavailable" as const }),
    admitSendingReleaseEffect: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.admitSendingReleaseEffect(...arguments_);
    },
    listReleaseCampaigns: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.listReleaseCampaigns(...arguments_);
    },
    listOpenReleaseBatches: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.listOpenReleaseBatches(...arguments_);
    },
    loadReleaseBatch: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.loadReleaseBatch(...arguments_);
    },
    loadReleaseOpening: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.loadReleaseOpening(...arguments_);
    },
    checkReleaseSafety: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.checkReleaseSafety(...arguments_);
    },
    releaseMembers: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.releaseMembers(...arguments_);
    },
    requestReleaseDayAuthorization: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.requestReleaseDayAuthorization(...arguments_);
    },
    enqueueLeadsAddControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.enqueueLeadsAddControl(...arguments_);
    },
    claimLeadsAddControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.claimLeadsAddControl(...arguments_);
    },
    recoverPreDispatchLeadsAddControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.recoverPreDispatchLeadsAddControl(...arguments_);
    },
    markLeadsAddDispatched: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.markLeadsAddDispatched(...arguments_);
    },
    settleLeadsAddControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.settleLeadsAddControl(...arguments_);
    },
    retryLeadsAddControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.retryLeadsAddControl(...arguments_);
    },
    settleNotDispatchedLeadsAdd: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.settleNotDispatchedLeadsAdd(...arguments_);
    },
    settleTerminalLeadsAddFailure: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.settleTerminalLeadsAddFailure(...arguments_);
    },
    settleLeadsAddBatch: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.settleLeadsAddBatch(...arguments_);
    },
    settlePendingEnrollments: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingRelease.settlePendingEnrollments(...arguments_);
    },
    // The warm-up sync's store, reachable from the worker runtime only;
    // `sendingSyncStoreFor(database)` presents these members as the port.
    listMailboxesForSync: async (
      ...arguments_: Parameters<SendingSyncStore["listMailboxesForSync"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingSync.listMailboxesForSync(...arguments_);
    },
    loadSendingLaunchEvent: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.loadSendingLaunchEvent(...arguments_);
    },
    loadSendingLaunch: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.loadSendingLaunch(...arguments_);
    },
    recordSendingLaunchSerialization: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.recordSendingLaunchSerialization(...arguments_);
    },
    claimSendingLaunchControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.claimSendingLaunchControl(...arguments_);
    },
    recheckSendingLaunchControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.recheckSendingLaunchControl(...arguments_);
    },
    settleSendingLaunchControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.settleSendingLaunchControl(...arguments_);
    },
    readSendingLaunchSettlement: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.readSendingLaunchSettlement(...arguments_);
    },
    finalizeSendingLaunch: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.finalizeSendingLaunch(...arguments_);
    },
    queueReadySendingMailboxJoins: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.queueReadySendingMailboxJoins(...arguments_);
    },
    failSendingLaunch: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingLaunch.failSendingLaunch(...arguments_);
    },
    loadNextSendingDayControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.loadNextSendingDayControl(...arguments_);
    },
    listSendingDayControlRecovery: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayControlRecovery.listSendingDayControlRecovery(
        ...arguments_,
      );
    },
    listPendingSendingDayCommands: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return pendingSendingDayCommands.listPendingSendingDayCommands(
        ...arguments_,
      );
    },
    loadSendingDayControlRecovery: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayControlRecovery.loadSendingDayControlRecovery(
        ...arguments_,
      );
    },
    settleSendingDayControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.settleSendingDayControl(...arguments_);
    },
    claimSendingDayControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.claimSendingDayControl(...arguments_);
    },
    recheckSendingDayControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.recheckSendingDayControl(...arguments_);
    },
    readSendingDayControlSettlement: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.readSendingDayControlSettlement(
        ...arguments_,
      );
    },
    loadPauseSendingDayControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.loadPauseSendingDayControl(...arguments_);
    },
    loadSendingDayCommand: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.loadSendingDayCommand(...arguments_);
    },
    listSendingDayRenewals: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.listSendingDayRenewals(...arguments_);
    },
    failSendingDayCommand: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingDayAuthorization.failSendingDayCommand(...arguments_);
    },
    loadProviderConnectionStatus: async (
      ...arguments_: Parameters<SendingSyncStore["loadConnectionStatus"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingSync.loadProviderConnectionStatus(...arguments_);
    },
    recordProviderConnectionProbe: async (
      ...arguments_: Parameters<SendingSyncStore["recordConnectionProbe"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingSync.recordProviderConnectionProbe(...arguments_);
    },
    recordSendingInboxObservation: async (
      ...arguments_: Parameters<SendingSyncStore["recordObservation"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingSync.recordSendingInboxObservation(...arguments_);
    },
    recordSendingInboxProvisioned: async (
      ...arguments_: Parameters<SendingSyncStore["recordProvisioned"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingSync.recordSendingInboxProvisioned(...arguments_);
    },
    // The provisioning consumer's store, reachable from the worker runtime
    // only; `provisioningStoreFor(database)` presents these members as the port.
    loadRoleSendingIntent: async (
      ...arguments_: Parameters<ProvisioningStore["loadIntent"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return provisioning.loadRoleSendingIntent(...arguments_);
    },
    loadRoleSendingMailboxIntent: async (
      ...arguments_: Parameters<ProvisioningStore["loadMailboxIntent"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return provisioning.loadRoleSendingMailboxIntent(...arguments_);
    },
    recordSendingDomainOrdered: async (
      ...arguments_: Parameters<ProvisioningStore["recordDomainOrdered"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return provisioning.recordSendingDomainOrdered(...arguments_);
    },
    recordSendingDomainFailed: async (
      ...arguments_: Parameters<ProvisioningStore["recordDomainFailed"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return provisioning.recordSendingDomainFailed(...arguments_);
    },
    recordSendingInboxOrderFailed: async (
      ...arguments_: Parameters<ProvisioningStore["recordInboxOrderFailed"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return provisioning.recordSendingInboxOrderFailed(...arguments_);
    },
    loadCampaignCopyDraftState: async (
      ...arguments_: Parameters<
        CampaignCopyDraftStatePort["loadCampaignCopyDraftState"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return campaignCopyDraftState.loadCampaignCopyDraftState(...arguments_);
    },
    publishCampaignMembers: async (
      ...arguments_: Parameters<
        PublishCampaignMembersPort["publishCampaignMembers"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return publication.publishCampaignMembers(...arguments_);
    },
    loadReadyPool: async (
      ...arguments_: Parameters<ReadyPoolPort["loadReadyPool"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return publication.loadReadyPool(...arguments_);
    },
    dismissPublicationBatchSummary: async (
      ...arguments_: Parameters<
        PublicationBatchDismissalPort["dismissPublicationBatchSummary"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return publication.dismissPublicationBatchSummary(...arguments_);
    },
    loadExportReplay: async (
      ...arguments_: Parameters<HeyReachExportPorts["loadExportReplay"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return heyReachExports.loadExportReplay(...arguments_);
    },
    loadExportCandidates: async (
      ...arguments_: Parameters<HeyReachExportPorts["loadExportCandidates"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return heyReachExports.loadExportCandidates(...arguments_);
    },
    commitExport: async (
      ...arguments_: Parameters<HeyReachExportPorts["commitExport"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return heyReachExports.commitExport(...arguments_);
    },
    loadCommittedExport: async (
      ...arguments_: Parameters<HeyReachExportReadPort["loadCommittedExport"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return heyReachExports.loadCommittedExport(...arguments_);
    },
    loadExportHistory: async (
      ...arguments_: Parameters<HeyReachExportReadPort["loadExportHistory"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return heyReachExports.loadExportHistory(...arguments_);
    },
    loadCampaignMembersSnapshot: async (
      ...arguments_: Parameters<
        CampaignMembersSnapshotPort["loadCampaignMembersSnapshot"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return campaignMembers.loadCampaignMembersSnapshot(...arguments_);
    },
    loadCampaignSequence: async (
      ...arguments_: Parameters<CampaignSequencePort["loadCampaignSequence"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return campaignSequence.loadCampaignSequence(...arguments_);
    },
    loadCampaignSequenceHistory: async (
      ...arguments_: Parameters<
        CampaignSequencePort["loadCampaignSequenceHistory"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return campaignSequence.loadCampaignSequenceHistory(...arguments_);
    },
    loadCampaignSequenceVersion: async (
      ...arguments_: Parameters<
        CampaignSequencePort["loadCampaignSequenceVersion"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return campaignSequence.loadCampaignSequenceVersion(...arguments_);
    },
    pauseCampaign: async (
      ...arguments_: Parameters<CampaignReviewPort["pauseCampaign"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return campaignReview.pauseCampaign(...arguments_);
    },
    resumeCampaign: async (
      ...arguments_: Parameters<CampaignReviewPort["resumeCampaign"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return campaignReview.resumeCampaign(...arguments_);
    },
    setCampaignClientReview: async (
      ...arguments_: Parameters<CampaignReviewPort["setCampaignClientReview"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return campaignReview.setCampaignClientReview(...arguments_);
    },
    loadRoleOutreachSetup: async (
      ...arguments_: Parameters<OutreachSendingPort["loadRoleOutreachSetup"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return outreachSending.loadRoleOutreachSetup(...arguments_);
    },
    loadSendingConnectionSummary: async (
      ...arguments_: Parameters<
        SendingConnectionPort["loadSendingConnectionSummary"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sendingConnection.loadSendingConnectionSummary(...arguments_);
    },
    loadCampaignSendingState: async (
      ...arguments_: Parameters<
        CampaignSendingStatePort["loadCampaignSendingState"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return campaignSendingState.loadCampaignSendingState(...arguments_);
    },
    loadMailboxSendingBlock: async (
      ...arguments_: Parameters<
        MailboxSendingHealthPort["loadMailboxSendingBlock"]
      >
    ) => mailboxSendingHealth.loadMailboxSendingBlock(...arguments_),
    loadSettingsSendingHealth: async (
      ...arguments_: Parameters<
        SettingsSendingHealthPort["loadSettingsSendingHealth"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return settingsSendingHealth.loadSettingsSendingHealth(...arguments_);
    },
    listMailboxHealthEvaluationCandidates: async (
      ...arguments_: Parameters<
        MailboxHealthEvaluationPort["listMailboxHealthEvaluationCandidates"]
      >
    ) =>
      mailboxHealthEvaluation.listMailboxHealthEvaluationCandidates(
        ...arguments_,
      ),
    evaluateMailboxHealth: async (
      ...arguments_: Parameters<
        MailboxHealthEvaluationPort["evaluateMailboxHealth"]
      >
    ) => mailboxHealthEvaluation.evaluateMailboxHealth(...arguments_),
    loadRoleActivity: async (
      ...arguments_: Parameters<RoleDashboardPort["loadRoleActivity"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleDashboard.loadRoleActivity(...arguments_);
    },
    loadRoleBrainWorkspace: async (
      ...arguments_: Parameters<RoleBrainPort["loadRoleBrainWorkspace"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleBrain.loadRoleBrainWorkspace(...arguments_);
    },
    loadRoleBrainDiffWorkspace: async (
      ...arguments_: Parameters<RoleBrainDiffPort["loadRoleBrainDiffWorkspace"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainDiff.loadRoleBrainDiffWorkspace(...arguments_);
    },
    loadRoleBrainApproval: async (
      ...arguments_: Parameters<RoleBrainReviewPort["loadRoleBrainApproval"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainReview.loadRoleBrainApproval(...arguments_);
    },
    failRoleBrainGeneration: async (
      ...arguments_: Parameters<
        RoleBrainGenerationPort["failRoleBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleBrainGeneration.failRoleBrainGeneration(...arguments_);
    },
    deadLetterRoleBrainGeneration: async (
      ...arguments_: Parameters<
        RoleBrainGenerationPort["deadLetterRoleBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleBrainGeneration.deadLetterRoleBrainGeneration(...arguments_);
    },
    deadLetterCompanyBrainGeneration: async (
      ...arguments_: Parameters<
        CompanyBrainGenerationPort["deadLetterCompanyBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainGeneration.deadLetterCompanyBrainGeneration(
        ...arguments_,
      );
    },
    deadLetterRoleBrainDiff: async (
      ...arguments_: Parameters<RoleBrainDiffPort["deadLetterRoleBrainDiff"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleBrainDiff.deadLetterRoleBrainDiff(...arguments_);
    },
    decideRoleBrainDiff: async (
      ...arguments_: Parameters<RoleBrainDiffPort["decideRoleBrainDiff"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainDiff.decideRoleBrainDiff(...arguments_);
    },
    failProviderEffect: async (
      ...arguments_: Parameters<ProviderIdempotencyPort["fail"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return providerEffects.failProviderEffect(...arguments_);
    },
    failRoleBrainDiff: async (
      ...arguments_: Parameters<RoleBrainDiffPort["failRoleBrainDiff"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleBrainDiff.failRoleBrainDiff(...arguments_);
    },
    failCompanyBrainGeneration: async (
      ...arguments_: Parameters<
        CompanyBrainGenerationPort["failCompanyBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainGeneration.failCompanyBrainGeneration(...arguments_);
    },
    failCompanyBrainOutboxEvent: async (
      ...arguments_: Parameters<
        CompanyBrainOutboxDispatchPort["failCompanyBrainOutboxEvent"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainOutbox.failCompanyBrainOutboxEvent(...arguments_);
    },
    heartbeatCompanyBrainGeneration: async (
      ...arguments_: Parameters<
        CompanyBrainGenerationPort["heartbeatCompanyBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainGeneration.heartbeatCompanyBrainGeneration(
        ...arguments_,
      );
    },
    heartbeatStrategyGeneration: async (
      ...arguments_: Parameters<
        StrategyGenerationStore["heartbeatStrategyGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyGeneration.heartbeatStrategyGeneration(...arguments_);
    },
    markProviderEffectAmbiguous: async (
      ...arguments_: Parameters<ProviderIdempotencyPort["markAmbiguous"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return providerEffects.markProviderEffectAmbiguous(...arguments_);
    },
    markPublished: async (
      ...arguments_: Parameters<OutboxDispatchPort["markPublished"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outbox.markPublished(...arguments_);
    },
    markCompanyBrainOutboxPublished: async (
      ...arguments_: Parameters<
        CompanyBrainOutboxDispatchPort["markCompanyBrainOutboxPublished"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainOutbox.markCompanyBrainOutboxPublished(...arguments_);
    },
    loadRoleDashboard: async (
      ...arguments_: Parameters<RoleDashboardPort["loadRoleDashboard"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleDashboard.loadRoleDashboard(...arguments_);
    },
    loadRoleIdentity: async (
      ...arguments_: Parameters<RoleDashboardPort["loadRoleIdentity"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleDashboard.loadRoleIdentity(...arguments_);
    },
    loadStrategyGenerationInput: async (
      ...arguments_: Parameters<
        StrategyGenerationStore["loadStrategyGenerationInput"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyGeneration.loadStrategyGenerationInput(...arguments_);
    },
    loadApprovedForSourcing: async (
      ...arguments_: Parameters<
        ApprovedStrategyForSourcingStore["loadApprovedForSourcing"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyReadiness.loadApprovedForSourcing(...arguments_);
    },
    loadCompatibilityReviewBase: async (
      ...arguments_: Parameters<
        StrategyCompatibilityReviewStore["loadCompatibilityReviewBase"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyCompatibility.loadCompatibilityReviewBase(...arguments_);
    },
    confirmCompatibilityReview: async (
      ...arguments_: Parameters<
        StrategyCompatibilityReviewStore["confirmCompatibilityReview"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyCompatibility.confirmCompatibilityReview(...arguments_);
    },
    loadSourcingCandidateEvaluation: async (
      ...arguments_: Parameters<
        SourcingEvaluationReadStore["loadSourcingCandidateEvaluation"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingEvaluation.loadSourcingCandidateEvaluation(...arguments_);
    },
    loadSourcingRunProgress: async (
      ...arguments_: Parameters<
        SourcingRunProgressStore["loadSourcingRunProgress"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.loadSourcingRunProgress(...arguments_);
    },
    loadSourcingRunRetryQuote: async (
      ...arguments_: Parameters<
        SourcingRunRetryQuoteStore["loadSourcingRunRetryQuote"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.loadSourcingRunRetryQuote(...arguments_);
    },
    retrySourcingRunMissing: async (
      ...arguments_: Parameters<
        SourcingRunControlStore["retrySourcingRunMissing"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.retrySourcingRunMissing(...arguments_);
    },
    closeSourcingRunWithFailures: async (
      ...arguments_: Parameters<
        SourcingRunControlStore["closeSourcingRunWithFailures"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.closeSourcingRunWithFailures(...arguments_);
    },
    cancelSourcingRun: async (
      ...arguments_: Parameters<SourcingRunControlStore["cancelSourcingRun"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.cancelSourcingRun(...arguments_);
    },
    loadSourcingEvaluationInput: async (
      ...arguments_: Parameters<
        SourcingEvaluationStore["loadSourcingEvaluationInput"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingEvaluation.loadSourcingEvaluationInput(...arguments_);
    },
    failSourcingEvaluationInputTooLarge: async (
      ...arguments_: Parameters<
        SourcingEvaluationStore["failSourcingEvaluationInputTooLarge"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingEvaluation.failSourcingEvaluationInputTooLarge(
        ...arguments_,
      );
    },
    claimSourcingEvaluation: async (
      ...arguments_: Parameters<
        SourcingEvaluationStore["claimSourcingEvaluation"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingEvaluation.claimSourcingEvaluation(...arguments_);
    },
    markSourcingEvaluationCalling: async (
      ...arguments_: Parameters<
        SourcingEvaluationStore["markSourcingEvaluationCalling"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingEvaluation.markSourcingEvaluationCalling(...arguments_);
    },
    settleSourcingEvaluation: async (
      ...arguments_: Parameters<
        SourcingEvaluationStore["settleSourcingEvaluation"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingEvaluation.settleSourcingEvaluation(...arguments_);
    },
    loadSourcingEvaluationAttemptState: async (
      ...arguments_: Parameters<
        SourcingEvaluationStore["loadSourcingEvaluationAttemptState"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingEvaluation.loadSourcingEvaluationAttemptState(
        ...arguments_,
      );
    },
    loadSourcingEvaluationDeliveryPage: async (
      ...arguments_: Parameters<
        SourcingEvaluationDeliveryStore["loadSourcingEvaluationDeliveryPage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.loadSourcingEvaluationDeliveryPage(...arguments_);
    },
    reserveSourcingEvaluationDelivery: async (
      ...arguments_: Parameters<
        SourcingEvaluationDeliveryStore["reserveSourcingEvaluationDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.reserveSourcingEvaluationDelivery(...arguments_);
    },
    acknowledgeSourcingEvaluationDelivery: async (
      ...arguments_: Parameters<
        SourcingEvaluationDeliveryStore["acknowledgeSourcingEvaluationDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.acknowledgeSourcingEvaluationDelivery(...arguments_);
    },
    markSourcingEvaluationDeliveryFailed: async (
      ...arguments_: Parameters<
        SourcingEvaluationDeliveryStore["markSourcingEvaluationDeliveryFailed"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.markSourcingEvaluationDeliveryFailed(...arguments_);
    },
    recoverSourcingWork: async (
      ...arguments_: Parameters<SourcingRecoveryStore["recoverSourcingWork"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.recoverSourcingWork(...arguments_);
    },
    reconcileSourcingRun: async (
      ...arguments_: Parameters<
        SourcingRunReconciliationStore["reconcileSourcingRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingBatch.reconcileSourcingRun(...arguments_);
    },
    admitStrategyIndexedPreflight: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyIndexedPreflight.admitStrategyIndexedPreflight(input);
    },
    settleStrategyIndexedPreflight: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyIndexedPreflight.settleStrategyIndexedPreflight(input);
    },
    loadStrategyPoolProbeBasis: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyPoolProbe.loadStrategyPoolProbeBasis(input);
    },
    admitStrategyPoolProbe: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyPoolProbe.admitStrategyPoolProbe(input);
    },
    settleStrategyPoolProbe: async (input) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return strategyPoolProbe.settleStrategyPoolProbe(input);
    },
    loadStrategyLocationRuleCoverage: async (input) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyRetrievalBoundary.loadStrategyLocationRuleCoverage(input);
    },
    loadSourcingRunHardExclusions: async (input) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingRunHardExclusions.loadSourcingRunHardExclusions(input);
    },
    registerSourcingSignalProbes: async (
      ...arguments_: Parameters<
        SourcingSignalProbeStore["registerSourcingSignalProbes"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingSignalProbes.registerSourcingSignalProbes(...arguments_);
    },
    admitSourcingSignalProbeCall: async (
      ...arguments_: Parameters<
        SourcingSignalProbeStore["admitSourcingSignalProbeCall"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingSignalProbes.admitSourcingSignalProbeCall(...arguments_);
    },
    settleSourcingSignalProbeCall: async (
      ...arguments_: Parameters<
        SourcingSignalProbeStore["settleSourcingSignalProbeCall"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingSignalProbes.settleSourcingSignalProbeCall(...arguments_);
    },
    registerSourcingEnrichmentWork: async (
      ...arguments_: Parameters<
        SourcingEnrichmentStore["registerSourcingEnrichmentWork"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingEnrichment.registerSourcingEnrichmentWork(...arguments_);
    },
    skipSourcingEnrichmentWork: async (
      ...arguments_: Parameters<
        SourcingEnrichmentStore["skipSourcingEnrichmentWork"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingEnrichment.skipSourcingEnrichmentWork(...arguments_);
    },
    requestSourcingRunEnrichment: async (
      ...arguments_: Parameters<
        SourcingEnrichmentStore["requestSourcingRunEnrichment"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingEnrichment.requestSourcingRunEnrichment(...arguments_);
    },
    admitSourcingEnrichmentCall: async (
      ...arguments_: Parameters<
        SourcingEnrichmentStore["admitSourcingEnrichmentCall"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingEnrichment.admitSourcingEnrichmentCall(...arguments_);
    },
    settleSourcingEnrichmentCall: async (
      ...arguments_: Parameters<
        SourcingEnrichmentStore["settleSourcingEnrichmentCall"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingEnrichment.settleSourcingEnrichmentCall(...arguments_);
    },
    recoverSourcingEnrichmentWork: async (
      ...arguments_: Parameters<
        SourcingEnrichmentStore["recoverSourcingEnrichmentWork"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sourcingEnrichment.recoverSourcingEnrichmentWork(...arguments_);
    },
    loadCandidateSignalInputs: async (
      ...arguments_: Parameters<
        CandidateSignalsStore["loadCandidateSignalInputs"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return candidateSignals.loadCandidateSignalInputs(...arguments_);
    },
    settleCandidateSignalEvaluations: async (
      ...arguments_: Parameters<
        CandidateSignalsStore["settleCandidateSignalEvaluations"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return candidateSignals.settleCandidateSignalEvaluations(...arguments_);
    },
    registerEmployerFactRequests: async (
      ...arguments_: Parameters<
        EmployerFactsStore["registerEmployerFactRequests"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return employerFacts.registerEmployerFactRequests(...arguments_);
    },
    admitEmployerFactCall: async (
      ...arguments_: Parameters<EmployerFactsStore["admitEmployerFactCall"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return employerFacts.admitEmployerFactCall(...arguments_);
    },
    settleEmployerFactCall: async (
      ...arguments_: Parameters<EmployerFactsStore["settleEmployerFactCall"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return employerFacts.settleEmployerFactCall(...arguments_);
    },
    recoverSourcingEmployerFacts: async (
      ...arguments_: Parameters<
        EmployerFactsRecoveryStore["recoverSourcingEmployerFacts"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return employerFacts.recoverSourcingEmployerFacts(...arguments_);
    },
    admitCompanyCohortCall: async (
      ...arguments_: Parameters<CompanyCohortStore["admitCompanyCohortCall"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return companyCohorts.admitCompanyCohortCall(...arguments_);
    },
    settleCompanyCohortCall: async (
      ...arguments_: Parameters<CompanyCohortStore["settleCompanyCohortCall"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return companyCohorts.settleCompanyCohortCall(...arguments_);
    },
    refuseCompanyCohortRoute: async (
      ...arguments_: Parameters<CompanyCohortStore["refuseCompanyCohortRoute"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return companyCohorts.refuseCompanyCohortRoute(...arguments_);
    },
    admitCompanyCohortPersonProbe: async (
      ...arguments_: Parameters<
        CompanyCohortPersonPoolStore["admitCompanyCohortPersonProbe"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return companyCohorts.admitCompanyCohortPersonProbe(...arguments_);
    },
    allocateSourcingRunRoutes: async (
      ...arguments_: Parameters<
        CompanyCohortPersonPoolStore["allocateSourcingRunRoutes"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return companyCohorts.allocateSourcingRunRoutes(...arguments_);
    },
    loadSourcingRunEmployerFactsSummary: async (
      ...arguments_: Parameters<
        SourcingRunEmployerFactsReadStore["loadSourcingRunEmployerFactsSummary"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return employerFactsSummary.loadSourcingRunEmployerFactsSummary(
        ...arguments_,
      );
    },
    importCompanyEvents: async (
      ...arguments_: Parameters<
        CompanyEventsCommandStore["importCompanyEvents"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyEvents.importCompanyEvents(...arguments_);
    },
    loadCompanyEvents: async (
      ...arguments_: Parameters<CompanyEventsReadStore["loadCompanyEvents"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyEvents.loadCompanyEvents(...arguments_);
    },
    ingestCompanyEvents: async (
      ...arguments_: Parameters<CompanyEventsIngestStore["ingestCompanyEvents"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return companyEventsIngest.ingestCompanyEvents(...arguments_);
    },
    loadStrategyExecutionReadiness: async (
      ...arguments_: Parameters<
        StrategyExecutionReadinessStore["loadStrategyExecutionReadiness"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyExecution.loadStrategyExecutionReadiness(...arguments_);
    },
    authorizeSourcingSearchReplacement: async (
      ...arguments_: Parameters<
        SourcingSearchReplacementStore["authorizeSourcingSearchReplacement"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.authorizeSourcingSearchReplacement(...arguments_);
    },
    registerSourcingRunWorkflow: async (
      ...arguments_: Parameters<
        SourcingSearchWorkflowStore["registerSourcingRunWorkflow"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.registerSourcingRunWorkflow(...arguments_);
    },
    reserveSourcingSearchAttempt: async (
      ...arguments_: Parameters<
        SourcingSearchStore["reserveSourcingSearchAttempt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.reserveSourcingSearchAttempt(...arguments_);
    },
    markSourcingSearchAttemptCalling: async (
      ...arguments_: Parameters<
        SourcingSearchStore["markSourcingSearchAttemptCalling"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.markSourcingSearchAttemptCalling(...arguments_);
    },
    settleSourcingSearchAttempt: async (
      ...arguments_: Parameters<
        SourcingSearchStore["settleSourcingSearchAttempt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.settleSourcingSearchAttempt(...arguments_);
    },
    loadSourcingSearchReceipt: async (
      ...arguments_: Parameters<
        SourcingSearchWorkflowStore["loadSourcingSearchReceipt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.loadSourcingSearchReceipt(...arguments_);
    },
    ingestSourcingSearchReceiptChunk: async (
      ...arguments_: Parameters<
        SourcingSearchWorkflowStore["ingestSourcingSearchReceiptChunk"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.ingestSourcingSearchReceiptChunk(...arguments_);
    },
    loadSourcingRunRoutePlan: async (
      ...arguments_: Parameters<
        SourcingSearchWorkflowStore["loadSourcingRunRoutePlan"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.loadSourcingRunRoutePlan(...arguments_);
    },
    finishSourcingRunRouteRetrieval: async (
      ...arguments_: Parameters<
        SourcingSearchWorkflowStore["finishSourcingRunRouteRetrieval"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSearch.finishSourcingRunRouteRetrieval(...arguments_);
    },
    commitCandidateImport: async (
      ...arguments_: Parameters<
        CandidateImportCommandStore["commitCandidateImport"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateImports.commitCandidateImport(...arguments_);
    },
    repairCandidateImportRow: async (
      ...arguments_: Parameters<
        CandidateImportRepairStore["repairCandidateImportRow"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateImports.repairCandidateImportRow(...arguments_);
    },
    loadCandidateImports: async (
      ...arguments_: Parameters<
        CandidateImportReadStore["loadCandidateImports"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateImports.loadCandidateImports(...arguments_);
    },
    admitCandidateImportLookup: async (
      ...arguments_: Parameters<
        CandidateImportWorkerRepository["admitCandidateImportLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return candidateImports.admitCandidateImportLookup(...arguments_);
    },
    registerCandidateImportWorkflow: async (
      ...arguments_: Parameters<
        CandidateImportWorkerRepository["registerCandidateImportWorkflow"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return candidateImports.registerCandidateImportWorkflow(...arguments_);
    },
    loadCandidateImportWorkPage: async (
      ...arguments_: Parameters<
        CandidateImportWorkerRepository["loadCandidateImportWorkPage"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return candidateImports.loadCandidateImportWorkPage(...arguments_);
    },
    settleCandidateImportRow: async (
      ...arguments_: Parameters<
        CandidateImportWorkerRepository["settleCandidateImportRow"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return candidateImports.settleCandidateImportRow(...arguments_);
    },
    surfaceCandidateImportResults: async (
      ...arguments_: Parameters<
        CandidateImportWorkerRepository["surfaceCandidateImportResults"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return candidateImports.surfaceCandidateImportResults(...arguments_);
    },
    surfaceSourcingRunResults: async (
      ...arguments_: Parameters<
        SourcingSurfaceWorkerStore["surfaceSourcingRunResults"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSurface.surfaceSourcingRunResults(...arguments_);
    },
    loadSourcingSurfaceSnapshot: async (
      ...arguments_: Parameters<
        SourcingSurfaceReadStore["loadSourcingSurfaceSnapshot"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSurface.loadSourcingSurfaceSnapshot(...arguments_);
    },
    loadSourcingRunHistory: async (
      ...arguments_: Parameters<
        SourcingSurfaceReadStore["loadSourcingRunHistory"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSurface.loadSourcingRunHistory(...arguments_);
    },
    loadSourcingRunResultsPage: async (
      ...arguments_: Parameters<
        SourcingSurfaceReadStore["loadSourcingRunResultsPage"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSurface.loadSourcingRunResultsPage(...arguments_);
    },
    confirmRecentContactOverride: async (
      ...arguments_: Parameters<
        SourcingSurfaceCommandStore["confirmRecentContactOverride"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingSurface.confirmRecentContactOverride(...arguments_);
    },
    requestCandidateEnrichment: async (
      ...arguments_: Parameters<
        SourcingEnrichmentRequestStore["requestCandidateEnrichment"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingEnrichmentRequest.requestCandidateEnrichment(
        ...arguments_,
      );
    },
    activateRoleForSourcing: async (
      ...arguments_: Parameters<
        RoleSourcingActivationStore["activateRoleForSourcing"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRuns.activateRoleForSourcing(...arguments_);
    },
    loadSourcingRunPreparation: async (
      ...arguments_: Parameters<
        SourcingRunCommandStore["loadSourcingRunPreparation"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRuns.loadSourcingRunPreparation(...arguments_);
    },
    startSourcingRun: async (
      ...arguments_: Parameters<SourcingRunCommandStore["startSourcingRun"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRuns.startSourcingRun(...arguments_);
    },
    loadSourcingRunSummary: async (
      ...arguments_: Parameters<SourcingRunReadStore["loadSourcingRunSummary"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRuns.loadSourcingRunSummary(...arguments_);
    },
    loadSourcingRunRoutes: async (
      ...arguments_: Parameters<
        SourcingRunRoutesReadStore["loadSourcingRunRoutes"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRunRoutes.loadSourcingRunRoutes(...arguments_);
    },
    loadWorkspace: async (
      ...arguments_: Parameters<StrategyReadStore["loadWorkspace"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyWorkspace.loadWorkspace(...arguments_);
    },
    loadStrategyExpansion: async (
      ...arguments_: Parameters<
        StrategyExpansionReadStore["loadStrategyExpansion"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyExpansion.loadStrategyExpansion(...arguments_);
    },
    loadStrategyFeedbackReview: async (
      ...arguments_: Parameters<
        StrategyFeedbackReviewReadStore["loadStrategyFeedbackReview"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyFeedbackReview.loadStrategyFeedbackReview(...arguments_);
    },
    startCompanyBrainGeneration: async (
      ...arguments_: Parameters<
        CompanyBrainRecoveryPort["startCompanyBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyBrainRecovery.startCompanyBrainGeneration(...arguments_);
    },
    requestCampaignCopyDraft: async (
      ...arguments_: Parameters<
        CampaignCopyDraftPort["requestCampaignCopyDraft"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return campaignCopyDraft.requestCampaignCopyDraft(...arguments_);
    },
    saveCampaignSequence: async (
      ...arguments_: Parameters<CampaignSequencePort["saveCampaignSequence"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return campaignSequence.saveCampaignSequence(...arguments_);
    },
    setupRoleSending: async (
      ...arguments_: Parameters<OutreachSendingPort["setupRoleSending"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return outreachSending.setupRoleSending(...arguments_);
    },
    recordRoleTranscript: async (
      ...arguments_: Parameters<RoleBrainPort["recordRoleTranscript"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleBrain.recordRoleTranscript(...arguments_);
    },
    editRoleBrain: async (
      ...arguments_: Parameters<RoleBrainReviewPort["editRoleBrain"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainReview.editRoleBrain(...arguments_);
    },
    edit: async (
      ...arguments_: Parameters<StrategyReviewCommandStore["edit"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyReview.edit(...arguments_);
    },
    recordFailure: async (
      ...arguments_: Parameters<OutboxDispatchPort["recordFailure"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outbox.recordFailure(...arguments_);
    },
    requestRoleBrainGeneration: async (
      ...arguments_: Parameters<
        RoleBrainGenerationPort["requestRoleBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainGeneration.requestRoleBrainGeneration(...arguments_);
    },
    requestStrategyGeneration: async (
      ...arguments_: Parameters<
        StrategyGenerationCommandStore["requestStrategyGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyGenerationCommands.requestStrategyGeneration(
        ...arguments_,
      );
    },
    requestStrategyExpansion: async (
      ...arguments_: Parameters<
        StrategyExpansionCommandStore["requestStrategyExpansion"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyExpansion.requestStrategyExpansion(...arguments_);
    },
    requestStrategyFeedbackReview: async (
      ...arguments_: Parameters<
        StrategyFeedbackReviewCommandStore["requestStrategyFeedbackReview"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyFeedbackReview.requestStrategyFeedbackReview(
        ...arguments_,
      );
    },
    reject: async (
      ...arguments_: Parameters<StrategyAgentProposalCommandStore["reject"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.reject(...arguments_);
    },
    rejectStrategyExpansion: async (
      ...arguments_: Parameters<
        StrategyExpansionCommandStore["rejectStrategyExpansion"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyExpansion.rejectStrategyExpansion(...arguments_);
    },
    rejectStrategyFeedbackReview: async (
      ...arguments_: Parameters<
        StrategyFeedbackReviewCommandStore["rejectStrategyFeedbackReview"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return strategyFeedbackReview.rejectStrategyFeedbackReview(...arguments_);
    },
    retryTurn: async (
      ...arguments_: Parameters<StrategyAgentCommandStore["retryTurn"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.retryTurn(...arguments_);
    },
    retryCompanyBrainGeneration: async (
      ...arguments_: Parameters<
        CompanyBrainRecoveryPort["retryCompanyBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyBrainRecovery.retryCompanyBrainGeneration(...arguments_);
    },
    retryStrategyGeneration: async (
      ...arguments_: Parameters<
        StrategyGenerationCommandStore["retryStrategyGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyGenerationCommands.retryStrategyGeneration(...arguments_);
    },
    submitMessage: async (
      ...arguments_: Parameters<StrategyAgentCommandStore["submitMessage"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.submitMessage(...arguments_);
    },
    recoverCompanyBrainGenerations: async (
      ...arguments_: Parameters<
        CompanyBrainOutboxDispatchPort["recoverCompanyBrainGenerations"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainOutbox.recoverCompanyBrainGenerations(...arguments_);
    },
    recoverStrategyWork: async (
      ...arguments_: Parameters<StrategyRecoveryStore["recoverStrategyWork"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyGeneration.recoverStrategyWork(...arguments_);
    },
    registerCompanyBrainWorkflowRun: async (
      ...arguments_: Parameters<
        CompanyBrainGenerationPort["registerCompanyBrainWorkflowRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyBrainGeneration.registerCompanyBrainWorkflowRun(
        ...arguments_,
      );
    },
    registerStrategyWorkflowRun: async (
      ...arguments_: Parameters<
        StrategyAgentStore["registerStrategyWorkflowRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.registerStrategyWorkflowRun(...arguments_);
    },
    heartbeatStrategyAgentTurn: async (
      ...arguments_: Parameters<
        StrategyAgentStore["heartbeatStrategyAgentTurn"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return strategyAgent.heartbeatStrategyAgentTurn(...arguments_);
    },
    requestRoleBrainDiff: async (
      ...arguments_: Parameters<RoleBrainDiffPort["requestRoleBrainDiff"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainDiff.requestRoleBrainDiff(...arguments_);
    },
    retryRoleBrainDiff: async (
      ...arguments_: Parameters<RoleBrainDiffPort["retryRoleBrainDiff"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleBrainDiff.retryRoleBrainDiff(...arguments_);
    },
    raise: async (...arguments_: Parameters<OperatorAlertPort["raise"]>) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return operatorAlerts.raise(...arguments_);
    },
    releaseProviderEffect: async (
      ...arguments_: Parameters<ProviderIdempotencyPort["release"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return providerEffects.releaseProviderEffect(...arguments_);
    },
    // Operator screens and background provider work both move candidates, so
    // this is the one port the worker runtime shares with the web runtime.
    recordTransition: async (
      ...arguments_: Parameters<CandidatePipelinePort["recordTransition"]>
    ) => {
      if (
        closed ||
        (options.runtime !== "web" && options.runtime !== "worker")
      ) {
        throw new RuntimeDatabaseError();
      }
      return candidatePipeline.recordTransition(...arguments_);
    },
    revokeAllowlistMember: async (
      ...arguments_: Parameters<
        MemberAdministrationPort["revokeAllowlistMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return memberAdministration.revokeAllowlistMember(...arguments_);
    },
    searchActiveRoleCompanies: async (
      ...arguments_: Parameters<RoleDashboardPort["searchActiveRoleCompanies"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleDashboard.searchActiveRoleCompanies(...arguments_);
    },
  } satisfies Database);

  return database;
}

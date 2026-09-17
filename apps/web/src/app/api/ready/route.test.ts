// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadWebReadinessConfig } from "@provena/config/web-readiness";
import {
  createDatabase,
  MAX_SCHEMA_REVISION,
  WEB_MIN_SCHEMA_REVISION,
  type Database,
} from "@provena/database";

import { webLogger } from "@/observability";

import { GET } from "./route";

vi.mock("@provena/config/web-readiness", () => ({
  loadWebReadinessConfig: vi.fn(),
}));

vi.mock("@provena/database", () => ({
  createDatabase: vi.fn(),
  MAX_SCHEMA_REVISION: "20260830115000",
  WEB_MIN_SCHEMA_REVISION: "20260830115000",
}));

vi.mock("@/observability", () => ({
  webLogger: { error: vi.fn() },
}));

const config = Object.freeze({
  appEnv: "staging",
  appVersion: "0123456789abcdef0123456789abcdef01234567",
  databaseUrl:
    "postgresql://provena_web_login_blue.project:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
  healthcheckToken: "test-only-healthcheck-token",
  sendingReleaseEnabled: false,
} as const);

const revision = MAX_SCHEMA_REVISION;
const minimumRuntimeRevision = "20260827114317";
const loadConfig = vi.mocked(loadWebReadinessConfig);
const createRuntimeDatabase = vi.mocked(createDatabase);
const logger = vi.mocked(webLogger);

function readinessRequest(token: string = config.healthcheckToken): Request {
  return new Request("https://staging.provena.example/api/ready", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

function databaseHandle(
  compatibility: Awaited<ReturnType<Database["checkSchemaCompatibility"]>>,
) {
  return {
    bindsPreparedRequestHash: true,
    admit: vi.fn().mockResolvedValue({ outcome: "unavailable" }),
    admitSendingReleaseEffect: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    loadSendingLaunchEvent: vi.fn(),
    loadSendingLaunch: vi.fn(),
    listSendingDayControlRecovery: vi.fn().mockResolvedValue([]),
    loadSendingDayControlRecovery: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    recordSendingLaunchSerialization: vi.fn(),
    claimSendingLaunchControl: vi.fn(),
    recheckSendingLaunchControl: vi.fn(),
    settleSendingLaunchControl: vi.fn(),
    readSendingLaunchSettlement: vi.fn(),
    finalizeSendingLaunch: vi.fn(),
    queueReadySendingMailboxJoins: vi.fn(),
    failSendingLaunch: vi.fn(),
    activateRoleForSourcing: vi.fn(),
    addAllowlistMember: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    approve: vi.fn().mockResolvedValue({ outcome: "forbidden" }),
    addRoleSendingMailbox: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    applyCompanySuppression: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    applyRoleBrainDiff: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    bindAuthenticatedMember: vi.fn().mockResolvedValue(null),
    findActiveCompanySuppressions: vi.fn().mockResolvedValue([]),
    loadCompanyOverview: vi.fn().mockResolvedValue(null),
    loadCompanySendingInfrastructure: vi.fn().mockResolvedValue([]),
    loadCompanySuppressionList: vi.fn().mockResolvedValue([]),
    revokeCompanySuppression: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    checkSchemaCompatibility: vi.fn().mockResolvedValue(compatibility),
    checkSendingDomainAvailability: vi
      .fn()
      .mockResolvedValue("actor_forbidden"),
    approveRoleBrain: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    claim: vi.fn().mockResolvedValue([]),
    claimCampaignCopyDraft: vi.fn(),
    completeCampaignCopyDraft: vi.fn(),
    deadLetterCampaignCopyDraft: vi.fn(),
    failCampaignCopyDraft: vi.fn(),
    requestCampaignCopyDraft: vi.fn(),
    claimCompanyBrainGeneration: vi.fn(),
    claimCompanyBrainOutboxEvents: vi.fn(),
    claimRoleBrainDiff: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    claimRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    claimStrategyGeneration: vi.fn().mockResolvedValue({
      errorCode: null,
      outcome: "not_found",
      versionId: null,
    }),
    claimStrategyAgentTurn: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
    completeRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    completeRoleBrainDiff: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    completeCompanyBrainGeneration: vi.fn(),
    completeStrategyGeneration: vi.fn().mockResolvedValue({
      criterionCount: 0,
      filterCount: 0,
      outcome: "claim_lost",
      sourceCount: 0,
      versionId: null,
      versionNumber: null,
    }),
    completeStrategyAgentTurn: vi.fn(),
    confirm: vi.fn(),
    deadLetterStrategyAgentTurn: vi.fn(),
    deadLetterStrategyGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_eligible" }),
    deadLetterCompanyBrainGeneration: vi.fn(),
    deadLetterRoleBrainDiff: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    deadLetterRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    createDraftRole: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    edit: vi.fn().mockResolvedValue({ outcome: "forbidden" }),
    findActiveMember: vi.fn().mockResolvedValue(null),
    failRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    decideRoleBrainDiff: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    failRoleBrainDiff: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    failCompanyBrainGeneration: vi.fn(),
    failCompanyBrainOutboxEvent: vi.fn(),
    failStrategyGeneration: vi.fn().mockResolvedValue({
      jobStatus: null,
      outcome: "claim_lost",
    }),
    failStrategyAgentTurn: vi.fn(),
    heartbeatStrategyAgentTurn: vi.fn(),
    heartbeatCompanyBrainGeneration: vi.fn(),
    heartbeatStrategyGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "claim_lost" }),
    launchCampaign: vi.fn().mockResolvedValue({
      effectiveDailyCap: null,
      healthScore: null,
      lockVersion: null,
      minimumHealthScore: 90,
      minimumWarmupHours: 96,
      outcome: "actor_forbidden",
      safeToSendAt: null,
      unmetGates: [],
      warmupStartedAt: null,
    }),
    listActiveMembers: vi.fn().mockResolvedValue([]),
    loadCompanyBrain: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCompanyIdentity: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCompanyRoles: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadRoleActivity: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadRoleBrainWorkspace: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadRoleBrainApproval: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadRoleBrainDiffWorkspace: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadRoleDashboard: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadRoleIdentity: vi.fn().mockResolvedValue({
      outcome: "not_found",
    }),
    loadCampaignCopyDraftState: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCampaignSequence: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCampaignSequenceHistory: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCampaignSequenceVersion: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadRoleOutreachSetup: vi.fn().mockResolvedValue(null),
    loadApprovedForSourcing: vi
      .fn()
      .mockResolvedValue({ outcome: "strategy_missing" }),
    loadStrategyGenerationInput: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    loadConversation: vi.fn(),
    loadStrategyAgentInput: vi.fn(),
    loadWorkspace: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    loadSourcingRunPreparation: vi.fn(),
    loadSourcingRunSummary: vi.fn(),
    loadSourcingRunRoutes: vi.fn(),
    loadSourcingRunProgress: vi.fn(),
    loadSourcingRunRetryQuote: vi.fn(),
    retrySourcingRunMissing: vi.fn(),
    closeSourcingRunWithFailures: vi.fn(),
    cancelSourcingRun: vi.fn(),
    loadSourcingEvaluationDeliveryPage: vi.fn(),
    reserveSourcingEvaluationDelivery: vi.fn(),
    acknowledgeSourcingEvaluationDelivery: vi.fn(),
    markSourcingEvaluationDeliveryFailed: vi.fn(),
    recoverSourcingWork: vi.fn(),
    reconcileSourcingRun: vi.fn(),
    authorizeSourcingSearchReplacement: vi.fn(),
    registerSourcingRunWorkflow: vi.fn(),
    reserveSourcingSearchAttempt: vi.fn(),
    markSourcingSearchAttemptCalling: vi.fn(),
    settleSourcingSearchAttempt: vi.fn(),
    loadSourcingSearchReceipt: vi.fn(),
    ingestSourcingSearchReceiptChunk: vi.fn(),
    loadSourcingRunRoutePlan: vi.fn(),
    finishSourcingRunRouteRetrieval: vi.fn(),
    confirmRecentContactOverride: vi.fn(),
    requestCandidateEnrichment: vi.fn(),
    loadSourcingSurfaceSnapshot: vi.fn(),
    surfaceSourcingRunResults: vi.fn(),
    loadSendingConnectionSummary: vi.fn().mockResolvedValue(null),
    markPublished: vi.fn().mockResolvedValue("not_found"),
    markCompanyBrainOutboxPublished: vi.fn(),
    claimProviderEffect: vi.fn().mockResolvedValue({ outcome: "in_flight" }),
    completeProviderEffect: vi.fn().mockResolvedValue(undefined),
    failProviderEffect: vi.fn().mockResolvedValue(undefined),
    markProviderEffectAmbiguous: vi.fn().mockResolvedValue(undefined),
    releaseProviderEffect: vi.fn().mockResolvedValue(undefined),
    listMailboxesForSync: vi.fn().mockResolvedValue([]),
    loadProviderConnectionStatus: vi.fn().mockResolvedValue(null),
    recordProviderConnectionProbe: vi.fn().mockResolvedValue(undefined),
    recordSendingInboxObservation: vi.fn().mockResolvedValue({
      domainStatus: "requested",
      inboxStatus: "not_started",
    }),
    recordSendingInboxProvisioned: vi.fn().mockResolvedValue({
      providerMappingId: "00000000-0000-4000-8000-000000000001",
    }),
    loadRoleSendingIntent: vi.fn().mockResolvedValue(null),
    loadRoleSendingMailboxIntent: vi.fn().mockResolvedValue(null),
    recordSendingDomainOrdered: vi.fn().mockResolvedValue({
      providerMappingId: "00000000-0000-4000-8000-000000000001",
    }),
    recordSendingDomainFailed: vi.fn().mockResolvedValue(undefined),
    recordSendingInboxOrderFailed: vi.fn().mockResolvedValue(undefined),
    raise: vi.fn().mockResolvedValue(undefined),
    retireRoleSending: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    pauseCampaign: vi.fn().mockResolvedValue({
      campaignId: null,
      lockVersion: null,
      outcome: "actor_forbidden",
    }),
    resumeCampaign: vi.fn().mockResolvedValue({
      campaignId: null,
      clientReviewedVersionId: null,
      launchedVersionId: null,
      lockVersion: null,
      outcome: "actor_forbidden",
    }),
    saveCampaignSequence: vi.fn().mockResolvedValue({
      campaignId: null,
      lockVersion: null,
      outcome: "actor_forbidden",
      versionId: null,
      versionNumber: null,
    }),
    setCampaignClientReview: vi.fn().mockResolvedValue({
      campaignId: null,
      clientReviewedAt: null,
      clientReviewedByName: null,
      clientReviewedVersionId: null,
      lockVersion: null,
      outcome: "actor_forbidden",
    }),
    startSourcingRun: vi.fn(),
    setupRoleSending: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    updateSendingInboxIdentity: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    preflightDraftRole: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    recordTransition: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    recordRoleTranscript: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    editRoleBrain: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    recordFailure: vi.fn().mockResolvedValue("not_found"),
    requestRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    requestRoleBrainDiff: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    retryRoleBrainDiff: vi.fn(),
    recoverCompanyBrainGenerations: vi.fn(),
    recoverStrategyWork: vi.fn().mockResolvedValue([]),
    enqueueDueCompanyBrainRefreshes: vi.fn(),
    registerCompanyBrainWorkflowRun: vi.fn(),
    registerStrategyWorkflowRun: vi.fn().mockResolvedValue({
      jobStatus: null,
      outcome: "not_found",
      versionId: null,
    }),
    retryCompanyBrainGeneration: vi.fn(),
    requestCompanyBrainRefresh: vi.fn(),
    requestStrategyGeneration: vi.fn(),
    reject: vi.fn(),
    retryTurn: vi.fn(),
    retryStrategyGeneration: vi.fn(),
    revokeAllowlistMember: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    searchActiveRoleCompanies: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    startCompanyBrainGeneration: vi.fn(),
    submitMessage: vi.fn(),
    editCompanyBrain: vi.fn(),
    publishCampaignMembers: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadReadyPool: vi.fn().mockResolvedValue({ outcome: "actor_forbidden" }),
    dismissPublicationBatchSummary: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadCampaignMembersSnapshot: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    registerEnrichmentWork: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    claimEnrichmentAttempt: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    completeEnrichmentAttempt: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    failEnrichmentAttempt: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    failUnadmittedEnrichmentWork: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    haltEnrichmentBatch: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    currentEnrichmentPolicy: vi.fn().mockResolvedValue(null),
    reserveEnrichmentDelivery: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    acknowledgeEnrichmentDelivery: vi
      .fn()
      .mockResolvedValue({ outcome: "stale" }),
    recoverEnrichmentWork: vi.fn().mockResolvedValue({
      batchesExamined: 0,
      workItemsExamined: 0,
      parentDeliveries: [],
      childDeliveries: [],
    }),
    loadEnrichmentIntent: vi.fn().mockResolvedValue({ outcome: "unavailable" }),
    listEnrichmentWork: vi.fn().mockResolvedValue({ outcome: "unavailable" }),
    loadEnrichmentConnectionSummary: async () => null,
    loadCrustCapabilitySummary: async () => null,
    reserveEnrichmentDiscoveryProbe: async () => ({ outcome: "unavailable" }),
    settleEnrichmentDiscoveryProbe: async () => ({ outcome: "unavailable" }),
    reserveCrustCapabilityProbe: async () => ({ outcome: "unavailable" }),
    settleCrustCapabilityProbe: async () => ({ outcome: "unavailable" }),
    latchEnrichmentDiscoveryBilling: async () => ({ outcome: "unavailable" }),
    loadExportReplay: vi.fn(),
    loadExportCandidates: vi.fn(),
    commitExport: vi.fn(),
    loadCommittedExport: vi.fn(),
    loadExportHistory: vi.fn(),
    retryEnrichmentBatch: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    invalidateContactMethodForBounce: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    listReleaseCampaigns: vi.fn(),
    listOpenReleaseBatches: vi.fn(),
    loadReleaseBatch: vi.fn(),
    loadReleaseOpening: vi.fn(),
    checkReleaseSafety: vi.fn(),
    releaseMembers: vi.fn(),
    requestReleaseDayAuthorization: vi.fn(),
    enqueueLeadsAddControl: vi.fn(),
    claimLeadsAddControl: vi.fn(),
    recoverPreDispatchLeadsAddControl: vi.fn(),
    markLeadsAddDispatched: vi.fn(),
    settleLeadsAddControl: vi.fn(),
    retryLeadsAddControl: vi.fn(),
    settleNotDispatchedLeadsAdd: vi.fn(),
    settleTerminalLeadsAddFailure: vi.fn(),
    settleLeadsAddBatch: vi.fn(),
    settlePendingEnrollments: vi.fn(),
    claimEnrollmentControl: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    listEnrollmentControlOperatorAttention: vi.fn().mockResolvedValue([]),
    listEnrollmentControlRecovery: vi.fn().mockResolvedValue([]),
    markEnrollmentControlDispatched: vi.fn().mockResolvedValue("stale_claim"),
    recordEnrollmentControlFailure: vi.fn().mockResolvedValue("not_found"),
    releaseEnrollmentControlClaim: vi.fn().mockResolvedValue("stale_claim"),
    settleEnrollmentControl: vi.fn().mockResolvedValue({
      outcome: "not_found",
      unconfirmedAttempts: 0,
    }),
    admitEmailRead: vi.fn().mockResolvedValue({ outcome: "lease_lost" }),
    claimNext: vi.fn().mockResolvedValue(null),
    settle: vi.fn().mockResolvedValue("lease_lost"),
    commitPage: vi.fn(),
    adopt: vi.fn().mockResolvedValue("conflict"),
    load: vi.fn().mockResolvedValue(null),
    refreshLifecycle: vi.fn().mockResolvedValue("conflict"),
    mergeDeliveryLag: vi.fn().mockResolvedValue("conflict"),
    acknowledgeEvidence: vi.fn(),
    listRelevant: vi.fn().mockResolvedValue([]),
    acceptInstantlyWebhook: vi.fn(),
    claimSendingWebhooks: vi.fn().mockResolvedValue([]),
    finalizeSendingWebhook: vi.fn(),
    findSendingEnrollment: vi.fn(),
    hasInstantlyWebhookConnection: vi.fn().mockResolvedValue(false),
    recordSendingObservation: vi.fn(),
    recordHardBounceEvidence: vi.fn(),
    markSendingObservationApplied: vi.fn(),
    recordSendingWebhookFailure: vi.fn(),
    redactExpiredSendingWebhookPayloads: vi.fn().mockResolvedValue([]),
    redactExpiredSendingOutboundEvidence: vi.fn().mockResolvedValue(0),
    acknowledge: vi.fn(),
    bindConversationThread: vi.fn(),
    ensureConversation: vi.fn(),
    recordReply: vi.fn(),
    recordUnattributedInbound: vi.fn(),
    recordInboundObservation: vi.fn(),
    recoverDue: vi.fn().mockResolvedValue([]),
    backfill: vi.fn(),
    acceptReplyHandoff: vi.fn(),
    listReplyHandoffsDueForTriage: vi.fn(),
    requestReplyClassification: vi.fn(),
    claimReplyClassification: vi.fn(),
    completeReplyClassification: vi.fn(),
    failReplyClassification: vi.fn(),
    deadLetterReplyClassification: vi.fn(),
    listRepliesDueForClassification: vi.fn(),
    openTriageThread: vi.fn(),
    relabelTriageThread: vi.fn(),
    annotateReplyLabelEvent: vi.fn(),
    tagTriageThread: vi.fn(),
    loadTriageInbox: vi.fn(),
    loadTriageCounts: vi.fn(),
    loadTriageBadge: vi.fn(),
    loadTriageThread: vi.fn(),
    loadSendSnapshot: vi.fn().mockResolvedValue(null),
    loadCompletionSnapshot: vi.fn().mockResolvedValue(null),
    markObservationApplied: vi.fn(),
    recordSendConfirmed: vi.fn(),
    recordSequenceCompleted: vi.fn(),
    settleAttribution: vi.fn(),
    listProviderCampaignRecoveryCandidates: vi.fn().mockResolvedValue([]),
    reconcileSequenceCompletions: vi.fn().mockResolvedValue(0),
    recordProviderCampaignRecovery: vi.fn(),
    listSuppressedLeadRecoveryCandidates: vi.fn().mockResolvedValue([]),
    recordSuppressedLeadRecovery: vi.fn(),
    loadMailboxSendingBlock: vi.fn(),
    loadCampaignSendingState: vi.fn().mockResolvedValue({
      kind: "unavailable",
    }),
    loadSettingsSendingHealth: vi.fn(),
    listMailboxHealthEvaluationCandidates: vi.fn().mockResolvedValue([]),
    evaluateMailboxHealth: vi.fn(),
    stopEnrollment: vi.fn(),
    resumeEnrollment: vi.fn(),
    reassignEnrollment: vi.fn(),
    resumeMailboxSends: vi.fn(),
    loadCompatibilityReviewBase: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    confirmCompatibilityReview: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    loadStrategyExecutionReadiness: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    loadSourcingCandidateEvaluation: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    loadSourcingEvaluationInput: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    failSourcingEvaluationInputTooLarge: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    claimSourcingEvaluation: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    markSourcingEvaluationCalling: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    settleSourcingEvaluation: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    loadSourcingEvaluationAttemptState: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    loadSourcingRunHistory: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    loadSourcingRunResultsPage: vi
      .fn()
      .mockResolvedValue({ outcome: "no_runs" }),
    commitCandidateImport: vi.fn(),
    repairCandidateImportRow: vi.fn(),
    loadCandidateImports: vi.fn(),
    registerCandidateImportWorkflow: vi.fn(),
    admitCandidateImportLookup: vi.fn(),
    admitStrategyIndexedPreflight: vi.fn(),
    settleStrategyIndexedPreflight: vi.fn(),
    loadStrategyPoolProbeBasis: vi.fn(),
    admitStrategyPoolProbe: vi.fn(),
    settleStrategyPoolProbe: vi.fn(),
    loadStrategyGenerationRefinement: vi.fn(),
    recordStrategyGenerationCandidate: vi.fn(),
    advanceStrategyGenerationRefinement: vi.fn(),
    loadStrategyGenerationCandidate: vi.fn(),
    supersedeStrategyGenerationCandidates: vi.fn(),
    admitStrategyCandidatePoolProbe: vi.fn(),
    loadStrategyCandidatePoolEvidence: vi.fn(),
    recordStrategyGenerationRoutePools: vi.fn(),
    loadStrategyLocationRuleCoverage: vi.fn(),
    loadSourcingRunHardExclusions: vi.fn(),
    registerEmployerFactRequests: vi.fn(),
    admitEmployerFactCall: vi.fn(),
    settleEmployerFactCall: vi.fn(),
    recoverSourcingEmployerFacts: vi.fn(),
    admitCompanyCohortCall: vi.fn(),
    admitCompanyCohortPersonProbe: vi.fn(),
    allocateSourcingRunRoutes: vi.fn(),
    failStrategyGenerationAfterRefusals: vi.fn(),
    settleCompanyCohortCall: vi.fn(),
    refuseCompanyCohortRoute: vi.fn(),
    loadSourcingRunEmployerFactsSummary: vi.fn(),
    importCompanyEvents: vi.fn(),
    loadCompanyEvents: vi.fn(),
    ingestCompanyEvents: vi.fn(),
    registerSourcingSignalProbes: vi.fn(),
    admitSourcingSignalProbeCall: vi.fn(),
    settleSourcingSignalProbeCall: vi.fn(),
    registerSourcingEnrichmentWork: vi.fn(),
    skipSourcingEnrichmentWork: vi.fn(),
    requestSourcingRunEnrichment: vi.fn(),
    admitSourcingEnrichmentCall: vi.fn(),
    settleSourcingEnrichmentCall: vi.fn(),
    recoverSourcingEnrichmentWork: vi.fn(),
    loadCandidateSignalInputs: vi.fn(),
    settleCandidateSignalEvaluations: vi.fn(),
    loadCandidateImportWorkPage: vi.fn(),
    settleCandidateImportRow: vi.fn(),
    surfaceCandidateImportResults: vi.fn(),
    claimStrategyExpansion: vi.fn(),
    deadLetterStrategyExpansion: vi.fn(),
    confirmStrategyExpansion: vi.fn(),
    loadStrategyExpansion: vi.fn(),
    rejectStrategyExpansion: vi.fn(),
    requestStrategyExpansion: vi.fn(),
    settleStrategyExpansion: vi.fn(),
    acceptStrategyFeedbackReview: vi.fn(),
    claimStrategyFeedbackReview: vi.fn(),
    deadLetterStrategyFeedbackReview: vi.fn(),
    loadStrategyFeedbackReview: vi.fn(),
    rejectStrategyFeedbackReview: vi.fn(),
    requestStrategyFeedbackReview: vi.fn(),
    settleStrategyFeedbackReview: vi.fn(),
  } satisfies Database;
}

async function expectJson(response: Response, expected: unknown) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(await response.json()).toEqual(expected);
}

describe("web readiness route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadConfig.mockReturnValue(config);
    vi.setSystemTime(new Date("2026-08-28T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([undefined, "", "wrong-token"])(
    "rejects an invalid bearer credential without touching the database",
    async (token) => {
      const request =
        token === undefined
          ? new Request("https://staging.provena.example/api/ready")
          : readinessRequest(token);

      const response = await GET(request);

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      await expectJson(response, { status: "unauthorized" });
      expect(createRuntimeDatabase).not.toHaveBeenCalled();
    },
  );

  it("returns the compatible schema revision and closes the database", async () => {
    const database = databaseHandle({
      currentRevision: revision,
      minimumRuntimeRevision,
      status: "compatible",
    });
    createRuntimeDatabase.mockReturnValue(database);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(200);
    await expectJson(response, {
      minimumRuntimeSchemaRevision: minimumRuntimeRevision,
      runtimeMaximumSchemaRevision: MAX_SCHEMA_REVISION,
      runtimeMinimumSchemaRevision: WEB_MIN_SCHEMA_REVISION,
      schemaRevision: revision,
      sendingReleaseEnabled: false,
      status: "ready",
    });
    expect(createRuntimeDatabase).toHaveBeenCalledWith(config.databaseUrl, {
      runtime: "web-readiness",
    });
    expect(database.checkSchemaCompatibility).toHaveBeenCalledOnce();
    expect(database.close).toHaveBeenCalledOnce();
  });

  it("reports the resolved sending release state", async () => {
    loadConfig.mockReturnValue({ ...config, sendingReleaseEnabled: true });
    createRuntimeDatabase.mockReturnValue(
      databaseHandle({
        currentRevision: revision,
        minimumRuntimeRevision,
        status: "compatible",
      }),
    );

    const response = await GET(readinessRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      sendingReleaseEnabled: true,
      status: "ready",
    });
  });

  it("reports an incompatible schema after closing the database", async () => {
    const database = databaseHandle({ status: "incompatible" });
    createRuntimeDatabase.mockReturnValue(database);
    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "schema_incompatible",
      status: "unavailable",
    });
    expect(database.close).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledWith(
      { reason: "schema_incompatible" },
      "readiness_failed",
    );
  });

  it("maps a database failure to one safe response and still closes", async () => {
    const database = databaseHandle({
      currentRevision: revision,
      minimumRuntimeRevision,
      status: "compatible",
    });
    vi.mocked(database.checkSchemaCompatibility).mockRejectedValue(
      new Error("postgresql://secret@database.invalid"),
    );
    createRuntimeDatabase.mockReturnValue(database);
    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "database_unreachable",
      status: "unavailable",
    });
    expect(database.close).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.error.mock.calls[0]).not.toContain("secret");
  });

  it("treats a failed database close as unavailable", async () => {
    const database = databaseHandle({
      currentRevision: revision,
      minimumRuntimeRevision,
      status: "compatible",
    });
    vi.mocked(database.close).mockRejectedValue(new Error("close failed"));
    createRuntimeDatabase.mockReturnValue(database);
    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "database_unreachable",
      status: "unavailable",
    });
    expect(database.close).toHaveBeenCalledOnce();
  });

  it("maps invalid runtime configuration to initializing", async () => {
    loadConfig.mockImplementation(() => {
      throw new Error("DATABASE_URL=postgresql://secret");
    });
    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "initializing",
      status: "unavailable",
    });
    expect(createRuntimeDatabase).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      { reason: "initializing" },
      "readiness_failed",
    );
    expect(logger.error.mock.calls[0]).not.toContain("secret");
  });
});

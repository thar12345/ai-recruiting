// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadWorkflowsReadinessConfig } from "@provena/config/workflows-readiness";
import {
  createDatabase,
  MAX_SCHEMA_REVISION,
  WORKER_MIN_SCHEMA_REVISION,
  type Database,
} from "@provena/database";

import { workflowsLogger } from "../../../observability";

import { GET } from "./route";

vi.mock("@provena/config/workflows-readiness", () => ({
  loadWorkflowsReadinessConfig: vi.fn(),
}));

vi.mock("@provena/database", () => ({
  createDatabase: vi.fn(),
  MAX_SCHEMA_REVISION: "20260830115000",
  WORKER_MIN_SCHEMA_REVISION: "20260828111059",
}));

vi.mock("../../../observability", () => ({
  workflowsLogger: { error: vi.fn() },
}));

const config = Object.freeze({
  appEnv: "staging",
  appVersion: "0123456789abcdef0123456789abcdef01234567",
  databaseUrl:
    "postgresql://provena_worker_login_blue.project:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
  healthcheckToken: "test-only-healthcheck-token",
  contactEnrichmentEnabled: false,
  instantlyProviderExecutionEnabled: false,
  snd06InactiveCampaignEnabled: false,
  sendingReleaseEnabled: false,
  slackClientApprovalEnabled: false,
} as const);

const loadConfig = vi.mocked(loadWorkflowsReadinessConfig);
const createRuntimeDatabase = vi.mocked(createDatabase);
const logger = vi.mocked(workflowsLogger);

function readinessRequest(token: string = config.healthcheckToken): Request {
  return new Request("https://workflows-staging.provena.example/api/ready", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

function databaseHandle(
  compatibility: Awaited<ReturnType<Database["checkSchemaCompatibility"]>>,
) {
  return {
    claimCompensation: vi.fn(),
    deadLetterCompensation: vi.fn(),
    settleCompensation: vi.fn(),
    loadCandidateCompensations: vi.fn(),
    loadSourcingCompensationPolicy: vi.fn(),
    loadLinkedInControlState: vi.fn(),
    pauseLinkedInRole: vi.fn(),
    stopLinkedInEnrollment: vi.fn(),
    loadLinkedInControlIntents: vi.fn(),
    claimLinkedInControlExecutions: vi.fn(),
    markLinkedInControlDispatching: vi.fn(),
    recordLinkedInControlDraftInactive: vi.fn(),
    recordLinkedInControlResult: vi.fn(),
    loadLinkedInControlSpecification: vi.fn(),
    loadLinkedInControlExecutions: vi.fn(),
    resumeLinkedInRole: vi.fn(),
    ensureLinkedInStageParticipation: vi.fn(),
    ensureLinkedInDeliveryEffectSubject: vi.fn(),
    recordLinkedInDeliveryEffectEvidence: vi.fn(),
    loadLinkedInDeliveryControlTargets: vi.fn(),
    claimLinkedInDeliverySlots: vi.fn(),
    admitLinkedInDeliveryEffect: vi.fn(),
    markLinkedInDeliveryDispatching: vi.fn(),
    recordLinkedInDeliveryResult: vi.fn(),
    claimLinkedInDeliveryObservations: vi.fn(),
    settleLinkedInDeliveryObservation: vi.fn(),
    claimLinkedInInboxPoll: vi.fn(),
    settleLinkedInInboxDiscovery: vi.fn(),
    settleLinkedInInboxThread: vi.fn(),
    failLinkedInInboxPoll: vi.fn(),
    redactLinkedInInboxObservations: vi.fn(),
    reduceLinkedInInboundObservation: vi.fn(),
    loadLinkedInTriageReplyState: vi.fn(),
    requestLinkedInTriageReply: vi.fn(),
    claimLinkedInTriageReply: vi.fn(),
    markLinkedInTriageReplyDispatching: vi.fn(),
    recordLinkedInTriageReplyResult: vi.fn(),
    expediteLinkedInReplyPoll: vi.fn(),
    sweepLinkedInTriageReplies: vi.fn(),
    listLinkedInTriageRepliesDue: vi.fn(),
    releaseLinkedInPreContactReservation: vi.fn(),
    loadLinkedInAdmissionStatus: vi.fn(),
    loadLinkedInMemberFacts: vi.fn(),
    activateLinkedInRole: vi.fn(),
    admitLinkedInCandidate: vi.fn(),
    listPendingLinkedInAdmissions: vi.fn(),
    loadLinkedInStagePreparations: vi.fn(),
    listPendingLinkedInStageRequests: vi.fn(),
    requestLinkedInStagePreparation: vi.fn(),
    requestLinkedInStageForEnrollment: vi.fn(),
    claimLinkedInStagePreparation: vi.fn(),
    authorizeLinkedInStageEffect: vi.fn(),
    recordLinkedInStageEffect: vi.fn(),
    settleLinkedInStagePreparation: vi.fn(),
    recoverLinkedInStagePreparations: vi.fn(),
    claimLinkedInAccountHealth: vi.fn(),
    settleLinkedInAccountHealth: vi.fn(),
    attachClientLinkedInSender: vi.fn(),
    loadClientLinkedInSetup: vi.fn(),
    commandClientLinkedInInvitation: vi.fn(),
    loadClientLinkedInInvitation: vi.fn(),
    claimClientLinkedInAttempt: vi.fn(),
    settleClientLinkedInAttempt: vi.fn(),
    loadLinkedInSequence: vi.fn(),
    saveLinkedInSequence: vi.fn(),
    reviewLinkedInSequence: vi.fn(),
    bindsPreparedRequestHash: true,
    admit: vi.fn().mockResolvedValue({ outcome: "unavailable" }),
    applyRoleBrainDiff: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    claim: vi.fn().mockResolvedValue([]),
    claimCampaignCopyDraft: vi.fn(),
    completeCampaignCopyDraft: vi.fn(),
    deadLetterCampaignCopyDraft: vi.fn(),
    failCampaignCopyDraft: vi.fn(),
    requestCampaignCopyDraft: vi.fn(),
    admitExaCompanyLookup: vi.fn(),
    admitSourcingChatLookup: vi.fn(),
    claimSourcingChatTurn: vi.fn(),
    claimSourcingChatTurnV2: vi.fn(),
    completeSourcingChatTurn: vi.fn(),
    completeSourcingChatTurnEnvelope: vi.fn(),
    deadLetterSourcingChatTurn: vi.fn(),
    failSourcingChatTurn: vi.fn(),
    recordExaCompanyLookupCooldown: vi.fn(),
    recordSourcingChatTurnProgress: vi.fn(),
    recordSourcingChatTurnSpend: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
    recordSourcingSystemTurn: vi.fn(),
    requestSourcingChatTurn: vi.fn(),
    stopSourcingChatTurn: vi.fn(),
    claimSourcingRun: vi.fn(),
    completeSourcingRun: vi.fn(),
    deadLetterSourcingRun: vi.fn(),
    failSourcingRun: vi.fn(),
    loadSourcingRunResultsPage: vi.fn(),
    persistSourcingRunChunk: vi.fn(),
    requestSourcingRun: vi.fn(),
    findRequestedSourcingRun: vi.fn(),
    requestSourcingRunRescore: vi.fn(),
    stopSourcingRun: vi.fn(),
    claimSourcingScanPage: vi.fn(),
    markSourcingScanPageDispatched: vi.fn(),
    settleSourcingScanPage: vi.fn(),
    deadLetterSourcingScan: vi.fn(),
    admitExaRequest: vi.fn(),
    ensureGlobalProviderConnectionId: vi.fn(),
    persistExaSourcingRunChunk: vi.fn(),
    recordExaRateCooldown: vi.fn(),
    settleExaSourcingRunPage: vi.fn(),
    requestLinkedInImport: vi.fn(),
    loadLinkedInImports: vi.fn(),
    loadLinkedInImportsByThread: vi.fn(),
    loadLinkedInImportStatus: vi.fn(),
    claimLinkedInImportRow: vi.fn(),
    settleLinkedInImportRow: vi.fn(),
    completeLinkedInImport: vi.fn(),
    deadLetterLinkedInImport: vi.fn(),
    beginSourcingRunEvaluation: vi.fn(),
    beginSourcingJudgementBatch: vi.fn(),
    settleSourcingJudgementBatch: vi.fn(),
    finalizeSourcingRunEvaluation: vi.fn(),
    claimCompanyBrainGeneration: vi.fn().mockResolvedValue({
      outcome: "not_found",
      versionId: null,
      errorCode: null,
    }),
    claimCompanyBrainOutboxEvents: vi.fn().mockResolvedValue([]),
    claimRoleBrainDiff: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    claimRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    completeRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    completeRoleBrainDiff: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    completeCompanyBrainGeneration: vi.fn().mockResolvedValue({
      contentState: null,
      itemCount: 0,
      outcome: "claim_lost",
      sourceCount: 0,
      versionId: null,
    }),
    deadLetterCompanyBrainGeneration: vi.fn().mockResolvedValue({
      outcome: "not_eligible",
    }),
    failRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    failCompanyBrainGeneration: vi.fn().mockResolvedValue({
      jobStatus: null,
      outcome: "claim_lost",
    }),
    failCompanyBrainOutboxEvent: vi.fn().mockResolvedValue("claim_lost"),
    heartbeatCompanyBrainGeneration: vi.fn().mockResolvedValue({
      outcome: "claim_lost",
    }),
    markPublished: vi.fn().mockResolvedValue("claim_lost"),
    markCompanyBrainOutboxPublished: vi.fn().mockResolvedValue("claim_lost"),
    claimProviderEffect: vi.fn().mockResolvedValue({ outcome: "in_flight" }),
    completeProviderEffect: vi.fn().mockResolvedValue(undefined),
    failProviderEffect: vi.fn().mockResolvedValue(undefined),
    markProviderEffectAmbiguous: vi.fn().mockResolvedValue(undefined),
    releaseProviderEffect: vi.fn().mockResolvedValue(undefined),
    listMailboxesForSync: vi.fn().mockResolvedValue([]),
    loadProviderConnectionStatus: vi.fn().mockResolvedValue(null),
    recordProviderConnectionProbe: vi.fn().mockResolvedValue(undefined),
    recordSendingMailboxIdentityObservation: vi
      .fn()
      .mockResolvedValue("verified"),
    recordSendingInboxObservation: vi.fn().mockResolvedValue({
      domainStatus: "requested",
      inboxStatus: "not_started",
    }),
    recordSendingInboxProvisioned: vi.fn().mockResolvedValue({
      providerMappingId: "00000000-0000-4000-8000-000000000001",
    }),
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
    loadRoleSendingIntent: vi.fn().mockResolvedValue(null),
    loadRoleSendingMailboxIntent: vi.fn().mockResolvedValue(null),
    recordSendingDomainOrdered: vi.fn().mockResolvedValue({
      providerMappingId: "00000000-0000-4000-8000-000000000001",
    }),
    recordSendingDomainFailed: vi.fn().mockResolvedValue(undefined),
    recordSendingInboxOrderFailed: vi.fn().mockResolvedValue(undefined),
    raise: vi.fn().mockResolvedValue(undefined),
    recordFailure: vi.fn().mockResolvedValue("claim_lost"),
    requestRoleBrainGeneration: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    requestRoleBrainDiff: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    retryRoleBrainDiff: vi.fn(),
    recoverCompanyBrainGenerations: vi.fn().mockResolvedValue([]),
    enqueueDueCompanyBrainRefreshes: vi.fn().mockResolvedValue([]),
    registerCompanyBrainWorkflowRun: vi.fn().mockResolvedValue({
      jobStatus: null,
      outcome: "not_found",
      versionId: null,
    }),
    retryCompanyBrainGeneration: vi.fn(),
    requestCompanyBrainRefresh: vi.fn(),
    startCompanyBrainGeneration: vi.fn(),
    createCompany: vi.fn(),
    editCompanyBrain: vi.fn(),
    addAllowlistMember: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    addRoleSendingMailbox: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    applyCompanySuppression: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    approveRoleBrain: vi.fn().mockResolvedValue({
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
    close: vi.fn().mockResolvedValue(undefined),
    createDraftRole: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    deadLetterRoleBrainGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    deadLetterRoleBrainDiff: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    decideRoleBrainDiff: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    failRoleBrainDiff: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    findActiveMember: vi.fn().mockResolvedValue(null),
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
    loadActingMember: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCompanyBrain: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCompanyDataUsePolicies: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCompanyIdentity: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    loadCompanyIdentityById: vi.fn().mockResolvedValue({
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
    loadSourcingWorkspace: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    saveSourcingStrategyEdit: vi.fn().mockResolvedValue({
      lockVersion: null,
      outcome: "actor_forbidden",
      strategyId: null,
      versionId: null,
      versionNumber: null,
    }),
    applySourcingAnalysisSuggestion: vi.fn(),
    setSourcingAnalysisSuggestionStatus: vi.fn(),
    setSourcingStrategyApproval: vi.fn().mockResolvedValue({
      latestApprovedVersionId: null,
      lockVersion: null,
      outcome: "actor_forbidden",
      strategyId: null,
    }),
    createSourcingChatThread: vi.fn().mockResolvedValue({
      lockVersion: null,
      outcome: "actor_forbidden",
      strategyId: null,
      threadNumber: null,
    }),
    renameSourcingChatThread: vi.fn().mockResolvedValue({
      lockVersion: null,
      outcome: "actor_forbidden",
      strategyId: null,
      title: null,
    }),
    archiveSourcingChatThread: vi.fn().mockResolvedValue({
      archivedAt: null,
      lockVersion: null,
      outcome: "actor_forbidden",
      strategyId: null,
    }),
    restoreSourcingChatThread: vi.fn().mockResolvedValue({
      lockVersion: null,
      outcome: "actor_forbidden",
      strategyId: null,
    }),
    loadCampaignSendingState: vi.fn().mockResolvedValue({
      kind: "unavailable",
    }),
    loadRoleOutreachSetup: vi.fn().mockResolvedValue(null),
    loadSendingConnectionSummary: vi.fn().mockResolvedValue(null),
    loadSettingsSendingHealth: vi.fn(),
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
    loadReusableCompanySendingDomains: vi.fn(),
    reuseCompanySendingDomain: vi.fn(),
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
    revokeAllowlistMember: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    searchActiveRoleCompanies: vi.fn().mockResolvedValue({
      outcome: "actor_forbidden",
    }),
    publishCampaignMembers: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadReadyPool: vi.fn().mockResolvedValue({ outcome: "actor_forbidden" }),
    dismissPublicationBatchSummary: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    acknowledgeCampaignBounces: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    requestAgentTurn: vi.fn().mockResolvedValue({ outcome: "actor_forbidden" }),
    recordAgentTurnStep: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    beginAgentToolCall: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    settleAgentToolCall: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    completeAgentTurn: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    failAgentTurn: vi.fn().mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentTurnControl: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentTurnContext: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    stopAgentTurn: vi.fn().mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentConversation: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentConversationHead: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    findAgentConversationForRole: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentTurnAudit: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    withAgentContext: vi.fn(),
    loadChatPilotEnrollment: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    createAgentProposedAction: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    beginAgentProposedAction: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    settleAgentProposedAction: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentProposedActionOrigin: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentProposedAction: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    dismissAgentProposedAction: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentJobWatches: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    listAgentWaitingJobs: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    beginAgentCompanyLookup: vi.fn().mockResolvedValue({ outcome: "stale" }),
    recordAgentCompanyLookupCost: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" }),
    loadAgentSourcingBrief: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    saveAgentSourcingBrief: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentConversationGroundedCompanies: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    saveAgentSourcingSearch: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadSourcingRunHiddenVerdicts: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentPackSuppression: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentSourcingThread: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    loadAgentSourcingFeedback: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    listAgentConversations: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    renameAgentConversation: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    archiveAgentConversation: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    restoreAgentConversation: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    setAgentConversationFocus: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    markAgentConversationViewed: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    setAgentConversationVisibility: vi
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
    retryEnrichmentBatch: vi
      .fn()
      .mockResolvedValue({ outcome: "actor_forbidden" }),
    invalidateContactMethodForBounce: vi
      .fn()
      .mockResolvedValue({ outcome: "unavailable" }),
    listScopedSendingSyncMailboxes: vi.fn(),
    listScopedSendingDayCommands: vi.fn(),
    listScopedSendingReleaseCampaigns: vi.fn(),
    listScopedSendingOpenBatches: vi.fn(),
    listScopedSendingWork: vi.fn(),
    loadScopedSendingProviderScope: vi.fn(),
    loadNextScopedSendingDayControl: vi.fn(),
    admitScopedSendingControl: vi.fn(),
    listScopedSendingDayRenewals: vi.fn(),
    restoreExpiredScopedSendingCalendar: vi.fn(),
    listScopedSendingStops: vi.fn(),
    loadScopedSendingStopControl: vi.fn(),
    claimScopedSendingStopControl: vi.fn(),
    recheckScopedSendingStopControl: vi.fn(),
    settleScopedSendingStopControl: vi.fn(),
    readScopedSendingStopSettlement: vi.fn(),
    recordScopedSendingFailure: vi.fn(),
    admitSendingReleaseEffect: vi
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
    stopEnrollment: vi.fn(),
    resumeEnrollment: vi.fn(),
    reassignEnrollment: vi.fn(),
    resumeMailboxSends: vi.fn(),
    loadSourcingRunReviewFacets: vi.fn(),
    loadSourcingCardProfiles: vi.fn(),
    loadSourcingDuplicateDecisionRows: vi.fn(),
    loadSourcingVersionRequirementLabels: vi.fn(),
    loadAgentSourcingPacks: vi.fn(),
    loadAgentSourcingResults: vi.fn(),
    loadAgentRoleBrief: vi.fn(),
    loadSourcingStatus: vi.fn(),
    recordCandidateStage: vi.fn(),
    loadRoleCandidateStages: vi.fn(),
    loadRoleCandidates: vi.fn(),
    loadRoleCandidateDetail: vi.fn(),
    loadSourcingLabelQueue: vi.fn(),
    labelSourcingSample: vi.fn(),
    loadUnfinishedCandidateReviewRuns: vi.fn(),
    switchReviewedCandidateToApproved: vi.fn(),
    switchReviewedCandidateToRejected: vi.fn(),
    loadCandidateDecisionSwitches: vi.fn(),
    approveReviewedCandidate: vi.fn(),
    rejectReviewedCandidate: vi.fn(),
    loadMailboxSendingBlock: vi.fn(),
    listMailboxHealthEvaluationCandidates: vi.fn().mockResolvedValue([]),
    evaluateMailboxHealth: vi.fn().mockResolvedValue({
      outcome: "unknown",
      reason: "insufficient_complete_days",
    }),
    claimEnrollmentControl: vi.fn().mockResolvedValue({ outcome: "not_found" }),
    listEnrollmentControlOperatorAttention: vi.fn().mockResolvedValue([]),
    listEnrollmentControlRecovery: vi.fn().mockResolvedValue([]),
    markEnrollmentControlDispatched: vi.fn().mockResolvedValue("stale_claim"),
    recordEnrollmentControlFailure: vi.fn().mockResolvedValue("stale_claim"),
    releaseEnrollmentControlClaim: vi.fn().mockResolvedValue("stale_claim"),
    settleEnrollmentControl: vi
      .fn()
      .mockResolvedValue({ outcome: "not_found", unconfirmedAttempts: 0 }),
    admitEmailRead: vi.fn().mockResolvedValue({ outcome: "lease_lost" }),
    claimNext: vi.fn().mockResolvedValue(null),
    settle: vi.fn().mockResolvedValue("lease_lost"),
    commitPage: vi.fn(),
    recordInboundObservation: vi.fn(),
    reconcileSequenceCompletions: vi.fn().mockResolvedValue(0),
    listProviderCampaignRecoveryCandidates: vi.fn().mockResolvedValue([]),
    recordProviderCampaignRecovery: vi.fn(),
    listSuppressedLeadRecoveryCandidates: vi.fn().mockResolvedValue([]),
    recordSuppressedLeadRecovery: vi.fn(),
    adopt: vi.fn().mockResolvedValue("conflict"),
    load: vi.fn().mockResolvedValue(null),
    refreshLifecycle: vi.fn().mockResolvedValue("conflict"),
    mergeDeliveryLag: vi.fn().mockResolvedValue("conflict"),
    acknowledgeEvidence: vi.fn(),
    acceptInstantlyWebhook: vi.fn(),
    claimSendingWebhooks: vi.fn().mockResolvedValue([]),
    finalizeSendingWebhook: vi.fn(),
    findSendingEnrollment: vi.fn(),
    hasInstantlyWebhookConnection: vi.fn().mockResolvedValue(false),
    recordSendingObservation: vi.fn(),
    recordStopEcho: vi.fn(),
    recordHardBounceEvidence: vi.fn(),
    markSendingObservationApplied: vi.fn(),
    recordSendingWebhookFailure: vi.fn(),
    acceptSlackEvent: vi.fn(),
    claimSlackEvents: vi.fn().mockResolvedValue([]),
    finalizeSlackEvent: vi.fn(),
    recordSlackEventFailure: vi.fn(),
    recordSlackInviteEvent: vi.fn(),
    recordSubmissionCardPermalink: vi.fn(),
    deferSubmissionDelivery: vi.fn(),
    loadSubmissionDelivery: vi.fn(),
    claimSubmissionDelivery: vi.fn(),
    settleSubmissionDelivery: vi.fn(),
    recordSubmissionTranscriptChunk: vi.fn(),
    recordSubmissionTranscriptPosted: vi.fn(),
    markSubmissionCardUpdated: vi.fn(),
    listSubmissionDeliveriesToResume: vi.fn(),
    claimInterestedReplyAlert: vi.fn(),
    enqueueLandingSearchRequest: vi.fn(),
    claimLandingSearchRequest: vi.fn(),
    settleLandingSearchRequest: vi.fn(),
    settleInterestedReplyAlert: vi.fn(),
    deadLetterInterestedReplyAlert: vi.fn(),
    listInterestedReplyAlertsToResume: vi.fn(),
    authorizeSlackAction: vi.fn(),
    recordSubmissionDecision: vi.fn(),
    recordSubmissionDecisionCorrection: vi.fn(),
    loadSubmissionClientState: vi.fn(),
    loadRoleSubmissions: vi.fn(),
    loadTriageThreadWithClientState: vi.fn(),
    loadOperatorTasks: vi.fn(),
    countOpenOperatorTasks: vi.fn(),
    dismissOperatorTask: vi.fn(),
    restoreOperatorTask: vi.fn(),
    loadLinkedInSenderTasks: vi.fn(),
    countOpenLinkedInSenderTasks: vi.fn(),
    dismissLinkedInSenderTask: vi.fn(),
    restoreLinkedInSenderTask: vi.fn(),
    loadCompanyLinkedInSenderIncidents: vi.fn(),
    loadRoleLinkedInSenderIncident: vi.fn(),
    changeLinkedInSenderIncidentOwner: vi.fn(),
    recordSlackThreadMessage: vi.fn(),
    recordSlackMessageRevision: vi.fn(),
    markSubmissionDecisionCardUpdated: vi.fn(),
    listSlackSubmissionThreads: vi.fn(),
    loadSubmissionDecisionCard: vi.fn(),
    loadSlackThreadContext: vi.fn(),
    raisePendingClientChaseTasks: vi.fn(),
    loadMemberSendingFacetsWithClientDecisions: vi.fn(),
    loadSubmissionDeliveryState: vi.fn(),
    withdrawSubmission: vi.fn(),
    retrySubmissionDelivery: vi.fn(),
    loadSlackChannelRequest: vi.fn(),
    settleSlackChannelRequest: vi.fn(),
    loadSlackChannelForWorker: vi.fn(),
    recordSlackInviteResent: vi.fn(),
    settleSlackChannelMemberInvite: vi.fn(),
    loadCompanySlackChannel: vi.fn(),
    loadSlackConnectionSummary: vi.fn(),
    requestSlackChannel: vi.fn(),
    resendSlackInvitation: vi.fn(),
    requestSlackChannelMember: vi.fn(),
    requestSlackChannelCheck: vi.fn(),
    listSlackChannelsToCheck: vi.fn().mockResolvedValue([]),
    recordSlackConnectionProbe: vi.fn(),
    recordSlackChannelObservation: vi.fn(),
    redactExpiredSendingWebhookPayloads: vi.fn().mockResolvedValue(0),
    listRetryableSendingAttribution: vi.fn().mockResolvedValue([]),
    retryRetainedSendingAttribution: vi.fn().mockResolvedValue("ineligible"),
    redactExpiredSendingOutboundEvidence: vi.fn().mockResolvedValue(0),
    redactExpiredFilteredProfileSnapshots: vi.fn().mockResolvedValue(0),
    redactExpiredAutonomousRejectProfiles: vi.fn().mockResolvedValue(0),
    redactExpiredAgentTranscripts: vi
      .fn()
      .mockResolvedValue({ providerStatesCleared: 0, toolCallsRedacted: 0 }),
    drawSourcingLabelSamples: vi
      .fn()
      .mockResolvedValue({ runsDrawn: 0, samplesDrawn: 0 }),
    acknowledge: vi.fn(),
    bindConversationThread: vi.fn(),
    ensureConversation: vi.fn(),
    recordReply: vi.fn(),
    recordReplyContent: vi.fn(),
    recordUnattributedInbound: vi.fn(),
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
    loadLinkedInReplyQuarantines: vi.fn(),
    loadLinkedInReplyQuarantineDetail: vi.fn(),
    resolveLinkedInReplyQuarantine: vi.fn(),
    loadHistoricalReplyReviews: vi.fn(),
    reviewHistoricalReply: vi.fn(),
    loadBookingWebhookSecret: vi.fn(),
    loadBookingWebhookTarget: vi.fn(),
    acceptBookingWebhook: vi.fn(),
    claimBookingWebhooks: vi.fn(),
    processBookingWebhook: vi.fn(),
    recordBookingWebhookFailure: vi.fn(),
    claimBookingSync: vi.fn(),
    loadBookingSyncClaim: vi.fn(),
    applyMeetingBooking: vi.fn(),
    loadBookingSyncContext: vi.fn(),
    finishBookingSync: vi.fn(),
    loadAbandonedBookingOAuth: vi.fn(),
    closeBookingOAuth: vi.fn(),
    claimGoogleCalendarSync: vi.fn(),
    requestDueGoogleCalendarSyncs: vi.fn(),
    loadGoogleCalendarSyncFilter: vi.fn(),
    resetGoogleCalendarSyncToken: vi.fn(),
    requestBookingSync: vi.fn(),
    loadGoogleCalendarChannelToken: vi.fn(),
    claimGoogleCalendarRenewals: vi.fn(),
    storeGoogleCalendarChannel: vi.fn(),
    settleGoogleCalendarChannel: vi.fn(),
    discardGoogleCalendarChannel: vi.fn(),
    flagGoogleCalendarChannelAtRisk: vi.fn(),
    replaceBookingSubscription: vi.fn(),
    bookingSyncClaimIsLive: vi.fn(),
    loadRoleMeetingBookings: vi.fn(),
    loadAmbiguousMeetingBookings: vi.fn(),
    resolveMeetingBooking: vi.fn(),
    claimMeetingBookingAlert: vi.fn(),
    settleMeetingBookingAlert: vi.fn(),
    redactDismissedMeetingBookings: vi.fn(),
    raiseUnbookedCandidateTasks: vi.fn(),
    createBookingInvitation: vi.fn(),
    loadBookingConnections: vi.fn(),
    disconnectBookingConnection: vi.fn(),
    loadBookingInvitation: vi.fn(),
    createClientConnectInvitation: vi.fn(),
    registerMcpOAuthClient: vi.fn(),
    loadMcpOAuthClient: vi.fn(),
    beginMcpAuthorization: vi.fn(),
    exchangeMcpAuthorizationCode: vi.fn(),
    refreshMcpToken: vi.fn(),
    revokeMcpGrant: vi.fn(),
    authenticateMcpToken: vi.fn(),
    admitClientConnectionCall: vi.fn(),
    recordClientConnectionCall: vi.fn(),
    loadClientConnectionStatus: vi.fn(),
    recordReportedContextSources: vi.fn(),
    acceptContextItemPart: vi.fn(),
    addMemberContextItem: vi.fn(),
    removeMemberContextItem: vi.fn(),
    importRoleInputsAsContext: vi.fn(),
    requestContextDeletion: vi.fn(),
    processContextDeletionRequests: vi.fn(),
    redactExpiredContextItems: vi.fn(),
    deleteExpiredContextRecords: vi.fn(),
    publishContextBrainVersion: vi.fn(),
    loadContextBrainForBuild: vi.fn(),
    loadContextBrain: vi.fn(),
    listContextBrainVersions: vi.fn(),
    startContextItemExtraction: vi.fn(),
    beginContextExtractionWindow: vi.fn(),
    recordContextExtractionWindow: vi.fn(),
    completeContextItemExtraction: vi.fn(),
    deadLetterContextItemExtraction: vi.fn(),
    requeueContextItemExtractions: vi.fn(),
    retryContextItemExtraction: vi.fn(),
    queueContextBrainBuildForTrigger: vi.fn(),
    claimContextBrainBuild: vi.fn(),
    beginContextBrainComposition: vi.fn(),
    settleContextBrainBuild: vi.fn(),
    deadLetterContextBrainBuild: vi.fn(),
    queueDueContextBrainBuilds: vi.fn(),
    requestContextBrainBuild: vi.fn(),
    requestRoleContext: vi.fn(),
    requestContextRefresh: vi.fn(),
    sweepContextRequests: vi.fn(),
    loadOpenContextAsks: vi.fn(),
    recordContextAskResults: vi.fn(),
    loadContextFollowUpPlan: vi.fn(),
    requestContextFollowUp: vi.fn(),
    askClientAssistant: vi.fn(),
    loadContextFollowUpStatus: vi.fn(),
    loadCompanyClientConnections: vi.fn(),
    disconnectClientConnection: vi.fn(),
    narrowClientConnectionSources: vi.fn(),
    revokeClientConnectInvitation: vi.fn(),
    openClientConnectInvitation: vi.fn(),
    loadClientConnectConsent: vi.fn(),
    acceptClientConnection: vi.fn(),
    declineClientConnectConsent: vi.fn(),
    submitCalcomApiKey: vi.fn(),
    beginBookingOAuth: vi.fn(),
    completeBookingOAuth: vi.fn(),
    disconnectBookingByInvitation: vi.fn(),
    claimBookingConnectionWork: vi.fn(),
    settleBookingConnectionWork: vi.fn(),
    takeBookingTokenLease: vi.fn(),
    storeBookingTokens: vi.fn(),
    releaseBookingTokenLease: vi.fn(),
    commandClientMailbox: vi.fn(),
    loadClientMailboxes: vi.fn(),
    loadClientMailboxRemediation: vi.fn(),
    loadClientMailboxInvitation: vi.fn(),
    requestClientMailboxConnection: vi.fn(),
    claimClientMailboxWork: vi.fn(),
    settleClientMailboxWork: vi.fn(),

    declineTriageThread: vi.fn(),
    closeTriageThreadNotInterested: vi.fn(),
    submitFromTriage: vi.fn(),
    loadTriageSubmissionCardPreview: vi.fn(),
    requestMessageDraft: vi.fn(),
    discardMessageDraft: vi.fn(),
    loadMessageDraftState: vi.fn(),
    linkUnmatchedReply: vi.fn(),
    dismissUnmatchedReply: vi.fn(),
    searchUnmatchedLinkCandidates: vi.fn(),
    loadRoleSubmissionsAwaitingDelivery: vi.fn(),
    requestTriageReplySend: vi.fn(),
    claimTriageReplySend: vi.fn(),
    recordTriageReplySent: vi.fn(),
    settleTriageReplySend: vi.fn(),
    recordAmbiguousTriageReplySent: vi.fn(),
    settleUnmatchedAmbiguousTriageReplySend: vi.fn(),
    admitTriageReplyHistoryRead: vi.fn(),
    recordTriageReplyHistoryCooldown: vi.fn(),
    listAmbiguousTriageReplySendsDue: vi.fn(),
    listTriageReplySendsDue: vi.fn(),
    sweepStuckTriageReplySends: vi.fn(),
    sweepStaleAmbiguousTriageReplySends: vi.fn(),
    claimMessageDraft: vi.fn(),
    completeMessageDraft: vi.fn(),
    failMessageDraft: vi.fn(),
    deadLetterMessageDraft: vi.fn(),
    loadSendSnapshot: vi.fn().mockResolvedValue(null),
    loadCompletionSnapshot: vi.fn().mockResolvedValue(null),
    markObservationApplied: vi.fn(),
    recordSendConfirmed: vi.fn(),
    recordSequenceCompleted: vi.fn(),
    settleAttribution: vi.fn(),
    listRelevant: vi.fn().mockResolvedValue([]),
    loadRoleActivation: vi.fn(),
    loadRoleSourcingActivation: vi.fn(),
    activateRole: vi.fn(),
    loadAutonomousSourcingHome: vi.fn(),
    setAutonomousSourcing: vi.fn(),
    loadAutonomousSourcingPolicy: vi.fn(),
    loadAutonomousSourcingPersonaModes: vi.fn(),
    moveAutonomousSourcingToRolePersonas: vi.fn(),
    decideAutonomousSourcingResult: vi.fn(),
    undoAutonomousSourcingReviewDecision: vi.fn(),
    loadAutonomousSourcingRoleReviewQueue: vi.fn(),
    loadAutonomousSourcingRolePersonas: vi.fn(),
    loadAutonomousSourcingRolePersonaEditContext: vi.fn(),
    editAutonomousSourcingRolePersona: vi.fn(),
    addAutonomousSourcingRolePersona: vi.fn(),
    retireAutonomousSourcingRolePersona: vi.fn(),
    restoreAutonomousSourcingRolePersona: vi.fn(),
    releaseAutonomousSourcingRolePersona: vi.fn(),
    beginAutonomousSourcingPersonaRun: vi.fn(),
    completeAutonomousSourcingPersonaRun: vi.fn(),
    failAutonomousSourcingPersonaRun: vi.fn(),
    requestAutonomousSourcingPersonaWriting: vi.fn(),
    claimAutonomousSourcingPersonaWriting: vi.fn(),
    beginAutonomousSourcingPersonaWritingAttempt: vi.fn(),
    recordAutonomousSourcingPersonaWritingAttempt: vi.fn(),
    completeAutonomousSourcingPersonaWriting: vi.fn(),
    failAutonomousSourcingPersonaWriting: vi.fn(),
    deadLetterAutonomousSourcingPersonaWriting: vi.fn(),
    applyAutonomousSourcingRolePersonaUpkeep: vi.fn(),
    loadAutonomousSourcingPersonaRunFeedback: vi.fn(),
    loadAutonomousSourcingPersonaRunLessonPersonas: vi.fn(),
    loadAutonomousSourcingRolePersonaStats: vi.fn(),
    loadAutonomousSourcingPersonaSearchPlanInputs: vi.fn(),
    saveAutonomousSourcingPersonaSearchPlan: vi.fn(),
    claimAutonomousSourcingPersonaSearch: vi.fn(),
    markAutonomousSourcingPersonaSearchDispatched: vi.fn(),
    persistAutonomousSourcingPersonaResults: vi.fn(),
    settleAutonomousSourcingPersonaSearch: vi.fn(),
    openAutonomousSourcingPersonaCycle: vi.fn(),
    claimAutonomousSourcingPersonaCycle: vi.fn(),
    claimAutonomousSourcingPersonaCycleStageLookups: vi.fn(),
    moveAutonomousSourcingPersonaCycleStage: vi.fn(),
    finalizeAutonomousSourcingPersonaCycle: vi.fn(),
    deadLetterAutonomousSourcingPersonaCycle: vi.fn(),
    loadAutonomousSourcingPersonaCycleWriter: vi.fn(),
    pinAutonomousSourcingFitJudgePrompt: vi.fn(),
    loadAutonomousSourcingFitJudgeExamples: vi.fn(),
    loadAutonomousSourcingFitJudgeStage: vi.fn(),
    planAutonomousSourcingFitJudgements: vi.fn(),
    beginAutonomousSourcingFitJudgement: vi.fn(),
    settleAutonomousSourcingFitJudgement: vi.fn(),
    closeAutonomousSourcingFitJudgeStage: vi.fn(),
    loadAutonomousSourcingMoveReadStage: vi.fn(),
    beginAutonomousSourcingMoveRead: vi.fn(),
    settleAutonomousSourcingMoveRead: vi.fn(),
    closeAutonomousSourcingMoveReadStage: vi.fn(),
    loadAutonomousSourcingMoveReads: vi.fn(),
    readAutonomousSourcingMoveSignals: vi.fn(),
    loadAutonomousSourcingCyclePanel: vi.fn(),
    listAutonomousSourcingRolesToEnrol: vi.fn(),
    enrolAutonomousSourcingRole: vi.fn(),
    listAutonomousSourcingRoleStartsToOpen: vi.fn(),
    recordAutonomousSourcingRoleStartAttempt: vi.fn(),
    startAutonomousSourcingRolePersonas: vi.fn(),
    loadAutonomousSourcingStartState: vi.fn(),
    pauseAutonomousSourcingByMember: vi.fn(),
    resumeAutonomousSourcingV2: vi.fn(),
    requestAutonomousSourcingExtraRound: vi.fn(),
    updateRoleWeeklyApprovalTarget: vi.fn(),
    loadAutonomousSourcingRoleSummary: vi.fn(),
    loadAutonomousSourcingWeekRule: vi.fn(),
    listAutonomousSourcingPersonaRolesToAdvance: vi.fn(),
    advanceAutonomousSourcingPersonaRole: vi.fn(),
    openNextAutonomousSourcingPersonaCycle: vi.fn(),
    loadAutonomousSourcingBriefInputs: vi.fn(),
    saveAutonomousSourcingBriefSnapshot: vi.fn(),
    readAutonomousSourcingBriefSnapshot: vi.fn(),
    loadAutonomousSourcingRole: vi.fn(),
    requestAutonomousSourcingCycle: vi.fn(),
    loadAutonomousSourcingActivity: vi.fn(),
    loadAutonomousSourcingReviewMetrics: vi.fn(),
    loadAutonomousSourcingOutcomeMetrics: vi.fn(),
    setAutonomousSourcingMonthlyCap: vi.fn(),
    loadAutonomousSourcingAdvance: vi.fn(),
    resumeAutonomousSourcing: vi.fn(),
    listAutonomousSourcingRolesToAdvance: vi.fn(),
    advanceAutonomousSourcingRole: vi.fn(),
    claimAutonomousSourcingCycle: vi.fn(),
    beginAutonomousSourcingTargetLookup: vi.fn(),
    recordAutonomousSourcingTargetLookup: vi.fn(),
    releaseAutonomousSourcingCycle: vi.fn(),
    finalizeAutonomousSourcingCycle: vi.fn(),
    failAutonomousSourcingCycle: vi.fn(),
    deadLetterAutonomousSourcingCycle: vi.fn(),
    loadAutonomousSourcingSearches: vi.fn(),
    loadAutonomousSourcingTargetList: vi.fn(),
    setAutonomousSourcingTargetPin: vi.fn(),
    removeAutonomousSourcingTarget: vi.fn(),
    restoreAutonomousSourcingTarget: vi.fn(),
    addAutonomousSourcingTargetCompany: vi.fn(),
    claimAutonomousSourcingTargetConfirmation: vi.fn(),
    beginAutonomousSourcingTargetConfirmation: vi.fn(),
    settleAutonomousSourcingTargetConfirmation: vi.fn(),
    deadLetterAutonomousSourcingTargetConfirmation: vi.fn(),
    claimAutonomousSourcingStageLookups: vi.fn(),
    beginAutonomousSourcingStageLookup: vi.fn(),
    beginClientCompanyStageLookup: vi.fn(),
    admitAutonomousSourcingStageCrustCall: vi.fn(),
    recordAutonomousSourcingStageFacts: vi.fn(),
    recordAutonomousSourcingStageLookup: vi.fn(),
    loadClientCompanyStage: vi.fn(),
    setClientCompanyStage: vi.fn(),
    loadAutonomousSourcingTargetListBuild: vi.fn(),
    requestAutonomousSourcingTargetListBuild: vi.fn(),
    claimAutonomousSourcingTargetListBuild: vi.fn(),
    beginAutonomousSourcingTargetListResearch: vi.fn(),
    noteAutonomousSourcingTargetListAnswer: vi.fn(),
    recordAutonomousSourcingTargetListProposals: vi.fn(),
    beginAutonomousSourcingProposalLookup: vi.fn(),
    releaseAutonomousSourcingTargetListBuild: vi.fn(),
    completeAutonomousSourcingTargetListBuild: vi.fn(),
    failAutonomousSourcingTargetListBuild: vi.fn(),
    deadLetterAutonomousSourcingTargetListBuild: vi.fn(),
    claimMarketHeadcountBackfill: vi.fn(),
    admitMarketBackfillFetch: vi.fn(),
    recordMarketCompanyIdentity: vi.fn(),
    settleMarketHeadcountFetch: vi.fn(),
    releaseMarketHeadcountBackfill: vi.fn(),
    completeMarketHeadcountBackfill: vi.fn(),
    deadLetterMarketHeadcountBackfill: vi.fn(),
    queueMarketHeadcountBackfillRuns: vi.fn(),
    enqueueMarketDataRefresh: vi.fn(),
    claimMarketCompanyRefresh: vi.fn(),
    beginMarketCompanyRefresh: vi.fn(),
    completeMarketCompanyRefresh: vi.fn(),
    failMarketCompanyRefresh: vi.fn(),
    deadLetterMarketCompanyRefresh: vi.fn(),
    enqueueMarketNewsResearch: vi.fn(),
    claimMarketNewsResearch: vi.fn(),
    beginMarketNewsResearch: vi.fn(),
    recordMarketNewsResearch: vi.fn(),
    beginMarketNewsCompanyLookup: vi.fn(),
    settleMarketNewsCompanyLookup: vi.fn(),
    releaseMarketNewsResearch: vi.fn(),
    completeMarketNewsResearch: vi.fn(),
    failMarketNewsResearch: vi.fn(),
    deadLetterMarketNewsResearch: vi.fn(),
    readMarketSignalInputs: vi.fn(),
    loadMarketSignalsOverview: vi.fn(),
    loadMarketCompanySignals: vi.fn(),
    loadAutonomousSourcingTargetMarketSignals: vi.fn(),
    setMarketCompanyListedOn: vi.fn(),
    loadTalentIntelligencePolicy: vi.fn(),
    saveTalentIntelligencePolicy: vi.fn(),
    loadTalentIntelligenceSpend: vi.fn(),
    reserveTalentIntelligenceSpend: vi.fn(),
    settleTalentIntelligenceSpend: vi.fn(),
    releaseStaleTalentIntelligenceReservations: vi.fn(),
    readTalentRoleBriefInputs: vi.fn(),
    readTalentRoleBriefInputsForMember: vi.fn(),
    setTalentRoleFunction: vi.fn(),
    requestMarketCompanyTracking: vi.fn(),
    untrackMarketCompany: vi.fn(),
    loadMarketTrackingRequest: vi.fn(),
    loadMarketCompanyIdentifierConflicts: vi.fn(),
    resolveMarketCompanyIdentifierConflict: vi.fn(),
    requestMarketCompanyPeerTracking: vi.fn(),
    findMarketCompanyByIdentifier: vi.fn(),
    claimMarketTrackingRequest: vi.fn(),
    claimMarketCompanyEnrichments: vi.fn(),
    beginMarketCompanyEnrichment: vi.fn(),
    recordMarketCompanyEnrichmentIdentity: vi.fn(),
    recordMarketCompanyEnrichment: vi.fn(),
    loadMarketCompanyAsOfHistories: vi.fn(),
    readMarketOpennessForFunction: vi.fn(),
    readMarketOpennessForPeople: vi.fn(),
    readMarketOpennessForFunctionForMember: vi.fn(),
    claimPeopleForCareerFacts: vi.fn(),
    claimTenureBaselineGroups: vi.fn(),
    writeTenureBaselines: vi.fn(),
    loadTenureBaselines: vi.fn(),
    projectOutcomeEvents: vi.fn(),
    restampOutcomeEvents: vi.fn(),
    refreshTalentPoolEntries: vi.fn(),
    loadRolePoolMatches: vi.fn(),
    loadTalentPool: vi.fn(),
    loadRolePoolMatchesForMember: vi.fn(),
    loadTalentPoolForMember: vi.fn(),
    requestRoleTargetRanking: vi.fn(),
    walkRoleTargetRankingRoles: vi.fn(),
    advanceRoleTargetRankingWalk: vi.fn(),
    loadRoleTargetRankingState: vi.fn(),
    readRoleTargetCandidates: vi.fn(),
    publishRoleTargetRecommendations: vi.fn(),
    loadRoleTargetRecommendations: vi.fn(),
    loadRoleTargetRecommendationChanges: vi.fn(),
    requestRoleTargetRankingForMember: vi.fn(),
    loadRoleTargetRecommendationsForMember: vi.fn(),
    loadRoleTargetRecommendationChangesForMember: vi.fn(),
    loadOutcomeFunnelForRole: vi.fn(),
    loadCompanyOutcomesForRole: vi.fn(),
    loadRejectReasonsForRole: vi.fn(),
    loadClientSaidVersusDid: vi.fn(),
    loadTalentRoleKindInputs: vi.fn(),
    recordTalentRoleKinds: vi.fn(),
    loadOutcomeFunnelForRoleForMember: vi.fn(),
    loadCompanyOutcomesForRoleForMember: vi.fn(),
    loadRejectReasonsForRoleForMember: vi.fn(),
    loadClientSaidVersusDidForMember: vi.fn(),
    requestPersonProfileRefresh: vi.fn(),
    loadPersonProfileRefreshes: vi.fn(),
    requestPersonProfileRefreshForPoolMatch: vi.fn(),
    requestRoleTalentStudy: vi.fn(),
    requestRoleTalentStudyForMember: vi.fn(),
    walkRoleTalentStudyRoles: vi.fn(),
    claimRoleTalentStudy: vi.fn(),
    readRoleTalentStudyCompanies: vi.fn(),
    beginRoleTalentStudy: vi.fn(),
    endRoleTalentStudy: vi.fn(),
    completeRoleTalentStudy: vi.fn(),
    readRoleTalentStudyFeederPeers: vi.fn(),
    loadRoleTalentStudy: vi.fn(),
    loadRoleTalentStudyForMember: vi.fn(),
    queueReadyPoolProfileRefreshes: vi.fn(),
    claimPersonProfileRefreshes: vi.fn(),
    beginPersonProfileRefresh: vi.fn(),
    readProfileCareerHistory: vi.fn(),
    recordPersonProfileRefresh: vi.fn(),
    writePersonCareerFacts: vi.fn(),
    deletePersonCareerFacts: vi.fn(),
    relinkPersonEmploymentStints: vi.fn(),
    readUnlinkedEmployerCounts: vi.fn(),
    readCareerFactsWalk: vi.fn(),
    advanceCareerFactsWalk: vi.fn(),
    beginMarketTrackingLookup: vi.fn(),
    recordMarketTrackingLookup: vi.fn(),
    failMarketTrackingRequest: vi.fn(),
    deadLetterMarketTrackingRequest: vi.fn(),
    estimateMarketRefresh: vi.fn(),
    requestMarketRefresh: vi.fn(),
    loadMarketRefreshRuns: vi.fn(),
    loadMarketRefreshChanges: vi.fn(),
    openScheduledMarketRefresh: vi.fn(),
    loadActiveMarketRefresh: vi.fn(),
    claimMarketRefreshRequest: vi.fn(),
    queueMarketRefreshSnapshots: vi.fn(),
    queueMarketRefreshNews: vi.fn(),
    readMarketRefreshRequestProgress: vi.fn(),
    settleMarketRefreshRequest: vi.fn(),
    deadLetterMarketRefreshRequest: vi.fn(),
    applyMarketCompanySignals: vi.fn(),
    enqueueDueAutonomousSourcingLearningRuns: vi.fn(),
    claimAutonomousSourcingLearningRun: vi.fn(),
    beginAutonomousSourcingLearningAttempt: vi.fn(),
    recordAutonomousSourcingLearningAttempt: vi.fn(),
    completeAutonomousSourcingLearningRun: vi.fn(),
    failAutonomousSourcingLearningRun: vi.fn(),
    deadLetterAutonomousSourcingLearningRun: vi.fn(),
    loadAutonomousSourcingExclusions: vi.fn(),
    addAutonomousSourcingExclusion: vi.fn(),
    liftAutonomousSourcingExclusion: vi.fn(),
    loadAutonomousSourcingLearnings: vi.fn(),
    editAutonomousSourcingLearnings: vi.fn(),
    loadAutonomousSourcingRoleBrainSuggestions: vi.fn(),
    resolveAutonomousSourcingRoleBrainSuggestion: vi.fn(),
    raiseAutonomousSourcingRoleBrainSuggestions: vi.fn(),
    checkAutonomousSourcingPersonaPrompt: vi.fn(),
    claimAutonomousSourcingPersonaStage: vi.fn(),
    beginAutonomousSourcingPersona: vi.fn(),
    completeAutonomousSourcingPersona: vi.fn(),
    claimAutonomousSourcingSearchStage: vi.fn(),
    claimAutonomousSourcingSearch: vi.fn(),
    markAutonomousSourcingSearchDispatched: vi.fn(),
    persistAutonomousSourcingResults: vi.fn(),
    settleAutonomousSourcingSearch: vi.fn(),
    pinAutonomousSourcingJudgementPrompt: vi.fn(),
    claimAutonomousSourcingJudgementStage: vi.fn(),
    beginAutonomousSourcingJudgementBatch: vi.fn(),
    settleAutonomousSourcingJudgementBatch: vi.fn(),
    claimAutonomousJudgeReplay: vi.fn(),
    claimAutonomousFitJudgeReplay: vi.fn(),
    pinAutonomousFitJudgeReplayBrief: vi.fn(),
    beginAutonomousFitJudgeReplayBatch: vi.fn(),
    settleAutonomousFitJudgeReplayBatch: vi.fn(),
    finalizeAutonomousFitJudgeReplay: vi.fn(),
    beginAutonomousJudgeReplayLearning: vi.fn(),
    recordAutonomousJudgeReplayLearningAttempt: vi.fn(),
    completeAutonomousJudgeReplayLearning: vi.fn(),
    beginAutonomousJudgeReplayBatch: vi.fn(),
    settleAutonomousJudgeReplayBatch: vi.fn(),
    releaseAutonomousJudgeReplay: vi.fn(),
    finalizeAutonomousJudgeReplay: vi.fn(),
    deadLetterAutonomousJudgeReplay: vi.fn(),
    loadAutonomousSourcingReviewQueue: vi.fn(),
    loadAutonomousSourcingResultProfile: vi.fn(),
    recordAutonomousSourcingResultShown: vi.fn(),
    approveAutonomousSourcingResult: vi.fn(),
    rejectAutonomousSourcingResult: vi.fn(),
    activateRoleForSourcing: vi.fn(),
    loadCompanyFacts: vi.fn(),
    reserveSnapshots: vi.fn(),
    reserveHistory: vi.fn(),
    recordSnapshots: vi.fn(),
    recordHistory: vi.fn(),
    admitCompanyFactFetch: vi.fn(),
    recordCompanyCreditsUsed: vi.fn(),
    saveSourcingChecklistTuning: vi.fn(),
    claimSourcingChecklistRescore: vi.fn(),
    loadSourcingChecklistRescoreBatch: vi.fn(),
    persistSourcingChecklistRescoreChunk: vi.fn(),
    completeSourcingChecklistRescore: vi.fn(),
    deadLetterSourcingChecklistRescore: vi.fn(),
    archiveRole: vi.fn(),
    updateRoleSchedulingUrl: vi.fn(),
    updateRoleHiringManager: vi.fn(),
    recordCompanyDataUsePolicy: vi.fn(),
    loadCompanyLogo: vi.fn(),
    uploadCompanyLogo: vi.fn(),
  } satisfies Database;
}

async function expectJson(response: Response, expected: unknown) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(expected);
}

describe("workflows readiness route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadConfig.mockReturnValue(config);
    vi.setSystemTime(new Date("2026-08-28T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects an invalid bearer credential without touching the database", async () => {
    const response = await GET(readinessRequest("wrong-token"));

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    await expectJson(response, { status: "unauthorized" });
    expect(createRuntimeDatabase).not.toHaveBeenCalled();
  });

  it("returns the compatible schema revision and closes the database", async () => {
    const database = databaseHandle({
      currentRevision: MAX_SCHEMA_REVISION,
      minimumRuntimeRevision: "20260827114317",
      status: "compatible",
    });
    createRuntimeDatabase.mockReturnValue(database);

    const response = await GET(readinessRequest());

    expect(response.status).toBe(200);
    await expectJson(response, {
      contactEnrichmentEnabled: false,
      instantlyProviderExecutionEnabled: false,
      minimumRuntimeSchemaRevision: "20260827114317",
      runtimeMaximumSchemaRevision: MAX_SCHEMA_REVISION,
      runtimeMinimumSchemaRevision: WORKER_MIN_SCHEMA_REVISION,
      schemaRevision: MAX_SCHEMA_REVISION,
      snd06InactiveCampaignEnabled: false,
      sendingReleaseEnabled: false,
      slackClientApprovalEnabled: false,
      status: "ready",
    });
    expect(createRuntimeDatabase).toHaveBeenCalledWith(config.databaseUrl, {
      runtime: "worker-readiness",
    });
    expect(database.close).toHaveBeenCalledOnce();
  });

  it("reports the exact drill pair only after readiness authentication", async () => {
    const triageReplyDrill = {
      sendId: "00000000-0000-4000-8000-000000000001",
      expiresAt: "2026-09-19T12:20:00.000Z",
    };
    loadConfig.mockReturnValue({ ...config, triageReplyDrill });
    createRuntimeDatabase.mockReturnValue(
      databaseHandle({
        currentRevision: MAX_SCHEMA_REVISION,
        minimumRuntimeRevision: "20260827114317",
        status: "compatible",
      }),
    );
    const unauthorized = await GET(readinessRequest("wrong-token"));
    expect(await unauthorized.json()).toEqual({ status: "unauthorized" });
    const response = await GET(readinessRequest());
    expect(await response.json()).toMatchObject({
      status: "ready",
      triageReplyDrill,
    });
  });
  it("reports the resolved Slack client-approval state", async () => {
    loadConfig.mockReturnValue({ ...config, slackClientApprovalEnabled: true });
    createRuntimeDatabase.mockReturnValue(
      databaseHandle({
        currentRevision: MAX_SCHEMA_REVISION,
        minimumRuntimeRevision: "20260827114317",
        status: "compatible",
      }),
    );

    const response = await GET(readinessRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sendingReleaseEnabled: false,
      slackClientApprovalEnabled: true,
      status: "ready",
    });
  });

  it("maps a database failure to a safe unavailable response", async () => {
    createRuntimeDatabase.mockImplementation(() => {
      throw new Error("postgresql://secret@database.invalid");
    });

    const response = await GET(readinessRequest());

    expect(response.status).toBe(503);
    await expectJson(response, {
      reason: "database_unreachable",
      status: "unavailable",
    });
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.error.mock.calls[0]).not.toContain("secret");
  });

  it("reports incompatible schema state after closing the database", async () => {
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

  it("maps invalid runtime configuration to initializing", async () => {
    loadConfig.mockImplementation(() => {
      throw new Error("WORKER_DATABASE_URL=postgresql://secret");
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

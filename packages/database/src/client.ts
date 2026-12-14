import { createSourcingCompensationPolicyRepository } from "./sourcing-compensation-policy-repository.ts";
import type { SourcingCompensationPolicyReadPort } from "@provena/application";
import { createCompensationRepository } from "./compensation-repository.ts";
import type {
  CompensationJobPort,
  CompensationReadPort,
} from "@provena/application";
import { createLinkedInControlsRepository } from "./linkedin-controls-repository.ts";
import { createLinkedInRemoteControlsRepository } from "./linkedin-remote-controls-repository.ts";
import { createLinkedInDeliveryLedgerRepository } from "./linkedin-delivery-ledger-repository.ts";
import { createLinkedInDeliveryRepository } from "./linkedin-delivery-repository.ts";
import { createLinkedInInboxRepository } from "./linkedin-inbox-repository.ts";
import { createLinkedInInboundRepository } from "./linkedin-inbound-repository.ts";
import {
  createLinkedInTriageReplyStoreRepository,
  createLinkedInTriageReplyWebRepository,
} from "./linkedin-triage-reply-repository.ts";
import { createLinkedInMembersRepository } from "./linkedin-members-repository.ts";
import type {
  LinkedInControlsPort,
  LinkedInControlSpecificationPort,
  LinkedInControlDraftPort,
  LinkedInRemoteControlReadPort,
  LinkedInRemoteControlStorePort,
  LinkedInDeliveryLedgerPort,
  LinkedInDeliveryObservationStorePort,
  LinkedInDeliveryStorePort,
  LinkedInInboxStore,
  LinkedInInboundReducerStore,
  LinkedInReplyQuarantineReadPort,
  LinkedInReplyQuarantineStorePort,
  LinkedInTriageReplyStorePort,
  LinkedInTriageReplyWebPort,
  LinkedInMembersPort,
  LinkedInAdmissionPort,
  LinkedInStagePreparationPort,
} from "@provena/application";
import { createLinkedInAdmissionRepository } from "./linkedin-admission-repository.ts";
import { createLinkedInStageRepository } from "./linkedin-stage-repository.ts";
import type {
  LinkedInAccountHealthPort,
  ClientLinkedInPort,
} from "@provena/application";
import {
  createLinkedInAccountHealthRepository,
  createClientLinkedInRepository,
} from "./client-linkedin-repository.ts";
import type { LinkedInSequencePort } from "@provena/application";
import { createLinkedInSequenceRepository } from "./linkedin-sequence-repository.ts";
import {
  createClientMailboxRepository,
  createClientMailboxWorkerRepository,
} from "./client-mailbox-repository.ts";
import type {
  LandingSearchDeliveryPort,
  LandingSearchIntakePort,
  BookingConnectionPort,
  BookingConnectionWorkerPort,
  BookingTokenLeaseStore,
  ClientConnectConsentPort,
  ClientConnectInvitationPort,
  ClientConnectionCallPort,
  ClientConnectionPort,
  ClientContextIntakePort,
  ClientContextFollowUpPort,
  ClientContextManualPort,
  ClientContextRequestPort,
  ClientContextRetentionPort,
  ContextBrainBuildPort,
  ContextBrainPort,
  ContextItemExtractionPort,
  McpOAuthStore,
  MeetingBookingAlertStore,
  BookingReviewPort,
  MeetingBookingRetentionStore,
  UnbookedCandidateSweepStore,
  BookingInboxStore,
  BookingSyncStore,
  BookingSyncContextStore,
  ClientMailboxPort,
  ClientMailboxWorkerPort,
} from "@provena/application";
import {
  createBookingConnectionRepository,
  createBookingConnectionWorkerRepository,
} from "./booking-connection-repository.ts";
import { createClientConnectConsentRepository } from "./client-connect-consent-repository.ts";
import { createClientConnectionCallRepository } from "./client-connection-call-repository.ts";
import { createClientConnectionRepository } from "./client-connection-repository.ts";
import { createClientContextItemRepository } from "./client-context-item-repository.ts";
import { createClientContextFollowUpRepository } from "./client-context-follow-up-repository.ts";
import { createClientContextManualRepository } from "./client-context-manual-repository.ts";
import { createClientContextRetentionRepository } from "./client-context-retention-repository.ts";
import { createClientContextRequestRepository } from "./client-context-request-repository.ts";
import { createContextBrainBuildRepository } from "./context-brain-build-repository.ts";
import { createContextBrainRepository } from "./context-brain-repository.ts";
import { createContextItemExtractionRepository } from "./context-item-extraction-repository.ts";
import { createClientConnectInvitationRepository } from "./client-connect-invitation-repository.ts";
import { createMcpOAuthRepository } from "./mcp-oauth-repository.ts";
import {
  createBookingSyncRepository,
  type BookingWebhookIntakeStore,
} from "./booking-sync-repository.ts";
import {
  createGoogleCalendarWorkerRepository,
  type GoogleCalendarWorkerRepository,
} from "./google-calendar-repository.ts";
import {
  createBookingReviewRepository,
  createMeetingBookingAlertRepository,
} from "./booking-review-repository.ts";
import { createLandingSearchRequestRepository } from "./landing-search-request-repository.ts";
import { createCompanyCreationRepository } from "./company-creation-repository.ts";
import { createSlackClientDecisionRepository } from "./slack-client-decision-repository.ts";
import { createSlackClientThreadRepository } from "./slack-client-thread-repository.ts";
import { createSlackOperatorTasksRepository } from "./slack-operator-tasks-repository.ts";
import { createLinkedInSenderTasksRepository } from "./linkedin-sender-tasks-repository.ts";
import { createSlackClientReadRepository } from "./slack-client-read-repository.ts";
import { createSlackMemberClientFacetsRepository } from "./slack-member-client-facets-repository.ts";
import {
  createCompanyFactsRepository,
  type CompanyFactsMaintenanceStore,
} from "./company-facts-repository.ts";
import { ReadDiagnosticPool } from "./read-diagnostic-pool.ts";
import {
  acquireSharedDatabaseRuntime,
  recordSharedPoolError,
  sharedRuntimeKey,
  type SharedDatabaseRuntime,
} from "./shared-database-runtime.ts";
import {
  diagnoseReadFailure,
  observeRead,
  reportReadDiagnostic,
  type ReadDiagnosticReporter,
} from "@provena/application";
import type {} from "@provena/application";
import { PrismaPg } from "@prisma/adapter-pg";
import type {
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
  AgentAuditContext,
  AgentAuditContextPort,
  AgentCompanyLookupPort,
  AgentConversationPort,
  AgentJobWatchPort,
  AgentProposalCardPort,
  AgentProposalCreationPort,
  AgentTurnAuditPort,
  AgentTurnRunnerPort,
  ChatPilotPort,
  CampaignCopyDraftPort,
  CandidateDecisionSwitchPort,
  CandidateReviewPort,
  LinkedInImportReadPort,
  LinkedInImportRequestPort,
  LinkedInImportRunPort,
  SourcingReviewFacetsPort,
  SourcingCardProfilesPort,
  SourcingDuplicateDecisionRowsPort,
  SourcingVersionRequirementLabelsPort,
  SourcingPacksPort,
  AgentPackSuppressionPort,
  AgentSourcingFeedbackPort,
  AgentSourcingThreadPort,
  SourcingBriefPort,
  AgentSourcingSearchPort,
  SourcingHiddenVerdictsPort,
  AgentRoleBriefPort,
  SourcingStatusPort,
  CandidateStagePort,
  RoleCandidatesPort,
  SourcingLabelCalibrationPort,
  CampaignCopyDraftStatePort,
  CampaignReviewPort,
  CampaignSendingStatePort,
  PublishCampaignMembersPort,
  ReadyPoolPort,
  PublicationBatchDismissalPort,
  CampaignBounceAcknowledgementPort,
  CampaignMembersSnapshotPort,
  CampaignSequencePort,
  SourcingAnalysisPort,
  SourcingWorkspacePort,
  RoleActivationPort,
  AutonomousSourcingActivityPort,
  AutonomousSourcingAdvancePort,
  AutonomousSourcingAdvanceWorkerPort,
  AutonomousSourcingBriefSnapshotStore,
  AutonomousSourcingBriefSource,
  AutonomousSourcingCyclePort,
  AutonomousSourcingCycleWorkerPort,
  AutonomousFitJudgeReplayWorkerPort,
  AutonomousJudgeReplayWorkerPort,
  AutonomousSourcingJudgementWorkerPort,
  AutonomousSourcingOutcomeMetricsPort,
  AutonomousSourcingReviewMetricsPort,
  AutonomousSourcingReviewPort,
  AutonomousSourcingPersonaWorkerPort,
  AutonomousSourcingSearchWorkerPort,
  AutonomousSourcingSearchesPort,
  AutonomousSourcingExclusionPort,
  AutonomousSourcingLearningRunWorkerPort,
  AutonomousSourcingLearningsPort,
  AutonomousSourcingRoleBrainSuggestionsPort,
  AutonomousSourcingRoleBrainSuggestionsWorkerPort,
  AutonomousSourcingTargetListPort,
  AutonomousSourcingTargetListBuildWorkerPort,
  AutonomousSourcingTargetConfirmationWorkerPort,
  AutonomousSourcingStageWorkerPort,
  ClientCompanyStagePort,
  MarketCompanyAsOfWorkerPort,
  MarketCompanyEnrichmentWorkerPort,
  MarketOpennessMemberPort,
  MarketOpennessWorkerPort,
  OutcomeProjectionWorkerPort,
  OutcomeStatsMemberPort,
  OutcomeStatsWorkerPort,
  PersonCareerFactsWorkerPort,
  PersonProfileRefreshMemberPort,
  PersonProfileRefreshWorkerPort,
  RoleTalentStudyMemberPort,
  RoleTalentStudyWorkerPort,
  RoleTargetMemberPort,
  RoleTargetWorkerPort,
  TalentPoolMemberPort,
  TalentPoolWorkerPort,
  TenureBaselineWorkerPort,
  MarketHeadcountBackfillWorkerPort,
  MarketCompanyRefreshWorkerPort,
  MarketCompanyTrackingWebPort,
  MarketCompanyTrackingWorkerPort,
  MarketDataRefreshPort,
  MarketRefreshWebPort,
  MarketRefreshWorkerPort,
  MarketNewsEnqueuePort,
  MarketNewsWorkerPort,
  MarketSignalPort,
  MarketSignalScreensPort,
  TalentIntelligencePolicyPort,
  TalentIntelligenceSpendLedgerPort,
  TalentIntelligenceSpendReadPort,
  TalentRoleBriefMemberPort,
  TalentRoleBriefSource,
  AutonomousSourcingCyclePanelPort,
  AutonomousSourcingFitJudgeWorkerPort,
  AutonomousSourcingMoveReadQueryPort,
  AutonomousSourcingMoveReadWorkerPort,
  AutonomousSourcingMoveSignalSource,
  AutonomousSourcingPersonaCycleWorkerPort,
  AutonomousSourcingPersonaModePort,
  AutonomousSourcingPersonaRunWorkerPort,
  AutonomousSourcingPersonaSearchPlanPort,
  AutonomousSourcingPersonaSearchWorkerPort,
  AutonomousSourcingPersonaWritingWorkerPort,
  AutonomousSourcingReviewDecisionPort,
  AutonomousSourcingRoleReviewQueuePort,
  AutonomousSourcingRolePersonaStatsReadPort,
  AutonomousSourcingRolePersonaUpkeepPort,
  AutonomousSourcingNextRoundPort,
  AutonomousSourcingPersonaAdvancePort,
  AutonomousSourcingStartPort,
  AutonomousSourcingStartWorkerPort,
  AutonomousSourcingPolicyPort,
  AutonomousSourcingPort,
  AutonomousSourcingRolePersonaEditPort,
  AutonomousSourcingRolePersonaReadPort,
  RoleSourcingActivationPort,
  SourcingChatExaAdmission,
  SourcingChatTurnEnvelopeStore,
  SourcingChatTurnPort,
  SourcingChecklistRescorePort,
  SourcingRunPort,
  RequestedSourcingRunLookupPort,
  SourcingRunScanPort,
  SourcingRunEvaluationPort,
  CandidatePipelinePort,
  CompanyBrainEditPort,
  CompanyBrainGenerationPort,
  CompanyBrainRefreshPort,
  CompanyBrainOutboxDispatchPort,
  CompanyBrainReadPort,
  CompanyBrainRecoveryPort,
  CompanyCreationPort,
  CompanyDataUsePolicyPort,
  CompanyLogoPort,
  ActingMemberPort,
  MemberAccessPort,
  MemberAdministrationPort,
  CompanyOverviewPort,
  CompanySuppressionPort,
  OutreachSendingPort,
  CompanySendingDomainsPort,
  OperatorAlertPort,
  OutboundEvidenceAcknowledgementPort,
  RetainedSendingAttributionPort,
  ProvisionalSendPort,
  OutboxDispatchPort,
  ProviderIdempotencyPort,
  ProvisioningStore,
  SlackChannelWebPort,
  SlackDecisionIngressPort,
  SlackDecisionCorrectionPort,
  SlackClientStateReadPort,
  TriageClientStateReadPort,
  SlackThreadStore,
  OperatorTasksPort,
  LinkedInSenderTasksPort,
  SendingMemberClientDecisionsPort,
  SlackChannelWorkerStore,
  SlackSubmissionWorkerStore,
  InterestedReplyAlertStorePort,
  SubmissionDeliveryReadPort,
  SubmissionDeliveryCommandPort,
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
  TriageDecisionStorePort,
  MessageDraftStorePort,
  MessageDraftStatePort,
  TriageReplySendStorePort,
  HistoricalReplyReviewPort,
  UnmatchedReplyStorePort,
  UnmatchedReplyReadPort,
  RoleSubmissionsReadPort,
  SendingFactStore,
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
} from "@provena/application";
import type { AgentProposalConfirmationPort } from "@provena/application/agent-proposal-confirmation";
import type { PoolConfig } from "pg";

import { Prisma, PrismaClient } from "./generated/prisma/client.ts";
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
import { createSourcingWorkspaceRepository } from "./sourcing-workspace-repository.ts";
import {
  createAutonomousSourcingCycleRepository,
  createAutonomousSourcingCycleWorkerRepository,
} from "./autonomous-sourcing-cycle-repository.ts";
import {
  createAutonomousSourcingPersonaWorkerRepository,
  createAutonomousSourcingSearchesRepository,
} from "./autonomous-sourcing-persona-repository.ts";
import { createAutonomousSourcingActivityRepository } from "./autonomous-sourcing-activity-repository.ts";
import { createAutonomousSourcingOutcomeMetricsRepository } from "./autonomous-sourcing-outcome-metrics-repository.ts";
import { createAutonomousSourcingReviewMetricsRepository } from "./autonomous-sourcing-review-metrics-repository.ts";
import {
  createAutonomousSourcingAdvanceRepository,
  createAutonomousSourcingAdvanceWorkerRepository,
} from "./autonomous-sourcing-advance-repository.ts";
import { createAutonomousSourcingExclusionRepository } from "./autonomous-sourcing-exclusion-repository.ts";
import { createAutonomousSourcingLearningsRepository } from "./autonomous-sourcing-learnings-repository.ts";
import {
  createAutonomousSourcingRoleBrainSuggestionsRepository,
  createAutonomousSourcingRoleBrainSuggestionsWorkerRepository,
} from "./autonomous-sourcing-role-brain-suggestion-repository.ts";
import { createAutonomousSourcingTargetConfirmationWorkerRepository } from "./autonomous-sourcing-target-confirmation-repository.ts";
import {
  createAutonomousSourcingCompanyStageWorkerRepository,
  createClientCompanyStageRepository,
} from "./autonomous-sourcing-company-stage-repository.ts";
import { createAutonomousSourcingLearningRunWorkerRepository } from "./autonomous-sourcing-learning-run-repository.ts";
import { createAutonomousSourcingTargetListBuildWorkerRepository } from "./autonomous-sourcing-target-list-build-repository.ts";
import { createMarketHeadcountBackfillWorkerRepository } from "./market-headcount-backfill-repository.ts";
import {
  createMarketCompanyRefreshWorkerRepository,
  createMarketDataRefreshRepository,
} from "./market-company-refresh-repository.ts";
import {
  createMarketNewsEnqueueRepository,
  createMarketNewsResearchWorkerRepository,
} from "./market-news-research-repository.ts";
import { createMarketSignalRepository } from "./market-signal-repository.ts";
import { createMarketSignalsReadRepository } from "./market-signals-read-repository.ts";
import { createAutonomousSourcingTargetListRepository } from "./autonomous-sourcing-target-list-repository.ts";
import { createAutonomousJudgeReplayWorkerRepository } from "./autonomous-sourcing-judge-replay-repository.ts";
import { createAutonomousSourcingJudgementWorkerRepository } from "./autonomous-sourcing-judgement-repository.ts";
import { createAutonomousSourcingSearchWorkerRepository } from "./autonomous-sourcing-search-repository.ts";
import {
  createAutonomousFitJudgeReplayWorkerRepository,
  createAutonomousSourcingBriefRepository,
  createAutonomousSourcingCyclePanelRepository,
  createAutonomousSourcingFitJudgeRepository,
  createAutonomousSourcingMarketMoveSignalSource,
  createAutonomousSourcingMoveReadRepository,
  createAutonomousSourcingPersonaCycleRepository,
  createAutonomousSourcingPersonaModeRepository,
  createAutonomousSourcingPersonaRunWorkerRepository,
  createAutonomousSourcingPersonaSearchPlanRepository,
  createAutonomousSourcingPersonaSearchRunRepository,
  createAutonomousSourcingPersonaWritingRepository,
  createAutonomousSourcingReviewDecisionRepository,
  createAutonomousSourcingRoleReviewQueueRepository,
  createAutonomousSourcingRolePersonaEditRepository,
  createAutonomousSourcingRolePersonaRepository,
  createAutonomousSourcingRolePersonaStatsRepository,
  createAutonomousSourcingRolePersonaUpkeepRepository,
  createAutonomousSourcingNextRoundRepository,
  createAutonomousSourcingPersonaAdvanceRepository,
  createAutonomousSourcingStartWebRepository,
  createAutonomousSourcingStartWorkerRepository,
} from "./autonomous-sourcing/index.ts";
import { createAutonomousSourcingPolicyRepository } from "./autonomous-sourcing-policy-repository.ts";
import {
  createMarketCompanyAsOfRepository,
  createMarketCompanyEnrichmentRepository,
  createMarketCompanyTrackingRepository,
  createMarketOpennessRepository,
  createMarketRefreshRepository,
  createOutcomeEventsRepository,
  createOutcomeStatsRepository,
  createPersonCareerFactsRepository,
  createPersonProfileRefreshRepository,
  createRoleTalentStudyRepository,
  createRoleTargetRepository,
  createTalentIntelligencePolicyRepository,
  createTalentIntelligenceSpendRepository,
  createTalentPoolRepository,
  createTalentRoleBriefRepository,
  createTenureBaselineRepository,
} from "./talent-intelligence/index.ts";
import { createAutonomousSourcingRepository } from "./autonomous-sourcing-repository.ts";
import { createAutonomousSourcingReviewRepository } from "./autonomous-sourcing-review-repository.ts";
import { createRoleActivationRepository } from "./role-activation-repository.ts";
import { createRoleSourcingActivationRepository } from "./role-sourcing-activation-repository.ts";
import { createSourcingChatExaAdmission } from "./sourcing-chat-exa-admission.ts";
import {
  createSourcingChatTurnEnvelopeRepository,
  createSourcingChatTurnRepository,
} from "./sourcing-chat-turn-repository.ts";
import { createSourcingExaRunRepository } from "./sourcing-exa-run-repository.ts";
import {
  createSourcingRunRepository,
  type SourcingLabelSampleStore,
  type SourcingProfileRedactionStore,
} from "./sourcing-run-repository.ts";
import { createCandidateDecisionSwitchRepository } from "./candidate-decision-switch-repository.ts";
import { createCandidateReviewRepository } from "./candidate-review-repository.ts";
import { createLinkedInImportRepository } from "./linkedin-import-repository.ts";
import { createSourcingReviewFacetsRepository } from "./sourcing-review-facets-repository.ts";
import { createSourcingCardProfilesRepository } from "./sourcing-card-profiles-repository.ts";
import { createSourcingDuplicateDecisionRowsRepository } from "./sourcing-duplicate-decision-rows-repository.ts";
import { createSourcingVersionRequirementLabelsRepository } from "./sourcing-version-requirement-labels-repository.ts";
import {
  createAgentRoleBriefRepository,
  createAgentPackSuppressionRepository,
  createAgentSourcingFeedbackRepository,
  createAgentSourcingPacksRepository,
  createAgentSourcingThreadRepository,
  createAgentSourcingResultsRepository,
} from "./agent-sourcing-read-repository.ts";
import { type SourcingExaRunStore } from "./sourcing-exa-run-repository.ts";
import { createSourcingStatusRepository } from "./sourcing-status-repository.ts";
import { createCandidateStageRepository } from "./candidate-stage-repository.ts";
import { createRoleCandidatesRepository } from "./role-candidates-repository.ts";
import { createSourcingLabelCalibrationRepository } from "./sourcing-label-calibration-repository.ts";
import { createSourcingRunEvaluationRepository } from "./sourcing-run-evaluation-repository.ts";
import { createCandidatePipelineRepository } from "./candidate-pipeline-repository.ts";
import { createCompanyBrainReadRepository } from "./company-brain-repository.ts";
import { createCompanyDataUsePolicyRepository } from "./company-data-use-policy-repository.ts";
import { createCompanyLogoRepository } from "./company-logo-repository.ts";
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
import { createCompanySendingDomainsRepository } from "./company-sending-domains-repository.ts";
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
import { createSlackSubmissionWebRepository } from "./slack-submission-web-repository.ts";
import { createSlackSubmissionRepository } from "./slack-submission-repository.ts";
import { createInterestedReplyAlertRepository } from "./interested-reply-alert-repository.ts";
import { createSlackChannelRepository } from "./slack-channel-repository.ts";
import { createSlackChannelWebRepository } from "./slack-channel-web-repository.ts";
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
import {
  createSlackInboxRepository,
  type SlackInboxStore,
} from "./slack-inbox-repository.ts";
import { createSettingsSendingHealthRepository } from "./sending-settings-health-repository.ts";
import {
  createSendingReplyRepository,
  type SendingReplyStore,
} from "./sending-reply-repository.ts";
import { createTriageClassificationRepository } from "./triage-classification-repository.ts";
import { createTriageDecisionRepository } from "./triage-decision-repository.ts";
import { createTriageDraftRepository } from "./triage-draft-repository.ts";
import { createTriageIntakeRepository } from "./triage-intake-repository.ts";
import { createTriageReadRepository } from "./triage-read-repository.ts";
import { createTriageReplySendRepository } from "./triage-reply-send-repository.ts";
import { createTriageThreadRepository } from "./triage-thread-repository.ts";
import { createHistoricalReplyReviewRepository } from "./historical-reply-review-repository.ts";
import { createTriageUnmatchedRepository } from "./triage-unmatched-repository.ts";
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
import {
  createScopedSendingRepository,
  type ScopedSendingDatabaseStore,
} from "./scoped-sending-repository.ts";
import { verifiedPostgresConnection } from "./transport-security.ts";

import { createCampaignPublicationRepository } from "./campaign-publication-repository.ts";
import {
  createAgentConversationRepository,
  type AgentTranscriptRedactionStore,
} from "./agent-conversation-repository.ts";
import { createAgentCompanyLookupRepository } from "./agent-company-lookup-repository.ts";
import { createAgentJobWatchRepository } from "./agent-job-watch-repository.ts";
import { createAgentSourcingBriefRepository } from "./agent-sourcing-brief-repository.ts";
import { createAgentSourcingSearchRepository } from "./agent-sourcing-search-repository.ts";
import { createSourcingHiddenVerdictsRepository } from "./sourcing-hidden-verdicts-repository.ts";
import { createAgentAuditScope } from "./agent-audit-context.ts";
import { createAgentProposedActionRepository } from "./agent-proposed-action-repository.ts";
import { createChatPilotRepository } from "./chat-pilot-repository.ts";
import { createCampaignBounceAcknowledgementRepository } from "./campaign-bounce-acknowledgement-repository.ts";
import {
  createCampaignMembersRepository,
  type CampaignMembersOptionalReaderFactories,
} from "./campaign-members-repository.ts";

export type DatabaseRuntime =
  "web-readiness" | "worker-readiness" | "web" | "worker";

export type DatabaseExecutionProfile = "slack-interaction" | "mcp-call";

export interface CreateDatabaseOptions {
  readonly readDiagnostics?: ReadDiagnosticReporter | undefined;
  readonly onError?: () => void;
  readonly runtime: DatabaseRuntime;
  /**
   * Fixed short server-enforced bounds: `slack-interaction` for Slack's
   * synchronous ACK on the web runtime, `mcp-call` for a connector request on
   * the worker runtime, whose few sequential queries must all finish inside the
   * request's own deadline.
   */
  readonly executionProfile?: DatabaseExecutionProfile;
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
    AgentAuditContextPort,
    AgentTurnAuditPort,
    AgentTurnRunnerPort,
    AgentConversationPort,
    AgentCompanyLookupPort,
    AgentJobWatchPort,
    SourcingBriefPort,
    AgentSourcingSearchPort,
    SourcingHiddenVerdictsPort,
    AgentProposalCreationPort,
    AgentProposalConfirmationPort,
    AgentProposalCardPort,
    ChatPilotPort,
    AgentTranscriptRedactionStore,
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
    CampaignBounceAcknowledgementPort,
    CampaignMembersSnapshotPort,
    CampaignSequencePort,
    ClientLinkedInPort,
    LinkedInAccountHealthPort,
    LinkedInSequencePort,
    LinkedInMembersPort,
    LinkedInAdmissionPort,
    LinkedInStagePreparationPort,
    LinkedInInboxStore,
    LinkedInInboundReducerStore,
    LinkedInReplyQuarantineReadPort,
    LinkedInReplyQuarantineStorePort,
    LinkedInTriageReplyWebPort,
    LinkedInTriageReplyStorePort,
    LinkedInDeliveryLedgerPort,
    LinkedInControlsPort,
    LinkedInRemoteControlStorePort,
    LinkedInControlSpecificationPort,
    LinkedInControlDraftPort,
    LinkedInRemoteControlReadPort,
    LinkedInDeliveryStorePort,
    LinkedInDeliveryObservationStorePort,
    SourcingAnalysisPort,
    SourcingWorkspacePort,
    RoleActivationPort,
    AutonomousSourcingPort,
    AutonomousSourcingPersonaModePort,
    AutonomousSourcingReviewDecisionPort,
    AutonomousSourcingRoleReviewQueuePort,
    AutonomousSourcingRolePersonaReadPort,
    AutonomousSourcingRolePersonaEditPort,
    AutonomousSourcingPersonaCycleWorkerPort,
    AutonomousSourcingFitJudgeWorkerPort,
    AutonomousSourcingMoveReadWorkerPort,
    AutonomousSourcingMoveReadQueryPort,
    AutonomousSourcingMoveSignalSource,
    AutonomousSourcingCyclePanelPort,
    AutonomousSourcingPersonaRunWorkerPort,
    AutonomousSourcingPersonaSearchPlanPort,
    AutonomousSourcingPersonaSearchWorkerPort,
    AutonomousSourcingPersonaWritingWorkerPort,
    AutonomousSourcingRolePersonaStatsReadPort,
    AutonomousSourcingRolePersonaUpkeepPort,
    AutonomousSourcingStartWorkerPort,
    AutonomousSourcingStartPort,
    AutonomousSourcingPersonaAdvancePort,
    AutonomousSourcingNextRoundPort,
    AutonomousSourcingPolicyPort,
    AutonomousSourcingActivityPort,
    AutonomousSourcingReviewMetricsPort,
    AutonomousSourcingOutcomeMetricsPort,
    AutonomousSourcingAdvancePort,
    AutonomousSourcingAdvanceWorkerPort,
    AutonomousSourcingBriefSnapshotStore,
    AutonomousSourcingBriefSource,
    AutonomousSourcingCyclePort,
    AutonomousSourcingCycleWorkerPort,
    AutonomousSourcingReviewPort,
    AutonomousSourcingSearchesPort,
    AutonomousSourcingTargetListPort,
    AutonomousSourcingTargetListBuildWorkerPort,
    AutonomousSourcingTargetConfirmationWorkerPort,
    AutonomousSourcingStageWorkerPort,
    ClientCompanyStagePort,
    MarketHeadcountBackfillWorkerPort,
    MarketCompanyAsOfWorkerPort,
    MarketCompanyEnrichmentWorkerPort,
    MarketOpennessMemberPort,
    MarketOpennessWorkerPort,
    OutcomeProjectionWorkerPort,
    OutcomeStatsMemberPort,
    OutcomeStatsWorkerPort,
    PersonCareerFactsWorkerPort,
    PersonProfileRefreshMemberPort,
    PersonProfileRefreshWorkerPort,
    RoleTalentStudyMemberPort,
    RoleTalentStudyWorkerPort,
    RoleTargetMemberPort,
    RoleTargetWorkerPort,
    TalentPoolMemberPort,
    TalentPoolWorkerPort,
    TenureBaselineWorkerPort,
    MarketCompanyRefreshWorkerPort,
    MarketCompanyTrackingWebPort,
    MarketCompanyTrackingWorkerPort,
    MarketDataRefreshPort,
    MarketRefreshWebPort,
    MarketRefreshWorkerPort,
    MarketNewsEnqueuePort,
    MarketNewsWorkerPort,
    MarketSignalPort,
    MarketSignalScreensPort,
    TalentIntelligencePolicyPort,
    TalentIntelligenceSpendLedgerPort,
    TalentIntelligenceSpendReadPort,
    TalentRoleBriefMemberPort,
    TalentRoleBriefSource,
    AutonomousSourcingExclusionPort,
    AutonomousSourcingLearningRunWorkerPort,
    AutonomousSourcingLearningsPort,
    AutonomousSourcingRoleBrainSuggestionsPort,
    AutonomousSourcingRoleBrainSuggestionsWorkerPort,
    AutonomousSourcingPersonaWorkerPort,
    AutonomousSourcingSearchWorkerPort,
    AutonomousSourcingJudgementWorkerPort,
    AutonomousJudgeReplayWorkerPort,
    AutonomousFitJudgeReplayWorkerPort,
    RoleSourcingActivationPort,
    SourcingChatExaAdmission,
    SourcingChatTurnEnvelopeStore,
    SourcingChatTurnPort,
    SourcingChecklistRescorePort,
    SourcingRunPort,
    RequestedSourcingRunLookupPort,
    SourcingRunScanPort,
    Pick<
      SourcingExaRunStore,
      | "admitExaRequest"
      | "ensureGlobalProviderConnectionId"
      | "persistExaSourcingRunChunk"
      | "recordExaRateCooldown"
      | "settleExaSourcingRunPage"
    >,
    LinkedInImportRequestPort,
    LinkedInImportReadPort,
    Omit<LinkedInImportRunPort, "persistSourcingRunChunk">,
    CompanyFactsMaintenanceStore,
    CandidateReviewPort,
    CandidateDecisionSwitchPort,
    SourcingReviewFacetsPort,
    SourcingCardProfilesPort,
    SourcingDuplicateDecisionRowsPort,
    SourcingVersionRequirementLabelsPort,
    SourcingPacksPort,
    AgentPackSuppressionPort,
    AgentSourcingThreadPort,
    AgentSourcingFeedbackPort,
    AgentRoleBriefPort,
    SourcingStatusPort,
    CandidateStagePort,
    RoleCandidatesPort,
    SourcingLabelCalibrationPort,
    SourcingRunEvaluationPort,
    CandidatePipelinePort,
    CompanyBrainEditPort,
    CompanyBrainGenerationPort,
    CompanyBrainRefreshPort,
    CompanyBrainOutboxDispatchPort,
    CompanyBrainReadPort,
    CompanyBrainRecoveryPort,
    CompanyCreationPort,
    CompanyDataUsePolicyPort,
    CompanyLogoPort,
    MemberAccessPort,
    ActingMemberPort,
    CompanyOverviewPort,
    CompanySuppressionPort,
    MemberAdministrationPort,
    OutreachSendingPort,
    CompanySendingDomainsPort,
    OperatorAlertPort,
    SendingConnectionPort,
    MailboxSendingHealthPort,
    SettingsSendingHealthPort,
    MailboxHealthEvaluationPort,
    OutboxDispatchPort,
    ProviderEffectStore,
    ProvisioningDatabaseStore,
    SlackChannelWorkerStore,
    SlackSubmissionWorkerStore,
    InterestedReplyAlertStorePort,
    SubmissionDeliveryReadPort,
    SubmissionDeliveryCommandPort,
    SlackChannelWebPort,
    SlackDecisionIngressPort,
    SlackDecisionCorrectionPort,
    SlackClientStateReadPort,
    TriageClientStateReadPort,
    SlackThreadStore,
    OperatorTasksPort,
    LinkedInSenderTasksPort,
    SendingMemberClientDecisionsPort,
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
    TriageDecisionStorePort,
    MessageDraftStorePort,
    MessageDraftStatePort,
    TriageReplySendStorePort,
    HistoricalReplyReviewPort,
    ClientMailboxPort,
    ClientMailboxWorkerPort,
    BookingConnectionPort,
    ClientConnectConsentPort,
    ClientConnectInvitationPort,
    ClientConnectionCallPort,
    ClientConnectionPort,
    ClientContextIntakePort,
    ClientContextFollowUpPort,
    ClientContextManualPort,
    ClientContextRequestPort,
    ClientContextRetentionPort,
    ContextBrainBuildPort,
    ContextBrainPort,
    ContextItemExtractionPort,
    McpOAuthStore,
    BookingConnectionWorkerPort,
    BookingTokenLeaseStore,
    BookingWebhookIntakeStore,
    BookingInboxStore,
    BookingSyncStore,
    BookingSyncContextStore,
    GoogleCalendarWorkerRepository,
    BookingReviewPort,
    MeetingBookingAlertStore,
    LandingSearchIntakePort,
    LandingSearchDeliveryPort,
    CompensationJobPort,
    CompensationReadPort,
    SourcingCompensationPolicyReadPort,
    MeetingBookingRetentionStore,
    UnbookedCandidateSweepStore,
    UnmatchedReplyStorePort,
    UnmatchedReplyReadPort,
    RoleSubmissionsReadPort,
    SendingWebhookStore,
    SendingWebhookMaintenanceStore,
    SourcingLabelSampleStore,
    SourcingProfileRedactionStore,
    SlackInboxStore,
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
    RetainedSendingAttributionPort,
    SendingOutboundEvidenceMaintenanceStore,
    SendingReplyStore,
    SendingFactStore,
    SendingReleaseDatabaseStore,
    SendingSyncDatabaseStore,
    SendingLaunchDatabaseStore,
    Partial<SendingDayAuthorizationDatabaseStore>,
    Partial<PendingSendingDayCommandsStore>,
    ScopedSendingDatabaseStore {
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

function runtimeSettings(
  runtime: DatabaseRuntime,
  executionProfile?: DatabaseExecutionProfile,
) {
  if (executionProfile === "mcp-call") {
    if (runtime !== "worker") throw new RuntimeDatabaseError();
    return {
      applicationName: "provena_workflows_mcp",
      connectionTimeout: 5_000,
      idleTransactionTimeout: 5_000,
      maximumConnections: 1,
      statementTimeout: 5_000,
      transactionMaxWait: 2_000,
      transactionTimeout: 5_000,
    };
  }
  if (executionProfile !== undefined) {
    if (executionProfile !== "slack-interaction" || runtime !== "web")
      throw new RuntimeDatabaseError();
    return {
      applicationName: "provena_web_slack_interaction",
      connectionTimeout: 500,
      idleTransactionTimeout: 1_000,
      maximumConnections: 1,
      statementTimeout: 1_000,
      transactionMaxWait: 500,
      transactionTimeout: 1_500,
    };
  }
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
        maximumConnections: 10,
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
  executionProfile?: DatabaseExecutionProfile,
): Readonly<PoolConfig> {
  const settings = runtimeSettings(runtime, executionProfile);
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
  if (runtime === "web")
    poolConfig.lock_timeout =
      executionProfile === "slack-interaction" ? 500 : lockTimeoutMilliseconds;
  if (executionProfile === "mcp-call") {
    // A lock wait fails well before the statement bound, and the client gives up just after it.
    poolConfig.lock_timeout = 2_000;
    poolConfig.query_timeout = 5_500;
  }
  if (executionProfile === "slack-interaction") {
    // PostgreSQL17 enforces the transaction deadline even if the client disconnects.
    poolConfig.options = "-c transaction_timeout=1500";
    poolConfig.query_timeout = 1_250;
  }
  return Object.freeze(poolConfig);
}

function reportPoolError(callback: (() => void) | undefined): void {
  try {
    callback?.();
  } catch {
    // A reporting hook must not turn an idle connection failure into a crash.
  }
}

function constructDatabaseConnection(
  poolConfig: Readonly<PoolConfig>,
  settings: ReturnType<typeof runtimeSettings>,
  diagnosticPool: boolean,
  onError: (() => void) | undefined,
  disposePool: boolean,
): SharedDatabaseRuntime {
  const pool = diagnosticPool ? new ReadDiagnosticPool(poolConfig) : undefined;
  // A shared pool must outlive the adapter: if the adapter disposed it after a
  // failed start, PrismaPg would fall back to an unobserved, unattached pool.
  const adapter = new PrismaPg(pool ?? poolConfig, {
    disposeExternalPool: disposePool,
    onPoolError: () => reportPoolError(onError),
    schema: "app",
  });
  const client = new PrismaClient({
    adapter,
    errorFormat: "minimal",
    transactionOptions: {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: settings.transactionMaxWait,
      timeout: settings.transactionTimeout,
    },
  });
  return { client, pool };
}

/**
 * Construct a server-runtime database facade over a deliberately small
 * node-postgres pool.
 *
 * The interactive web runtime without an execution profile shares one Prisma
 * client and pool per server instance, keyed by connection string, so repeated
 * calls reuse warm connections instead of paying client construction and a new
 * TLS/SCRAM handshake each time. Callers still own the returned facade and
 * must close it: closing refuses further calls on that facade but leaves the
 * shared pool open for the next one. A regenerated Prisma client during local
 * development needs a dev-server restart to replace the retained client.
 *
 * Every other runtime and profile builds a private client and pool per call;
 * `close()` disconnects them, and only those runtimes honour `onError`.
 */
export function createDatabase(
  connectionString: string,
  options: CreateDatabaseOptions,
): Database {
  const poolConfig = createDatabasePoolConfig(
    connectionString,
    options.runtime,
    options.executionProfile,
  );
  const settings = runtimeSettings(options.runtime, options.executionProfile);
  const shared =
    options.runtime === "web" && options.executionProfile === undefined;
  let connection: SharedDatabaseRuntime;
  try {
    connection = shared
      ? acquireSharedDatabaseRuntime(
          sharedRuntimeKey(
            options.runtime,
            options.executionProfile,
            connectionString,
          ),
          () =>
            constructDatabaseConnection(
              poolConfig,
              settings,
              true,
              recordSharedPoolError,
              false,
            ),
        )
      : constructDatabaseConnection(
          poolConfig,
          settings,
          options.readDiagnostics !== undefined,
          options.onError,
          true,
        );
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
  const { client } = connection;
  const observedPool =
    options.readDiagnostics === undefined ? undefined : connection.pool;
  const withReportedConnection = <T>(read: () => Promise<T>): Promise<T> =>
    observedPool === undefined
      ? read()
      : observedPool.withOperation(
          "database_connection",
          options.readDiagnostics,
          read,
        );

  reportReadDiagnostic(options.readDiagnostics, {
    operation: "database_handle",
    stage: "handle",
    outcome: "success",
    elapsedMs: 0,
  });
  let closed = false;
  let closing: Promise<void> | undefined;
  const agentAuditScope = createAgentAuditScope(
    () => new RuntimeDatabaseError(),
  );
  // Every repository's SQL goes through here, so one place carries the agent
  // context to the doors. Under a context the setting and the query share one
  // batch transaction: the setting is local to it, so it cannot outlive the
  // query or reach another connection of the pool.
  const runQuery = (
    query: TemplateStringsArray,
    values: readonly unknown[],
  ): Promise<unknown> => {
    const agentContext = agentAuditScope.current();
    if (agentContext === undefined) return client.$queryRaw(query, ...values);
    return client
      .$transaction([
        client.$executeRaw`select pg_catalog.set_config('provena.agent_context', ${agentContext}, true)`,
        client.$queryRaw(query, ...values),
      ])
      .then((results) => results[1]);
  };
  const executeMemberAccessQuery: MemberAccessQueryExecutor = (
    query,
    ...values
  ) => {
    if (options.readDiagnostics === undefined || observedPool === undefined)
      return runQuery(query, values);
    // SQL identifiers are compiled source; values and raw query text never cross.
    const name = query[0]?.match(
      /^\s*select\s+private\.([a-z][a-z0-9_]*)\s*\(/u,
    )?.[1];
    return observedPool.withOperation(
      name ?? "database_query",
      options.readDiagnostics,
      () =>
        observeRead(
          options.readDiagnostics,
          name ?? "database_query",
          "sql",
          () => runQuery(query, values),
        ),
    );
  };
  const publication = createCampaignPublicationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const bounceAcknowledgement = createCampaignBounceAcknowledgementRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentConversations = createAgentConversationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentProposedActions = createAgentProposedActionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentJobWatches = createAgentJobWatchRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentCompanyLookups = createAgentCompanyLookupRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentSourcingBriefs = createAgentSourcingBriefRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentSourcingSearches = createAgentSourcingSearchRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingHiddenVerdicts = createSourcingHiddenVerdictsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const chatPilot = createChatPilotRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const campaignMembers = createCampaignMembersRepository(
    (read) =>
      withReportedConnection(() =>
        client.$transaction(
          async (transaction) => {
            await transaction.$executeRaw`set transaction read only`;
            return read((query, ...values) =>
              transaction.$queryRaw(query, ...values),
            );
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
        ),
      ),
    {
      linkedin: (execute) =>
        createLinkedInMembersRepository(
          execute,
          () => new RuntimeDatabaseError(),
        ),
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
  const companyCreation = createCompanyCreationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyBrainRead = createCompanyBrainReadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyDataUsePolicy = createCompanyDataUsePolicyRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyLogo = createCompanyLogoRepository(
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
  const linkedInAccountHealth = createLinkedInAccountHealthRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientLinkedIn = createClientLinkedInRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInMembers = createLinkedInMembersRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInAdmission = createLinkedInAdmissionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInControls = createLinkedInControlsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInRemoteControls = createLinkedInRemoteControlsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInDeliveryLedger = createLinkedInDeliveryLedgerRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInDelivery = createLinkedInDeliveryRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInInbox = createLinkedInInboxRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInInbound = createLinkedInInboundRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInTriageReplyWeb = createLinkedInTriageReplyWebRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInTriageReplyStore = createLinkedInTriageReplyStoreRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInStage = createLinkedInStageRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInSequence = createLinkedInSequenceRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const campaignSequence = createCampaignSequenceRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingWorkspace = createSourcingWorkspaceRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleSourcingActivation = createRoleSourcingActivationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleActivation = createRoleActivationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcing = createAutonomousSourcingRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingPersonaMode =
    createAutonomousSourcingPersonaModeRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingReviewDecisions =
    createAutonomousSourcingReviewDecisionRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingRoleReviewQueue =
    createAutonomousSourcingRoleReviewQueueRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingRolePersonas =
    createAutonomousSourcingRolePersonaRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingRolePersonaEdits =
    createAutonomousSourcingRolePersonaEditRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingPersonaRuns =
    createAutonomousSourcingPersonaRunWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingPersonaSearchPlan =
    createAutonomousSourcingPersonaSearchPlanRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingPersonaSearchRun =
    createAutonomousSourcingPersonaSearchRunRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingPersonaWriting =
    createAutonomousSourcingPersonaWritingRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingPersonaCycle =
    createAutonomousSourcingPersonaCycleRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingFitJudge = createAutonomousSourcingFitJudgeRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingMoveRead = createAutonomousSourcingMoveReadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingMoveSignals =
    createAutonomousSourcingMarketMoveSignalSource(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingCyclePanel =
    createAutonomousSourcingCyclePanelRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingStartWorker =
    createAutonomousSourcingStartWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingStartWeb = createAutonomousSourcingStartWebRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingNextRoundWeb =
    createAutonomousSourcingNextRoundRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingPersonaAdvanceWorker =
    createAutonomousSourcingPersonaAdvanceRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingRolePersonaUpkeep =
    createAutonomousSourcingRolePersonaUpkeepRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingRolePersonaStats =
    createAutonomousSourcingRolePersonaStatsRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingBrief = createAutonomousSourcingBriefRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingPolicy = createAutonomousSourcingPolicyRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingCycles = createAutonomousSourcingCycleRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingActivity = createAutonomousSourcingActivityRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingReviewMetrics =
    createAutonomousSourcingReviewMetricsRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingOutcomeMetrics =
    createAutonomousSourcingOutcomeMetricsRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingAdvance = createAutonomousSourcingAdvanceRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingAdvanceWorker =
    createAutonomousSourcingAdvanceWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingReview = createAutonomousSourcingReviewRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingCycleWorker =
    createAutonomousSourcingCycleWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingSearches = createAutonomousSourcingSearchesRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingTargetList =
    createAutonomousSourcingTargetListRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingTargetConfirmation =
    createAutonomousSourcingTargetConfirmationWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingCompanyStageWorker =
    createAutonomousSourcingCompanyStageWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const clientCompanyStage = createClientCompanyStageRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingTargetListBuild =
    createAutonomousSourcingTargetListBuildWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const marketHeadcountBackfill = createMarketHeadcountBackfillWorkerRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketCompanyRefresh = createMarketCompanyRefreshWorkerRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketDataRefresh = createMarketDataRefreshRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketNewsEnqueue = createMarketNewsEnqueueRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketNewsResearch = createMarketNewsResearchWorkerRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketSignal = createMarketSignalRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketSignalsRead = createMarketSignalsReadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const talentIntelligencePolicy = createTalentIntelligencePolicyRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const talentIntelligenceSpend = createTalentIntelligenceSpendRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const talentRoleBrief = createTalentRoleBriefRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketCompanyEnrichment = createMarketCompanyEnrichmentRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const personCareerFacts = createPersonCareerFactsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const personProfileRefreshes = createPersonProfileRefreshRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleTalentStudies = createRoleTalentStudyRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const tenureBaselines = createTenureBaselineRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const outcomeEvents = createOutcomeEventsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const outcomeStats = createOutcomeStatsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const talentPool = createTalentPoolRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleTargets = createRoleTargetRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketCompanyAsOf = createMarketCompanyAsOfRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketOpenness = createMarketOpennessRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketCompanyTracking = createMarketCompanyTrackingRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const marketRefresh = createMarketRefreshRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const autonomousSourcingLearningRun =
    createAutonomousSourcingLearningRunWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingExclusion =
    createAutonomousSourcingExclusionRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingLearnings =
    createAutonomousSourcingLearningsRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingRoleBrainSuggestions =
    createAutonomousSourcingRoleBrainSuggestionsRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingRoleBrainSuggestionsWorker =
    createAutonomousSourcingRoleBrainSuggestionsWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingPersonaWorker =
    createAutonomousSourcingPersonaWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingSearchWorker =
    createAutonomousSourcingSearchWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousSourcingJudgementWorker =
    createAutonomousSourcingJudgementWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousJudgeReplayWorker =
    createAutonomousJudgeReplayWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const autonomousFitJudgeReplayWorker =
    createAutonomousFitJudgeReplayWorkerRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const sourcingChatTurn = createSourcingChatTurnRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingChatTurnEnvelope = createSourcingChatTurnEnvelopeRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingExaRun = createSourcingExaRunRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingChatExaAdmission =
    createSourcingChatExaAdmission(sourcingExaRun);
  const sourcingRun = createSourcingRunRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInImport = createLinkedInImportRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const companyFacts = createCompanyFactsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const candidateReview = createCandidateReviewRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const candidateDecisionSwitch = createCandidateDecisionSwitchRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingReviewFacets = createSourcingReviewFacetsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingCardProfiles = createSourcingCardProfilesRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingDuplicateDecisionRows =
    createSourcingDuplicateDecisionRowsRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const sourcingVersionRequirementLabels =
    createSourcingVersionRequirementLabelsRepository(
      executeMemberAccessQuery,
      () => new RuntimeDatabaseError(),
    );
  const agentSourcingPacks = createAgentSourcingPacksRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentSourcingResults = createAgentSourcingResultsRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentPackSuppression = createAgentPackSuppressionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentSourcingThread = createAgentSourcingThreadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentSourcingFeedback = createAgentSourcingFeedbackRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const agentRoleBrief = createAgentRoleBriefRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingStatus = createSourcingStatusRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const candidateStage = createCandidateStageRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const roleCandidates = createRoleCandidatesRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingLabelCalibration = createSourcingLabelCalibrationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const sourcingRunEvaluation = createSourcingRunEvaluationRepository(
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
  const companySendingDomains = createCompanySendingDomainsRepository(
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
  const scopedSending = createScopedSendingRepository(
    executeMemberAccessQuery,
    options.campaignBodySanitizer ?? {
      sanitizeBody: () => ({ ok: false, refusals: [] }),
    },
  );
  const pendingSendingDayCommands = createPendingSendingDayCommandsRepository(
    executeMemberAccessQuery,
  );
  const sendingWebhooks = createSendingWebhookRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackInbox = createSlackInboxRepository(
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
  const triageDecisions = createTriageDecisionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const triageDrafts = createTriageDraftRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientMailboxes = createClientMailboxRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientMailboxWorker = createClientMailboxWorkerRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const bookingConnections = createBookingConnectionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientConnectInvitations = createClientConnectInvitationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientConnectConsent = createClientConnectConsentRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const mcpOAuth = createMcpOAuthRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientConnectionCalls = createClientConnectionCallRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientConnections = createClientConnectionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientContextItems = createClientContextItemRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientContextManual = createClientContextManualRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientContextRetention = createClientContextRetentionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientContextRequests = createClientContextRequestRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const clientContextFollowUps = createClientContextFollowUpRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const contextBrains = createContextBrainRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const contextBrainBuilds = createContextBrainBuildRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const contextItemExtractions = createContextItemExtractionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const bookingConnectionWorker = createBookingConnectionWorkerRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const bookingSync = createBookingSyncRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const googleCalendar = createGoogleCalendarWorkerRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const bookingReview = createBookingReviewRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const meetingBookingAlerts = createMeetingBookingAlertRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const compensationPolicy = createSourcingCompensationPolicyRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const compensation = createCompensationRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const landingSearchRequests = createLandingSearchRequestRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const historicalReplyReviews = createHistoricalReplyReviewRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const triageUnmatched = createTriageUnmatchedRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const triageReplySends = createTriageReplySendRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const provisioning = createProvisioningRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackClientDecisions = createSlackClientDecisionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackClientThreads = createSlackClientThreadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackOperatorTasks = createSlackOperatorTasksRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const linkedInSenderTasks = createLinkedInSenderTasksRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackClientReads = createSlackClientReadRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackClientFacets = createSlackMemberClientFacetsRepository(
    executeMemberAccessQuery,
  );
  const slackSubmissionWeb = createSlackSubmissionWebRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackSubmissions = createSlackSubmissionRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const interestedReplyAlerts = createInterestedReplyAlertRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackChannels = createSlackChannelRepository(
    executeMemberAccessQuery,
    () => new RuntimeDatabaseError(),
  );
  const slackChannelWeb = createSlackChannelWebRepository(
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
    loadCompanyIdentityById: async (
      ...arguments_: Parameters<CompanyBrainReadPort["loadCompanyIdentityById"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyBrainRead.loadCompanyIdentityById(...arguments_);
    },
    loadCompanyDataUsePolicies: async (
      ...arguments_: Parameters<
        CompanyDataUsePolicyPort["loadCompanyDataUsePolicies"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyDataUsePolicy.loadCompanyDataUsePolicies(...arguments_);
    },
    recordCompanyDataUsePolicy: async (
      ...arguments_: Parameters<
        CompanyDataUsePolicyPort["recordCompanyDataUsePolicy"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyDataUsePolicy.recordCompanyDataUsePolicy(...arguments_);
    },
    loadCompanyLogo: async (
      ...arguments_: Parameters<CompanyLogoPort["loadCompanyLogo"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyLogo.loadCompanyLogo(...arguments_);
    },
    uploadCompanyLogo: async (
      ...arguments_: Parameters<CompanyLogoPort["uploadCompanyLogo"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyLogo.uploadCompanyLogo(...arguments_);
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
    loadReusableCompanySendingDomains: async (
      ...arguments_: Parameters<
        CompanySendingDomainsPort["loadReusableCompanySendingDomains"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companySendingDomains.loadReusableCompanySendingDomains(
        ...arguments_,
      );
    },
    reuseCompanySendingDomain: async (
      ...arguments_: Parameters<
        CompanySendingDomainsPort["reuseCompanySendingDomain"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companySendingDomains.reuseCompanySendingDomain(...arguments_);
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
    listRetryableSendingAttribution: async (
      ...arguments_: Parameters<
        RetainedSendingAttributionPort["listRetryableSendingAttribution"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingOutboundEvidence.listRetryableSendingAttribution(
        ...arguments_,
      );
    },
    retryRetainedSendingAttribution: async (
      ...arguments_: Parameters<
        RetainedSendingAttributionPort["retryRetainedSendingAttribution"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingOutboundEvidence.retryRetainedSendingAttribution(
        ...arguments_,
      );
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
    redactExpiredFilteredProfileSnapshots: async (
      ...arguments_: Parameters<
        SourcingProfileRedactionStore["redactExpiredFilteredProfileSnapshots"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.redactExpiredFilteredProfileSnapshots(...arguments_);
    },
    redactExpiredAutonomousRejectProfiles: async (
      ...arguments_: Parameters<
        SourcingProfileRedactionStore["redactExpiredAutonomousRejectProfiles"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.redactExpiredAutonomousRejectProfiles(...arguments_);
    },
    drawSourcingLabelSamples: async (
      ...arguments_: Parameters<
        SourcingLabelSampleStore["drawSourcingLabelSamples"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.drawSourcingLabelSamples(...arguments_);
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
    recordStopEcho: async (
      ...arguments_: Parameters<SendingWebhookStore["recordStopEcho"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingWebhooks.recordStopEcho(...arguments_);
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
    // The Slack ingress route runs in the web deployable, so accept is the one
    // Slack inbox member the web runtime holds; the rest are the processor's.
    acceptSlackEvent: async (
      ...arguments_: Parameters<SlackInboxStore["acceptSlackEvent"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackInbox.acceptSlackEvent(...arguments_);
    },
    claimSlackEvents: async (
      ...arguments_: Parameters<SlackInboxStore["claimSlackEvents"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return slackInbox.claimSlackEvents(...arguments_);
    },
    finalizeSlackEvent: async (
      ...arguments_: Parameters<SlackInboxStore["finalizeSlackEvent"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return slackInbox.finalizeSlackEvent(...arguments_);
    },
    recordSlackEventFailure: async (
      ...arguments_: Parameters<SlackInboxStore["recordSlackEventFailure"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return slackInbox.recordSlackEventFailure(...arguments_);
    },
    recordSlackInviteEvent: async (
      ...arguments_: Parameters<SlackInboxStore["recordSlackInviteEvent"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return slackInbox.recordSlackInviteEvent(...arguments_);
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
    recordReplyContent: async (
      ...arguments_: Parameters<SendingReplyStore["recordReplyContent"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingReplies.recordReplyContent(...arguments_);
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
    loadLinkedInReplyQuarantines: async (
      ...arguments_: Parameters<
        LinkedInReplyQuarantineReadPort["loadLinkedInReplyQuarantines"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageReads.loadLinkedInReplyQuarantines(...arguments_);
    },
    loadLinkedInReplyQuarantineDetail: async (
      ...arguments_: Parameters<
        LinkedInReplyQuarantineReadPort["loadLinkedInReplyQuarantineDetail"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageReads.loadLinkedInReplyQuarantineDetail(...arguments_);
    },
    resolveLinkedInReplyQuarantine: async (
      ...arguments_: Parameters<
        LinkedInReplyQuarantineStorePort["resolveLinkedInReplyQuarantine"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageThreads.resolveLinkedInReplyQuarantine(...arguments_);
    },
    declineTriageThread: async (
      ...arguments_: Parameters<TriageDecisionStorePort["declineTriageThread"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageDecisions.declineTriageThread(...arguments_);
    },
    closeTriageThreadNotInterested: async (
      ...arguments_: Parameters<
        TriageDecisionStorePort["closeTriageThreadNotInterested"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageDecisions.closeTriageThreadNotInterested(...arguments_);
    },
    submitFromTriage: async (
      ...arguments_: Parameters<TriageDecisionStorePort["submitFromTriage"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageDecisions.submitFromTriage(...arguments_);
    },
    loadTriageSubmissionCardPreview: async (
      ...arguments_: Parameters<
        TriageDecisionStorePort["loadTriageSubmissionCardPreview"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageDecisions.loadTriageSubmissionCardPreview(...arguments_);
    },
    requestMessageDraft: async (
      ...arguments_: Parameters<MessageDraftStorePort["requestMessageDraft"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageDrafts.requestMessageDraft(...arguments_);
    },
    discardMessageDraft: async (
      ...arguments_: Parameters<MessageDraftStorePort["discardMessageDraft"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageDrafts.discardMessageDraft(...arguments_);
    },
    loadMessageDraftState: async (
      ...arguments_: Parameters<MessageDraftStatePort["loadMessageDraftState"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageDrafts.loadMessageDraftState(...arguments_);
    },
    createBookingInvitation: async (
      ...args: Parameters<BookingConnectionPort["createBookingInvitation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.createBookingInvitation(...args);
    },
    loadBookingConnections: async (
      ...args: Parameters<BookingConnectionPort["loadBookingConnections"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.loadBookingConnections(...args);
    },
    disconnectBookingConnection: async (
      ...args: Parameters<BookingConnectionPort["disconnectBookingConnection"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.disconnectBookingConnection(...args);
    },
    loadBookingInvitation: async (
      ...args: Parameters<BookingConnectionPort["loadBookingInvitation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.loadBookingInvitation(...args);
    },
    closeBookingOAuth: async (
      ...args: Parameters<BookingConnectionPort["closeBookingOAuth"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.closeBookingOAuth(...args);
    },
    loadAbandonedBookingOAuth: async (
      ...args: Parameters<BookingConnectionPort["loadAbandonedBookingOAuth"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.loadAbandonedBookingOAuth(...args);
    },
    submitCalcomApiKey: async (
      ...args: Parameters<BookingConnectionPort["submitCalcomApiKey"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.submitCalcomApiKey(...args);
    },
    beginBookingOAuth: async (
      ...args: Parameters<BookingConnectionPort["beginBookingOAuth"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.beginBookingOAuth(...args);
    },
    completeBookingOAuth: async (
      ...args: Parameters<BookingConnectionPort["completeBookingOAuth"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.completeBookingOAuth(...args);
    },
    disconnectBookingByInvitation: async (
      ...args: Parameters<
        BookingConnectionPort["disconnectBookingByInvitation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingConnections.disconnectBookingByInvitation(...args);
    },
    createClientConnectInvitation: async (
      ...args: Parameters<
        ClientConnectInvitationPort["createClientConnectInvitation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnectInvitations.createClientConnectInvitation(...args);
    },
    revokeClientConnectInvitation: async (
      ...args: Parameters<
        ClientConnectInvitationPort["revokeClientConnectInvitation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnectInvitations.revokeClientConnectInvitation(...args);
    },
    openClientConnectInvitation: async (
      ...args: Parameters<
        ClientConnectInvitationPort["openClientConnectInvitation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnectInvitations.openClientConnectInvitation(...args);
    },
    loadCompanyClientConnections: async (
      ...args: Parameters<ClientConnectionPort["loadCompanyClientConnections"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnections.loadCompanyClientConnections(...args);
    },
    disconnectClientConnection: async (
      ...args: Parameters<ClientConnectionPort["disconnectClientConnection"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnections.disconnectClientConnection(...args);
    },
    narrowClientConnectionSources: async (
      ...args: Parameters<ClientConnectionPort["narrowClientConnectionSources"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnections.narrowClientConnectionSources(...args);
    },
    loadClientConnectConsent: async (
      ...args: Parameters<ClientConnectConsentPort["loadClientConnectConsent"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnectConsent.loadClientConnectConsent(...args);
    },
    acceptClientConnection: async (
      ...args: Parameters<ClientConnectConsentPort["acceptClientConnection"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnectConsent.acceptClientConnection(...args);
    },
    declineClientConnectConsent: async (
      ...args: Parameters<
        ClientConnectConsentPort["declineClientConnectConsent"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientConnectConsent.declineClientConnectConsent(...args);
    },
    registerMcpOAuthClient: async (
      ...args: Parameters<McpOAuthStore["registerMcpOAuthClient"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return mcpOAuth.registerMcpOAuthClient(...args);
    },
    loadMcpOAuthClient: async (
      ...args: Parameters<McpOAuthStore["loadMcpOAuthClient"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return mcpOAuth.loadMcpOAuthClient(...args);
    },
    beginMcpAuthorization: async (
      ...args: Parameters<McpOAuthStore["beginMcpAuthorization"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return mcpOAuth.beginMcpAuthorization(...args);
    },
    exchangeMcpAuthorizationCode: async (
      ...args: Parameters<McpOAuthStore["exchangeMcpAuthorizationCode"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return mcpOAuth.exchangeMcpAuthorizationCode(...args);
    },
    refreshMcpToken: async (
      ...args: Parameters<McpOAuthStore["refreshMcpToken"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return mcpOAuth.refreshMcpToken(...args);
    },
    revokeMcpGrant: async (
      ...args: Parameters<McpOAuthStore["revokeMcpGrant"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return mcpOAuth.revokeMcpGrant(...args);
    },
    authenticateMcpToken: async (
      ...args: Parameters<McpOAuthStore["authenticateMcpToken"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return mcpOAuth.authenticateMcpToken(...args);
    },
    admitClientConnectionCall: async (
      ...args: Parameters<ClientConnectionCallPort["admitClientConnectionCall"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientConnectionCalls.admitClientConnectionCall(...args);
    },
    recordClientConnectionCall: async (
      ...args: Parameters<
        ClientConnectionCallPort["recordClientConnectionCall"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientConnectionCalls.recordClientConnectionCall(...args);
    },
    loadClientConnectionStatus: async (
      ...args: Parameters<
        ClientConnectionCallPort["loadClientConnectionStatus"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientConnectionCalls.loadClientConnectionStatus(...args);
    },
    recordReportedContextSources: async (
      ...args: Parameters<
        ClientConnectionCallPort["recordReportedContextSources"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientConnectionCalls.recordReportedContextSources(...args);
    },
    acceptContextItemPart: async (
      ...args: Parameters<ClientContextIntakePort["acceptContextItemPart"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextItems.acceptContextItemPart(...args);
    },
    addMemberContextItem: async (
      ...args: Parameters<ClientContextManualPort["addMemberContextItem"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientContextManual.addMemberContextItem(...args);
    },
    removeMemberContextItem: async (
      ...args: Parameters<ClientContextManualPort["removeMemberContextItem"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientContextManual.removeMemberContextItem(...args);
    },
    importRoleInputsAsContext: async (
      ...args: Parameters<ClientContextManualPort["importRoleInputsAsContext"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextManual.importRoleInputsAsContext(...args);
    },
    requestContextDeletion: async (
      ...args: Parameters<ClientContextRetentionPort["requestContextDeletion"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientContextRetention.requestContextDeletion(...args);
    },
    processContextDeletionRequests: async (
      ...args: Parameters<
        ClientContextRetentionPort["processContextDeletionRequests"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextRetention.processContextDeletionRequests(...args);
    },
    redactExpiredContextItems: async (
      ...args: Parameters<
        ClientContextRetentionPort["redactExpiredContextItems"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextRetention.redactExpiredContextItems(...args);
    },
    deleteExpiredContextRecords: async (
      ...args: Parameters<
        ClientContextRetentionPort["deleteExpiredContextRecords"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextRetention.deleteExpiredContextRecords(...args);
    },
    publishContextBrainVersion: async (
      ...args: Parameters<ContextBrainPort["publishContextBrainVersion"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextBrains.publishContextBrainVersion(...args);
    },
    loadContextBrainForBuild: async (
      ...args: Parameters<ContextBrainPort["loadContextBrainForBuild"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextBrains.loadContextBrainForBuild(...args);
    },
    loadContextBrain: async (
      ...args: Parameters<ContextBrainPort["loadContextBrain"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return contextBrains.loadContextBrain(...args);
    },
    listContextBrainVersions: async (
      ...args: Parameters<ContextBrainPort["listContextBrainVersions"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return contextBrains.listContextBrainVersions(...args);
    },
    queueContextBrainBuildForTrigger: async (
      ...args: Parameters<
        ContextBrainBuildPort["queueContextBrainBuildForTrigger"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextBrainBuilds.queueContextBrainBuildForTrigger(...args);
    },
    claimContextBrainBuild: async (
      ...args: Parameters<ContextBrainBuildPort["claimContextBrainBuild"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextBrainBuilds.claimContextBrainBuild(...args);
    },
    beginContextBrainComposition: async (
      ...args: Parameters<ContextBrainBuildPort["beginContextBrainComposition"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextBrainBuilds.beginContextBrainComposition(...args);
    },
    settleContextBrainBuild: async (
      ...args: Parameters<ContextBrainBuildPort["settleContextBrainBuild"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextBrainBuilds.settleContextBrainBuild(...args);
    },
    deadLetterContextBrainBuild: async (
      ...args: Parameters<ContextBrainBuildPort["deadLetterContextBrainBuild"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextBrainBuilds.deadLetterContextBrainBuild(...args);
    },
    queueDueContextBrainBuilds: async (
      ...args: Parameters<ContextBrainBuildPort["queueDueContextBrainBuilds"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextBrainBuilds.queueDueContextBrainBuilds(...args);
    },
    requestContextBrainBuild: async (
      ...args: Parameters<ContextBrainBuildPort["requestContextBrainBuild"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return contextBrainBuilds.requestContextBrainBuild(...args);
    },
    startContextItemExtraction: async (
      ...args: Parameters<
        ContextItemExtractionPort["startContextItemExtraction"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextItemExtractions.startContextItemExtraction(...args);
    },
    beginContextExtractionWindow: async (
      ...args: Parameters<
        ContextItemExtractionPort["beginContextExtractionWindow"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextItemExtractions.beginContextExtractionWindow(...args);
    },
    recordContextExtractionWindow: async (
      ...args: Parameters<
        ContextItemExtractionPort["recordContextExtractionWindow"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextItemExtractions.recordContextExtractionWindow(...args);
    },
    completeContextItemExtraction: async (
      ...args: Parameters<
        ContextItemExtractionPort["completeContextItemExtraction"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextItemExtractions.completeContextItemExtraction(...args);
    },
    deadLetterContextItemExtraction: async (
      ...args: Parameters<
        ContextItemExtractionPort["deadLetterContextItemExtraction"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextItemExtractions.deadLetterContextItemExtraction(...args);
    },
    requeueContextItemExtractions: async (
      ...args: Parameters<
        ContextItemExtractionPort["requeueContextItemExtractions"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return contextItemExtractions.requeueContextItemExtractions(...args);
    },
    retryContextItemExtraction: async (
      ...args: Parameters<
        ContextItemExtractionPort["retryContextItemExtraction"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return contextItemExtractions.retryContextItemExtraction(...args);
    },
    requestRoleContext: async (
      ...args: Parameters<ClientContextRequestPort["requestRoleContext"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientContextRequests.requestRoleContext(...args);
    },
    requestContextRefresh: async (
      ...args: Parameters<ClientContextRequestPort["requestContextRefresh"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientContextRequests.requestContextRefresh(...args);
    },
    sweepContextRequests: async (
      ...args: Parameters<ClientContextRequestPort["sweepContextRequests"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextRequests.sweepContextRequests(...args);
    },
    loadOpenContextAsks: async (
      ...args: Parameters<ClientContextRequestPort["loadOpenContextAsks"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextRequests.loadOpenContextAsks(...args);
    },
    recordContextAskResults: async (
      ...args: Parameters<ClientContextRequestPort["recordContextAskResults"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextRequests.recordContextAskResults(...args);
    },
    loadContextFollowUpPlan: async (
      ...args: Parameters<ClientContextFollowUpPort["loadContextFollowUpPlan"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextFollowUps.loadContextFollowUpPlan(...args);
    },
    requestContextFollowUp: async (
      ...args: Parameters<ClientContextFollowUpPort["requestContextFollowUp"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientContextFollowUps.requestContextFollowUp(...args);
    },
    askClientAssistant: async (
      ...args: Parameters<ClientContextFollowUpPort["askClientAssistant"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientContextFollowUps.askClientAssistant(...args);
    },
    loadContextFollowUpStatus: async (
      ...args: Parameters<
        ClientContextFollowUpPort["loadContextFollowUpStatus"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientContextFollowUps.loadContextFollowUpStatus(...args);
    },
    claimBookingConnectionWork: async (
      ...args: Parameters<
        BookingConnectionWorkerPort["claimBookingConnectionWork"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingConnectionWorker.claimBookingConnectionWork(...args);
    },
    settleBookingConnectionWork: async (
      ...args: Parameters<
        BookingConnectionWorkerPort["settleBookingConnectionWork"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingConnectionWorker.settleBookingConnectionWork(...args);
    },
    takeBookingTokenLease: async (
      ...args: Parameters<BookingTokenLeaseStore["takeBookingTokenLease"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingConnectionWorker.takeBookingTokenLease(...args);
    },
    storeBookingTokens: async (
      ...args: Parameters<BookingTokenLeaseStore["storeBookingTokens"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingConnectionWorker.storeBookingTokens(...args);
    },
    releaseBookingTokenLease: async (
      ...args: Parameters<BookingTokenLeaseStore["releaseBookingTokenLease"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingConnectionWorker.releaseBookingTokenLease(...args);
    },
    loadBookingWebhookSecret: async (
      ...args: Parameters<BookingWebhookIntakeStore["loadBookingWebhookSecret"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.loadBookingWebhookSecret(...args);
    },
    loadBookingWebhookTarget: async (
      ...args: Parameters<BookingWebhookIntakeStore["loadBookingWebhookTarget"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.loadBookingWebhookTarget(...args);
    },
    acceptBookingWebhook: async (
      ...args: Parameters<BookingWebhookIntakeStore["acceptBookingWebhook"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.acceptBookingWebhook(...args);
    },
    claimBookingWebhooks: async (
      ...args: Parameters<BookingInboxStore["claimBookingWebhooks"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.claimBookingWebhooks(...args);
    },
    processBookingWebhook: async (
      ...args: Parameters<BookingInboxStore["processBookingWebhook"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.processBookingWebhook(...args);
    },
    recordBookingWebhookFailure: async (
      ...args: Parameters<BookingInboxStore["recordBookingWebhookFailure"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.recordBookingWebhookFailure(...args);
    },
    claimBookingSync: async (
      ...args: Parameters<BookingSyncStore["claimBookingSync"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.claimBookingSync(...args);
    },
    loadBookingSyncClaim: async (
      ...args: Parameters<BookingSyncStore["loadBookingSyncClaim"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.loadBookingSyncClaim(...args);
    },
    applyMeetingBooking: async (
      ...args: Parameters<BookingSyncStore["applyMeetingBooking"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.applyMeetingBooking(...args);
    },
    loadBookingSyncContext: async (
      ...args: Parameters<BookingSyncContextStore["loadBookingSyncContext"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.loadBookingSyncContext(...args);
    },
    finishBookingSync: async (
      ...args: Parameters<BookingSyncStore["finishBookingSync"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.finishBookingSync(...args);
    },
    claimGoogleCalendarSync: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["claimGoogleCalendarSync"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.claimGoogleCalendarSync(...args);
    },
    requestDueGoogleCalendarSyncs: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["requestDueGoogleCalendarSyncs"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.requestDueGoogleCalendarSyncs(...args);
    },
    loadGoogleCalendarSyncFilter: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["loadGoogleCalendarSyncFilter"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.loadGoogleCalendarSyncFilter(...args);
    },
    resetGoogleCalendarSyncToken: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["resetGoogleCalendarSyncToken"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.resetGoogleCalendarSyncToken(...args);
    },
    requestBookingSync: async (
      ...args: Parameters<GoogleCalendarWorkerRepository["requestBookingSync"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.requestBookingSync(...args);
    },
    loadGoogleCalendarChannelToken: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["loadGoogleCalendarChannelToken"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.loadGoogleCalendarChannelToken(...args);
    },
    claimGoogleCalendarRenewals: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["claimGoogleCalendarRenewals"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.claimGoogleCalendarRenewals(...args);
    },
    storeGoogleCalendarChannel: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["storeGoogleCalendarChannel"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.storeGoogleCalendarChannel(...args);
    },
    settleGoogleCalendarChannel: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["settleGoogleCalendarChannel"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.settleGoogleCalendarChannel(...args);
    },
    discardGoogleCalendarChannel: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["discardGoogleCalendarChannel"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.discardGoogleCalendarChannel(...args);
    },
    flagGoogleCalendarChannelAtRisk: async (
      ...args: Parameters<
        GoogleCalendarWorkerRepository["flagGoogleCalendarChannelAtRisk"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return googleCalendar.flagGoogleCalendarChannelAtRisk(...args);
    },
    replaceBookingSubscription: async (
      ...args: Parameters<BookingSyncStore["replaceBookingSubscription"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.replaceBookingSubscription(...args);
    },
    bookingSyncClaimIsLive: async (
      ...args: Parameters<BookingSyncStore["bookingSyncClaimIsLive"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return bookingSync.bookingSyncClaimIsLive(...args);
    },
    loadRoleMeetingBookings: async (
      ...args: Parameters<BookingReviewPort["loadRoleMeetingBookings"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingReview.loadRoleMeetingBookings(...args);
    },
    loadAmbiguousMeetingBookings: async (
      ...args: Parameters<BookingReviewPort["loadAmbiguousMeetingBookings"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingReview.loadAmbiguousMeetingBookings(...args);
    },
    resolveMeetingBooking: async (
      ...args: Parameters<BookingReviewPort["resolveMeetingBooking"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bookingReview.resolveMeetingBooking(...args);
    },
    claimMeetingBookingAlert: async (
      ...args: Parameters<MeetingBookingAlertStore["claimMeetingBookingAlert"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return meetingBookingAlerts.claimMeetingBookingAlert(...args);
    },
    settleMeetingBookingAlert: async (
      ...args: Parameters<MeetingBookingAlertStore["settleMeetingBookingAlert"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return meetingBookingAlerts.settleMeetingBookingAlert(...args);
    },
    enqueueLandingSearchRequest: async (
      ...args: Parameters<
        LandingSearchIntakePort["enqueueLandingSearchRequest"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return landingSearchRequests.enqueueLandingSearchRequest(...args);
    },
    loadSourcingCompensationPolicy: async (
      ...args: Parameters<
        SourcingCompensationPolicyReadPort["loadSourcingCompensationPolicy"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return compensationPolicy.loadSourcingCompensationPolicy(...args);
    },
    claimCompensation: async (
      ...args: Parameters<CompensationJobPort["claimCompensation"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return compensation.claimCompensation(...args);
    },
    settleCompensation: async (
      ...args: Parameters<CompensationJobPort["settleCompensation"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return compensation.settleCompensation(...args);
    },
    deadLetterCompensation: async (
      ...args: Parameters<CompensationJobPort["deadLetterCompensation"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return compensation.deadLetterCompensation(...args);
    },
    loadCandidateCompensations: async (
      ...args: Parameters<CompensationReadPort["loadCandidateCompensations"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return compensation.loadCandidateCompensations(...args);
    },
    claimLandingSearchRequest: async (
      ...args: Parameters<
        LandingSearchDeliveryPort["claimLandingSearchRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return landingSearchRequests.claimLandingSearchRequest(...args);
    },
    settleLandingSearchRequest: async (
      ...args: Parameters<
        LandingSearchDeliveryPort["settleLandingSearchRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return landingSearchRequests.settleLandingSearchRequest(...args);
    },
    redactDismissedMeetingBookings: async () => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return meetingBookingAlerts.redactDismissedMeetingBookings();
    },
    raiseUnbookedCandidateTasks: async (
      ...args: Parameters<
        UnbookedCandidateSweepStore["raiseUnbookedCandidateTasks"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return meetingBookingAlerts.raiseUnbookedCandidateTasks(...args);
    },
    commandClientMailbox: async (
      ...args: Parameters<ClientMailboxPort["commandClientMailbox"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientMailboxes.commandClientMailbox(...args);
    },
    loadClientMailboxes: async (
      ...args: Parameters<ClientMailboxPort["loadClientMailboxes"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientMailboxes.loadClientMailboxes(...args);
    },
    loadClientMailboxRemediation: async (
      ...args: Parameters<ClientMailboxPort["loadClientMailboxRemediation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientMailboxes.loadClientMailboxRemediation(...args);
    },
    loadClientMailboxInvitation: async (
      ...args: Parameters<ClientMailboxPort["loadClientMailboxInvitation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientMailboxes.loadClientMailboxInvitation(...args);
    },
    requestClientMailboxConnection: async (
      ...args: Parameters<ClientMailboxPort["requestClientMailboxConnection"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientMailboxes.requestClientMailboxConnection(...args);
    },
    claimClientMailboxWork: async (
      ...args: Parameters<ClientMailboxWorkerPort["claimClientMailboxWork"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientMailboxWorker.claimClientMailboxWork(...args);
    },
    settleClientMailboxWork: async (
      ...args: Parameters<ClientMailboxWorkerPort["settleClientMailboxWork"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return clientMailboxWorker.settleClientMailboxWork(...args);
    },
    loadHistoricalReplyReviews: async (
      ...args: Parameters<
        HistoricalReplyReviewPort["loadHistoricalReplyReviews"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return historicalReplyReviews.loadHistoricalReplyReviews(...args);
    },
    reviewHistoricalReply: async (
      ...args: Parameters<HistoricalReplyReviewPort["reviewHistoricalReply"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return historicalReplyReviews.reviewHistoricalReply(...args);
    },
    linkUnmatchedReply: async (
      ...arguments_: Parameters<UnmatchedReplyStorePort["linkUnmatchedReply"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageUnmatched.linkUnmatchedReply(...arguments_);
    },
    dismissUnmatchedReply: async (
      ...arguments_: Parameters<
        UnmatchedReplyStorePort["dismissUnmatchedReply"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageUnmatched.dismissUnmatchedReply(...arguments_);
    },
    searchUnmatchedLinkCandidates: async (
      ...arguments_: Parameters<
        UnmatchedReplyReadPort["searchUnmatchedLinkCandidates"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageUnmatched.searchUnmatchedLinkCandidates(...arguments_);
    },
    loadRoleSubmissionsAwaitingDelivery: async (
      ...arguments_: Parameters<
        RoleSubmissionsReadPort["loadRoleSubmissionsAwaitingDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageReads.loadRoleSubmissionsAwaitingDelivery(...arguments_);
    },
    claimMessageDraft: async (
      ...arguments_: Parameters<MessageDraftStorePort["claimMessageDraft"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageDrafts.claimMessageDraft(...arguments_);
    },
    completeMessageDraft: async (
      ...arguments_: Parameters<MessageDraftStorePort["completeMessageDraft"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageDrafts.completeMessageDraft(...arguments_);
    },
    failMessageDraft: async (
      ...arguments_: Parameters<MessageDraftStorePort["failMessageDraft"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageDrafts.failMessageDraft(...arguments_);
    },
    deadLetterMessageDraft: async (
      ...arguments_: Parameters<MessageDraftStorePort["deadLetterMessageDraft"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageDrafts.deadLetterMessageDraft(...arguments_);
    },
    requestTriageReplySend: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["requestTriageReplySend"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return triageReplySends.requestTriageReplySend(...arguments_);
    },
    claimTriageReplySend: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["claimTriageReplySend"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.claimTriageReplySend(...arguments_);
    },
    recordTriageReplySent: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["recordTriageReplySent"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.recordTriageReplySent(...arguments_);
    },
    settleTriageReplySend: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["settleTriageReplySend"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.settleTriageReplySend(...arguments_);
    },
    recordAmbiguousTriageReplySent: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["recordAmbiguousTriageReplySent"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.recordAmbiguousTriageReplySent(...arguments_);
    },
    settleUnmatchedAmbiguousTriageReplySend: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["settleUnmatchedAmbiguousTriageReplySend"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.settleUnmatchedAmbiguousTriageReplySend(
        ...arguments_,
      );
    },
    listTriageReplySendsDue: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["listTriageReplySendsDue"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.listTriageReplySendsDue(...arguments_);
    },
    sweepStuckTriageReplySends: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["sweepStuckTriageReplySends"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.sweepStuckTriageReplySends(...arguments_);
    },
    sweepStaleAmbiguousTriageReplySends: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["sweepStaleAmbiguousTriageReplySends"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.sweepStaleAmbiguousTriageReplySends(
        ...arguments_,
      );
    },
    admitTriageReplyHistoryRead: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["admitTriageReplyHistoryRead"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.admitTriageReplyHistoryRead(...arguments_);
    },
    recordTriageReplyHistoryCooldown: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["recordTriageReplyHistoryCooldown"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.recordTriageReplyHistoryCooldown(...arguments_);
    },
    listAmbiguousTriageReplySendsDue: async (
      ...arguments_: Parameters<
        TriageReplySendStorePort["listAmbiguousTriageReplySendsDue"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return triageReplySends.listAmbiguousTriageReplySendsDue(...arguments_);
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
        const rows = await withReportedConnection(
          () =>
            client.$queryRaw<
              readonly {
                readonly currentRevision: string | null;
                readonly minimumRuntimeRevision: string | null;
              }[]
            >`select current_revision as "currentRevision", minimum_runtime_revision as "minimumRuntimeRevision" from private.current_schema_state()`,
        );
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
      if (shared) {
        // The pool outlives every facade; only this facade stops serving.
        closed = true;
        return;
      }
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
    loadActingMember: async (
      ...arguments_: Parameters<ActingMemberPort["loadActingMember"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return memberAccess.loadActingMember(...arguments_);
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
    recordScopedSendingFailure: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.recordScopedSendingFailure(...arguments_);
    },
    listScopedSendingSyncMailboxes: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.listScopedSendingSyncMailboxes(...arguments_);
    },
    listScopedSendingDayCommands: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.listScopedSendingDayCommands(...arguments_);
    },
    listScopedSendingReleaseCampaigns: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.listScopedSendingReleaseCampaigns(...arguments_);
    },
    listScopedSendingOpenBatches: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.listScopedSendingOpenBatches(...arguments_);
    },
    listScopedSendingWork: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.listScopedSendingWork(...arguments_);
    },
    loadScopedSendingProviderScope: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.loadScopedSendingProviderScope(...arguments_);
    },
    loadNextScopedSendingDayControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.loadNextScopedSendingDayControl(...arguments_);
    },
    admitScopedSendingControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.admitScopedSendingControl(...arguments_);
    },
    listScopedSendingDayRenewals: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.listScopedSendingDayRenewals(...arguments_);
    },
    restoreExpiredScopedSendingCalendar: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.restoreExpiredScopedSendingCalendar(...arguments_);
    },
    listScopedSendingStops: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.listScopedSendingStops(...arguments_);
    },
    loadScopedSendingStopControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.loadScopedSendingStopControl(...arguments_);
    },
    claimScopedSendingStopControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.claimScopedSendingStopControl(...arguments_);
    },
    recheckScopedSendingStopControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.recheckScopedSendingStopControl(...arguments_);
    },
    settleScopedSendingStopControl: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.settleScopedSendingStopControl(...arguments_);
    },
    readScopedSendingStopSettlement: async (...arguments_) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return scopedSending.readScopedSendingStopSettlement(...arguments_);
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
    recordSendingMailboxIdentityObservation: async (
      ...arguments_: Parameters<SendingSyncStore["recordIdentityObservation"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return sendingSync.recordSendingMailboxIdentityObservation(...arguments_);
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
    // The Company page's Slack channel card and the Settings Slack card,
    // reachable from the web runtime only.
    loadCompanySlackChannel: async (
      ...arguments_: Parameters<SlackChannelWebPort["loadCompanySlackChannel"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackChannelWeb.loadCompanySlackChannel(...arguments_);
    },
    loadSlackConnectionSummary: async (
      ...arguments_: Parameters<
        SlackChannelWebPort["loadSlackConnectionSummary"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackChannelWeb.loadSlackConnectionSummary(...arguments_);
    },
    requestSlackChannel: async (
      ...arguments_: Parameters<SlackChannelWebPort["requestSlackChannel"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackChannelWeb.requestSlackChannel(...arguments_);
    },
    resendSlackInvitation: async (
      ...arguments_: Parameters<SlackChannelWebPort["resendSlackInvitation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackChannelWeb.resendSlackInvitation(...arguments_);
    },
    requestSlackChannelMember: async (
      ...arguments_: Parameters<
        SlackChannelWebPort["requestSlackChannelMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackChannelWeb.requestSlackChannelMember(...arguments_);
    },
    requestSlackChannelCheck: async (
      ...arguments_: Parameters<SlackChannelWebPort["requestSlackChannelCheck"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackChannelWeb.requestSlackChannelCheck(...arguments_);
    },
    authorizeSlackAction: async (
      ...arguments_: Parameters<
        SlackDecisionIngressPort["authorizeSlackAction"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackClientDecisions.authorizeSlackAction(...arguments_);
    },
    recordSubmissionDecision: async (
      ...arguments_: Parameters<
        SlackDecisionIngressPort["recordSubmissionDecision"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackClientDecisions.recordSubmissionDecision(...arguments_);
    },
    recordSubmissionDecisionCorrection: async (
      ...arguments_: Parameters<
        SlackDecisionCorrectionPort["recordSubmissionDecisionCorrection"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackClientDecisions.recordSubmissionDecisionCorrection(
        ...arguments_,
      );
    },
    loadSubmissionClientState: async (
      ...arguments_: Parameters<
        SlackClientStateReadPort["loadSubmissionClientState"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackClientReads.loadSubmissionClientState(...arguments_);
    },
    loadRoleSubmissions: async (
      ...arguments_: Parameters<SlackClientStateReadPort["loadRoleSubmissions"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackClientReads.loadRoleSubmissions(...arguments_);
    },
    loadTriageThreadWithClientState: async (
      ...arguments_: Parameters<
        TriageClientStateReadPort["loadTriageThreadWithClientState"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackClientReads.loadTriageThreadWithClientState(...arguments_);
    },
    loadOperatorTasks: async (
      ...arguments_: Parameters<OperatorTasksPort["loadOperatorTasks"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackOperatorTasks.loadOperatorTasks(...arguments_);
    },
    countOpenOperatorTasks: async (
      ...arguments_: Parameters<OperatorTasksPort["countOpenOperatorTasks"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackOperatorTasks.countOpenOperatorTasks(...arguments_);
    },
    dismissOperatorTask: async (
      ...arguments_: Parameters<OperatorTasksPort["dismissOperatorTask"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackOperatorTasks.dismissOperatorTask(...arguments_);
    },
    restoreOperatorTask: async (
      ...arguments_: Parameters<OperatorTasksPort["restoreOperatorTask"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackOperatorTasks.restoreOperatorTask(...arguments_);
    },
    loadLinkedInSenderTasks: async (
      ...arguments_: Parameters<
        LinkedInSenderTasksPort["loadLinkedInSenderTasks"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSenderTasks.loadLinkedInSenderTasks(...arguments_);
    },
    countOpenLinkedInSenderTasks: async (
      ...arguments_: Parameters<
        LinkedInSenderTasksPort["countOpenLinkedInSenderTasks"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSenderTasks.countOpenLinkedInSenderTasks(...arguments_);
    },
    dismissLinkedInSenderTask: async (
      ...arguments_: Parameters<
        LinkedInSenderTasksPort["dismissLinkedInSenderTask"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSenderTasks.dismissLinkedInSenderTask(...arguments_);
    },
    restoreLinkedInSenderTask: async (
      ...arguments_: Parameters<
        LinkedInSenderTasksPort["restoreLinkedInSenderTask"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSenderTasks.restoreLinkedInSenderTask(...arguments_);
    },
    loadCompanyLinkedInSenderIncidents: async (
      ...arguments_: Parameters<
        LinkedInSenderTasksPort["loadCompanyLinkedInSenderIncidents"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSenderTasks.loadCompanyLinkedInSenderIncidents(
        ...arguments_,
      );
    },
    loadRoleLinkedInSenderIncident: async (
      ...arguments_: Parameters<
        LinkedInSenderTasksPort["loadRoleLinkedInSenderIncident"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSenderTasks.loadRoleLinkedInSenderIncident(...arguments_);
    },
    changeLinkedInSenderIncidentOwner: async (
      ...arguments_: Parameters<
        LinkedInSenderTasksPort["changeLinkedInSenderIncidentOwner"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSenderTasks.changeLinkedInSenderIncidentOwner(
        ...arguments_,
      );
    },
    loadSlackThreadContext: async (
      ...arguments_: Parameters<SlackThreadStore["loadSlackThreadContext"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackClientThreads.loadSlackThreadContext(...arguments_);
    },
    loadSubmissionDecisionCard: async (
      ...arguments_: Parameters<SlackThreadStore["loadSubmissionDecisionCard"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackClientThreads.loadSubmissionDecisionCard(...arguments_);
    },
    recordSlackThreadMessage: async (
      ...arguments_: Parameters<SlackThreadStore["recordSlackThreadMessage"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackClientThreads.recordSlackThreadMessage(...arguments_);
    },
    recordSlackMessageRevision: async (
      ...arguments_: Parameters<SlackThreadStore["recordSlackMessageRevision"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackClientThreads.recordSlackMessageRevision(...arguments_);
    },
    markSubmissionDecisionCardUpdated: async (
      ...arguments_: Parameters<
        SlackThreadStore["markSubmissionDecisionCardUpdated"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackClientThreads.markSubmissionDecisionCardUpdated(
        ...arguments_,
      );
    },
    listSlackSubmissionThreads: async (
      ...arguments_: Parameters<SlackThreadStore["listSlackSubmissionThreads"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackClientThreads.listSlackSubmissionThreads(...arguments_);
    },
    raisePendingClientChaseTasks: async (
      ...arguments_: Parameters<
        SlackThreadStore["raisePendingClientChaseTasks"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackClientThreads.raisePendingClientChaseTasks(...arguments_);
    },
    loadMemberSendingFacetsWithClientDecisions: async (
      ...arguments_: Parameters<
        SendingMemberClientDecisionsPort["loadMemberSendingFacetsWithClientDecisions"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackClientFacets.loadMemberSendingFacetsWithClientDecisions(
        ...arguments_,
      );
    },
    loadSubmissionDeliveryState: async (
      ...arguments_: Parameters<
        SubmissionDeliveryReadPort["loadSubmissionDeliveryState"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackSubmissionWeb.loadSubmissionDeliveryState(...arguments_);
    },
    withdrawSubmission: async (
      ...arguments_: Parameters<
        SubmissionDeliveryCommandPort["withdrawSubmission"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackSubmissionWeb.withdrawSubmission(...arguments_);
    },
    retrySubmissionDelivery: async (
      ...arguments_: Parameters<
        SubmissionDeliveryCommandPort["retrySubmissionDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return slackSubmissionWeb.retrySubmissionDelivery(...arguments_);
    },
    loadSubmissionDelivery: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["loadSubmissionDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.loadSubmissionDelivery(...arguments_);
    },
    claimSubmissionDelivery: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["claimSubmissionDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.claimSubmissionDelivery(...arguments_);
    },
    settleSubmissionDelivery: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["settleSubmissionDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.settleSubmissionDelivery(...arguments_);
    },
    recordSubmissionTranscriptChunk: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["recordSubmissionTranscriptChunk"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.recordSubmissionTranscriptChunk(...arguments_);
    },
    recordSubmissionTranscriptPosted: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["recordSubmissionTranscriptPosted"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.recordSubmissionTranscriptPosted(...arguments_);
    },
    markSubmissionCardUpdated: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["markSubmissionCardUpdated"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.markSubmissionCardUpdated(...arguments_);
    },
    recordSubmissionCardPermalink: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["recordSubmissionCardPermalink"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.recordSubmissionCardPermalink(...arguments_);
    },
    deferSubmissionDelivery: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["deferSubmissionDelivery"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.deferSubmissionDelivery(...arguments_);
    },
    listSubmissionDeliveriesToResume: async (
      ...arguments_: Parameters<
        SlackSubmissionWorkerStore["listSubmissionDeliveriesToResume"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackSubmissions.listSubmissionDeliveriesToResume(...arguments_);
    },
    // The interested reply alert store, reachable from the worker runtime only.
    claimInterestedReplyAlert: async (
      ...arguments_: Parameters<
        InterestedReplyAlertStorePort["claimInterestedReplyAlert"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return interestedReplyAlerts.claimInterestedReplyAlert(...arguments_);
    },
    settleInterestedReplyAlert: async (
      ...arguments_: Parameters<
        InterestedReplyAlertStorePort["settleInterestedReplyAlert"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return interestedReplyAlerts.settleInterestedReplyAlert(...arguments_);
    },
    deadLetterInterestedReplyAlert: async (
      ...arguments_: Parameters<
        InterestedReplyAlertStorePort["deadLetterInterestedReplyAlert"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return interestedReplyAlerts.deadLetterInterestedReplyAlert(
        ...arguments_,
      );
    },
    listInterestedReplyAlertsToResume: async (
      ...arguments_: Parameters<
        InterestedReplyAlertStorePort["listInterestedReplyAlertsToResume"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return interestedReplyAlerts.listInterestedReplyAlertsToResume(
        ...arguments_,
      );
    },
    // The Slack channel workers' store, reachable from the worker runtime only.
    loadSlackChannelRequest: async (
      ...arguments_: Parameters<
        SlackChannelWorkerStore["loadSlackChannelRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackChannels.loadSlackChannelRequest(...arguments_);
    },
    settleSlackChannelRequest: async (
      ...arguments_: Parameters<
        SlackChannelWorkerStore["settleSlackChannelRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackChannels.settleSlackChannelRequest(...arguments_);
    },
    loadSlackChannelForWorker: async (
      ...arguments_: Parameters<
        SlackChannelWorkerStore["loadSlackChannelForWorker"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackChannels.loadSlackChannelForWorker(...arguments_);
    },
    recordSlackInviteResent: async (
      ...arguments_: Parameters<
        SlackChannelWorkerStore["recordSlackInviteResent"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackChannels.recordSlackInviteResent(...arguments_);
    },
    settleSlackChannelMemberInvite: async (
      ...arguments_: Parameters<
        SlackChannelWorkerStore["settleSlackChannelMemberInvite"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackChannels.settleSlackChannelMemberInvite(...arguments_);
    },
    listSlackChannelsToCheck: async (
      ...arguments_: Parameters<
        SlackChannelWorkerStore["listSlackChannelsToCheck"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackChannels.listSlackChannelsToCheck(...arguments_);
    },
    recordSlackConnectionProbe: async (
      ...arguments_: Parameters<
        SlackChannelWorkerStore["recordSlackConnectionProbe"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackChannels.recordSlackConnectionProbe(...arguments_);
    },
    recordSlackChannelObservation: async (
      ...arguments_: Parameters<
        SlackChannelWorkerStore["recordSlackChannelObservation"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return slackChannels.recordSlackChannelObservation(...arguments_);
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
    acknowledgeCampaignBounces: async (
      ...arguments_: Parameters<
        CampaignBounceAcknowledgementPort["acknowledgeCampaignBounces"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return bounceAcknowledgement.acknowledgeCampaignBounces(...arguments_);
    },
    requestAgentTurn: async (
      ...arguments_: Parameters<AgentTurnRunnerPort["requestAgentTurn"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.requestAgentTurn(...arguments_);
    },
    recordAgentTurnStep: async (
      ...arguments_: Parameters<AgentTurnRunnerPort["recordAgentTurnStep"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.recordAgentTurnStep(...arguments_);
    },
    beginAgentToolCall: async (
      ...arguments_: Parameters<AgentTurnRunnerPort["beginAgentToolCall"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.beginAgentToolCall(...arguments_);
    },
    settleAgentToolCall: async (
      ...arguments_: Parameters<AgentTurnRunnerPort["settleAgentToolCall"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.settleAgentToolCall(...arguments_);
    },
    completeAgentTurn: async (
      ...arguments_: Parameters<AgentTurnRunnerPort["completeAgentTurn"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.completeAgentTurn(...arguments_);
    },
    failAgentTurn: async (
      ...arguments_: Parameters<AgentTurnRunnerPort["failAgentTurn"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.failAgentTurn(...arguments_);
    },
    loadAgentTurnControl: async (
      ...arguments_: Parameters<AgentTurnRunnerPort["loadAgentTurnControl"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.loadAgentTurnControl(...arguments_);
    },
    loadAgentTurnContext: async (
      ...arguments_: Parameters<AgentTurnRunnerPort["loadAgentTurnContext"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.loadAgentTurnContext(...arguments_);
    },
    stopAgentTurn: async (
      ...arguments_: Parameters<AgentConversationPort["stopAgentTurn"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.stopAgentTurn(...arguments_);
    },
    loadAgentConversation: async (
      ...arguments_: Parameters<AgentConversationPort["loadAgentConversation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.loadAgentConversation(...arguments_);
    },
    loadAgentConversationHead: async (
      ...arguments_: Parameters<
        AgentConversationPort["loadAgentConversationHead"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.loadAgentConversationHead(...arguments_);
    },
    findAgentConversationForRole: async (
      ...arguments_: Parameters<
        AgentConversationPort["findAgentConversationForRole"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.findAgentConversationForRole(...arguments_);
    },
    loadAgentTurnAudit: async (
      ...arguments_: Parameters<AgentTurnAuditPort["loadAgentTurnAudit"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.loadAgentTurnAudit(...arguments_);
    },
    withAgentContext: async <T>(
      context: AgentAuditContext,
      run: () => Promise<T>,
    ): Promise<T> => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentAuditScope.run(context, run);
    },
    createAgentProposedAction: async (
      ...arguments_: Parameters<
        AgentProposalCreationPort["createAgentProposedAction"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentProposedActions.createAgentProposedAction(...arguments_);
    },
    beginAgentProposedAction: async (
      ...arguments_: Parameters<
        AgentProposalConfirmationPort["beginAgentProposedAction"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentProposedActions.beginAgentProposedAction(...arguments_);
    },
    settleAgentProposedAction: async (
      ...arguments_: Parameters<
        AgentProposalConfirmationPort["settleAgentProposedAction"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentProposedActions.settleAgentProposedAction(...arguments_);
    },
    loadAgentProposedActionOrigin: async (
      ...arguments_: Parameters<
        AgentProposalConfirmationPort["loadAgentProposedActionOrigin"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentProposedActions.loadAgentProposedActionOrigin(...arguments_);
    },
    loadAgentProposedAction: async (
      ...arguments_: Parameters<
        AgentProposalCardPort["loadAgentProposedAction"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentProposedActions.loadAgentProposedAction(...arguments_);
    },
    dismissAgentProposedAction: async (
      ...arguments_: Parameters<
        AgentProposalCardPort["dismissAgentProposedAction"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentProposedActions.dismissAgentProposedAction(...arguments_);
    },
    loadAgentJobWatches: async (
      ...arguments_: Parameters<AgentJobWatchPort["loadAgentJobWatches"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentJobWatches.loadAgentJobWatches(...arguments_);
    },
    listAgentWaitingJobs: async (
      ...arguments_: Parameters<AgentJobWatchPort["listAgentWaitingJobs"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentJobWatches.listAgentWaitingJobs(...arguments_);
    },
    beginAgentCompanyLookup: async (
      ...arguments_: Parameters<
        AgentCompanyLookupPort["beginAgentCompanyLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return agentCompanyLookups.beginAgentCompanyLookup(...arguments_);
    },
    recordAgentCompanyLookupCost: async (
      ...arguments_: Parameters<
        AgentCompanyLookupPort["recordAgentCompanyLookupCost"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return agentCompanyLookups.recordAgentCompanyLookupCost(...arguments_);
    },
    loadAgentSourcingBrief: async (
      ...arguments_: Parameters<SourcingBriefPort["loadAgentSourcingBrief"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentSourcingBriefs.loadAgentSourcingBrief(...arguments_);
    },
    saveAgentSourcingBrief: async (
      ...arguments_: Parameters<SourcingBriefPort["saveAgentSourcingBrief"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentSourcingBriefs.saveAgentSourcingBrief(...arguments_);
    },
    loadAgentConversationGroundedCompanies: async (
      ...arguments_: Parameters<
        SourcingBriefPort["loadAgentConversationGroundedCompanies"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentSourcingBriefs.loadAgentConversationGroundedCompanies(
        ...arguments_,
      );
    },
    saveAgentSourcingSearch: async (
      ...arguments_: Parameters<
        AgentSourcingSearchPort["saveAgentSourcingSearch"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentSourcingSearches.saveAgentSourcingSearch(...arguments_);
    },
    loadSourcingRunHiddenVerdicts: async (
      ...arguments_: Parameters<
        SourcingHiddenVerdictsPort["loadSourcingRunHiddenVerdicts"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingHiddenVerdicts.loadSourcingRunHiddenVerdicts(
        ...arguments_,
      );
    },
    loadChatPilotEnrollment: async (
      ...arguments_: Parameters<ChatPilotPort["loadChatPilotEnrollment"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return chatPilot.loadChatPilotEnrollment(...arguments_);
    },
    listAgentConversations: async (
      ...arguments_: Parameters<AgentConversationPort["listAgentConversations"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.listAgentConversations(...arguments_);
    },
    renameAgentConversation: async (
      ...arguments_: Parameters<
        AgentConversationPort["renameAgentConversation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.renameAgentConversation(...arguments_);
    },
    archiveAgentConversation: async (
      ...arguments_: Parameters<
        AgentConversationPort["archiveAgentConversation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.archiveAgentConversation(...arguments_);
    },
    restoreAgentConversation: async (
      ...arguments_: Parameters<
        AgentConversationPort["restoreAgentConversation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.restoreAgentConversation(...arguments_);
    },
    setAgentConversationFocus: async (
      ...arguments_: Parameters<
        AgentConversationPort["setAgentConversationFocus"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.setAgentConversationFocus(...arguments_);
    },
    markAgentConversationViewed: async (
      ...arguments_: Parameters<
        AgentConversationPort["markAgentConversationViewed"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.markAgentConversationViewed(...arguments_);
    },
    setAgentConversationVisibility: async (
      ...arguments_: Parameters<
        AgentConversationPort["setAgentConversationVisibility"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentConversations.setAgentConversationVisibility(...arguments_);
    },
    redactExpiredAgentTranscripts: async (
      ...arguments_: Parameters<
        AgentTranscriptRedactionStore["redactExpiredAgentTranscripts"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return agentConversations.redactExpiredAgentTranscripts(...arguments_);
    },
    loadLinkedInMemberFacts: async (
      ...args: Parameters<LinkedInMembersPort["loadLinkedInMemberFacts"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInMembers.loadLinkedInMemberFacts(...args);
    },
    loadCampaignMembersSnapshot: async (
      ...arguments_: Parameters<
        CampaignMembersSnapshotPort["loadCampaignMembersSnapshot"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return campaignMembers.loadCampaignMembersSnapshot(...arguments_);
    },
    loadLinkedInControlState: async (
      ...args: Parameters<LinkedInControlsPort["loadLinkedInControlState"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInControls.loadLinkedInControlState(...args);
    },
    pauseLinkedInRole: async (
      ...args: Parameters<LinkedInControlsPort["pauseLinkedInRole"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInControls.pauseLinkedInRole(...args);
    },
    stopLinkedInEnrollment: async (
      ...args: Parameters<LinkedInControlsPort["stopLinkedInEnrollment"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInControls.stopLinkedInEnrollment(...args);
    },
    loadLinkedInControlIntents: async (
      ...args: Parameters<LinkedInControlsPort["loadLinkedInControlIntents"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInControls.loadLinkedInControlIntents(...args);
    },
    claimLinkedInControlExecutions: async (
      ...args: Parameters<
        LinkedInRemoteControlStorePort["claimLinkedInControlExecutions"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInRemoteControls.claimLinkedInControlExecutions(...args);
    },
    markLinkedInControlDispatching: async (
      ...args: Parameters<
        LinkedInRemoteControlStorePort["markLinkedInControlDispatching"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInRemoteControls.markLinkedInControlDispatching(...args);
    },
    recordLinkedInControlResult: async (
      ...args: Parameters<
        LinkedInRemoteControlStorePort["recordLinkedInControlResult"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInRemoteControls.recordLinkedInControlResult(...args);
    },
    recordLinkedInControlDraftInactive: async (
      ...args: Parameters<
        LinkedInControlDraftPort["recordLinkedInControlDraftInactive"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInRemoteControls.recordLinkedInControlDraftInactive(...args);
    },
    loadLinkedInControlSpecification: async (
      ...args: Parameters<
        LinkedInControlSpecificationPort["loadLinkedInControlSpecification"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInRemoteControls.loadLinkedInControlSpecification(...args);
    },
    claimLinkedInDeliverySlots: async (
      ...args: Parameters<
        LinkedInDeliveryStorePort["claimLinkedInDeliverySlots"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDelivery.claimLinkedInDeliverySlots(...args);
    },
    admitLinkedInDeliveryEffect: async (
      ...args: Parameters<
        LinkedInDeliveryStorePort["admitLinkedInDeliveryEffect"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDelivery.admitLinkedInDeliveryEffect(...args);
    },
    markLinkedInDeliveryDispatching: async (
      ...args: Parameters<
        LinkedInDeliveryStorePort["markLinkedInDeliveryDispatching"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDelivery.markLinkedInDeliveryDispatching(...args);
    },
    recordLinkedInDeliveryResult: async (
      ...args: Parameters<
        LinkedInDeliveryStorePort["recordLinkedInDeliveryResult"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDelivery.recordLinkedInDeliveryResult(...args);
    },
    claimLinkedInDeliveryObservations: async (
      ...args: Parameters<
        LinkedInDeliveryObservationStorePort["claimLinkedInDeliveryObservations"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDelivery.claimLinkedInDeliveryObservations(...args);
    },
    settleLinkedInDeliveryObservation: async (
      ...args: Parameters<
        LinkedInDeliveryObservationStorePort["settleLinkedInDeliveryObservation"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDelivery.settleLinkedInDeliveryObservation(...args);
    },
    loadLinkedInControlExecutions: async (
      ...args: Parameters<
        LinkedInRemoteControlReadPort["loadLinkedInControlExecutions"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInRemoteControls.loadLinkedInControlExecutions(...args);
    },
    resumeLinkedInRole: async (
      ...args: Parameters<LinkedInRemoteControlReadPort["resumeLinkedInRole"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInRemoteControls.resumeLinkedInRole(...args);
    },
    ensureLinkedInStageParticipation: async (
      ...args: Parameters<
        LinkedInDeliveryLedgerPort["ensureLinkedInStageParticipation"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDeliveryLedger.ensureLinkedInStageParticipation(...args);
    },
    ensureLinkedInDeliveryEffectSubject: async (
      ...args: Parameters<
        LinkedInDeliveryLedgerPort["ensureLinkedInDeliveryEffectSubject"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDeliveryLedger.ensureLinkedInDeliveryEffectSubject(
        ...args,
      );
    },
    recordLinkedInDeliveryEffectEvidence: async (
      ...args: Parameters<
        LinkedInDeliveryLedgerPort["recordLinkedInDeliveryEffectEvidence"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDeliveryLedger.recordLinkedInDeliveryEffectEvidence(
        ...args,
      );
    },
    loadLinkedInDeliveryControlTargets: async (
      ...args: Parameters<
        LinkedInDeliveryLedgerPort["loadLinkedInDeliveryControlTargets"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInDeliveryLedger.loadLinkedInDeliveryControlTargets(...args);
    },
    claimLinkedInInboxPoll: async (
      ...args: Parameters<LinkedInInboxStore["claimLinkedInInboxPoll"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInInbox.claimLinkedInInboxPoll(...args);
    },
    settleLinkedInInboxDiscovery: async (
      ...args: Parameters<LinkedInInboxStore["settleLinkedInInboxDiscovery"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInInbox.settleLinkedInInboxDiscovery(...args);
    },
    settleLinkedInInboxThread: async (
      ...args: Parameters<LinkedInInboxStore["settleLinkedInInboxThread"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInInbox.settleLinkedInInboxThread(...args);
    },
    failLinkedInInboxPoll: async (
      ...args: Parameters<LinkedInInboxStore["failLinkedInInboxPoll"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInInbox.failLinkedInInboxPoll(...args);
    },
    redactLinkedInInboxObservations: async (
      ...args: Parameters<LinkedInInboxStore["redactLinkedInInboxObservations"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInInbox.redactLinkedInInboxObservations(...args);
    },
    loadLinkedInTriageReplyState: async (
      ...args: Parameters<
        LinkedInTriageReplyWebPort["loadLinkedInTriageReplyState"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInTriageReplyWeb.loadLinkedInTriageReplyState(...args);
    },
    requestLinkedInTriageReply: async (
      ...args: Parameters<
        LinkedInTriageReplyWebPort["requestLinkedInTriageReply"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInTriageReplyWeb.requestLinkedInTriageReply(...args);
    },
    claimLinkedInTriageReply: async (
      ...args: Parameters<
        LinkedInTriageReplyStorePort["claimLinkedInTriageReply"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInTriageReplyStore.claimLinkedInTriageReply(...args);
    },
    markLinkedInTriageReplyDispatching: async (
      ...args: Parameters<
        LinkedInTriageReplyStorePort["markLinkedInTriageReplyDispatching"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInTriageReplyStore.markLinkedInTriageReplyDispatching(
        ...args,
      );
    },
    recordLinkedInTriageReplyResult: async (
      ...args: Parameters<
        LinkedInTriageReplyStorePort["recordLinkedInTriageReplyResult"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInTriageReplyStore.recordLinkedInTriageReplyResult(...args);
    },
    expediteLinkedInReplyPoll: async (
      ...args: Parameters<
        LinkedInTriageReplyStorePort["expediteLinkedInReplyPoll"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInTriageReplyStore.expediteLinkedInReplyPoll(...args);
    },
    sweepLinkedInTriageReplies: async (
      ...args: Parameters<
        LinkedInTriageReplyStorePort["sweepLinkedInTriageReplies"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInTriageReplyStore.sweepLinkedInTriageReplies(...args);
    },
    listLinkedInTriageRepliesDue: async (
      ...args: Parameters<
        LinkedInTriageReplyStorePort["listLinkedInTriageRepliesDue"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInTriageReplyStore.listLinkedInTriageRepliesDue(...args);
    },
    reduceLinkedInInboundObservation: async (
      ...args: Parameters<
        LinkedInInboundReducerStore["reduceLinkedInInboundObservation"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInInbound.reduceLinkedInInboundObservation(...args);
    },
    releaseLinkedInPreContactReservation: async (
      ...args: Parameters<
        LinkedInAdmissionPort["releaseLinkedInPreContactReservation"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInAdmission.releaseLinkedInPreContactReservation(...args);
    },
    loadLinkedInAdmissionStatus: async (
      ...args: Parameters<LinkedInAdmissionPort["loadLinkedInAdmissionStatus"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInAdmission.loadLinkedInAdmissionStatus(...args);
    },
    activateLinkedInRole: async (
      ...args: Parameters<LinkedInAdmissionPort["activateLinkedInRole"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInAdmission.activateLinkedInRole(...args);
    },
    admitLinkedInCandidate: async (
      ...args: Parameters<LinkedInAdmissionPort["admitLinkedInCandidate"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInAdmission.admitLinkedInCandidate(...args);
    },
    listPendingLinkedInAdmissions: async (
      ...args: Parameters<
        LinkedInAdmissionPort["listPendingLinkedInAdmissions"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInAdmission.listPendingLinkedInAdmissions(...args);
    },
    listPendingLinkedInStageRequests: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["listPendingLinkedInStageRequests"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInStage.listPendingLinkedInStageRequests(...args);
    },
    loadLinkedInStagePreparations: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["loadLinkedInStagePreparations"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInStage.loadLinkedInStagePreparations(...args);
    },
    requestLinkedInStagePreparation: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["requestLinkedInStagePreparation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInStage.requestLinkedInStagePreparation(...args);
    },
    requestLinkedInStageForEnrollment: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["requestLinkedInStageForEnrollment"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInStage.requestLinkedInStageForEnrollment(...args);
    },
    claimLinkedInStagePreparation: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["claimLinkedInStagePreparation"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInStage.claimLinkedInStagePreparation(...args);
    },
    authorizeLinkedInStageEffect: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["authorizeLinkedInStageEffect"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInStage.authorizeLinkedInStageEffect(...args);
    },
    recordLinkedInStageEffect: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["recordLinkedInStageEffect"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInStage.recordLinkedInStageEffect(...args);
    },
    settleLinkedInStagePreparation: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["settleLinkedInStagePreparation"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInStage.settleLinkedInStagePreparation(...args);
    },
    recoverLinkedInStagePreparations: async (
      ...args: Parameters<
        LinkedInStagePreparationPort["recoverLinkedInStagePreparations"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInStage.recoverLinkedInStagePreparations(...args);
    },
    commandClientLinkedInInvitation: async (
      ...args: Parameters<ClientLinkedInPort["commandClientLinkedInInvitation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientLinkedIn.commandClientLinkedInInvitation(...args);
    },
    loadClientLinkedInInvitation: async (
      ...args: Parameters<ClientLinkedInPort["loadClientLinkedInInvitation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientLinkedIn.loadClientLinkedInInvitation(...args);
    },
    loadClientLinkedInSetup: async (
      ...args: Parameters<ClientLinkedInPort["loadClientLinkedInSetup"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientLinkedIn.loadClientLinkedInSetup(...args);
    },
    attachClientLinkedInSender: async (
      ...args: Parameters<ClientLinkedInPort["attachClientLinkedInSender"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientLinkedIn.attachClientLinkedInSender(...args);
    },
    claimLinkedInAccountHealth: async (
      ...args: Parameters<
        LinkedInAccountHealthPort["claimLinkedInAccountHealth"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInAccountHealth.claimLinkedInAccountHealth(...args);
    },
    settleLinkedInAccountHealth: async (
      ...args: Parameters<
        LinkedInAccountHealthPort["settleLinkedInAccountHealth"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return linkedInAccountHealth.settleLinkedInAccountHealth(...args);
    },
    claimClientLinkedInAttempt: async (
      ...args: Parameters<ClientLinkedInPort["claimClientLinkedInAttempt"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientLinkedIn.claimClientLinkedInAttempt(...args);
    },
    settleClientLinkedInAttempt: async (
      ...args: Parameters<ClientLinkedInPort["settleClientLinkedInAttempt"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientLinkedIn.settleClientLinkedInAttempt(...args);
    },
    loadLinkedInSequence: async (
      ...args: Parameters<LinkedInSequencePort["loadLinkedInSequence"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSequence.loadLinkedInSequence(...args);
    },
    saveLinkedInSequence: async (
      ...args: Parameters<LinkedInSequencePort["saveLinkedInSequence"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSequence.saveLinkedInSequence(...args);
    },
    reviewLinkedInSequence: async (
      ...args: Parameters<LinkedInSequencePort["reviewLinkedInSequence"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInSequence.reviewLinkedInSequence(...args);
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
    loadSourcingWorkspace: async (
      ...arguments_: Parameters<SourcingWorkspacePort["loadSourcingWorkspace"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.loadSourcingWorkspace(...arguments_);
    },
    loadRoleSourcingActivation: async (
      ...arguments_: Parameters<
        RoleSourcingActivationPort["loadRoleSourcingActivation"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleSourcingActivation.loadRoleSourcingActivation(...arguments_);
    },
    activateRoleForSourcing: async (
      ...arguments_: Parameters<
        RoleSourcingActivationPort["activateRoleForSourcing"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleSourcingActivation.activateRoleForSourcing(...arguments_);
    },
    loadRoleActivation: async (
      ...arguments_: Parameters<RoleActivationPort["loadRoleActivation"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleActivation.loadRoleActivation(...arguments_);
    },
    activateRole: async (
      ...arguments_: Parameters<RoleActivationPort["activateRole"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleActivation.activateRole(...arguments_);
    },
    loadAutonomousSourcingHome: async (
      ...arguments_: Parameters<
        AutonomousSourcingPort["loadAutonomousSourcingHome"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcing.loadAutonomousSourcingHome(...arguments_);
    },
    setAutonomousSourcing: async (
      ...arguments_: Parameters<AutonomousSourcingPort["setAutonomousSourcing"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcing.setAutonomousSourcing(...arguments_);
    },
    loadAutonomousSourcingPersonaModes: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaModePort["loadAutonomousSourcingPersonaModes"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingPersonaMode.loadAutonomousSourcingPersonaModes(
        ...arguments_,
      );
    },
    moveAutonomousSourcingToRolePersonas: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaModePort["moveAutonomousSourcingToRolePersonas"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingPersonaMode.moveAutonomousSourcingToRolePersonas(
        ...arguments_,
      );
    },
    decideAutonomousSourcingResult: async (
      ...arguments_: Parameters<
        AutonomousSourcingReviewDecisionPort["decideAutonomousSourcingResult"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingReviewDecisions.decideAutonomousSourcingResult(
        ...arguments_,
      );
    },
    undoAutonomousSourcingReviewDecision: async (
      ...arguments_: Parameters<
        AutonomousSourcingReviewDecisionPort["undoAutonomousSourcingReviewDecision"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingReviewDecisions.undoAutonomousSourcingReviewDecision(
        ...arguments_,
      );
    },
    loadAutonomousSourcingRoleReviewQueue: async (
      ...arguments_: Parameters<
        AutonomousSourcingRoleReviewQueuePort["loadAutonomousSourcingRoleReviewQueue"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRoleReviewQueue.loadAutonomousSourcingRoleReviewQueue(
        ...arguments_,
      );
    },
    loadAutonomousSourcingRolePersonas: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaReadPort["loadAutonomousSourcingRolePersonas"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRolePersonas.loadAutonomousSourcingRolePersonas(
        ...arguments_,
      );
    },
    loadAutonomousSourcingRolePersonaEditContext: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaEditPort["loadAutonomousSourcingRolePersonaEditContext"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRolePersonaEdits.loadAutonomousSourcingRolePersonaEditContext(
        ...arguments_,
      );
    },
    editAutonomousSourcingRolePersona: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaEditPort["editAutonomousSourcingRolePersona"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRolePersonaEdits.editAutonomousSourcingRolePersona(
        ...arguments_,
      );
    },
    addAutonomousSourcingRolePersona: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaEditPort["addAutonomousSourcingRolePersona"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRolePersonaEdits.addAutonomousSourcingRolePersona(
        ...arguments_,
      );
    },
    retireAutonomousSourcingRolePersona: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaEditPort["retireAutonomousSourcingRolePersona"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRolePersonaEdits.retireAutonomousSourcingRolePersona(
        ...arguments_,
      );
    },
    restoreAutonomousSourcingRolePersona: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaEditPort["restoreAutonomousSourcingRolePersona"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRolePersonaEdits.restoreAutonomousSourcingRolePersona(
        ...arguments_,
      );
    },
    releaseAutonomousSourcingRolePersona: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaEditPort["releaseAutonomousSourcingRolePersona"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRolePersonaEdits.releaseAutonomousSourcingRolePersona(
        ...arguments_,
      );
    },
    beginAutonomousSourcingPersonaRun: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaRunWorkerPort["beginAutonomousSourcingPersonaRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaRuns.beginAutonomousSourcingPersonaRun(
        ...arguments_,
      );
    },
    completeAutonomousSourcingPersonaRun: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaRunWorkerPort["completeAutonomousSourcingPersonaRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaRuns.completeAutonomousSourcingPersonaRun(
        ...arguments_,
      );
    },
    failAutonomousSourcingPersonaRun: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaRunWorkerPort["failAutonomousSourcingPersonaRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaRuns.failAutonomousSourcingPersonaRun(
        ...arguments_,
      );
    },
    requestAutonomousSourcingPersonaWriting: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWritingWorkerPort["requestAutonomousSourcingPersonaWriting"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWriting.requestAutonomousSourcingPersonaWriting(
        ...arguments_,
      );
    },
    claimAutonomousSourcingPersonaWriting: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWritingWorkerPort["claimAutonomousSourcingPersonaWriting"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWriting.claimAutonomousSourcingPersonaWriting(
        ...arguments_,
      );
    },
    beginAutonomousSourcingPersonaWritingAttempt: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWritingWorkerPort["beginAutonomousSourcingPersonaWritingAttempt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWriting.beginAutonomousSourcingPersonaWritingAttempt(
        ...arguments_,
      );
    },
    loadAutonomousSourcingPersonaRunLessonPersonas: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWritingWorkerPort["loadAutonomousSourcingPersonaRunLessonPersonas"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWriting.loadAutonomousSourcingPersonaRunLessonPersonas(
        ...arguments_,
      );
    },
    recordAutonomousSourcingPersonaWritingAttempt: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWritingWorkerPort["recordAutonomousSourcingPersonaWritingAttempt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWriting.recordAutonomousSourcingPersonaWritingAttempt(
        ...arguments_,
      );
    },
    completeAutonomousSourcingPersonaWriting: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWritingWorkerPort["completeAutonomousSourcingPersonaWriting"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWriting.completeAutonomousSourcingPersonaWriting(
        ...arguments_,
      );
    },
    failAutonomousSourcingPersonaWriting: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWritingWorkerPort["failAutonomousSourcingPersonaWriting"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWriting.failAutonomousSourcingPersonaWriting(
        ...arguments_,
      );
    },
    deadLetterAutonomousSourcingPersonaWriting: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWritingWorkerPort["deadLetterAutonomousSourcingPersonaWriting"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWriting.deadLetterAutonomousSourcingPersonaWriting(
        ...arguments_,
      );
    },
    applyAutonomousSourcingRolePersonaUpkeep: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaUpkeepPort["applyAutonomousSourcingRolePersonaUpkeep"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingRolePersonaUpkeep.applyAutonomousSourcingRolePersonaUpkeep(
        ...arguments_,
      );
    },
    loadAutonomousSourcingPersonaRunFeedback: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaUpkeepPort["loadAutonomousSourcingPersonaRunFeedback"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingRolePersonaUpkeep.loadAutonomousSourcingPersonaRunFeedback(
        ...arguments_,
      );
    },
    loadAutonomousSourcingRolePersonaStats: async (
      ...arguments_: Parameters<
        AutonomousSourcingRolePersonaStatsReadPort["loadAutonomousSourcingRolePersonaStats"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingRolePersonaStats.loadAutonomousSourcingRolePersonaStats(
        ...arguments_,
      );
    },
    loadAutonomousSourcingPersonaSearchPlanInputs: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaSearchPlanPort["loadAutonomousSourcingPersonaSearchPlanInputs"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaSearchPlan.loadAutonomousSourcingPersonaSearchPlanInputs(
        ...arguments_,
      );
    },
    saveAutonomousSourcingPersonaSearchPlan: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaSearchPlanPort["saveAutonomousSourcingPersonaSearchPlan"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaSearchPlan.saveAutonomousSourcingPersonaSearchPlan(
        ...arguments_,
      );
    },
    claimAutonomousSourcingPersonaSearch: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaSearchWorkerPort["claimAutonomousSourcingPersonaSearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaSearchRun.claimAutonomousSourcingPersonaSearch(
        ...arguments_,
      );
    },
    markAutonomousSourcingPersonaSearchDispatched: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaSearchWorkerPort["markAutonomousSourcingPersonaSearchDispatched"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaSearchRun.markAutonomousSourcingPersonaSearchDispatched(
        ...arguments_,
      );
    },
    persistAutonomousSourcingPersonaResults: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaSearchWorkerPort["persistAutonomousSourcingPersonaResults"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaSearchRun.persistAutonomousSourcingPersonaResults(
        ...arguments_,
      );
    },
    settleAutonomousSourcingPersonaSearch: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaSearchWorkerPort["settleAutonomousSourcingPersonaSearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaSearchRun.settleAutonomousSourcingPersonaSearch(
        ...arguments_,
      );
    },
    openAutonomousSourcingPersonaCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaCycleWorkerPort["openAutonomousSourcingPersonaCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaCycle.openAutonomousSourcingPersonaCycle(
        ...arguments_,
      );
    },
    claimAutonomousSourcingPersonaCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaCycleWorkerPort["claimAutonomousSourcingPersonaCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaCycle.claimAutonomousSourcingPersonaCycle(
        ...arguments_,
      );
    },
    claimAutonomousSourcingPersonaCycleStageLookups: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaCycleWorkerPort["claimAutonomousSourcingPersonaCycleStageLookups"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaCycle.claimAutonomousSourcingPersonaCycleStageLookups(
        ...arguments_,
      );
    },
    moveAutonomousSourcingPersonaCycleStage: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaCycleWorkerPort["moveAutonomousSourcingPersonaCycleStage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaCycle.moveAutonomousSourcingPersonaCycleStage(
        ...arguments_,
      );
    },
    finalizeAutonomousSourcingPersonaCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaCycleWorkerPort["finalizeAutonomousSourcingPersonaCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaCycle.finalizeAutonomousSourcingPersonaCycle(
        ...arguments_,
      );
    },
    deadLetterAutonomousSourcingPersonaCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaCycleWorkerPort["deadLetterAutonomousSourcingPersonaCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaCycle.deadLetterAutonomousSourcingPersonaCycle(
        ...arguments_,
      );
    },
    loadAutonomousSourcingPersonaCycleWriter: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaCycleWorkerPort["loadAutonomousSourcingPersonaCycleWriter"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaCycle.loadAutonomousSourcingPersonaCycleWriter(
        ...arguments_,
      );
    },
    pinAutonomousSourcingFitJudgePrompt: async (
      ...arguments_: Parameters<
        AutonomousSourcingFitJudgeWorkerPort["pinAutonomousSourcingFitJudgePrompt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingFitJudge.pinAutonomousSourcingFitJudgePrompt(
        ...arguments_,
      );
    },
    loadAutonomousSourcingFitJudgeStage: async (
      ...arguments_: Parameters<
        AutonomousSourcingFitJudgeWorkerPort["loadAutonomousSourcingFitJudgeStage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingFitJudge.loadAutonomousSourcingFitJudgeStage(
        ...arguments_,
      );
    },
    planAutonomousSourcingFitJudgements: async (
      ...arguments_: Parameters<
        AutonomousSourcingFitJudgeWorkerPort["planAutonomousSourcingFitJudgements"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingFitJudge.planAutonomousSourcingFitJudgements(
        ...arguments_,
      );
    },
    loadAutonomousSourcingFitJudgeExamples: async (
      ...arguments_: Parameters<
        AutonomousSourcingFitJudgeWorkerPort["loadAutonomousSourcingFitJudgeExamples"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingFitJudge.loadAutonomousSourcingFitJudgeExamples(
        ...arguments_,
      );
    },
    beginAutonomousSourcingFitJudgement: async (
      ...arguments_: Parameters<
        AutonomousSourcingFitJudgeWorkerPort["beginAutonomousSourcingFitJudgement"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingFitJudge.beginAutonomousSourcingFitJudgement(
        ...arguments_,
      );
    },
    settleAutonomousSourcingFitJudgement: async (
      ...arguments_: Parameters<
        AutonomousSourcingFitJudgeWorkerPort["settleAutonomousSourcingFitJudgement"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingFitJudge.settleAutonomousSourcingFitJudgement(
        ...arguments_,
      );
    },
    closeAutonomousSourcingFitJudgeStage: async (
      ...arguments_: Parameters<
        AutonomousSourcingFitJudgeWorkerPort["closeAutonomousSourcingFitJudgeStage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingFitJudge.closeAutonomousSourcingFitJudgeStage(
        ...arguments_,
      );
    },
    loadAutonomousSourcingMoveReadStage: async (
      ...arguments_: Parameters<
        AutonomousSourcingMoveReadWorkerPort["loadAutonomousSourcingMoveReadStage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingMoveRead.loadAutonomousSourcingMoveReadStage(
        ...arguments_,
      );
    },
    beginAutonomousSourcingMoveRead: async (
      ...arguments_: Parameters<
        AutonomousSourcingMoveReadWorkerPort["beginAutonomousSourcingMoveRead"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingMoveRead.beginAutonomousSourcingMoveRead(
        ...arguments_,
      );
    },
    settleAutonomousSourcingMoveRead: async (
      ...arguments_: Parameters<
        AutonomousSourcingMoveReadWorkerPort["settleAutonomousSourcingMoveRead"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingMoveRead.settleAutonomousSourcingMoveRead(
        ...arguments_,
      );
    },
    closeAutonomousSourcingMoveReadStage: async (
      ...arguments_: Parameters<
        AutonomousSourcingMoveReadWorkerPort["closeAutonomousSourcingMoveReadStage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingMoveRead.closeAutonomousSourcingMoveReadStage(
        ...arguments_,
      );
    },
    loadAutonomousSourcingMoveReads: async (
      ...arguments_: Parameters<
        AutonomousSourcingMoveReadQueryPort["loadAutonomousSourcingMoveReads"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingMoveRead.loadAutonomousSourcingMoveReads(
        ...arguments_,
      );
    },
    readAutonomousSourcingMoveSignals: async (
      ...arguments_: Parameters<
        AutonomousSourcingMoveSignalSource["readAutonomousSourcingMoveSignals"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingMoveSignals.readAutonomousSourcingMoveSignals(
        ...arguments_,
      );
    },
    loadAutonomousSourcingCyclePanel: async (
      ...arguments_: Parameters<
        AutonomousSourcingCyclePanelPort["loadAutonomousSourcingCyclePanel"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCyclePanel.loadAutonomousSourcingCyclePanel(
        ...arguments_,
      );
    },
    listAutonomousSourcingRolesToEnrol: async (
      ...arguments_: Parameters<
        AutonomousSourcingStartWorkerPort["listAutonomousSourcingRolesToEnrol"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingStartWorker.listAutonomousSourcingRolesToEnrol(
        ...arguments_,
      );
    },
    enrolAutonomousSourcingRole: async (
      ...arguments_: Parameters<
        AutonomousSourcingStartWorkerPort["enrolAutonomousSourcingRole"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingStartWorker.enrolAutonomousSourcingRole(
        ...arguments_,
      );
    },
    listAutonomousSourcingRoleStartsToOpen: async (
      ...arguments_: Parameters<
        AutonomousSourcingStartWorkerPort["listAutonomousSourcingRoleStartsToOpen"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingStartWorker.listAutonomousSourcingRoleStartsToOpen(
        ...arguments_,
      );
    },
    recordAutonomousSourcingRoleStartAttempt: async (
      ...arguments_: Parameters<
        AutonomousSourcingStartWorkerPort["recordAutonomousSourcingRoleStartAttempt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingStartWorker.recordAutonomousSourcingRoleStartAttempt(
        ...arguments_,
      );
    },
    startAutonomousSourcingRolePersonas: async (
      ...arguments_: Parameters<
        AutonomousSourcingStartPort["startAutonomousSourcingRolePersonas"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingStartWeb.startAutonomousSourcingRolePersonas(
        ...arguments_,
      );
    },
    loadAutonomousSourcingStartState: async (
      ...arguments_: Parameters<
        AutonomousSourcingStartPort["loadAutonomousSourcingStartState"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingStartWeb.loadAutonomousSourcingStartState(
        ...arguments_,
      );
    },
    pauseAutonomousSourcingByMember: async (
      ...arguments_: Parameters<
        AutonomousSourcingNextRoundPort["pauseAutonomousSourcingByMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingNextRoundWeb.pauseAutonomousSourcingByMember(
        ...arguments_,
      );
    },
    resumeAutonomousSourcingV2: async (
      ...arguments_: Parameters<
        AutonomousSourcingNextRoundPort["resumeAutonomousSourcingV2"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingNextRoundWeb.resumeAutonomousSourcingV2(
        ...arguments_,
      );
    },
    requestAutonomousSourcingExtraRound: async (
      ...arguments_: Parameters<
        AutonomousSourcingNextRoundPort["requestAutonomousSourcingExtraRound"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingNextRoundWeb.requestAutonomousSourcingExtraRound(
        ...arguments_,
      );
    },
    updateRoleWeeklyApprovalTarget: async (
      ...arguments_: Parameters<
        AutonomousSourcingNextRoundPort["updateRoleWeeklyApprovalTarget"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingNextRoundWeb.updateRoleWeeklyApprovalTarget(
        ...arguments_,
      );
    },
    loadAutonomousSourcingRoleSummary: async (
      ...arguments_: Parameters<
        AutonomousSourcingNextRoundPort["loadAutonomousSourcingRoleSummary"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingNextRoundWeb.loadAutonomousSourcingRoleSummary(
        ...arguments_,
      );
    },
    loadAutonomousSourcingWeekRule: async (
      ...arguments_: Parameters<
        AutonomousSourcingNextRoundPort["loadAutonomousSourcingWeekRule"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingNextRoundWeb.loadAutonomousSourcingWeekRule(
        ...arguments_,
      );
    },
    listAutonomousSourcingPersonaRolesToAdvance: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaAdvancePort["listAutonomousSourcingPersonaRolesToAdvance"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaAdvanceWorker.listAutonomousSourcingPersonaRolesToAdvance(
        ...arguments_,
      );
    },
    advanceAutonomousSourcingPersonaRole: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaAdvancePort["advanceAutonomousSourcingPersonaRole"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaAdvanceWorker.advanceAutonomousSourcingPersonaRole(
        ...arguments_,
      );
    },
    openNextAutonomousSourcingPersonaCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaAdvancePort["openNextAutonomousSourcingPersonaCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaAdvanceWorker.openNextAutonomousSourcingPersonaCycle(
        ...arguments_,
      );
    },
    loadAutonomousSourcingBriefInputs: async (
      ...arguments_: Parameters<
        AutonomousSourcingBriefSource["loadAutonomousSourcingBriefInputs"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingBrief.loadAutonomousSourcingBriefInputs(
        ...arguments_,
      );
    },
    saveAutonomousSourcingBriefSnapshot: async (
      ...arguments_: Parameters<
        AutonomousSourcingBriefSnapshotStore["saveAutonomousSourcingBriefSnapshot"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingBrief.saveAutonomousSourcingBriefSnapshot(
        ...arguments_,
      );
    },
    readAutonomousSourcingBriefSnapshot: async (
      ...arguments_: Parameters<
        AutonomousSourcingBriefSnapshotStore["readAutonomousSourcingBriefSnapshot"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingBrief.readAutonomousSourcingBriefSnapshot(
        ...arguments_,
      );
    },
    loadAutonomousSourcingPolicy: async (
      ...arguments_: Parameters<
        AutonomousSourcingPolicyPort["loadAutonomousSourcingPolicy"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingPolicy.loadAutonomousSourcingPolicy(
        ...arguments_,
      );
    },
    loadAutonomousSourcingRole: async (
      ...arguments_: Parameters<
        AutonomousSourcingCyclePort["loadAutonomousSourcingRole"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingCycles.loadAutonomousSourcingRole(...arguments_);
    },
    requestAutonomousSourcingCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingCyclePort["requestAutonomousSourcingCycle"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingCycles.requestAutonomousSourcingCycle(
        ...arguments_,
      );
    },
    loadAutonomousSourcingAdvance: async (
      ...arguments_: Parameters<
        AutonomousSourcingAdvancePort["loadAutonomousSourcingAdvance"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingAdvance.loadAutonomousSourcingAdvance(
        ...arguments_,
      );
    },
    resumeAutonomousSourcing: async (
      ...arguments_: Parameters<
        AutonomousSourcingAdvancePort["resumeAutonomousSourcing"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingAdvance.resumeAutonomousSourcing(...arguments_);
    },
    loadAutonomousSourcingActivity: async (
      ...arguments_: Parameters<
        AutonomousSourcingActivityPort["loadAutonomousSourcingActivity"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingActivity.loadAutonomousSourcingActivity(
        ...arguments_,
      );
    },
    setAutonomousSourcingMonthlyCap: async (
      ...arguments_: Parameters<
        AutonomousSourcingActivityPort["setAutonomousSourcingMonthlyCap"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingActivity.setAutonomousSourcingMonthlyCap(
        ...arguments_,
      );
    },
    loadAutonomousSourcingReviewMetrics: async (
      ...arguments_: Parameters<
        AutonomousSourcingReviewMetricsPort["loadAutonomousSourcingReviewMetrics"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingReviewMetrics.loadAutonomousSourcingReviewMetrics(
        ...arguments_,
      );
    },
    loadAutonomousSourcingOutcomeMetrics: async (
      ...arguments_: Parameters<
        AutonomousSourcingOutcomeMetricsPort["loadAutonomousSourcingOutcomeMetrics"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingOutcomeMetrics.loadAutonomousSourcingOutcomeMetrics(
        ...arguments_,
      );
    },
    listAutonomousSourcingRolesToAdvance: async (
      ...arguments_: Parameters<
        AutonomousSourcingAdvanceWorkerPort["listAutonomousSourcingRolesToAdvance"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingAdvanceWorker.listAutonomousSourcingRolesToAdvance(
        ...arguments_,
      );
    },
    advanceAutonomousSourcingRole: async (
      ...arguments_: Parameters<
        AutonomousSourcingAdvanceWorkerPort["advanceAutonomousSourcingRole"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingAdvanceWorker.advanceAutonomousSourcingRole(
        ...arguments_,
      );
    },
    loadAutonomousSourcingReviewQueue: async (
      ...arguments_: Parameters<
        AutonomousSourcingReviewPort["loadAutonomousSourcingReviewQueue"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingReview.loadAutonomousSourcingReviewQueue(
        ...arguments_,
      );
    },
    loadAutonomousSourcingResultProfile: async (
      ...arguments_: Parameters<
        AutonomousSourcingReviewPort["loadAutonomousSourcingResultProfile"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingReview.loadAutonomousSourcingResultProfile(
        ...arguments_,
      );
    },
    recordAutonomousSourcingResultShown: async (
      ...arguments_: Parameters<
        AutonomousSourcingReviewPort["recordAutonomousSourcingResultShown"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingReview.recordAutonomousSourcingResultShown(
        ...arguments_,
      );
    },
    approveAutonomousSourcingResult: async (
      ...arguments_: Parameters<
        AutonomousSourcingReviewPort["approveAutonomousSourcingResult"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingReview.approveAutonomousSourcingResult(
        ...arguments_,
      );
    },
    rejectAutonomousSourcingResult: async (
      ...arguments_: Parameters<
        AutonomousSourcingReviewPort["rejectAutonomousSourcingResult"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingReview.rejectAutonomousSourcingResult(
        ...arguments_,
      );
    },
    claimAutonomousSourcingCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingCycleWorkerPort["claimAutonomousSourcingCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCycleWorker.claimAutonomousSourcingCycle(
        ...arguments_,
      );
    },
    beginAutonomousSourcingTargetLookup: async (
      ...arguments_: Parameters<
        AutonomousSourcingCycleWorkerPort["beginAutonomousSourcingTargetLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCycleWorker.beginAutonomousSourcingTargetLookup(
        ...arguments_,
      );
    },
    recordAutonomousSourcingTargetLookup: async (
      ...arguments_: Parameters<
        AutonomousSourcingCycleWorkerPort["recordAutonomousSourcingTargetLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCycleWorker.recordAutonomousSourcingTargetLookup(
        ...arguments_,
      );
    },
    releaseAutonomousSourcingCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingCycleWorkerPort["releaseAutonomousSourcingCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCycleWorker.releaseAutonomousSourcingCycle(
        ...arguments_,
      );
    },
    finalizeAutonomousSourcingCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingCycleWorkerPort["finalizeAutonomousSourcingCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCycleWorker.finalizeAutonomousSourcingCycle(
        ...arguments_,
      );
    },
    failAutonomousSourcingCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingCycleWorkerPort["failAutonomousSourcingCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCycleWorker.failAutonomousSourcingCycle(
        ...arguments_,
      );
    },
    deadLetterAutonomousSourcingCycle: async (
      ...arguments_: Parameters<
        AutonomousSourcingCycleWorkerPort["deadLetterAutonomousSourcingCycle"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCycleWorker.deadLetterAutonomousSourcingCycle(
        ...arguments_,
      );
    },
    loadAutonomousSourcingSearches: async (
      ...arguments_: Parameters<
        AutonomousSourcingSearchesPort["loadAutonomousSourcingSearches"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingSearches.loadAutonomousSourcingSearches(
        ...arguments_,
      );
    },
    loadAutonomousSourcingTargetList: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListPort["loadAutonomousSourcingTargetList"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingTargetList.loadAutonomousSourcingTargetList(
        ...arguments_,
      );
    },
    setAutonomousSourcingTargetPin: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListPort["setAutonomousSourcingTargetPin"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingTargetList.setAutonomousSourcingTargetPin(
        ...arguments_,
      );
    },
    removeAutonomousSourcingTarget: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListPort["removeAutonomousSourcingTarget"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingTargetList.removeAutonomousSourcingTarget(
        ...arguments_,
      );
    },
    restoreAutonomousSourcingTarget: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListPort["restoreAutonomousSourcingTarget"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingTargetList.restoreAutonomousSourcingTarget(
        ...arguments_,
      );
    },
    addAutonomousSourcingTargetCompany: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListPort["addAutonomousSourcingTargetCompany"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingTargetList.addAutonomousSourcingTargetCompany(
        ...arguments_,
      );
    },
    claimAutonomousSourcingTargetConfirmation: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetConfirmationWorkerPort["claimAutonomousSourcingTargetConfirmation"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetConfirmation.claimAutonomousSourcingTargetConfirmation(
        ...arguments_,
      );
    },
    beginAutonomousSourcingTargetConfirmation: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetConfirmationWorkerPort["beginAutonomousSourcingTargetConfirmation"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetConfirmation.beginAutonomousSourcingTargetConfirmation(
        ...arguments_,
      );
    },
    settleAutonomousSourcingTargetConfirmation: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetConfirmationWorkerPort["settleAutonomousSourcingTargetConfirmation"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetConfirmation.settleAutonomousSourcingTargetConfirmation(
        ...arguments_,
      );
    },
    deadLetterAutonomousSourcingTargetConfirmation: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetConfirmationWorkerPort["deadLetterAutonomousSourcingTargetConfirmation"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetConfirmation.deadLetterAutonomousSourcingTargetConfirmation(
        ...arguments_,
      );
    },
    claimAutonomousSourcingStageLookups: async (
      ...arguments_: Parameters<
        AutonomousSourcingStageWorkerPort["claimAutonomousSourcingStageLookups"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCompanyStageWorker.claimAutonomousSourcingStageLookups(
        ...arguments_,
      );
    },
    beginAutonomousSourcingStageLookup: async (
      ...arguments_: Parameters<
        AutonomousSourcingStageWorkerPort["beginAutonomousSourcingStageLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCompanyStageWorker.beginAutonomousSourcingStageLookup(
        ...arguments_,
      );
    },
    beginClientCompanyStageLookup: async (
      ...arguments_: Parameters<
        AutonomousSourcingStageWorkerPort["beginClientCompanyStageLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCompanyStageWorker.beginClientCompanyStageLookup(
        ...arguments_,
      );
    },
    admitAutonomousSourcingStageCrustCall: async (
      ...arguments_: Parameters<
        AutonomousSourcingStageWorkerPort["admitAutonomousSourcingStageCrustCall"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCompanyStageWorker.admitAutonomousSourcingStageCrustCall(
        ...arguments_,
      );
    },
    recordAutonomousSourcingStageFacts: async (
      ...arguments_: Parameters<
        AutonomousSourcingStageWorkerPort["recordAutonomousSourcingStageFacts"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCompanyStageWorker.recordAutonomousSourcingStageFacts(
        ...arguments_,
      );
    },
    recordAutonomousSourcingStageLookup: async (
      ...arguments_: Parameters<
        AutonomousSourcingStageWorkerPort["recordAutonomousSourcingStageLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingCompanyStageWorker.recordAutonomousSourcingStageLookup(
        ...arguments_,
      );
    },
    loadClientCompanyStage: async (
      ...arguments_: Parameters<
        ClientCompanyStagePort["loadClientCompanyStage"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientCompanyStage.loadClientCompanyStage(...arguments_);
    },
    setClientCompanyStage: async (
      ...arguments_: Parameters<ClientCompanyStagePort["setClientCompanyStage"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return clientCompanyStage.setClientCompanyStage(...arguments_);
    },
    loadAutonomousSourcingTargetListBuild: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListPort["loadAutonomousSourcingTargetListBuild"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingTargetList.loadAutonomousSourcingTargetListBuild(
        ...arguments_,
      );
    },
    requestAutonomousSourcingTargetListBuild: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListPort["requestAutonomousSourcingTargetListBuild"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingTargetList.requestAutonomousSourcingTargetListBuild(
        ...arguments_,
      );
    },
    claimAutonomousSourcingTargetListBuild: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["claimAutonomousSourcingTargetListBuild"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.claimAutonomousSourcingTargetListBuild(
        ...arguments_,
      );
    },
    beginAutonomousSourcingTargetListResearch: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["beginAutonomousSourcingTargetListResearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.beginAutonomousSourcingTargetListResearch(
        ...arguments_,
      );
    },
    recordAutonomousSourcingTargetListProposals: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["recordAutonomousSourcingTargetListProposals"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.recordAutonomousSourcingTargetListProposals(
        ...arguments_,
      );
    },
    noteAutonomousSourcingTargetListAnswer: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["noteAutonomousSourcingTargetListAnswer"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.noteAutonomousSourcingTargetListAnswer(
        ...arguments_,
      );
    },
    beginAutonomousSourcingProposalLookup: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["beginAutonomousSourcingProposalLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.beginAutonomousSourcingProposalLookup(
        ...arguments_,
      );
    },
    releaseAutonomousSourcingTargetListBuild: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["releaseAutonomousSourcingTargetListBuild"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.releaseAutonomousSourcingTargetListBuild(
        ...arguments_,
      );
    },
    completeAutonomousSourcingTargetListBuild: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["completeAutonomousSourcingTargetListBuild"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.completeAutonomousSourcingTargetListBuild(
        ...arguments_,
      );
    },
    failAutonomousSourcingTargetListBuild: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["failAutonomousSourcingTargetListBuild"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.failAutonomousSourcingTargetListBuild(
        ...arguments_,
      );
    },
    deadLetterAutonomousSourcingTargetListBuild: async (
      ...arguments_: Parameters<
        AutonomousSourcingTargetListBuildWorkerPort["deadLetterAutonomousSourcingTargetListBuild"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingTargetListBuild.deadLetterAutonomousSourcingTargetListBuild(
        ...arguments_,
      );
    },
    claimMarketHeadcountBackfill: async (
      ...arguments_: Parameters<
        MarketHeadcountBackfillWorkerPort["claimMarketHeadcountBackfill"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketHeadcountBackfill.claimMarketHeadcountBackfill(
        ...arguments_,
      );
    },
    admitMarketBackfillFetch: async (
      ...arguments_: Parameters<
        MarketHeadcountBackfillWorkerPort["admitMarketBackfillFetch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketHeadcountBackfill.admitMarketBackfillFetch(...arguments_);
    },
    recordMarketCompanyIdentity: async (
      ...arguments_: Parameters<
        MarketHeadcountBackfillWorkerPort["recordMarketCompanyIdentity"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketHeadcountBackfill.recordMarketCompanyIdentity(...arguments_);
    },
    settleMarketHeadcountFetch: async (
      ...arguments_: Parameters<
        MarketHeadcountBackfillWorkerPort["settleMarketHeadcountFetch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketHeadcountBackfill.settleMarketHeadcountFetch(...arguments_);
    },
    releaseMarketHeadcountBackfill: async (
      ...arguments_: Parameters<
        MarketHeadcountBackfillWorkerPort["releaseMarketHeadcountBackfill"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketHeadcountBackfill.releaseMarketHeadcountBackfill(
        ...arguments_,
      );
    },
    completeMarketHeadcountBackfill: async (
      ...arguments_: Parameters<
        MarketHeadcountBackfillWorkerPort["completeMarketHeadcountBackfill"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketHeadcountBackfill.completeMarketHeadcountBackfill(
        ...arguments_,
      );
    },
    deadLetterMarketHeadcountBackfill: async (
      ...arguments_: Parameters<
        MarketHeadcountBackfillWorkerPort["deadLetterMarketHeadcountBackfill"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketHeadcountBackfill.deadLetterMarketHeadcountBackfill(
        ...arguments_,
      );
    },
    queueMarketHeadcountBackfillRuns: async (
      ...arguments_: Parameters<
        MarketHeadcountBackfillWorkerPort["queueMarketHeadcountBackfillRuns"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketHeadcountBackfill.queueMarketHeadcountBackfillRuns(
        ...arguments_,
      );
    },
    enqueueMarketDataRefresh: async (
      ...arguments_: Parameters<
        MarketDataRefreshPort["enqueueMarketDataRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketDataRefresh.enqueueMarketDataRefresh(...arguments_);
    },
    enqueueMarketNewsResearch: async (
      ...arguments_: Parameters<
        MarketNewsEnqueuePort["enqueueMarketNewsResearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsEnqueue.enqueueMarketNewsResearch(...arguments_);
    },
    claimMarketNewsResearch: async (
      ...arguments_: Parameters<MarketNewsWorkerPort["claimMarketNewsResearch"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.claimMarketNewsResearch(...arguments_);
    },
    beginMarketNewsResearch: async (
      ...arguments_: Parameters<MarketNewsWorkerPort["beginMarketNewsResearch"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.beginMarketNewsResearch(...arguments_);
    },
    recordMarketNewsResearch: async (
      ...arguments_: Parameters<
        MarketNewsWorkerPort["recordMarketNewsResearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.recordMarketNewsResearch(...arguments_);
    },
    beginMarketNewsCompanyLookup: async (
      ...arguments_: Parameters<
        MarketNewsWorkerPort["beginMarketNewsCompanyLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.beginMarketNewsCompanyLookup(...arguments_);
    },
    settleMarketNewsCompanyLookup: async (
      ...arguments_: Parameters<
        MarketNewsWorkerPort["settleMarketNewsCompanyLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.settleMarketNewsCompanyLookup(...arguments_);
    },
    releaseMarketNewsResearch: async (
      ...arguments_: Parameters<
        MarketNewsWorkerPort["releaseMarketNewsResearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.releaseMarketNewsResearch(...arguments_);
    },
    completeMarketNewsResearch: async (
      ...arguments_: Parameters<
        MarketNewsWorkerPort["completeMarketNewsResearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.completeMarketNewsResearch(...arguments_);
    },
    failMarketNewsResearch: async (
      ...arguments_: Parameters<MarketNewsWorkerPort["failMarketNewsResearch"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.failMarketNewsResearch(...arguments_);
    },
    deadLetterMarketNewsResearch: async (
      ...arguments_: Parameters<
        MarketNewsWorkerPort["deadLetterMarketNewsResearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketNewsResearch.deadLetterMarketNewsResearch(...arguments_);
    },
    claimMarketCompanyRefresh: async (
      ...arguments_: Parameters<
        MarketCompanyRefreshWorkerPort["claimMarketCompanyRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketCompanyRefresh.claimMarketCompanyRefresh(...arguments_);
    },
    beginMarketCompanyRefresh: async (
      ...arguments_: Parameters<
        MarketCompanyRefreshWorkerPort["beginMarketCompanyRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketCompanyRefresh.beginMarketCompanyRefresh(...arguments_);
    },
    completeMarketCompanyRefresh: async (
      ...arguments_: Parameters<
        MarketCompanyRefreshWorkerPort["completeMarketCompanyRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketCompanyRefresh.completeMarketCompanyRefresh(...arguments_);
    },
    failMarketCompanyRefresh: async (
      ...arguments_: Parameters<
        MarketCompanyRefreshWorkerPort["failMarketCompanyRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketCompanyRefresh.failMarketCompanyRefresh(...arguments_);
    },
    deadLetterMarketCompanyRefresh: async (
      ...arguments_: Parameters<
        MarketCompanyRefreshWorkerPort["deadLetterMarketCompanyRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketCompanyRefresh.deadLetterMarketCompanyRefresh(...arguments_);
    },
    readMarketSignalInputs: async (
      ...arguments_: Parameters<MarketSignalPort["readMarketSignalInputs"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketSignal.readMarketSignalInputs(...arguments_);
    },
    applyMarketCompanySignals: async (
      ...arguments_: Parameters<MarketSignalPort["applyMarketCompanySignals"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return marketSignal.applyMarketCompanySignals(...arguments_);
    },
    loadMarketSignalsOverview: async (
      ...arguments_: Parameters<
        MarketSignalScreensPort["loadMarketSignalsOverview"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketSignalsRead.loadMarketSignalsOverview(...arguments_);
    },
    loadMarketCompanySignals: async (
      ...arguments_: Parameters<
        MarketSignalScreensPort["loadMarketCompanySignals"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketSignalsRead.loadMarketCompanySignals(...arguments_);
    },
    loadAutonomousSourcingTargetMarketSignals: async (
      ...arguments_: Parameters<
        MarketSignalScreensPort["loadAutonomousSourcingTargetMarketSignals"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketSignalsRead.loadAutonomousSourcingTargetMarketSignals(
        ...arguments_,
      );
    },
    setMarketCompanyListedOn: async (
      ...arguments_: Parameters<
        MarketSignalScreensPort["setMarketCompanyListedOn"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketSignalsRead.setMarketCompanyListedOn(...arguments_);
    },
    loadTalentIntelligencePolicy: async (
      ...arguments_: Parameters<
        TalentIntelligencePolicyPort["loadTalentIntelligencePolicy"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return talentIntelligencePolicy.loadTalentIntelligencePolicy(
        ...arguments_,
      );
    },
    saveTalentIntelligencePolicy: async (
      ...arguments_: Parameters<
        TalentIntelligencePolicyPort["saveTalentIntelligencePolicy"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return talentIntelligencePolicy.saveTalentIntelligencePolicy(
        ...arguments_,
      );
    },
    loadTalentIntelligenceSpend: async (
      ...arguments_: Parameters<
        TalentIntelligenceSpendReadPort["loadTalentIntelligenceSpend"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return talentIntelligenceSpend.loadTalentIntelligenceSpend(...arguments_);
    },
    reserveTalentIntelligenceSpend: async (
      ...arguments_: Parameters<
        TalentIntelligenceSpendLedgerPort["reserveTalentIntelligenceSpend"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return talentIntelligenceSpend.reserveTalentIntelligenceSpend(
        ...arguments_,
      );
    },
    settleTalentIntelligenceSpend: async (
      ...arguments_: Parameters<
        TalentIntelligenceSpendLedgerPort["settleTalentIntelligenceSpend"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return talentIntelligenceSpend.settleTalentIntelligenceSpend(
        ...arguments_,
      );
    },
    releaseStaleTalentIntelligenceReservations: async (
      ...arguments_: Parameters<
        TalentIntelligenceSpendLedgerPort["releaseStaleTalentIntelligenceReservations"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return talentIntelligenceSpend.releaseStaleTalentIntelligenceReservations(
        ...arguments_,
      );
    },
    readTalentRoleBriefInputs: async (
      ...arguments_: Parameters<
        TalentRoleBriefSource["readTalentRoleBriefInputs"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return talentRoleBrief.readTalentRoleBriefInputs(...arguments_);
    },
    readTalentRoleBriefInputsForMember: async (
      ...arguments_: Parameters<
        TalentRoleBriefMemberPort["readTalentRoleBriefInputsForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return talentRoleBrief.readTalentRoleBriefInputsForMember(...arguments_);
    },
    setTalentRoleFunction: async (
      ...arguments_: Parameters<
        TalentRoleBriefMemberPort["setTalentRoleFunction"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return talentRoleBrief.setTalentRoleFunction(...arguments_);
    },
    requestMarketCompanyTracking: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWebPort["requestMarketCompanyTracking"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketCompanyTracking.requestMarketCompanyTracking(...arguments_);
    },
    untrackMarketCompany: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWebPort["untrackMarketCompany"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketCompanyTracking.untrackMarketCompany(...arguments_);
    },
    loadMarketTrackingRequest: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWebPort["loadMarketTrackingRequest"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketCompanyTracking.loadMarketTrackingRequest(...arguments_);
    },
    loadMarketCompanyIdentifierConflicts: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWebPort["loadMarketCompanyIdentifierConflicts"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketCompanyTracking.loadMarketCompanyIdentifierConflicts(
        ...arguments_,
      );
    },
    resolveMarketCompanyIdentifierConflict: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWebPort["resolveMarketCompanyIdentifierConflict"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketCompanyTracking.resolveMarketCompanyIdentifierConflict(
        ...arguments_,
      );
    },
    requestMarketCompanyPeerTracking: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWorkerPort["requestMarketCompanyPeerTracking"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyTracking.requestMarketCompanyPeerTracking(
        ...arguments_,
      );
    },
    findMarketCompanyByIdentifier: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWorkerPort["findMarketCompanyByIdentifier"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyTracking.findMarketCompanyByIdentifier(...arguments_);
    },
    claimMarketTrackingRequest: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWorkerPort["claimMarketTrackingRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyTracking.claimMarketTrackingRequest(...arguments_);
    },
    beginMarketTrackingLookup: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWorkerPort["beginMarketTrackingLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyTracking.beginMarketTrackingLookup(...arguments_);
    },
    recordMarketTrackingLookup: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWorkerPort["recordMarketTrackingLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyTracking.recordMarketTrackingLookup(...arguments_);
    },
    failMarketTrackingRequest: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWorkerPort["failMarketTrackingRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyTracking.failMarketTrackingRequest(...arguments_);
    },
    deadLetterMarketTrackingRequest: async (
      ...arguments_: Parameters<
        MarketCompanyTrackingWorkerPort["deadLetterMarketTrackingRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyTracking.deadLetterMarketTrackingRequest(
        ...arguments_,
      );
    },
    claimMarketCompanyEnrichments: async (
      ...arguments_: Parameters<
        MarketCompanyEnrichmentWorkerPort["claimMarketCompanyEnrichments"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyEnrichment.claimMarketCompanyEnrichments(
        ...arguments_,
      );
    },
    beginMarketCompanyEnrichment: async (
      ...arguments_: Parameters<
        MarketCompanyEnrichmentWorkerPort["beginMarketCompanyEnrichment"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyEnrichment.beginMarketCompanyEnrichment(
        ...arguments_,
      );
    },
    recordMarketCompanyEnrichmentIdentity: async (
      ...arguments_: Parameters<
        MarketCompanyEnrichmentWorkerPort["recordMarketCompanyEnrichmentIdentity"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyEnrichment.recordMarketCompanyEnrichmentIdentity(
        ...arguments_,
      );
    },
    recordMarketCompanyEnrichment: async (
      ...arguments_: Parameters<
        MarketCompanyEnrichmentWorkerPort["recordMarketCompanyEnrichment"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyEnrichment.recordMarketCompanyEnrichment(
        ...arguments_,
      );
    },
    loadMarketCompanyAsOfHistories: async (
      ...arguments_: Parameters<
        MarketCompanyAsOfWorkerPort["loadMarketCompanyAsOfHistories"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketCompanyAsOf.loadMarketCompanyAsOfHistories(...arguments_);
    },
    readMarketOpennessForFunction: async (
      ...arguments_: Parameters<
        MarketOpennessWorkerPort["readMarketOpennessForFunction"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketOpenness.readMarketOpennessForFunction(...arguments_);
    },
    readMarketOpennessForPeople: async (
      ...arguments_: Parameters<
        MarketOpennessWorkerPort["readMarketOpennessForPeople"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketOpenness.readMarketOpennessForPeople(...arguments_);
    },
    readMarketOpennessForFunctionForMember: async (
      ...arguments_: Parameters<
        MarketOpennessMemberPort["readMarketOpennessForFunctionForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketOpenness.readMarketOpennessForFunctionForMember(
        ...arguments_,
      );
    },
    claimPeopleForCareerFacts: async (
      ...arguments_: Parameters<
        PersonCareerFactsWorkerPort["claimPeopleForCareerFacts"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personCareerFacts.claimPeopleForCareerFacts(...arguments_);
    },
    writePersonCareerFacts: async (
      ...arguments_: Parameters<
        PersonCareerFactsWorkerPort["writePersonCareerFacts"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personCareerFacts.writePersonCareerFacts(...arguments_);
    },
    deletePersonCareerFacts: async (
      ...arguments_: Parameters<
        PersonCareerFactsWorkerPort["deletePersonCareerFacts"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personCareerFacts.deletePersonCareerFacts(...arguments_);
    },
    relinkPersonEmploymentStints: async (
      ...arguments_: Parameters<
        PersonCareerFactsWorkerPort["relinkPersonEmploymentStints"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personCareerFacts.relinkPersonEmploymentStints(...arguments_);
    },
    readUnlinkedEmployerCounts: async (
      ...arguments_: Parameters<
        PersonCareerFactsWorkerPort["readUnlinkedEmployerCounts"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personCareerFacts.readUnlinkedEmployerCounts(...arguments_);
    },
    readCareerFactsWalk: async (
      ...arguments_: Parameters<
        PersonCareerFactsWorkerPort["readCareerFactsWalk"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personCareerFacts.readCareerFactsWalk(...arguments_);
    },
    advanceCareerFactsWalk: async (
      ...arguments_: Parameters<
        PersonCareerFactsWorkerPort["advanceCareerFactsWalk"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personCareerFacts.advanceCareerFactsWalk(...arguments_);
    },
    requestPersonProfileRefresh: async (
      ...arguments_: Parameters<
        PersonProfileRefreshMemberPort["requestPersonProfileRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return personProfileRefreshes.member.requestPersonProfileRefresh(
        ...arguments_,
      );
    },
    loadPersonProfileRefreshes: async (
      ...arguments_: Parameters<
        PersonProfileRefreshMemberPort["loadPersonProfileRefreshes"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return personProfileRefreshes.member.loadPersonProfileRefreshes(
        ...arguments_,
      );
    },
    requestPersonProfileRefreshForPoolMatch: async (
      ...arguments_: Parameters<
        PersonProfileRefreshWorkerPort["requestPersonProfileRefreshForPoolMatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personProfileRefreshes.worker.requestPersonProfileRefreshForPoolMatch(
        ...arguments_,
      );
    },
    queueReadyPoolProfileRefreshes: async (
      ...arguments_: Parameters<
        PersonProfileRefreshWorkerPort["queueReadyPoolProfileRefreshes"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personProfileRefreshes.worker.queueReadyPoolProfileRefreshes(
        ...arguments_,
      );
    },
    claimPersonProfileRefreshes: async (
      ...arguments_: Parameters<
        PersonProfileRefreshWorkerPort["claimPersonProfileRefreshes"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personProfileRefreshes.worker.claimPersonProfileRefreshes(
        ...arguments_,
      );
    },
    beginPersonProfileRefresh: async (
      ...arguments_: Parameters<
        PersonProfileRefreshWorkerPort["beginPersonProfileRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personProfileRefreshes.worker.beginPersonProfileRefresh(
        ...arguments_,
      );
    },
    readProfileCareerHistory: async (
      ...arguments_: Parameters<
        PersonProfileRefreshWorkerPort["readProfileCareerHistory"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personProfileRefreshes.worker.readProfileCareerHistory(
        ...arguments_,
      );
    },
    recordPersonProfileRefresh: async (
      ...arguments_: Parameters<
        PersonProfileRefreshWorkerPort["recordPersonProfileRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return personProfileRefreshes.worker.recordPersonProfileRefresh(
        ...arguments_,
      );
    },
    requestRoleTalentStudyForMember: async (
      ...arguments_: Parameters<
        RoleTalentStudyMemberPort["requestRoleTalentStudyForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleTalentStudies.member.requestRoleTalentStudyForMember(
        ...arguments_,
      );
    },
    loadRoleTalentStudyForMember: async (
      ...arguments_: Parameters<
        RoleTalentStudyMemberPort["loadRoleTalentStudyForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleTalentStudies.member.loadRoleTalentStudyForMember(
        ...arguments_,
      );
    },
    requestRoleTalentStudy: async (
      ...arguments_: Parameters<
        RoleTalentStudyWorkerPort["requestRoleTalentStudy"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.requestRoleTalentStudy(...arguments_);
    },
    walkRoleTalentStudyRoles: async (
      ...arguments_: Parameters<
        RoleTalentStudyWorkerPort["walkRoleTalentStudyRoles"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.walkRoleTalentStudyRoles(...arguments_);
    },
    claimRoleTalentStudy: async (
      ...arguments_: Parameters<
        RoleTalentStudyWorkerPort["claimRoleTalentStudy"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.claimRoleTalentStudy(...arguments_);
    },
    readRoleTalentStudyCompanies: async (
      ...arguments_: Parameters<
        RoleTalentStudyWorkerPort["readRoleTalentStudyCompanies"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.readRoleTalentStudyCompanies(
        ...arguments_,
      );
    },
    beginRoleTalentStudy: async (
      ...arguments_: Parameters<
        RoleTalentStudyWorkerPort["beginRoleTalentStudy"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.beginRoleTalentStudy(...arguments_);
    },
    endRoleTalentStudy: async (
      ...arguments_: Parameters<RoleTalentStudyWorkerPort["endRoleTalentStudy"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.endRoleTalentStudy(...arguments_);
    },
    completeRoleTalentStudy: async (
      ...arguments_: Parameters<
        RoleTalentStudyWorkerPort["completeRoleTalentStudy"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.completeRoleTalentStudy(...arguments_);
    },
    readRoleTalentStudyFeederPeers: async (
      ...arguments_: Parameters<
        RoleTalentStudyWorkerPort["readRoleTalentStudyFeederPeers"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.readRoleTalentStudyFeederPeers(
        ...arguments_,
      );
    },
    loadRoleTalentStudy: async (
      ...arguments_: Parameters<
        RoleTalentStudyWorkerPort["loadRoleTalentStudy"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTalentStudies.worker.loadRoleTalentStudy(...arguments_);
    },
    claimTenureBaselineGroups: async (
      ...arguments_: Parameters<
        TenureBaselineWorkerPort["claimTenureBaselineGroups"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return tenureBaselines.claimTenureBaselineGroups(...arguments_);
    },
    writeTenureBaselines: async (
      ...arguments_: Parameters<
        TenureBaselineWorkerPort["writeTenureBaselines"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return tenureBaselines.writeTenureBaselines(...arguments_);
    },
    loadTenureBaselines: async (
      ...arguments_: Parameters<TenureBaselineWorkerPort["loadTenureBaselines"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return tenureBaselines.loadTenureBaselines(...arguments_);
    },
    projectOutcomeEvents: async (
      ...arguments_: Parameters<
        OutcomeProjectionWorkerPort["projectOutcomeEvents"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outcomeEvents.projectOutcomeEvents(...arguments_);
    },
    restampOutcomeEvents: async (
      ...arguments_: Parameters<
        OutcomeProjectionWorkerPort["restampOutcomeEvents"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outcomeEvents.restampOutcomeEvents(...arguments_);
    },
    loadOutcomeFunnelForRole: async (
      ...arguments_: Parameters<
        OutcomeStatsWorkerPort["loadOutcomeFunnelForRole"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outcomeStats.loadOutcomeFunnelForRole(...arguments_);
    },
    loadCompanyOutcomesForRole: async (
      ...arguments_: Parameters<
        OutcomeStatsWorkerPort["loadCompanyOutcomesForRole"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outcomeStats.loadCompanyOutcomesForRole(...arguments_);
    },
    loadRejectReasonsForRole: async (
      ...arguments_: Parameters<
        OutcomeStatsWorkerPort["loadRejectReasonsForRole"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outcomeStats.loadRejectReasonsForRole(...arguments_);
    },
    loadClientSaidVersusDid: async (
      ...arguments_: Parameters<
        OutcomeStatsWorkerPort["loadClientSaidVersusDid"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outcomeStats.loadClientSaidVersusDid(...arguments_);
    },
    loadTalentRoleKindInputs: async (
      ...arguments_: Parameters<
        OutcomeStatsWorkerPort["loadTalentRoleKindInputs"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outcomeStats.loadTalentRoleKindInputs(...arguments_);
    },
    recordTalentRoleKinds: async (
      ...arguments_: Parameters<OutcomeStatsWorkerPort["recordTalentRoleKinds"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return outcomeStats.recordTalentRoleKinds(...arguments_);
    },
    refreshTalentPoolEntries: async (
      ...arguments_: Parameters<
        TalentPoolWorkerPort["refreshTalentPoolEntries"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return talentPool.refreshTalentPoolEntries(...arguments_);
    },
    loadRolePoolMatches: async (
      ...arguments_: Parameters<TalentPoolWorkerPort["loadRolePoolMatches"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return talentPool.loadRolePoolMatches(...arguments_);
    },
    loadTalentPool: async (
      ...arguments_: Parameters<TalentPoolWorkerPort["loadTalentPool"]>
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return talentPool.loadTalentPool(...arguments_);
    },
    loadRolePoolMatchesForMember: async (
      ...arguments_: Parameters<
        TalentPoolMemberPort["loadRolePoolMatchesForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return talentPool.loadRolePoolMatchesForMember(...arguments_);
    },
    loadTalentPoolForMember: async (
      ...arguments_: Parameters<TalentPoolMemberPort["loadTalentPoolForMember"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return talentPool.loadTalentPoolForMember(...arguments_);
    },
    requestRoleTargetRanking: async (
      ...arguments_: Parameters<
        RoleTargetWorkerPort["requestRoleTargetRanking"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTargets.requestRoleTargetRanking(...arguments_);
    },
    walkRoleTargetRankingRoles: async (
      ...arguments_: Parameters<
        RoleTargetWorkerPort["walkRoleTargetRankingRoles"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTargets.walkRoleTargetRankingRoles(...arguments_);
    },
    advanceRoleTargetRankingWalk: async (
      ...arguments_: Parameters<
        RoleTargetWorkerPort["advanceRoleTargetRankingWalk"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTargets.advanceRoleTargetRankingWalk(...arguments_);
    },
    loadRoleTargetRankingState: async (
      ...arguments_: Parameters<
        RoleTargetWorkerPort["loadRoleTargetRankingState"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTargets.loadRoleTargetRankingState(...arguments_);
    },
    readRoleTargetCandidates: async (
      ...arguments_: Parameters<
        RoleTargetWorkerPort["readRoleTargetCandidates"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTargets.readRoleTargetCandidates(...arguments_);
    },
    publishRoleTargetRecommendations: async (
      ...arguments_: Parameters<
        RoleTargetWorkerPort["publishRoleTargetRecommendations"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTargets.publishRoleTargetRecommendations(...arguments_);
    },
    loadRoleTargetRecommendations: async (
      ...arguments_: Parameters<
        RoleTargetWorkerPort["loadRoleTargetRecommendations"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTargets.loadRoleTargetRecommendations(...arguments_);
    },
    loadRoleTargetRecommendationChanges: async (
      ...arguments_: Parameters<
        RoleTargetWorkerPort["loadRoleTargetRecommendationChanges"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return roleTargets.loadRoleTargetRecommendationChanges(...arguments_);
    },
    requestRoleTargetRankingForMember: async (
      ...arguments_: Parameters<
        RoleTargetMemberPort["requestRoleTargetRankingForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleTargets.requestRoleTargetRankingForMember(...arguments_);
    },
    loadRoleTargetRecommendationsForMember: async (
      ...arguments_: Parameters<
        RoleTargetMemberPort["loadRoleTargetRecommendationsForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleTargets.loadRoleTargetRecommendationsForMember(...arguments_);
    },
    loadRoleTargetRecommendationChangesForMember: async (
      ...arguments_: Parameters<
        RoleTargetMemberPort["loadRoleTargetRecommendationChangesForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleTargets.loadRoleTargetRecommendationChangesForMember(
        ...arguments_,
      );
    },
    loadOutcomeFunnelForRoleForMember: async (
      ...arguments_: Parameters<
        OutcomeStatsMemberPort["loadOutcomeFunnelForRoleForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return outcomeStats.loadOutcomeFunnelForRoleForMember(...arguments_);
    },
    loadCompanyOutcomesForRoleForMember: async (
      ...arguments_: Parameters<
        OutcomeStatsMemberPort["loadCompanyOutcomesForRoleForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return outcomeStats.loadCompanyOutcomesForRoleForMember(...arguments_);
    },
    loadRejectReasonsForRoleForMember: async (
      ...arguments_: Parameters<
        OutcomeStatsMemberPort["loadRejectReasonsForRoleForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return outcomeStats.loadRejectReasonsForRoleForMember(...arguments_);
    },
    loadClientSaidVersusDidForMember: async (
      ...arguments_: Parameters<
        OutcomeStatsMemberPort["loadClientSaidVersusDidForMember"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return outcomeStats.loadClientSaidVersusDidForMember(...arguments_);
    },
    estimateMarketRefresh: async (
      ...arguments_: Parameters<MarketRefreshWebPort["estimateMarketRefresh"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketRefresh.estimateMarketRefresh(...arguments_);
    },
    requestMarketRefresh: async (
      ...arguments_: Parameters<MarketRefreshWebPort["requestMarketRefresh"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketRefresh.requestMarketRefresh(...arguments_);
    },
    loadMarketRefreshRuns: async (
      ...arguments_: Parameters<MarketRefreshWebPort["loadMarketRefreshRuns"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketRefresh.loadMarketRefreshRuns(...arguments_);
    },
    loadMarketRefreshChanges: async (
      ...arguments_: Parameters<
        MarketRefreshWebPort["loadMarketRefreshChanges"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return marketRefresh.loadMarketRefreshChanges(...arguments_);
    },
    openScheduledMarketRefresh: async (
      ...arguments_: Parameters<
        MarketRefreshWorkerPort["openScheduledMarketRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketRefresh.openScheduledMarketRefresh(...arguments_);
    },
    loadActiveMarketRefresh: async (
      ...arguments_: Parameters<
        MarketRefreshWorkerPort["loadActiveMarketRefresh"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketRefresh.loadActiveMarketRefresh(...arguments_);
    },
    claimMarketRefreshRequest: async (
      ...arguments_: Parameters<
        MarketRefreshWorkerPort["claimMarketRefreshRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketRefresh.claimMarketRefreshRequest(...arguments_);
    },
    queueMarketRefreshSnapshots: async (
      ...arguments_: Parameters<
        MarketRefreshWorkerPort["queueMarketRefreshSnapshots"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketRefresh.queueMarketRefreshSnapshots(...arguments_);
    },
    queueMarketRefreshNews: async (
      ...arguments_: Parameters<
        MarketRefreshWorkerPort["queueMarketRefreshNews"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketRefresh.queueMarketRefreshNews(...arguments_);
    },
    readMarketRefreshRequestProgress: async (
      ...arguments_: Parameters<
        MarketRefreshWorkerPort["readMarketRefreshRequestProgress"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketRefresh.readMarketRefreshRequestProgress(...arguments_);
    },
    settleMarketRefreshRequest: async (
      ...arguments_: Parameters<
        MarketRefreshWorkerPort["settleMarketRefreshRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketRefresh.settleMarketRefreshRequest(...arguments_);
    },
    deadLetterMarketRefreshRequest: async (
      ...arguments_: Parameters<
        MarketRefreshWorkerPort["deadLetterMarketRefreshRequest"]
      >
    ) => {
      if (closed || options.runtime !== "worker")
        throw new RuntimeDatabaseError();
      return marketRefresh.deadLetterMarketRefreshRequest(...arguments_);
    },
    enqueueDueAutonomousSourcingLearningRuns: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningRunWorkerPort["enqueueDueAutonomousSourcingLearningRuns"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingLearningRun.enqueueDueAutonomousSourcingLearningRuns(
        ...arguments_,
      );
    },
    claimAutonomousSourcingLearningRun: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningRunWorkerPort["claimAutonomousSourcingLearningRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingLearningRun.claimAutonomousSourcingLearningRun(
        ...arguments_,
      );
    },
    beginAutonomousSourcingLearningAttempt: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningRunWorkerPort["beginAutonomousSourcingLearningAttempt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingLearningRun.beginAutonomousSourcingLearningAttempt(
        ...arguments_,
      );
    },
    recordAutonomousSourcingLearningAttempt: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningRunWorkerPort["recordAutonomousSourcingLearningAttempt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingLearningRun.recordAutonomousSourcingLearningAttempt(
        ...arguments_,
      );
    },
    completeAutonomousSourcingLearningRun: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningRunWorkerPort["completeAutonomousSourcingLearningRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingLearningRun.completeAutonomousSourcingLearningRun(
        ...arguments_,
      );
    },
    failAutonomousSourcingLearningRun: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningRunWorkerPort["failAutonomousSourcingLearningRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingLearningRun.failAutonomousSourcingLearningRun(
        ...arguments_,
      );
    },
    deadLetterAutonomousSourcingLearningRun: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningRunWorkerPort["deadLetterAutonomousSourcingLearningRun"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingLearningRun.deadLetterAutonomousSourcingLearningRun(
        ...arguments_,
      );
    },
    loadAutonomousSourcingExclusions: async (
      ...arguments_: Parameters<
        AutonomousSourcingExclusionPort["loadAutonomousSourcingExclusions"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingExclusion.loadAutonomousSourcingExclusions(
        ...arguments_,
      );
    },
    addAutonomousSourcingExclusion: async (
      ...arguments_: Parameters<
        AutonomousSourcingExclusionPort["addAutonomousSourcingExclusion"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingExclusion.addAutonomousSourcingExclusion(
        ...arguments_,
      );
    },
    liftAutonomousSourcingExclusion: async (
      ...arguments_: Parameters<
        AutonomousSourcingExclusionPort["liftAutonomousSourcingExclusion"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingExclusion.liftAutonomousSourcingExclusion(
        ...arguments_,
      );
    },
    loadAutonomousSourcingLearnings: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningsPort["loadAutonomousSourcingLearnings"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingLearnings.loadAutonomousSourcingLearnings(
        ...arguments_,
      );
    },
    editAutonomousSourcingLearnings: async (
      ...arguments_: Parameters<
        AutonomousSourcingLearningsPort["editAutonomousSourcingLearnings"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingLearnings.editAutonomousSourcingLearnings(
        ...arguments_,
      );
    },
    loadAutonomousSourcingRoleBrainSuggestions: async (
      ...arguments_: Parameters<
        AutonomousSourcingRoleBrainSuggestionsPort["loadAutonomousSourcingRoleBrainSuggestions"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRoleBrainSuggestions.loadAutonomousSourcingRoleBrainSuggestions(
        ...arguments_,
      );
    },
    resolveAutonomousSourcingRoleBrainSuggestion: async (
      ...arguments_: Parameters<
        AutonomousSourcingRoleBrainSuggestionsPort["resolveAutonomousSourcingRoleBrainSuggestion"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return autonomousSourcingRoleBrainSuggestions.resolveAutonomousSourcingRoleBrainSuggestion(
        ...arguments_,
      );
    },
    raiseAutonomousSourcingRoleBrainSuggestions: async (
      ...arguments_: Parameters<
        AutonomousSourcingRoleBrainSuggestionsWorkerPort["raiseAutonomousSourcingRoleBrainSuggestions"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingRoleBrainSuggestionsWorker.raiseAutonomousSourcingRoleBrainSuggestions(
        ...arguments_,
      );
    },
    checkAutonomousSourcingPersonaPrompt: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWorkerPort["checkAutonomousSourcingPersonaPrompt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWorker.checkAutonomousSourcingPersonaPrompt(
        ...arguments_,
      );
    },
    claimAutonomousSourcingPersonaStage: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWorkerPort["claimAutonomousSourcingPersonaStage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWorker.claimAutonomousSourcingPersonaStage(
        ...arguments_,
      );
    },
    beginAutonomousSourcingPersona: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWorkerPort["beginAutonomousSourcingPersona"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWorker.beginAutonomousSourcingPersona(
        ...arguments_,
      );
    },
    completeAutonomousSourcingPersona: async (
      ...arguments_: Parameters<
        AutonomousSourcingPersonaWorkerPort["completeAutonomousSourcingPersona"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingPersonaWorker.completeAutonomousSourcingPersona(
        ...arguments_,
      );
    },
    claimAutonomousSourcingSearchStage: async (
      ...arguments_: Parameters<
        AutonomousSourcingSearchWorkerPort["claimAutonomousSourcingSearchStage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingSearchWorker.claimAutonomousSourcingSearchStage(
        ...arguments_,
      );
    },
    claimAutonomousSourcingSearch: async (
      ...arguments_: Parameters<
        AutonomousSourcingSearchWorkerPort["claimAutonomousSourcingSearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingSearchWorker.claimAutonomousSourcingSearch(
        ...arguments_,
      );
    },
    markAutonomousSourcingSearchDispatched: async (
      ...arguments_: Parameters<
        AutonomousSourcingSearchWorkerPort["markAutonomousSourcingSearchDispatched"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingSearchWorker.markAutonomousSourcingSearchDispatched(
        ...arguments_,
      );
    },
    persistAutonomousSourcingResults: async (
      ...arguments_: Parameters<
        AutonomousSourcingSearchWorkerPort["persistAutonomousSourcingResults"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingSearchWorker.persistAutonomousSourcingResults(
        ...arguments_,
      );
    },
    settleAutonomousSourcingSearch: async (
      ...arguments_: Parameters<
        AutonomousSourcingSearchWorkerPort["settleAutonomousSourcingSearch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingSearchWorker.settleAutonomousSourcingSearch(
        ...arguments_,
      );
    },
    pinAutonomousSourcingJudgementPrompt: async (
      ...arguments_: Parameters<
        AutonomousSourcingJudgementWorkerPort["pinAutonomousSourcingJudgementPrompt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingJudgementWorker.pinAutonomousSourcingJudgementPrompt(
        ...arguments_,
      );
    },
    claimAutonomousSourcingJudgementStage: async (
      ...arguments_: Parameters<
        AutonomousSourcingJudgementWorkerPort["claimAutonomousSourcingJudgementStage"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingJudgementWorker.claimAutonomousSourcingJudgementStage(
        ...arguments_,
      );
    },
    beginAutonomousSourcingJudgementBatch: async (
      ...arguments_: Parameters<
        AutonomousSourcingJudgementWorkerPort["beginAutonomousSourcingJudgementBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingJudgementWorker.beginAutonomousSourcingJudgementBatch(
        ...arguments_,
      );
    },
    settleAutonomousSourcingJudgementBatch: async (
      ...arguments_: Parameters<
        AutonomousSourcingJudgementWorkerPort["settleAutonomousSourcingJudgementBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousSourcingJudgementWorker.settleAutonomousSourcingJudgementBatch(
        ...arguments_,
      );
    },
    claimAutonomousJudgeReplay: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["claimAutonomousJudgeReplay"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.claimAutonomousJudgeReplay(
        ...arguments_,
      );
    },
    beginAutonomousJudgeReplayBatch: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["beginAutonomousJudgeReplayBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.beginAutonomousJudgeReplayBatch(
        ...arguments_,
      );
    },
    settleAutonomousJudgeReplayBatch: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["settleAutonomousJudgeReplayBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.settleAutonomousJudgeReplayBatch(
        ...arguments_,
      );
    },
    releaseAutonomousJudgeReplay: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["releaseAutonomousJudgeReplay"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.releaseAutonomousJudgeReplay(
        ...arguments_,
      );
    },
    finalizeAutonomousJudgeReplay: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["finalizeAutonomousJudgeReplay"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.finalizeAutonomousJudgeReplay(
        ...arguments_,
      );
    },
    beginAutonomousJudgeReplayLearning: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["beginAutonomousJudgeReplayLearning"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.beginAutonomousJudgeReplayLearning(
        ...arguments_,
      );
    },
    recordAutonomousJudgeReplayLearningAttempt: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["recordAutonomousJudgeReplayLearningAttempt"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.recordAutonomousJudgeReplayLearningAttempt(
        ...arguments_,
      );
    },
    completeAutonomousJudgeReplayLearning: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["completeAutonomousJudgeReplayLearning"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.completeAutonomousJudgeReplayLearning(
        ...arguments_,
      );
    },
    deadLetterAutonomousJudgeReplay: async (
      ...arguments_: Parameters<
        AutonomousJudgeReplayWorkerPort["deadLetterAutonomousJudgeReplay"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousJudgeReplayWorker.deadLetterAutonomousJudgeReplay(
        ...arguments_,
      );
    },
    claimAutonomousFitJudgeReplay: async (
      ...arguments_: Parameters<
        AutonomousFitJudgeReplayWorkerPort["claimAutonomousFitJudgeReplay"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousFitJudgeReplayWorker.claimAutonomousFitJudgeReplay(
        ...arguments_,
      );
    },
    pinAutonomousFitJudgeReplayBrief: async (
      ...arguments_: Parameters<
        AutonomousFitJudgeReplayWorkerPort["pinAutonomousFitJudgeReplayBrief"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousFitJudgeReplayWorker.pinAutonomousFitJudgeReplayBrief(
        ...arguments_,
      );
    },
    beginAutonomousFitJudgeReplayBatch: async (
      ...arguments_: Parameters<
        AutonomousFitJudgeReplayWorkerPort["beginAutonomousFitJudgeReplayBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousFitJudgeReplayWorker.beginAutonomousFitJudgeReplayBatch(
        ...arguments_,
      );
    },
    settleAutonomousFitJudgeReplayBatch: async (
      ...arguments_: Parameters<
        AutonomousFitJudgeReplayWorkerPort["settleAutonomousFitJudgeReplayBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousFitJudgeReplayWorker.settleAutonomousFitJudgeReplayBatch(
        ...arguments_,
      );
    },
    finalizeAutonomousFitJudgeReplay: async (
      ...arguments_: Parameters<
        AutonomousFitJudgeReplayWorkerPort["finalizeAutonomousFitJudgeReplay"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return autonomousFitJudgeReplayWorker.finalizeAutonomousFitJudgeReplay(
        ...arguments_,
      );
    },
    saveSourcingStrategyEdit: async (
      ...arguments_: Parameters<
        SourcingWorkspacePort["saveSourcingStrategyEdit"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.saveSourcingStrategyEdit(...arguments_);
    },
    saveSourcingChecklistTuning: async (
      ...arguments_: Parameters<
        SourcingWorkspacePort["saveSourcingChecklistTuning"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.saveSourcingChecklistTuning(...arguments_);
    },
    setSourcingStrategyApproval: async (
      ...arguments_: Parameters<
        SourcingWorkspacePort["setSourcingStrategyApproval"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.setSourcingStrategyApproval(...arguments_);
    },
    applySourcingAnalysisSuggestion: async (
      ...arguments_: Parameters<
        SourcingAnalysisPort["applySourcingAnalysisSuggestion"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.applySourcingAnalysisSuggestion(...arguments_);
    },
    setSourcingAnalysisSuggestionStatus: async (
      ...arguments_: Parameters<
        SourcingAnalysisPort["setSourcingAnalysisSuggestionStatus"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.setSourcingAnalysisSuggestionStatus(
        ...arguments_,
      );
    },
    createSourcingChatThread: async (
      ...arguments_: Parameters<
        SourcingWorkspacePort["createSourcingChatThread"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.createSourcingChatThread(...arguments_);
    },
    renameSourcingChatThread: async (
      ...arguments_: Parameters<
        SourcingWorkspacePort["renameSourcingChatThread"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.renameSourcingChatThread(...arguments_);
    },
    archiveSourcingChatThread: async (
      ...arguments_: Parameters<
        SourcingWorkspacePort["archiveSourcingChatThread"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.archiveSourcingChatThread(...arguments_);
    },
    restoreSourcingChatThread: async (
      ...arguments_: Parameters<
        SourcingWorkspacePort["restoreSourcingChatThread"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingWorkspace.restoreSourcingChatThread(...arguments_);
    },
    requestSourcingChatTurn: async (
      ...arguments_: Parameters<SourcingChatTurnPort["requestSourcingChatTurn"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurn.requestSourcingChatTurn(...arguments_);
    },
    stopSourcingChatTurn: async (
      ...arguments_: Parameters<SourcingChatTurnPort["stopSourcingChatTurn"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurn.stopSourcingChatTurn(...arguments_);
    },
    claimSourcingChatTurn: async (
      ...arguments_: Parameters<SourcingChatTurnPort["claimSourcingChatTurn"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurn.claimSourcingChatTurn(...arguments_);
    },
    completeSourcingChatTurn: async (
      ...arguments_: Parameters<
        SourcingChatTurnPort["completeSourcingChatTurn"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurn.completeSourcingChatTurn(...arguments_);
    },
    failSourcingChatTurn: async (
      ...arguments_: Parameters<SourcingChatTurnPort["failSourcingChatTurn"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurn.failSourcingChatTurn(...arguments_);
    },
    deadLetterSourcingChatTurn: async (
      ...arguments_: Parameters<
        SourcingChatTurnPort["deadLetterSourcingChatTurn"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurn.deadLetterSourcingChatTurn(...arguments_);
    },
    admitSourcingChatLookup: async (
      ...arguments_: Parameters<SourcingChatTurnPort["admitSourcingChatLookup"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurn.admitSourcingChatLookup(...arguments_);
    },
    recordSourcingChatTurnProgress: async (
      ...arguments_: Parameters<
        SourcingChatTurnPort["recordSourcingChatTurnProgress"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurn.recordSourcingChatTurnProgress(...arguments_);
    },
    claimSourcingChatTurnV2: async (
      ...arguments_: Parameters<
        SourcingChatTurnEnvelopeStore["claimSourcingChatTurnV2"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurnEnvelope.claimSourcingChatTurnV2(...arguments_);
    },
    completeSourcingChatTurnEnvelope: async (
      ...arguments_: Parameters<
        SourcingChatTurnEnvelopeStore["completeSourcingChatTurnEnvelope"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurnEnvelope.completeSourcingChatTurnEnvelope(
        ...arguments_,
      );
    },
    recordSourcingChatTurnSpend: async (
      ...arguments_: Parameters<
        SourcingChatTurnEnvelopeStore["recordSourcingChatTurnSpend"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurnEnvelope.recordSourcingChatTurnSpend(
        ...arguments_,
      );
    },
    recordSourcingSystemTurn: async (
      ...arguments_: Parameters<
        SourcingChatTurnEnvelopeStore["recordSourcingSystemTurn"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatTurnEnvelope.recordSourcingSystemTurn(...arguments_);
    },
    admitExaCompanyLookup: async (
      ...arguments_: Parameters<
        SourcingChatExaAdmission["admitExaCompanyLookup"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatExaAdmission.admitExaCompanyLookup(...arguments_);
    },
    recordExaCompanyLookupCooldown: async (
      ...arguments_: Parameters<
        SourcingChatExaAdmission["recordExaCompanyLookupCooldown"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingChatExaAdmission.recordExaCompanyLookupCooldown(
        ...arguments_,
      );
    },
    requestSourcingRun: async (
      ...arguments_: Parameters<SourcingRunPort["requestSourcingRun"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.requestSourcingRun(...arguments_);
    },
    findRequestedSourcingRun: async (
      ...arguments_: Parameters<
        RequestedSourcingRunLookupPort["findRequestedSourcingRun"]
      >
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.findRequestedSourcingRun(...arguments_);
    },
    stopSourcingRun: async (
      ...arguments_: Parameters<SourcingRunPort["stopSourcingRun"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.stopSourcingRun(...arguments_);
    },
    requestSourcingRunRescore: async (
      ...arguments_: Parameters<SourcingRunPort["requestSourcingRunRescore"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.requestSourcingRunRescore(...arguments_);
    },
    loadSourcingRunResultsPage: async (
      ...arguments_: Parameters<SourcingRunPort["loadSourcingRunResultsPage"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.loadSourcingRunResultsPage(...arguments_);
    },
    loadSourcingRunReviewFacets: async (
      ...arguments_: Parameters<
        SourcingReviewFacetsPort["loadSourcingRunReviewFacets"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingReviewFacets.loadSourcingRunReviewFacets(...arguments_);
    },
    loadSourcingCardProfiles: async (
      ...arguments_: Parameters<
        SourcingCardProfilesPort["loadSourcingCardProfiles"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingCardProfiles.loadSourcingCardProfiles(...arguments_);
    },
    loadSourcingDuplicateDecisionRows: async (
      ...arguments_: Parameters<
        SourcingDuplicateDecisionRowsPort["loadSourcingDuplicateDecisionRows"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingDuplicateDecisionRows.loadSourcingDuplicateDecisionRows(
        ...arguments_,
      );
    },
    loadSourcingVersionRequirementLabels: async (
      ...arguments_: Parameters<
        SourcingVersionRequirementLabelsPort["loadSourcingVersionRequirementLabels"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingVersionRequirementLabels.loadSourcingVersionRequirementLabels(
        ...arguments_,
      );
    },
    loadAgentSourcingPacks: async (
      ...arguments_: Parameters<SourcingPacksPort["loadAgentSourcingPacks"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentSourcingPacks.loadAgentSourcingPacks(...arguments_);
    },
    loadAgentSourcingResults: async (
      ...arguments_: Parameters<SourcingPacksPort["loadAgentSourcingResults"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentSourcingResults.loadAgentSourcingResults(...arguments_);
    },
    loadAgentPackSuppression: async (
      ...arguments_: Parameters<
        AgentPackSuppressionPort["loadAgentPackSuppression"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentPackSuppression.loadAgentPackSuppression(...arguments_);
    },
    loadAgentSourcingThread: async (
      ...arguments_: Parameters<
        AgentSourcingThreadPort["loadAgentSourcingThread"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentSourcingThread.loadAgentSourcingThread(...arguments_);
    },
    loadAgentSourcingFeedback: async (
      ...arguments_: Parameters<
        AgentSourcingFeedbackPort["loadAgentSourcingFeedback"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentSourcingFeedback.loadAgentSourcingFeedback(...arguments_);
    },
    loadAgentRoleBrief: async (
      ...arguments_: Parameters<AgentRoleBriefPort["loadAgentRoleBrief"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return agentRoleBrief.loadAgentRoleBrief(...arguments_);
    },
    loadSourcingStatus: async (
      ...arguments_: Parameters<SourcingStatusPort["loadSourcingStatus"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingStatus.loadSourcingStatus(...arguments_);
    },
    recordCandidateStage: async (
      ...arguments_: Parameters<CandidateStagePort["recordCandidateStage"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateStage.recordCandidateStage(...arguments_);
    },
    loadRoleCandidateStages: async (
      ...arguments_: Parameters<CandidateStagePort["loadRoleCandidateStages"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateStage.loadRoleCandidateStages(...arguments_);
    },
    loadRoleCandidates: async (
      ...arguments_: Parameters<RoleCandidatesPort["loadRoleCandidates"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleCandidates.loadRoleCandidates(...arguments_);
    },
    loadRoleCandidateDetail: async (
      ...arguments_: Parameters<RoleCandidatesPort["loadRoleCandidateDetail"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return roleCandidates.loadRoleCandidateDetail(...arguments_);
    },
    loadSourcingLabelQueue: async (
      ...arguments_: Parameters<
        SourcingLabelCalibrationPort["loadSourcingLabelQueue"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingLabelCalibration.loadSourcingLabelQueue(...arguments_);
    },
    labelSourcingSample: async (
      ...arguments_: Parameters<
        SourcingLabelCalibrationPort["labelSourcingSample"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return sourcingLabelCalibration.labelSourcingSample(...arguments_);
    },
    approveReviewedCandidate: async (
      ...arguments_: Parameters<CandidateReviewPort["approveReviewedCandidate"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateReview.approveReviewedCandidate(...arguments_);
    },
    rejectReviewedCandidate: async (
      ...arguments_: Parameters<CandidateReviewPort["rejectReviewedCandidate"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateReview.rejectReviewedCandidate(...arguments_);
    },
    loadUnfinishedCandidateReviewRuns: async (
      ...arguments_: Parameters<
        CandidateReviewPort["loadUnfinishedCandidateReviewRuns"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateReview.loadUnfinishedCandidateReviewRuns(...arguments_);
    },
    switchReviewedCandidateToApproved: async (
      ...arguments_: Parameters<
        CandidateDecisionSwitchPort["switchReviewedCandidateToApproved"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateDecisionSwitch.switchReviewedCandidateToApproved(
        ...arguments_,
      );
    },
    switchReviewedCandidateToRejected: async (
      ...arguments_: Parameters<
        CandidateDecisionSwitchPort["switchReviewedCandidateToRejected"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateDecisionSwitch.switchReviewedCandidateToRejected(
        ...arguments_,
      );
    },
    loadCandidateDecisionSwitches: async (
      ...arguments_: Parameters<
        CandidateDecisionSwitchPort["loadCandidateDecisionSwitches"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return candidateDecisionSwitch.loadCandidateDecisionSwitches(
        ...arguments_,
      );
    },
    claimSourcingRun: async (
      ...arguments_: Parameters<SourcingRunPort["claimSourcingRun"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.claimSourcingRun(...arguments_);
    },
    persistSourcingRunChunk: async (
      ...arguments_: Parameters<SourcingRunPort["persistSourcingRunChunk"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.persistSourcingRunChunk(...arguments_);
    },
    completeSourcingRun: async (
      ...arguments_: Parameters<SourcingRunPort["completeSourcingRun"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.completeSourcingRun(...arguments_);
    },
    failSourcingRun: async (
      ...arguments_: Parameters<SourcingRunPort["failSourcingRun"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.failSourcingRun(...arguments_);
    },
    deadLetterSourcingRun: async (
      ...arguments_: Parameters<SourcingRunPort["deadLetterSourcingRun"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.deadLetterSourcingRun(...arguments_);
    },
    claimSourcingScanPage: async (
      ...arguments_: Parameters<SourcingRunScanPort["claimSourcingScanPage"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.claimSourcingScanPage(...arguments_);
    },
    markSourcingScanPageDispatched: async (
      ...arguments_: Parameters<
        SourcingRunScanPort["markSourcingScanPageDispatched"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.markSourcingScanPageDispatched(...arguments_);
    },
    settleSourcingScanPage: async (
      ...arguments_: Parameters<SourcingRunScanPort["settleSourcingScanPage"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.settleSourcingScanPage(...arguments_);
    },
    deadLetterSourcingScan: async (
      ...arguments_: Parameters<SourcingRunScanPort["deadLetterSourcingScan"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.deadLetterSourcingScan(...arguments_);
    },
    admitExaRequest: async (
      ...arguments_: Parameters<SourcingExaRunStore["admitExaRequest"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingExaRun.admitExaRequest(...arguments_);
    },
    ensureGlobalProviderConnectionId: async (
      ...arguments_: Parameters<
        SourcingExaRunStore["ensureGlobalProviderConnectionId"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingExaRun.ensureGlobalProviderConnectionId(...arguments_);
    },
    persistExaSourcingRunChunk: async (
      ...arguments_: Parameters<
        SourcingExaRunStore["persistExaSourcingRunChunk"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingExaRun.persistExaSourcingRunChunk(...arguments_);
    },
    recordExaRateCooldown: async (
      ...arguments_: Parameters<SourcingExaRunStore["recordExaRateCooldown"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingExaRun.recordExaRateCooldown(...arguments_);
    },
    settleExaSourcingRunPage: async (
      ...arguments_: Parameters<SourcingExaRunStore["settleExaSourcingRunPage"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingExaRun.settleExaSourcingRunPage(...arguments_);
    },
    requestLinkedInImport: async (
      ...arguments_: Parameters<
        LinkedInImportRequestPort["requestLinkedInImport"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInImport.requestLinkedInImport(...arguments_);
    },
    loadLinkedInImports: async (
      ...arguments_: Parameters<LinkedInImportReadPort["loadLinkedInImports"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInImport.loadLinkedInImports(...arguments_);
    },
    loadLinkedInImportsByThread: async (
      ...arguments_: Parameters<
        LinkedInImportReadPort["loadLinkedInImportsByThread"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInImport.loadLinkedInImportsByThread(...arguments_);
    },
    loadLinkedInImportStatus: async (
      ...arguments_: Parameters<
        LinkedInImportReadPort["loadLinkedInImportStatus"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return linkedInImport.loadLinkedInImportStatus(...arguments_);
    },
    claimLinkedInImportRow: async (
      ...arguments_: Parameters<LinkedInImportRunPort["claimLinkedInImportRow"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return linkedInImport.claimLinkedInImportRow(...arguments_);
    },
    settleLinkedInImportRow: async (
      ...arguments_: Parameters<
        LinkedInImportRunPort["settleLinkedInImportRow"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return linkedInImport.settleLinkedInImportRow(...arguments_);
    },
    completeLinkedInImport: async (
      ...arguments_: Parameters<LinkedInImportRunPort["completeLinkedInImport"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return linkedInImport.completeLinkedInImport(...arguments_);
    },
    deadLetterLinkedInImport: async (
      ...arguments_: Parameters<
        LinkedInImportRunPort["deadLetterLinkedInImport"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return linkedInImport.deadLetterLinkedInImport(...arguments_);
    },
    claimSourcingChecklistRescore: async (
      ...arguments_: Parameters<
        SourcingChecklistRescorePort["claimSourcingChecklistRescore"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.claimSourcingChecklistRescore(...arguments_);
    },
    loadSourcingChecklistRescoreBatch: async (
      ...arguments_: Parameters<
        SourcingChecklistRescorePort["loadSourcingChecklistRescoreBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.loadSourcingChecklistRescoreBatch(...arguments_);
    },
    persistSourcingChecklistRescoreChunk: async (
      ...arguments_: Parameters<
        SourcingChecklistRescorePort["persistSourcingChecklistRescoreChunk"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.persistSourcingChecklistRescoreChunk(...arguments_);
    },
    completeSourcingChecklistRescore: async (
      ...arguments_: Parameters<
        SourcingChecklistRescorePort["completeSourcingChecklistRescore"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.completeSourcingChecklistRescore(...arguments_);
    },
    deadLetterSourcingChecklistRescore: async (
      ...arguments_: Parameters<
        SourcingChecklistRescorePort["deadLetterSourcingChecklistRescore"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRun.deadLetterSourcingChecklistRescore(...arguments_);
    },
    loadCompanyFacts: async (
      ...arguments_: Parameters<
        CompanyFactsMaintenanceStore["loadCompanyFacts"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyFacts.loadCompanyFacts(...arguments_);
    },
    reserveSnapshots: async (
      ...arguments_: Parameters<
        CompanyFactsMaintenanceStore["reserveSnapshots"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyFacts.reserveSnapshots(...arguments_);
    },
    reserveHistory: async (
      ...arguments_: Parameters<CompanyFactsMaintenanceStore["reserveHistory"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyFacts.reserveHistory(...arguments_);
    },
    recordSnapshots: async (
      ...arguments_: Parameters<CompanyFactsMaintenanceStore["recordSnapshots"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyFacts.recordSnapshots(...arguments_);
    },
    recordHistory: async (
      ...arguments_: Parameters<CompanyFactsMaintenanceStore["recordHistory"]>
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyFacts.recordHistory(...arguments_);
    },
    admitCompanyFactFetch: async (
      ...arguments_: Parameters<
        CompanyFactsMaintenanceStore["admitCompanyFactFetch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyFacts.admitCompanyFactFetch(...arguments_);
    },
    recordCompanyCreditsUsed: async (
      ...arguments_: Parameters<
        CompanyFactsMaintenanceStore["recordCompanyCreditsUsed"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return companyFacts.recordCompanyCreditsUsed(...arguments_);
    },
    beginSourcingRunEvaluation: async (
      ...arguments_: Parameters<
        SourcingRunEvaluationPort["beginSourcingRunEvaluation"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRunEvaluation.beginSourcingRunEvaluation(...arguments_);
    },
    beginSourcingJudgementBatch: async (
      ...arguments_: Parameters<
        SourcingRunEvaluationPort["beginSourcingJudgementBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRunEvaluation.beginSourcingJudgementBatch(...arguments_);
    },
    settleSourcingJudgementBatch: async (
      ...arguments_: Parameters<
        SourcingRunEvaluationPort["settleSourcingJudgementBatch"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRunEvaluation.settleSourcingJudgementBatch(...arguments_);
    },
    finalizeSourcingRunEvaluation: async (
      ...arguments_: Parameters<
        SourcingRunEvaluationPort["finalizeSourcingRunEvaluation"]
      >
    ) => {
      if (closed || options.runtime !== "worker") {
        throw new RuntimeDatabaseError();
      }
      return sourcingRunEvaluation.finalizeSourcingRunEvaluation(...arguments_);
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
    archiveRole: async (
      ...arguments_: Parameters<RoleDashboardPort["archiveRole"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleDashboard.archiveRole(...arguments_);
    },
    updateRoleSchedulingUrl: async (
      ...arguments_: Parameters<RoleDashboardPort["updateRoleSchedulingUrl"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleDashboard.updateRoleSchedulingUrl(...arguments_);
    },
    updateRoleHiringManager: async (
      ...arguments_: Parameters<RoleDashboardPort["updateRoleHiringManager"]>
    ) => {
      if (closed || options.runtime !== "web") {
        throw new RuntimeDatabaseError();
      }
      return roleDashboard.updateRoleHiringManager(...arguments_);
    },
    createCompany: async (
      ...arguments_: Parameters<CompanyCreationPort["createCompany"]>
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyCreation.createCompany(...arguments_);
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
    retryCompanyBrainGeneration: async (
      ...arguments_: Parameters<
        CompanyBrainRecoveryPort["retryCompanyBrainGeneration"]
      >
    ) => {
      if (closed || options.runtime !== "web") throw new RuntimeDatabaseError();
      return companyBrainRecovery.retryCompanyBrainGeneration(...arguments_);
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

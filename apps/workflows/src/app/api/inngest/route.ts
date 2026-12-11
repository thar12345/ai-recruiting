import { randomUUID } from "node:crypto";
import {
  createOpenAICompensationEstimator,
  unavailableCompensationEstimator,
} from "@provena/integrations/compensation/openai";
import { createEstimateCandidateCompensation } from "../../../inngest/estimate-candidate-compensation";
import { createPollLinkedInInbox } from "../../../inngest/poll-linkedin-inbox";
import { createHeyReachInboxPolling } from "../../../lib/heyreach-inbox";
import {
  createAdmitLinkedInCandidates,
  createRequestLinkedInEnrollmentStage,
} from "../../../inngest/admit-linkedin-candidates";
import { createPrepareLinkedInStage } from "../../../inngest/prepare-linkedin-stage";
import { createHeyReachStagePreparation } from "../../../lib/heyreach-stage-preparation";
import { createProcessLinkedInControls } from "../../../inngest/process-linkedin-controls";
import { createHeyReachControls } from "../../../lib/heyreach-controls";
import { createDeliverLinkedInActions } from "../../../inngest/deliver-linkedin-actions";
import { createObserveLinkedInDelivery } from "../../../inngest/observe-linkedin-delivery";
import {
  createHeyReachPositiveDelivery,
  heyReachDeliveryObservationProvider,
} from "../../../lib/heyreach-delivery";
import {
  createSendLinkedInReply,
  createSweepLinkedInReplies,
} from "../../../inngest/send-linkedin-reply";
import { createHeyReachManualReply } from "../../../lib/heyreach-manual-reply";
import {
  loadWorkflowsConfig,
  type WorkflowsConfig,
} from "@provena/config/workflows";
import type { NextRequest } from "next/server";
import { serve } from "inngest/next";
import { createHeyReachAccountHealth } from "../../../lib/heyreach-account-health";
import {
  createDatabase,
  sendingDayAuthorizationStoreFor,
  sendingReleaseStoreFor,
  providerIdempotencyFor,
  sendingWebhookRecoveryStoreFor,
  sendingSyncStoreFor,
} from "@provena/database";
import {
  createOpenAIRoleBrainExtractor,
  unavailableRoleBrainExtractor,
} from "@provena/integrations/role-brain/openai";
import {
  createOpenAIRoleBrainDiffExtractor,
  unavailableRoleBrainDiffExtractor,
} from "@provena/integrations/role-brain/openai-diff";
import {
  createOpenAICompanyBrainResearch,
  unavailableCompanyBrainResearch,
} from "@provena/integrations/company-brain/openai";
import {
  createOpenAIContextBrainComposer,
  unavailableContextBrainComposer,
} from "@provena/integrations/context-brain/openai-composition";
import {
  createOpenAIContextItemExtractor,
  unavailableContextItemExtractor,
} from "@provena/integrations/context-brain/openai-extraction";
import {
  createOpenAICampaignCopyDrafter,
  unavailableCampaignCopyDrafter,
} from "@provena/integrations/campaign-copy/openai";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import {
  createOpenAISourcingChatAgent,
  unavailableSourcingChatAgent,
} from "@provena/integrations/sourcing-chat/openai";
import {
  noAutonomousSourcingPersonaSearchHints,
  unavailableSourcingCompanyLookup,
  unavailableSourcingProfileJudge,
  type SourcingEvidenceWarningSink,
  type SourcingRunScanCompanyFactsPorts,
} from "@provena/application";
import {
  createOpenAIAutonomousSourcingFitJudge,
  unavailableAutonomousSourcingFitJudge,
} from "@provena/integrations/autonomous-sourcing/openai-fit-judge";
import {
  createOpenAIAutonomousSourcingMoveReader,
  unavailableAutonomousSourcingMoveReader,
} from "@provena/integrations/autonomous-sourcing/openai-move-reader";
import {
  createOpenAIAutonomousSourcingPersonaAgent,
  unavailableAutonomousSourcingPersonaAgent,
} from "@provena/integrations/autonomous-sourcing/openai-persona-agent";
import {
  createOpenAIAutonomousSourcingProfileJudge,
  unavailableAutonomousSourcingProfileJudge,
} from "@provena/integrations/autonomous-sourcing/openai-profile-judge";
import {
  createOpenAIAutonomousTargetCompanyAgent,
  unavailableAutonomousTargetCompanyAgent,
} from "@provena/integrations/autonomous-sourcing/openai-target-company-agent";
import {
  createOpenAIAutonomousSourcingLearningAgent,
  unavailableAutonomousSourcingLearningAgent,
} from "@provena/integrations/autonomous-sourcing/openai-learning-agent";
import {
  createOpenAIAutonomousSourcingRolePersonaWriter,
  unavailableAutonomousSourcingRolePersonaWriter,
} from "@provena/integrations/autonomous-sourcing/openai-role-persona-writer";
import {
  createOpenAIMarketNewsResearch,
  unavailableMarketNewsResearch,
} from "@provena/integrations/market-news/openai";
import { createOpenAISourcingProfileJudge } from "@provena/integrations/sourcing-judgement/openai";

import { workflowsLogger } from "../../../observability";
import { createConnectClientMailboxes } from "../../../inngest/connect-client-mailboxes";
import { createClientMailboxProviders } from "../../../lib/client-mailboxes";
import { createAcceptReply } from "../../../inngest/accept-reply";
import { createA2OutboxDispatcher } from "../../../inngest/a2-outbox-dispatcher";
import { createInngestClient } from "../../../inngest/client";
import { createClassifyReply } from "../../../inngest/classify-reply";
import { createDraftCampaignCopy } from "../../../inngest/draft-campaign-copy";
import { createRespondSourcingChat } from "../../../inngest/respond-sourcing-chat";
import { createExecuteSourcingRun } from "../../../inngest/execute-sourcing-run";
import { createExecuteSourcingScan } from "../../../inngest/execute-sourcing-scan";
import { createImportLinkedInProfiles } from "../../../inngest/import-linkedin-profiles";
import { createRescoreSourcingRun } from "../../../inngest/rescore-sourcing-run";
import { createAutonomousSourcingCompanyGrowth } from "../../../lib/autonomous-sourcing-company-growth";
import { createConfirmAutonomousSourcingTargetCompany } from "../../../inngest/confirm-autonomous-sourcing-target-company";
import { createBackfillMarketHeadcount } from "../../../inngest/backfill-market-headcount";
import { createEnqueueMarketDataRefresh } from "../../../inngest/enqueue-market-data-refresh";
import { createEnqueueMarketNewsResearch } from "../../../inngest/enqueue-market-news-research";
import { createResearchMarketNews } from "../../../inngest/research-market-news";
import { createRefreshMarketCompany } from "../../../inngest/refresh-market-company";
import { createRefreshMarketCompanyEnrichment } from "../../../inngest/refresh-market-company-enrichment";
import { createRefreshPersonProfile } from "../../../inngest/refresh-person-profile";
import { createRankRoleTargetCompanies } from "../../../inngest/rank-role-target-companies";
import { createRefreshTalentPool } from "../../../inngest/refresh-talent-pool";
import { createRunRoleTalentStudy } from "../../../inngest/run-role-talent-study";
import { createComputeTenureBaselines } from "../../../inngest/compute-tenure-baselines";
import { createDerivePersonCareerFacts } from "../../../inngest/derive-person-career-facts";
import { createProjectOutcomeEvents } from "../../../inngest/project-outcome-events";
import { createSweepTalentIntelligence } from "../../../inngest/sweep-talent-intelligence";
import { createRunMarketRefreshRequest } from "../../../inngest/run-market-refresh-request";
import { createTrackMarketCompany } from "../../../inngest/track-market-company";
import { createBuildAutonomousSourcingTargetList } from "../../../inngest/build-autonomous-sourcing-target-list";
import { createBuildContextBrain } from "../../../inngest/build-context-brain";
import { createRunAutonomousSourcingCycle } from "../../../inngest/run-autonomous-sourcing-cycle";
import { createRunAutonomousSourcingPersonaCycle } from "../../../inngest/run-autonomous-sourcing-persona-cycle";
import { createAdvanceAutonomousSourcing } from "../../../inngest/advance-autonomous-sourcing";
import { createAdvanceAutonomousSourcingPersonas } from "../../../inngest/advance-autonomous-sourcing-personas";
import { createEnrolAutonomousSourcingRoles } from "../../../inngest/enrol-autonomous-sourcing-roles";
import { createReplayAutonomousSourcingFitJudgement } from "../../../inngest/replay-autonomous-sourcing-fit-judgement";
import { createReplayAutonomousSourcingJudgement } from "../../../inngest/replay-autonomous-sourcing-judgement";
import { createUpdateAutonomousSourcingLearnings } from "../../../inngest/update-autonomous-sourcing-learnings";
import { createWriteAutonomousSourcingPersonas } from "../../../inngest/write-autonomous-sourcing-personas";
import { createEvaluateSourcingRun } from "../../../inngest/evaluate-sourcing-run";
import { createEnrichCampaignMember } from "../../../inngest/enrich-campaign-member";
import { createWorkflowCrustCapabilityDiscovery } from "../../../lib/crust-account-discovery";
import { createExaSourcingPorts } from "../../../lib/exa-sourcing-search";
import { createLinkedInProfileEnrich } from "../../../lib/linkedin-profile-enrich";
import { createEnrichPublication } from "../../../inngest/enrich-publication";
import { createExtractContextItem } from "../../../inngest/extract-context-item";
import { createGenerateRoleBrain } from "../../../inngest/generate-role-brain";
import { createGenerateRoleBrainDiff } from "../../../inngest/generate-role-brain-diff";
import { createInfrastructureCanary } from "../../../inngest/infrastructure-canary";
import {
  createLaunchCampaign,
  createReadyMailboxJoinSweep,
} from "../../../inngest/launch-campaign";
import { createOutboxDispatcher } from "../../../inngest/outbox-dispatcher";
import { createCompanyBrainOutboxDispatcher } from "../../../inngest/company-brain-outbox-dispatcher";
import { createGenerateCompanyBrain } from "../../../inngest/generate-company-brain";
import { createGenerateMessageDraft } from "../../../inngest/generate-message-draft";
import { createRefreshCompanyBrains } from "../../../inngest/refresh-company-brains";
import { createProvisionRoleSending } from "../../../inngest/provision-role-sending";
import {
  createProviderCampaignControl,
  createRenewSendingDays,
} from "../../../inngest/provider-campaign-control";
import { createStopEnrollment } from "../../../inngest/stop-enrollment";
import { createProcessWebhookInbox } from "../../../inngest/process-webhook-inbox";
import { createProcessSlackInbox } from "../../../inngest/process-slack-inbox";
import { createRedactWebhookPayloads } from "../../../inngest/redact-webhook-payloads";
import { createRedactAgentTranscripts } from "../../../inngest/redact-agent-transcripts";
import { createRedactContextItems } from "../../../inngest/redact-context-items";
import { createRedactFilteredProfileSnapshots } from "../../../inngest/redact-filtered-profile-snapshots";
import { createDrawSourcingLabelSamples } from "../../../inngest/draw-sourcing-label-samples";
import { createReconcileProvider } from "../../../inngest/reconcile-provider";
import { createReconcileSending } from "../../../inngest/reconcile-sending";
import { createReleaseSends } from "../../../inngest/release-sends";
import { createSendTriageReply } from "../../../inngest/send-triage-reply";
import { createCheckSlackChannels } from "../../../inngest/check-slack-channels";
import { createRaisePendingClientChases } from "../../../inngest/raise-pending-client-chases";
import { createInviteSlackChannelMember } from "../../../inngest/invite-slack-channel-member";
import { createPostSubmissionCard } from "../../../inngest/post-submission-card";
import { createNotifyInterestedReply } from "../../../inngest/notify-interested-reply";
import { createSetupBookingConnection } from "../../../inngest/setup-booking-connection";
import { createProcessBookingInbox } from "../../../inngest/process-booking-inbox";
import { createRaiseUnbookedCandidateTasks } from "../../../inngest/raise-unbooked-candidate-tasks";
import { createSyncBookingConnections } from "../../../inngest/sync-booking-connections";
import { createSweepGoogleCalendarSyncs } from "../../../inngest/sweep-google-calendar-syncs";
import { createSyncGoogleCalendar } from "../../../inngest/sync-google-calendar";
import { createRenewGoogleCalendarChannels } from "../../../inngest/renew-google-calendar-channels";
import { createNotifyLandingSearchRequest } from "../../../inngest/notify-landing-search-request";
import { createNotifyMeetingBooking } from "../../../inngest/notify-meeting-booking";
import { createBookingSyncRuntime } from "../../../lib/booking-sync";
import { createGoogleCalendarRuntime } from "../../../lib/google-calendar";
import { createUpdateSubmissionCard } from "../../../inngest/update-submission-card";
import { createSyncSlackThreads } from "../../../inngest/sync-slack-threads";
import { createSweepContextRequests } from "../../../inngest/sweep-context-requests";
import { createSlackSubmissionRuntime } from "../../../lib/slack-submission";
import { createSlackThreadRuntime } from "../../../lib/slack-threads";
import { createProvisionSlackChannel } from "../../../inngest/provision-slack-channel";
import {
  createInternalSlack,
  createLandingSearchSlack,
  createSlack,
} from "../../../lib/slack";
import { createInterestedReplyAlertPorts } from "../../../lib/interested-reply-alert";
import {
  createSendingInfrastructure,
  createSendingCampaign,
  createScopedSendingCampaign,
  createSendingEnrollmentControl,
  createSendingReleaseCampaign,
  instantlyTelemetry,
  sendingCampaignReadbackTelemetry,
} from "../../../lib/sending-infrastructure";
import {
  createTriageClassifierAiPort,
  createTriageMessageDrafterAiPort,
  isTriageClassifierAvailable,
} from "../../../lib/triage-classifier-ai";
import {
  createTriageReplySendPort,
  isTriageReplySendAvailable,
} from "../../../lib/triage-reply-send";
import { createEnrichmentMemberProvider } from "../../../lib/enrichment-member-provider";
import { createSourcingRunSearch } from "../../../lib/sourcing-run-search";
import { createMarketCompanyEnrichment } from "../../../lib/market-company-enrichment";
import { createPersonProfileRefreshProvider } from "../../../lib/person-profile-refresh";
import { createRoleTalentSample } from "../../../lib/role-talent-study";
import { createMarketHeadcountHistory } from "../../../lib/market-headcount-history";
import { isTalentIntelligenceProviderAvailable } from "../../../lib/talent-intelligence";
import {
  isMarketNewsAvailable,
  isMarketRefreshAvailable,
} from "../../../lib/market-refresh";
import { createSourcingCompanyFacts } from "../../../lib/sourcing-company-facts";
import { createSourcingChatResolve } from "../../../lib/sourcing-chat-resolve";
import { createSourcingChatPreview } from "../../../lib/sourcing-chat-preview";
import { createSourcingChatExplore } from "../../../lib/sourcing-chat-explore";
import { createSourcingChatFindCompanies } from "../../../lib/sourcing-chat-find-companies";
import {
  createSendingDayControlRunner,
  createSendingDayProvider,
} from "../../../lib/sending-day-control";
import { createSendingDayControlRecovery } from "../../../lib/sending-day-control-recovery";
import {
  createSendingReleaseEffectAdmission,
  type SendingReleaseEffectAdmissionStore,
} from "../../../lib/sending-release-admission";
import {
  createSendingHistoryReadRuntime,
  createSendingProviderStateReadRuntime,
  createSendingWebhookRecoveryRuntime,
} from "../../../lib/sending-history";

export const runtime = "nodejs";
// Leave persistence time after the eight-minute Company Brain research request.
export const maxDuration = 600;

import { bindScopedSendingDatabase } from "../../../lib/scoped-sending-database";
import { createScopedSendingStopRecovery } from "../../../lib/scoped-sending-stop";
import { createScopedSendingStopSweep } from "../../../inngest/scoped-sending-stop";

type Method = "GET" | "POST" | "PUT";

function unavailableResponse(): Response {
  return Response.json(
    { status: "unavailable" },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

function createHandlers(config: WorkflowsConfig) {
  const client = createInngestClient(config);
  const rawDatabase = createDatabase(config.workerDatabaseUrl, {
    campaignBodySanitizer,
    runtime: "worker",
  });
  const database = bindScopedSendingDatabase(rawDatabase, config);
  const extractor =
    config.openAiApiKey === undefined
      ? unavailableRoleBrainExtractor
      : createOpenAIRoleBrainExtractor(config.openAiApiKey);
  const diffExtractor =
    config.openAiApiKey === undefined
      ? unavailableRoleBrainDiffExtractor
      : createOpenAIRoleBrainDiffExtractor(config.openAiApiKey);
  // The extraction function runs only with MCP Connect on. Without the key every window fails
  // closed as a configuration failure, at no cost.
  const contextItemExtractor =
    config.openAiApiKey === undefined
      ? unavailableContextItemExtractor
      : createOpenAIContextItemExtractor(config.openAiApiKey);
  // The build function runs only with MCP Connect on. Without the key every call fails closed as a
  // configuration failure, at no cost.
  const contextBrainComposer =
    config.openAiApiKey === undefined
      ? unavailableContextBrainComposer
      : createOpenAIContextBrainComposer(config.openAiApiKey);
  const companyResearch =
    config.openAiApiKey === undefined
      ? unavailableCompanyBrainResearch
      : createOpenAICompanyBrainResearch(config.openAiApiKey);
  const campaignCopyDrafter =
    config.openAiApiKey === undefined
      ? unavailableCampaignCopyDrafter
      : createOpenAICampaignCopyDrafter(config.openAiApiKey);
  const sourcingChatAgent =
    config.openAiApiKey === undefined
      ? unavailableSourcingChatAgent
      : createOpenAISourcingChatAgent(config.openAiApiKey);
  const compensationEstimator =
    config.openAiApiKey === undefined
      ? unavailableCompensationEstimator
      : createOpenAICompensationEstimator(config.openAiApiKey);
  const sourcingProfileJudge =
    config.openAiApiKey === undefined
      ? unavailableSourcingProfileJudge
      : createOpenAISourcingProfileJudge(config.openAiApiKey);
  // The persona prompt ships inactive, so a cycle ends as not available at its
  // gate before this agent is ever called.
  const autonomousSourcingPersonaAgent =
    config.openAiApiKey === undefined
      ? unavailableAutonomousSourcingPersonaAgent
      : createOpenAIAutonomousSourcingPersonaAgent(config.openAiApiKey);
  // The judge prompt ships inactive, so a cycle ends as not available at its
  // gate before this judge is ever called.
  const autonomousSourcingProfileJudge =
    config.openAiApiKey === undefined
      ? unavailableAutonomousSourcingProfileJudge
      : createOpenAIAutonomousSourcingProfileJudge(config.openAiApiKey);
  // The fit judge prompt ships inactive, so a persona round ends as not available at its
  // gate before this judge is ever called.
  const autonomousSourcingFitJudge =
    config.openAiApiKey === undefined
      ? unavailableAutonomousSourcingFitJudge
      : createOpenAIAutonomousSourcingFitJudge(config.openAiApiKey);
  // The willingness prompt ships inactive, so a persona round writes a skipped read for each result
  // at its stage before this reader is ever called.
  const autonomousSourcingMoveReader =
    config.openAiApiKey === undefined
      ? unavailableAutonomousSourcingMoveReader
      : createOpenAIAutonomousSourcingMoveReader(config.openAiApiKey);
  // The target company prompt ships inactive, so a build ends as not available at
  // its begin door before this agent is ever called.
  const autonomousTargetCompanyAgent =
    config.openAiApiKey === undefined
      ? unavailableAutonomousTargetCompanyAgent
      : createOpenAIAutonomousTargetCompanyAgent(config.openAiApiKey);
  // Without the key every queued learning run ends configuration_unavailable at no
  // cost, and the Role is not queued again for six hours. A learning replay uses the
  // same agent, so without the key its learning step stops as agent unavailable.
  const autonomousSourcingLearningAgent =
    config.openAiApiKey === undefined
      ? unavailableAutonomousSourcingLearningAgent
      : createOpenAIAutonomousSourcingLearningAgent(config.openAiApiKey);
  // The persona writer prompt ships inactive and the gate off, and nothing queues a run yet, so no
  // run exists to reach this adapter. Without the key a run that does end ends
  // configuration_unavailable at no cost. The hints are none until a source of them is chosen.
  const autonomousSourcingRolePersonaWriter =
    config.openAiApiKey === undefined
      ? unavailableAutonomousSourcingRolePersonaWriter
      : createOpenAIAutonomousSourcingRolePersonaWriter(config.openAiApiKey);
  // The market news prompt ships inactive, so the daily function queues no task and no task
  // reaches this adapter until the prompt is activated.
  const marketNewsResearch =
    config.openAiApiKey === undefined
      ? unavailableMarketNewsResearch
      : createOpenAIMarketNewsResearch(config.openAiApiKey);
  const sourcingRunSearch = createSourcingRunSearch(config);
  // The size and growth of the client and of each target company and employer. Without the
  // Crustdata key every growth read fails closed and a larger company stays above the client.
  const autonomousSourcingCompanyGrowth =
    createAutonomousSourcingCompanyGrowth(config);
  const linkedInProfileEnrich = createLinkedInProfileEnrich(config);
  // The scan takes the people search and the company lookup; the chat agent
  // takes the company lookup (PRO-484).
  const exaSourcing = createExaSourcingPorts(config);
  // A degraded judge evidence pass leaves a closed code and identifiers only.
  const warnSourcingEvidence: SourcingEvidenceWarningSink = (warning) => {
    workflowsLogger.warn(
      {
        code: warning.code,
        job_id: warning.jobId,
        lookups_made: warning.lookupsMade,
      },
      "sourcing_evidence_degraded",
    );
  };
  const sourcingCompanyFactsProvider = createSourcingCompanyFacts(config);
  // S3 (PRO-302): `ensureCompanyFacts`'s own in-process admission wait needs
  // a real timer, not an Inngest step -- it runs inside one `step.run` and
  // must settle (or hit its own deadline) before that step returns.
  const sourcingCompanyFacts: SourcingRunScanCompanyFactsPorts = {
    clock: {
      now: () => new Date(),
      sleep: (milliseconds) =>
        new Promise((resolve) => setTimeout(resolve, milliseconds)),
    },
    provider: sourcingCompanyFactsProvider,
    store: {
      admitCompanyFactFetch: (...arguments_) =>
        database.admitCompanyFactFetch(...arguments_),
      loadCompanyFacts: (...arguments_) =>
        database.loadCompanyFacts(...arguments_),
      recordHistory: (...arguments_) => database.recordHistory(...arguments_),
      recordSnapshots: (...arguments_) =>
        database.recordSnapshots(...arguments_),
      reserveHistory: (...arguments_) => database.reserveHistory(...arguments_),
      reserveSnapshots: (...arguments_) =>
        database.reserveSnapshots(...arguments_),
    },
  };
  const marketHeadcountHistory = createMarketHeadcountHistory(config);
  // The monthly company enrichment pays Crustdata unattended: it needs that module's gate and the Crustdata
  // key, and without both the function claims no company and every call fails closed.
  const talentIntelligenceCrustdataAvailable =
    isTalentIntelligenceProviderAvailable(config, "crustdata");
  const marketCompanyEnrichment = createMarketCompanyEnrichment(config);
  // The profile refresh pays Crustdata unattended by the same rule: the gate and the key, or no request is claimed.
  const personProfileRefresh = createPersonProfileRefreshProvider(config);
  // The role study pays one Crustdata search per study unattended, by the same rule.
  const roleTalentSample = createRoleTalentSample(config);
  // The daily market refresh spends money unattended, so it needs its own gate on top
  // of the shared Exa key; without both, every job it queues ends unavailable.
  const marketRefreshAvailable = isMarketRefreshAvailable(config);
  // Tracking a company by name or domain spends from the talent intelligence cap unattended: it needs
  // that module's own gate and the Exa key, and without both every request it queues ends unavailable.
  const talentIntelligenceExaAvailable = isTalentIntelligenceProviderAvailable(
    config,
    "exa",
  );
  // The daily market news research spends money unattended too: the same gate and the OpenAI key.
  const marketNewsAvailable = isMarketNewsAvailable(config);
  const sourcingChatResolve = createSourcingChatResolve(config);
  const sourcingChatPreview = createSourcingChatPreview(config);
  const sourcingChatExplore = createSourcingChatExplore(config);
  const sourcingChatFindCompanies = createSourcingChatFindCompanies(config);
  const replyClassifier = createTriageClassifierAiPort(config);
  const messageDrafter = createTriageMessageDrafterAiPort(config);
  const triageReplySendAvailable = isTriageReplySendAvailable(config);
  const triageReply = createTriageReplySendPort(config, { fetchApi: fetch });
  const linkedInReply = {
    store: database,
    idempotency: providerIdempotencyFor(database),
    ...createHeyReachManualReply(config, fetch),
  };
  const clientMailboxProviders = createClientMailboxProviders(config);
  const bookingSync = createBookingSyncRuntime(config, database);
  const googleCalendar = createGoogleCalendarRuntime(config, database);
  const sendingInfrastructure = createSendingInfrastructure(config, {
    fetchApi: fetch,
    telemetry: instantlyTelemetry,
  });
  const slack = createSlack(config, { fetchApi: fetch });
  const slackSubmissions = createSlackSubmissionRuntime(
    config,
    database,
    slack,
  );
  const slackThreads = createSlackThreadRuntime(slackSubmissions, database);
  const interestedReplyAlerts = createInterestedReplyAlertPorts(
    config,
    database,
    createInternalSlack(config, { fetchApi: fetch }),
  );
  const scopedCampaign = createScopedSendingCampaign(
    config,
    { fetchApi: fetch },
    database,
  );
  const sendingCampaign =
    config.sendingScopedAcceptance === undefined
      ? createSendingCampaign(config, { fetchApi: fetch })
      : config.snd06InactiveCampaignEnabled
        ? scopedCampaign
        : null;
  const sendingEnrollmentControl = createSendingEnrollmentControl(config, {
    fetchApi: fetch,
  });
  const sendingReleaseCampaign =
    config.sendingScopedAcceptance === undefined
      ? createSendingReleaseCampaign(config, { fetchApi: fetch })
      : config.sendingReleaseEnabled
        ? scopedCampaign
        : null;
  const scopedStops =
    config.sendingScopedAcceptance === undefined
      ? null
      : createScopedSendingStopRecovery({
          grantId: config.sendingScopedAcceptance.grantId,
          database,
          provider: createSendingDayProvider(config, fetch),
        });
  const releaseAdmissionStore = database as typeof database &
    Partial<SendingReleaseEffectAdmissionStore>;
  const sendingReleaseAdmission = createSendingReleaseEffectAdmission(
    config,
    typeof releaseAdmissionStore.admitSendingReleaseEffect === "function"
      ? (releaseAdmissionStore as SendingReleaseEffectAdmissionStore)
      : null,
  );
  const crustDiscovery = createWorkflowCrustCapabilityDiscovery(config, {
    fetchApi: fetch,
  });
  const enrichment = createEnrichmentMemberProvider(config, {
    fetchApi: fetch,
  });
  const sendingDayRecovery = createSendingDayControlRecovery({
    store: {
      ...sendingDayAuthorizationStoreFor(database),
      listSendingDayControlRecovery: database.listSendingDayControlRecovery,
      loadSendingDayControlRecovery: database.loadSendingDayControlRecovery,
    },
    provider: createSendingDayProvider(config, fetch),
    sanitizer: campaignBodySanitizer,
  });
  const sendingDayControl = createSendingDayControlRunner({
    config,
    fetchApi: fetch,
    sanitizer: campaignBodySanitizer,
    store: sendingDayAuthorizationStoreFor(database),
    releaseAdmission: sendingReleaseAdmission,
    recovery: sendingDayRecovery,
    ...(config.sendingScopedAcceptance === undefined
      ? {}
      : { scopedStore: database, provider: scopedCampaign }),
  });
  const sendingWebhookRecovery = createSendingWebhookRecoveryRuntime(
    config,
    fetch,
  );
  const sendingHistory = createSendingHistoryReadRuntime(config, {
    evidence: database,
    facts: database,
    fetchApi: fetch,
    inboundPorts: {
      alerts: database,
      identity: { findEnrollment: database.findSendingEnrollment },
      replies: database,
      store: {
        recordInboundObservation: database.recordInboundObservation,
        recordReplyContent: database.recordReplyContent,
        recordUnattributedInbound: database.recordUnattributedInbound,
      },
    },
    mailStore: database,
    provisional: database,
  });
  const sendingProviderState = createSendingProviderStateReadRuntime(
    config,
    fetch,
  );
  // Null provider unless HEYREACH_DELIVERY_ENABLED, key and workspace are all
  // set; both workers then return `disabled` without claiming anything.
  const linkedInDelivery = createHeyReachPositiveDelivery(config, fetch);
  return {
    database,
    // Handed back so a test can read which adapters were composed.
    exaSourcing,
    handlers: serve({
      client,
      functions: [
        createInfrastructureCanary(client),
        createOutboxDispatcher(client, database),
        createA2OutboxDispatcher(client, database),
        createGenerateRoleBrain(client, database, extractor),
        createGenerateRoleBrainDiff(client, database, diffExtractor),
        createCompanyBrainOutboxDispatcher(client, database),
        createGenerateCompanyBrain(client, database, companyResearch, {
          admission: database,
          doors: database,
          growth: autonomousSourcingCompanyGrowth,
          lookup: exaSourcing.companyLookup,
        }),
        createRefreshCompanyBrains(client, database),
        createEnrichCampaignMember(client, database, enrichment),
        createEnrichPublication(client, database, crustDiscovery),
        createAdmitLinkedInCandidates(client, database),
        createRequestLinkedInEnrollmentStage(client, database),
        createPrepareLinkedInStage(client, {
          repository: database,
          idempotency: providerIdempotencyFor(database),
          ...createHeyReachStagePreparation(config, fetch),
        }),
        createProcessLinkedInControls(client, {
          store: database,
          ...createHeyReachControls(config, fetch),
        }),
        createDeliverLinkedInActions(client, {
          store: database,
          idempotency: providerIdempotencyFor(database),
          ...linkedInDelivery,
        }),
        createObserveLinkedInDelivery(client, {
          store: database,
          provider: heyReachDeliveryObservationProvider(linkedInDelivery),
          workspaceId: linkedInDelivery.workspaceId,
        }),
        createPollLinkedInInbox(client, {
          store: database,
          ...createHeyReachInboxPolling(config, fetch),
        }),
        createSendLinkedInReply(client, linkedInReply),
        createSweepLinkedInReplies(client, linkedInReply),
        createReconcileProvider(
          client,
          database,
          sendingInfrastructure,
          undefined,
          crustDiscovery,
          {
            observeSendingOnly: config.sendingScopedAcceptance !== undefined,
            linkedInHealth: {
              repository: database,
              ...createHeyReachAccountHealth(config, fetch),
            },
          },
        ),
        createReconcileSending(
          client,
          database,
          sendingHistory?.processors ?? null,
          database,
          database,
          sendingEnrollmentControl,
          undefined,
          sendingWebhookRecovery,
          {
            alerts: database,
            idempotency: providerIdempotencyFor(database),
            store: sendingWebhookRecoveryStoreFor(database),
          },
          { provider: sendingProviderState, store: database },
          sendingReleaseAdmission,
          sendingDayRecovery,
          typeof database.listPendingSendingDayCommands === "function"
            ? {
                store: {
                  listPendingSendingDayCommands:
                    database.listPendingSendingDayCommands,
                },
                runner: sendingDayControl,
              }
            : null,
          {
            config,
            replySend: {
              available: triageReplySendAvailable,
              idempotency: providerIdempotencyFor(database),
              reply: triageReply,
              store: database,
            },
            store: database,
          },
          database,
        ),
        createProvisionRoleSending(
          client,
          database,
          config.sendingScopedAcceptance === undefined
            ? sendingInfrastructure
            : null,
        ),
        createLaunchCampaign(
          client,
          database,
          sendingCampaign,
          campaignBodySanitizer,
          undefined,
          sendingReleaseAdmission,
          sendingCampaignReadbackTelemetry,
        ),
        createReadyMailboxJoinSweep(client, database),
        createReleaseSends(
          client,
          sendingReleaseStoreFor(database),
          sendingReleaseCampaign,
          undefined,
          sendingReleaseAdmission,
        ),
        createStopEnrollment(
          client,
          database,
          sendingEnrollmentControl,
          undefined,
          sendingReleaseAdmission,
        ),
        createProcessWebhookInbox(client, database),
        createProcessSlackInbox(
          client,
          database,
          undefined,
          undefined,
          slackThreads,
        ),
        createRedactWebhookPayloads(client, database),
        createRedactAgentTranscripts(client, database),
        createRedactContextItems(client, database),
        createConnectClientMailboxes(
          client,
          database,
          clientMailboxProviders.oauth,
          clientMailboxProviders.disconnect,
          {
            store: sendingSyncStoreFor(database),
            provider: sendingInfrastructure,
            alerts: database,
            idempotency: providerIdempotencyFor(database),
            telemetry: {
              record: (name, fields) => workflowsLogger.info(fields, name),
            },
          },
          clientMailboxProviders.available,
        ),
        createRedactFilteredProfileSnapshots(client, database),
        createDrawSourcingLabelSamples(client, database),
        createProviderCampaignControl(client, sendingDayControl),
        createRenewSendingDays(client, sendingDayControl),
        createScopedSendingStopSweep(client, scopedStops),
        createDraftCampaignCopy(
          client,
          database,
          campaignCopyDrafter,
          campaignBodySanitizer,
        ),
        createRespondSourcingChat(client, database, sourcingChatAgent, {
          companyFacts: sourcingCompanyFacts,
          companyLookup: exaSourcing.companyLookup,
          explore: sourcingChatExplore,
          findCompanies: sourcingChatFindCompanies,
          preview: sourcingChatPreview,
          resolve: sourcingChatResolve,
        }),
        createExecuteSourcingRun(client, database, sourcingRunSearch),
        createExecuteSourcingScan(
          client,
          database,
          sourcingRunSearch,
          sourcingCompanyFacts,
          {
            companyLookup: exaSourcing.companyLookup,
            search: exaSourcing.peopleSearch,
            store: database,
            warn: warnSourcingEvidence,
          },
        ),
        createImportLinkedInProfiles(
          client,
          database,
          linkedInProfileEnrich,
          sourcingCompanyFacts,
        ),
        createEvaluateSourcingRun(
          client,
          database,
          sourcingProfileJudge,
          sourcingCompanyFacts.store,
          warnSourcingEvidence,
        ),
        createRescoreSourcingRun(client, database, sourcingCompanyFacts),
        createRunAutonomousSourcingCycle(
          client,
          database,
          exaSourcing.companyLookup,
          autonomousSourcingPersonaAgent,
          exaSourcing.peopleSearch,
          autonomousSourcingProfileJudge,
          autonomousSourcingCompanyGrowth,
        ),
        createRunAutonomousSourcingPersonaCycle(
          client,
          database,
          exaSourcing.companyLookup,
          exaSourcing.peopleSearch,
          autonomousSourcingCompanyGrowth,
          config.autonomousSourcingRolePersonasEnabled,
          autonomousSourcingFitJudge,
          autonomousSourcingMoveReader,
          database,
        ),
        createConfirmAutonomousSourcingTargetCompany(
          client,
          database,
          exaSourcing.companyLookup,
        ),
        createBuildAutonomousSourcingTargetList(
          client,
          database,
          autonomousTargetCompanyAgent,
          exaSourcing.companyLookup,
        ),
        createBackfillMarketHeadcount(client, database, marketHeadcountHistory),
        createRefreshMarketCompanyEnrichment(
          client,
          database,
          marketCompanyEnrichment,
          talentIntelligenceCrustdataAvailable,
        ),
        createRefreshPersonProfile(
          client,
          database,
          personProfileRefresh,
          talentIntelligenceCrustdataAvailable,
        ),
        createRunRoleTalentStudy(
          client,
          database,
          roleTalentSample,
          talentIntelligenceCrustdataAvailable,
        ),
        createDerivePersonCareerFacts(client, database),
        createComputeTenureBaselines(client, database),
        createProjectOutcomeEvents(client, database),
        createRankRoleTargetCompanies(client, database),
        createRefreshTalentPool(client, database),
        createSweepTalentIntelligence(client, database),
        createEnqueueMarketDataRefresh(
          client,
          database,
          marketRefreshAvailable,
        ),
        createRefreshMarketCompany(
          client,
          database,
          marketRefreshAvailable
            ? exaSourcing.companyLookup
            : unavailableSourcingCompanyLookup,
          marketRefreshAvailable,
        ),
        createTrackMarketCompany(
          client,
          database,
          talentIntelligenceExaAvailable
            ? exaSourcing.companyLookup
            : unavailableSourcingCompanyLookup,
          talentIntelligenceExaAvailable,
        ),
        createRunMarketRefreshRequest(client, database, {
          newsAvailable: marketNewsAvailable,
          refreshAvailable: marketRefreshAvailable,
        }),
        createEnqueueMarketNewsResearch(client, database, marketNewsAvailable),
        createResearchMarketNews(
          client,
          database,
          marketNewsResearch,
          marketNewsAvailable
            ? exaSourcing.companyLookup
            : unavailableSourcingCompanyLookup,
          marketNewsAvailable,
        ),
        createAdvanceAutonomousSourcing(client, database),
        createAdvanceAutonomousSourcingPersonas(
          client,
          database,
          config.autonomousSourcingRolePersonasEnabled,
        ),
        createEnrolAutonomousSourcingRoles(
          client,
          database,
          config.autonomousSourcingRolePersonasEnabled,
        ),
        createUpdateAutonomousSourcingLearnings(
          client,
          database,
          autonomousSourcingLearningAgent,
        ),
        createWriteAutonomousSourcingPersonas(
          client,
          database,
          autonomousSourcingRolePersonaWriter,
          noAutonomousSourcingPersonaSearchHints,
          config.autonomousSourcingRolePersonasEnabled,
        ),
        createReplayAutonomousSourcingJudgement(
          client,
          database,
          autonomousSourcingProfileJudge,
          autonomousSourcingLearningAgent,
        ),
        createReplayAutonomousSourcingFitJudgement(
          client,
          database,
          autonomousSourcingFitJudge,
        ),
        createAcceptReply(
          client,
          database,
          isTriageClassifierAvailable(config),
        ),
        createClassifyReply(client, database, replyClassifier),
        createEstimateCandidateCompensation(
          client,
          database,
          compensationEstimator,
        ),
        createGenerateMessageDraft(client, database, messageDrafter),
        createSendTriageReply(client, {
          available: triageReplySendAvailable,
          ports: {
            idempotency: providerIdempotencyFor(database),
            reply: triageReply,
            store: database,
          },
        }),
        createPostSubmissionCard(client, slackSubmissions),
        createNotifyInterestedReply(client, interestedReplyAlerts),
        createUpdateSubmissionCard(client, slackSubmissions, slackThreads),
        createSyncSlackThreads(client, slackThreads),
        createProvisionSlackChannel(client, database, slack, {
          now: () => new Date(),
          coreMemberUserIds: config.slackCoreMemberUserIds ?? [],
        }),
        createInviteSlackChannelMember(client, database, slack),
        createCheckSlackChannels(client, database, slack),
        createRaisePendingClientChases(
          client,
          database,
          config.slackClientApprovalEnabled === true,
        ),
        createExtractContextItem(
          client,
          database,
          contextItemExtractor,
          config.mcpConnect !== undefined,
        ),
        createBuildContextBrain(
          client,
          database,
          contextBrainComposer,
          config.mcpConnect !== undefined,
        ),
        createSweepContextRequests(
          client,
          database,
          config.mcpConnect !== undefined,
        ),
        createSetupBookingConnection(client, bookingSync),
        createProcessBookingInbox(client, database),
        createSyncBookingConnections(client, bookingSync, database),
        createSyncGoogleCalendar(client, googleCalendar),
        createSweepGoogleCalendarSyncs(client, googleCalendar),
        createRenewGoogleCalendarChannels(client, googleCalendar),
        createNotifyMeetingBooking(client, {
          store: database,
          slack,
          channelId: config.slackBookingAlertChannelId ?? null,
          appOrigin: config.appOrigin,
          claimToken: randomUUID,
        }),
        createNotifyLandingSearchRequest(client, {
          store: database,
          slack: createLandingSearchSlack(config, { fetchApi: fetch }),
          channelId:
            config.slackBotToken === undefined
              ? null
              : (config.slackSearchRequestChannelId ?? null),
          claimToken: randomUUID,
        }),
        createRaiseUnbookedCandidateTasks(client, database),
      ],
    }),
  };
}

async function handle(
  method: Method,
  request: NextRequest,
  context: unknown,
): Promise<Response> {
  let config: WorkflowsConfig;
  try {
    config = loadWorkflowsConfig();
  } catch {
    return unavailableResponse();
  }

  const { database, handlers } = createHandlers(config);
  try {
    return await handlers[method](request, context);
  } finally {
    await database.close().catch(() => undefined);
  }
}

export function GET(request: NextRequest, context: unknown): Promise<Response> {
  return handle("GET", request, context);
}

export function POST(
  request: NextRequest,
  context: unknown,
): Promise<Response> {
  return handle("POST", request, context);
}

export function PUT(request: NextRequest, context: unknown): Promise<Response> {
  return handle("PUT", request, context);
}

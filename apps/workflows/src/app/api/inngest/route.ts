import {
  loadWorkflowsConfig,
  type WorkflowsConfig,
} from "@provena/config/workflows";
import type { NextRequest } from "next/server";
import { serve } from "inngest/next";
import {
  createDatabase,
  sendingDayAuthorizationStoreFor,
  sendingReleaseStoreFor,
  providerIdempotencyFor,
  sendingWebhookRecoveryStoreFor,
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
  createOpenAICampaignCopyDrafter,
  unavailableCampaignCopyDrafter,
} from "@provena/integrations/campaign-copy/openai";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import { createCrustStrategyPoolProbe } from "@provena/integrations/crust";

import { createA2OutboxDispatcher } from "../../../inngest/a2-outbox-dispatcher";
import { createA4StrategyOutboxDispatcher } from "../../../inngest/a4-strategy-outbox-dispatcher";
import { createA5SourcingOutboxDispatcher } from "../../../inngest/a5-sourcing-outbox-dispatcher";
import { createRecoverA5Sourcing } from "../../../inngest/a5-sourcing-recovery";
import { createInngestClient } from "../../../inngest/client";
import { createDraftCampaignCopy } from "../../../inngest/draft-campaign-copy";
import { createEnrichCampaignMember } from "../../../inngest/enrich-campaign-member";
import { createWorkflowCrustCapabilityDiscovery } from "../../../lib/crust-account-discovery";
import { createEnrichPublication } from "../../../inngest/enrich-publication";
import { createExecuteSourcingRun } from "../../../inngest/execute-sourcing-run";
import { createExecuteCandidateImport } from "../../../inngest/execute-candidate-import";
import { createIngestCompanyEvents } from "../../../inngest/ingest-company-events";
import { createCompanyEventsFeedProvider } from "../../../lib/company-events-feed";
import { createEmployerFactsProvider } from "../../../lib/employer-facts";
import { createSourcingSignalProbeProvider } from "../../../lib/sourcing-signal-probe";
import {
  createCompanyCohortPersonPoolProbeProvider,
  createCompanyCohortSearchProvider,
} from "../../../lib/company-cohort";
import { createSourcingPersonEnrichProvider } from "../../../lib/sourcing-person-enrich";
import { createEnrichSourcingTopK } from "../../../inngest/enrich-sourcing-top-k";
import { createRecoverSourcingEnrichment } from "../../../inngest/sourcing-enrichment-recovery";
import { createRecoverSourcingEmployerFacts } from "../../../inngest/sourcing-employer-facts-recovery";
import { createEvaluateSourcingResult } from "../../../inngest/evaluate-sourcing-result";
import { createGenerateStrategyExpansion } from "../../../inngest/generate-strategy-expansion";
import { createGenerateStrategyFeedbackReview } from "../../../inngest/generate-strategy-feedback-review";
import { createGenerateRoleBrain } from "../../../inngest/generate-role-brain";
import { createGenerateRoleBrainDiff } from "../../../inngest/generate-role-brain-diff";
import { createGenerateStrategy } from "../../../inngest/generate-strategy";
import { createInfrastructureCanary } from "../../../inngest/infrastructure-canary";
import {
  createLaunchCampaign,
  createReadyMailboxJoinSweep,
} from "../../../inngest/launch-campaign";
import { createOutboxDispatcher } from "../../../inngest/outbox-dispatcher";
import { createCompanyBrainOutboxDispatcher } from "../../../inngest/company-brain-outbox-dispatcher";
import { createGenerateCompanyBrain } from "../../../inngest/generate-company-brain";
import { createRefreshCompanyBrains } from "../../../inngest/refresh-company-brains";
import { createProvisionRoleSending } from "../../../inngest/provision-role-sending";
import {
  createProviderCampaignControl,
  createRenewSendingDays,
} from "../../../inngest/provider-campaign-control";
import { createStopEnrollment } from "../../../inngest/stop-enrollment";
import { createProcessWebhookInbox } from "../../../inngest/process-webhook-inbox";
import { createRedactWebhookPayloads } from "../../../inngest/redact-webhook-payloads";
import { createReconcileProvider } from "../../../inngest/reconcile-provider";
import { createReconcileSending } from "../../../inngest/reconcile-sending";
import { createReleaseSends } from "../../../inngest/release-sends";
import { createRespondToStrategyMessage } from "../../../inngest/respond-to-strategy-message";
import {
  createSendingInfrastructure,
  createSendingCampaign,
  createSendingEnrollmentControl,
  createSendingReleaseCampaign,
  instantlyTelemetry,
  sendingCampaignReadbackTelemetry,
} from "../../../lib/sending-infrastructure";
import { createStrategyAiPorts } from "../../../lib/strategy-ai";
import { createEnrichmentMemberProvider } from "../../../lib/enrichment-member-provider";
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
import { createSourcingProfessionalSearchProvider } from "../../../lib/sourcing-professional-search";
import { createCandidateImportLookupProvider } from "../../../lib/candidate-import-lookup";
import { createSourcingAiPorts } from "../../../lib/sourcing-ai";
import { createStrategyExpansionAiPort } from "../../../lib/strategy-expansion-ai";
import { createStrategyFeedbackReviewAiPort } from "../../../lib/strategy-feedback-review-ai";

export const runtime = "nodejs";
export const maxDuration = 300;

type Method = "GET" | "POST" | "PUT";

function unavailableResponse(): Response {
  return Response.json(
    { status: "unavailable" },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

function createHandlers(config: WorkflowsConfig) {
  const client = createInngestClient(config);
  const database = createDatabase(config.workerDatabaseUrl, {
    campaignBodySanitizer,
    runtime: "worker",
  });
  const extractor =
    config.openAiApiKey === undefined
      ? unavailableRoleBrainExtractor
      : createOpenAIRoleBrainExtractor(config.openAiApiKey);
  const diffExtractor =
    config.openAiApiKey === undefined
      ? unavailableRoleBrainDiffExtractor
      : createOpenAIRoleBrainDiffExtractor(config.openAiApiKey);
  const companyResearch =
    config.openAiApiKey === undefined
      ? unavailableCompanyBrainResearch
      : createOpenAICompanyBrainResearch(config.openAiApiKey);
  const campaignCopyDrafter =
    config.openAiApiKey === undefined
      ? unavailableCampaignCopyDrafter
      : createOpenAICampaignCopyDrafter(config.openAiApiKey);
  const sendingInfrastructure = createSendingInfrastructure(config, {
    fetchApi: fetch,
    telemetry: instantlyTelemetry,
  });
  const sendingCampaign = createSendingCampaign(config, { fetchApi: fetch });
  const sendingEnrollmentControl = createSendingEnrollmentControl(config, {
    fetchApi: fetch,
  });
  const sendingReleaseCampaign = createSendingReleaseCampaign(config, {
    fetchApi: fetch,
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
  const strategyAi = createStrategyAiPorts(config);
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
  const sourcingSearch = createSourcingProfessionalSearchProvider(config, {
    fetchApi: fetch,
  });
  const candidateImportLookup = createCandidateImportLookupProvider(config, {
    fetchApi: fetch,
  });
  const employerFacts = createEmployerFactsProvider(config, {
    fetchApi: fetch,
  });
  const sourcingSignalProbes = createSourcingSignalProbeProvider(config, {
    fetchApi: fetch,
  });
  const companyCohortSearch = createCompanyCohortSearchProvider(config, {
    fetchApi: fetch,
  });
  const sourcingPersonEnrich = createSourcingPersonEnrichProvider(config, {
    fetchApi: fetch,
  });
  const companyEventsFeed = createCompanyEventsFeedProvider(config, {
    fetchApi: fetch,
  });
  const sourcingAi = createSourcingAiPorts(config);
  const strategyExpansionAi = createStrategyExpansionAiPort(config);
  const strategyFeedbackReviewAi = createStrategyFeedbackReviewAiPort(config);
  return {
    database,
    handlers: serve({
      client,
      functions: [
        createInfrastructureCanary(client),
        createOutboxDispatcher(client, database),
        createA2OutboxDispatcher(client, database),
        createA4StrategyOutboxDispatcher(client, database),
        createA5SourcingOutboxDispatcher(client, database),
        createGenerateRoleBrain(client, database, extractor),
        createGenerateRoleBrainDiff(client, database, diffExtractor),
        createCompanyBrainOutboxDispatcher(client, database),
        createGenerateCompanyBrain(client, database, companyResearch),
        createGenerateStrategy(
          client,
          database,
          strategyAi.generator,
          undefined,
          config.a4StrategyPoolProbeEnabled && config.crustDataApiKey
            ? {
                provider: createCrustStrategyPoolProbe({
                  apiKey: config.crustDataApiKey,
                  fetchApi: fetch,
                }),
                store: database,
              }
            : null,
        ),
        createRespondToStrategyMessage(client, database, strategyAi.agent),
        createRefreshCompanyBrains(client, database),
        createEnrichCampaignMember(client, database, enrichment),
        createEnrichPublication(client, database, crustDiscovery),
        createExecuteSourcingRun(
          client,
          database,
          sourcingSearch,
          undefined,
          employerFacts === null
            ? null
            : { provider: employerFacts, store: database },
          sourcingSignalProbes === null
            ? null
            : { provider: sourcingSignalProbes, store: database },
          companyCohortSearch === null
            ? null
            : {
                personPoolProbe: createCompanyCohortPersonPoolProbeProvider(
                  config,
                  { fetchApi: fetch },
                ),
                provider: companyCohortSearch,
                store: database,
              },
        ),
        createEnrichSourcingTopK(
          client,
          database,
          sourcingPersonEnrich === null
            ? null
            : {
                includeDevPlatform: config.a5GithubEnrichEnabled,
                provider: sourcingPersonEnrich,
              },
        ),
        createRecoverSourcingEnrichment(client, database),
        createRecoverSourcingEmployerFacts(
          client,
          database,
          employerFacts === null
            ? null
            : { provider: employerFacts, store: database },
        ),
        createIngestCompanyEvents(client, database, companyEventsFeed),
        createExecuteCandidateImport(client, database, candidateImportLookup),
        createEvaluateSourcingResult(client, database, sourcingAi.scorer),
        createGenerateStrategyExpansion(client, database, strategyExpansionAi),
        createGenerateStrategyFeedbackReview(
          client,
          database,
          strategyFeedbackReviewAi,
        ),
        createRecoverA5Sourcing(client, database),
        createReconcileProvider(
          client,
          database,
          sendingInfrastructure,
          undefined,
          crustDiscovery,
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
        ),
        createProvisionRoleSending(client, database, sendingInfrastructure),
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
        createRedactWebhookPayloads(client, database),
        createProviderCampaignControl(client, sendingDayControl),
        createRenewSendingDays(client, sendingDayControl),
        createDraftCampaignCopy(
          client,
          database,
          campaignCopyDrafter,
          campaignBodySanitizer,
        ),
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

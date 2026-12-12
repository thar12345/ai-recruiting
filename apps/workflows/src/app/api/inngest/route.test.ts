// @vitest-environment node

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import {
  createHeyReachInbox,
  createHeyReachReplySender,
} from "@provena/integrations/heyreach/inbox";
import { createHeyReachCampaigns } from "@provena/integrations/heyreach/campaigns";
import { createHeyReachDelivery } from "@provena/integrations/heyreach/delivery";

import { loadWorkflowsConfig } from "@provena/config/workflows";
import { createDatabase } from "@provena/database";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import { createOpenAICompanyBrainResearch } from "@provena/integrations/company-brain/openai";
import {
  createOpenAIContextBrainComposer,
  unavailableContextBrainComposer,
} from "@provena/integrations/context-brain/openai-composition";
import {
  createOpenAIContextItemExtractor,
  unavailableContextItemExtractor,
} from "@provena/integrations/context-brain/openai-extraction";
import { unavailableSourcingCompanyLookup } from "@provena/application";
import {
  unavailableCrustPersonProfileRefresh,
  unavailableRoleTalentSample,
  unavailableMarketCompanyEnrichment,
  unavailableMarketHeadcountHistory,
} from "@provena/integrations/crust";
import { unavailableMarketNewsResearch } from "@provena/integrations/market-news/openai";
import { createOpenAIRoleBrainExtractor } from "@provena/integrations/role-brain/openai";
import { createOpenAIRoleBrainDiffExtractor } from "@provena/integrations/role-brain/openai-diff";
import {
  createOpenAIAutonomousSourcingPersonaAgent,
  unavailableAutonomousSourcingPersonaAgent,
} from "@provena/integrations/autonomous-sourcing/openai-persona-agent";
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
  createOpenAIAutonomousSourcingFitJudge,
  unavailableAutonomousSourcingFitJudge,
} from "@provena/integrations/autonomous-sourcing/openai-fit-judge";
import {
  createOpenAIAutonomousSourcingMoveReader,
  unavailableAutonomousSourcingMoveReader,
} from "@provena/integrations/autonomous-sourcing/openai-move-reader";
import {
  createOpenAIAutonomousSourcingProfileJudge,
  unavailableAutonomousSourcingProfileJudge,
} from "@provena/integrations/autonomous-sourcing/openai-profile-judge";
import { createOpenAISourcingChatAgent } from "@provena/integrations/sourcing-chat/openai";
import { createOpenAIMessageDrafter } from "@provena/integrations/triage/openai-message-drafter";
import { createOpenAIReplyClassifier } from "@provena/integrations/triage/openai-reply-classifier";
import { createOpenAICompensationEstimator } from "@provena/integrations/compensation/openai";

vi.mock("server-only", () => ({}));
vi.mock("@provena/integrations/compensation/openai", () => ({
  createOpenAICompensationEstimator: vi.fn(() => ({ estimate: vi.fn() })),
  unavailableCompensationEstimator: { estimate: vi.fn() },
}));
vi.mock("@provena/integrations/heyreach/inbox", () => ({
  createHeyReachInbox: vi.fn(() => ({})),
  createHeyReachReplySender: vi.fn(() => ({ sendMessage: vi.fn() })),
}));
vi.mock("@provena/integrations/heyreach/campaigns", () => ({
  createHeyReachCampaigns: vi.fn(() => ({})),
}));
vi.mock("@provena/integrations/heyreach/delivery", () => ({
  createHeyReachDelivery: vi.fn(() => ({
    addLead: vi.fn(),
    startCampaign: vi.fn(),
    stopLead: vi.fn(),
    pauseCampaign: vi.fn(),
    readCampaign: vi.fn(),
    readListLead: vi.fn(),
    readCampaignLeadPage: vi.fn(),
  })),
}));

vi.mock("@provena/config/workflows", () => ({
  loadWorkflowsConfig: vi.fn(() =>
    Object.freeze({
      appEnv: "local",
      snd06InactiveCampaignEnabled: false,
      sendingReleaseEnabled: false,
      triageClassifierEnabled: false,
      triageReplySendEnabled: false,
      autonomousSourcingRolePersonasEnabled: false,
      heyReachInboxEnabled: false,
      marketRefreshEnabled: false,
      talentIntelligenceEnabled: false,
      heyReachControlsEnabled: false,
      heyReachDeliveryEnabled: false,
      heyReachManualReplyEnabled: false,
      appOrigin: "http://127.0.0.1:3000",
      appVersion: "local-development",
      healthcheckToken: "fake-local-only",
      inngestBaseUrl: "http://127.0.0.1:8288",
      inngestDev: true,
      inngestEventKey: "fake-local-only",
      inngestSigningKey: "fake-local-only",
      internalServiceToken: "fake-local-only-internal-token",
      logLevel: "debug",
      otelServiceName: "provena-workflows",
      workerDatabaseUrl:
        "postgresql://provena_worker_login:fake-local-only@127.0.0.1:54322/postgres?sslmode=disable",
    }),
  ),
}));

vi.mock("@provena/database", () => ({
  providerIdempotencyFor: vi.fn(),
  provisioningStoreFor: vi.fn(),
  sendingDayAuthorizationStoreFor: vi.fn((store) => store),
  sendingDayAuthorizationPortsFor: vi.fn(() => ({ controls: {} })),
  sendingSyncStoreFor: vi.fn(),
  sendingReleaseStoreFor: vi.fn(() => ({})),
  sendingWebhookRecoveryStoreFor: vi.fn(() => ({})),
  createDatabase: vi.fn(() => ({
    claimSendingDayControl: vi.fn(),
    recheckSendingDayControl: vi.fn(),
    settleSendingDayControl: vi.fn(),
    readSendingDayControlSettlement: vi.fn(),
    listSendingDayControlRecovery: vi.fn(),
    loadSendingDayControlRecovery: vi.fn(),
    claim: vi.fn(),
    claimCampaignCopyDraft: vi.fn(),
    admitExaCompanyLookup: vi.fn(),
    recordExaCompanyLookupCooldown: vi.fn(),
    claimAutonomousSourcingCycle: vi.fn(),
    beginAutonomousSourcingTargetLookup: vi.fn(),
    recordAutonomousSourcingTargetLookup: vi.fn(),
    releaseAutonomousSourcingCycle: vi.fn(),
    finalizeAutonomousSourcingCycle: vi.fn(),
    failAutonomousSourcingCycle: vi.fn(),
    deadLetterAutonomousSourcingCycle: vi.fn(),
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
    claimAutonomousSourcingTargetListBuild: vi.fn(),
    beginAutonomousSourcingTargetListResearch: vi.fn(),
    noteAutonomousSourcingTargetListAnswer: vi.fn(),
    recordAutonomousSourcingTargetListProposals: vi.fn(),
    beginAutonomousSourcingProposalLookup: vi.fn(),
    releaseAutonomousSourcingTargetListBuild: vi.fn(),
    completeAutonomousSourcingTargetListBuild: vi.fn(),
    failAutonomousSourcingTargetListBuild: vi.fn(),
    deadLetterAutonomousSourcingTargetListBuild: vi.fn(),
    enqueueDueAutonomousSourcingLearningRuns: vi.fn(),
    claimAutonomousSourcingLearningRun: vi.fn(),
    beginAutonomousSourcingLearningAttempt: vi.fn(),
    recordAutonomousSourcingLearningAttempt: vi.fn(),
    completeAutonomousSourcingLearningRun: vi.fn(),
    failAutonomousSourcingLearningRun: vi.fn(),
    deadLetterAutonomousSourcingLearningRun: vi.fn(),
    requestAutonomousSourcingPersonaWriting: vi.fn(),
    claimAutonomousSourcingPersonaWriting: vi.fn(),
    beginAutonomousSourcingPersonaWritingAttempt: vi.fn(),
    recordAutonomousSourcingPersonaWritingAttempt: vi.fn(),
    completeAutonomousSourcingPersonaWriting: vi.fn(),
    failAutonomousSourcingPersonaWriting: vi.fn(),
    deadLetterAutonomousSourcingPersonaWriting: vi.fn(),
    applyAutonomousSourcingRolePersonaUpkeep: vi.fn(),
    loadAutonomousSourcingPersonaRunFeedback: vi.fn(),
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
    loadAutonomousSourcingCyclePanel: vi.fn(),
    listAutonomousSourcingRolesToEnrol: vi.fn(),
    listAutonomousSourcingPersonaRolesToAdvance: vi.fn(),
    advanceAutonomousSourcingPersonaRole: vi.fn(),
    openNextAutonomousSourcingPersonaCycle: vi.fn(),
    enrolAutonomousSourcingRole: vi.fn(),
    listAutonomousSourcingRoleStartsToOpen: vi.fn(),
    recordAutonomousSourcingRoleStartAttempt: vi.fn(),
    loadAutonomousSourcingBriefInputs: vi.fn(),
    saveAutonomousSourcingBriefSnapshot: vi.fn(),
    readAutonomousSourcingBriefSnapshot: vi.fn(),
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
    beginAutonomousJudgeReplayLearning: vi.fn(),
    recordAutonomousJudgeReplayLearningAttempt: vi.fn(),
    completeAutonomousJudgeReplayLearning: vi.fn(),
    beginAutonomousJudgeReplayBatch: vi.fn(),
    settleAutonomousJudgeReplayBatch: vi.fn(),
    releaseAutonomousJudgeReplay: vi.fn(),
    finalizeAutonomousJudgeReplay: vi.fn(),
    deadLetterAutonomousJudgeReplay: vi.fn(),
    claimRoleBrainGeneration: vi.fn(),
    claimRoleBrainDiff: vi.fn(),
    claimCompanyBrainGeneration: vi.fn(),
    claimCompanyBrainOutboxEvents: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
    completeCampaignCopyDraft: vi.fn(),
    completeRoleBrainGeneration: vi.fn(),
    completeRoleBrainDiff: vi.fn(),
    completeCompanyBrainGeneration: vi.fn(),
    deadLetterCampaignCopyDraft: vi.fn(),
    deadLetterCompanyBrainGeneration: vi.fn(),
    deadLetterRoleBrainDiff: vi.fn(),
    deadLetterRoleBrainGeneration: vi.fn(),
    failCampaignCopyDraft: vi.fn(),
    failRoleBrainGeneration: vi.fn(),
    failRoleBrainDiff: vi.fn(),
    failCompanyBrainGeneration: vi.fn(),
    failCompanyBrainOutboxEvent: vi.fn(),
    heartbeatCompanyBrainGeneration: vi.fn(),
    markPublished: vi.fn(),
    markCompanyBrainOutboxPublished: vi.fn(),
    raise: vi.fn(),
    recordFailure: vi.fn(),
    requestRoleBrainGeneration: vi.fn(),
    requestRoleBrainDiff: vi.fn(),
    recoverCompanyBrainGenerations: vi.fn(),
    registerCompanyBrainWorkflowRun: vi.fn(),
    applyRoleBrainDiff: vi.fn(),
    decideRoleBrainDiff: vi.fn(),
    loadRoleBrainDiffWorkspace: vi.fn(),
    loadCompanyFacts: vi.fn().mockResolvedValue(new Map()),
  })),
}));

vi.mock("@provena/integrations/role-brain/openai", () => ({
  createOpenAIRoleBrainExtractor: vi.fn(),
  unavailableRoleBrainExtractor: { extract: vi.fn() },
}));

vi.mock("@provena/integrations/outreach/instantly", () => ({
  createInstantlyOutboundHistory: vi.fn(() => ({ listOutbound: vi.fn() })),
  createInstantlySendingCampaign: vi.fn(() => ({
    createWebhook: vi.fn(),
    fetchInboundPage: vi.fn(),
    fetchOutboundPage: vi.fn(),
    listLeads: vi.fn(),
    listWebhookDeliveries: vi.fn(),
    listWebhooks: vi.fn(),
    readCampaign: vi.fn(),
    readWebhook: vi.fn(),
    resumeWebhook: vi.fn(),
  })),
  createInstantlySendingInfrastructure: vi.fn(),
  createInstantlyMailboxOAuth: vi.fn(() => ({})),
  createInstantlyMailboxDisconnect: vi.fn(() => ({})),
  createInstantlySendingReply: vi.fn(() => ({
    listSentReplies: vi.fn(),
    replyToEmail: vi.fn(),
  })),
  unavailableSendingReply: { listSentReplies: vi.fn(), replyToEmail: vi.fn() },
}));

vi.mock("@provena/integrations/role-brain/openai-diff", () => ({
  createOpenAIRoleBrainDiffExtractor: vi.fn(),
  unavailableRoleBrainDiffExtractor: { extractDiff: vi.fn() },
}));

vi.mock("@provena/integrations/company-brain/openai", () => ({
  createOpenAICompanyBrainResearch: vi.fn(),
  unavailableCompanyBrainResearch: { research: vi.fn() },
}));

vi.mock("@provena/integrations/context-brain/openai-composition", () => ({
  createOpenAIContextBrainComposer: vi.fn(),
  unavailableContextBrainComposer: { compose: vi.fn() },
}));

vi.mock("@provena/integrations/context-brain/openai-extraction", () => ({
  createOpenAIContextItemExtractor: vi.fn(),
  unavailableContextItemExtractor: { extract: vi.fn() },
}));

vi.mock("@provena/integrations/campaign-copy/openai", () => ({
  createOpenAICampaignCopyDrafter: vi.fn(),
  unavailableCampaignCopyDrafter: { draft: vi.fn() },
}));

vi.mock("@provena/integrations/sourcing-chat/openai", () => ({
  createOpenAISourcingChatAgent: vi.fn(),
  unavailableSourcingChatAgent: { respond: vi.fn() },
}));

vi.mock("@provena/integrations/autonomous-sourcing/openai-fit-judge", () => ({
  createOpenAIAutonomousSourcingFitJudge: vi.fn(() => ({ judge: vi.fn() })),
  unavailableAutonomousSourcingFitJudge: { judge: vi.fn() },
}));

vi.mock("@provena/integrations/autonomous-sourcing/openai-move-reader", () => ({
  createOpenAIAutonomousSourcingMoveReader: vi.fn(() => ({ read: vi.fn() })),
  unavailableAutonomousSourcingMoveReader: { read: vi.fn() },
}));

vi.mock(
  "@provena/integrations/autonomous-sourcing/openai-profile-judge",
  () => ({
    createOpenAIAutonomousSourcingProfileJudge: vi.fn(() => ({
      judge: vi.fn(),
    })),
    unavailableAutonomousSourcingProfileJudge: { judge: vi.fn() },
  }),
);

vi.mock(
  "@provena/integrations/autonomous-sourcing/openai-persona-agent",
  () => ({
    createOpenAIAutonomousSourcingPersonaAgent: vi.fn(() => ({
      draftPersona: vi.fn(),
    })),
    unavailableAutonomousSourcingPersonaAgent: { draftPersona: vi.fn() },
  }),
);

vi.mock(
  "@provena/integrations/autonomous-sourcing/openai-target-company-agent",
  () => ({
    createOpenAIAutonomousTargetCompanyAgent: vi.fn(() => ({
      recommend: vi.fn(),
    })),
    unavailableAutonomousTargetCompanyAgent: { recommend: vi.fn() },
  }),
);

vi.mock(
  "@provena/integrations/autonomous-sourcing/openai-learning-agent",
  () => ({
    createOpenAIAutonomousSourcingLearningAgent: vi.fn(() => ({
      draftLearnings: vi.fn(),
    })),
    unavailableAutonomousSourcingLearningAgent: { draftLearnings: vi.fn() },
  }),
);

vi.mock(
  "@provena/integrations/autonomous-sourcing/openai-role-persona-writer",
  () => ({
    createOpenAIAutonomousSourcingRolePersonaWriter: vi.fn(() => ({
      writeRolePersonas: vi.fn(),
    })),
    unavailableAutonomousSourcingRolePersonaWriter: {
      writeRolePersonas: vi.fn(),
    },
  }),
);

vi.mock("@provena/integrations/triage/openai-message-drafter", () => ({
  createOpenAIMessageDrafter: vi.fn(),
  unavailableMessageDrafter: { draft: vi.fn() },
}));
vi.mock("@provena/integrations/triage/openai-reply-classifier", () => ({
  createOpenAIReplyClassifier: vi.fn(),
  unavailableReplyClassifier: { classify: vi.fn() },
}));

vi.mock("../../../lib/exa-sourcing-search", () => ({
  createExaSourcingPorts: vi.fn(() => ({
    companyLookup: { lookup: vi.fn(), provider: "exa" },
    peopleSearch: { provider: "exa", search: vi.fn() },
  })),
}));

vi.mock("../../../inngest/accept-reply", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../inngest/accept-reply")>();
  return { createAcceptReply: vi.fn(actual.createAcceptReply) };
});

vi.mock("../../../inngest/sweep-context-requests", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/sweep-context-requests")
    >();
  return {
    ...actual,
    createSweepContextRequests: vi.fn(actual.createSweepContextRequests),
  };
});

vi.mock("../../../inngest/build-context-brain", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/build-context-brain")
    >();
  return {
    ...actual,
    createBuildContextBrain: vi.fn(actual.createBuildContextBrain),
  };
});

vi.mock("../../../inngest/extract-context-item", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/extract-context-item")
    >();
  return {
    ...actual,
    createExtractContextItem: vi.fn(actual.createExtractContextItem),
  };
});

vi.mock("../../../inngest/respond-sourcing-chat", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/respond-sourcing-chat")
    >();
  return {
    ...actual,
    createRespondSourcingChat: vi.fn(actual.createRespondSourcingChat),
  };
});

vi.mock("../../../inngest/evaluate-sourcing-run", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/evaluate-sourcing-run")
    >();
  return {
    ...actual,
    createEvaluateSourcingRun: vi.fn(actual.createEvaluateSourcingRun),
  };
});

vi.mock("../../../inngest/execute-sourcing-scan", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/execute-sourcing-scan")
    >();
  return {
    ...actual,
    createExecuteSourcingScan: vi.fn(actual.createExecuteSourcingScan),
  };
});

vi.mock(
  "../../../inngest/run-autonomous-sourcing-cycle",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/run-autonomous-sourcing-cycle")
      >();
    return {
      ...actual,
      createRunAutonomousSourcingCycle: vi.fn(
        actual.createRunAutonomousSourcingCycle,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/backfill-market-headcount",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/backfill-market-headcount")
      >();
    return {
      ...actual,
      createBackfillMarketHeadcount: vi.fn(
        actual.createBackfillMarketHeadcount,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/enqueue-market-data-refresh",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/enqueue-market-data-refresh")
      >();
    return {
      ...actual,
      createEnqueueMarketDataRefresh: vi.fn(
        actual.createEnqueueMarketDataRefresh,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/enqueue-market-news-research",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/enqueue-market-news-research")
      >();
    return {
      ...actual,
      createEnqueueMarketNewsResearch: vi.fn(
        actual.createEnqueueMarketNewsResearch,
      ),
    };
  },
);

vi.mock("../../../inngest/research-market-news", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/research-market-news")
    >();
  return {
    ...actual,
    createResearchMarketNews: vi.fn(actual.createResearchMarketNews),
  };
});

vi.mock("../../../inngest/refresh-market-company", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/refresh-market-company")
    >();
  return {
    ...actual,
    createRefreshMarketCompany: vi.fn(actual.createRefreshMarketCompany),
  };
});

vi.mock("../../../inngest/compute-tenure-baselines", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/compute-tenure-baselines")
    >();
  return {
    ...actual,
    createComputeTenureBaselines: vi.fn(actual.createComputeTenureBaselines),
  };
});

vi.mock("../../../inngest/project-outcome-events", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/project-outcome-events")
    >();
  return {
    ...actual,
    createProjectOutcomeEvents: vi.fn(actual.createProjectOutcomeEvents),
  };
});

vi.mock(
  "../../../inngest/derive-person-career-facts",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/derive-person-career-facts")
      >();
    return {
      ...actual,
      createDerivePersonCareerFacts: vi.fn(
        actual.createDerivePersonCareerFacts,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/sweep-talent-intelligence",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/sweep-talent-intelligence")
      >();
    return {
      ...actual,
      createSweepTalentIntelligence: vi.fn(
        actual.createSweepTalentIntelligence,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/refresh-market-company-enrichment",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/refresh-market-company-enrichment")
      >();
    return {
      ...actual,
      createRefreshMarketCompanyEnrichment: vi.fn(
        actual.createRefreshMarketCompanyEnrichment,
      ),
    };
  },
);

vi.mock("../../../inngest/refresh-person-profile", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/refresh-person-profile")
    >();
  return {
    ...actual,
    createRefreshPersonProfile: vi.fn(actual.createRefreshPersonProfile),
  };
});

vi.mock("../../../inngest/run-role-talent-study", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/run-role-talent-study")
    >();
  return {
    ...actual,
    createRunRoleTalentStudy: vi.fn(actual.createRunRoleTalentStudy),
  };
});

vi.mock(
  "../../../inngest/run-market-refresh-request",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/run-market-refresh-request")
      >();
    return {
      ...actual,
      createRunMarketRefreshRequest: vi.fn(
        actual.createRunMarketRefreshRequest,
      ),
    };
  },
);

vi.mock("../../../inngest/track-market-company", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../inngest/track-market-company")
    >();
  return {
    ...actual,
    createTrackMarketCompany: vi.fn(actual.createTrackMarketCompany),
  };
});

vi.mock(
  "../../../inngest/build-autonomous-sourcing-target-list",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/build-autonomous-sourcing-target-list")
      >();
    return {
      ...actual,
      createBuildAutonomousSourcingTargetList: vi.fn(
        actual.createBuildAutonomousSourcingTargetList,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/replay-autonomous-sourcing-judgement",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/replay-autonomous-sourcing-judgement")
      >();
    return {
      ...actual,
      createReplayAutonomousSourcingJudgement: vi.fn(
        actual.createReplayAutonomousSourcingJudgement,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/update-autonomous-sourcing-learnings",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/update-autonomous-sourcing-learnings")
      >();
    return {
      ...actual,
      createUpdateAutonomousSourcingLearnings: vi.fn(
        actual.createUpdateAutonomousSourcingLearnings,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/enrol-autonomous-sourcing-roles",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/enrol-autonomous-sourcing-roles")
      >();
    return {
      ...actual,
      createEnrolAutonomousSourcingRoles: vi.fn(
        actual.createEnrolAutonomousSourcingRoles,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/advance-autonomous-sourcing-personas",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/advance-autonomous-sourcing-personas")
      >();
    return {
      ...actual,
      createAdvanceAutonomousSourcingPersonas: vi.fn(
        actual.createAdvanceAutonomousSourcingPersonas,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/run-autonomous-sourcing-persona-cycle",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/run-autonomous-sourcing-persona-cycle")
      >();
    return {
      ...actual,
      createRunAutonomousSourcingPersonaCycle: vi.fn(
        actual.createRunAutonomousSourcingPersonaCycle,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/write-autonomous-sourcing-personas",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/write-autonomous-sourcing-personas")
      >();
    return {
      ...actual,
      createWriteAutonomousSourcingPersonas: vi.fn(
        actual.createWriteAutonomousSourcingPersonas,
      ),
    };
  },
);

vi.mock(
  "../../../inngest/confirm-autonomous-sourcing-target-company",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../inngest/confirm-autonomous-sourcing-target-company")
      >();
    return {
      ...actual,
      createConfirmAutonomousSourcingTargetCompany: vi.fn(
        actual.createConfirmAutonomousSourcingTargetCompany,
      ),
    };
  },
);

vi.mock("../../../inngest/send-triage-reply", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../inngest/send-triage-reply")>();
  return { createSendTriageReply: vi.fn(actual.createSendTriageReply) };
});

vi.mock("@provena/integrations/campaign-copy/ingress", () => ({
  campaignBodySanitizer: { sanitizeBody: vi.fn() },
}));

vi.mock("../../../observability", () => {
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  };

  return {
    workflowsLogger: {
      ...logger,
      child: vi.fn(() => logger),
    },
  };
});

import { createAcceptReply } from "../../../inngest/accept-reply";
import { createBackfillMarketHeadcount } from "../../../inngest/backfill-market-headcount";
import { createEnqueueMarketDataRefresh } from "../../../inngest/enqueue-market-data-refresh";
import { createEnqueueMarketNewsResearch } from "../../../inngest/enqueue-market-news-research";
import { createRefreshMarketCompany } from "../../../inngest/refresh-market-company";
import { createRefreshMarketCompanyEnrichment } from "../../../inngest/refresh-market-company-enrichment";
import { createRefreshPersonProfile } from "../../../inngest/refresh-person-profile";
import { createRunRoleTalentStudy } from "../../../inngest/run-role-talent-study";
import { createComputeTenureBaselines } from "../../../inngest/compute-tenure-baselines";
import { createDerivePersonCareerFacts } from "../../../inngest/derive-person-career-facts";
import { createProjectOutcomeEvents } from "../../../inngest/project-outcome-events";
import { createSweepTalentIntelligence } from "../../../inngest/sweep-talent-intelligence";
import { createRunMarketRefreshRequest } from "../../../inngest/run-market-refresh-request";
import { createTrackMarketCompany } from "../../../inngest/track-market-company";
import { createResearchMarketNews } from "../../../inngest/research-market-news";
import { createBuildAutonomousSourcingTargetList } from "../../../inngest/build-autonomous-sourcing-target-list";
import { createReplayAutonomousSourcingJudgement } from "../../../inngest/replay-autonomous-sourcing-judgement";
import { createUpdateAutonomousSourcingLearnings } from "../../../inngest/update-autonomous-sourcing-learnings";
import { createEnrolAutonomousSourcingRoles } from "../../../inngest/enrol-autonomous-sourcing-roles";
import { createAdvanceAutonomousSourcingPersonas } from "../../../inngest/advance-autonomous-sourcing-personas";
import { createRunAutonomousSourcingPersonaCycle } from "../../../inngest/run-autonomous-sourcing-persona-cycle";
import { createWriteAutonomousSourcingPersonas } from "../../../inngest/write-autonomous-sourcing-personas";
import { noAutonomousSourcingPersonaSearchHints } from "@provena/application";
import { createConfirmAutonomousSourcingTargetCompany } from "../../../inngest/confirm-autonomous-sourcing-target-company";
import { createEvaluateSourcingRun } from "../../../inngest/evaluate-sourcing-run";
import { createExecuteSourcingScan } from "../../../inngest/execute-sourcing-scan";
import { createBuildContextBrain } from "../../../inngest/build-context-brain";
import { createExtractContextItem } from "../../../inngest/extract-context-item";
import { createRespondSourcingChat } from "../../../inngest/respond-sourcing-chat";
import { createRunAutonomousSourcingCycle } from "../../../inngest/run-autonomous-sourcing-cycle";
import { createExaSourcingPorts } from "../../../lib/exa-sourcing-search";
import { createSendTriageReply } from "../../../inngest/send-triage-reply";
import { createSweepContextRequests } from "../../../inngest/sweep-context-requests";
import { GET, PUT } from "./route";

describe("Inngest serve route", () => {
  it("leaves time to persist the longest Company Brain research response", async () => {
    const { maxDuration } = await import("./route");
    expect(maxDuration).toBeGreaterThanOrEqual(480 + 60);
  });

  it("exposes the canary plus the exact isolated A2/A3/A4 jobs, the drafting agent, the provider reconciler, the sending provisioner, and the publication/member enrichment workers in local mode", async () => {
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      function_count: 132,
      has_event_key: true,
      has_signing_key: true,
      mode: "dev",
    });
    expect(createDatabase).toHaveBeenCalledWith(expect.any(String), {
      campaignBodySanitizer,
      runtime: "worker",
    });
    expect(createOpenAICompanyBrainResearch).not.toHaveBeenCalled();
    expect(createOpenAISourcingChatAgent).not.toHaveBeenCalled();
  });

  it.each([
    {
      heyReachPreparationEnabled: false,
      heyReachApiKey: "synthetic-key",
      heyReachWorkspaceId: "12",
    },
    { heyReachPreparationEnabled: true },
    { heyReachPreparationEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachPreparationEnabled: true, heyReachWorkspaceId: "12" },
  ])(
    "leaves campaign preparation unavailable without its gate, key and workspace",
    async (config) => {
      vi.mocked(createHeyReachCampaigns).mockClear();
      vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
        Object.freeze({ ...loadWorkflowsConfig(), ...config }),
      );
      const response = await GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
      expect(response.status).toBe(200);
      expect(createHeyReachCampaigns).not.toHaveBeenCalled();
    },
  );

  it("composes inactive preparation only with its own gate and scoped key", async () => {
    vi.mocked(createHeyReachCampaigns).mockClear();
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        heyReachPreparationEnabled: true,
        heyReachApiKey: "synthetic-key",
        heyReachWorkspaceId: "12",
      }),
    );
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    expect(createHeyReachCampaigns).toHaveBeenCalledExactlyOnceWith({
      apiKey: "synthetic-key",
      workspaceId: "12",
      fetchApi: fetch,
    });
  });

  it.each([
    {
      heyReachInboxEnabled: false,
      heyReachApiKey: "synthetic-key",
      heyReachWorkspaceId: "12",
    },
    { heyReachInboxEnabled: true },
    { heyReachInboxEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachInboxEnabled: true, heyReachWorkspaceId: "12" },
  ])(
    "leaves inbox polling unavailable without its gate, key and workspace",
    async (config) => {
      vi.mocked(createHeyReachInbox).mockClear();
      vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
        Object.freeze({ ...loadWorkflowsConfig(), ...config }),
      );
      const response = await GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
      expect(response.status).toBe(200);
      expect(createHeyReachInbox).not.toHaveBeenCalled();
    },
  );

  it("composes scoped inbox polling only with its own gate and scoped key", async () => {
    vi.mocked(createHeyReachInbox).mockClear();
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        heyReachInboxEnabled: true,
        heyReachApiKey: "synthetic-key",
        heyReachWorkspaceId: "12",
      }),
    );
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    expect(createHeyReachInbox).toHaveBeenCalledExactlyOnceWith({
      apiKey: "synthetic-key",
      workspaceId: "12",
      fetchApi: fetch,
    });
  });

  it.each([
    {
      heyReachControlsEnabled: false,
      heyReachApiKey: "synthetic-key",
      heyReachWorkspaceId: "12",
    },
    {
      heyReachControlsEnabled: false,
      heyReachPreparationEnabled: true,
      sendingReleaseEnabled: true,
      heyReachApiKey: "synthetic-key",
      heyReachWorkspaceId: "12",
    },
    { heyReachControlsEnabled: true },
    { heyReachControlsEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachControlsEnabled: true, heyReachWorkspaceId: "12" },
  ])(
    "leaves remote negative controls unavailable without their own gate, key and workspace",
    async (config) => {
      vi.mocked(createHeyReachDelivery).mockClear();
      vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
        Object.freeze({ ...loadWorkflowsConfig(), ...config }),
      );
      const response = await GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
      expect(response.status).toBe(200);
      expect(createHeyReachDelivery).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      heyReachManualReplyEnabled: false,
      heyReachControlsEnabled: true,
      heyReachInboxEnabled: true,
      heyReachApiKey: "synthetic-key",
      heyReachWorkspaceId: "12",
    },
    { heyReachManualReplyEnabled: true },
    { heyReachManualReplyEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachManualReplyEnabled: true, heyReachWorkspaceId: "12" },
  ])(
    "leaves manual LinkedIn replies unavailable without their own gate, key and workspace",
    async (config) => {
      vi.mocked(createHeyReachReplySender).mockClear();
      vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
        Object.freeze({ ...loadWorkflowsConfig(), ...config }),
      );
      const response = await GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
      expect(response.status).toBe(200);
      expect(createHeyReachReplySender).not.toHaveBeenCalled();
    },
  );

  it("composes the manual LinkedIn reply sender with its own gate, key and workspace", async () => {
    vi.mocked(createHeyReachReplySender).mockClear();
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        heyReachManualReplyEnabled: true,
        heyReachApiKey: "synthetic-key",
        heyReachWorkspaceId: "12",
      }),
    );
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    expect(createHeyReachReplySender).toHaveBeenCalledExactlyOnceWith({
      apiKey: "synthetic-key",
      workspaceId: "12",
      fetchApi: fetch,
    });
  });

  it("composes remote negative controls with their own gate even while sending is off", async () => {
    vi.mocked(createHeyReachDelivery).mockClear();
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        heyReachControlsEnabled: true,
        heyReachPreparationEnabled: false,
        sendingReleaseEnabled: false,
        heyReachApiKey: "synthetic-key",
        heyReachWorkspaceId: "12",
      }),
    );
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    expect(createHeyReachDelivery).toHaveBeenCalledExactlyOnceWith({
      apiKey: "synthetic-key",
      workspaceId: "12",
      fetchApi: fetch,
    });
  });

  it.each([
    {
      heyReachDeliveryEnabled: false,
      heyReachControlsEnabled: false,
      heyReachPreparationEnabled: true,
      heyReachManualReplyEnabled: true,
      sendingReleaseEnabled: true,
      heyReachApiKey: "synthetic-key",
      heyReachWorkspaceId: "12",
    },
    { heyReachDeliveryEnabled: true },
    { heyReachDeliveryEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachDeliveryEnabled: true, heyReachWorkspaceId: "12" },
  ])(
    "leaves positive LinkedIn delivery unavailable without its own gate, key and workspace",
    async (config) => {
      vi.mocked(createHeyReachDelivery).mockClear();
      vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
        Object.freeze({ ...loadWorkflowsConfig(), ...config }),
      );
      const response = await GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
      expect(response.status).toBe(200);
      expect(createHeyReachDelivery).not.toHaveBeenCalled();
    },
  );

  it("composes positive LinkedIn delivery only with its own gate, key and workspace", async () => {
    vi.mocked(createHeyReachDelivery).mockClear();
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        heyReachDeliveryEnabled: true,
        heyReachControlsEnabled: false,
        heyReachPreparationEnabled: false,
        sendingReleaseEnabled: false,
        heyReachApiKey: "synthetic-key",
        heyReachWorkspaceId: "12",
      }),
    );
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    expect(createHeyReachDelivery).toHaveBeenCalledExactlyOnceWith({
      apiKey: "synthetic-key",
      workspaceId: "12",
      fetchApi: fetch,
    });
  });

  it("selects compensation inference only when the shared model key is present", async () => {
    vi.mocked(createOpenAICompensationEstimator).mockClear();
    const withoutKey = { ...loadWorkflowsConfig() };
    delete withoutKey.openAiApiKey;
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze(withoutKey),
    );
    await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(createOpenAICompensationEstimator).not.toHaveBeenCalled();
    const sharedKey = "synthetic-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({ ...loadWorkflowsConfig(), openAiApiKey: sharedKey }),
    );
    await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(createOpenAICompensationEstimator).toHaveBeenCalledExactlyOnceWith(
      sharedKey,
    );
  });

  it("keeps the shared key active for A2/A3 without activating A4", async () => {
    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        openAiApiKey: sharedKey,
      }),
    );

    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );

    expect(response.status).toBe(200);
    expect(createOpenAIRoleBrainExtractor).toHaveBeenCalledWith(sharedKey);
    expect(createOpenAISourcingChatAgent).toHaveBeenCalledWith(sharedKey);
    expect(createOpenAIRoleBrainDiffExtractor).toHaveBeenCalledWith(sharedKey);
    expect(createOpenAICompanyBrainResearch).toHaveBeenCalledWith(sharedKey);
    expect(createOpenAIReplyClassifier).not.toHaveBeenCalled();
    expect(createOpenAIMessageDrafter).not.toHaveBeenCalled();
  });

  it("selects the reply classifier and message drafter only with the exact gate and the shared key", async () => {
    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        openAiApiKey: sharedKey,
        triageClassifierEnabled: true,
      }),
    );

    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );

    expect(response.status).toBe(200);
    expect(createOpenAIReplyClassifier).toHaveBeenCalledWith(sharedKey);
    expect(createOpenAIMessageDrafter).toHaveBeenCalledWith(sharedKey);
    expect(vi.mocked(createAcceptReply).mock.lastCall?.[2]).toBe(true);
  });

  it("reads context items with the extractor only with the shared key, and only while MCP Connect is configured", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(createOpenAIContextItemExtractor).not.toHaveBeenCalled();
    const off = vi.mocked(createExtractContextItem).mock.lastCall!;
    expect(off[2]).toBe(unavailableContextItemExtractor);
    expect(off[3]).toBe(false);

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        openAiApiKey: sharedKey,
        mcpConnect: Object.freeze({
          publicOrigin: "https://mcp.example.test",
          redirectAllowlist: Object.freeze([
            "https://claude.ai/api/mcp/auth_callback",
          ]),
        }),
      }),
    );
    const on = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(on.status).toBe(200);
    expect(createOpenAIContextItemExtractor).toHaveBeenCalledWith(sharedKey);
    expect(vi.mocked(createExtractContextItem).mock.lastCall![3]).toBe(true);
  });

  it("builds the Company Brain with the composer only with the shared key, and only while MCP Connect is configured", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(createOpenAIContextBrainComposer).not.toHaveBeenCalled();
    const off = vi.mocked(createBuildContextBrain).mock.lastCall!;
    expect(off[2]).toBe(unavailableContextBrainComposer);
    expect(off[3]).toBe(false);

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        openAiApiKey: sharedKey,
        mcpConnect: Object.freeze({
          publicOrigin: "https://mcp.example.test",
          redirectAllowlist: Object.freeze([
            "https://claude.ai/api/mcp/auth_callback",
          ]),
        }),
      }),
    );
    const on = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(on.status).toBe(200);
    expect(createOpenAIContextBrainComposer).toHaveBeenCalledWith(sharedKey);
    expect(vi.mocked(createBuildContextBrain).mock.lastCall![3]).toBe(true);
  });

  it("runs the context request sweep only while MCP Connect is configured", async () => {
    const off = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(off.status).toBe(200);
    expect(vi.mocked(createSweepContextRequests).mock.lastCall?.[2]).toBe(
      false,
    );

    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        mcpConnect: Object.freeze({
          publicOrigin: "https://mcp.example.test",
          redirectAllowlist: Object.freeze([
            "https://claude.ai/api/mcp/auth_callback",
          ]),
        }),
      }),
    );
    const on = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(on.status).toBe(200);
    expect(vi.mocked(createSweepContextRequests).mock.lastCall?.[2]).toBe(true);
  });

  it("gives the autonomous sourcing cycle the persona agent only with the shared key", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(createOpenAIAutonomousSourcingPersonaAgent).not.toHaveBeenCalled();
    expect(vi.mocked(createRunAutonomousSourcingCycle).mock.lastCall![3]).toBe(
      unavailableAutonomousSourcingPersonaAgent,
    );

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({ ...loadWorkflowsConfig(), openAiApiKey: sharedKey }),
    );
    const keyed = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyed.status).toBe(200);
    expect(createOpenAIAutonomousSourcingPersonaAgent).toHaveBeenCalledWith(
      sharedKey,
    );
    expect(
      vi.mocked(createRunAutonomousSourcingCycle).mock.lastCall![3],
    ).not.toBe(unavailableAutonomousSourcingPersonaAgent);
  });

  it("gives the autonomous sourcing cycle the judge only with the shared key", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(createOpenAIAutonomousSourcingProfileJudge).not.toHaveBeenCalled();
    expect(vi.mocked(createRunAutonomousSourcingCycle).mock.lastCall![5]).toBe(
      unavailableAutonomousSourcingProfileJudge,
    );

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({ ...loadWorkflowsConfig(), openAiApiKey: sharedKey }),
    );
    const keyed = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyed.status).toBe(200);
    expect(createOpenAIAutonomousSourcingProfileJudge).toHaveBeenCalledWith(
      sharedKey,
    );
    expect(
      vi.mocked(createRunAutonomousSourcingCycle).mock.lastCall![5],
    ).not.toBe(unavailableAutonomousSourcingProfileJudge);
  });

  it("gives the persona round the fit judge only with the shared key", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(createOpenAIAutonomousSourcingFitJudge).not.toHaveBeenCalled();
    expect(
      vi.mocked(createRunAutonomousSourcingPersonaCycle).mock.lastCall![6],
    ).toBe(unavailableAutonomousSourcingFitJudge);

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({ ...loadWorkflowsConfig(), openAiApiKey: sharedKey }),
    );
    const keyed = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyed.status).toBe(200);
    expect(createOpenAIAutonomousSourcingFitJudge).toHaveBeenCalledWith(
      sharedKey,
    );
    expect(
      vi.mocked(createRunAutonomousSourcingPersonaCycle).mock.lastCall![6],
    ).not.toBe(unavailableAutonomousSourcingFitJudge);
  });

  it("gives the persona round the willingness reader only with the shared key, and the database as its signal source", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(createOpenAIAutonomousSourcingMoveReader).not.toHaveBeenCalled();
    const keylessCall = vi.mocked(createRunAutonomousSourcingPersonaCycle).mock
      .lastCall!;
    expect(keylessCall[7]).toBe(unavailableAutonomousSourcingMoveReader);
    expect(keylessCall[8]).toBe(keylessCall[1]);

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({ ...loadWorkflowsConfig(), openAiApiKey: sharedKey }),
    );
    const keyed = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyed.status).toBe(200);
    expect(createOpenAIAutonomousSourcingMoveReader).toHaveBeenCalledWith(
      sharedKey,
    );
    expect(
      vi.mocked(createRunAutonomousSourcingPersonaCycle).mock.lastCall![7],
    ).not.toBe(unavailableAutonomousSourcingMoveReader);
  });

  it("gives the autonomous sourcing cycle a growth read that fails closed without the Crustdata key", async () => {
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    const growth = vi.mocked(createRunAutonomousSourcingCycle).mock
      .lastCall![6];
    const context = {
      correlationId: "route-test",
      deadline: new Date(Date.now() + 1_000),
    };
    expect(
      await growth.identify({ domain: null, name: "Cursor" }, context),
    ).toEqual({
      dispatched: false,
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
    expect(await growth.read(5, context)).toMatchObject({
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
  });

  it("hands the judge evaluation the company facts store and a warning sink, and the scan the same sink", async () => {
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);

    const database = vi.mocked(createDatabase).mock.results.at(-1)!.value as {
      loadCompanyFacts: ReturnType<typeof vi.fn>;
    };
    const evaluation = vi.mocked(createEvaluateSourcingRun).mock.lastCall!;
    const facts = evaluation[3];
    // Without this the judge reads no employer description at all.
    expect(facts).toBeDefined();
    await facts!.loadCompanyFacts("exa", ["synthetic-company-1"]);
    expect(database.loadCompanyFacts).toHaveBeenCalledWith("exa", [
      "synthetic-company-1",
    ]);
    expect(typeof evaluation[4]).toBe("function");
    expect(
      typeof vi.mocked(createExecuteSourcingScan).mock.lastCall![4]!.warn,
    ).toBe("function");
  });

  it("keeps intake from requesting classification when the gate is on without the key", async () => {
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        triageClassifierEnabled: true,
      }),
    );

    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );

    expect(response.status).toBe(200);
    expect(createOpenAIReplyClassifier).not.toHaveBeenCalled();
    expect(createOpenAIMessageDrafter).not.toHaveBeenCalled();
    expect(vi.mocked(createAcceptReply).mock.lastCall?.[2]).toBe(false);
  });

  it("keeps reply sending unavailable unless the reply-send gate, execution gate and Instantly key are all present", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    const partial = [
      { triageReplySendEnabled: true },
      {
        instantlyApiKey: "synthetic-instantly-key",
        triageReplySendEnabled: true,
      },
      {
        instantlyApiKey: "synthetic-instantly-key",
        instantlyProviderExecutionEnabled: true,
      },
    ];
    for (const overrides of partial) {
      vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
        Object.freeze({ ...loadWorkflowsConfig(), ...overrides }),
      );
      expect((await get()).status).toBe(200);
      expect(
        vi.mocked(createSendTriageReply).mock.lastCall?.[1].available,
      ).toBe(false);
    }

    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        instantlyApiKey: "synthetic-instantly-key",
        instantlyProviderExecutionEnabled: true,
        triageReplySendEnabled: true,
      }),
    );
    expect((await get()).status).toBe(200);
    expect(vi.mocked(createSendTriageReply).mock.lastCall?.[1].available).toBe(
      true,
    );
  });

  it("composes the Exa sourcing ports from the loaded config, with and without the key", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );

    expect((await get()).status).toBe(200);
    const withoutKey = vi.mocked(createExaSourcingPorts).mock.lastCall?.[0];
    expect(withoutKey).toBeDefined();
    expect(withoutKey).not.toHaveProperty("exaApiKey");

    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        exaApiKey: "synthetic-exa-key",
      }),
    );
    expect((await get()).status).toBe(200);
    expect(vi.mocked(createExaSourcingPorts).mock.lastCall?.[0]).toMatchObject({
      exaApiKey: "synthetic-exa-key",
    });
  });

  it("gives the market headcount backfill the Crustdata calls only with the Crustdata key", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );

    expect((await get()).status).toBe(200);
    expect(vi.mocked(createBackfillMarketHeadcount).mock.lastCall![2]).toBe(
      unavailableMarketHeadcountHistory,
    );

    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        crustDataApiKey: "synthetic-crust-key",
      }),
    );
    expect((await get()).status).toBe(200);
    expect(vi.mocked(createBackfillMarketHeadcount).mock.lastCall![2]).not.toBe(
      unavailableMarketHeadcountHistory,
    );
  });

  it("selects the market refresh only with the exact gate and the Exa key together", async () => {
    const lookup = { lookup: vi.fn(), provider: "exa" as const };
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    const composed = () =>
      vi.mocked(createExaSourcingPorts).mockReturnValueOnce({
        companyLookup: lookup,
        peopleSearch: { provider: "exa", search: vi.fn() },
      });
    const configured = (
      change: Partial<{ exaApiKey: string; marketRefreshEnabled: boolean }>,
    ) =>
      vi
        .mocked(loadWorkflowsConfig)
        .mockReturnValueOnce(
          Object.freeze({ ...loadWorkflowsConfig(), ...change }),
        );
    const selected = () => ({
      cron: vi.mocked(createEnqueueMarketDataRefresh).mock.lastCall![2],
      job: vi.mocked(createRefreshMarketCompany).mock.lastCall![3],
      lookup: vi.mocked(createRefreshMarketCompany).mock.lastCall![2],
    });

    expect((await get()).status).toBe(200);
    expect(selected().cron).toBe(false);
    expect(selected().job).toBe(false);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    configured({ marketRefreshEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected().cron).toBe(false);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    configured({ exaApiKey: "synthetic-exa-key" });
    expect((await get()).status).toBe(200);
    expect(selected().cron).toBe(false);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    configured({ exaApiKey: "synthetic-exa-key", marketRefreshEnabled: true });
    composed();
    expect((await get()).status).toBe(200);
    expect(selected()).toEqual({ cron: true, job: true, lookup });
    expect(selected().lookup).toBe(lookup);
  });

  it("builds the career facts derive run and the talent intelligence sweep from the database alone, with the talent intelligence gate off", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        talentIntelligenceEnabled: false,
      }),
    );
    expect((await get()).status).toBe(200);
    // Each is built with the Inngest client and the database and nothing else: no gate, no provider.
    expect(vi.mocked(createDerivePersonCareerFacts).mock.lastCall).toHaveLength(
      2,
    );
    expect(vi.mocked(createSweepTalentIntelligence).mock.lastCall).toHaveLength(
      2,
    );
    expect(vi.mocked(createDerivePersonCareerFacts).mock.lastCall![1]).toBe(
      vi.mocked(createSweepTalentIntelligence).mock.lastCall![1],
    );
    expect(vi.mocked(createComputeTenureBaselines).mock.lastCall).toHaveLength(
      2,
    );
    expect(vi.mocked(createComputeTenureBaselines).mock.lastCall![1]).toBe(
      vi.mocked(createDerivePersonCareerFacts).mock.lastCall![1],
    );
    // The outcome record is compute only, so it too is built with the client and the database and nothing else.
    expect(vi.mocked(createProjectOutcomeEvents).mock.lastCall).toHaveLength(2);
    expect(vi.mocked(createProjectOutcomeEvents).mock.lastCall![1]).toBe(
      vi.mocked(createDerivePersonCareerFacts).mock.lastCall![1],
    );
  });

  it("selects the monthly company enrichment only with the talent intelligence gate and the Crustdata key together", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    const configured = (
      change: Partial<{
        crustDataApiKey: string;
        exaApiKey: string;
        marketRefreshEnabled: boolean;
        talentIntelligenceEnabled: boolean;
      }>,
    ) =>
      vi
        .mocked(loadWorkflowsConfig)
        .mockReturnValueOnce(
          Object.freeze({ ...loadWorkflowsConfig(), ...change }),
        );
    const selected = () => ({
      available: vi.mocked(createRefreshMarketCompanyEnrichment).mock
        .lastCall![3],
      provider: vi.mocked(createRefreshMarketCompanyEnrichment).mock
        .lastCall![2],
    });

    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableMarketCompanyEnrichment);

    // Neither the market refresh gate nor another provider's key stands in for this module's.
    configured({
      exaApiKey: "synthetic-exa-key",
      marketRefreshEnabled: true,
    });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableMarketCompanyEnrichment);

    configured({ talentIntelligenceEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableMarketCompanyEnrichment);

    configured({ crustDataApiKey: "synthetic-crust-key" });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableMarketCompanyEnrichment);

    configured({
      crustDataApiKey: "synthetic-crust-key",
      talentIntelligenceEnabled: true,
    });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(true);
    expect(selected().provider).not.toBe(unavailableMarketCompanyEnrichment);
  });

  it("selects the profile refresh only with the talent intelligence gate and the Crustdata key together", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    const configured = (
      change: Partial<{
        crustDataApiKey: string;
        exaApiKey: string;
        talentIntelligenceEnabled: boolean;
      }>,
    ) =>
      vi
        .mocked(loadWorkflowsConfig)
        .mockReturnValueOnce(
          Object.freeze({ ...loadWorkflowsConfig(), ...change }),
        );
    const selected = () => ({
      available: vi.mocked(createRefreshPersonProfile).mock.lastCall![3],
      provider: vi.mocked(createRefreshPersonProfile).mock.lastCall![2],
    });

    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableCrustPersonProfileRefresh);

    configured({ exaApiKey: "synthetic-exa-key" });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableCrustPersonProfileRefresh);

    configured({ talentIntelligenceEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableCrustPersonProfileRefresh);

    configured({ crustDataApiKey: "synthetic-crust-key" });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableCrustPersonProfileRefresh);

    configured({
      crustDataApiKey: "synthetic-crust-key",
      talentIntelligenceEnabled: true,
    });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(true);
    expect(selected().provider).not.toBe(unavailableCrustPersonProfileRefresh);
  });

  it("selects the role study only with the talent intelligence gate and the Crustdata key together", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    const configured = (
      change: Partial<{
        crustDataApiKey: string;
        exaApiKey: string;
        talentIntelligenceEnabled: boolean;
      }>,
    ) =>
      vi
        .mocked(loadWorkflowsConfig)
        .mockReturnValueOnce(
          Object.freeze({ ...loadWorkflowsConfig(), ...change }),
        );
    const selected = () => ({
      available: vi.mocked(createRunRoleTalentStudy).mock.lastCall![3],
      provider: vi.mocked(createRunRoleTalentStudy).mock.lastCall![2],
    });

    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableRoleTalentSample);

    configured({ exaApiKey: "synthetic-exa-key" });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableRoleTalentSample);

    configured({ talentIntelligenceEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableRoleTalentSample);

    configured({ crustDataApiKey: "synthetic-crust-key" });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().provider).toBe(unavailableRoleTalentSample);

    configured({
      crustDataApiKey: "synthetic-crust-key",
      talentIntelligenceEnabled: true,
    });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(true);
    expect(selected().provider).not.toBe(unavailableRoleTalentSample);
  });

  it("selects company tracking only with the talent intelligence gate and the Exa key together", async () => {
    const lookup = { lookup: vi.fn(), provider: "exa" as const };
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    const composed = () =>
      vi.mocked(createExaSourcingPorts).mockReturnValueOnce({
        companyLookup: lookup,
        peopleSearch: { provider: "exa", search: vi.fn() },
      });
    const configured = (
      change: Partial<{
        exaApiKey: string;
        marketRefreshEnabled: boolean;
        talentIntelligenceEnabled: boolean;
      }>,
    ) =>
      vi
        .mocked(loadWorkflowsConfig)
        .mockReturnValueOnce(
          Object.freeze({ ...loadWorkflowsConfig(), ...change }),
        );
    const selected = () => ({
      available: vi.mocked(createTrackMarketCompany).mock.lastCall![3],
      lookup: vi.mocked(createTrackMarketCompany).mock.lastCall![2],
    });

    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    // The market refresh's own gate does not stand in for this module's.
    configured({ exaApiKey: "synthetic-exa-key", marketRefreshEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    configured({ talentIntelligenceEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    configured({ exaApiKey: "synthetic-exa-key" });
    expect((await get()).status).toBe(200);
    expect(selected().available).toBe(false);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    configured({
      exaApiKey: "synthetic-exa-key",
      talentIntelligenceEnabled: true,
    });
    composed();
    expect((await get()).status).toBe(200);
    expect(selected()).toEqual({ available: true, lookup });
    expect(selected().lookup).toBe(lookup);
  });

  it("hands the market refresh run each gate separately: the refresh gate with the Exa key, and the news gate with the OpenAI key", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    const configured = (
      change: Partial<{
        exaApiKey: string;
        marketRefreshEnabled: boolean;
        openAiApiKey: string;
      }>,
    ) =>
      vi
        .mocked(loadWorkflowsConfig)
        .mockReturnValueOnce(
          Object.freeze({ ...loadWorkflowsConfig(), ...change }),
        );
    const selected = () =>
      vi.mocked(createRunMarketRefreshRequest).mock.lastCall![2];

    expect((await get()).status).toBe(200);
    expect(selected()).toEqual({
      newsAvailable: false,
      refreshAvailable: false,
    });

    configured({ marketRefreshEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected()).toEqual({
      newsAvailable: false,
      refreshAvailable: false,
    });

    configured({ exaApiKey: "synthetic-exa-key", marketRefreshEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected()).toEqual({
      newsAvailable: false,
      refreshAvailable: true,
    });

    configured({
      exaApiKey: "synthetic-exa-key",
      marketRefreshEnabled: true,
      openAiApiKey: "synthetic-openai-key",
    });
    expect((await get()).status).toBe(200);
    expect(selected()).toEqual({ newsAvailable: true, refreshAvailable: true });
  });

  it("selects the market news research only with the exact gate and the OpenAI key together", async () => {
    const get = () =>
      GET(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          headers: { Accept: "application/json" },
        }),
        undefined,
      );
    const configured = (
      change: Partial<{ marketRefreshEnabled: boolean; openAiApiKey: string }>,
    ) =>
      vi
        .mocked(loadWorkflowsConfig)
        .mockReturnValueOnce(
          Object.freeze({ ...loadWorkflowsConfig(), ...change }),
        );
    const selected = () => ({
      cron: vi.mocked(createEnqueueMarketNewsResearch).mock.lastCall![2],
      job: vi.mocked(createResearchMarketNews).mock.lastCall![4],
      lookup: vi.mocked(createResearchMarketNews).mock.lastCall![3],
      research: vi.mocked(createResearchMarketNews).mock.lastCall![2],
    });

    expect((await get()).status).toBe(200);
    expect(selected().cron).toBe(false);
    expect(selected().job).toBe(false);
    expect(selected().research).toBe(unavailableMarketNewsResearch);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    configured({ marketRefreshEnabled: true });
    expect((await get()).status).toBe(200);
    expect(selected().cron).toBe(false);
    expect(selected().job).toBe(false);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    configured({ openAiApiKey: "synthetic-openai-key" });
    expect((await get()).status).toBe(200);
    expect(selected().cron).toBe(false);
    expect(selected().job).toBe(false);
    expect(selected().research).not.toBe(unavailableMarketNewsResearch);
    expect(selected().lookup).toBe(unavailableSourcingCompanyLookup);

    const lookup = { lookup: vi.fn(), provider: "exa" as const };
    vi.mocked(createExaSourcingPorts).mockReturnValueOnce({
      companyLookup: lookup,
      peopleSearch: { provider: "exa", search: vi.fn() },
    });
    configured({
      marketRefreshEnabled: true,
      openAiApiKey: "synthetic-openai-key",
    });
    expect((await get()).status).toBe(200);
    expect(selected().cron).toBe(true);
    expect(selected().job).toBe(true);
    expect(selected().lookup).toBe(lookup);
  });

  it("hands the chat agent the company lookup the Exa ports composed", async () => {
    const lookup = { lookup: vi.fn(), provider: "exa" as const };
    vi.mocked(createExaSourcingPorts).mockReturnValueOnce({
      companyLookup: lookup,
      peopleSearch: { provider: "exa", search: vi.fn() },
    });
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    const tools = vi.mocked(createRespondSourcingChat).mock.lastCall?.[3];
    expect(tools?.companyLookup).toBe(lookup);
  });

  it("hands the autonomous sourcing cycle the worker database, the company lookup and the people search the Exa ports composed", async () => {
    const lookup = { lookup: vi.fn(), provider: "exa" as const };
    const peopleSearch = { provider: "exa" as const, search: vi.fn() };
    vi.mocked(createExaSourcingPorts).mockReturnValueOnce({
      companyLookup: lookup,
      peopleSearch,
    });
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    const [, database, companyLookup, personaAgent, searchPort] = vi.mocked(
      createRunAutonomousSourcingCycle,
    ).mock.lastCall!;
    expect(companyLookup).toBe(lookup);
    expect(searchPort).toBe(peopleSearch);
    expect(database).toEqual(
      expect.objectContaining({
        admitExaCompanyLookup: expect.anything(),
        beginAutonomousSourcingPersona: expect.anything(),
        checkAutonomousSourcingPersonaPrompt: expect.anything(),
        claimAutonomousSourcingCycle: expect.anything(),
        claimAutonomousSourcingPersonaStage: expect.anything(),
        completeAutonomousSourcingPersona: expect.anything(),
        claimAutonomousSourcingSearchStage: expect.anything(),
        persistAutonomousSourcingResults: expect.anything(),
        settleAutonomousSourcingSearch: expect.anything(),
        pinAutonomousSourcingJudgementPrompt: expect.anything(),
        claimAutonomousSourcingJudgementStage: expect.anything(),
        beginAutonomousSourcingJudgementBatch: expect.anything(),
        settleAutonomousSourcingJudgementBatch: expect.anything(),
      }),
    );
    expect(personaAgent).toEqual(
      expect.objectContaining({ draftPersona: expect.anything() }),
    );
  });

  it("gives the target list build the target company agent only with the shared key", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(createOpenAIAutonomousTargetCompanyAgent).not.toHaveBeenCalled();
    expect(
      vi.mocked(createBuildAutonomousSourcingTargetList).mock.lastCall![2],
    ).toBe(unavailableAutonomousTargetCompanyAgent);

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({ ...loadWorkflowsConfig(), openAiApiKey: sharedKey }),
    );
    const keyed = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyed.status).toBe(200);
    expect(createOpenAIAutonomousTargetCompanyAgent).toHaveBeenCalledWith(
      sharedKey,
    );
    expect(
      vi.mocked(createBuildAutonomousSourcingTargetList).mock.lastCall![2],
    ).not.toBe(unavailableAutonomousTargetCompanyAgent);
  });

  it("gives the learnings worker the learning agent only with the shared key, and the doors it calls", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(createOpenAIAutonomousSourcingLearningAgent).not.toHaveBeenCalled();
    const [, keylessDatabase, keylessAgent] = vi.mocked(
      createUpdateAutonomousSourcingLearnings,
    ).mock.lastCall!;
    expect(keylessAgent).toBe(unavailableAutonomousSourcingLearningAgent);
    expect(keylessDatabase).toEqual(
      expect.objectContaining({
        beginAutonomousSourcingLearningAttempt: expect.anything(),
        claimAutonomousSourcingLearningRun: expect.anything(),
        completeAutonomousSourcingLearningRun: expect.anything(),
        deadLetterAutonomousSourcingLearningRun: expect.anything(),
        enqueueDueAutonomousSourcingLearningRuns: expect.anything(),
        failAutonomousSourcingLearningRun: expect.anything(),
        recordAutonomousSourcingLearningAttempt: expect.anything(),
      }),
    );

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({ ...loadWorkflowsConfig(), openAiApiKey: sharedKey }),
    );
    const keyed = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyed.status).toBe(200);
    expect(createOpenAIAutonomousSourcingLearningAgent).toHaveBeenCalledWith(
      sharedKey,
    );
    expect(
      vi.mocked(createUpdateAutonomousSourcingLearnings).mock.lastCall![2],
    ).not.toBe(unavailableAutonomousSourcingLearningAgent);
  });

  it("gives the persona writer the writer adapter only with the shared key, the gate as configured and the doors it calls", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    expect(
      createOpenAIAutonomousSourcingRolePersonaWriter,
    ).not.toHaveBeenCalled();
    const [, keylessDatabase, keylessAgent, keylessHints, keylessGate] =
      vi.mocked(createWriteAutonomousSourcingPersonas).mock.lastCall!;
    expect(keylessAgent).toBe(unavailableAutonomousSourcingRolePersonaWriter);
    expect(keylessHints).toBe(noAutonomousSourcingPersonaSearchHints);
    expect(keylessGate).toBe(false);
    expect(keylessDatabase).toEqual(
      expect.objectContaining({
        beginAutonomousSourcingPersonaWritingAttempt: expect.anything(),
        claimAutonomousSourcingPersonaWriting: expect.anything(),
        completeAutonomousSourcingPersonaWriting: expect.anything(),
        deadLetterAutonomousSourcingPersonaWriting: expect.anything(),
        failAutonomousSourcingPersonaWriting: expect.anything(),
        recordAutonomousSourcingPersonaWritingAttempt: expect.anything(),
        requestAutonomousSourcingPersonaWriting: expect.anything(),
      }),
    );

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        autonomousSourcingRolePersonasEnabled: true,
        openAiApiKey: sharedKey,
      }),
    );
    const keyed = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyed.status).toBe(200);
    expect(
      createOpenAIAutonomousSourcingRolePersonaWriter,
    ).toHaveBeenCalledWith(sharedKey);
    const [, , keyedAgent, , keyedGate] = vi.mocked(
      createWriteAutonomousSourcingPersonas,
    ).mock.lastCall!;
    expect(keyedAgent).not.toBe(unavailableAutonomousSourcingRolePersonaWriter);
    expect(keyedGate).toBe(true);
  });

  it("gives the persona round the gate as configured and the doors it calls", async () => {
    const off = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(off.status).toBe(200);
    const [, offDatabase, , , , offGate] = vi.mocked(
      createRunAutonomousSourcingPersonaCycle,
    ).mock.lastCall!;
    expect(offGate).toBe(false);
    expect(offDatabase).toEqual(
      expect.objectContaining({
        claimAutonomousSourcingPersonaCycle: expect.anything(),
        claimAutonomousSourcingPersonaCycleStageLookups: expect.anything(),
        deadLetterAutonomousSourcingPersonaCycle: expect.anything(),
        finalizeAutonomousSourcingPersonaCycle: expect.anything(),
        loadAutonomousSourcingPersonaCycleWriter: expect.anything(),
        moveAutonomousSourcingPersonaCycleStage: expect.anything(),
        applyAutonomousSourcingRolePersonaUpkeep: expect.anything(),
        saveAutonomousSourcingPersonaSearchPlan: expect.anything(),
        claimAutonomousSourcingPersonaSearch: expect.anything(),
      }),
    );

    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        autonomousSourcingRolePersonasEnabled: true,
      }),
    );
    const on = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(on.status).toBe(200);
    expect(
      vi.mocked(createRunAutonomousSourcingPersonaCycle).mock.lastCall![5],
    ).toBe(true);
  });

  it("gives the automatic start the gate as configured and the doors it calls", async () => {
    const off = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(off.status).toBe(200);
    const [, offDatabase, offGate] = vi.mocked(
      createEnrolAutonomousSourcingRoles,
    ).mock.lastCall!;
    expect(offGate).toBe(false);
    expect(offDatabase).toEqual(
      expect.objectContaining({
        enrolAutonomousSourcingRole: expect.anything(),
        listAutonomousSourcingRoleStartsToOpen: expect.anything(),
        listAutonomousSourcingRolesToEnrol: expect.anything(),
        loadAutonomousSourcingBriefInputs: expect.anything(),
        openAutonomousSourcingPersonaCycle: expect.anything(),
        recordAutonomousSourcingRoleStartAttempt: expect.anything(),
        saveAutonomousSourcingBriefSnapshot: expect.anything(),
      }),
    );

    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        autonomousSourcingRolePersonasEnabled: true,
      }),
    );
    const on = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(on.status).toBe(200);
    expect(
      vi.mocked(createEnrolAutonomousSourcingRoles).mock.lastCall![2],
    ).toBe(true);
  });

  it("gives the persona sweep the gate as configured and the doors it calls", async () => {
    const off = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(off.status).toBe(200);
    const [, offDatabase, offGate] = vi.mocked(
      createAdvanceAutonomousSourcingPersonas,
    ).mock.lastCall!;
    expect(offGate).toBe(false);
    expect(offDatabase).toEqual(
      expect.objectContaining({
        advanceAutonomousSourcingPersonaRole: expect.anything(),
        listAutonomousSourcingPersonaRolesToAdvance: expect.anything(),
        loadAutonomousSourcingBriefInputs: expect.anything(),
        openNextAutonomousSourcingPersonaCycle: expect.anything(),
        saveAutonomousSourcingBriefSnapshot: expect.anything(),
      }),
    );

    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({
        ...loadWorkflowsConfig(),
        autonomousSourcingRolePersonasEnabled: true,
      }),
    );
    const on = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(on.status).toBe(200);
    expect(
      vi.mocked(createAdvanceAutonomousSourcingPersonas).mock.lastCall![2],
    ).toBe(true);
  });

  it("gives the judge replay the learning agent only with the shared key, and the learning doors it calls", async () => {
    const keyless = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyless.status).toBe(200);
    const [, keylessDatabase, , keylessAgent] = vi.mocked(
      createReplayAutonomousSourcingJudgement,
    ).mock.lastCall!;
    expect(keylessAgent).toBe(unavailableAutonomousSourcingLearningAgent);
    expect(keylessDatabase).toEqual(
      expect.objectContaining({
        beginAutonomousJudgeReplayLearning: expect.anything(),
        claimAutonomousJudgeReplay: expect.anything(),
        completeAutonomousJudgeReplayLearning: expect.anything(),
        recordAutonomousJudgeReplayLearningAttempt: expect.anything(),
        releaseAutonomousJudgeReplay: expect.anything(),
      }),
    );

    const sharedKey = "test-only-shared-openai-key";
    vi.mocked(loadWorkflowsConfig).mockReturnValueOnce(
      Object.freeze({ ...loadWorkflowsConfig(), openAiApiKey: sharedKey }),
    );
    const keyed = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(keyed.status).toBe(200);
    expect(createOpenAIAutonomousSourcingLearningAgent).toHaveBeenCalledWith(
      sharedKey,
    );
    expect(
      vi.mocked(createReplayAutonomousSourcingJudgement).mock.lastCall![3],
    ).not.toBe(unavailableAutonomousSourcingLearningAgent);
  });

  it("gives the target list build the same company lookup as the cycle, and the doors it calls", async () => {
    const lookup = {
      lookup: vi.fn(),
      provider: "exa" as const,
    } as unknown as ReturnType<typeof createExaSourcingPorts>["companyLookup"];
    vi.mocked(createExaSourcingPorts).mockReturnValueOnce({
      companyLookup: lookup,
      peopleSearch: {
        provider: "exa",
        search: vi.fn(),
      } as unknown as ReturnType<typeof createExaSourcingPorts>["peopleSearch"],
    });
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    const [, database, , companyLookup] = vi.mocked(
      createBuildAutonomousSourcingTargetList,
    ).mock.lastCall!;
    expect(companyLookup).toBe(lookup);
    expect(database).toEqual(
      expect.objectContaining({
        admitExaCompanyLookup: expect.anything(),
        beginAutonomousSourcingProposalLookup: expect.anything(),
        beginAutonomousSourcingTargetListResearch: expect.anything(),
        claimAutonomousSourcingTargetListBuild: expect.anything(),
        completeAutonomousSourcingTargetListBuild: expect.anything(),
        deadLetterAutonomousSourcingTargetListBuild: expect.anything(),
        failAutonomousSourcingTargetListBuild: expect.anything(),
        noteAutonomousSourcingTargetListAnswer: expect.anything(),
        recordAutonomousSourcingTargetListProposals: expect.anything(),
        recordAutonomousSourcingTargetLookup: expect.anything(),
        recordExaCompanyLookupCooldown: expect.anything(),
        releaseAutonomousSourcingTargetListBuild: expect.anything(),
      }),
    );
  });

  it("gives the Member company check the same company lookup as the cycle, and the doors it calls", async () => {
    const lookup = {
      lookup: vi.fn(),
      provider: "exa" as const,
    } as unknown as ReturnType<typeof createExaSourcingPorts>["companyLookup"];
    vi.mocked(createExaSourcingPorts).mockReturnValueOnce({
      companyLookup: lookup,
      peopleSearch: {
        provider: "exa",
        search: vi.fn(),
      } as unknown as ReturnType<typeof createExaSourcingPorts>["peopleSearch"],
    });
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    expect(response.status).toBe(200);
    const [, database, companyLookup] = vi.mocked(
      createConfirmAutonomousSourcingTargetCompany,
    ).mock.lastCall!;
    expect(companyLookup).toBe(lookup);
    expect(database).toEqual(
      expect.objectContaining({
        admitExaCompanyLookup: expect.anything(),
        beginAutonomousSourcingTargetConfirmation: expect.anything(),
        claimAutonomousSourcingTargetConfirmation: expect.anything(),
        deadLetterAutonomousSourcingTargetConfirmation: expect.anything(),
        recordExaCompanyLookupCooldown: expect.anything(),
        settleAutonomousSourcingTargetConfirmation: expect.anything(),
      }),
    );
  });

  it("registers exactly the function ids the deploy workflows assert", async () => {
    // The SDK derives the failure handlers' ids itself, so the expected set is
    // read from the registration the handler serves rather than assumed.
    const registrations: {
      functions: { id: string; triggers: unknown[] }[];
    }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        registrations.push(JSON.parse(String(init?.body)));
        return Response.json({ ok: true });
      }),
    );

    try {
      const response = await PUT(
        new NextRequest("http://127.0.0.1:3001/api/inngest", {
          method: "PUT",
        }),
        undefined,
      );

      expect(response.status).toBe(200);
      expect(registrations).toHaveLength(1);
      expect(
        registrations[0]?.functions
          .map(({ id, triggers }) => [id, triggers.length])
          .sort(),
      ).toEqual([
        ["provena-workflows-accept-reply-v1", 1],
        ["provena-workflows-accept-reply-v1-failure", 1],
        ["provena-workflows-admit-linkedin-candidates-v1", 2],
        ["provena-workflows-advance-autonomous-sourcing-personas-v1", 2],
        ["provena-workflows-advance-autonomous-sourcing-v1", 1],
        ["provena-workflows-backfill-market-headcount-v1", 2],
        ["provena-workflows-backfill-market-headcount-v1-failure", 1],
        ["provena-workflows-build-autonomous-sourcing-target-list-v1", 1],
        [
          "provena-workflows-build-autonomous-sourcing-target-list-v1-failure",
          1,
        ],
        ["provena-workflows-build-context-brain-v1", 3],
        ["provena-workflows-build-context-brain-v1-failure", 1],
        ["provena-workflows-check-slack-channels-v1", 2],
        ["provena-workflows-classify-reply-v1", 1],
        ["provena-workflows-classify-reply-v1-failure", 1],
        ["provena-workflows-compute-tenure-baselines-v1", 1],
        ["provena-workflows-confirm-autonomous-sourcing-target-company-v1", 1],
        [
          "provena-workflows-confirm-autonomous-sourcing-target-company-v1-failure",
          1,
        ],
        ["provena-workflows-connect-client-mailboxes-v1", 1],
        ["provena-workflows-deliver-linkedin-actions-v1", 1],
        ["provena-workflows-derive-person-career-facts-v1", 1],
        ["provena-workflows-dispatch-a2-outbox-v1", 2],
        ["provena-workflows-dispatch-a3-company-brain-outbox-v1", 2],
        ["provena-workflows-dispatch-outbox-v1", 2],
        ["provena-workflows-draft-campaign-copy-v1", 1],
        ["provena-workflows-draft-campaign-copy-v1-failure", 1],
        ["provena-workflows-draw-sourcing-label-samples-v1", 1],
        ["provena-workflows-enqueue-due-company-brain-refreshes-v1", 1],
        ["provena-workflows-enqueue-market-data-refresh-v1", 1],
        ["provena-workflows-enqueue-market-news-research-v1", 1],
        ["provena-workflows-enrich-campaign-member-v1", 1],
        ["provena-workflows-enrich-campaign-member-v1-failure", 1],
        ["provena-workflows-enrich-publication-v1", 1],
        ["provena-workflows-enrol-autonomous-sourcing-roles-v1", 1],
        ["provena-workflows-estimate-candidate-compensation-v1", 1],
        ["provena-workflows-estimate-candidate-compensation-v1-failure", 1],
        ["provena-workflows-evaluate-sourcing-run-v1", 1],
        ["provena-workflows-evaluate-sourcing-run-v1-failure", 1],
        ["provena-workflows-execute-provider-command-v1", 1],
        ["provena-workflows-execute-provider-command-v1-failure", 1],
        ["provena-workflows-execute-sourcing-run-v1", 1],
        ["provena-workflows-execute-sourcing-run-v1-failure", 1],
        ["provena-workflows-execute-sourcing-scan-v1", 1],
        ["provena-workflows-execute-sourcing-scan-v1-failure", 1],
        ["provena-workflows-extract-context-item-v1", 1],
        ["provena-workflows-extract-context-item-v1-failure", 1],
        ["provena-workflows-generate-company-brain-v1", 1],
        ["provena-workflows-generate-company-brain-v1-failure", 1],
        ["provena-workflows-generate-message-draft-v1", 1],
        ["provena-workflows-generate-message-draft-v1-failure", 1],
        ["provena-workflows-generate-role-brain-diff-v1", 1],
        ["provena-workflows-generate-role-brain-diff-v1-failure", 1],
        ["provena-workflows-generate-role-brain-v1", 1],
        ["provena-workflows-generate-role-brain-v1-failure", 1],
        ["provena-workflows-import-linkedin-profiles-v1", 1],
        ["provena-workflows-import-linkedin-profiles-v1-failure", 1],
        ["provena-workflows-infrastructure-canary", 0],
        ["provena-workflows-invite-slack-channel-member-v1", 1],
        ["provena-workflows-invite-slack-channel-member-v1-failure", 1],
        ["provena-workflows-join-ready-sending-mailboxes-v1", 1],
        ["provena-workflows-launch-campaign-v1", 1],
        ["provena-workflows-launch-campaign-v1-failure", 1],
        ["provena-workflows-notify-calcom-booking-v1", 2],
        ["provena-workflows-notify-interested-reply-v1", 2],
        ["provena-workflows-notify-interested-reply-v1-failure", 1],
        ["provena-workflows-notify-landing-search-request-v1", 2],
        ["provena-workflows-observe-linkedin-delivery-v1", 1],
        ["provena-workflows-poll-linkedin-inbox-v1", 1],
        ["provena-workflows-post-submission-card-v1", 2],
        ["provena-workflows-prepare-linkedin-stage-v1", 2],
        ["provena-workflows-process-calcom-inbox-v1", 2],
        ["provena-workflows-process-linkedin-controls-v1", 1],
        ["provena-workflows-process-slack-inbox-v1", 2],
        ["provena-workflows-process-webhook-inbox-v1", 2],
        ["provena-workflows-project-outcome-events-v1", 1],
        ["provena-workflows-provision-role-sending-v1", 2],
        ["provena-workflows-provision-slack-channel-v1", 1],
        ["provena-workflows-provision-slack-channel-v1-failure", 1],
        ["provena-workflows-raise-pending-client-chases-v1", 1],
        ["provena-workflows-raise-unbooked-candidate-tasks-v1", 1],
        ["provena-workflows-rank-role-target-companies-v1", 1],
        ["provena-workflows-reconcile-calcom-bookings-v1", 1],
        ["provena-workflows-reconcile-provider-v1", 2],
        ["provena-workflows-reconcile-sending-v1", 2],
        ["provena-workflows-recover-scoped-sending-stops-v1", 1],
        ["provena-workflows-redact-agent-transcripts-v1", 1],
        ["provena-workflows-redact-context-items-v1", 1],
        ["provena-workflows-redact-filtered-profile-snapshots-v1", 1],
        ["provena-workflows-redact-webhook-payloads-v1", 1],
        ["provena-workflows-refresh-market-company-enrichment-v1", 1],
        ["provena-workflows-refresh-market-company-v1", 1],
        ["provena-workflows-refresh-market-company-v1-failure", 1],
        ["provena-workflows-refresh-person-profile-v1", 2],
        ["provena-workflows-refresh-talent-pool-v1", 1],
        ["provena-workflows-release-sends-v1", 1],
        ["provena-workflows-renew-google-calendar-channels-v1", 1],
        ["provena-workflows-renew-sending-days-v1", 1],
        ["provena-workflows-replay-autonomous-sourcing-fit-judgement-v1", 1],
        [
          "provena-workflows-replay-autonomous-sourcing-fit-judgement-v1-failure",
          1,
        ],
        ["provena-workflows-replay-autonomous-sourcing-judgement-v1", 1],
        [
          "provena-workflows-replay-autonomous-sourcing-judgement-v1-failure",
          1,
        ],
        ["provena-workflows-request-linkedin-enrollment-stage-v1", 2],
        ["provena-workflows-rescore-sourcing-run-v1", 1],
        ["provena-workflows-rescore-sourcing-run-v1-failure", 1],
        ["provena-workflows-research-market-news-v1", 1],
        ["provena-workflows-research-market-news-v1-failure", 1],
        ["provena-workflows-respond-sourcing-chat-v1", 1],
        ["provena-workflows-respond-sourcing-chat-v1-failure", 1],
        ["provena-workflows-run-autonomous-sourcing-cycle-v1", 1],
        ["provena-workflows-run-autonomous-sourcing-cycle-v1-failure", 1],
        ["provena-workflows-run-autonomous-sourcing-persona-cycle-v1", 1],
        [
          "provena-workflows-run-autonomous-sourcing-persona-cycle-v1-failure",
          1,
        ],
        ["provena-workflows-run-market-refresh-request-v1", 1],
        ["provena-workflows-run-market-refresh-request-v1-failure", 1],
        ["provena-workflows-run-role-talent-study-v1", 2],
        ["provena-workflows-send-linkedin-reply-v1", 1],
        ["provena-workflows-send-triage-reply-v1", 1],
        ["provena-workflows-send-triage-reply-v1-failure", 1],
        ["provena-workflows-setup-calcom-connection-v1", 2],
        ["provena-workflows-stop-enrollment-v1", 2],
        ["provena-workflows-sweep-context-requests-v1", 1],
        ["provena-workflows-sweep-google-calendar-syncs-v1", 1],
        ["provena-workflows-sweep-linkedin-replies-v1", 1],
        ["provena-workflows-sweep-talent-intelligence-v1", 1],
        ["provena-workflows-sync-google-calendar-v1", 1],
        ["provena-workflows-sync-slack-threads-v1", 1],
        ["provena-workflows-track-market-company-v1", 1],
        ["provena-workflows-track-market-company-v1-failure", 1],
        ["provena-workflows-update-autonomous-sourcing-learnings-v1", 1],
        [
          "provena-workflows-update-autonomous-sourcing-learnings-v1-failure",
          1,
        ],
        ["provena-workflows-update-submission-card-v1", 1],
        ["provena-workflows-write-autonomous-sourcing-personas-v1", 1],
        ["provena-workflows-write-autonomous-sourcing-personas-v1-failure", 1],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("gives each enrichment worker exactly one trigger no other function shares", async () => {
    // The registry is the only place a second runnable entry point could appear,
    // and an enrichment worker holds the composed Crust capability. Counting
    // triggers cannot see a duplicate registration, so pin the descriptors.
    const registrations: {
      functions: {
        id: string;
        triggers: { cron?: string; event?: string }[];
      }[];
    }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        registrations.push(JSON.parse(String(init?.body)));
        return Response.json({ ok: true });
      }),
    );

    try {
      await PUT(
        new NextRequest("http://127.0.0.1:3001/api/inngest", { method: "PUT" }),
        undefined,
      );

      const registered = registrations[0]?.functions ?? [];
      expect(
        registered
          .filter(({ id }) => id.includes("enrich"))
          .map(({ id, triggers }) => [id, triggers])
          .sort(),
      ).toEqual([
        [
          "provena-workflows-enrich-campaign-member-v1",
          [{ event: "provena/campaign-member.enrich.requested.v1" }],
        ],
        [
          "provena-workflows-enrich-campaign-member-v1-failure",
          [
            {
              event: "inngest/function.failed",
              expression:
                "event.data.function_id == 'provena-workflows-enrich-campaign-member-v1'",
            },
          ],
        ],
        [
          "provena-workflows-enrich-publication-v1",
          [{ event: "provena/publication.enrich.requested.v1" }],
        ],
        [
          "provena-workflows-refresh-market-company-enrichment-v1",
          [{ cron: "CRON_TZ=UTC 47 1 * * *" }],
        ],
      ]);
      for (const name of [
        "provena/campaign-member.enrich.requested.v1",
        "provena/publication.enrich.requested.v1",
      ])
        expect(
          registered
            .filter(({ triggers }) =>
              triggers.some((trigger) => trigger.event === name),
            )
            .map(({ id }) => id),
        ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns a fixed unavailable response when runtime config is invalid", async () => {
    vi.mocked(loadWorkflowsConfig).mockImplementationOnce(() => {
      throw new Error("INNGEST_SIGNING_KEY=secret");
    });

    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest"),
      undefined,
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ status: "unavailable" });
  });
});

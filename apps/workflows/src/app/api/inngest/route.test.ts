// @vitest-environment node

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { loadWorkflowsConfig } from "@provena/config/workflows";
import { createDatabase } from "@provena/database";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import { createOpenAICompanyBrainResearch } from "@provena/integrations/company-brain/openai";
import { createOpenAIRoleBrainExtractor } from "@provena/integrations/role-brain/openai";
import { createOpenAIRoleBrainDiffExtractor } from "@provena/integrations/role-brain/openai-diff";
import {
  unavailableStrategyAgent,
  unavailableStrategyGenerator,
} from "@provena/integrations/strategy";
import { createOpenAIStrategyGenerator } from "@provena/integrations/strategy/openai";
import { createOpenAIStrategyAgent } from "@provena/integrations/strategy/openai-agent";

vi.mock("server-only", () => ({}));

const strategyAdapterMocks = vi.hoisted(() => ({
  agent: { respond: vi.fn() },
  generator: { generate: vi.fn() },
}));

vi.mock("@provena/config/workflows", () => ({
  loadWorkflowsConfig: vi.fn(() =>
    Object.freeze({
      appEnv: "local",
      a4StrategyAgentAiEnabled: false,
      a4StrategyGenerationAiEnabled: false,
      snd06InactiveCampaignEnabled: false,
      sendingReleaseEnabled: false,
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
}));

vi.mock("@provena/integrations/role-brain/openai-diff", () => ({
  createOpenAIRoleBrainDiffExtractor: vi.fn(),
  unavailableRoleBrainDiffExtractor: { extractDiff: vi.fn() },
}));

vi.mock("@provena/integrations/company-brain/openai", () => ({
  createOpenAICompanyBrainResearch: vi.fn(),
  unavailableCompanyBrainResearch: { research: vi.fn() },
}));

vi.mock("@provena/integrations/strategy", () => ({
  unavailableStrategyAgent: { respond: vi.fn() },
  unavailableStrategyGenerator: { generate: vi.fn() },
}));

vi.mock("@provena/integrations/strategy/openai", () => ({
  createOpenAIStrategyGenerator: vi.fn(() => strategyAdapterMocks.generator),
}));

vi.mock("@provena/integrations/strategy/openai-agent", () => ({
  createOpenAIStrategyAgent: vi.fn(() => strategyAdapterMocks.agent),
}));

vi.mock("@provena/integrations/campaign-copy/openai", () => ({
  createOpenAICampaignCopyDrafter: vi.fn(),
  unavailableCampaignCopyDrafter: { draft: vi.fn() },
}));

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

import {
  sourcingStrategyAiPolicyV2,
  strategyProposalClaimLeaseSeconds,
} from "@provena/application";

import { GET, maxDuration, PUT } from "./route";

describe("Strategy proposal step timing", () => {
  it("lets one proposal step outlive its claim lease and longest deadline", () => {
    // The claim lease already covers the longest reviewed deadline plus
    // settlement, so a step inside the serve duration settles under its claim.
    expect(strategyProposalClaimLeaseSeconds * 1_000).toBeGreaterThan(
      sourcingStrategyAiPolicyV2.requestTimeoutMilliseconds,
    );
    expect(maxDuration).toBeGreaterThanOrEqual(
      strategyProposalClaimLeaseSeconds,
    );
  });
});
import { createStrategyAiPorts } from "../../../lib/strategy-ai";

describe("Inngest serve route", () => {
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
      function_count: 50,
      has_event_key: true,
      has_signing_key: true,
      mode: "dev",
    });
    expect(createDatabase).toHaveBeenCalledWith(expect.any(String), {
      campaignBodySanitizer,
      runtime: "worker",
    });
    expect(createOpenAICompanyBrainResearch).not.toHaveBeenCalled();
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
    expect(createOpenAIRoleBrainDiffExtractor).toHaveBeenCalledWith(sharedKey);
    expect(createOpenAICompanyBrainResearch).toHaveBeenCalledWith(sharedKey);
    expect(createOpenAIStrategyGenerator).not.toHaveBeenCalled();
    expect(createOpenAIStrategyAgent).not.toHaveBeenCalled();
  });

  it("registers exactly the forty-nine function ids the deploy workflows assert", async () => {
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
        ["provena-workflows-dispatch-a2-outbox-v1", 2],
        ["provena-workflows-dispatch-a3-company-brain-outbox-v1", 2],
        ["provena-workflows-dispatch-a4-strategy-outbox-v1", 2],
        ["provena-workflows-dispatch-a5-sourcing-outbox-v1", 2],
        ["provena-workflows-dispatch-outbox-v1", 2],
        ["provena-workflows-draft-campaign-copy-v1", 1],
        ["provena-workflows-draft-campaign-copy-v1-failure", 1],
        ["provena-workflows-enqueue-due-company-brain-refreshes-v1", 1],
        ["provena-workflows-enrich-campaign-member-v1", 1],
        ["provena-workflows-enrich-campaign-member-v1-failure", 1],
        ["provena-workflows-enrich-publication-v1", 1],
        ["provena-workflows-enrich-sourcing-top-k-v1", 1],
        ["provena-workflows-enrich-sourcing-top-k-v1-failure", 1],
        ["provena-workflows-evaluate-sourcing-result-v1", 1],
        ["provena-workflows-evaluate-sourcing-result-v1-failure", 1],
        ["provena-workflows-execute-candidate-import-v1", 1],
        ["provena-workflows-execute-provider-command-v1", 1],
        ["provena-workflows-execute-provider-command-v1-failure", 1],
        ["provena-workflows-execute-sourcing-run-v1", 1],
        ["provena-workflows-execute-sourcing-run-v1-failure", 1],
        ["provena-workflows-generate-company-brain-v1", 1],
        ["provena-workflows-generate-company-brain-v1-failure", 1],
        ["provena-workflows-generate-role-brain-diff-v1", 1],
        ["provena-workflows-generate-role-brain-diff-v1-failure", 1],
        ["provena-workflows-generate-role-brain-v1", 1],
        ["provena-workflows-generate-role-brain-v1-failure", 1],
        ["provena-workflows-generate-strategy-expansion-v1", 1],
        ["provena-workflows-generate-strategy-expansion-v1-failure", 1],
        ["provena-workflows-generate-strategy-feedback-review-v1", 1],
        ["provena-workflows-generate-strategy-feedback-review-v1-failure", 1],
        ["provena-workflows-generate-strategy-v1", 1],
        ["provena-workflows-generate-strategy-v1-failure", 1],
        ["provena-workflows-infrastructure-canary", 0],
        ["provena-workflows-ingest-company-events-v1", 1],
        ["provena-workflows-join-ready-sending-mailboxes-v1", 1],
        ["provena-workflows-launch-campaign-v1", 1],
        ["provena-workflows-launch-campaign-v1-failure", 1],
        ["provena-workflows-process-webhook-inbox-v1", 2],
        ["provena-workflows-provision-role-sending-v1", 2],
        ["provena-workflows-reconcile-provider-v1", 2],
        ["provena-workflows-reconcile-sending-v1", 2],
        ["provena-workflows-recover-a5-sourcing-v1", 2],
        ["provena-workflows-recover-sourcing-employer-facts-v1", 1],
        ["provena-workflows-recover-sourcing-enrichment-v1", 1],
        ["provena-workflows-redact-webhook-payloads-v1", 1],
        ["provena-workflows-release-sends-v1", 1],
        ["provena-workflows-renew-sending-days-v1", 1],
        ["provena-workflows-respond-to-strategy-message-v1", 1],
        ["provena-workflows-respond-to-strategy-message-v1-failure", 1],
        ["provena-workflows-stop-enrollment-v1", 2],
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
          "provena-workflows-enrich-sourcing-top-k-v1",
          [{ event: "provena/sourcing-run.enrich.requested.v1" }],
        ],
        [
          "provena-workflows-enrich-sourcing-top-k-v1-failure",
          [
            {
              event: "inngest/function.failed",
              expression:
                "event.data.function_id == 'provena-workflows-enrich-sourcing-top-k-v1'",
            },
          ],
        ],
        [
          "provena-workflows-recover-sourcing-enrichment-v1",
          [{ cron: "*/5 * * * *" }],
        ],
      ]);
      for (const name of [
        "provena/campaign-member.enrich.requested.v1",
        "provena/publication.enrich.requested.v1",
        "provena/sourcing-run.enrich.requested.v1",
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

describe("Strategy AI composition", () => {
  it.each([
    {
      agentEnabled: false,
      expectedAgent: false,
      expectedGenerator: false,
      generationEnabled: false,
      name: "defaults both ports unavailable without a key",
      openAiApiKey: undefined,
    },
    {
      agentEnabled: true,
      expectedAgent: false,
      expectedGenerator: false,
      generationEnabled: true,
      name: "keeps both ports unavailable when gates are on without a key",
      openAiApiKey: undefined,
    },
    {
      agentEnabled: false,
      expectedAgent: false,
      expectedGenerator: false,
      generationEnabled: false,
      name: "keeps both ports unavailable for a key alone",
      openAiApiKey: "test-only-shared-key",
    },
    {
      agentEnabled: false,
      expectedAgent: false,
      expectedGenerator: true,
      generationEnabled: true,
      name: "enables only generation",
      openAiApiKey: "test-only-shared-key",
    },
    {
      agentEnabled: true,
      expectedAgent: true,
      expectedGenerator: false,
      generationEnabled: false,
      name: "enables only the agent",
      openAiApiKey: "test-only-shared-key",
    },
    {
      agentEnabled: true,
      expectedAgent: true,
      expectedGenerator: true,
      generationEnabled: true,
      name: "enables both ports with the same shared key",
      openAiApiKey: "test-only-shared-key",
    },
  ])(
    "$name",
    ({
      agentEnabled,
      expectedAgent,
      expectedGenerator,
      generationEnabled,
      openAiApiKey,
    }) => {
      vi.mocked(createOpenAIStrategyGenerator).mockClear();
      vi.mocked(createOpenAIStrategyAgent).mockClear();

      const ports = createStrategyAiPorts({
        a4StrategyAgentAiEnabled: agentEnabled,
        a4StrategyGenerationAiEnabled: generationEnabled,
        ...(openAiApiKey === undefined ? {} : { openAiApiKey }),
      });

      expect(createOpenAIStrategyGenerator).toHaveBeenCalledTimes(
        expectedGenerator ? 1 : 0,
      );
      expect(createOpenAIStrategyAgent).toHaveBeenCalledTimes(
        expectedAgent ? 1 : 0,
      );

      if (expectedGenerator) {
        expect(createOpenAIStrategyGenerator).toHaveBeenCalledWith(
          openAiApiKey,
        );
        expect(ports.generator).toBe(strategyAdapterMocks.generator);
      } else {
        expect(ports.generator).toBe(unavailableStrategyGenerator);
      }

      if (expectedAgent) {
        expect(createOpenAIStrategyAgent).toHaveBeenCalledWith(openAiApiKey);
        expect(ports.agent).toBe(strategyAdapterMocks.agent);
      } else {
        expect(ports.agent).toBe(unavailableStrategyAgent);
      }
    },
  );
});

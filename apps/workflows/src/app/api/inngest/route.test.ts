// @vitest-environment node

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { loadWorkflowsConfig } from "@provena/config/workflows";
import { createOpenAICompanyBrainResearch } from "@provena/integrations/company-brain/openai";

vi.mock("@provena/config/workflows", () => ({
  loadWorkflowsConfig: vi.fn(() =>
    Object.freeze({
      appEnv: "local",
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
  sendingSyncStoreFor: vi.fn(),
  createDatabase: vi.fn(() => ({
    claim: vi.fn(),
    claimRoleBrainGeneration: vi.fn(),
    claimRoleBrainDiff: vi.fn(),
    claimCompanyBrainGeneration: vi.fn(),
    claimCompanyBrainOutboxEvents: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
    completeRoleBrainGeneration: vi.fn(),
    completeRoleBrainDiff: vi.fn(),
    completeCompanyBrainGeneration: vi.fn(),
    deadLetterCompanyBrainGeneration: vi.fn(),
    deadLetterRoleBrainDiff: vi.fn(),
    deadLetterRoleBrainGeneration: vi.fn(),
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

import { GET, PUT } from "./route";

describe("Inngest serve route", () => {
  it("exposes the canary plus the exact isolated A2/A3/A4 jobs and provider reconciler in local mode", async () => {
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      function_count: 17,
      has_event_key: true,
      has_signing_key: true,
      mode: "dev",
    });
    expect(createOpenAICompanyBrainResearch).not.toHaveBeenCalled();
  });

  it("registers exactly the seventeen function ids the deploy workflows assert", async () => {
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
        ["provena-workflows-dispatch-outbox-v1", 2],
        ["provena-workflows-enqueue-due-company-brain-refreshes-v1", 1],
        ["provena-workflows-generate-company-brain-v1", 1],
        ["provena-workflows-generate-company-brain-v1-failure", 1],
        ["provena-workflows-generate-role-brain-diff-v1", 1],
        ["provena-workflows-generate-role-brain-diff-v1-failure", 1],
        ["provena-workflows-generate-role-brain-v1", 1],
        ["provena-workflows-generate-role-brain-v1-failure", 1],
        ["provena-workflows-generate-strategy-v1", 1],
        ["provena-workflows-generate-strategy-v1-failure", 1],
        ["provena-workflows-infrastructure-canary", 0],
        ["provena-workflows-reconcile-provider-v1", 2],
        ["provena-workflows-respond-to-strategy-message-v1", 1],
        ["provena-workflows-respond-to-strategy-message-v1-failure", 1],
      ]);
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

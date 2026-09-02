// @vitest-environment node

import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { loadWorkflowsConfig } from "@provena/config/workflows";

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
  createDatabase: vi.fn(() => ({
    claim: vi.fn(),
    claimRoleBrainGeneration: vi.fn(),
    claimRoleBrainDiff: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
    completeRoleBrainGeneration: vi.fn(),
    completeRoleBrainDiff: vi.fn(),
    deadLetterRoleBrainDiff: vi.fn(),
    deadLetterRoleBrainGeneration: vi.fn(),
    failRoleBrainGeneration: vi.fn(),
    failRoleBrainDiff: vi.fn(),
    markPublished: vi.fn(),
    raise: vi.fn(),
    recordFailure: vi.fn(),
    requestRoleBrainGeneration: vi.fn(),
    requestRoleBrainDiff: vi.fn(),
    applyRoleBrainDiff: vi.fn(),
    decideRoleBrainDiff: vi.fn(),
    loadRoleBrainDiffWorkspace: vi.fn(),
  })),
}));

vi.mock("@provena/integrations/role-brain/openai", () => ({
  createOpenAIRoleBrainExtractor: vi.fn(),
  unavailableRoleBrainExtractor: { extract: vi.fn() },
}));

vi.mock("@provena/integrations/role-brain/openai-diff", () => ({
  createOpenAIRoleBrainDiffExtractor: vi.fn(),
  unavailableRoleBrainDiffExtractor: { extractDiff: vi.fn() },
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

import { GET } from "./route";

describe("Inngest serve route", () => {
  it("exposes the canary, A2 jobs, and terminal failure handler in local mode", async () => {
    const response = await GET(
      new NextRequest("http://127.0.0.1:3001/api/inngest", {
        headers: { Accept: "application/json" },
      }),
      undefined,
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      function_count: 6,
      has_event_key: true,
      has_signing_key: true,
      mode: "dev",
    });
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

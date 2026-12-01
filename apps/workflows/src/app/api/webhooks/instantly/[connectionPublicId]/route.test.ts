// @vitest-environment node

import { createHash } from "node:crypto";

import type { WorkflowsConfig } from "@provena/config/workflows";
import type { SendingWebhookStore } from "@provena/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createInstantlyWebhookHandler,
  type InstantlyWebhookHandlerDependencies,
} from "./handler";

const connectionPublicId = "11111111-1111-4111-8111-111111111111";
const secret = "synthetic-instantly-webhook-secret";
const config = Object.freeze({
  appEnv: "test",
  appOrigin: "http://127.0.0.1:3001",
  appVersion: "test",
  contactEnrichmentEnabled: false,
  marketRefreshEnabled: false,
  talentIntelligenceEnabled: false,
  healthcheckToken: "fake-local-only",
  inngestDev: true,
  inngestEventKey: "fake-local-only",
  inngestSigningKey: "fake-local-only",
  instantlyApiKey: "synthetic-instantly-api-key",
  instantlyProviderExecutionEnabled: true,
  instantlyWebhookSecret: secret,
  internalServiceToken: "fake-local-only-internal-token",
  logLevel: "debug",
  otelServiceName: "provena-workflows",
  snd06InactiveCampaignEnabled: false,
  sendingReleaseEnabled: false,
  triageClassifierEnabled: false,
  triageReplySendEnabled: false,
  autonomousSourcingRolePersonasEnabled: false,
  slackClientApprovalEnabled: false,
  heyReachConnectionEnabled: false,
  heyReachManualReplyEnabled: false,
  heyReachPreparationEnabled: false,
  heyReachInboxEnabled: false,
  heyReachControlsEnabled: false,
  heyReachDeliveryEnabled: false,
  workerDatabaseUrl:
    "postgresql://provena_worker_login:fake-local-only@localhost:54322/postgres?sslmode=disable",
}) satisfies WorkflowsConfig;
const payload = Object.freeze({
  campaign_id: "22222222-2222-4222-8222-222222222222",
  event_type: "email_sent",
  lead_email: "Synthetic.Candidate@Example.com",
  step: 1,
  timestamp: "2026-09-09T08:00:00Z",
});

function store() {
  return {
    acceptInstantlyWebhook: vi.fn().mockResolvedValue({
      outcome: "accepted",
      outboxEventId: "33333333-3333-4333-8333-333333333333",
      webhookInboxId: "44444444-4444-4444-8444-444444444444",
    }),
    close: vi.fn().mockResolvedValue(undefined),
    hasInstantlyWebhookConnection: vi.fn().mockResolvedValue(true),
  } satisfies Pick<
    SendingWebhookStore,
    "acceptInstantlyWebhook" | "hasInstantlyWebhookConnection"
  > & { close: () => Promise<void> };
}

function request(
  body: BodyInit = JSON.stringify(payload),
  headers: HeadersInit = {},
): Request {
  return new Request("https://workflows.example.invalid/api/webhooks", {
    body,
    headers: { Authorization: `Bearer ${secret}`, ...headers },
    method: "POST",
  });
}

describe("Instantly webhook intake", () => {
  let database: ReturnType<typeof store>;
  let createStore: ReturnType<
    typeof vi.fn<InstantlyWebhookHandlerDependencies["createStore"]>
  >;
  let loadConfig: ReturnType<
    typeof vi.fn<InstantlyWebhookHandlerDependencies["loadConfig"]>
  >;
  let handler: ReturnType<typeof createInstantlyWebhookHandler>;

  beforeEach(() => {
    database = store();
    createStore = vi.fn<InstantlyWebhookHandlerDependencies["createStore"]>(
      () => database,
    );
    loadConfig = vi.fn<InstantlyWebhookHandlerDependencies["loadConfig"]>(
      () => config,
    );
    handler = createInstantlyWebhookHandler({
      createStore,
      loadConfig,
      now: () => new Date("2026-09-09T08:00:01Z"),
      randomId: () => "55555555-5555-4555-8555-555555555555",
    });
  });

  it("returns unavailable before authentication or body access when config fails", async () => {
    loadConfig.mockImplementation(() => {
      throw new Error("configuration detail");
    });
    const response = await handler(request(), connectionPublicId);
    expect(response.status).toBe(503);
    expect(createStore).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["a malformed public id", "not-a-uuid", `Bearer ${secret}`],
    ["a wrong bearer", connectionPublicId, "Bearer wrong-secret-value"],
    ["a missing bearer", connectionPublicId, null],
  ])(
    "returns one empty 401 for %s",
    async (_label, publicId, authorization) => {
      const targetRequest =
        authorization === null
          ? new Request("https://workflows.example.invalid/api/webhooks", {
              body: JSON.stringify(payload),
              method: "POST",
            })
          : request(undefined, { authorization });
      const response = await handler(targetRequest, publicId);
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
      expect(createStore).not.toHaveBeenCalled();
    },
  );

  it("makes an unknown public id indistinguishable from a wrong bearer", async () => {
    database.hasInstantlyWebhookConnection.mockResolvedValue(false);
    const response = await handler(request(), connectionPublicId);
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("");
    expect(database.acceptInstantlyWebhook).not.toHaveBeenCalled();
    expect(database.close).toHaveBeenCalledOnce();
  });

  it("rejects a declared oversized body before reading it", async () => {
    const body = new ReadableStream({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode("{}"));
        controller.close();
      },
    });
    const oversized = new Request("https://workflows.example.invalid/hook", {
      body,
      duplex: "half",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Length": String(64 * 1024 + 1),
      },
      method: "POST",
    } as RequestInit & { duplex: "half" });
    const response = await handler(oversized, connectionPublicId);
    expect(response.status).toBe(413);
    expect(database.acceptInstantlyWebhook).not.toHaveBeenCalled();
  });

  it("rejects an undeclared oversized stream and malformed input safely", async () => {
    const oversized = await handler(
      request("x".repeat(64 * 1024 + 1)),
      connectionPublicId,
    );
    expect(oversized.status).toBe(413);
    expect((await handler(request("{"), connectionPublicId)).status).toBe(400);
    expect(
      (
        await handler(
          request(JSON.stringify({ ...payload, step: "one" })),
          connectionPublicId,
        )
      ).status,
    ).toBe(400);
    expect(database.acceptInstantlyWebhook).not.toHaveBeenCalled();
  });

  it("accepts an exact 64 KiB UTF-8 body", async () => {
    const base = {
      event_type: "future_provider_event",
      padding: "",
      timestamp: "2026-09-09T08:00:00Z",
    };
    const overhead = new TextEncoder().encode(JSON.stringify(base)).byteLength;
    const raw = JSON.stringify({
      ...base,
      padding: "x".repeat(64 * 1024 - overhead),
    });
    expect(new TextEncoder().encode(raw)).toHaveLength(64 * 1024);
    expect((await handler(request(raw), connectionPublicId)).status).toBe(202);
  });

  it("accepts once with stable content identity and raw checksum", async () => {
    const raw = JSON.stringify(payload);
    const response = await handler(request(raw), connectionPublicId);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: "accepted" });
    expect(database.acceptInstantlyWebhook).toHaveBeenCalledWith({
      authenticatedAt: new Date("2026-09-09T08:00:01Z"),
      connectionPublicId,
      correlationId: "55555555-5555-4555-8555-555555555555",
      dedupeKey:
        "2a54b6cc4bc05057cce62cf70d42db69212fa1bd0e28c03965dba95a6a57c375",
      eventType: "email_sent",
      mailboxAddress: null,
      leadEmail: "synthetic.candidate@example.com",
      replySenderEmail: null,
      occurredAt: new Date("2026-09-09T08:00:00Z"),
      payload,
      payloadSha256: createHash("sha256").update(raw).digest("hex"),
      receivedAt: new Date("2026-09-09T08:00:01Z"),
    });
    expect(database.close).toHaveBeenCalledOnce();
  });

  it("acknowledges an already durable duplicate", async () => {
    database.acceptInstantlyWebhook.mockResolvedValue({
      outcome: "duplicate",
      webhookInboxId: "44444444-4444-4444-8444-444444444444",
    });
    expect((await handler(request(), connectionPublicId)).status).toBe(202);
  });
});

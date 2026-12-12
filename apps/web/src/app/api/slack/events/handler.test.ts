// @vitest-environment node

import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createSlackEventsHandler,
  type SlackEventsHandlerDependencies,
  type SlackIngressLogFields,
} from "./handler";

const secret = "synthetic-slack-signing-secret";
const botToken = "xoxb-synthetic-bot-token";
const now = new Date("2026-09-22T08:00:00Z");
const correlationId = "55555555-5555-4555-8555-555555555555";
const inboxId = "44444444-4444-4444-8444-444444444444";
const outboxEventId = "33333333-3333-4333-8333-333333333333";

const fixturesDirectory = path.resolve(
  import.meta.dirname,
  "../../../../../../../packages/contracts/test/fixtures/slack",
);

function fixture(name: string): string {
  return readFileSync(path.join(fixturesDirectory, `${name}.json`), "utf8");
}

type RawBody = string | Uint8Array<ArrayBuffer>;

function sign(rawBody: RawBody, timestamp: string): string {
  return `v0=${createHmac("sha256", secret)
    .update(`v0:${timestamp}:`, "utf8")
    .update(rawBody)
    .digest("hex")}`;
}

function request(
  rawBody: RawBody,
  options: Readonly<{
    contentType?: string;
    headers?: Record<string, string>;
    timestamp?: string;
    unsigned?: boolean;
  }> = {},
): Request {
  const timestamp = options.timestamp ?? String(now.getTime() / 1000);
  const headers: Record<string, string> = {
    "Content-Type": options.contentType ?? "application/json",
    ...(options.unsigned === true
      ? {}
      : {
          "X-Slack-Request-Timestamp": timestamp,
          "X-Slack-Signature": sign(rawBody, timestamp),
        }),
    ...options.headers,
  };
  return new Request("https://web.example.invalid/api/slack/events", {
    body: rawBody,
    headers,
    method: "POST",
  });
}

function interaction(name: string): string {
  return new URLSearchParams({ payload: fixture(name) }).toString();
}

function makeDependencies() {
  const acceptSlackEvent = vi.fn().mockResolvedValue({
    outboxEventId,
    outcome: "accepted",
    webhookInboxId: inboxId,
  });
  const close = vi.fn().mockResolvedValue(undefined);
  const postEphemeral = vi.fn().mockResolvedValue({ ok: true, value: {} });
  const scheduled: Promise<void>[] = [];
  const logs: SlackIngressLogFields[] = [];
  const config: ReturnType<SlackEventsHandlerDependencies["loadConfig"]> = {
    databaseUrl:
      "postgresql://provena_web_login:fake-local-only@localhost:54322/postgres",
    slackBotToken: botToken,
    slackClientApprovalEnabled: true,
    slackSigningSecret: secret,
  };
  const dependencies = {
    createInteractive: vi.fn(() => ({ postEphemeral, openView: vi.fn() })),
    scheduleOutboxWake: vi.fn(),
    createDecisionStore: vi.fn(),
    createStore: vi.fn(() => ({ acceptSlackEvent, close })),
    loadConfig: vi.fn(() => config),
    log: (fields: SlackIngressLogFields) => {
      logs.push(fields);
    },
    now: () => now,
    randomId: () => correlationId,
    schedule: (task: () => Promise<void>) => {
      scheduled.push(task());
    },
  } satisfies SlackEventsHandlerDependencies;
  return {
    acceptSlackEvent,
    close,
    config,
    dependencies,
    logs,
    postEphemeral,
    scheduled,
  };
}

describe("POST /api/slack/events", () => {
  let harness: ReturnType<typeof makeDependencies>;
  let handle: ReturnType<typeof createSlackEventsHandler>;

  beforeEach(() => {
    harness = makeDependencies();
    handle = createSlackEventsHandler(harness.dependencies);
  });

  it.each([
    ["the gate is off", { slackClientApprovalEnabled: false }],
    ["the signing secret is absent", { slackSigningSecret: undefined }],
  ])("answers an empty 503 when %s", async (_label, override) => {
    harness.dependencies.loadConfig.mockReturnValue({
      ...harness.config,
      ...override,
    });
    const response = await handle(request(fixture("event-member-joined")));
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(harness.dependencies.createStore).not.toHaveBeenCalled();
    expect(harness.logs).toEqual([
      {
        elapsed_ms: 0,
        event_type: null,
        outcome: "unavailable",
        reason: "gate_closed",
      },
    ]);
  });

  it("answers an empty 503 without reading the body when configuration fails", async () => {
    harness.dependencies.loadConfig.mockImplementation(() => {
      throw new Error("SLACK_SIGNING_SECRET=leaked-detail");
    });
    const response = await handle(request(fixture("event-member-joined")));
    expect(response.status).toBe(503);
    expect(harness.logs[0]).toMatchObject({
      reason: "configuration_unavailable",
    });
    expect(JSON.stringify(harness.logs)).not.toContain("leaked-detail");
  });

  it("refuses a declared oversized body with 413 before reading it", async () => {
    const response = await handle(
      request("{}", { headers: { "Content-Length": String(64 * 1024 + 1) } }),
    );
    expect(response.status).toBe(413);
    expect(await response.text()).toBe("");
    expect(harness.acceptSlackEvent).not.toHaveBeenCalled();
  });

  it("refuses an undeclared oversized stream with 413 and invalid UTF-8 with 400", async () => {
    const oversized = await handle(request("x".repeat(64 * 1024 + 1)));
    expect(oversized.status).toBe(413);
    const invalid = await handle(
      request(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])),
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).toBe("");
    expect(harness.acceptSlackEvent).not.toHaveBeenCalled();
    expect(harness.logs.map((entry) => entry.reason)).toEqual([
      "too_large",
      "invalid_utf8",
    ]);
  });

  it.each([
    [
      "a missing signature",
      () => request(fixture("event-member-joined"), { unsigned: true }),
      "missing_headers",
    ],
    [
      "a stale timestamp",
      () =>
        request(fixture("event-member-joined"), {
          timestamp: String(now.getTime() / 1000 - 301),
        }),
      "stale_timestamp",
    ],
    [
      "a tampered body",
      () => {
        const raw = fixture("event-member-joined");
        const timestamp = String(now.getTime() / 1000);
        return request(raw.replace("U0CLIENT1", "U0CLIENT2"), {
          headers: {
            "X-Slack-Request-Timestamp": timestamp,
            "X-Slack-Signature": sign(raw, timestamp),
          },
        });
      },
      "bad_signature",
    ],
    [
      "a signature under another secret",
      () =>
        request(fixture("event-member-joined"), {
          headers: { "X-Slack-Signature": "v0=" + "0".repeat(64) },
        }),
      "bad_signature",
    ],
  ])(
    "answers an empty 401 and stores nothing for %s",
    async (_label, build, reason) => {
      const response = await handle(build());
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
      expect(harness.dependencies.createStore).not.toHaveBeenCalled();
      expect(harness.acceptSlackEvent).not.toHaveBeenCalled();
      expect(harness.logs).toEqual([
        { elapsed_ms: 0, event_type: null, outcome: "refused", reason },
      ]);
    },
  );

  it("answers the URL verification challenge as JSON without storing anything", async () => {
    const response = await handle(request(fixture("url-verification")));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      challenge:
        "synthetic-challenge-3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P",
    });
    expect(harness.dependencies.createStore).not.toHaveBeenCalled();
    expect(harness.logs[0]).toMatchObject({
      event_type: "url_verification",
      outcome: "challenge_answered",
    });
  });

  it("stores an event callback with the envelope's identity and the exact body checksum, answering 202", async () => {
    const raw = fixture("event-member-joined");
    const response = await handle(request(raw));
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
    expect(harness.acceptSlackEvent).toHaveBeenCalledWith({
      correlationId,
      eventType: "member_joined_channel",
      externalEventId: "Ev0PROVENA04",
      payload: JSON.parse(raw),
      payloadSha256: createHash("sha256").update(raw).digest("hex"),
      receivedAt: now,
    });
    expect(harness.close).toHaveBeenCalledOnce();
    expect(harness.logs).toEqual([
      {
        elapsed_ms: 0,
        event_type: "member_joined_channel",
        outcome: "accepted",
        reason: null,
      },
    ]);
  });

  it("stores a message with its subtype under one combined event type", async () => {
    const response = await handle(request(fixture("event-message-changed")));
    expect(response.status).toBe(202);
    expect(harness.acceptSlackEvent.mock.calls[0]?.[0]).toMatchObject({
      eventType: "message:message_changed",
      externalEventId: "Ev0PROVENA02",
    });
  });

  it("acknowledges a duplicate delivery with the same 202", async () => {
    harness.acceptSlackEvent.mockResolvedValue({
      outcome: "duplicate",
      webhookInboxId: inboxId,
    });
    const response = await handle(request(fixture("event-channel-archive")));
    expect(response.status).toBe(202);
    expect(harness.logs[0]).toMatchObject({
      event_type: "channel_archive",
      outcome: "duplicate",
    });
  });

  it("drops an event for a revoked Slack connection with 202 and says so in the log", async () => {
    harness.acceptSlackEvent.mockResolvedValue({
      outcome: "connection_not_found",
    });
    const response = await handle(request(fixture("event-member-left")));
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
    expect(harness.logs[0]).toMatchObject({
      event_type: "member_left_channel",
      outcome: "dropped",
      reason: "connection_not_found",
    });
  });

  it("drops a message outside every client channel with 202 and says so in the log", async () => {
    harness.acceptSlackEvent.mockResolvedValue({
      outcome: "not_client_channel",
    });
    const response = await handle(request(fixture("event-message-changed")));
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
    expect(harness.logs[0]).toMatchObject({
      event_type: "message:message_changed",
      outcome: "dropped",
      reason: "not_client_channel",
    });
  });

  it("answers 503 and closes the handle when the store refuses, so Slack retries", async () => {
    harness.acceptSlackEvent.mockRejectedValue(new Error("connection detail"));
    const response = await handle(request(fixture("event-invite-accepted")));
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect(harness.close).toHaveBeenCalledOnce();
    expect(harness.logs[0]).toMatchObject({ reason: "accept_failed" });
    expect(JSON.stringify(harness.logs)).not.toContain("connection detail");
  });

  it("acknowledges an unknown envelope with an empty 200 and stores nothing", async () => {
    const response = await handle(
      request(
        JSON.stringify({ type: "app_rate_limited", minute_rate_limited: 1 }),
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(harness.dependencies.createStore).not.toHaveBeenCalled();
    expect(harness.logs[0]).toMatchObject({
      outcome: "ignored",
      reason: "unrecognised_type",
    });
  });

  it("refuses a button press: 200 first, then one private reply after the response, storing nothing", async () => {
    let settled = false;
    let release: () => void = () => undefined;
    harness.postEphemeral.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            settled = true;
            resolve({ ok: true, value: {} });
          };
        }),
    );

    const response = await handle(
      request(interaction("block-actions-approve"), {
        contentType: "application/x-www-form-urlencoded",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(settled).toBe(false);
    expect(harness.scheduled).toHaveLength(1);
    expect(harness.dependencies.createStore).not.toHaveBeenCalled();
    expect(harness.postEphemeral).toHaveBeenCalledWith({
      channelId: "C0CHANNEL1",
      text: "Provena could not record that just now. Please try again in a minute.",
      userId: "U0CLIENT1",
    });
    release();
    await Promise.all(harness.scheduled);
    expect(harness.logs).toEqual([
      {
        elapsed_ms: 0,
        event_type: "block_actions",
        outcome: "interaction_refused",
        reason: "bad_reference",
      },
      {
        elapsed_ms: 0,
        event_type: "block_actions",
        outcome: "ephemeral_posted",
        reason: null,
      },
    ]);
  });

  it("logs a refused or failed private reply without failing the acknowledgement", async () => {
    harness.postEphemeral.mockResolvedValueOnce({
      error: "channel_not_found",
      ok: false,
    });
    const refused = await handle(
      request(interaction("block-actions-pass"), {
        contentType: "application/x-www-form-urlencoded",
      }),
    );
    expect(refused.status).toBe(200);
    harness.postEphemeral.mockRejectedValueOnce(new Error("socket detail"));
    const failed = await handle(
      request(interaction("block-actions-pass"), {
        contentType: "application/x-www-form-urlencoded",
      }),
    );
    expect(failed.status).toBe(200);
    await Promise.all(harness.scheduled);
    expect(
      harness.logs.filter((entry) => entry.outcome.startsWith("ephemeral")),
    ).toEqual([
      {
        elapsed_ms: 0,
        event_type: "block_actions",
        outcome: "ephemeral_refused",
        reason: "channel_not_found",
      },
      {
        elapsed_ms: 0,
        event_type: "block_actions",
        outcome: "ephemeral_failed",
        reason: "post_threw",
      },
    ]);
    expect(JSON.stringify(harness.logs)).not.toContain("socket detail");
  });

  it("acknowledges a window submission with 200 and posts nothing, having no channel", async () => {
    const response = await handle(
      request(interaction("view-submission-approve"), {
        contentType: "application/x-www-form-urlencoded",
      }),
    );
    expect(response.status).toBe(200);
    expect(harness.postEphemeral).not.toHaveBeenCalled();
    expect(harness.scheduled).toHaveLength(0);
    expect(harness.logs[0]).toMatchObject({
      event_type: "view_submission",
      outcome: "interaction_invalid",
      reason: "approve_note",
    });
  });

  it("never carries a Slack identifier, a body or the secret in its log line", async () => {
    await handle(request(fixture("event-message")));
    await handle(
      request(interaction("block-actions-approve"), {
        contentType: "application/x-www-form-urlencoded",
      }),
    );
    await Promise.all(harness.scheduled);
    const serialized = JSON.stringify(harness.logs);
    for (const forbidden of [
      "U0CLIENT1",
      "C0CHANNEL1",
      "Ev0PROVENA01",
      "T0PROVENA",
      "meet this candidate",
      secret,
      botToken,
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});

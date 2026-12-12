import { describe, expect, it, vi } from "vitest";

import { createSlackInboxRepository } from "../src/slack-inbox-repository.ts";

const connectionId = "22222222-2222-4222-8222-222222222222";
const inboxId = "33333333-3333-4333-8333-333333333333";
const outboxId = "44444444-4444-4444-8444-444444444444";
const correlationId = "55555555-5555-4555-8555-555555555555";
const claimToken = "66666666-6666-4666-8666-666666666666";
const channelId = "77777777-7777-4777-8777-777777777777";
const now = new Date("2026-09-22T08:00:00Z");

function executor(overrides: Partial<Record<string, unknown[]>> = {}) {
  return vi.fn(async (strings: TemplateStringsArray) => {
    const sql = strings.join("?");
    for (const [name, rows] of Object.entries(overrides)) {
      if (sql.includes(`private.${name}`)) return rows;
    }
    if (sql.includes("private.accept_slack_event")) {
      return [
        {
          outcome: "accepted",
          webhookInboxId: inboxId,
          outboxEventId: outboxId,
        },
      ];
    }
    if (sql.includes("private.claim_webhook_deliveries")) {
      return [
        {
          attemptCount: 1,
          correlationId,
          eventType: "member_joined_channel",
          id: inboxId,
          payload: { type: "event_callback" },
          provider: "slack",
          providerConnectionId: connectionId,
          receivedAt: now,
        },
      ];
    }
    if (sql.includes("private.finalize_webhook_delivery")) {
      return [{ outcome: "finalized" }];
    }
    if (sql.includes("private.record_webhook_failure")) {
      return [{ outcome: "recorded" }];
    }
    if (sql.includes("private.record_slack_invite_event")) {
      return [{ outcome: "recorded", slackChannelId: channelId }];
    }
    throw new Error("unexpected query");
  });
}

function sqlOf(execute: ReturnType<typeof executor>, name: string) {
  return execute.mock.calls
    .map(([strings]) => strings.join("?"))
    .find((sql) => sql.includes(`private.${name}`));
}

describe("slack inbox repository", () => {
  it("maps accept, claim, finalize, failure and the channel-event command", async () => {
    const execute = executor();
    const repository = createSlackInboxRepository(execute);

    await expect(
      repository.acceptSlackEvent({
        correlationId,
        eventType: "message:message_changed",
        externalEventId: "Ev0PROVENA02",
        payload: { type: "event_callback" },
        payloadSha256: "b".repeat(64),
        receivedAt: now,
      }),
    ).resolves.toEqual({
      outcome: "accepted",
      outboxEventId: outboxId,
      webhookInboxId: inboxId,
    });
    expect(sqlOf(execute, "accept_slack_event")).toMatch(
      /accept_slack_event\(\s*\?::pg_catalog\.text,\s*\?::pg_catalog\.text,\s*\?::pg_catalog\.jsonb,\s*\?::pg_catalog\.text,\s*\?::pg_catalog\.timestamptz,\s*\?::pg_catalog\.uuid\s*\)/u,
    );

    await expect(
      repository.claimSlackEvents({
        batchSize: 10,
        claimToken,
        leaseSeconds: 300,
        now,
        workerId: "process-slack-inbox-v1",
      }),
    ).resolves.toEqual([
      {
        attemptCount: 1,
        claimToken,
        correlationId,
        eventType: "member_joined_channel",
        id: inboxId,
        payload: { type: "event_callback" },
        provider: "slack",
        providerConnectionId: connectionId,
        receivedAt: now,
      },
    ]);
    expect(sqlOf(execute, "claim_webhook_deliveries")).toMatch(
      /claim_webhook_deliveries\(\s*'slack'::pg_catalog\.text,\s*\?::pg_catalog\.text,/u,
    );

    await expect(
      repository.finalizeSlackEvent({
        claimToken,
        id: inboxId,
        now,
        outcome: "informational",
      }),
    ).resolves.toBe("finalized");
    await expect(
      repository.recordSlackEventFailure({
        claimToken,
        deadLetter: false,
        errorCode: "slack_inbox_processor_failed",
        id: inboxId,
        nextAttemptAt: now,
        now,
      }),
    ).resolves.toBe("recorded");
    await expect(
      repository.recordSlackInviteEvent({
        channelExternalId: "C0CHANNEL1",
        correlationId,
        externalTeamId: "T0WARP",
        externalUserId: "U0CLIENT1",
        installationTeamId: "T0PROVENA",
        kind: "member_joined",
      }),
    ).resolves.toEqual({ outcome: "recorded", slackChannelId: channelId });
    expect(sqlOf(execute, "record_slack_invite_event")).toMatch(
      /record_slack_invite_event\(\s*\?::pg_catalog\.text,\s*\?::pg_catalog\.text,\s*\?::pg_catalog\.text,\s*\?::pg_catalog\.text,\s*\?::pg_catalog\.text,\s*\?::pg_catalog\.uuid\s*\)/u,
    );
  });

  it("returns a duplicate accept and a channel-less outcome as stored", async () => {
    const repository = createSlackInboxRepository(
      executor({
        accept_slack_event: [
          {
            outcome: "duplicate",
            webhookInboxId: inboxId,
            outboxEventId: null,
          },
        ],
        record_slack_invite_event: [
          { outcome: "unmatched", slackChannelId: null },
        ],
      }),
    );
    await expect(
      repository.acceptSlackEvent({
        correlationId,
        eventType: "channel_archive",
        externalEventId: "Ev0PROVENA07",
        payload: {},
        payloadSha256: "c".repeat(64),
        receivedAt: now,
      }),
    ).resolves.toEqual({ outcome: "duplicate", webhookInboxId: inboxId });
    await expect(
      repository.recordSlackInviteEvent({
        channelExternalId: "C0CHANNEL1",
        correlationId,
        externalTeamId: null,
        externalUserId: null,
        installationTeamId: "T0PROVENA",
        kind: "channel_archived",
      }),
    ).resolves.toEqual({ outcome: "unmatched", slackChannelId: null });
  });

  it("returns a revoked connection as its own outcome with nothing stored", async () => {
    const repository = createSlackInboxRepository(
      executor({
        accept_slack_event: [
          {
            outcome: "connection_not_found",
            webhookInboxId: null,
            outboxEventId: null,
          },
        ],
      }),
    );
    await expect(
      repository.acceptSlackEvent({
        correlationId,
        eventType: "member_left_channel",
        externalEventId: "Ev0PROVENA05",
        payload: {},
        payloadSha256: "d".repeat(64),
        receivedAt: now,
      }),
    ).resolves.toEqual({ outcome: "connection_not_found" });
  });

  it("returns a message outside every client channel as its own outcome with nothing stored", async () => {
    const repository = createSlackInboxRepository(
      executor({
        accept_slack_event: [
          {
            outcome: "not_client_channel",
            webhookInboxId: null,
            outboxEventId: null,
          },
        ],
      }),
    );
    await expect(
      repository.acceptSlackEvent({
        correlationId,
        eventType: "message",
        externalEventId: "Ev0PROVENA06",
        payload: {},
        payloadSha256: "e".repeat(64),
        receivedAt: now,
      }),
    ).resolves.toEqual({ outcome: "not_client_channel" });
  });

  it("refuses malformed input before any query", async () => {
    const execute = executor();
    const repository = createSlackInboxRepository(execute);
    const accept = {
      correlationId,
      eventType: "message:message_changed",
      externalEventId: "Ev0PROVENA02",
      payload: {},
      payloadSha256: "b".repeat(64),
      receivedAt: now,
    };
    for (const bad of [
      { ...accept, eventType: "Message" },
      { ...accept, eventType: "message:" },
      { ...accept, eventType: "message:changed:again" },
      { ...accept, externalEventId: "Ev/1" },
      { ...accept, externalEventId: "" },
      { ...accept, payloadSha256: "b".repeat(63) },
      { ...accept, correlationId: "not-a-uuid" },
    ]) {
      await expect(repository.acceptSlackEvent(bad)).rejects.toMatchObject({
        code: "invalid_input",
      });
    }
    await expect(
      repository.claimSlackEvents({
        batchSize: 10,
        claimToken,
        leaseSeconds: 60,
        now,
        workerId: "process-slack-inbox-v1",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      repository.recordSlackInviteEvent({
        channelExternalId: "C0CHANNEL1",
        correlationId,
        externalTeamId: null,
        externalUserId: "U0 CLIENT",
        installationTeamId: "T0PROVENA",
        kind: "member_joined",
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a result outside the closed contracts", async () => {
    const repository = createSlackInboxRepository(
      executor({
        claim_webhook_deliveries: [
          {
            attemptCount: 1,
            correlationId,
            eventType: "message",
            id: inboxId,
            payload: {},
            provider: "instantly",
            providerConnectionId: connectionId,
            receivedAt: now,
          },
        ],
        record_slack_invite_event: [
          { outcome: "exploded", slackChannelId: null },
        ],
      }),
    );
    await expect(
      repository.claimSlackEvents({
        batchSize: 10,
        claimToken,
        leaseSeconds: 300,
        now,
        workerId: "process-slack-inbox-v1",
      }),
    ).rejects.toMatchObject({ code: "invalid_result" });
    await expect(
      repository.recordSlackInviteEvent({
        channelExternalId: "C0CHANNEL1",
        correlationId,
        externalTeamId: null,
        externalUserId: null,
        installationTeamId: "T0PROVENA",
        kind: "channel_unshared",
      }),
    ).rejects.toMatchObject({ code: "invalid_result" });
  });

  it("maps a failed query to one opaque code", async () => {
    const repository = createSlackInboxRepository(async () => {
      throw new Error("connection detail");
    });
    await expect(
      repository.finalizeSlackEvent({
        claimToken,
        id: inboxId,
        now,
        outcome: "applied",
      }),
    ).rejects.toMatchObject({ code: "query_failed" });
  });
});

// @vitest-environment node

import { readFileSync } from "node:fs";
import path from "node:path";

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  ClaimedSlackEvent,
  OperatorAlert,
  SlackInboxProcessingStore,
  SlackInviteEventOutcome,
  TelemetryRecord,
} from "@provena/application";
import { webhookRetryDelaysMs } from "@provena/domain";
import { testUuid } from "@provena/testkit";

import {
  createProcessSlackInbox,
  processSlackInboxConcurrency,
  processSlackInboxRetries,
} from "./process-slack-inbox";

const connectionId = testUuid(0x5201);
const inboxId = testUuid(0x5202);
const correlationId = testUuid(0x5203);
const claimToken = testUuid(0x5204);
const outboxEventId = testUuid(0x5205);
const channelId = testUuid(0x5206);
const now = new Date("2026-09-22T08:00:01Z");

const fixturesDirectory = path.resolve(
  import.meta.dirname,
  "../../../../packages/contracts/test/fixtures/slack",
);

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(path.join(fixturesDirectory, `${name}.json`), "utf8"),
  ) as Record<string, unknown>;
}

function claimed(
  eventType: string,
  payload: unknown,
  overrides: Partial<ClaimedSlackEvent> = {},
): ClaimedSlackEvent {
  return Object.freeze({
    attemptCount: 1,
    claimToken,
    correlationId,
    eventType,
    id: inboxId,
    payload,
    provider: "slack",
    providerConnectionId: connectionId,
    receivedAt: now,
    ...overrides,
  });
}

class FakeStore implements SlackInboxProcessingStore {
  deliveries: readonly ClaimedSlackEvent[] = [];
  inviteOutcome: SlackInviteEventOutcome = "recorded";
  inviteThrows = false;
  claimLostOnFinalize = false;
  readonly alerts: OperatorAlert[] = [];
  readonly claims: Parameters<
    SlackInboxProcessingStore["claimSlackEvents"]
  >[0][] = [];
  readonly failures: Parameters<
    SlackInboxProcessingStore["recordSlackEventFailure"]
  >[0][] = [];
  readonly finalized: Parameters<
    SlackInboxProcessingStore["finalizeSlackEvent"]
  >[0][] = [];
  readonly invites: Parameters<
    SlackInboxProcessingStore["recordSlackInviteEvent"]
  >[0][] = [];

  claimSlackEvents = async (
    request: Parameters<SlackInboxProcessingStore["claimSlackEvents"]>[0],
  ) => {
    this.claims.push(request);
    return this.deliveries;
  };

  finalizeSlackEvent = async (
    request: Parameters<SlackInboxProcessingStore["finalizeSlackEvent"]>[0],
  ) => {
    this.finalized.push(request);
    return this.claimLostOnFinalize
      ? ("claim_lost" as const)
      : ("finalized" as const);
  };

  recordSlackEventFailure = async (
    request: Parameters<
      SlackInboxProcessingStore["recordSlackEventFailure"]
    >[0],
  ) => {
    this.failures.push(request);
    return "recorded" as const;
  };

  recordSlackInviteEvent = async (
    request: Parameters<SlackInboxProcessingStore["recordSlackInviteEvent"]>[0],
  ) => {
    this.invites.push(request);
    if (this.inviteThrows) throw new Error("connection detail");
    return {
      outcome: this.inviteOutcome,
      slackChannelId: this.inviteOutcome === "recorded" ? channelId : null,
    };
  };

  raise = async (alert: OperatorAlert) => {
    this.alerts.push(alert);
  };
}

function wake(data: Record<string, unknown>) {
  return { data, name: "provena/webhook.process.requested.v1" };
}

function envelope() {
  return {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId,
    outboxEventId,
    providerConnectionId: connectionId,
    recordId: inboxId,
    roleId: null,
    schemaVersion: 1,
  };
}

describe("process slack inbox", () => {
  let store: FakeStore;
  let telemetry: TelemetryRecord[];
  let fn: ReturnType<typeof createProcessSlackInbox>;

  beforeEach(() => {
    store = new FakeStore();
    telemetry = [];
    fn = createProcessSlackInbox(
      new Inngest({ id: "process-slack-inbox-test", isDev: true }),
      store,
      { claimToken: () => claimToken, now: () => now },
      { record: (fields) => telemetry.push(fields) },
    );
  });

  async function run(
    event: { data: unknown; name: string } = wake(envelope()),
  ) {
    return new InngestTestEngine({ function: fn }).execute({
      events: [event],
    });
  }

  it("declares the shared webhook wake, minute recovery, concurrency four and eight retries", () => {
    expect(fn.opts).toMatchObject({
      concurrency: 4,
      id: "process-slack-inbox-v1",
      retries: 8,
      triggers: [
        { event: "provena/webhook.process.requested.v1" },
        { cron: "*/1 * * * *" },
      ],
    });
    expect(fn.opts.triggers?.[0]).not.toHaveProperty("if");
    expect(processSlackInboxConcurrency).toBe(4);
    expect(processSlackInboxRetries).toBe(8);
  });

  it("refuses a malformed wake without retrying", async () => {
    const result = await run(wake({ ...envelope(), provider: "slack" }));
    expect(result.error).toMatchObject({
      message: "slack_process_event_invalid",
    });
    expect(store.claims).toHaveLength(0);
  });

  it("claims an empty batch and exits when the wake was an Instantly delivery's", async () => {
    const result = await run();
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ applied: 0, informational: 0 });
    expect(store.claims).toHaveLength(1);
    expect(store.finalized).toEqual([]);
  });

  it("claims through the Slack overload with a five-minute lease", async () => {
    await run();
    expect(store.claims).toEqual([
      {
        batchSize: 10,
        claimToken,
        leaseSeconds: 300,
        now,
        workerId: "process-slack-inbox-v1",
      },
    ]);
  });

  it.each([
    [
      "shared_channel_invite_accepted",
      "event-invite-accepted",
      {
        channelExternalId: "C0CHANNEL1",
        externalTeamId: "T0WARP",
        externalUserId: "U0CLIENT1",
        kind: "invite_accepted",
      },
    ],
    [
      "member_joined_channel",
      "event-member-joined",
      {
        channelExternalId: "C0CHANNEL1",
        externalTeamId: "T0WARP",
        externalUserId: "U0CLIENT1",
        kind: "member_joined",
      },
    ],
    [
      "member_left_channel",
      "event-member-left",
      {
        channelExternalId: "C0CHANNEL1",
        externalTeamId: "T0PROVENA",
        externalUserId: "U0PROVENA1",
        kind: "member_left",
      },
    ],
    [
      "channel_unshared",
      "event-channel-unshared",
      {
        channelExternalId: "C0CHANNEL1",
        externalTeamId: "T0WARP",
        externalUserId: null,
        kind: "channel_unshared",
      },
    ],
    [
      "channel_archive",
      "event-channel-archive",
      {
        channelExternalId: "C0CHANNEL1",
        externalTeamId: null,
        externalUserId: "U0CLIENT1",
        kind: "channel_archived",
      },
    ],
  ])(
    "records %s against the channel and finalizes it applied",
    async (eventType, fixtureName, command) => {
      store.deliveries = [claimed(eventType, fixture(fixtureName))];
      const result = await run();
      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({
        applied: 1,
        claimLost: 0,
        deadLettered: 0,
        informational: 0,
        retried: 0,
        unmatched: 0,
      });
      expect(store.invites).toEqual([
        { ...command, correlationId, installationTeamId: "T0PROVENA" },
      ]);
      expect(store.finalized).toEqual([
        { claimToken, id: inboxId, now, outcome: "applied" },
      ]);
      expect(store.failures).toEqual([]);
    },
  );

  it.each([
    ["shared_channel_invite_declined", "invite_declined", "declining_user"],
    ["channel_unarchive", "channel_unarchived", null],
  ])(
    "routes %s to %s from a synthetic envelope",
    async (eventType, kind, personKey) => {
      const base = fixture(
        eventType === "channel_unarchive"
          ? "event-channel-archive"
          : "event-invite-accepted",
      );
      const event: Record<string, unknown> = {
        ...(base.event as Record<string, unknown>),
        type: eventType,
      };
      if (personKey !== null) {
        event[personKey] = event.accepting_user;
        delete event.accepting_user;
      }
      store.deliveries = [claimed(eventType, { ...base, event })];
      const result = await run();
      expect(result.result).toMatchObject({ applied: 1 });
      expect(store.invites[0]).toMatchObject({
        channelExternalId: "C0CHANNEL1",
        kind,
      });
    },
  );

  it("passes a member_joined_channel without a team as an unknown team, calling nothing else", async () => {
    const base = fixture("event-member-joined");
    const event = { ...(base.event as Record<string, unknown>) };
    delete event.team;
    store.deliveries = [claimed("member_joined_channel", { ...base, event })];
    await run();
    expect(store.invites[0]).toMatchObject({
      externalTeamId: null,
      externalUserId: "U0CLIENT1",
      kind: "member_joined",
    });
  });

  it("finalizes the bot's own join informational when the database answers ignored_bot", async () => {
    store.inviteOutcome = "ignored_bot";
    const base = fixture("event-member-joined");
    store.deliveries = [
      claimed("member_joined_channel", {
        ...base,
        event: {
          ...(base.event as Record<string, unknown>),
          team: "T0PROVENA",
          user: "U0PROVENA1",
        },
      }),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ applied: 0, informational: 1 });
    expect(store.invites[0]).toMatchObject({ externalUserId: "U0PROVENA1" });
    expect(store.finalized).toEqual([
      { claimToken, id: inboxId, now, outcome: "informational" },
    ]);
    expect(telemetry[0]).toMatchObject({
      outcome: "accepted_without_state_change",
      reason_code: "ignored_bot",
    });
  });

  it("finalizes an event for a channel Provena does not hold as unmatched", async () => {
    store.inviteOutcome = "unmatched";
    store.deliveries = [
      claimed("channel_unshared", fixture("event-channel-unshared")),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ unmatched: 1 });
    expect(store.finalized).toEqual([
      { claimToken, id: inboxId, now, outcome: "unmatched" },
    ]);
    expect(store.alerts).toEqual([]);
  });

  it.each([
    ["message:file_share", "event-message"],
    ["message:message_changed", "event-message-changed"],
    ["message:message_deleted", "event-message-deleted"],
  ])(
    "finalizes %s informational without a channel command",
    async (eventType, fixtureName) => {
      store.deliveries = [claimed(eventType, fixture(fixtureName))];
      const result = await run();
      expect(result.result).toMatchObject({ informational: 1 });
      expect(store.invites).toEqual([]);
      expect(store.finalized).toEqual([
        { claimToken, id: inboxId, now, outcome: "informational" },
      ]);
    },
  );

  it("finalizes an event type it does not act on informational", async () => {
    const base = fixture("event-channel-archive");
    for (const [eventType, event] of [
      ["channel_shared", { channel: "C0CHANNEL1", type: "channel_shared" }],
      ["pin_added", { type: "pin_added" }],
    ] as const) {
      store = new FakeStore();
      store.deliveries = [claimed(eventType, { ...base, event })];
      fn = createProcessSlackInbox(
        new Inngest({ id: "process-slack-inbox-test", isDev: true }),
        store,
        { claimToken: () => claimToken, now: () => now },
        { record: () => undefined },
      );
      const result = await run();
      expect(result.result).toMatchObject({ informational: 1 });
      expect(store.invites).toEqual([]);
    }
  });

  it("dead-letters a stored payload that no longer parses as the envelope it was filed under", async () => {
    store.deliveries = [
      claimed("member_joined_channel", fixture("event-channel-archive")),
      claimed(
        "member_joined_channel",
        { type: "not_an_event_callback" },
        {
          id: testUuid(0x5207),
        },
      ),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ deadLettered: 2 });
    expect(store.invites).toEqual([]);
    expect(store.failures.map((failure) => failure.deadLetter)).toEqual([
      true,
      true,
    ]);
    expect(store.failures[0]).toMatchObject({
      errorCode: "invalid_slack_payload",
      nextAttemptAt: null,
    });
    expect(store.alerts[0]).toEqual({
      dedupeKey: `webhook_inbox:${inboxId}`,
      reasonCode: "invalid_slack_payload",
      subjectId: inboxId,
      subjectType: "webhook_inbox",
      type: "provider_failure",
    });
  });

  it("dead-letters an id of the wrong kind rather than retrying the database's refusal", async () => {
    const base = fixture("event-member-joined");
    store.deliveries = [
      claimed("member_joined_channel", {
        ...base,
        event: {
          ...(base.event as Record<string, unknown>),
          channel: "U0NOTACHANNEL",
        },
      }),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ deadLettered: 1 });
    expect(store.invites).toEqual([]);
    expect(store.failures[0]).toMatchObject({
      deadLetter: true,
      errorCode: "slack_identifier_invalid",
    });
  });

  it("records a retryable failure when the channel command throws, keeping the lease's claim", async () => {
    store.inviteThrows = true;
    store.deliveries = [
      claimed("member_joined_channel", fixture("event-member-joined")),
    ];
    const result = await run();
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ retried: 1 });
    expect(store.failures).toEqual([
      {
        claimToken,
        deadLetter: false,
        errorCode: "slack_inbox_processor_failed",
        id: inboxId,
        nextAttemptAt: new Date(now.getTime() + webhookRetryDelaysMs[0]!),
        now,
      },
    ]);
    expect(store.finalized).toEqual([]);
    expect(store.alerts).toEqual([]);
    expect(JSON.stringify(telemetry)).not.toContain("connection detail");
  });

  it("dead-letters after the bounded attempt budget with one operator task", async () => {
    store.inviteThrows = true;
    store.deliveries = [
      claimed("member_joined_channel", fixture("event-member-joined"), {
        attemptCount: 8,
      }),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ deadLettered: 1 });
    expect(store.failures[0]).toMatchObject({ deadLetter: true });
    expect(store.alerts).toEqual([
      {
        dedupeKey: `webhook_inbox:${inboxId}`,
        reasonCode: "webhook_attempt_budget_exhausted",
        subjectId: inboxId,
        subjectType: "webhook_inbox",
        type: "provider_failure",
      },
    ]);
  });

  it("counts a claim lost at finalization without a second write", async () => {
    store.claimLostOnFinalize = true;
    store.deliveries = [
      claimed("member_joined_channel", fixture("event-member-joined")),
    ];
    const result = await run();
    expect(result.result).toMatchObject({ claimLost: 1 });
    expect(store.failures).toEqual([]);
  });

  it("emits the content-free webhook telemetry projection per delivery", async () => {
    store.deliveries = [
      claimed(
        "shared_channel_invite_accepted",
        fixture("event-invite-accepted"),
      ),
    ];
    await run();
    expect(telemetry).toEqual([
      {
        attempt: 1,
        event_type: "shared_channel_invite_accepted",
        outcome: "applied",
        provider: "slack",
        provider_connection_id: connectionId,
        reason_code: null,
        webhook_inbox_id: inboxId,
      },
    ]);
    const serialized = JSON.stringify(telemetry);
    for (const forbidden of [
      "U0CLIENT1",
      "C0CHANNEL1",
      "client.synthetic",
      "example.invalid",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("runs the recovery scan with an empty batch when nothing is due", async () => {
    const result = await run({ data: {}, name: "inngest/scheduled.timer" });
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      applied: 0,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      retried: 0,
      unmatched: 0,
    });
    expect(store.claims).toHaveLength(1);
  });
});

// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type {
  ClaimTriageReplySendPortResult,
  ProviderIdempotencyPort,
  TriageReplySendStorePort,
} from "@provena/application";
import { unavailableSendingReply } from "@provena/integrations/outreach/instantly";
import { FakeSendingReplyPort } from "@provena/testkit";

import { createTriageReplySendPort } from "../lib/triage-reply-send";

import {
  createSendTriageReply,
  runSendTriageReply,
  type SendTriageReplyRuntime,
} from "./send-triage-reply";

const ids = {
  candidacy: "00000000-0000-4000-8000-000000000a01",
  claim: "00000000-0000-4000-8000-000000000a02",
  company: "00000000-0000-4000-8000-000000000a03",
  conversation: "00000000-0000-4000-8000-000000000a04",
  correlation: "00000000-0000-4000-8000-000000000a05",
  inbox: "00000000-0000-4000-8000-000000000a06",
  outbox: "00000000-0000-4000-8000-000000000a07",
  role: "00000000-0000-4000-8000-000000000a08",
  send: "00000000-0000-4000-8000-000000000a09",
} as const;

const memberWords = "Synthetic reply: the team works remote-first on Tuesdays.";

const claimed: ClaimTriageReplySendPortResult = {
  claim: {
    bodyText: memberWords,
    candidacyId: ids.candidacy,
    claimToken: ids.claim,
    companyId: ids.company,
    companyName: "Warp",
    conversationId: ids.conversation,
    isIntro: false,
    leaseExpiresAt: "2026-09-17T12:02:00.000Z",
    mailboxAddress: "sam@warp-talent.example",
    replyToExternalEmailId: "00000000-0000-4000-8000-000000000b01",
    roleId: ids.role,
    sendId: ids.send,
    sender: { firstName: "Sam", lastName: "Lee", title: "Head of Talent" },
    sendingInboxId: ids.inbox,
    subject: "Re: A Staff role at Warp",
  },
  outcome: "claimed",
};

type Store = Pick<
  TriageReplySendStorePort,
  "claimTriageReplySend" | "recordTriageReplySent" | "settleTriageReplySend"
>;

function store() {
  return {
    claimTriageReplySend: vi.fn<Store["claimTriageReplySend"]>(
      async () => claimed,
    ),
    recordTriageReplySent: vi.fn<Store["recordTriageReplySent"]>(async () => ({
      outcome: "recorded",
    })),
    settleTriageReplySend: vi.fn<Store["settleTriageReplySend"]>(async () => ({
      outcome: "settled",
    })),
  };
}

type EffectRecord =
  | Readonly<{ status: "held" }>
  | Readonly<{ externalId: string | null; status: "completed" }>
  | Readonly<{ errorCode: string; status: "failed" }>;

/**
 * A provider-effect store that outlives one delivery. A claim answering
 * `claimed` every time cannot tell a worker that sends once from one that
 * sends on every delivery: the second attempt has to find the first attempt's
 * completion, which is the only thing standing between a retry and a second
 * email.
 */
function idempotency(): ProviderIdempotencyPort {
  const records = new Map<string, EffectRecord>();
  return {
    claim: vi.fn(async ({ idempotencyKey }) => {
      const held = records.get(idempotencyKey);
      if (held === undefined) {
        records.set(idempotencyKey, { status: "held" });
        return { outcome: "claimed" as const };
      }
      switch (held.status) {
        case "completed":
          return { externalId: held.externalId, outcome: "completed" as const };
        case "failed":
          return {
            errorCode: held.errorCode,
            outcome: "failed_permanently" as const,
          };
        case "held":
          return { outcome: "in_flight" as const };
      }
    }),
    complete: vi.fn(async ({ externalId, idempotencyKey }) => {
      records.set(idempotencyKey, { externalId, status: "completed" });
    }),
    fail: vi.fn(async ({ errorCode, idempotencyKey }) => {
      records.set(idempotencyKey, { errorCode, status: "failed" });
    }),
    markAmbiguous: vi.fn(async () => undefined),
    release: vi.fn(async ({ idempotencyKey }) => {
      records.delete(idempotencyKey);
    }),
  };
}

function event() {
  return {
    data: {
      candidacyId: ids.candidacy,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.send,
      roleId: ids.role,
      schemaVersion: 1,
    },
    name: "provena/triage-reply.send.requested.v1",
  };
}

let database: ReturnType<typeof store>;
let reply: FakeSendingReplyPort;

function runtime(available = true): SendTriageReplyRuntime {
  return {
    available,
    ports: {
      idempotency: idempotency(),
      reply: available ? reply : unavailableSendingReply,
      store: database,
    },
  };
}

/**
 * One delivery. A second `execute` on the same engine replays the first run's
 * memoized step output, so a repeated delivery needs its own engine over the
 * same runtime — the shared ports are what carry the first attempt forward.
 */
function engineFor(delivery: SendTriageReplyRuntime) {
  return new InngestTestEngine({
    function: createSendTriageReply(
      new Inngest({ id: "send-triage-reply-test", isDev: true }),
      delivery,
    ),
  });
}

function engine(available = true) {
  return engineFor(runtime(available));
}

beforeEach(() => {
  database = store();
  reply = new FakeSendingReplyPort();
});

describe("send-triage-reply-v1", () => {
  it("shipping send holds the effect after forced loss; duplicate delivery never makes a second POST", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-19T12:00:00.000Z"));
    try {
      const network = vi.fn<typeof fetch>(async () =>
        Response.json({
          id: "email-1",
          thread_id: "thread-1",
          message_id: "message-1",
        }),
      );
      const selected = createTriageReplySendPort(
        {
          appEnv: "staging",
          instantlyApiKey: "synthetic",
          instantlyProviderExecutionEnabled: true,
          triageReplySendEnabled: true,
          triageReplyDrill: {
            sendId: ids.send,
            expiresAt: "2026-09-19T12:20:00.000Z",
          },
        },
        { fetchApi: network },
      );
      const worker = runtime();
      const guarded = {
        ...worker,
        ports: { ...worker.ports, reply: selected },
      };
      await expect(runSendTriageReply(guarded, "unrelated")).resolves.toEqual({
        outcome: "not_enabled",
      });
      expect(database.claimTriageReplySend).not.toHaveBeenCalled();
      const first = runSendTriageReply(guarded, ids.send);
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(first).resolves.toEqual({
        outcome: "ambiguous",
        code: "provider_timeout",
      });
      expect(database.settleTriageReplySend).toHaveBeenCalledWith(
        expect.objectContaining({ status: "ambiguous" }),
      );
      await expect(runSendTriageReply(guarded, ids.send)).rejects.toThrow(
        "triage_reply_effect_in_flight",
      );
      expect(network).toHaveBeenCalledTimes(1);
      expect(database.recordTriageReplySent).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("declares the architecture's id, concurrency, retries and trigger", () => {
    const fn = createSendTriageReply(
      new Inngest({ id: "send-triage-reply-test", isDev: true }),
      runtime(),
    );
    const options = (
      fn as unknown as {
        opts: {
          concurrency: unknown;
          id: string;
          retries: number;
          triggers: { event: string }[];
        };
      }
    ).opts;

    expect(options.id).toBe("send-triage-reply-v1");
    expect(options.retries).toBe(3);
    expect(options.concurrency).toEqual([
      { limit: 4 },
      { key: "event.data.recordId", limit: 1 },
    ]);
    expect(options.triggers.map((trigger) => trigger.event)).toEqual([
      "provena/triage-reply.send.requested.v1",
    ]);
  });

  it("sends once across two deliveries and puts no body, address or subject in step output", async () => {
    // One runtime behind both deliveries, so the second meets the effect the
    // first completed rather than a store that has forgotten it.
    const delivery = runtime();
    const first = await engineFor(delivery).execute({ events: [event()] });
    const second = await engineFor(delivery).execute({ events: [event()] });

    expect(first.error).toBeUndefined();
    expect(first.result).toEqual({ outcome: "sent", replayed: false });
    // The effect was already accepted, so the second delivery hands the send to
    // reconciliation rather than calling: nothing here may send a second email.
    expect(second.error).toBeUndefined();
    expect(second.result).toEqual({
      code: "provider_response_malformed",
      outcome: "ambiguous",
    });
    expect(reply.requests).toHaveLength(1);
    expect(database.recordTriageReplySent).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify([first, second]);
    expect(serialized).not.toContain("remote-first");
    expect(serialized).not.toContain("warp-talent");
    expect(serialized).not.toContain("Staff role");
  });

  it("claims nothing and calls nothing while reply sending is unavailable", async () => {
    const result = await engine(false).execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "not_enabled" });
    expect(database.claimTriageReplySend).not.toHaveBeenCalled();
    expect(reply.requests).toHaveLength(0);
  });

  it("settles an ambiguous answer and does not throw for a retry", async () => {
    reply.setScenario("ambiguous");

    const result = await engine().execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      code: "provider_timeout",
      outcome: "ambiguous",
    });
    expect(reply.requests).toHaveLength(1);
    expect(database.settleTriageReplySend).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ambiguous" }),
    );
  });

  it("retries a busy claim after the lease without calling the provider", async () => {
    database.claimTriageReplySend.mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-09-17T12:02:00.000Z",
    });

    const result = await engine().execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "triage_reply_send_claim_busy",
      name: "RetryAfterError",
    });
    expect(reply.requests).toHaveLength(0);
  });

  it("returns a claim refusal without calling the provider", async () => {
    database.claimTriageReplySend.mockResolvedValue({
      code: "person_suppressed",
      outcome: "refused",
    });

    await expect(runSendTriageReply(runtime(), ids.send)).resolves.toEqual({
      code: "person_suppressed",
      outcome: "refused",
    });
    expect(reply.requests).toHaveLength(0);
  });
});

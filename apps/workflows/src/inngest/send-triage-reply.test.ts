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

function idempotency(): ProviderIdempotencyPort {
  return {
    claim: vi.fn(async () => ({ outcome: "claimed" as const })),
    complete: vi.fn(async () => undefined),
    fail: vi.fn(async () => undefined),
    markAmbiguous: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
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

function engine(available = true) {
  return new InngestTestEngine({
    function: createSendTriageReply(
      new Inngest({ id: "send-triage-reply-test", isDev: true }),
      runtime(available),
    ),
  });
}

beforeEach(() => {
  database = store();
  reply = new FakeSendingReplyPort();
});

describe("send-triage-reply-v1", () => {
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

  it("sends once and puts no body, address or subject in step output", async () => {
    const result = await engine().execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ outcome: "sent", replayed: false });
    expect(reply.requests).toHaveLength(1);
    expect(database.recordTriageReplySent).toHaveBeenCalledTimes(1);
    const serialized = JSON.stringify(result);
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

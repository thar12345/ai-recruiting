import { describe, expect, it, vi } from "vitest";

import type {
  CompleteMessageDraftCommand,
  FailMessageDraftCommand,
  LoadMessageDraftStateQuery,
  MessageDraftStorePort,
  RequestMessageDraftCommand,
} from "@provena/application";

import {
  createTriageDraftRepository,
  type TriageDraftQueryExecutor,
} from "../src/triage-draft-repository.ts";

const safeDatabaseError = "The runtime database is unavailable.";

const ids = {
  aiRun: "66666666-6666-4666-8666-666666666666",
  authUser: "11111111-1111-4111-8111-111111111111",
  claimToken: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  conversation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  correlation: "88888888-8888-4888-8888-888888888888",
  draft: "33333333-3333-4333-8333-333333333333",
  event: "44444444-4444-4444-8444-444444444444",
  idempotency: "99999999-9999-4999-8999-999999999999",
  job: "55555555-5555-4555-8555-555555555555",
  member: "22222222-2222-4222-8222-222222222222",
  outbox: "77777777-7777-4777-8777-777777777777",
  prompt: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
} as const;

const at = "2026-09-17T09:59:00.123456+00:00";

const actor = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
});

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createTriageDraftRepository(
      execute as unknown as TriageDraftQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

function sql(execute: ReturnType<typeof vi.fn>) {
  return (execute.mock.calls[0]?.[0] as TemplateStringsArray).join("?");
}

const firstDraft: RequestMessageDraftCommand = Object.freeze({
  actor,
  complaint: null,
  conversationId: ids.conversation.toUpperCase(),
  correlationId: ids.correlation,
  draftKind: "submission_note",
  idempotencyKey: ids.idempotency,
  previousDraftId: null,
});

const regenerate = Object.freeze<RequestMessageDraftCommand>({
  ...firstDraft,
  complaint: {
    structuredFeedback: {
      complaints: ["too_generic"],
      draftKind: "submission_note",
      wantedInstead: "Lead with the Kubernetes work.",
    },
    text: "Reads like any engineer.",
  },
  previousDraftId: ids.draft,
});

const created = {
  aiRunId: ids.aiRun,
  feedbackEventId: null,
  jobId: ids.job,
  outboxEventId: ids.outbox,
  outcome: "created",
  wasReplayed: false,
};

describe("requestMessageDraft", () => {
  it("maps a first draft and sends exact arguments", async () => {
    const { execute, port } = repository([created]);

    await expect(port.requestMessageDraft(firstDraft)).resolves.toStrictEqual({
      aiRunId: ids.aiRun,
      feedbackEventId: null,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      outcome: "created",
    });
    expect(sql(execute)).toContain("from private.request_message_draft(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      ids.idempotency,
      ids.correlation,
      "submission_note",
      null,
      null,
      null,
      null,
    ]);
  });

  it("sends a regenerate's complaint and maps its replay", async () => {
    const { execute, port } = repository([
      {
        ...created,
        feedbackEventId: ids.event,
        outcome: "replayed",
        wasReplayed: true,
      },
    ]);

    await expect(port.requestMessageDraft(regenerate)).resolves.toStrictEqual({
      aiRunId: ids.aiRun,
      feedbackEventId: ids.event,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      outcome: "replayed",
    });
    expect(execute.mock.calls[0]?.slice(6)).toStrictEqual([
      "submission_note",
      ids.draft,
      JSON.stringify(["too_generic"]),
      "Reads like any engineer.",
      "Lead with the Kubernetes work.",
    ]);
  });

  it.each([
    "actor_forbidden",
    "content_unavailable",
    "draft_in_progress",
    "idempotency_conflict",
    "invalid_request",
    "no_profile_snapshot",
    "not_found",
    "prompt_unavailable",
    "thread_closed",
    "thread_unmatched",
  ])("maps %s", async (outcome) => {
    const { port } = repository([
      {
        aiRunId: null,
        feedbackEventId: null,
        jobId: null,
        outboxEventId: null,
        outcome,
        wasReplayed: false,
      },
    ]);

    await expect(port.requestMessageDraft(firstDraft)).resolves.toStrictEqual({
      outcome,
    });
  });

  it("refuses a malformed actor as forbidden without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.requestMessageDraft({
        ...firstDraft,
        actor: { ...actor, actorMemberId: "x" },
      }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a malformed key", { ...firstDraft, idempotencyKey: "x" }],
    ["an unknown kind", { ...firstDraft, draftKind: "intro_email" }],
    ["a complaint without a draft", { ...regenerate, previousDraftId: null }],
    [
      "a draft without a complaint",
      { ...firstDraft, previousDraftId: ids.draft },
    ],
    ["a malformed previous draft", { ...regenerate, previousDraftId: "x" }],
    [
      "a complaint about another kind",
      {
        ...regenerate,
        complaint: {
          ...regenerate.complaint!,
          structuredFeedback: {
            ...regenerate.complaint!.structuredFeedback,
            draftKind: "candidate_reply",
          },
        },
      },
    ],
  ])("refuses %s without querying", async (_name, command) => {
    const { execute, port } = repository([]);

    await expect(
      port.requestMessageDraft(command as RequestMessageDraftCommand),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a replay flag on a creation", [{ ...created, wasReplayed: true }]],
    [
      "a first draft with a complaint",
      [{ ...created, feedbackEventId: ids.event }],
    ],
    ["a creation without a job", [{ ...created, jobId: null }]],
    ["a refusal with a job", [{ ...created, outcome: "draft_in_progress" }]],
    ["a draft id", [{ ...created, draftId: ids.draft }]],
    ["an unknown outcome", [{ ...created, outcome: "requested" }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.requestMessageDraft(firstDraft)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

function input(overrides: Record<string, unknown> = {}) {
  return {
    candidateMessages: ["Happy to talk next week."],
    companyName: "Warp",
    draftKind: "submission_note",
    profileSnapshotText: "Priya Shah\nStaff Engineer at Acme",
    regeneration: null,
    roleTitle: "Staff Platform Engineer",
    ...overrides,
  };
}

function claimRow(overrides: Record<string, unknown> = {}) {
  return {
    aiRunId: ids.aiRun,
    antiPatterns: [],
    claimToken: ids.claimToken,
    conversationId: ids.conversation,
    draftKind: "submission_note",
    input: input(),
    jobId: ids.job,
    leaseExpiresAt: new Date("2026-09-17T10:01:00.000Z"),
    model: "gpt-5.6-luna",
    outcome: "claimed",
    outputSchema: { type: "object" },
    promptTemplate: "Write two or three sentences.",
    promptVersionId: ids.prompt,
    ...overrides,
  };
}

const emptyClaim = Object.fromEntries(
  Object.keys(claimRow()).map((key) => [key, null]),
);

const regeneration = {
  complaint: {
    structuredFeedback: {
      complaints: ["too_generic", "too_long"],
      draftKind: "submission_note",
      wantedInstead: null,
    },
    text: null,
  },
  previousDraftText: "Priya is an engineer.",
};

function replyInput(overrides: Record<string, unknown> = {}) {
  return {
    companyBrainSummary: "Builds developer tooling.",
    companyDomain: "warp.dev",
    companyName: "Warp",
    draftKind: "candidate_reply",
    messages: [
      {
        body: "Hi Priya, a Staff role at Warp.",
        direction: "outbound",
        isLatestReply: false,
        occurredAt: at,
        senderKind: "mailbox",
      },
      {
        body: "What is the team like?",
        direction: "inbound",
        isLatestReply: true,
        occurredAt: at,
        senderKind: "candidate",
      },
    ],
    regeneration: null,
    roleBrainSellingPoints: ["Remote-first engineering team"],
    roleTitle: "Staff Platform Engineer",
    schedulingUrl: "https://cal.example/warp",
    sender: { firstName: "Sam", lastName: "Lee", title: "Head of Talent" },
    ...overrides,
  };
}

const replyRegeneration = {
  complaint: {
    structuredFeedback: {
      complaints: ["wrong_tone"],
      draftKind: "candidate_reply",
      wantedInstead: "Warmer",
    },
    text: "Too formal.",
  },
  previousDraftText: "Dear candidate.",
};

describe("claimMessageDraft for a reply", () => {
  it("maps a reply claim with its anti-patterns and grounding sources", async () => {
    const { port } = repository([
      claimRow({
        antiPatterns: ["Agency-only background"],
        draftKind: "candidate_reply",
        input: replyInput({ regeneration: replyRegeneration }),
      }),
    ]);

    await expect(
      port.claimMessageDraft({ jobId: ids.job }),
    ).resolves.toMatchObject({
      claim: {
        antiPatterns: ["Agency-only background"],
        draftKind: "candidate_reply",
        input: replyInput({ regeneration: replyRegeneration }),
      },
      outcome: "claimed",
    });
  });

  it("maps a thread whose latest reply had no body and a Company with no Brain", async () => {
    const [outbound] = replyInput().messages;
    const { port } = repository([
      claimRow({
        draftKind: "candidate_reply",
        input: replyInput({
          companyBrainSummary: null,
          companyDomain: null,
          messages: [outbound],
          roleBrainSellingPoints: [],
          schedulingUrl: null,
        }),
      }),
    ]);

    await expect(
      port.claimMessageDraft({ jobId: ids.job }),
    ).resolves.toMatchObject({ outcome: "claimed" });
  });

  it.each([
    [
      "a note complaint on a reply",
      replyInput({
        regeneration: {
          ...replyRegeneration,
          complaint: {
            ...replyRegeneration.complaint,
            structuredFeedback: {
              ...replyRegeneration.complaint.structuredFeedback,
              complaints: ["too_generic"],
            },
          },
        },
      }),
    ],
    ["a note's complaint kind on a reply", replyInput({ regeneration })],
    [
      "two latest replies",
      replyInput({
        messages: replyInput().messages.map((message) => ({
          ...message,
          isLatestReply: true,
        })),
      }),
    ],
    [
      "an outbound message from the candidate",
      replyInput({
        messages: [{ ...replyInput().messages[0], senderKind: "candidate" }],
      }),
    ],
    [
      "a message without a body",
      replyInput({
        messages: [{ ...replyInput().messages[1], body: null }],
      }),
    ],
    [
      "a missing sender title",
      replyInput({ sender: { firstName: "Sam", lastName: "Lee" } }),
    ],
    ["a profile in the input", { ...replyInput(), profileSnapshotText: "x" }],
  ])("fails closed on %s", async (_name, replyClaimInput) => {
    const { port } = repository([
      claimRow({ draftKind: "candidate_reply", input: replyClaimInput }),
    ]);

    await expect(port.claimMessageDraft({ jobId: ids.job })).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("claimMessageDraft", () => {
  it("reads separately pinned Role Brain context while preserving legacy claims", async () => {
    const { port } = repository([
      claimRow({
        input: input({
          roleBrainText: "Approved outbound prospecting requirement.",
        }),
      }),
    ]);
    await expect(
      port.claimMessageDraft({ jobId: ids.job }),
    ).resolves.toMatchObject({
      claim: {
        input: { roleBrainText: "Approved outbound prospecting requirement." },
      },
    });
  });

  it("refuses malformed Role Brain context", async () => {
    const { port } = repository([
      claimRow({ input: input({ roleBrainText: { text: "role" } }) }),
    ]);
    await expect(port.claimMessageDraft({ jobId: ids.job })).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("maps a claim and sends only the job", async () => {
    const { execute, port } = repository([claimRow()]);

    await expect(
      port.claimMessageDraft({ jobId: ids.job.toUpperCase() }),
    ).resolves.toStrictEqual({
      claim: {
        aiRunId: ids.aiRun,
        antiPatterns: [],
        claimToken: ids.claimToken,
        conversationId: ids.conversation,
        draftKind: "submission_note",
        input: input(),
        jobId: ids.job,
        jsonSchema: { type: "object" },
        leaseExpiresAt: "2026-09-17T10:01:00.000Z",
        model: "gpt-5.6-luna",
        promptTemplate: "Write two or three sentences.",
        promptVersionId: ids.prompt,
      },
      outcome: "claimed",
    });
    expect(sql(execute)).toContain("from private.claim_message_draft(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([ids.job]);
  });

  it("maps a regeneration's complaint and previous text", async () => {
    const { port } = repository([claimRow({ input: input({ regeneration }) })]);

    await expect(
      port.claimMessageDraft({ jobId: ids.job }),
    ).resolves.toMatchObject({ claim: { input: { regeneration } } });
  });

  it("claims by job alone because the database clock owns the lease", () => {
    const claim: Parameters<MessageDraftStorePort["claimMessageDraft"]>[0][] = [
      { jobId: ids.job },
      {
        jobId: ids.job,
        // @ts-expect-error The lease is granted from the database clock.
        now: new Date(0),
      },
    ];
    expect(claim).toHaveLength(2);
  });

  it.each(["input_unavailable", "not_found", "stale"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository([{ ...emptyClaim, outcome }]);

      await expect(
        port.claimMessageDraft({ jobId: ids.job }),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it("maps busy with the lease expiry", async () => {
    const { port } = repository([
      {
        ...emptyClaim,
        leaseExpiresAt: new Date("2026-09-17T10:01:00.000Z"),
        outcome: "busy",
      },
    ]);

    await expect(
      port.claimMessageDraft({ jobId: ids.job }),
    ).resolves.toStrictEqual({
      outcome: "busy",
      retryAt: "2026-09-17T10:01:00.000Z",
    });
  });

  it("refuses a malformed job without querying", async () => {
    const { execute, port } = repository([]);

    await expect(port.claimMessageDraft({ jobId: "x" })).resolves.toStrictEqual(
      { outcome: "not_found" },
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["another job", claimRow({ jobId: ids.draft })],
    [
      "a reply kind with a note's input",
      claimRow({ draftKind: "candidate_reply" }),
    ],
    ["a note kind with a reply's input", claimRow({ input: replyInput() })],
    ["an unknown kind", claimRow({ draftKind: "intro_email" })],
    ["anti-patterns for a note", claimRow({ antiPatterns: ["x"] })],
    ["a Brain in the input", claimRow({ input: { ...input(), brain: "x" } })],
    [
      "an empty profile",
      claimRow({ input: input({ profileSnapshotText: "" }) }),
    ],
    [
      "a message that is not text",
      claimRow({ input: input({ candidateMessages: [null] }) }),
    ],
    [
      "a reply complaint",
      claimRow({
        input: input({
          regeneration: {
            ...regeneration,
            complaint: {
              ...regeneration.complaint,
              structuredFeedback: {
                ...regeneration.complaint.structuredFeedback,
                complaints: ["wrong_tone"],
              },
            },
          },
        }),
      }),
    ],
    [
      "a complaint with no reason",
      claimRow({
        input: input({
          regeneration: {
            ...regeneration,
            complaint: {
              structuredFeedback: {
                ...regeneration.complaint.structuredFeedback,
                complaints: [],
              },
              text: null,
            },
          },
        }),
      }),
    ],
    ["a draft id", { ...claimRow(), draftId: ids.draft }],
    ["an output schema that is not an object", claimRow({ outputSchema: [] })],
    ["busy with a token", { ...claimRow(), outcome: "busy" }],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.claimMessageDraft({ jobId: ids.job })).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

const complete: CompleteMessageDraftCommand = Object.freeze({
  aiRunId: ids.aiRun,
  claimToken: ids.claimToken,
  cost: { costMicroUsd: 11_500, status: "calculated" as const },
  inputTokenCount: 900,
  jobId: ids.job,
  outputTokenCount: 80,
  text: "Priya leads platform work at Acme.",
  unverifiedProperNouns: ["Northwind"],
});

describe("completeMessageDraft", () => {
  it("maps completed with the draft it wrote", async () => {
    const { execute, port } = repository([
      { draftId: ids.draft, outcome: "completed" },
    ]);

    await expect(port.completeMessageDraft(complete)).resolves.toStrictEqual({
      draftId: ids.draft,
      outcome: "completed",
    });
    expect(sql(execute)).toContain("from private.complete_message_draft(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.job,
      ids.aiRun,
      ids.claimToken,
      "Priya leads platform work at Acme.",
      JSON.stringify(["Northwind"]),
      900,
      80,
      11_500,
      "calculated",
    ]);
  });

  it.each([
    [{ draftId: ids.draft, outcome: "replayed" }],
    [{ draftId: null, outcome: "replayed" }],
    [{ draftId: null, outcome: "not_found" }],
    [{ draftId: null, outcome: "recoverable" }],
    [{ draftId: null, outcome: "stale" }],
  ])("maps %o", async (row) => {
    const { port } = repository([row]);

    await expect(port.completeMessageDraft(complete)).resolves.toStrictEqual(
      row,
    );
  });

  it.each([
    ["blank text", { text: "  " }],
    ["text past the bound", { text: "x".repeat(4001) }],
    ["a noun that is not text", { unverifiedProperNouns: [1] }],
    ["a negative cost", { cost: { costMicroUsd: -1, status: "calculated" } }],
    ["a calculated cost with no amount", { cost: { status: "calculated" } }],
    ["a malformed token", { claimToken: "x" }],
  ])("answers stale for %s without querying", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.completeMessageDraft({
        ...complete,
        ...overrides,
      } as unknown as CompleteMessageDraftCommand),
    ).resolves.toStrictEqual({ draftId: null, outcome: "stale" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["completed without a draft", { draftId: null, outcome: "completed" }],
    ["stale with a draft", { draftId: ids.draft, outcome: "stale" }],
    ["an unknown outcome", { draftId: null, outcome: "failed" }],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.completeMessageDraft(complete)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("failMessageDraft", () => {
  const command: FailMessageDraftCommand = Object.freeze({
    aiRunId: ids.aiRun,
    claimToken: ids.claimToken,
    errorCode: "draft_grounding_refused",
    jobId: ids.job,
    retryable: false,
  });

  it.each(["failed", "not_found", "recoverable", "replayed", "stale"])(
    "maps %s",
    async (outcome) => {
      const { execute, port } = repository([{ outcome }]);

      await expect(port.failMessageDraft(command)).resolves.toStrictEqual({
        outcome,
      });
      expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
        ids.job,
        ids.aiRun,
        ids.claimToken,
        "draft_grounding_refused",
        false,
      ]);
    },
  );

  it("never sends the retry budget's code", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.failMessageDraft({
        ...command,
        errorCode: "workflow_retries_exhausted" as never,
      }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("fails closed on an unknown outcome", async () => {
    const { port } = repository([{ outcome: "dead_lettered" }]);

    await expect(port.failMessageDraft(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("deadLetterMessageDraft", () => {
  it("maps busy and the terminal outcomes", async () => {
    const busy = repository([
      { outcome: "busy", retryAt: new Date("2026-09-17T10:01:00.000Z") },
    ]);
    await expect(
      busy.port.deadLetterMessageDraft(ids.job),
    ).resolves.toStrictEqual({
      outcome: "busy",
      retryAt: "2026-09-17T10:01:00.000Z",
    });
    expect(sql(busy.execute)).toContain(
      "from private.dead_letter_message_draft(",
    );

    for (const outcome of ["dead_lettered", "not_found", "replayed"]) {
      const { port } = repository([{ outcome, retryAt: null }]);
      await expect(port.deadLetterMessageDraft(ids.job)).resolves.toStrictEqual(
        { outcome },
      );
    }
  });

  it("fails closed on a terminal outcome with a retry time", async () => {
    const { port } = repository([
      { outcome: "dead_lettered", retryAt: new Date() },
    ]);

    await expect(port.deadLetterMessageDraft(ids.job)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("discardMessageDraft", () => {
  const discard = Object.freeze({
    actor,
    correlationId: ids.correlation,
    draftId: ids.draft.toUpperCase(),
    idempotencyKey: ids.idempotency,
  });

  it("discards a draft and sends normalized arguments", async () => {
    const { execute, port } = repository([
      { draftId: ids.draft, outcome: "discarded", wasReplayed: false },
    ]);

    await expect(port.discardMessageDraft(discard)).resolves.toStrictEqual({
      outcome: "discarded",
    });
    expect(sql(execute)).toContain("from private.discard_message_draft(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.draft,
      ids.idempotency,
      ids.correlation,
    ]);
  });

  it("maps a replay and an earlier discard", async () => {
    const { port } = repository([
      { draftId: ids.draft, outcome: "already_discarded", wasReplayed: true },
    ]);

    await expect(port.discardMessageDraft(discard)).resolves.toStrictEqual({
      outcome: "already_discarded",
    });
  });

  it.each(["actor_forbidden", "not_found", "triage_conflict"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository([
        { draftId: null, outcome, wasReplayed: false },
      ]);

      await expect(port.discardMessageDraft(discard)).resolves.toStrictEqual({
        outcome,
      });
    },
  );

  it("refuses malformed input without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.discardMessageDraft({ ...discard, draftId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      port.discardMessageDraft({
        ...discard,
        actor: { ...actor, actorMemberId: "x" },
      }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "another draft",
      { draftId: ids.job, outcome: "discarded", wasReplayed: false },
    ],
    [
      "a refusal naming a draft",
      { draftId: ids.draft, outcome: "not_found", wasReplayed: false },
    ],
    [
      "an unknown outcome",
      { draftId: ids.draft, outcome: "deleted", wasReplayed: false },
    ],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.discardMessageDraft(discard)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("loadMessageDraftState", () => {
  const query: LoadMessageDraftStateQuery = Object.freeze({
    actor,
    conversationId: ids.conversation,
    draftKind: "submission_note",
  });

  const job = {
    attemptNumber: 2,
    createdAt: at,
    errorCode: null,
    jobId: ids.job,
    sourceReplyMessageId: ids.event,
    status: "succeeded",
    triggerKind: "regenerate",
  };
  const draft = {
    draftId: ids.draft,
    regeneratedFromDraftId: ids.event,
    sourceReplyMessageId: ids.event,
    sources: [
      { label: "profile", type: "profile_snapshot" },
      { label: "reply", type: "message" },
    ],
    status: "suggested",
    text: "Priya leads platform work at Acme.",
    unverifiedProperNouns: [],
  };
  const included = {
    clientReviewEnabled: true,
    linkedinUrl: null,
    profileSnapshotAvailable: true,
    transcriptMessageCount: 3,
  };

  function document(overrides: Record<string, unknown> = {}) {
    return [
      {
        result: {
          draft,
          generatedAt: at,
          included,
          job,
          outcome: "loaded",
          schemaVersion: 1,
          ...overrides,
        },
      },
    ];
  }

  it("maps the job, draft and what a submission would include", async () => {
    const { execute, port } = repository(document());

    await expect(port.loadMessageDraftState(query)).resolves.toStrictEqual({
      draft,
      generatedAt: at,
      included,
      job,
      outcome: "loaded",
    });
    expect(sql(execute)).toContain(
      "select private.load_triage_message_draft_state(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      "submission_note",
    ]);
  });

  it("maps nothing requested yet", async () => {
    const { port } = repository(document({ draft: null, job: null }));

    await expect(port.loadMessageDraftState(query)).resolves.toMatchObject({
      draft: null,
      job: null,
    });
  });

  it.each([
    ["failed", "provider_timeout"],
    ["dead_lettered", "workflow_retries_exhausted"],
  ])("maps a %s job with its code", async (status, errorCode) => {
    const { port } = repository(
      document({ job: { ...job, errorCode, status } }),
    );

    await expect(port.loadMessageDraftState(query)).resolves.toMatchObject({
      job: { errorCode, status },
    });
  });

  it("maps a reply draft's thread and Brain sources", async () => {
    const sources = [
      { label: "thread", type: "message" },
      { label: "role_brain", type: "role_brain_version" },
      { label: "company_brain", type: "company_brain_version" },
    ];
    const { port } = repository(document({ draft: { ...draft, sources } }));

    await expect(
      port.loadMessageDraftState({ ...query, draftKind: "candidate_reply" }),
    ).resolves.toMatchObject({ draft: { sources } });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "thread_unmatched",
  ])("maps %s", async (outcome) => {
    const { port } = repository([{ result: { outcome, schemaVersion: 1 } }]);

    await expect(port.loadMessageDraftState(query)).resolves.toStrictEqual({
      outcome,
    });
  });

  it("refuses malformed input without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.loadMessageDraftState({ ...query, conversationId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      port.loadMessageDraftState({
        ...query,
        draftKind: "intro_email" as never,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    await expect(
      port.loadMessageDraftState({
        ...query,
        actor: { ...actor, actorAuthUserId: "x" },
      }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown job status", { job: { ...job, status: "queued" } }],
    ["a failed job without a code", { job: { ...job, status: "failed" } }],
    [
      "a failed job with the retry budget's code",
      {
        job: {
          ...job,
          errorCode: "workflow_retries_exhausted",
          status: "failed",
        },
      },
    ],
    [
      "a succeeded job with a code",
      { job: { ...job, errorCode: "provider_timeout" } },
    ],
    ["an unknown trigger", { job: { ...job, triggerKind: "retry" } }],
    ["a discarded draft", { draft: { ...draft, status: "discarded" } }],
    ["an empty draft", { draft: { ...draft, text: "" } }],
    [
      "a mismatched source label",
      {
        draft: {
          ...draft,
          sources: [{ label: "reply", type: "profile_snapshot" }],
        },
      },
    ],
    [
      "a Brain source",
      {
        draft: {
          ...draft,
          sources: [{ label: "brain", type: "role_brain_version" }],
        },
      },
    ],
    [
      "a mailbox source",
      {
        draft: {
          ...draft,
          sources: [{ label: "mailbox", type: "sending_inbox" }],
        },
      },
    ],
    [
      "a negative transcript count",
      { included: { ...included, transcriptMessageCount: -1 } },
    ],
    ["a note body in the job", { job: { ...job, text: "x" } }],
  ])("fails closed on %s", async (_name, overrides) => {
    const { port } = repository(document(overrides));

    await expect(port.loadMessageDraftState(query)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

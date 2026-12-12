import { createSlackClientReadRepository } from "../src/slack-client-read-repository.ts";
import { describe, expect, it, vi } from "vitest";

import type { LoadTriageInboxQuery } from "@provena/application";

import {
  createTriageReadRepository,
  type TriageReadQueryExecutor,
} from "../src/triage-read-repository.ts";

const safeDatabaseError = "The runtime database is unavailable.";

const ids = {
  authUser: "11111111-1111-4111-8111-111111111111",
  candidacy: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  company: "77777777-7777-4777-8777-777777777777",
  conversation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  antiPattern: "99999999-9999-4999-8999-999999999999",
  event: "66666666-6666-4666-8666-666666666666",
  member: "22222222-2222-4222-8222-222222222222",
  outbound: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  person: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  reply: "33333333-3333-4333-8333-333333333333",
  role: "44444444-4444-4444-8444-444444444444",
  second: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
} as const;

const actor = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
});

const at = "2026-09-17T09:59:00.123456+00:00";

function repository(document: unknown) {
  const execute = vi.fn().mockResolvedValue([{ result: document }]);
  return {
    execute,
    port: createTriageReadRepository(
      execute as unknown as TriageReadQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

function sql(execute: ReturnType<typeof vi.fn>) {
  return (execute.mock.calls[0]?.[0] as TemplateStringsArray).join("?");
}

const refusal = (outcome: string) => ({ outcome, schemaVersion: 1 });

function facts(overrides: Record<string, unknown> = {}) {
  return {
    classificationJobLive: false,
    classificationState: "labelled",
    closeOutcome: null,
    currentLabel: "interested",
    currentLabelSource: "ai",
    edgeTag: null,
    handledAt: null,
    latestInboundContentAvailable: true,
    latestReplyFromDifferentAddress: false,
    providerStopPending: false,
    reopenedAt: null,
    status: "open",
    triageState: "unread",
    ...overrides,
  };
}

function inboxRow(overrides: Record<string, unknown> = {}) {
  return {
    candidateName: "Priya Shah",
    channel: "email",
    companyId: ids.company,
    companyName: "Warp",
    conversationId: ids.conversation,
    facts: facts(),
    lastActivityAt: at,
    latestMessageDirection: "inbound",
    receivingMailboxAddress: null,
    roleId: ids.role,
    roleTitle: "Staff Platform Engineer",
    senderAddress: null,
    snippet: "Happy to talk next week.",
    subject: "Platform role at Warp",
    unread: true,
    ...overrides,
  };
}

const cursor = {
  companyId: ids.company,
  conversationId: ids.conversation,
  groupLastActivityAt: at,
  lastInboundAt: at,
  roleId: ids.role,
  unread: true,
};

function inboxDocument(overrides: Record<string, unknown> = {}) {
  return {
    actorHasAssignedRoles: true,
    generatedAt: "2026-09-17T10:00:00+00:00",
    nextCursor: null,
    outcome: "loaded",
    rows: [inboxRow()],
    schemaVersion: 1,
    ...overrides,
  };
}

const inboxQuery: LoadTriageInboxQuery = Object.freeze({
  actor,
  companyId: null,
  cursor: null,
  includeClosed: false,
  limit: 1,
  roleId: null,
  scope: "my_roles",
  search: "  priya ",
  tab: "interested",
});

describe("loadTriageInbox", () => {
  it("maps a page, keeping the database's timestamps verbatim", async () => {
    const { execute, port } = repository(inboxDocument({ nextCursor: cursor }));

    await expect(port.loadTriageInbox(inboxQuery)).resolves.toStrictEqual({
      actorHasAssignedRoles: true,
      generatedAt: "2026-09-17T10:00:00+00:00",
      nextCursor: cursor,
      outcome: "loaded",
      rows: [inboxRow()],
    });
    expect(sql(execute)).toContain("select private.load_triage_inbox(");
    expect(sql(execute)).toContain("?::pg_catalog.jsonb");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      "my_roles",
      "interested",
      null,
      null,
      "  priya ",
      false,
      null,
      1,
    ]);
  });

  it("keeps a handled row with pending exact-message review when closed threads are hidden", async () => {
    const row = inboxRow({
      pendingHistoricalReplyReview: true,
      unread: false,
      facts: facts({
        triageState: "handled",
        handledAt: at,
        closeOutcome: "declined",
      }),
    });
    const { port } = repository(inboxDocument({ rows: [row] }));
    await expect(port.loadTriageInbox(inboxQuery)).resolves.toMatchObject({
      outcome: "loaded",
      rows: [row],
    });
  });
  it.each([false, null, "true", 1, undefined])(
    "rejects malformed pending review marker %j",
    async (marker) => {
      const { port } = repository(
        inboxDocument({
          rows: [inboxRow({ pendingHistoricalReplyReview: marker })],
        }),
      );
      await expect(port.loadTriageInbox(inboxQuery)).rejects.toThrow(
        safeDatabaseError,
      );
    },
  );

  it("sends a cursor back with exactly its six keys", async () => {
    const { execute, port } = repository(inboxDocument());

    await port.loadTriageInbox({
      ...inboxQuery,
      companyId: ids.company.toUpperCase(),
      cursor,
      limit: 2,
    });
    const bound = execute.mock.calls[0]?.slice(1) as unknown[];
    expect(bound[4]).toBe(ids.company);
    expect(JSON.parse(bound[8] as string)).toStrictEqual(cursor);
  });

  it("maps an unmatched row with no resolved Role", async () => {
    const row = inboxRow({
      candidateName: null,
      companyId: null,
      companyName: null,
      facts: facts({
        classificationState: "not_requested",
        currentLabel: null,
        currentLabelSource: null,
        status: "unmatched",
      }),
      receivingMailboxAddress: "sam@mail.warp.example",
      roleId: null,
      roleTitle: null,
      senderAddress: "someone@example.com",
      snippet: null,
    });
    const { port } = repository(inboxDocument({ rows: [row] }));

    await expect(
      port.loadTriageInbox({
        ...inboxQuery,
        scope: "all_roles",
        tab: "unmatched",
      }),
    ).resolves.toMatchObject({ outcome: "loaded", rows: [row] });
  });

  it.each(["actor_forbidden", "invalid_request"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository(refusal(outcome));

      await expect(port.loadTriageInbox(inboxQuery)).resolves.toStrictEqual({
        outcome,
      });
    },
  );

  it.each([
    [
      "a malformed actor",
      { actor: { ...actor, actorMemberId: "x" } },
      "actor_forbidden",
    ],
    ["an unknown scope", { scope: "team" }, "invalid_request"],
    ["an unknown tab", { tab: "closed" }, "invalid_request"],
    ["a zero limit", { limit: 0 }, "invalid_request"],
    ["a limit over 50", { limit: 51 }, "invalid_request"],
    ["a long search", { search: "x".repeat(201) }, "invalid_request"],
    ["a malformed Role filter", { roleId: "x" }, "invalid_request"],
    [
      "a cursor with an extra key",
      { cursor: { ...cursor, page: 2 } },
      "invalid_request",
    ],
    [
      "a cursor with a bad time",
      { cursor: { ...cursor, lastInboundAt: "later" } },
      "invalid_request",
    ],
  ])("refuses %s without querying", async (_name, overrides, outcome) => {
    const { execute, port } = repository(inboxDocument());

    await expect(
      port.loadTriageInbox({
        ...inboxQuery,
        ...overrides,
      } as LoadTriageInboxQuery),
    ).resolves.toStrictEqual({ outcome });
    expect(execute).not.toHaveBeenCalled();
  });

  it("accepts a search that is within bounds once trimmed", async () => {
    const { execute, port } = repository(inboxDocument());

    await port.loadTriageInbox({
      ...inboxQuery,
      search: ` ${"x".repeat(200)} `,
    });
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each([
    ["an unknown outcome", { outcome: "loading", schemaVersion: 1 }],
    ["another schema version", inboxDocument({ schemaVersion: 2 })],
    ["a refusal with rows", { ...refusal("invalid_request"), rows: [] }],
    [
      "a body on a row",
      inboxDocument({ rows: [{ ...inboxRow(), body: "x" }] }),
    ],
    [
      "more rows than the limit",
      inboxDocument({
        rows: [inboxRow(), inboxRow({ conversationId: ids.second })],
      }),
    ],
    [
      "a long snippet",
      inboxDocument({ rows: [inboxRow({ snippet: "x".repeat(121) })] }),
    ],
    [
      "a row from another tab",
      inboxDocument({
        rows: [inboxRow({ facts: facts({ currentLabel: "other" }) })],
      }),
    ],
    [
      "a closed row when closed are hidden",
      inboxDocument({
        rows: [
          inboxRow({
            facts: facts({
              closeOutcome: "declined",
              handledAt: at,
              triageState: "handled",
            }),
            unread: false,
          }),
        ],
      }),
    ],
    [
      "an unread flag that disagrees",
      inboxDocument({ rows: [inboxRow({ unread: false })] }),
    ],
    [
      "a matched row without a Company",
      inboxDocument({ rows: [inboxRow({ companyId: null })] }),
    ],
    [
      "a fact outside the closed set",
      inboxDocument({
        rows: [inboxRow({ facts: facts({ edgeTag: "out_of_office" }) })],
      }),
    ],
    [
      "a fourteenth fact",
      inboxDocument({
        rows: [inboxRow({ facts: { ...facts(), badge: null } })],
      }),
    ],
    [
      "a cursor before the page is full",
      inboxDocument({ nextCursor: cursor, rows: [] }),
    ],
    [
      "a cursor that is not the last row",
      inboxDocument({ nextCursor: { ...cursor, conversationId: ids.second } }),
    ],
    [
      "a cursor with a missing key",
      inboxDocument({ nextCursor: { ...cursor, unread: undefined } }),
    ],
    ["an unparseable generation time", inboxDocument({ generatedAt: "now" })],
  ])("fails closed on %s", async (_name, document) => {
    const { port } = repository(document);

    await expect(port.loadTriageInbox(inboxQuery)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("fails closed on a result that is not one document row", async () => {
    const execute = vi.fn().mockResolvedValue([]);
    const port = createTriageReadRepository(
      execute as unknown as TriageReadQueryExecutor,
      () => new Error(safeDatabaseError),
    );

    await expect(port.loadTriageInbox(inboxQuery)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("rejects a Company filter the rows ignore", async () => {
    const { port } = repository(inboxDocument());

    await expect(
      port.loadTriageInbox({ ...inboxQuery, companyId: ids.second }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("loadTriageCounts", () => {
  const counts = {
    actorHasAssignedRoles: false,
    counts: { interested: 2, not_interested: 0, other: 5, unmatched: 1 },
    generatedAt: at,
    linkedinReviewCount: 0,
    outcome: "loaded",
    schemaVersion: 1,
  };

  it("maps the four counts", async () => {
    const { execute, port } = repository(counts);

    await expect(
      port.loadTriageCounts({
        actor,
        companyId: ids.company,
        roleId: null,
        scope: "all_roles",
        search: null,
      }),
    ).resolves.toStrictEqual({
      actorHasAssignedRoles: false,
      counts: { interested: 2, not_interested: 0, other: 5, unmatched: 1 },
      generatedAt: at,
      linkedinReviewCount: 0,
      outcome: "loaded",
    });
    expect(sql(execute)).toContain("select private.load_triage_counts(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      "all_roles",
      ids.company,
      null,
      null,
    ]);
  });

  it.each(["actor_forbidden", "invalid_request"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository(refusal(outcome));

      await expect(
        port.loadTriageCounts({
          actor,
          companyId: null,
          roleId: null,
          scope: "my_roles",
          search: null,
        }),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it.each([
    [
      "a missing tab",
      { ...counts, counts: { interested: 1, other: 1, unmatched: 1 } },
    ],
    ["a closed tab", { ...counts, counts: { ...counts.counts, closed: 1 } }],
    [
      "a negative count",
      { ...counts, counts: { ...counts.counts, other: -1 } },
    ],
    ["a text count", { ...counts, counts: { ...counts.counts, other: "5" } }],
    ["rows", { ...counts, rows: [] }],
  ])("fails closed on %s", async (_name, document) => {
    const { port } = repository(document);

    await expect(
      port.loadTriageCounts({
        actor,
        companyId: null,
        roleId: null,
        scope: "my_roles",
        search: null,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("loadTriageBadge", () => {
  it("maps the count", async () => {
    const { execute, port } = repository({
      count: 3,
      generatedAt: at,
      linkedinReviewCount: 2,
      outcome: "loaded",
      schemaVersion: 1,
    });

    await expect(port.loadTriageBadge(actor)).resolves.toStrictEqual({
      count: 3,
      generatedAt: at,
      linkedinReviewCount: 2,
      outcome: "loaded",
    });
    expect(sql(execute)).toContain("select private.load_triage_badge(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
    ]);
  });

  it("maps actor_forbidden and refuses a malformed actor locally", async () => {
    const { execute, port } = repository(refusal("actor_forbidden"));

    await expect(port.loadTriageBadge(actor)).resolves.toStrictEqual({
      outcome: "actor_forbidden",
    });
    await expect(
      port.loadTriageBadge({ ...actor, actorAuthUserId: "x" }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each([
    ["invalid_request", refusal("invalid_request")],
    [
      "a fractional count",
      {
        count: 1.5,
        generatedAt: at,
        linkedinReviewCount: 0,
        outcome: "loaded",
        schemaVersion: 1,
      },
    ],
    [
      "a missing LinkedIn review count",
      { count: 1, generatedAt: at, outcome: "loaded", schemaVersion: 1 },
    ],
    [
      "messages",
      {
        count: 1,
        generatedAt: at,
        linkedinReviewCount: 0,
        messages: [],
        outcome: "loaded",
        schemaVersion: 1,
      },
    ],
  ])("fails closed on %s", async (_name, document) => {
    const { port } = repository(document);

    await expect(port.loadTriageBadge(actor)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

function threadMessage(overrides: Record<string, unknown> = {}) {
  return {
    addressDiffers: false,
    body: "Happy to talk next week.",
    contentAvailable: true,
    direction: "inbound",
    isReply: true,
    messageId: ids.reply,
    occurredAt: at,
    recipientAddress: "sam@mail.warp.example",
    senderAddress: "priya@example.com",
    senderDisplayName: "Priya Shah",
    senderKind: "candidate",
    stepCount: null,
    stepPosition: null,
    subject: "Re: Platform role at Warp",
    ...overrides,
  };
}

const outboundMessage = threadMessage({
  body: "Would you be open to a chat?",
  direction: "outbound",
  isReply: false,
  messageId: ids.outbound,
  occurredAt: "2026-09-10T09:00:00+00:00",
  recipientAddress: null,
  senderAddress: "sam@mail.warp.example",
  senderDisplayName: "Sam Lee",
  senderKind: "mailbox",
  stepCount: 3,
  stepPosition: 1,
  subject: "Platform role at Warp",
});

function thread(overrides: Record<string, unknown> = {}) {
  return {
    channel: "email",
    acknowledgement: {
      handoffState: "accepted",
      outcome: "accepted",
      refused: false,
    },
    actionRow: {
      latestReplySend: null,
      introSendEligible: false,
      mailboxUsable: true,
      providerConnected: true,
      recipientSuppressed: false,
      recipientUnverified: false,
      replyComposer: {
        answerableReplyMessageId: ids.conversation,
        sender: {
          address: "sam@mail.warp.example",
          firstName: "Sam",
          lastName: "Lee",
          title: "Head of Talent",
        },
        subject: "Re: Platform role at Warp",
      },
      replySendBlockedBySiblingThread: false,
      submissionInFlight: false,
    },
    availability: {
      closingDetails: true,
      replySend: true,
      submission: true,
      unmatchedLinking: true,
    },
    candidacyId: ids.candidacy,
    candidate: {
      currentCompanyName: "Acme",
      currentTitle: "Engineer",
      name: "Priya Shah",
      suppressed: false,
    },
    classification: {
      attemptNumber: 1,
      errorCode: null,
      jobLive: false,
      predictedLabel: "interested",
      rationale: "Asks to schedule a call.",
      state: "labelled",
    },
    closing: {
      chips: null,
      closeOutcome: null,
      closeReasonSource: null,
      closeReasonSummary: null,
      handledAt: null,
      handledByDisplayName: null,
      reopenedAt: null,
      reopenedFromOutcome: null,
      submissionId: null,
      submissionNote: null,
      text: null,
    },
    companyId: ids.company,
    companyName: "Warp",
    companySlug: "warp",
    conversationId: ids.conversation,
    declineAntiPatterns: [
      { itemId: ids.antiPattern, text: "Only agency experience" },
    ],
    edgeTag: {
      alternateAddress: null,
      detail: "Forwarded to a colleague.",
      taggedAt: at,
      taggedByDisplayName: "Sam Lee",
      type: "referral",
    },
    facts: facts({ edgeTag: "referral" }),
    label: {
      current: "interested",
      latestMemberLabelEventId: null,
      setAt: at,
      setByMemberDisplayName: null,
      source: "ai",
    },
    latestReplyMessageId: ids.reply,
    messages: [outboundMessage, threadMessage()],
    operatorTasks: {
      acknowledgementRefusedOpen: false,
      handoffBudgetExhaustedOpen: false,
      intakeFailedOpen: false,
      stopUnconfirmedOpen: false,
      threadIdentityConflictOpen: false,
      unattributedInboundOpen: false,
    },
    ownerActive: true,
    personId: ids.person,
    receivingMailboxAddress: null,
    roleId: ids.role,
    roleTitle: "Staff Platform Engineer",
    roleSchedulingUrl: "https://cal.example/sam",
    introSentAt: null,
    sequence: {
      heldRoles: [{ roleId: ids.second, roleTitle: "Data Engineer" }],
      stoppedAt: at,
    },
    status: "open",
    subject: "Platform role at Warp",
    triageLockVersion: 4,
    triageState: "unread",
    ...overrides,
  };
}

function threadDocument(threadValue: unknown = thread()) {
  return {
    generatedAt: at,
    outcome: "loaded",
    schemaVersion: 1,
    thread: threadValue,
  };
}

const queuedSend = {
  ambiguous: false,
  bodyText: null,
  createdAt: at,
  errorCode: null,
  isIntro: false,
  live: true,
  onThisThread: true,
  sendId: ids.conversation,
  sentAt: null,
  sentByMemberDisplayName: "Sam Lee",
  status: "queued",
};

describe("loadTriageThread reply-send facts", () => {
  const query = { actor, conversationId: ids.conversation };

  it.each([
    ["a queued send", queuedSend],
    [
      "a failed send keeping its text",
      {
        ...queuedSend,
        bodyText: "Happy to share more.",
        errorCode: "provider_rate_limited",
        live: false,
        status: "failed",
      },
    ],
    [
      "a refused send",
      {
        ...queuedSend,
        bodyText: "Happy to share more.",
        errorCode: "recipient_unverified",
        live: false,
        status: "refused",
      },
    ],
    [
      "an ambiguous send",
      { ...queuedSend, ambiguous: true, status: "ambiguous" },
    ],
    ["a sent send", { ...queuedSend, live: false, sentAt: at, status: "sent" }],
  ])("maps %s", async (_name, latestReplySend) => {
    const actionRow = { ...thread().actionRow, latestReplySend };
    const { port } = repository(threadDocument(thread({ actionRow })));

    await expect(port.loadTriageThread(query)).resolves.toMatchObject({
      thread: { actionRow },
    });
  });

  it("maps a sibling thread's live send blocking this one and no mailbox", async () => {
    const actionRow = {
      ...thread().actionRow,
      latestReplySend: { ...queuedSend, onThisThread: false },
      replyComposer: {
        answerableReplyMessageId: null,
        sender: null,
        subject: null,
      },
      replySendBlockedBySiblingThread: true,
    };
    const { port } = repository(threadDocument(thread({ actionRow })));

    await expect(port.loadTriageThread(query)).resolves.toMatchObject({
      thread: { actionRow },
    });
  });
});

describe("loadTriageThread", () => {
  const query = { actor, conversationId: ids.conversation };

  it("maps the full thread", async () => {
    const { execute, port } = repository(threadDocument());

    const expected = thread();
    await expect(port.loadTriageThread(query)).resolves.toStrictEqual({
      generatedAt: at,
      outcome: "loaded",
      thread: {
        ...expected,
        messages: [outboundMessage, threadMessage()],
      },
    });
    expect(sql(execute)).toContain("select private.load_triage_thread(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
    ]);
  });

  it("maps an unmatched thread with no candidate or tag", async () => {
    const unmatchedReply = threadMessage({
      recipientAddress: "sam@mail.warp.example",
      senderAddress: "someone@example.com",
      senderDisplayName: null,
      senderKind: "unmatched_sender",
      stepCount: null,
    });
    const { port } = repository(
      threadDocument(
        thread({
          candidacyId: null,
          candidate: null,
          actionRow: {
            latestReplySend: null,
            introSendEligible: false,
            mailboxUsable: null,
            providerConnected: null,
            recipientSuppressed: null,
            recipientUnverified: null,
            replyComposer: null,
            replySendBlockedBySiblingThread: null,
            submissionInFlight: null,
          },
          companyId: null,
          companyName: null,
          companySlug: null,
          declineAntiPatterns: null,
          edgeTag: null,
          facts: facts({
            classificationState: "not_requested",
            currentLabel: null,
            currentLabelSource: null,
            status: "unmatched",
          }),
          classification: {
            attemptNumber: null,
            errorCode: null,
            jobLive: false,
            predictedLabel: null,
            rationale: null,
            state: "not_requested",
          },
          label: {
            current: null,
            latestMemberLabelEventId: null,
            setAt: null,
            setByMemberDisplayName: null,
            source: null,
          },
          messages: [unmatchedReply],
          personId: null,
          receivingMailboxAddress: "sam@mail.warp.example",
          roleId: null,
          roleTitle: null,
          sequence: { heldRoles: [], stoppedAt: null },
          status: "unmatched",
          acknowledgement: {
            handoffState: null,
            outcome: null,
            refused: false,
          },
        }),
      ),
    );

    await expect(port.loadTriageThread(query)).resolves.toMatchObject({
      outcome: "loaded",
      thread: { candidate: null, edgeTag: null, status: "unmatched" },
    });
  });

  const handled = {
    handledAt: at,
    handledByDisplayName: "Sam Lee",
  };

  function closedThread(
    closing: Record<string, unknown>,
    overrides: Record<string, unknown> = {},
  ) {
    const closeOutcome = closing.closeOutcome as string;
    return thread({
      closing: { ...thread().closing, ...handled, ...closing },
      facts: facts({
        closeOutcome,
        edgeTag: "referral",
        handledAt: at,
        triageState: "handled",
      }),
      triageState: "handled",
      ...overrides,
    });
  }

  it("maps a Decline's standard and anti-pattern chips with its summary", async () => {
    const closing = {
      chips: [
        { code: "too_senior", kind: "standard", label: null },
        {
          code: ids.antiPattern,
          kind: "anti_pattern",
          label: "Only agency experience",
        },
      ],
      closeOutcome: "declined",
      closeReasonSource: "chip",
      closeReasonSummary: "too_senior",
      text: "Wants a VP title.",
    };
    const { port } = repository(threadDocument(closedThread(closing)));

    await expect(port.loadTriageThread(query)).resolves.toMatchObject({
      outcome: "loaded",
      thread: { closing: { ...handled, ...closing } },
    });
  });

  it("maps a Decline given as text alone with no chips", async () => {
    const closing = {
      chips: [],
      closeOutcome: "declined",
      closeReasonSource: "text",
      closeReasonSummary: "Wants a VP title.",
      text: "Wants a VP title.",
    };
    const { port } = repository(threadDocument(closedThread(closing)));

    await expect(port.loadTriageThread(query)).resolves.toMatchObject({
      thread: { closing },
    });
  });

  it("maps a dismissal's note", async () => {
    const closing = {
      closeOutcome: "dismissed",
      closeReasonSource: "text",
      closeReasonSummary: "Recruiter spam.",
      text: "Recruiter spam.",
    };
    const { port } = repository(threadDocument(closedThread(closing)));

    await expect(port.loadTriageThread(query)).resolves.toMatchObject({
      thread: { closing },
    });
  });

  it("maps Not interested with an unconfirmed provider stop", async () => {
    const value = closedThread(
      {
        chips: [{ code: "not_looking", kind: "standard", label: null }],
        closeOutcome: "not_interested",
        closeReasonSource: "chip",
        closeReasonSummary: "not_looking",
      },
      {
        operatorTasks: { ...thread().operatorTasks, stopUnconfirmedOpen: true },
      },
    );
    const { port } = repository(threadDocument(value));

    await expect(port.loadTriageThread(query)).resolves.toMatchObject({
      thread: { operatorTasks: { stopUnconfirmedOpen: true } },
    });
  });

  it("maps a submission note, including after the thread reopened", async () => {
    const closing = {
      closeOutcome: "submitted",
      submissionId: ids.event,
      submissionNote: "Strong platform background.",
    };
    const { port } = repository(threadDocument(closedThread(closing)));

    await expect(port.loadTriageThread(query)).resolves.toMatchObject({
      thread: { closing },
    });

    const reopened = thread({
      actionRow: { ...thread().actionRow, submissionInFlight: true },
      closing: {
        ...thread().closing,
        ...closing,
        ...handled,
        reopenedAt: at,
        reopenedFromOutcome: "submitted",
      },
      facts: facts({ closeOutcome: "submitted", edgeTag: "referral" }),
    });
    const second = repository(threadDocument(reopened));
    await expect(second.port.loadTriageThread(query)).resolves.toMatchObject({
      thread: { actionRow: { submissionInFlight: true } },
    });
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository(refusal(outcome));

      await expect(port.loadTriageThread(query)).resolves.toStrictEqual({
        outcome,
      });
    },
  );

  it("refuses malformed input without querying", async () => {
    const { execute, port } = repository(threadDocument());

    await expect(
      port.loadTriageThread({ ...query, conversationId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      port.loadTriageThread({
        ...query,
        actor: { ...actor, actorMemberId: "x" },
      }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    expect(execute).not.toHaveBeenCalled();
  });

  const base = thread();
  it.each([
    ["another conversation", thread({ conversationId: ids.second })],
    ["a status the facts contradict", thread({ status: "unmatched" })],
    [
      "a missing group",
      Object.fromEntries(
        Object.entries(base).filter(([key]) => key !== "closing"),
      ),
    ],
    [
      "chips on an open thread",
      thread({
        closing: {
          ...base.closing,
          chips: [{ code: "too_senior", kind: "standard", label: null }],
        },
      }),
    ],
    [
      "a Not interested chip on a Decline",
      closedThread({
        chips: [{ code: "not_looking", kind: "standard", label: null }],
        closeOutcome: "declined",
      }),
    ],
    [
      "an anti-pattern on Not interested",
      closedThread({
        chips: [{ code: ids.antiPattern, kind: "anti_pattern", label: "x" }],
        closeOutcome: "not_interested",
      }),
    ],
    [
      "a labelled standard chip",
      closedThread({
        chips: [{ code: "too_senior", kind: "standard", label: "Too senior" }],
        closeOutcome: "declined",
      }),
    ],
    [
      "a repeated chip",
      closedThread({
        chips: [
          { code: "too_senior", kind: "standard", label: null },
          { code: "too_senior", kind: "standard", label: null },
        ],
        closeOutcome: "declined",
      }),
    ],
    [
      "a summary without its source",
      closedThread({ closeOutcome: "declined", closeReasonSummary: "x" }),
    ],
    [
      "an unknown summary source",
      closedThread({
        closeOutcome: "declined",
        closeReasonSource: "note",
        closeReasonSummary: "x",
      }),
    ],
    [
      "a submission note without its submission",
      closedThread({ closeOutcome: "submitted", submissionNote: "x" }),
    ],
    [
      "a submission on a declined thread",
      closedThread({
        closeOutcome: "declined",
        submissionId: ids.event,
        submissionNote: "x",
      }),
    ],
    [
      "closing text on a submitted thread",
      closedThread({ closeOutcome: "submitted", text: "x" }),
    ],
    [
      "an unconfirmed stop on a Decline",
      closedThread(
        { closeOutcome: "declined" },
        {
          operatorTasks: { ...base.operatorTasks, stopUnconfirmedOpen: true },
        },
      ),
    ],
    [
      "closing details while unavailable",
      thread({ availability: { ...base.availability, closingDetails: false } }),
    ],
    [
      "a submission fact from an unfilled legacy group",
      thread({
        availability: {
          ...base.availability,
          closingDetails: false,
          submission: false,
        },
      }),
    ],
    [
      "reply-send facts while reply sending is unavailable",
      thread({ availability: { ...base.availability, replySend: false } }),
    ],
    [
      "partly present reply-send facts",
      thread({ actionRow: { ...base.actionRow, mailboxUsable: null } }),
    ],
    [
      "a kept body on a queued send",
      thread({
        actionRow: {
          ...base.actionRow,
          latestReplySend: { ...queuedSend, bodyText: "Hello." },
        },
      }),
    ],
    [
      "a failed send without its kept body",
      thread({
        actionRow: {
          ...base.actionRow,
          latestReplySend: {
            ...queuedSend,
            errorCode: "provider_conflict",
            live: false,
            status: "failed",
          },
        },
      }),
    ],
    [
      "a sent send without a sent time",
      thread({
        actionRow: {
          ...base.actionRow,
          latestReplySend: { ...queuedSend, live: false, status: "sent" },
        },
      }),
    ],
    [
      "a settled send read as live",
      thread({
        actionRow: {
          ...base.actionRow,
          latestReplySend: {
            ...queuedSend,
            sentAt: at,
            status: "sent",
          },
        },
      }),
    ],
    [
      "a live send on this thread blocked by a sibling",
      thread({
        actionRow: {
          ...base.actionRow,
          latestReplySend: queuedSend,
          replySendBlockedBySiblingThread: true,
        },
      }),
    ],
    [
      "a stop task that is unknown",
      thread({
        operatorTasks: { ...base.operatorTasks, stopUnconfirmedOpen: null },
      }),
    ],
    ["a Company slug without a Company", thread({ companyId: null })],
    [
      "a missing Company slug key",
      Object.fromEntries(
        Object.entries(base).filter(([key]) => key !== "companySlug"),
      ),
    ],
    [
      "an anti-pattern without text",
      thread({ declineAntiPatterns: [{ itemId: ids.antiPattern, text: "" }] }),
    ],
    [
      "a repeated anti-pattern",
      thread({
        declineAntiPatterns: [
          { itemId: ids.antiPattern, text: "a" },
          { itemId: ids.antiPattern, text: "b" },
        ],
      }),
    ],
    [
      "a dismissal tag as the thread tag",
      thread({
        edgeTag: { ...base.edgeTag, type: "not_a_candidate" },
        facts: facts({ edgeTag: "not_a_candidate" }),
      }),
    ],
    [
      "an unknown handoff state",
      thread({
        acknowledgement: { ...base.acknowledgement, handoffState: "queued" },
      }),
    ],
    [
      "an unknown classification error",
      thread({ classification: { ...base.classification, errorCode: "boom" } }),
    ],
    [
      "a classification state the facts contradict",
      thread({ classification: { ...base.classification, state: "failed" } }),
    ],
    ["a tag the facts contradict", thread({ edgeTag: null })],
    [
      "a latest reply that is not listed",
      thread({ latestReplyMessageId: ids.second }),
    ],
    [
      "a latest reply that is outbound",
      thread({ latestReplyMessageId: ids.outbound }),
    ],
    [
      "a repeated message",
      thread({ messages: [threadMessage(), threadMessage()] }),
    ],
    [
      "a body without content",
      thread({
        messages: [outboundMessage, threadMessage({ contentAvailable: false })],
      }),
    ],
    [
      "an inbound mailbox message",
      thread({
        messages: [outboundMessage, threadMessage({ senderKind: "mailbox" })],
      }),
    ],
    [
      "a step count without a position",
      thread({ messages: [outboundMessage, threadMessage({ stepCount: 3 })] }),
    ],
    [
      "a zero step count without a position",
      thread({ messages: [outboundMessage, threadMessage({ stepCount: 0 })] }),
    ],
    [
      "a position past the count",
      thread({
        messages: [{ ...outboundMessage, stepPosition: 4 }, threadMessage()],
      }),
    ],
    [
      "a different address on a non-reply",
      thread({
        messages: [
          { ...outboundMessage, addressDiffers: true },
          threadMessage(),
        ],
      }),
    ],
    [
      "a message header",
      thread({
        messages: [outboundMessage, { ...threadMessage(), headers: {} }],
      }),
    ],
    ["a fractional lock version", thread({ triageLockVersion: 1.5 })],
    [
      "a held Role without a title",
      thread({
        sequence: { ...base.sequence, heldRoles: [{ roleId: ids.second }] },
      }),
    ],
  ])("fails closed on %s", async (_name, threadValue) => {
    const { port } = repository(threadDocument(threadValue));

    await expect(port.loadTriageThread(query)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("loadRoleSubmissionsAwaitingDelivery", () => {
  const query = { actor, roleId: ids.role.toUpperCase() };

  function row(overrides: Record<string, unknown> = {}) {
    return {
      candidacyId: ids.candidacy,
      candidateName: "Priya Shah",
      conversationId: ids.conversation,
      reviewMode: "required",
      submissionId: ids.event,
      submittedAt: at,
      submittedByDisplayName: "Sam Lee",
      ...overrides,
    };
  }

  function document(rows: unknown) {
    return { generatedAt: at, outcome: "loaded", rows, schemaVersion: 1 };
  }

  it("maps the rows and sends exact arguments", async () => {
    const { execute, port } = repository(
      document([
        row(),
        row({
          candidacyId: ids.second,
          reviewMode: "bypassed",
          submissionId: ids.reply,
          submittedByDisplayName: null,
        }),
      ]),
    );

    await expect(
      port.loadRoleSubmissionsAwaitingDelivery(query),
    ).resolves.toStrictEqual({
      generatedAt: at,
      outcome: "loaded",
      rows: [
        row(),
        row({
          candidacyId: ids.second,
          reviewMode: "bypassed",
          submissionId: ids.reply,
          submittedByDisplayName: null,
        }),
      ],
    });
    expect(sql(execute)).toContain(
      "select private.load_role_submissions_awaiting_delivery(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.role,
    ]);
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository(refusal(outcome));

      await expect(
        port.loadRoleSubmissionsAwaitingDelivery(query),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it("refuses malformed input without querying", async () => {
    const { execute, port } = repository(document([]));

    await expect(
      port.loadRoleSubmissionsAwaitingDelivery({ ...query, roleId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      port.loadRoleSubmissionsAwaitingDelivery({
        ...query,
        actor: { ...actor, actorMemberId: "x" },
      }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown refusal", refusal("thread_unmatched")],
    ["an unknown review mode", document([row({ reviewMode: "skipped" })])],
    ["a note body", document([{ ...row(), noteText: "x" }])],
    ["a repeated submission", document([row(), row()])],
    [
      "two submissions for one candidacy",
      document([row(), row({ submissionId: ids.reply })]),
    ],
    [
      "more rows than the limit",
      document(
        Array.from({ length: 51 }, (_, index) =>
          row({
            candidacyId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
            submissionId: `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          }),
        ),
      ),
    ],
    ["an unparseable time", document([row({ submittedAt: "soon" })])],
  ])("fails closed on %s", async (_name, value) => {
    const { port } = repository(value);

    await expect(
      port.loadRoleSubmissionsAwaitingDelivery(query),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("additive Triage client-state wrapper", () => {
  it("retains recorded submission facts when an inactive owner turns actions off", async () => {
    const inactive = thread({
      availability: { ...thread().availability, submission: false },
    });
    const execute = vi.fn().mockResolvedValue([
      {
        result: {
          schemaVersion: 2,
          outcome: "loaded",
          triage: threadDocument(inactive),
          clientState: null,
        },
      },
    ]);
    const port = createSlackClientReadRepository(
      execute,
      () => new Error(safeDatabaseError),
    );
    await expect(
      port.loadTriageThreadWithClientState({
        ...actor,
        conversationId: ids.conversation,
      }),
    ).resolves.toMatchObject({
      triage: {
        thread: {
          actionRow: { submissionInFlight: false },
          availability: { closingDetails: true, submission: false },
        },
      },
    });
  });

  it("reads the existing v1 document without loosening its strict thread shape", async () => {
    const document = threadDocument();
    const execute = vi.fn().mockResolvedValue([
      {
        result: {
          schemaVersion: 2,
          outcome: "loaded",
          triage: document,
          clientState: null,
        },
      },
    ]);
    const port = createSlackClientReadRepository(
      execute,
      () => new Error(safeDatabaseError),
    );
    await expect(
      port.loadTriageThreadWithClientState({
        ...actor,
        conversationId: ids.conversation,
      }),
    ).resolves.toMatchObject({
      schemaVersion: 2,
      outcome: "loaded",
      triage: {
        outcome: "loaded",
        thread: { conversationId: ids.conversation },
      },
      clientState: null,
    });
    execute.mockResolvedValueOnce([
      {
        result: {
          schemaVersion: 2,
          outcome: "loaded",
          triage: threadDocument({ ...thread(), unreviewedField: true }),
          clientState: null,
        },
      },
    ]);
    await expect(
      port.loadTriageThreadWithClientState({
        ...actor,
        conversationId: ids.conversation,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("LinkedIn channel", () => {
  const linkedInFacts = facts();
  const linkedInRow = inboxRow({
    channel: "linkedin",
    facts: linkedInFacts,
    receivingMailboxAddress: null,
    senderAddress: null,
    subject: null,
  });

  it("keeps an email row's address facts exactly as the read sent them", async () => {
    const row = inboxRow({
      receivingMailboxAddress: "sam@mail.warp.example",
      senderAddress: "priya@example.com",
    });
    const { port } = repository(inboxDocument({ rows: [row] }));
    const result = await port.loadTriageInbox(inboxQuery);
    expect(result).toStrictEqual({
      actorHasAssignedRoles: true,
      generatedAt: "2026-09-17T10:00:00+00:00",
      nextCursor: null,
      outcome: "loaded",
      rows: [row],
    });
  });

  it("maps a LinkedIn row with no email facts", async () => {
    const { port } = repository(inboxDocument({ rows: [linkedInRow] }));
    await expect(port.loadTriageInbox(inboxQuery)).resolves.toMatchObject({
      outcome: "loaded",
      rows: [
        {
          channel: "linkedin",
          receivingMailboxAddress: null,
          senderAddress: null,
          subject: null,
        },
      ],
    });
  });

  it.each([
    ["a missing channel", { channel: undefined }],
    ["an unknown channel", { channel: "sms" }],
    ["a sender address", { channel: "linkedin", senderAddress: "a@b.example" }],
    ["a subject", { channel: "linkedin", subject: "Hello" }],
    [
      "a mailbox",
      { channel: "linkedin", receivingMailboxAddress: "sam@mail.warp.example" },
    ],
    [
      "an unmatched status",
      {
        channel: "linkedin",
        companyId: null,
        roleId: null,
        facts: facts({
          classificationState: "not_requested",
          currentLabel: null,
          currentLabelSource: null,
          status: "unmatched",
        }),
      },
    ],
    [
      "a provider stop",
      { channel: "linkedin", facts: facts({ providerStopPending: true }) },
    ],
  ])("fails closed on a LinkedIn row with %s", async (_name, overrides) => {
    const row = { ...linkedInRow, ...overrides };
    if (overrides.channel === undefined)
      delete (row as { channel?: unknown }).channel;
    const { port } = repository(inboxDocument({ rows: [row] }));
    await expect(port.loadTriageInbox(inboxQuery)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  const linkedInMessage = (overrides: Record<string, unknown> = {}) =>
    threadMessage({
      recipientAddress: null,
      senderAddress: null,
      ...overrides,
    });
  const linkedInThread = (overrides: Record<string, unknown> = {}) =>
    thread({
      ownerActive: true,
      submissionInFlight: false,
      actionRow: null,
      availability: {
        closingDetails: true,
        replySend: false,
        submission: true,
        unmatchedLinking: false,
      },
      channel: "linkedin",
      messages: [
        linkedInMessage({
          direction: "outbound",
          isReply: false,
          messageId: ids.outbound,
          senderDisplayName: "Sam Lee",
          senderKind: "mailbox",
        }),
        linkedInMessage(),
      ],
      receivingMailboxAddress: null,
      subject: null,
      ...overrides,
    });

  it("maps a LinkedIn thread with Submit facts and no Email reply-send facts", async () => {
    const { port } = repository(threadDocument(linkedInThread()));
    const result = await port.loadTriageThread({
      actor,
      conversationId: ids.conversation,
    });
    expect(result).toMatchObject({
      outcome: "loaded",
      thread: {
        actionRow: null,
        channel: "linkedin",
        ownerActive: true,
        receivingMailboxAddress: null,
        subject: null,
        submissionInFlight: false,
      },
    });
  });

  it("reads an inactive owner on an Email thread", async () => {
    const { port } = repository(threadDocument(thread({ ownerActive: false })));
    await expect(
      port.loadTriageThread({ actor, conversationId: ids.conversation }),
    ).resolves.toMatchObject({
      thread: { channel: "email", ownerActive: false },
    });
  });

  it("reads an inactive owner on a LinkedIn thread", async () => {
    const { port } = repository(
      threadDocument(linkedInThread({ ownerActive: false })),
    );
    await expect(
      port.loadTriageThread({ actor, conversationId: ids.conversation }),
    ).resolves.toMatchObject({ thread: { ownerActive: false } });
  });

  it.each([
    [
      "a LinkedIn thread without its owner fact",
      () => {
        const value: Record<string, unknown> = linkedInThread();
        delete value.ownerActive;
        return value;
      },
    ],
    ["a null owner fact", () => linkedInThread({ ownerActive: null })],
    [
      "a LinkedIn thread without its submission fact",
      () => {
        const value: Record<string, unknown> = linkedInThread();
        delete value.submissionInFlight;
        return value;
      },
    ],
    [
      "an email thread without its owner fact",
      () => {
        const value: Record<string, unknown> = thread();
        delete value.ownerActive;
        return value;
      },
    ],
    ["a null email owner fact", () => thread({ ownerActive: null })],
  ])("fails closed on %s", async (_name, build) => {
    const { port } = repository(threadDocument(build()));
    await expect(
      port.loadTriageThread({ actor, conversationId: ids.conversation }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it.each([
    [
      "an action row",
      {
        actionRow: {
          latestReplySend: null,
          introSendEligible: false,
          mailboxUsable: null,
          providerConnected: null,
          recipientSuppressed: null,
          recipientUnverified: null,
          replyComposer: null,
          replySendBlockedBySiblingThread: null,
          submissionInFlight: false,
        },
      },
    ],
    ["a subject", { subject: "Hello" }],
    ["a mailbox", { receivingMailboxAddress: "sam@mail.warp.example" }],
    [
      "Reply sending available",
      {
        availability: {
          closingDetails: true,
          replySend: true,
          submission: false,
          unmatchedLinking: false,
        },
      },
    ],
    [
      "a message address",
      {
        messages: [linkedInMessage({ senderAddress: "priya@example.com" })],
      },
    ],
  ])("fails closed on a LinkedIn thread with %s", async (_name, overrides) => {
    const { port } = repository(threadDocument(linkedInThread(overrides)));
    await expect(
      port.loadTriageThread({ actor, conversationId: ids.conversation }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("fails closed on an email thread whose action row is missing", async () => {
    const { port } = repository(threadDocument(thread({ actionRow: null })));
    await expect(
      port.loadTriageThread({ actor, conversationId: ids.conversation }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("LinkedIn reply quarantines", () => {
  const observation = "55555555-5555-4555-8555-555555555555";
  const enrollment = "88888888-8888-4888-8888-888888888888";
  const choice = {
    candidacyId: ids.candidacy,
    candidateName: "Priya Shah",
    companyId: ids.company,
    companyName: "Warp",
    enrollmentId: enrollment,
    enrollmentStatus: "replied",
    roleId: ids.role,
    roleTitle: "Staff Platform Engineer",
  };
  const quarantine = {
    candidateName: "Priya Shah",
    candidates: [choice],
    companyId: ids.company,
    companyName: "Warp",
    contentAvailable: true,
    observationId: observation,
    occurredAt: at,
    reasonCode: "direction_unproven",
    reducedAt: at,
    roleId: ids.role,
    roleTitle: "Staff Platform Engineer",
    version: 1,
  };
  const list = { outcome: "loaded", rows: [quarantine], truncated: false };
  const listQuery = {
    actor,
    companyId: null,
    limit: 50,
    roleId: null,
    scope: "all_roles",
  } as const;

  it("maps the pending list without a body", async () => {
    const { execute, port } = repository(list);
    await expect(
      port.loadLinkedInReplyQuarantines(listQuery),
    ).resolves.toStrictEqual({
      outcome: "loaded",
      rows: [
        {
          candidateName: "Priya Shah",
          choices: [choice],
          companyId: ids.company,
          companyName: "Warp",
          contentAvailable: true,
          observationId: observation,
          occurredAt: at,
          reasonCode: "direction_unproven",
          reducedAt: at,
          roleId: ids.role,
          roleTitle: "Staff Platform Engineer",
          version: 1,
        },
      ],
      truncated: false,
    });
    expect(sql(execute)).toContain(
      "select private.load_linkedin_reply_quarantines(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      "all_roles",
      null,
      null,
      50,
    ]);
  });

  it.each(["actor_forbidden", "invalid_request"])(
    "maps the list refusal %s",
    async (outcome) => {
      const { port } = repository({ outcome });
      await expect(
        port.loadLinkedInReplyQuarantines(listQuery),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it("refuses a bad page size or filter before querying", async () => {
    const { execute, port } = repository(list);
    for (const query of [
      { ...listQuery, limit: 0 },
      { ...listQuery, limit: 51 },
      { ...listQuery, companyId: "warp" },
      { ...listQuery, scope: "mine" as "my_roles" },
    ]) {
      await expect(
        port.loadLinkedInReplyQuarantines(query),
      ).resolves.toStrictEqual({ outcome: "invalid_request" });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a body", { ...quarantine, body: "Hello" }],
    ["a schema version", { ...quarantine, schemaVersion: 1 }],
    ["an unknown reason", { ...quarantine, reasonCode: "guessed" }],
    ["a zero version", { ...quarantine, version: 0 }],
    ["a repeated choice", { ...quarantine, candidates: [choice, choice] }],
    [
      "a choice with an address",
      { ...quarantine, candidates: [{ ...choice, address: "p@example.com" }] },
    ],
  ])("fails closed on a row with %s", async (_name, row) => {
    const { port } = repository({ ...list, rows: [row] });
    await expect(port.loadLinkedInReplyQuarantines(listQuery)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("fails closed on a row outside the requested Role", async () => {
    const { port } = repository(list);
    await expect(
      port.loadLinkedInReplyQuarantines({ ...listQuery, roleId: ids.second }),
    ).rejects.toThrow(safeDatabaseError);
  });

  const detail = {
    body: "Thanks, I'm interested.",
    candidates: [choice],
    companyId: ids.company,
    companyName: "Warp",
    contentAvailable: true,
    observationId: observation,
    occurredAt: at,
    outcome: "loaded",
    reasonCode: "reduction_failed",
    roleId: ids.role,
    roleTitle: "Staff Platform Engineer",
    version: 1,
  };

  it("maps the detail read, the only one with a body", async () => {
    const { execute, port } = repository(detail);
    await expect(
      port.loadLinkedInReplyQuarantineDetail({
        actor,
        observationId: observation.toUpperCase(),
      }),
    ).resolves.toStrictEqual({
      body: "Thanks, I'm interested.",
      choices: [choice],
      companyId: ids.company,
      companyName: "Warp",
      contentAvailable: true,
      observationId: observation,
      occurredAt: at,
      outcome: "loaded",
      reasonCode: "reduction_failed",
      roleId: ids.role,
      roleTitle: "Staff Platform Engineer",
      version: 1,
    });
    expect(sql(execute)).toContain(
      "select private.load_linkedin_reply_quarantine_detail(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      observation,
    ]);
  });

  it("answers a malformed id as not found without querying", async () => {
    const { execute, port } = repository(detail);
    await expect(
      port.loadLinkedInReplyQuarantineDetail({ actor, observationId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["another observation", { ...detail, observationId: ids.second }],
    ["a body marked unavailable", { ...detail, contentAvailable: false }],
    ["an empty body", { ...detail, body: "  " }],
    ["missing candidates", { ...detail, candidates: undefined }],
    ["a repeated candidate", { ...detail, candidates: [choice, choice] }],
    [
      "a candidate with an address",
      { ...detail, candidates: [{ ...choice, address: "p@example.com" }] },
    ],
    ["a candidate name", { ...detail, candidateName: "Priya Shah" }],
    ["an unknown reason", { ...detail, reasonCode: "guessed" }],
    ["a missing Role", { ...detail, roleId: undefined }],
  ])("fails closed on a detail with %s", async (_name, document) => {
    const { port } = repository(document);
    await expect(
      port.loadLinkedInReplyQuarantineDetail({
        actor,
        observationId: observation,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "maps the detail refusal %s",
    async (outcome) => {
      const { port } = repository({ outcome });
      await expect(
        port.loadLinkedInReplyQuarantineDetail({
          actor,
          observationId: observation,
        }),
      ).resolves.toStrictEqual({ outcome });
    },
  );
});

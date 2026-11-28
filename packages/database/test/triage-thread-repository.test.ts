import { describe, expect, it, vi } from "vitest";

import type {
  AnnotateReplyLabelEventCommand,
  OpenTriageThreadCommand,
  RelabelTriageThreadCommand,
  TagTriageThreadCommand,
} from "@provena/application";

import {
  createTriageThreadRepository,
  type TriageThreadQueryExecutor,
} from "../src/triage-thread-repository.ts";

const safeDatabaseError = "The runtime database is unavailable.";

const ids = {
  authUser: "11111111-1111-4111-8111-111111111111",
  conversation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  correlation: "88888888-8888-4888-8888-888888888888",
  edgeCase: "55555555-5555-4555-8555-555555555555",
  event: "66666666-6666-4666-8666-666666666666",
  idempotency: "99999999-9999-4999-8999-999999999999",
  member: "22222222-2222-4222-8222-222222222222",
  note: "77777777-7777-4777-8777-777777777777",
} as const;

const actor = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
});

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createTriageThreadRepository(
      execute as unknown as TriageThreadQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

function sql(execute: ReturnType<typeof vi.fn>) {
  return (execute.mock.calls[0]?.[0] as TemplateStringsArray).join("?");
}

const open: OpenTriageThreadCommand = Object.freeze({
  actor,
  conversationId: ids.conversation.toUpperCase(),
  correlationId: ids.correlation,
});

describe("openTriageThread", () => {
  it("maps opened and sends exact arguments", async () => {
    const { execute, port } = repository([
      { outcome: "opened", triageState: "open" },
    ]);

    await expect(port.openTriageThread(open)).resolves.toStrictEqual({
      outcome: "opened",
      triageState: "open",
    });
    expect(sql(execute)).toContain("from private.open_triage_thread(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      ids.correlation,
    ]);
  });

  it.each(["open", "handled"])(
    "maps already_open on a %s thread",
    async (triageState) => {
      const { port } = repository([{ outcome: "already_open", triageState }]);

      await expect(port.openTriageThread(open)).resolves.toStrictEqual({
        outcome: "already_open",
        triageState,
      });
    },
  );

  it.each(["actor_forbidden", "not_found"])("maps %s", async (outcome) => {
    const { port } = repository([{ outcome, triageState: null }]);

    await expect(port.openTriageThread(open)).resolves.toStrictEqual({
      outcome,
    });
  });

  it("refuses malformed input without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.openTriageThread({
        ...open,
        actor: { ...actor, actorAuthUserId: "x" },
      }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    await expect(
      port.openTriageThread({ ...open, conversationId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      port.openTriageThread({ ...open, correlationId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "opened into another state",
      [{ outcome: "opened", triageState: "unread" }],
    ],
    [
      "already open while unread",
      [{ outcome: "already_open", triageState: "unread" }],
    ],
    ["a refusal with a state", [{ outcome: "not_found", triageState: "open" }]],
    ["an unknown outcome", [{ outcome: "invalid_request", triageState: null }]],
    ["a missing key", [{ outcome: "opened" }]],
    ["no row", []],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.openTriageThread(open)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

const relabel: RelabelTriageThreadCommand = Object.freeze({
  actor,
  conversationId: ids.conversation,
  correlationId: ids.correlation,
  expectedLockVersion: 4,
  idempotencyKey: ids.idempotency,
  label: "not_interested",
});

function relabelRow(overrides: Record<string, unknown> = {}) {
  return {
    labelEventId: ids.event,
    lastActorDisplayName: null,
    outcome: "relabelled",
    triageLockVersion: 5n,
    wasReplayed: false,
    ...overrides,
  };
}

describe("relabelTriageThread", () => {
  it.each([false, true])(
    "maps relabelled with wasReplayed %s and a bigint version",
    async (wasReplayed) => {
      const { execute, port } = repository([relabelRow({ wasReplayed })]);

      await expect(port.relabelTriageThread(relabel)).resolves.toStrictEqual({
        labelEventId: ids.event,
        outcome: "relabelled",
        triageLockVersion: 5,
        wasReplayed,
      });
      expect(sql(execute)).toContain("from private.relabel_triage_thread(");
      expect(sql(execute)).toContain("?::pg_catalog.int8");
      expect(sql(execute)).toContain("?::app.reply_label");
      expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
        ids.member,
        ids.authUser,
        ids.conversation,
        4,
        ids.idempotency,
        ids.correlation,
        "not_interested",
      ]);
    },
  );

  it.each([
    ["Priya Shah", "Priya Shah"],
    [null, null],
  ])("maps a conflict naming %s", async (name, expected) => {
    const { port } = repository([
      relabelRow({
        labelEventId: null,
        lastActorDisplayName: name,
        outcome: "triage_conflict",
        triageLockVersion: 7n,
      }),
    ]);

    await expect(port.relabelTriageThread(relabel)).resolves.toStrictEqual({
      lastActorDisplayName: expected,
      outcome: "triage_conflict",
      triageLockVersion: 7,
    });
  });

  it.each([
    ["actor_forbidden", null],
    ["invalid_request", null],
    ["not_found", null],
    ["idempotency_conflict", 5n],
    ["thread_unmatched", 5n],
    ["awaiting_content", 5n],
    ["label_unchanged", 5n],
  ])("maps the %s refusal", async (outcome, triageLockVersion) => {
    const { port } = repository([
      relabelRow({ labelEventId: null, outcome, triageLockVersion }),
    ]);

    await expect(port.relabelTriageThread(relabel)).resolves.toStrictEqual({
      outcome,
    });
  });

  it.each([
    ["a malformed actor", { actor: { ...actor, actorMemberId: "x" } }],
    ["a malformed conversation", { conversationId: "x" }],
    ["a malformed idempotency key", { idempotencyKey: "x" }],
    ["a negative version", { expectedLockVersion: -1 }],
    ["a fractional version", { expectedLockVersion: 1.5 }],
    ["an unknown label", { label: "maybe" }],
  ])("refuses %s without querying", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.relabelTriageThread({
        ...relabel,
        ...overrides,
      } as RelabelTriageThreadCommand),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", relabelRow({ outcome: "tagged" })],
    ["relabelled without an event", relabelRow({ labelEventId: null })],
    ["relabelled at version zero", relabelRow({ triageLockVersion: 0 })],
    ["relabelled naming an actor", relabelRow({ lastActorDisplayName: "A" })],
    ["a replay flag that is not boolean", relabelRow({ wasReplayed: null })],
    ["a conflict with an event", relabelRow({ outcome: "triage_conflict" })],
    [
      "a replayed conflict",
      relabelRow({
        labelEventId: null,
        outcome: "triage_conflict",
        wasReplayed: true,
      }),
    ],
    [
      "a conflict without a version",
      relabelRow({
        labelEventId: null,
        outcome: "triage_conflict",
        triageLockVersion: null,
      }),
    ],
    ["a refusal with an event", relabelRow({ outcome: "label_unchanged" })],
    [
      "a refusal naming an actor",
      relabelRow({
        labelEventId: null,
        lastActorDisplayName: "A",
        outcome: "not_found",
      }),
    ],
    [
      "a replayed refusal",
      relabelRow({
        labelEventId: null,
        outcome: "not_found",
        wasReplayed: true,
      }),
    ],
    ["an unsafe version", relabelRow({ triageLockVersion: 2n ** 60n })],
    ["an extra key", { ...relabelRow(), edgeCaseId: null }],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.relabelTriageThread(relabel)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

const annotate: AnnotateReplyLabelEventCommand = Object.freeze({
  actor,
  correlationId: ids.correlation,
  labelEventId: ids.event,
  note: "Their reply asked for a call.",
});

describe("annotateReplyLabelEvent", () => {
  it.each([false, true])(
    "maps annotated with wasReplayed %s",
    async (wasReplayed) => {
      const { execute, port } = repository([
        { noteId: ids.note, outcome: "annotated", wasReplayed },
      ]);

      await expect(
        port.annotateReplyLabelEvent(annotate),
      ).resolves.toStrictEqual({
        noteId: ids.note,
        outcome: "annotated",
        wasReplayed,
      });
      expect(sql(execute)).toContain(
        "from private.annotate_reply_label_event(",
      );
      expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
        ids.member,
        ids.authUser,
        ids.event,
        "Their reply asked for a call.",
        ids.correlation,
      ]);
    },
  );

  it("maps already_annotated, which names the standing note", async () => {
    const { port } = repository([
      { noteId: ids.note, outcome: "already_annotated", wasReplayed: false },
    ]);

    await expect(port.annotateReplyLabelEvent(annotate)).resolves.toStrictEqual(
      { outcome: "already_annotated" },
    );
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "not_your_correction",
  ])("maps %s", async (outcome) => {
    const { port } = repository([
      { noteId: null, outcome, wasReplayed: false },
    ]);

    await expect(port.annotateReplyLabelEvent(annotate)).resolves.toStrictEqual(
      { outcome },
    );
  });

  it("refuses a malformed event without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.annotateReplyLabelEvent({ ...annotate, labelEventId: "x" }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "annotated without a note",
      { noteId: null, outcome: "annotated", wasReplayed: false },
    ],
    [
      "already_annotated without a note",
      { noteId: null, outcome: "already_annotated", wasReplayed: false },
    ],
    [
      "a refusal with a note",
      { noteId: ids.note, outcome: "not_found", wasReplayed: false },
    ],
    [
      "a replayed refusal",
      { noteId: null, outcome: "not_found", wasReplayed: true },
    ],
    [
      "an unknown outcome",
      { noteId: null, outcome: "tagged", wasReplayed: false },
    ],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.annotateReplyLabelEvent(annotate)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

const tag: TagTriageThreadCommand = Object.freeze({
  actor,
  alternateAddress: "priya@example.com",
  conversationId: ids.conversation,
  correlationId: ids.correlation,
  detail: "Use her personal address.",
  expectedLockVersion: 2,
  idempotencyKey: ids.idempotency,
  type: "alternate_email",
});

function tagRow(overrides: Record<string, unknown> = {}) {
  return {
    edgeCaseId: ids.edgeCase,
    lastActorDisplayName: null,
    outcome: "tagged",
    triageLockVersion: 3n,
    wasReplayed: false,
    ...overrides,
  };
}

describe("tagTriageThread", () => {
  it("maps tagged and sends exact arguments", async () => {
    const { execute, port } = repository([tagRow({ wasReplayed: true })]);

    await expect(port.tagTriageThread(tag)).resolves.toStrictEqual({
      edgeCaseId: ids.edgeCase,
      outcome: "tagged",
      triageLockVersion: 3,
      wasReplayed: true,
    });
    expect(sql(execute)).toContain("from private.tag_triage_thread(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      2,
      ids.idempotency,
      ids.correlation,
      "alternate_email",
      "Use her personal address.",
      "priya@example.com",
    ]);
  });

  it("maps a conflict", async () => {
    const { port } = repository([
      tagRow({
        edgeCaseId: null,
        lastActorDisplayName: "Sam",
        outcome: "triage_conflict",
        triageLockVersion: 9,
      }),
    ]);

    await expect(port.tagTriageThread(tag)).resolves.toStrictEqual({
      lastActorDisplayName: "Sam",
      outcome: "triage_conflict",
      triageLockVersion: 9,
    });
  });

  it.each([
    ["actor_forbidden", null],
    ["idempotency_conflict", 3n],
    ["invalid_request", null],
    ["invalid_tag", null],
    ["not_found", null],
    ["thread_unmatched", 3n],
  ])("maps the %s refusal", async (outcome, triageLockVersion) => {
    const { port } = repository([
      tagRow({ edgeCaseId: null, outcome, triageLockVersion }),
    ]);

    await expect(port.tagTriageThread(tag)).resolves.toStrictEqual({
      outcome,
    });
  });

  it("refuses a tag Triage never writes without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.tagTriageThread({
        ...tag,
        type: "out_of_office",
      } as unknown as TagTriageThreadCommand),
    ).resolves.toStrictEqual({ outcome: "invalid_tag" });
    await expect(
      port.tagTriageThread({ ...tag, expectedLockVersion: -1 }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["tagged without an edge case", tagRow({ edgeCaseId: null })],
    ["a conflict with an edge case", tagRow({ outcome: "triage_conflict" })],
    ["a refusal with an edge case", tagRow({ outcome: "invalid_tag" })],
    [
      "an unknown outcome",
      tagRow({ edgeCaseId: null, outcome: "label_unchanged" }),
    ],
    ["a missing key", { outcome: "tagged" }],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository([row]);

    await expect(port.tagTriageThread(tag)).rejects.toThrow(safeDatabaseError);
  });
});

describe("resolveLinkedInReplyQuarantine", () => {
  const observation = "44444444-4444-4444-8444-444444444444";
  const enrollment = "33333333-3333-4333-8333-333333333333";
  const link = Object.freeze({
    actor,
    correlationId: ids.correlation,
    decision: { enrollmentId: enrollment, kind: "link" as const },
    expectedVersion: 1,
    idempotencyKey: ids.idempotency,
    observationId: observation,
  });
  const dismiss = Object.freeze({
    ...link,
    decision: { kind: "dismiss" as const, note: "Recruiter spam" },
  });
  const result = (document: unknown) => [{ result: document }];

  it("links and sends the door's exact arguments", async () => {
    const { execute, port } = repository(
      result({
        conversationId: ids.conversation,
        decision: "link",
        outcome: "resolved",
        replayed: false,
        version: 2,
      }),
    );
    await expect(
      port.resolveLinkedInReplyQuarantine(link),
    ).resolves.toStrictEqual({
      conversationId: ids.conversation,
      decision: "link",
      outcome: "resolved",
      replayed: false,
      version: 2,
    });
    expect(sql(execute)).toContain(
      "select private.resolve_linkedin_reply_quarantine(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      observation,
      "link",
      enrollment,
      null,
      1,
      ids.idempotency,
      ids.correlation,
    ]);
  });

  it("dismisses with its note and names no conversation", async () => {
    const { execute, port } = repository(
      result({
        conversationId: null,
        decision: "dismiss",
        outcome: "resolved",
        replayed: true,
        version: 2,
      }),
    );
    await expect(
      port.resolveLinkedInReplyQuarantine(dismiss),
    ).resolves.toStrictEqual({
      conversationId: null,
      decision: "dismiss",
      outcome: "resolved",
      replayed: true,
      version: 2,
    });
    expect(execute.mock.calls[0]?.slice(1, 7)).toStrictEqual([
      ids.member,
      ids.authUser,
      observation,
      "dismiss",
      null,
      "Recruiter spam",
    ]);
  });

  it("maps a version conflict with the current version", async () => {
    const { port } = repository(
      result({ outcome: "quarantine_conflict", version: 2 }),
    );
    await expect(
      port.resolveLinkedInReplyQuarantine(link),
    ).resolves.toStrictEqual({ outcome: "quarantine_conflict", version: 2 });
  });

  it.each([
    "already_resolved",
    "enrollment_not_offered",
    "idempotency_conflict",
    "incomplete",
    "invalid_request",
    "not_found",
    "actor_forbidden",
  ])("maps the refusal %s", async (outcome) => {
    const { port } = repository(result({ outcome }));
    await expect(
      port.resolveLinkedInReplyQuarantine(link),
    ).resolves.toStrictEqual({ outcome });
  });

  it.each([
    [
      "a link without its conversation",
      link,
      {
        conversationId: null,
        decision: "link",
        outcome: "resolved",
        replayed: false,
        version: 2,
      },
    ],
    [
      "a dismissal naming a conversation",
      dismiss,
      {
        conversationId: ids.conversation,
        decision: "dismiss",
        outcome: "resolved",
        replayed: false,
        version: 2,
      },
    ],
    [
      "another decision",
      link,
      {
        conversationId: null,
        decision: "dismiss",
        outcome: "resolved",
        replayed: false,
        version: 2,
      },
    ],
    ["an incomplete dismissal", dismiss, { outcome: "incomplete" }],
    ["an unknown outcome", link, { outcome: "resumed" }],
    ["a schema version", link, { outcome: "not_found", schemaVersion: 1 }],
  ])("fails closed on %s", async (_name, command, document) => {
    const { port } = repository(result(document));
    await expect(port.resolveLinkedInReplyQuarantine(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("refuses malformed input before querying", async () => {
    const { execute, port } = repository(result({ outcome: "not_found" }));
    for (const command of [
      { ...link, observationId: "x" },
      { ...link, expectedVersion: 0 },
      { ...link, expectedVersion: 1.5 },
      { ...link, idempotencyKey: "x" },
      { ...link, decision: { enrollmentId: "x", kind: "link" as const } },
      {
        ...dismiss,
        decision: { kind: "dismiss" as const, note: "x".repeat(2001) },
      },
    ]) {
      await expect(
        port.resolveLinkedInReplyQuarantine(command),
      ).resolves.toStrictEqual({ outcome: "invalid_request" });
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

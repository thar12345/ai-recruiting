import { describe, expect, it, vi } from "vitest";

import type {
  CloseTriageThreadNotInterestedCommand,
  DeclineTriageThreadCommand,
  LoadTriageSubmissionCardPreviewQuery,
  SubmitFromTriageCommand,
} from "@provena/application";

import {
  createTriageDecisionRepository,
  type TriageDecisionQueryExecutor,
} from "../src/triage-decision-repository.ts";

const safeDatabaseError = "The runtime database is unavailable.";

const ids = {
  authUser: "11111111-1111-4111-8111-111111111111",
  antiPattern: "44444444-4444-4444-8444-444444444444",
  conversation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  correlation: "88888888-8888-4888-8888-888888888888",
  draft: "33333333-3333-4333-8333-333333333333",
  event: "66666666-6666-4666-8666-666666666666",
  idempotency: "99999999-9999-4999-8999-999999999999",
  member: "22222222-2222-4222-8222-222222222222",
  submission: "55555555-5555-4555-8555-555555555555",
  suppression: "77777777-7777-4777-8777-777777777777",
} as const;

const actor = Object.freeze({
  actorAuthUserId: ids.authUser.toUpperCase(),
  actorMemberId: ids.member,
});

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createTriageDecisionRepository(
      execute as unknown as TriageDecisionQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

function sql(execute: ReturnType<typeof vi.fn>) {
  return (execute.mock.calls[0]?.[0] as TemplateStringsArray).join("?");
}

const envelope = Object.freeze({
  actor,
  conversationId: ids.conversation,
  correlationId: ids.correlation,
  expectedLockVersion: 4,
  idempotencyKey: ids.idempotency,
});

const decline: DeclineTriageThreadCommand = Object.freeze({
  ...envelope,
  chips: ["too_senior", ids.antiPattern],
  text: "Wants a VP title.",
});

const conflict = {
  lastActorDisplayName: "Alex Kim",
  outcome: "triage_conflict",
  triageLockVersion: 5,
};

const reasonRefusals = [
  "actor_forbidden",
  "duplicate_chip",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "reason_required",
  "text_too_long",
  "thread_closed",
  "thread_unmatched",
  "unknown_chip",
];

describe("declineTriageThread", () => {
  const declined = {
    feedbackEventId: ids.event,
    lastActorDisplayName: null,
    outcome: "declined",
    triageLockVersion: 5,
    wasReplayed: false,
  };

  it("maps declined and sends exact arguments", async () => {
    const { execute, port } = repository([declined]);

    await expect(port.declineTriageThread(decline)).resolves.toStrictEqual({
      feedbackEventId: ids.event,
      outcome: "declined",
      triageLockVersion: 5,
      wasReplayed: false,
    });
    expect(sql(execute)).toContain("from private.decline_triage_thread(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      4,
      ids.idempotency,
      ids.correlation,
      JSON.stringify(["too_senior", ids.antiPattern]),
      "Wants a VP title.",
    ]);
  });

  it("maps a conflict naming who moved the thread", async () => {
    const { port } = repository([
      { ...conflict, feedbackEventId: null, wasReplayed: false },
    ]);

    await expect(port.declineTriageThread(decline)).resolves.toStrictEqual(
      conflict,
    );
  });

  it.each(reasonRefusals)("maps %s", async (outcome) => {
    const { port } = repository([
      {
        feedbackEventId: null,
        lastActorDisplayName: null,
        outcome,
        triageLockVersion: null,
        wasReplayed: false,
      },
    ]);

    await expect(port.declineTriageThread(decline)).resolves.toStrictEqual({
      outcome,
    });
  });

  it.each([
    ["a malformed actor", { actor: { ...actor, actorMemberId: "x" } }],
    ["a malformed key", { idempotencyKey: "x" }],
    ["a negative version", { expectedLockVersion: -1 }],
    ["chips that are not a list", { chips: "too_senior" }],
    ["a chip that is not text", { chips: [1] }],
    ["text that is not text", { text: 1 }],
  ])("refuses %s without querying", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.declineTriageThread({
        ...decline,
        ...overrides,
      } as unknown as DeclineTriageThreadCommand),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a name on success", [{ ...declined, lastActorDisplayName: "Sam" }]],
    ["a success without its event", [{ ...declined, feedbackEventId: null }]],
    ["a first version on success", [{ ...declined, triageLockVersion: 0 }]],
    [
      "a replayed conflict",
      [{ ...conflict, feedbackEventId: null, wasReplayed: true }],
    ],
    [
      "a refusal with an event",
      [{ ...declined, outcome: "thread_closed", wasReplayed: false }],
    ],
    [
      "a Not interested refusal",
      [
        {
          ...declined,
          feedbackEventId: null,
          outcome: "no_suppression_identifier",
        },
      ],
    ],
    ["an unknown outcome", [{ ...declined, outcome: "closed" }]],
    ["a missing key", [{ outcome: "declined" }]],
    ["no row", []],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.declineTriageThread(decline)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("closeTriageThreadNotInterested", () => {
  const command: CloseTriageThreadNotInterestedCommand = Object.freeze({
    ...envelope,
    chips: ["not_looking"],
    text: null,
  });
  const closed = {
    feedbackEventId: ids.event,
    lastActorDisplayName: null,
    outcome: "closed_not_interested",
    suppressionId: ids.suppression,
    suppressionOutcome: "already_suppressed",
    triageLockVersion: 5,
    wasReplayed: true,
  };
  const bare = {
    feedbackEventId: null,
    lastActorDisplayName: null,
    suppressionId: null,
    suppressionOutcome: null,
    triageLockVersion: 4,
    wasReplayed: false,
  };

  it("maps a close that found the Person already suppressed", async () => {
    const { execute, port } = repository([closed]);

    await expect(
      port.closeTriageThreadNotInterested(command),
    ).resolves.toStrictEqual({
      feedbackEventId: ids.event,
      outcome: "closed_not_interested",
      suppressionId: ids.suppression,
      suppressionOutcome: "already_suppressed",
      triageLockVersion: 5,
      wasReplayed: true,
    });
    expect(sql(execute)).toContain(
      "from private.close_triage_thread_not_interested(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      4,
      ids.idempotency,
      ids.correlation,
      JSON.stringify(["not_looking"]),
      null,
    ]);
  });

  it.each(["created", "reactivated", "identifiers_added"])(
    "maps the %s suppression outcome",
    async (suppressionOutcome) => {
      const { port } = repository([{ ...closed, suppressionOutcome }]);

      await expect(
        port.closeTriageThreadNotInterested(command),
      ).resolves.toMatchObject({ suppressionOutcome });
    },
  );

  it("maps a conflict", async () => {
    const { port } = repository([{ ...bare, ...conflict }]);

    await expect(
      port.closeTriageThreadNotInterested(command),
    ).resolves.toStrictEqual(conflict);
  });

  it.each([...reasonRefusals, "no_suppression_identifier"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository([{ ...bare, outcome }]);

      await expect(
        port.closeTriageThreadNotInterested(command),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it.each([
    [
      "an unknown suppression outcome",
      [{ ...closed, suppressionOutcome: "revoked" }],
    ],
    ["a close without a suppression", [{ ...closed, suppressionId: null }]],
    [
      "a refusal that suppressed",
      [{ ...bare, outcome: "thread_closed", suppressionId: ids.suppression }],
    ],
    [
      "a conflict that suppressed",
      [{ ...bare, ...conflict, suppressionOutcome: "created" }],
    ],
    ["a Submit refusal", [{ ...bare, outcome: "submission_in_flight" }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.closeTriageThreadNotInterested(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("submitFromTriage", () => {
  const command: SubmitFromTriageCommand = Object.freeze({
    ...envelope,
    noteText: "Strong platform background.",
    removeEmployerLogo: true,
    sourceDraftId: ids.draft.toUpperCase(),
  });
  const submitted = {
    lastActorDisplayName: null,
    outcome: "submitted",
    submissionId: ids.submission,
    triageLockVersion: 5,
    wasReplayed: false,
  };

  it("maps submitted and sends exact arguments", async () => {
    const { execute, port } = repository([submitted]);

    await expect(port.submitFromTriage(command)).resolves.toStrictEqual({
      outcome: "submitted",
      submissionId: ids.submission,
      triageLockVersion: 5,
      wasReplayed: false,
    });
    expect(sql(execute)).toContain("from private.submit_from_triage(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      4,
      ids.idempotency,
      ids.correlation,
      "Strong platform background.",
      ids.draft,
      true,
    ]);
  });

  it("sends a hand-written note without a source draft", async () => {
    const { execute, port } = repository([submitted]);

    await port.submitFromTriage({
      ...command,
      removeEmployerLogo: false,
      sourceDraftId: null,
    });
    expect(execute.mock.calls[0]?.slice(-2)).toStrictEqual([null, false]);
  });

  it("maps a conflict", async () => {
    const { port } = repository([
      { ...conflict, submissionId: null, wasReplayed: false },
    ]);

    await expect(port.submitFromTriage(command)).resolves.toStrictEqual(
      conflict,
    );
  });

  it.each([
    "actor_forbidden",
    "draft_already_submitted",
    "draft_not_usable",
    "idempotency_conflict",
    "invalid_request",
    "not_found",
    "role_brain_unapproved",
    "submission_in_flight",
    "client_passed_for_role",
    "intro_already_sent",
    "channel_unsupported",
    "thread_closed",
    "thread_unmatched",
  ])("maps %s", async (outcome) => {
    const { port } = repository([
      {
        lastActorDisplayName: null,
        outcome,
        submissionId: null,
        triageLockVersion: 4,
        wasReplayed: false,
      },
    ]);

    await expect(port.submitFromTriage(command)).resolves.toStrictEqual({
      outcome,
    });
  });

  it.each([
    ["a malformed source draft", { sourceDraftId: "x" }],
    ["a note that is not text", { noteText: null }],
    ["a fractional version", { expectedLockVersion: 1.5 }],
    ["a missing logo choice", { removeEmployerLogo: undefined }],
    ["a logo choice that is not a boolean", { removeEmployerLogo: "true" }],
  ])("refuses %s without querying", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.submitFromTriage({
        ...command,
        ...overrides,
      } as unknown as SubmitFromTriageCommand),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a success without a submission", [{ ...submitted, submissionId: null }]],
    [
      "a refusal naming a submission",
      [{ ...submitted, outcome: "submission_in_flight" }],
    ],
    ["a Decline refusal", [{ ...submitted, outcome: "unknown_chip" }]],
    ["an extra key", [{ ...submitted, noteText: "x" }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.submitFromTriage(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("hides a driver failure behind the runtime error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("password=secret"));
    const port = createTriageDecisionRepository(
      execute as unknown as TriageDecisionQueryExecutor,
      () => new Error(safeDatabaseError),
    );

    await expect(port.submitFromTriage(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("loadTriageSubmissionCardPreview", () => {
  const query: LoadTriageSubmissionCardPreviewQuery = Object.freeze({
    actor,
    conversationId: ids.conversation.toUpperCase(),
  });
  const card = {
    candidateName: "Synthetic Candidate",
    cplFirstName: "Sam",
    headline: "Staff engineer",
    linkedinUrl: "https://linkedin.com/in/synthetic",
    presentation: {
      employerLogoUrl: "https://tooling.example.test/favicon.ico",
      employerName: "Example Tooling",
      photoUrl: "https://media.example.test/person.jpg",
    },
    roleTitle: "Platform Engineer",
  };
  const transcript = {
    formatterVersion: 2,
    lines: [
      {
        at: "2026-10-28T09:00:00+00:00",
        author: "Sender Synthetic",
        body: "Hi Dana",
        direction: "outbound",
      },
      {
        at: "2026-11-02T09:00:00+00:00",
        author: "Synthetic Candidate",
        body: "Sounds good.",
        direction: "inbound",
      },
    ],
  };
  const loaded = { card, outcome: "loaded", schemaVersion: 1, transcript };

  it("maps the card and sends exact arguments", async () => {
    const { execute, port } = repository([{ result: loaded }]);

    await expect(
      port.loadTriageSubmissionCardPreview(query),
    ).resolves.toStrictEqual({ card, outcome: "loaded", transcript });
    expect(sql(execute)).toContain(
      "private.load_triage_submission_card_preview(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
    ]);
  });

  it("maps a card without visuals, headline or LinkedIn", async () => {
    const bare = {
      ...card,
      headline: null,
      linkedinUrl: null,
      presentation: {
        employerLogoUrl: null,
        employerName: null,
        photoUrl: null,
      },
    };
    const { port } = repository([{ result: { ...loaded, card: bare } }]);

    await expect(
      port.loadTriageSubmissionCardPreview(query),
    ).resolves.toStrictEqual({ card: bare, outcome: "loaded", transcript });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "thread_unmatched",
  ])("maps %s", async (outcome) => {
    const { port } = repository([{ result: { outcome, schemaVersion: 1 } }]);

    await expect(
      port.loadTriageSubmissionCardPreview(query),
    ).resolves.toStrictEqual({ outcome });
  });

  it("refuses a malformed conversation id without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.loadTriageSubmissionCardPreview({ ...query, conversationId: "x" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "an http image",
      {
        ...card,
        presentation: {
          ...card.presentation,
          photoUrl: "http://media.example.test/person.jpg",
        },
      },
    ],
    [
      "an image with credentials",
      {
        ...card,
        presentation: {
          ...card.presentation,
          employerLogoUrl: "https://user:secret@tooling.example.test/logo.png",
        },
      },
    ],
    ["a script link", { ...card, linkedinUrl: "javascript:alert(1)" }],
    ["an extra card key", { ...card, noteText: "x" }],
    [
      "an extra presentation key",
      { ...card, presentation: { ...card.presentation, version: 2 } },
    ],
  ])("fails closed on %s", async (_name, value) => {
    const { port } = repository([{ result: { ...loaded, card: value } }]);

    await expect(port.loadTriageSubmissionCardPreview(query)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it.each([
    [
      "a refusal carrying a card",
      { card, outcome: "not_found", schemaVersion: 1 },
    ],
    ["an unknown outcome", { outcome: "thread_closed", schemaVersion: 1 }],
    ["another schema version", { ...loaded, schemaVersion: 2 }],
    ["a missing transcript", { card, outcome: "loaded", schemaVersion: 1 }],
    [
      "an unknown formatter version",
      { ...loaded, transcript: { ...transcript, formatterVersion: 5 } },
    ],
    [
      "a transcript line with an extra key",
      {
        ...loaded,
        transcript: {
          ...transcript,
          lines: [{ ...transcript.lines[0], step: 1 }],
        },
      },
    ],
    [
      "a transcript line with an unknown direction",
      {
        ...loaded,
        transcript: {
          ...transcript,
          lines: [{ ...transcript.lines[0], direction: "internal" }],
        },
      },
    ],
    [
      "a transcript line with a malformed time",
      {
        ...loaded,
        transcript: {
          ...transcript,
          lines: [{ ...transcript.lines[0], at: "yesterday" }],
        },
      },
    ],
  ])("fails closed on %s", async (_name, result) => {
    const { port } = repository([{ result }]);

    await expect(port.loadTriageSubmissionCardPreview(query)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

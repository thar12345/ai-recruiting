// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  boundCandidateDecisionDwellMs,
  candidateDecisionContextFieldNames,
  candidateDecisionShownAtValue,
  toCandidateDecisionContext,
  toCandidateDecisionPresentationFields,
} from "@/features/roles/candidate-decision-context";
import type { SourcingResultsDecisionPresentation } from "@/features/roles/sourcing-results-view-model";

const presentation = {
  kind: "page",
  band: "near_miss",
  review: "undecided",
  tier: "all",
  score: "50_to_80",
  company: "name:Acme Robotics",
  view: "cards",
  page: 3,
  pageSize: 50,
  ordinalOnPage: 12,
} as const satisfies SourcingResultsDecisionPresentation;
const chatPresentation = {
  kind: "chat",
  turnId: "3f6c8a58-1b6e-4d4e-9b0a-2f6f4f0f9a01",
  cardOrdinal: 3,
  cardsShown: 8,
  band: "match",
  promptVersionId: "9d0c2f6e-5b1a-4a39-8c58-7a1f3b2d4e10",
} as const satisfies SourcingResultsDecisionPresentation;
const now = 1_790_000_000_000;

/** The strategy version the form's own fence names, which a chat card's context
 * must name too. */
const formVersion = chatPresentation.promptVersionId;
const candidateDecisionContextFromFields = toCandidateDecisionContext;
const toContext = (
  fields: Parameters<typeof toCandidateDecisionContext>[0],
  nowMs: number,
) => toCandidateDecisionContext(fields, nowMs, formVersion);

function withoutKind(value: typeof presentation) {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== "kind"),
  );
}

function chatFields(shownAtMs: number | null = null) {
  return {
    ...toCandidateDecisionPresentationFields(chatPresentation),
    contextShownAt: candidateDecisionShownAtValue(shownAtMs),
    contextFirstReasonCode: "",
    contextDialogOpenedAt: "",
  };
}

function fields(
  override: Partial<
    Omit<Extract<SourcingResultsDecisionPresentation, { kind: "page" }>, "kind">
  > = {},
  shownAtMs: number | null = null,
) {
  return {
    ...toCandidateDecisionPresentationFields({ ...presentation, ...override }),
    contextShownAt: candidateDecisionShownAtValue(shownAtMs),
    contextFirstReasonCode: "",
    contextDialogOpenedAt: "",
  };
}

describe("candidate decision context fields", () => {
  it("renders every named field but the shown-at reading as strings", () => {
    const rendered = toCandidateDecisionPresentationFields(presentation);
    expect(Object.keys(rendered).sort()).toEqual(
      candidateDecisionContextFieldNames
        .filter(
          (name) =>
            name !== "contextShownAt" &&
            name !== "contextFirstReasonCode" &&
            name !== "contextDialogOpenedAt",
        )
        .sort(),
    );
    expect(rendered).toMatchObject({
      contextSchemaVersion: "2",
      contextConversationId: "",
      contextToolCallId: "",
      contextTurnId: "",
      contextCardOrdinal: "",
      contextCardsShown: "",
      contextPromptVersionId: "",
      contextBand: "near_miss",
      contextCompany: "name:Acme Robotics",
      contextPage: "3",
      contextPageSize: "50",
      contextOrdinalOnPage: "12",
    });
  });

  it("renders no company filter and an unknown shownAt as empty strings", () => {
    expect(
      toCandidateDecisionPresentationFields({ ...presentation, company: null }),
    ).toMatchObject({ contextCompany: "" });
    expect(candidateDecisionShownAtValue(null)).toBe("");
    expect(candidateDecisionShownAtValue(now - 4_000)).toBe(
      String(now - 4_000),
    );
  });

  it("round-trips a presentation into a context with the bounded dwell", () => {
    expect(toContext(fields({}, now - 4_000), now)).toEqual({
      schemaVersion: 2,
      ...withoutKind(presentation),
      dwellMs: 4_000,
      firstReasonCode: null,
      dialogOpenMs: null,
    });
    expect(toContext(fields({ company: null }), now)).toEqual({
      schemaVersion: 2,
      ...withoutKind(presentation),
      company: null,
      dwellMs: null,
      firstReasonCode: null,
      dialogOpenMs: null,
    });
  });

  it("carries the first reason and the bounded dialog time", () => {
    expect(
      toContext(
        {
          ...fields({}, now - 4_000),
          contextFirstReasonCode: "exact_skill_match",
          contextDialogOpenedAt: String(now - 2_500),
        },
        now,
      ),
    ).toMatchObject({
      firstReasonCode: "exact_skill_match",
      dialogOpenMs: 2_500,
    });
  });

  it.each(["", "abc", "-5", "1.5", String(Number.MAX_SAFE_INTEGER * 10)])(
    "reads a dialog clock of %j as an unknown dialog time",
    (opened) => {
      expect(
        toContext({ ...fields(), contextDialogOpenedAt: opened }, now),
      ).toMatchObject({ dialogOpenMs: null });
    },
  );

  it.each(["Strong", "strong-trajectory", "a".repeat(65), "1"])(
    "refuses the first reason %j",
    (code) => {
      expect(
        toContext({ ...fields(), contextFirstReasonCode: code }, now),
      ).toBeNull();
    },
  );

  it("renders a chat card as version 3 fields and leaves the page fields empty", () => {
    expect(toCandidateDecisionPresentationFields(chatPresentation)).toEqual({
      contextSchemaVersion: "3",
      contextConversationId: "",
      contextToolCallId: "",
      contextTurnId: chatPresentation.turnId,
      contextCardOrdinal: "3",
      contextCardsShown: "8",
      contextPromptVersionId: chatPresentation.promptVersionId,
      contextBand: "match",
      contextReview: "",
      contextTier: "",
      contextScore: "",
      contextCompany: "",
      contextView: "chat",
      contextPage: "",
      contextPageSize: "",
      contextOrdinalOnPage: "",
    });
  });

  it("stores a chat card as a version 3 context with the bounded dwell and dialog time", () => {
    expect(
      toContext(
        {
          ...chatFields(now - 6_000),
          contextFirstReasonCode: "exact_skill_match",
          contextDialogOpenedAt: String(now - 1_500),
        },
        now,
      ),
    ).toEqual({
      schemaVersion: 3,
      view: "chat",
      turnId: chatPresentation.turnId,
      cardOrdinal: 3,
      cardsShown: 8,
      band: "match",
      promptVersionId: chatPresentation.promptVersionId,
      dwellMs: 6_000,
      dialogOpenMs: 1_500,
      firstReasonCode: "exact_skill_match",
    });
  });

  it.each([
    ["an empty turn id", { contextTurnId: "" }],
    ["a turn id that is not a UUID", { contextTurnId: "turn-1" }],
    ["an empty prompt version id", { contextPromptVersionId: "" }],
    ["a card place beyond the cards shown", { contextCardOrdinal: "9" }],
    ["a card place of zero", { contextCardOrdinal: "0" }],
    ["a card place that is not a number", { contextCardOrdinal: "two" }],
    ["no cards shown", { contextCardsShown: "0" }],
    ["a band this shape does not store", { contextBand: "all" }],
    ["a page view", { contextView: "cards" }],
  ])("refuses a chat card with %s", (_name, override) => {
    expect(toContext({ ...chatFields(), ...override }, now)).toBeNull();
  });

  it("refuses a chat card whose prompt version is not the version the form fences", () => {
    expect(
      toCandidateDecisionContext(
        chatFields(),
        now,
        "00000000-0000-4000-8000-000000000999",
      ),
    ).toBeNull();
    expect(
      toCandidateDecisionContext(chatFields(), now, formVersion),
    ).not.toBeNull();
  });

  it("does not compare a page context with the form's version", () => {
    expect(
      toCandidateDecisionContext(
        fields(),
        now,
        "00000000-0000-4000-8000-000000000999",
      ),
    ).not.toBeNull();
  });

  it("refuses a version this build does not store", () => {
    expect(
      toContext({ ...fields(), contextSchemaVersion: "1" }, now),
    ).toBeNull();
    expect(
      toContext({ ...fields(), contextSchemaVersion: "" }, now),
    ).toBeNull();
  });

  it("refuses a version 3 card that claims a page view and a version 2 page that claims chat", () => {
    expect(toContext({ ...fields(), contextView: "chat" }, now)).toBeNull();
  });

  it("refuses fields outside the vocabularies", () => {
    expect(toContext({ ...fields(), contextBand: "hidden" }, now)).toBeNull();
    expect(toContext({ ...fields(), contextPage: "2e1" }, now)).toBeNull();
    expect(toContext({ ...fields(), contextPageSize: "10" }, now)).toBeNull();
  });
});

describe("boundCandidateDecisionDwellMs", () => {
  it.each([
    [now - 1, 1],
    [now, 0],
    [now - 86_400_000, 86_400_000],
    [now + 1, null],
    [now - 86_400_001, null],
    [null, null],
    [Number.NaN, null],
    [Number.MAX_VALUE, null],
  ])("reads shownAt %s as %s", (shownAt, expected) => {
    expect(boundCandidateDecisionDwellMs(shownAt, now)).toBe(expected);
  });
});

const packPresentation = {
  kind: "pack_panel",
  conversationId: "11111111-1111-4111-8111-111111111111",
  toolCallId: "22222222-2222-4222-8222-222222222222",
  turnId: "33333333-3333-4333-8333-333333333333",
  cardOrdinal: 2,
  cardsShown: 7,
  band: "near_miss",
  promptVersionId: chatPresentation.promptVersionId,
} as const satisfies SourcingResultsDecisionPresentation;

function packFields(shownAtMs: number | null = null) {
  return {
    ...toCandidateDecisionPresentationFields(packPresentation),
    contextShownAt: candidateDecisionShownAtValue(shownAtMs),
    contextFirstReasonCode: "",
    contextDialogOpenedAt: "",
  };
}

describe("a decision made in the pack side panel (version 5)", () => {
  it("renders the conversation, tool call and turn, the panel view, and leaves the page fields empty", () => {
    expect(toCandidateDecisionPresentationFields(packPresentation)).toEqual({
      contextSchemaVersion: "5",
      contextConversationId: packPresentation.conversationId,
      contextToolCallId: packPresentation.toolCallId,
      contextTurnId: packPresentation.turnId,
      contextCardOrdinal: "2",
      contextCardsShown: "7",
      contextPromptVersionId: packPresentation.promptVersionId,
      contextBand: "near_miss",
      contextReview: "",
      contextTier: "",
      contextScore: "",
      contextCompany: "",
      contextView: "pack_panel",
      contextPage: "",
      contextPageSize: "",
      contextOrdinalOnPage: "",
    });
  });

  it("renders every named field but the three read at submission", () => {
    expect(
      Object.keys(
        toCandidateDecisionPresentationFields(packPresentation),
      ).sort(),
    ).toEqual(
      candidateDecisionContextFieldNames
        .filter(
          (name) =>
            name !== "contextShownAt" &&
            name !== "contextFirstReasonCode" &&
            name !== "contextDialogOpenedAt",
        )
        .sort(),
    );
  });

  it("stores the Member's own decision, with the bounded dwell and dialog time and no proposal", () => {
    expect(
      toContext(
        {
          ...packFields(now - 6_000),
          contextFirstReasonCode: "exact_skill_match",
          contextDialogOpenedAt: String(now - 1_500),
        },
        now,
      ),
    ).toEqual({
      schemaVersion: 5,
      view: "pack_panel",
      conversationId: packPresentation.conversationId,
      turnId: packPresentation.turnId,
      toolCallId: packPresentation.toolCallId,
      cardOrdinal: 2,
      cardsShown: 7,
      band: "near_miss",
      promptVersionId: packPresentation.promptVersionId,
      dwellMs: 6_000,
      dialogOpenMs: 1_500,
      firstReasonCode: "exact_skill_match",
      source: "member",
      proposedActionId: null,
    });
  });

  it("records an unknown dwell as null", () => {
    expect(toContext(packFields(), now)).toMatchObject({ dwellMs: null });
  });

  it("refuses a panel row whose prompt version is not the version the form fences", () => {
    expect(
      candidateDecisionContextFromFields(
        packFields(now - 1),
        now,
        "99999999-9999-4999-8999-999999999999",
      ),
    ).toBeNull();
  });

  it.each([
    ["no conversation", { contextConversationId: "" }],
    ["a conversation that is not a UUID", { contextConversationId: "chat" }],
    ["no tool call", { contextToolCallId: "" }],
    ["a tool call that is not a UUID", { contextToolCallId: "call" }],
    ["no turn", { contextTurnId: "" }],
    ["a turn that is not a UUID", { contextTurnId: "turn-1" }],
    ["a card past the cards shown", { contextCardOrdinal: "8" }],
    ["a card ordinal of zero", { contextCardOrdinal: "0" }],
    ["the chat view", { contextView: "chat" }],
    ["the table view", { contextView: "table" }],
    ["the all band", { contextBand: "all" }],
  ])("refuses a panel row with %s", (_label, override) => {
    expect(toContext({ ...packFields(now - 1), ...override }, now)).toBeNull();
  });
});

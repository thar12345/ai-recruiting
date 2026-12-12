import { describe, expect, it } from "vitest";

import {
  candidateDecisionContextSchema,
  candidateDecisionDialogOpenMaximumMs,
  candidateDecisionDwellMaximumMs,
} from "../src/index.js";

const valid = {
  schemaVersion: 1,
  band: "match",
  review: "all",
  tier: "all",
  score: "all",
  company: null,
  view: "table",
  page: 2,
  pageSize: 25,
  ordinalOnPage: 1,
  dwellMs: 5321,
} as const;

function parse(overrides: Record<string, unknown>) {
  return candidateDecisionContextSchema.safeParse({ ...valid, ...overrides });
}

describe("candidate decision context", () => {
  it("accepts the version 1 shape", () => {
    expect(candidateDecisionContextSchema.parse(valid)).toEqual(valid);
  });

  it.each([
    ["an unknown dwell", { dwellMs: null }],
    ["the longest dwell", { dwellMs: candidateDecisionDwellMaximumMs }],
    ["a legacy run with every filter off", { band: "all" }],
    ["a legacy tier filter", { band: "all", tier: "not_fully_scored" }],
    ["the cards view", { view: "cards" }],
    ["the focus view", { view: "focus" }],
    ["the last row of a 100-row page", { pageSize: 100, ordinalOnPage: 100 }],
    ["a company that has no name", { company: "unknown" }],
    ["a company by name", { company: "name:Acme Robotics" }],
  ])("accepts %s", (_label, overrides) => {
    expect(parse(overrides).success).toBe(true);
  });

  it.each([
    ["a later schema version", { schemaVersion: 3 }],
    ["a version 2 tag on version 1 keys", { schemaVersion: 2 }],
    ["no schema version", { schemaVersion: undefined }],
    ["a band outside the vocabulary", { band: "hidden" }],
    ["a review filter outside the vocabulary", { review: "skipped" }],
    ["a tier outside the vocabulary", { tier: "4" }],
    ["a score outside the vocabulary", { score: "90_plus" }],
    ["a view outside the vocabulary", { view: "list" }],
    ["a view that differs in case", { view: "Focus" }],
    ["page zero", { page: 0 }],
    ["a fractional page", { page: 1.5 }],
    ["a page beyond the cap", { page: 100_001 }],
    ["a page size outside the vocabulary", { pageSize: 30 }],
    ["an ordinal of zero", { ordinalOnPage: 0 }],
    ["an ordinal beyond the page size", { pageSize: 25, ordinalOnPage: 26 }],
    ["a negative dwell", { dwellMs: -1 }],
    [
      "a dwell beyond one day",
      { dwellMs: candidateDecisionDwellMaximumMs + 1 },
    ],
    ["a fractional dwell", { dwellMs: 1.5 }],
    ["a missing dwell", { dwellMs: undefined }],
    ["a company without the name prefix", { company: "Acme" }],
    ["an empty company name", { company: "name:" }],
    ["a company name with edge spaces", { company: "name: Acme" }],
    ["a company name with a control character", { company: "name:Ac\nme" }],
    [
      "a company name beyond 300 characters",
      { company: `name:${"a".repeat(301)}` },
    ],
  ])("refuses %s", (_label, overrides) => {
    expect(parse(overrides).success).toBe(false);
  });

  it("refuses a key the version does not define", () => {
    expect(parse({ sort: "match_rank" }).success).toBe(false);
  });

  it("refuses anything that is not an object", () => {
    expect(candidateDecisionContextSchema.safeParse(null).success).toBe(false);
    expect(candidateDecisionContextSchema.safeParse("{}").success).toBe(false);
  });
});

describe("candidate decision context version 2", () => {
  const v2 = {
    ...valid,
    schemaVersion: 2,
    firstReasonCode: "strong_trajectory",
    dialogOpenMs: 4210,
  } as const;
  const parseV2 = (overrides: Record<string, unknown>) =>
    candidateDecisionContextSchema.safeParse({ ...v2, ...overrides });

  it("accepts the version 2 shape", () => {
    expect(candidateDecisionContextSchema.parse(v2)).toEqual(v2);
  });

  it.each([
    ["no first reason", { firstReasonCode: null }],
    ["an unknown dialog time", { dialogOpenMs: null }],
    [
      "the longest dialog time",
      { dialogOpenMs: candidateDecisionDialogOpenMaximumMs },
    ],
    [
      "a rejection standard as the first reason",
      { firstReasonCode: "too_senior" },
    ],
    ["a 64-character code", { firstReasonCode: "a".repeat(64) }],
  ])("accepts %s", (_label, overrides) => {
    expect(parseV2(overrides).success).toBe(true);
  });

  it.each([
    ["a missing first reason", { firstReasonCode: undefined }],
    ["a missing dialog time", { dialogOpenMs: undefined }],
    ["an empty first reason", { firstReasonCode: "" }],
    ["an upper-case first reason", { firstReasonCode: "Strong" }],
    ["a first reason with a dash", { firstReasonCode: "strong-trajectory" }],
    ["a 65-character first reason", { firstReasonCode: "a".repeat(65) }],
    ["a negative dialog time", { dialogOpenMs: -1 }],
    [
      "a dialog time beyond one day",
      { dialogOpenMs: candidateDecisionDialogOpenMaximumMs + 1 },
    ],
    ["a fractional dialog time", { dialogOpenMs: 1.5 }],
    ["an extra key", { sort: "match_rank" }],
    ["an ordinal beyond the page size", { pageSize: 25, ordinalOnPage: 26 }],
  ])("refuses %s", (_label, overrides) => {
    expect(parseV2(overrides).success).toBe(false);
  });

  it("refuses version 1 keys that carry the version 2 tag's extras", () => {
    expect(
      candidateDecisionContextSchema.safeParse({
        ...valid,
        firstReasonCode: null,
        dialogOpenMs: null,
      }).success,
    ).toBe(false);
  });
});

describe("candidate decision context version 3 (chat)", () => {
  const chat = {
    schemaVersion: 3,
    view: "chat",
    turnId: "00000000-0000-4000-8000-000000000481",
    cardOrdinal: 2,
    cardsShown: 5,
    band: "near_miss",
    promptVersionId: "00000000-0000-4000-8000-000000000482",
    dwellMs: 1200,
    dialogOpenMs: null,
    firstReasonCode: null,
  } as const;

  it("accepts a decision made from a chat card", () => {
    expect(candidateDecisionContextSchema.parse(chat)).toEqual(chat);
  });

  it.each([
    ["the table view", { view: "table" }],
    ["the cards view", { view: "cards" }],
    ["the focus view", { view: "focus" }],
    ["a card past the cards shown", { cardOrdinal: 6 }],
    ["a card ordinal of zero", { cardOrdinal: 0 }],
    ["the all band", { band: "all" }],
    ["the hidden band", { band: "hidden" }],
    ["a turn id that is not a uuid", { turnId: "turn" }],
    ["a prompt version id that is not a uuid", { promptVersionId: "p" }],
    ["a dwell beyond a day", { dwellMs: candidateDecisionDwellMaximumMs + 1 }],
    [
      "a dialog beyond a day",
      { dialogOpenMs: candidateDecisionDialogOpenMaximumMs + 1 },
    ],
    ["a reason code outside the shape", { firstReasonCode: "Not Valid" }],
    ["a version 1 key", { page: 1 }],
  ])("refuses %s", (_label, overrides) => {
    expect(
      candidateDecisionContextSchema.safeParse({ ...chat, ...overrides })
        .success,
    ).toBe(false);
  });
});

describe("candidate decision context version 4 (chat, with its source)", () => {
  const member = {
    schemaVersion: 4,
    view: "chat",
    turnId: "00000000-0000-4000-8000-000000000481",
    cardOrdinal: 2,
    cardsShown: 5,
    band: "near_miss",
    promptVersionId: "00000000-0000-4000-8000-000000000482",
    dwellMs: 1200,
    dialogOpenMs: null,
    firstReasonCode: null,
    source: "member",
    proposedActionId: null,
  } as const;
  const proposal = {
    ...member,
    source: "agent_proposal",
    proposedActionId: "00000000-0000-4000-8000-000000000483",
  } as const;

  it("accepts a Member's own decision and a confirmed proposal", () => {
    expect(candidateDecisionContextSchema.parse(member)).toEqual(member);
    expect(candidateDecisionContextSchema.parse(proposal)).toEqual(proposal);
  });

  it("keeps the keys in the version 3 order, then the source and the proposal", () => {
    expect(Object.keys(candidateDecisionContextSchema.parse(proposal))).toEqual(
      [
        "schemaVersion",
        "view",
        "turnId",
        "cardOrdinal",
        "cardsShown",
        "band",
        "promptVersionId",
        "dwellMs",
        "dialogOpenMs",
        "firstReasonCode",
        "source",
        "proposedActionId",
      ],
    );
  });

  it.each([
    [
      "a proposal named on a Member decision",
      { proposedActionId: proposal.proposedActionId },
    ],
    ["a proposal decision without its proposal", { source: "agent_proposal" }],
    [
      "a proposal id that is not a uuid",
      { source: "agent_proposal", proposedActionId: "proposal" },
    ],
    ["an unknown source", { source: "agent" }],
    ["a null source", { source: null }],
    ["the table view", { view: "table" }],
    ["a card past the cards shown", { cardOrdinal: 6 }],
    ["a turn id that is not a uuid", { turnId: "turn" }],
    ["a version 1 key", { page: 1 }],
  ])("refuses %s", (_label, overrides) => {
    expect(
      candidateDecisionContextSchema.safeParse({ ...member, ...overrides })
        .success,
    ).toBe(false);
  });

  it("refuses a missing source or proposal key", () => {
    for (const key of ["source", "proposedActionId"] as const) {
      const incomplete: Record<string, unknown> = { ...member };
      delete incomplete[key];
      expect(candidateDecisionContextSchema.safeParse(incomplete).success).toBe(
        false,
      );
    }
  });

  it("keeps version 3 free of the new keys", () => {
    const v3: Record<string, unknown> = { ...member, schemaVersion: 3 };
    delete v3.source;
    delete v3.proposedActionId;
    expect(candidateDecisionContextSchema.safeParse(v3).success).toBe(true);
    expect(
      candidateDecisionContextSchema.safeParse({
        ...member,
        schemaVersion: 3,
      }).success,
    ).toBe(false);
  });
});

describe("candidate decision context version 5 (pack panel)", () => {
  const member = {
    schemaVersion: 5,
    view: "pack_panel",
    conversationId: "00000000-0000-4000-8000-000000000587",
    turnId: "00000000-0000-4000-8000-000000000481",
    toolCallId: "00000000-0000-4000-8000-000000000588",
    cardOrdinal: 2,
    cardsShown: 5,
    band: "near_miss",
    promptVersionId: "00000000-0000-4000-8000-000000000482",
    dwellMs: 1200,
    dialogOpenMs: 4210,
    firstReasonCode: "too_senior",
    source: "member",
    proposedActionId: null,
  } as const;
  const proposal = {
    ...member,
    view: "agent_batch",
    source: "agent_proposal",
    proposedActionId: "00000000-0000-4000-8000-000000000483",
  } as const;

  it("accepts a Member's own panel decision and a confirmed agent batch", () => {
    expect(candidateDecisionContextSchema.parse(member)).toEqual(member);
    expect(candidateDecisionContextSchema.parse(proposal)).toEqual(proposal);
  });

  it("pairs the agent batch view with a proposal source both ways", () => {
    expect(
      candidateDecisionContextSchema.safeParse({
        ...proposal,
        view: "pack_panel",
      }).success,
    ).toBe(false);
    expect(
      candidateDecisionContextSchema.safeParse({
        ...proposal,
        source: "member",
        proposedActionId: null,
      }).success,
    ).toBe(false);
    expect(
      candidateDecisionContextSchema.safeParse({
        ...member,
        view: "agent_batch",
      }).success,
    ).toBe(false);
  });

  it("holds exactly the fourteen keys the database validator checks", () => {
    expect(Object.keys(candidateDecisionContextSchema.parse(member))).toEqual([
      "schemaVersion",
      "view",
      "conversationId",
      "turnId",
      "toolCallId",
      "cardOrdinal",
      "cardsShown",
      "band",
      "promptVersionId",
      "dwellMs",
      "dialogOpenMs",
      "firstReasonCode",
      "source",
      "proposedActionId",
    ]);
  });

  it.each([
    ["an unknown dwell", { dwellMs: null }],
    ["no dialog time", { dialogOpenMs: null }],
    ["no first reason", { firstReasonCode: null }],
    ["the longest dwell", { dwellMs: candidateDecisionDwellMaximumMs }],
    ["the last card of the list", { cardOrdinal: 5 }],
    ["the match band", { band: "match" }],
  ])("accepts %s", (_label, overrides) => {
    expect(
      candidateDecisionContextSchema.safeParse({ ...member, ...overrides })
        .success,
    ).toBe(true);
  });

  it.each([
    ["the chat view", { view: "chat" }],
    ["the table view", { view: "table" }],
    ["the cards view", { view: "cards" }],
    ["a conversation id that is not a uuid", { conversationId: "chat" }],
    ["a tool call id that is not a uuid", { toolCallId: "call" }],
    ["a turn id that is not a uuid", { turnId: "turn" }],
    ["a card past the cards shown", { cardOrdinal: 6 }],
    ["a card ordinal of zero", { cardOrdinal: 0 }],
    ["a fractional card ordinal", { cardOrdinal: 1.5 }],
    ["the all band", { band: "all" }],
    ["a dwell beyond a day", { dwellMs: candidateDecisionDwellMaximumMs + 1 }],
    [
      "a dialog beyond a day",
      { dialogOpenMs: candidateDecisionDialogOpenMaximumMs + 1 },
    ],
    ["a reason code outside the shape", { firstReasonCode: "Not Valid" }],
    [
      "a proposal named on a Member decision",
      { proposedActionId: proposal.proposedActionId },
    ],
    ["a proposal decision without its proposal", { source: "agent_proposal" }],
    [
      "a panel decision that names a proposal",
      {
        source: "agent_proposal",
        proposedActionId: proposal.proposedActionId,
      },
    ],
    ["an unknown source", { source: "agent" }],
    ["an unknown view", { view: "agent_bulk" }],
    ["a version 1 key", { page: 1 }],
  ])("refuses %s", (_label, overrides) => {
    expect(
      candidateDecisionContextSchema.safeParse({ ...member, ...overrides })
        .success,
    ).toBe(false);
  });

  it("refuses a missing conversation, tool call, source or proposal key", () => {
    for (const key of [
      "conversationId",
      "toolCallId",
      "source",
      "proposedActionId",
    ] as const) {
      const incomplete: Record<string, unknown> = { ...member };
      delete incomplete[key];
      expect(candidateDecisionContextSchema.safeParse(incomplete).success).toBe(
        false,
      );
    }
  });

  it("keeps version 4 free of the conversation and the tool call", () => {
    expect(
      candidateDecisionContextSchema.safeParse({
        ...member,
        schemaVersion: 4,
        view: "chat",
      }).success,
    ).toBe(false);
  });
});

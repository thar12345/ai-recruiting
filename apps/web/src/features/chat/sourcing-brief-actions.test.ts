// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assertChatPilot: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingBrief: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
  saveSourcingBrief: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  loadSourcingBrief: mocks.loadSourcingBrief,
  saveSourcingBrief: mocks.saveSourcingBrief,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/features/chat/chat-pilot.server", () => ({
  assertChatPilot: mocks.assertChatPilot,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  emptySourcingBrief,
  sourcingBriefPendingQuestionSchema,
  type SourcingBrief,
} from "@provena/contracts";

import {
  saveSourcingBriefAnswerAction,
  saveSourcingBriefCardAnswersAction,
} from "./sourcing-brief-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const conversationId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000202";
const fields = {
  companyIds: "[]",
  conversationId,
  expectedVersion: "3",
  itemKey: "location",
  mode: "any",
  quantifier: "any",
  roleId,
};

function form(overrides: Record<string, string> = {}): FormData {
  const submitted = new FormData();
  for (const [name, value] of Object.entries({ ...fields, ...overrides }))
    submitted.set(name, value);
  return submitted;
}

const loaded = {
  brief: emptySourcingBrief(null),
  briefId: "00000000-0000-4000-8000-000000000301",
  createdAt: new Date("2026-11-14T10:00:00Z"),
  ok: true,
  source: "agent",
  state: "loaded",
  versionNumber: 3,
} as const;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.assertChatPilot.mockResolvedValue(undefined);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic",
  });
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.close.mockResolvedValue(undefined);
  mocks.loadSourcingBrief.mockResolvedValue(loaded);
  mocks.saveSourcingBrief.mockResolvedValue({ ok: true, versionNumber: 4 });
});

describe("saveSourcingBriefAnswerAction", () => {
  it('saves an "any" answer as the Member\'s own, against the version the card showed', async () => {
    const state = await saveSourcingBriefAnswerAction(form());

    expect(state).toEqual({ status: "saved", versionNumber: 4 });
    expect(mocks.saveSourcingBrief).toHaveBeenCalledTimes(1);
    const command = mocks.saveSourcingBrief.mock.calls[0]?.[1];
    expect(command).toMatchObject({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
      expectedVersion: 3,
      roleId,
      source: "member",
      toolCallId: null,
    });
    expect(command.briefJson.items.location).toMatchObject({
      answer: { any: true },
      source: "member",
      status: "answered",
    });
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("saves picked companies by id", async () => {
    await saveSourcingBriefAnswerAction(
      form({
        companyIds: JSON.stringify(["ramp-com", "brex-com"]),
        itemKey: "target_companies",
        mode: "companies",
        quantifier: "current",
      }),
    );

    const command = mocks.saveSourcingBrief.mock.calls[0]?.[1];
    expect(command.briefJson.items.target_companies.answer).toMatchObject({
      any: false,
      companies: [
        { providerCompanyId: "ramp-com" },
        { providerCompanyId: "brex-com" },
      ],
      quantifier: "current",
    });
  });

  it("refuses a malformed request before any database is opened", async () => {
    for (const bad of [
      form({ itemKey: "salary" }),
      form({ mode: "text" }),
      form({ conversationId: "x" }),
      form({ expectedVersion: "0" }),
      form({ expectedVersion: "03" }),
      form({ companyIds: "not json" }),
      form({ companyIds: JSON.stringify([""]) }),
      form({ quantifier: "past" }),
    ]) {
      expect(await saveSourcingBriefAnswerAction(bad)).toEqual({
        code: "invalid",
        status: "error",
      });
    }
    const extra = form();
    extra.set("extra", "1");
    expect(await saveSourcingBriefAnswerAction(extra)).toEqual({
      code: "invalid",
      status: "error",
    });
    const missing = form();
    missing.delete("roleId");
    expect(await saveSourcingBriefAnswerAction(missing)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.assertChatPilot).not.toHaveBeenCalled();
  });

  it("saves a skip of any item, location included, as the Member's own no preference", async () => {
    const state = await saveSourcingBriefAnswerAction(
      form({ itemKey: "location", mode: "skip" }),
    );

    expect(state).toEqual({ status: "saved", versionNumber: 4 });
    const command = mocks.saveSourcingBrief.mock.calls[0]?.[1];
    expect(command.briefJson.items.location).toMatchObject({
      answer: null,
      skipReason: "no_preference",
      source: "member",
      status: "skipped",
    });
  });

  it("refuses an answer code cannot build: any on compensation, companies for location", async () => {
    for (const bad of [
      form({ itemKey: "compensation", mode: "any" }),
      form({ itemKey: "location", mode: "companies" }),
    ]) {
      expect(await saveSourcingBriefAnswerAction(bad)).toEqual({
        code: "invalid",
        status: "error",
      });
    }
    expect(mocks.saveSourcingBrief).not.toHaveBeenCalled();
  });

  it("answers conflict when the stored version is not the one the card showed, without writing", async () => {
    mocks.loadSourcingBrief.mockResolvedValue({ ...loaded, versionNumber: 5 });
    expect(await saveSourcingBriefAnswerAction(form())).toEqual({
      code: "conflict",
      status: "error",
    });
    expect(mocks.saveSourcingBrief).not.toHaveBeenCalled();
  });

  it("answers not found when no brief is stored or it cannot be read", async () => {
    for (const result of [
      { ok: true, state: "none" },
      { error: { code: "sourcing_brief_not_found" }, ok: false },
      { error: { code: "sourcing_brief_forbidden" }, ok: false },
    ]) {
      mocks.loadSourcingBrief.mockResolvedValue(result);
      expect(await saveSourcingBriefAnswerAction(form())).toEqual({
        code: "not_found",
        status: "error",
      });
    }
  });

  it("maps each refusal of the save door", async () => {
    for (const [code, expected] of [
      ["sourcing_brief_conflict", "conflict"],
      ["sourcing_brief_turn_running", "turn_running"],
      ["sourcing_brief_invalid", "invalid"],
      ["sourcing_brief_company_ungrounded", "invalid"],
      ["sourcing_brief_role_archived", "not_found"],
      ["sourcing_brief_role_not_in_focus", "not_found"],
      ["sourcing_brief_conversation_archived", "not_found"],
      ["sourcing_brief_forbidden", "not_found"],
      ["sourcing_brief_role_brain_not_ready", "role_brain_not_ready"],
    ] as const) {
      mocks.saveSourcingBrief.mockResolvedValue({ error: { code }, ok: false });
      expect(await saveSourcingBriefAnswerAction(form()), code).toEqual({
        code: expected,
        status: "error",
      });
    }
  });

  it("never reports a failed or uncertain write as saved", async () => {
    mocks.saveSourcingBrief.mockRejectedValue(new Error("connection reset"));
    expect(await saveSourcingBriefAnswerAction(form())).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledTimes(1);

    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no database");
    });
    expect(await saveSourcingBriefAnswerAction(form())).toEqual({
      code: "unavailable",
      status: "error",
    });
  });

  it("requires the chat pilot before it reads or writes anything", async () => {
    mocks.assertChatPilot.mockRejectedValue(new Error("not enrolled"));
    await expect(saveSourcingBriefAnswerAction(form())).rejects.toThrow(
      "not enrolled",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

const cardToolCallId = "00000000-0000-4000-8000-000000000401";

const seniorityAnswer = {
  any: false,
  leadsTeam: null,
  levels: [],
  maxYears: 8,
  minYears: 5,
};

/** A brief that waits on a card asking about target companies and seniority. */
function briefWaitingOnCard(): SourcingBrief {
  return {
    ...emptySourcingBrief(null),
    pendingQuestion: sourcingBriefPendingQuestionSchema.parse({
      kind: "card",
      questions: [
        {
          itemKey: "target_companies",
          kind: "companies",
          options: [
            {
              label: "Ramp",
              providerCompanyId: "ramp-com",
              recommended: true,
            },
            {
              label: "Brex",
              providerCompanyId: "brex-com",
              recommended: false,
            },
          ],
          quantifier: "any",
          recommendedFrom: { source: "agent" },
          text: "Which companies should I look at?",
        },
        {
          itemKey: "seniority",
          kind: "choice",
          options: [
            {
              answer: seniorityAnswer,
              label: "5-8 years",
              recommended: true,
            },
            {
              answer: { ...seniorityAnswer, maxYears: null, minYears: 8 },
              label: "8+ years",
              recommended: false,
            },
          ],
          recommendedFrom: { source: "job_description" },
          text: "How many years of experience?",
        },
      ],
      toolCallId: cardToolCallId,
      turnId: "00000000-0000-4000-8000-000000000402",
    }),
  };
}

const cardAnswers = {
  answers: [
    { itemKey: "target_companies", mode: "recommended" },
    { itemKey: "seniority", mode: "recommended" },
  ],
  toolCallId: cardToolCallId,
};

function cardForm(
  overrides: Record<string, string> = {},
  answers: unknown = cardAnswers,
): FormData {
  const submitted = new FormData();
  const posted = {
    answers: JSON.stringify(answers),
    conversationId,
    expectedVersion: "3",
    roleId,
    ...overrides,
  };
  for (const [name, value] of Object.entries(posted))
    submitted.set(name, value);
  return submitted;
}

describe("saveSourcingBriefCardAnswersAction", () => {
  beforeEach(() => {
    mocks.loadSourcingBrief.mockResolvedValue({
      ...loaded,
      brief: briefWaitingOnCard(),
    });
  });

  it("saves every recommended answer in one Member version and clears the card", async () => {
    const state = await saveSourcingBriefCardAnswersAction(cardForm());

    expect(state).toEqual({ status: "saved", versionNumber: 4 });
    expect(mocks.saveSourcingBrief).toHaveBeenCalledTimes(1);
    const command = mocks.saveSourcingBrief.mock.calls[0]?.[1];
    expect(command).toMatchObject({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
      expectedVersion: 3,
      roleId,
      source: "member",
      toolCallId: null,
    });
    expect(command.briefJson.items.target_companies).toMatchObject({
      answer: { companies: [{ providerCompanyId: "ramp-com" }] },
      source: "member",
      status: "answered",
    });
    expect(command.briefJson.items.seniority).toMatchObject({
      answer: seniorityAnswer,
      source: "member",
      status: "answered",
    });
    expect(command.briefJson.pendingQuestion).toBeNull();
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("saves a changed option, a skip and a not sure from the same card", async () => {
    await saveSourcingBriefCardAnswersAction(
      cardForm(
        {},
        {
          answers: [
            { itemKey: "target_companies", mode: "unknown" },
            { itemKey: "seniority", mode: "option", optionIndex: 1 },
          ],
          toolCallId: cardToolCallId,
        },
      ),
    );
    const brief = mocks.saveSourcingBrief.mock.calls[0]?.[1].briefJson;
    expect(brief.items.target_companies).toMatchObject({
      skipReason: "unknown",
      status: "skipped",
    });
    expect(brief.items.seniority.answer).toMatchObject({
      maxYears: null,
      minYears: 8,
    });

    mocks.saveSourcingBrief.mockClear();
    await saveSourcingBriefCardAnswersAction(
      cardForm(
        {},
        {
          answers: [
            { itemKey: "target_companies", mode: "skip" },
            { itemKey: "seniority", mode: "skip" },
          ],
          toolCallId: cardToolCallId,
        },
      ),
    );
    const skipped = mocks.saveSourcingBrief.mock.calls[0]?.[1].briefJson;
    expect(skipped.items.seniority).toMatchObject({
      skipReason: "no_preference",
      status: "skipped",
    });
  });

  it("refuses a malformed request before any database is opened", async () => {
    const [first] = cardAnswers.answers;
    for (const bad of [
      cardForm({ answers: "not json" }),
      cardForm({ answers: JSON.stringify({ answers: [] }) }),
      cardForm({}, { answers: [], toolCallId: cardToolCallId }),
      cardForm({}, { ...cardAnswers, toolCallId: "x" }),
      cardForm({}, { ...cardAnswers, extra: true }),
      cardForm({}, { answers: [first, first], toolCallId: cardToolCallId }),
      cardForm(
        {},
        {
          answers: [
            ...cardAnswers.answers,
            { itemKey: "location", mode: "skip" },
            { itemKey: "education", mode: "skip" },
            { itemKey: "compensation", mode: "skip" },
          ],
          toolCallId: cardToolCallId,
        },
      ),
      cardForm(
        {},
        {
          answers: [{ itemKey: "seniority", mode: "text" }],
          toolCallId: cardToolCallId,
        },
      ),
      cardForm(
        {},
        {
          answers: [{ itemKey: "seniority", mode: "option", optionIndex: 6 }],
          toolCallId: cardToolCallId,
        },
      ),
      cardForm({
        answers: `${JSON.stringify(cardAnswers)}${" ".repeat(8_200)}`,
      }),
      cardForm({ conversationId: "x" }),
      cardForm({ expectedVersion: "0" }),
      cardForm({ expectedVersion: "03" }),
      cardForm({ roleId: "x" }),
    ]) {
      expect(await saveSourcingBriefCardAnswersAction(bad)).toEqual({
        code: "invalid",
        status: "error",
      });
    }
    const extra = cardForm();
    extra.set("extra", "1");
    expect(await saveSourcingBriefCardAnswersAction(extra)).toEqual({
      code: "invalid",
      status: "error",
    });
    const twice = cardForm();
    twice.append("roleId", roleId);
    expect(await saveSourcingBriefCardAnswersAction(twice)).toEqual({
      code: "invalid",
      status: "error",
    });
    const missing = cardForm();
    missing.delete("roleId");
    expect(await saveSourcingBriefCardAnswersAction(missing)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.assertChatPilot).not.toHaveBeenCalled();
  });

  it("sends a Member who is not signed in to the sign-in page before anything else", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(
      saveSourcingBriefCardAnswersAction(cardForm()),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.assertChatPilot).not.toHaveBeenCalled();
  });

  it("refuses an answer for an item the card does not ask, or a company it did not offer", async () => {
    for (const answers of [
      [{ itemKey: "location", mode: "skip" }],
      [
        {
          itemKey: "target_companies",
          mode: "companies",
          providerCompanyIds: ["stripe-com"],
          quantifier: "any",
        },
      ],
    ]) {
      expect(
        await saveSourcingBriefCardAnswersAction(
          cardForm({}, { answers, toolCallId: cardToolCallId }),
        ),
      ).toEqual({ code: "invalid", status: "error" });
    }
    expect(mocks.saveSourcingBrief).not.toHaveBeenCalled();
  });

  it("answers conflict for a card the brief no longer waits on, or another call's card, without writing", async () => {
    expect(
      await saveSourcingBriefCardAnswersAction(
        cardForm(
          {},
          {
            answers: cardAnswers.answers,
            toolCallId: "00000000-0000-4000-8000-000000000499",
          },
        ),
      ),
    ).toEqual({ code: "conflict", status: "error" });

    mocks.loadSourcingBrief.mockResolvedValue({
      ...loaded,
      brief: emptySourcingBrief(null),
    });
    expect(await saveSourcingBriefCardAnswersAction(cardForm())).toEqual({
      code: "conflict",
      status: "error",
    });
    expect(mocks.saveSourcingBrief).not.toHaveBeenCalled();
  });

  it("answers conflict when the stored version is not the one the card showed, without writing", async () => {
    mocks.loadSourcingBrief.mockResolvedValue({
      ...loaded,
      brief: briefWaitingOnCard(),
      versionNumber: 5,
    });
    expect(await saveSourcingBriefCardAnswersAction(cardForm())).toEqual({
      code: "conflict",
      status: "error",
    });
    expect(mocks.saveSourcingBrief).not.toHaveBeenCalled();
  });

  it("answers not found when no brief is stored or it cannot be read", async () => {
    for (const result of [
      { ok: true, state: "none" },
      { error: { code: "sourcing_brief_not_found" }, ok: false },
      { error: { code: "sourcing_brief_forbidden" }, ok: false },
    ]) {
      mocks.loadSourcingBrief.mockResolvedValue(result);
      expect(await saveSourcingBriefCardAnswersAction(cardForm())).toEqual({
        code: "not_found",
        status: "error",
      });
    }
  });

  it("maps each refusal of the save door", async () => {
    for (const [code, expected] of [
      ["sourcing_brief_conflict", "conflict"],
      ["sourcing_brief_turn_running", "turn_running"],
      ["sourcing_brief_invalid", "invalid"],
      ["sourcing_brief_company_ungrounded", "invalid"],
      ["sourcing_brief_role_brain_citation", "invalid"],
      ["sourcing_brief_role_archived", "not_found"],
      ["sourcing_brief_forbidden", "not_found"],
      ["sourcing_brief_role_brain_not_ready", "role_brain_not_ready"],
    ] as const) {
      mocks.saveSourcingBrief.mockResolvedValue({ error: { code }, ok: false });
      expect(
        await saveSourcingBriefCardAnswersAction(cardForm()),
        code,
      ).toEqual({ code: expected, status: "error" });
    }
  });

  it("never reports a failed or uncertain write as saved", async () => {
    mocks.saveSourcingBrief.mockRejectedValue(new Error("connection reset"));
    expect(await saveSourcingBriefCardAnswersAction(cardForm())).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledTimes(1);

    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no database");
    });
    expect(await saveSourcingBriefCardAnswersAction(cardForm())).toEqual({
      code: "unavailable",
      status: "error",
    });
  });

  it("requires the chat pilot before it reads or writes anything", async () => {
    mocks.assertChatPilot.mockRejectedValue(new Error("not enrolled"));
    await expect(
      saveSourcingBriefCardAnswersAction(cardForm()),
    ).rejects.toThrow("not enrolled");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

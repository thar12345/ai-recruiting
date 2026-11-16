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

import { emptySourcingBrief } from "@provena/contracts";

import { saveSourcingBriefAnswerAction } from "./sourcing-brief-actions";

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

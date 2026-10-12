// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  labelSourcingSample: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  labelSourcingSample: mocks.labelSourcingSample,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
// `next/navigation` and `next/cache` are deliberately not mocked: this action
// never redirects and never revalidates, so the module must load and run
// without them.

import { labelSourcingSampleAction } from "./sourcing-calibration-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const criterionOne = "00000000-0000-4000-8000-000000000301";
const criterionTwo = "00000000-0000-4000-8000-000000000302";
const verdicts = [
  { strategyCriterionId: criterionOne, verdict: "met" },
  { strategyCriterionId: criterionTwo, verdict: "not_enough_evidence" },
];
const fields = {
  criterionVerdicts: JSON.stringify(verdicts),
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  note: "",
  overallWouldApprove: "true",
  roleId: "00000000-0000-4000-8000-000000000201",
  sampleId: "00000000-0000-4000-8000-000000000203",
  strategyVersionId: "00000000-0000-4000-8000-000000000206",
};
const idle = { status: "idle" } as const;

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides }))
    submitted.set(key, value);
  return submitted;
}

describe("labelSourcingSampleAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      labelSourcingSample: mocks.labelSourcingSample,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.labelSourcingSample.mockResolvedValue({
      outcome: "labelled",
      receipt: {
        labelCount: 3,
        labelledAt: new Date("2026-10-12T10:00:00Z"),
        wasReplayed: false,
      },
    });
  });

  it("sends the posted answers with the authenticated Member pair and a correlation id", async () => {
    await labelSourcingSampleAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.labelSourcingSample).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
        criterionVerdicts: verdicts,
        idempotencyKey: fields.idempotencyKey,
        note: null,
        overallWouldApprove: true,
        roleId: fields.roleId,
        sampleId: fields.sampleId,
        strategyVersionId: fields.strategyVersionId,
      },
    );
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("trims a note and sends a negative overall answer", async () => {
    await labelSourcingSampleAction(
      idle,
      form({ note: "  Too junior.  ", overallWouldApprove: "false" }),
    );
    expect(mocks.labelSourcingSample.mock.calls[0]?.[1]).toMatchObject({
      note: "Too junior.",
      overallWouldApprove: false,
    });
  });

  it("returns the stored count on success", async () => {
    await expect(labelSourcingSampleAction(idle, form())).resolves.toEqual({
      labelCount: 3,
      sampleId: fields.sampleId,
      status: "success",
    });
  });

  it("accepts a version with no judgement criteria", async () => {
    await labelSourcingSampleAction(idle, form({ criterionVerdicts: "[]" }));
    expect(mocks.labelSourcingSample.mock.calls[0]?.[1]).toMatchObject({
      criterionVerdicts: [],
    });
  });

  it.each([
    ["a role id that is not a uuid", { roleId: "role" }],
    ["a sample id that is not a uuid", { sampleId: "sample" }],
    ["an idempotency key that is not a uuid", { idempotencyKey: "key" }],
    [
      "an overall answer that is not true or false",
      { overallWouldApprove: "1" },
    ],
    ["verdicts that are not JSON", { criterionVerdicts: "[not json" }],
    ["verdicts that are not a list", { criterionVerdicts: "{}" }],
    [
      "a verdict outside the judge's vocabulary",
      {
        criterionVerdicts: JSON.stringify([
          { strategyCriterionId: criterionOne, verdict: "maybe" },
        ]),
      },
    ],
    [
      "the same criterion twice",
      {
        criterionVerdicts: JSON.stringify([
          { strategyCriterionId: criterionOne, verdict: "met" },
          { strategyCriterionId: criterionOne, verdict: "not" },
        ]),
      },
    ],
    [
      "a verdict carrying an extra key",
      {
        criterionVerdicts: JSON.stringify([
          { agrees: true, strategyCriterionId: criterionOne, verdict: "met" },
        ]),
      },
    ],
    ["a note over 2000 characters", { note: "x".repeat(2001) }],
  ])("rejects %s without opening a database", async (_name, overrides) => {
    await expect(
      labelSourcingSampleAction(idle, form(overrides)),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.labelSourcingSample).not.toHaveBeenCalled();
  });

  it.each(["duplicate", "missing", "actor", "company", "band"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate") submitted.append("sampleId", fields.sampleId);
      if (kind === "missing") submitted.delete("strategyVersionId");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "company") submitted.set("companyId", fields.roleId);
      if (kind === "band") submitted.set("band", "match");
      await expect(labelSourcingSampleAction(idle, submitted)).resolves.toEqual(
        { code: "invalid", status: "error" },
      );
      expect(mocks.labelSourcingSample).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("ignores the framework's own action fields", async () => {
    const submitted = form();
    submitted.set("$ACTION_ID_abc", "");
    await expect(
      labelSourcingSampleAction(idle, submitted),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(labelSourcingSampleAction(idle, form())).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["invalid_request", "invalid"],
    ["idempotency_conflict", "conflict"],
    ["already_labelled", "already_labelled"],
    ["suppressed", "suppressed"],
    ["profile_redacted", "expired"],
    ["criteria_mismatch", "criteria_changed"],
    ["role_inactive", "not_labellable"],
    ["role_brain_not_approved", "not_labellable"],
    ["role_not_found", "unavailable"],
    ["sample_not_found", "unavailable"],
    ["something_new", "unavailable"],
  ])("maps the %s outcome to %s", async (outcome, code) => {
    mocks.labelSourcingSample.mockResolvedValue({ outcome });
    await expect(labelSourcingSampleAction(idle, form())).resolves.toEqual({
      code,
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable, never success, when the command throws", async () => {
    mocks.labelSourcingSample.mockRejectedValue(new Error("down"));
    await expect(labelSourcingSampleAction(idle, form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable when the config cannot be read", async () => {
    mocks.loadWebServerConfig.mockImplementation(() => {
      throw new Error("config");
    });
    await expect(labelSourcingSampleAction(idle, form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("still reports a stored label when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close"));
    await expect(
      labelSourcingSampleAction(idle, form()),
    ).resolves.toMatchObject({ status: "success" });
  });
});

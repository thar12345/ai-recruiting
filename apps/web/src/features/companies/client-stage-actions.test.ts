// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  setClientCompanyStage: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  setClientCompanyStage: mocks.setClientCompanyStage,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { idleCompanyClientStageActionState } from "./client-stage-action-state";
import { setClientCompanyStageAction } from "./client-stage-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  companyId: "00000000-0000-4000-8000-000000000201",
  companySlug: "warp",
  expectedLockVersion: "1",
  fundingTotalUsd: "12000000",
  growthPercent: "180",
  headcount: "20",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  latestRound: "series_a",
};
const idle = idleCompanyClientStageActionState;
const database = Object.freeze({ close: mocks.close });

function form(overrides: Readonly<Record<string, string>> = {}): FormData {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides })) {
    submitted.set(key, value);
  }
  return submitted;
}

describe("setClientCompanyStageAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
    mocks.setClientCompanyStage.mockResolvedValue({
      lockVersion: 2,
      outcome: "saved",
      wasReplayed: false,
    });
  });

  it("sends the figures with the authenticated Member pair, growth as basis points and a fresh correlation id", async () => {
    await setClientCompanyStageAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.setClientCompanyStage).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        companyId: fields.companyId,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
        expectedLockVersion: 1,
        fundingTotalUsd: 12_000_000,
        growthBasisPoints: 18_000,
        headcount: 20,
        idempotencyKey: fields.idempotencyKey,
        latestRound: "series_a",
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads a blank figure as unknown and keeps a round alone as a stage", async () => {
    await setClientCompanyStageAction(
      idle,
      form({
        fundingTotalUsd: "",
        growthPercent: "",
        headcount: "",
        latestRound: "seed",
      }),
    );
    expect(mocks.setClientCompanyStage.mock.calls[0]![1]).toMatchObject({
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: null,
      latestRound: "seed",
    });
  });

  it.each([
    ["180", 18_000],
    ["-5.5", -550],
    ["0.07", 7],
    ["1000000", 100_000_000],
    ["-100", -10_000],
  ])("stores growth of %s percent as %i basis points", async (text, basis) => {
    await setClientCompanyStageAction(idle, form({ growthPercent: text }));
    expect(mocks.setClientCompanyStage.mock.calls[0]![1]).toMatchObject({
      growthBasisPoints: basis,
    });
  });

  it("returns success and revalidates the Company page", async () => {
    await expect(setClientCompanyStageAction(idle, form())).resolves.toEqual({
      status: "success",
      wasReplayed: false,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      "/companies/warp",
    );
  });

  it("reports a replay as success", async () => {
    mocks.setClientCompanyStage.mockResolvedValueOnce({
      lockVersion: 2,
      outcome: "replayed",
      wasReplayed: true,
    });
    await expect(setClientCompanyStageAction(idle, form())).resolves.toEqual({
      status: "success",
      wasReplayed: true,
    });
  });

  it.each([
    [{ companyId: "invalid" }],
    [{ expectedLockVersion: "01" }],
    [{ expectedLockVersion: "-1" }],
    [{ idempotencyKey: "invalid" }],
    [{ companySlug: "" }],
    [{ headcount: "x".repeat(17) }],
  ])(
    "rejects invalid form values %j without opening a database",
    async (overrides) => {
      await expect(
        setClientCompanyStageAction(idle, form(overrides)),
      ).resolves.toEqual({ code: "invalid", field: null, status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.setClientCompanyStage).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ headcount: "-1" }, "headcount"],
    [{ headcount: "1.5" }, "headcount"],
    [{ headcount: "10000001" }, "headcount"],
    [{ headcount: "twenty" }, "headcount"],
    [{ fundingTotalUsd: "-3" }, "fundingTotalUsd"],
    [{ fundingTotalUsd: "9007199254740993" }, "fundingTotalUsd"],
    [{ growthPercent: "fast" }, "growthPercent"],
    [{ growthPercent: "1.234" }, "growthPercent"],
    [{ growthPercent: "-100.01" }, "growthPercent"],
    [{ growthPercent: "1000001" }, "growthPercent"],
    [{ latestRound: "series_z" }, "latestRound"],
    [{ latestRound: "grant" }, "latestRound"],
  ])(
    "names the field of an invalid figure %j before any database is opened",
    async (overrides, field) => {
      await expect(
        setClientCompanyStageAction(idle, form(overrides)),
      ).resolves.toEqual({ code: "invalid", field, status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.setClientCompanyStage).not.toHaveBeenCalled();
    },
  );

  it("refuses a stage that has no headcount, round or total raised, because growth alone is not a size", async () => {
    await expect(
      setClientCompanyStageAction(
        idle,
        form({
          fundingTotalUsd: "",
          growthPercent: "40",
          headcount: "",
          latestRound: "",
        }),
      ),
    ).resolves.toEqual({
      code: "invalid",
      field: "headcount",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each(["duplicate", "missing", "actor", "unknown"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate") submitted.append("headcount", "99");
      if (kind === "missing") submitted.delete("latestRound");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "unknown") submitted.set("source", "provider");
      await expect(
        setClientCompanyStageAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", field: null, status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.setClientCompanyStage).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(setClientCompanyStageAction(idle, form())).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid_request", "invalid"],
    ["actor_forbidden", "forbidden"],
    ["company_not_found", "not-found"],
    ["state_conflict", "conflict"],
    ["idempotency_conflict", "conflict"],
    ["an_outcome_nobody_mapped", "unavailable"],
  ])("maps %s to %s without revalidating", async (outcome, code) => {
    mocks.setClientCompanyStage.mockResolvedValueOnce({ outcome });
    await expect(setClientCompanyStageAction(idle, form())).resolves.toEqual({
      code,
      field: null,
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an uncertain command exception as unavailable", async () => {
    mocks.setClientCompanyStage.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );
    await expect(setClientCompanyStageAction(idle, form())).resolves.toEqual({
      code: "unavailable",
      field: null,
      status: "error",
    });
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(
      setClientCompanyStageAction(idle, form()),
    ).resolves.toMatchObject({ status: "success" });
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing raw errors",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });
      await expect(setClientCompanyStageAction(idle, form())).resolves.toEqual({
        code: "unavailable",
        field: null,
        status: "error",
      });
      expect(mocks.setClientCompanyStage).not.toHaveBeenCalled();
    },
  );
});

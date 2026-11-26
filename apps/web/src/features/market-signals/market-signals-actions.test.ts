// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  setMarketCompanyListedOn: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { idleMarketCompanyListingActionState } from "./market-signals-action-state";
import { setMarketCompanyListedOnAction } from "./market-signals-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  expectedLockVersion: "9007199254740993",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  intent: "set",
  listedOn: "2026-10-01",
  marketCompanyId: "00000000-0000-4000-8000-000000000301",
};
const idle = idleMarketCompanyListingActionState;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function form(
  overrides: Readonly<Record<string, string | null>> = {},
): FormData {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides })) {
    if (value !== null) submitted.set(key, value);
  }
  return submitted;
}
const clearForm = () => form({ intent: "clear", listedOn: null });

const answer = (outcome: string, change: Record<string, unknown> = {}) => ({
  listedOn: "2026-10-01",
  listedOnOrigin: "member",
  lockVersion: BigInt("9007199254740994"),
  outcome,
  wasReplayed: false,
  ...change,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-23T22:30:00.000Z"));
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    close: mocks.close,
    setMarketCompanyListedOn: mocks.setMarketCompanyListedOn,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.redirect.mockImplementation((target: string) => {
    throw new Error(`REDIRECT:${target}`);
  });
  mocks.setMarketCompanyListedOn.mockResolvedValue(answer("set"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("setting the listing day", () => {
  it("sends the posted day with the authenticated Member pair, a lock version past 53 bits and a correlation id", async () => {
    const state = await setMarketCompanyListedOnAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.setMarketCompanyListedOn).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(uuidPattern),
      expectedLockVersion: BigInt("9007199254740993"),
      idempotencyKey: fields.idempotencyKey,
      listedOn: "2026-10-01",
      marketCompanyId: fields.marketCompanyId,
    });
    expect(state).toEqual({
      listedOn: "2026-10-01",
      lockVersion: "9007199254740994",
      outcome: "set",
      status: "success",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("revalidates the company page and the overview", async () => {
    await setMarketCompanyListedOnAction(idle, form());

    expect(mocks.revalidatePath.mock.calls).toEqual([
      [`/beta/market-signals/${fields.marketCompanyId}`],
      ["/beta/market-signals"],
    ]);
  });

  it("accepts the day of today and the first day of 1900", async () => {
    for (const day of ["2026-11-23", "1900-01-01"]) {
      mocks.setMarketCompanyListedOn.mockResolvedValue(
        answer("set", { listedOn: day }),
      );
      expect(
        await setMarketCompanyListedOnAction(idle, form({ listedOn: day })),
      ).toMatchObject({ listedOn: day, status: "success" });
    }
  });

  it("clears the day with a null day and no day field", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue(
      answer("cleared", { listedOn: null }),
    );

    const state = await setMarketCompanyListedOnAction(idle, clearForm());

    expect(mocks.setMarketCompanyListedOn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ listedOn: null }),
    );
    expect(state).toEqual({
      listedOn: null,
      lockVersion: "9007199254740994",
      outcome: "cleared",
      status: "success",
    });
  });

  it("reports an unchanged request as a success", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue(
      answer("unchanged", { lockVersion: BigInt(4) }),
    );

    expect(await setMarketCompanyListedOnAction(idle, form())).toEqual({
      listedOn: "2026-10-01",
      lockVersion: "4",
      outcome: "unchanged",
      status: "success",
    });
  });
});

describe("what the form could not have sent", () => {
  const invalid = {
    code: "invalid",
    current: null,
    status: "error",
  } as const;

  it.each([
    ["an actor id", form({ actorMemberId: fields.marketCompanyId })],
    ["an extra field", form({ note: "x" })],
    ["a missing key", form({ idempotencyKey: null })],
    ["a missing lock version", form({ expectedLockVersion: null })],
    ["a missing company", form({ marketCompanyId: null })],
    ["a missing intent", form({ intent: null })],
    ["an unknown intent", form({ intent: "mark" })],
    ["a set without a day", form({ listedOn: null })],
    ["a clear with a day", form({ intent: "clear" })],
    ["a company that is not a uuid", form({ marketCompanyId: "nope" })],
    ["a key that is not a uuid", form({ idempotencyKey: "nope" })],
    ["a lock version with a leading zero", form({ expectedLockVersion: "01" })],
    [
      "a lock version over 18 digits",
      form({ expectedLockVersion: "1".repeat(19) }),
    ],
    ["a negative lock version", form({ expectedLockVersion: "-1" })],
    ["a day that is not a real day", form({ listedOn: "2026-02-30" })],
    ["a day in another format", form({ listedOn: "10/01/2026" })],
    ["a day with a time", form({ listedOn: "2026-10-01T00:00:00Z" })],
    ["an empty day", form({ listedOn: "" })],
  ])("refuses %s before any database is opened", async (_name, submitted) => {
    expect(await setMarketCompanyListedOnAction(idle, submitted)).toEqual(
      invalid,
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.setMarketCompanyListedOn).not.toHaveBeenCalled();
  });

  it("refuses a field posted twice", async () => {
    const twice = form();
    twice.append("listedOn", "2026-10-02");

    expect(await setMarketCompanyListedOnAction(idle, twice)).toEqual(invalid);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("ignores the framework's own fields", async () => {
    const submitted = form();
    submitted.set("$ACTION_ID_abc", "x");
    submitted.set("$ACTION_REF_1", "1");

    expect(await setMarketCompanyListedOnAction(idle, submitted)).toMatchObject(
      {
        status: "success",
      },
    );
  });

  it.each([
    ["tomorrow", "2026-11-24"],
    ["a year ahead", "2027-11-23"],
    ["the day before 1900", "1899-12-31"],
  ])(
    "refuses %s as out of range before any database is opened",
    async (_name, day) => {
      expect(
        await setMarketCompanyListedOnAction(idle, form({ listedOn: day })),
      ).toEqual({ code: "date_out_of_range", current: null, status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    },
  );
});

describe("who may set it", () => {
  it("lets the redirect of a Member who is not active pass, and opens no database", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("REDIRECT:/not-authorized"),
    );

    await expect(setMarketCompanyListedOnAction(idle, form())).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the door refuses, and closes the handle", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue({
      outcome: "actor_forbidden",
      wasReplayed: false,
    });

    await expect(setMarketCompanyListedOnAction(idle, form())).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("every other answer", () => {
  it("returns a conflict with what the company holds now and revalidates nothing", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue({
      listedOn: "2025-04-01",
      listedOnOrigin: "news",
      lockVersion: BigInt(9),
      outcome: "conflict",
      wasReplayed: false,
    });

    expect(await setMarketCompanyListedOnAction(idle, form())).toEqual({
      code: "conflict",
      current: { listedOn: "2025-04-01", lockVersion: "9", origin: "news" },
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("returns an idempotency conflict as a conflict with what the company holds", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue({
      listedOn: null,
      listedOnOrigin: null,
      lockVersion: BigInt(4),
      outcome: "idempotency_conflict",
      wasReplayed: false,
    });

    expect(await setMarketCompanyListedOnAction(idle, form())).toEqual({
      code: "conflict",
      current: { listedOn: null, lockVersion: "4", origin: null },
      status: "error",
    });
  });

  it("returns a company that does not exist as not found", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue({
      outcome: "not_found",
      wasReplayed: false,
    });

    expect(await setMarketCompanyListedOnAction(idle, form())).toEqual({
      code: "not_found",
      current: null,
      status: "error",
    });
  });

  it("returns a day the door refuses on the other side of midnight as out of range", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue({
      outcome: "invalid_request",
      wasReplayed: false,
    });

    expect(
      await setMarketCompanyListedOnAction(
        idle,
        form({ listedOn: "2026-11-23" }),
      ),
    ).toEqual({ code: "date_out_of_range", current: null, status: "error" });
  });

  it("returns any other refusal of the door as invalid", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue({
      outcome: "invalid_request",
      wasReplayed: false,
    });

    expect(await setMarketCompanyListedOnAction(idle, form())).toEqual({
      code: "invalid",
      current: null,
      status: "error",
    });
  });

  it("never reads an outcome it does not know as a success", async () => {
    mocks.setMarketCompanyListedOn.mockResolvedValue({
      outcome: "replayed",
      wasReplayed: true,
    });

    expect(await setMarketCompanyListedOnAction(idle, form())).toEqual({
      code: "unavailable",
      current: null,
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("is unavailable when the command throws, and closes the handle", async () => {
    mocks.setMarketCompanyListedOn.mockRejectedValue(new Error("down"));

    expect(await setMarketCompanyListedOnAction(idle, form())).toEqual({
      code: "unavailable",
      current: null,
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable when the configuration cannot be read", async () => {
    mocks.loadWebServerConfig.mockImplementation(() => {
      throw new Error("missing");
    });

    expect(await setMarketCompanyListedOnAction(idle, form())).toEqual({
      code: "unavailable",
      current: null,
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("still returns the stored write when the handle will not close", async () => {
    mocks.close.mockRejectedValue(new Error("close"));

    expect(await setMarketCompanyListedOnAction(idle, form())).toMatchObject({
      outcome: "set",
      status: "success",
    });
  });

  it("still returns the stored write when a revalidation throws", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("revalidate");
    });

    expect(await setMarketCompanyListedOnAction(idle, form())).toMatchObject({
      outcome: "set",
      status: "success",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(2);
  });
});

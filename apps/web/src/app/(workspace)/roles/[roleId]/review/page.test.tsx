// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT ${href}`);
  }),
  requireMember: vi.fn(async () => undefined),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));

import RoleReviewPage from "./page";

const roleId = "11111111-1111-4111-8111-111111111111";
const run = "8a9c5a20-62e8-4b65-8ddb-646a271a2a83";
const thread = "22222222-2222-4222-8222-222222222222";

function render(searchParams: Record<string, string | string[]>) {
  return RoleReviewPage({
    params: Promise.resolve({ roleId }),
    searchParams: Promise.resolve(searchParams),
  } as Parameters<typeof RoleReviewPage>[0]);
}

beforeEach(() => vi.clearAllMocks());

describe("review route redirect", () => {
  it.each<[string, Record<string, string | string[]>, string]>([
    ["a run", { run }, `/roles/${roleId}/sourcing?run=${run}`],
    [
      "an upper-case run with the old pass, candidate and cursor dropped",
      {
        run: run.toUpperCase(),
        pass: "skipped",
        candidate: thread,
        after: thread,
      },
      `/roles/${roleId}/sourcing?run=${run}`,
    ],
    [
      "a run and a chat",
      { run, thread },
      `/roles/${roleId}/sourcing?thread=${thread}&run=${run}`,
    ],
    [
      "a run and a malformed chat",
      { run, thread: "not-a-chat" },
      `/roles/${roleId}/sourcing?run=${run}`,
    ],
    ["no run", {}, `/roles/${roleId}/sourcing`],
    ["a malformed run", { run: "not-a-run" }, `/roles/${roleId}/sourcing`],
    ["a repeated run", { run: [run, run] }, `/roles/${roleId}/sourcing`],
  ])("lands %s on Sourcing", async (_name, searchParams, expected) => {
    await expect(render(searchParams)).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(expected);
    expect(mocks.requireMember).toHaveBeenCalledOnce();
  });

  it("requires a Member before reading the URL", async () => {
    mocks.requireMember.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT /login"),
    );
    await expect(render({ run })).rejects.toThrow("NEXT_REDIRECT /login");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

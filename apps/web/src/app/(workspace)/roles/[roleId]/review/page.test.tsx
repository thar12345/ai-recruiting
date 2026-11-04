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
  it.each<[string, Record<string, string | string[]>]>([
    ["no query", {}],
    ["a run", { run }],
    ["a run and a chat", { run, thread }],
    [
      "the old pass, candidate and cursor",
      { run, pass: "skipped", candidate: thread, after: thread },
    ],
    ["a malformed run", { run: "not-a-run" }],
    ["a repeated run", { run: [run, run] }],
  ])(
    "lands %s on the Sourcing tab with no query",
    async (_name, searchParams) => {
      await expect(render(searchParams)).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(
        `/roles/${roleId}/sourcing`,
      );
      expect(mocks.requireMember).toHaveBeenCalledOnce();
    },
  );

  it("requires a Member before redirecting", async () => {
    mocks.requireMember.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT /login"),
    );
    await expect(render({ run })).rejects.toThrow("NEXT_REDIRECT /login");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

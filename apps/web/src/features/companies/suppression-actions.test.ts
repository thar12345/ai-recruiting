// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  apply: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (original) => ({
  ...(await original<typeof import("@provena/application")>()),
  addManualCompanySuppression: mocks.apply,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: async () => ({ id: "member", authUserId: "auth" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { LinkedInControlInventoryIncompleteError } from "@provena/application";
import { addCompanySuppressionAction } from "./suppression-actions";
const idle = { status: "idle" } as const;
function form() {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    companyId: "00000000-0000-4000-8000-000000000101",
    companySlug: "synthetic-company",
    displayName: "Synthetic candidate",
    email: "synthetic@example.test",
    linkedInUrl: "",
    reasonNote: "",
  }))
    data.set(key, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.create.mockReturnValue({ close: mocks.close });
  mocks.close.mockResolvedValue(undefined);
});
it("reports incomplete LinkedIn scope and no suppression success", async () => {
  mocks.apply.mockRejectedValue(new LinkedInControlInventoryIncompleteError());
  expect(await addCompanySuppressionAction(idle, form())).toEqual({
    status: "error",
    code: "linkedin-control-incomplete",
  });
  expect(mocks.revalidate).not.toHaveBeenCalled();
  expect(mocks.close).toHaveBeenCalledOnce();
});
it("keeps confirmed suppression success when close or revalidation fails", async () => {
  mocks.apply.mockResolvedValue({
    ok: true,
    outcome: "created",
    suppression: { identifierKinds: ["email"], stoppedSequenceMemberCount: 0 },
  });
  mocks.close.mockRejectedValue(new Error("close"));
  mocks.revalidate.mockImplementation(() => {
    throw new Error("cache");
  });
  expect(await addCompanySuppressionAction(idle, form())).toMatchObject({
    status: "success",
    outcome: "created",
  });
});
it("does not reinterpret ordinary failures as an incomplete LinkedIn inventory", async () => {
  mocks.apply.mockRejectedValue(new Error("private detail"));
  expect(await addCompanySuppressionAction(idle, form())).toEqual({
    status: "error",
    code: "unavailable",
  });
});

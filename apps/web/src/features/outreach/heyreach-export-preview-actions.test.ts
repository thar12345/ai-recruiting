// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  createDatabase: vi.fn(),
  close: vi.fn(),
  loadExportCandidates: vi.fn(),
  requireActiveMember: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://synthetic-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
import { loadHeyReachExportPreviewAction } from "./heyreach-export-preview-actions";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { id: id(1), authUserId: id(2) };
const input = { roleId: id(3), scope: { kind: "campaign" } as const };
const candidate = {
  kind: "exportable",
  membershipId: id(5),
  fullName: "Synthetic Person",
  row: {
    firstName: "Synthetic",
    lastName: "Person",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-export",
    company: null,
    position: null,
    location: null,
  },
};
const snapshot = {
  companyId: id(4),
  ...input,
  candidates: [
    candidate,
    {
      kind: "skipped",
      membershipId: id(6),
      fullName: "Missing URL",
      reason: "no_linkedin_url",
    },
  ],
};
describe("protected on-open export preview", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.close.mockResolvedValue(undefined);
    mocks.loadExportCandidates.mockResolvedValue({
      outcome: "loaded",
      snapshot,
    });
    mocks.redirect.mockImplementation(() => {
      throw new Error("REDIRECT");
    });
  });
  it("loads the complete scope with the active pair and strips all CSV/private data", async () => {
    expect(await loadHeyReachExportPreviewAction(input)).toEqual({
      outcome: "loaded",
      ...input,
      candidates: [
        {
          kind: "exportable",
          membershipId: id(5),
          fullName: "Synthetic Person",
        },
        {
          kind: "no_linkedin_url",
          membershipId: id(6),
          fullName: "Missing URL",
        },
      ],
    });
    expect(mocks.loadExportCandidates).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
        request: expect.objectContaining(input),
        requestHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      }),
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it.each([
    null,
    {},
    { ...input, roleId: "bad" },
    { ...input, actorMemberId: id(1) },
    { ...input, scope: { kind: "campaign", members: [] } },
  ])("refuses invalid input before opening a handle: %j", async (value) => {
    expect(await loadHeyReachExportPreviewAction(value)).toEqual({
      outcome: "unavailable",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
  });
  it("preserves the active-Member guard before parsing or opening", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("AUTH"));
    await expect(loadHeyReachExportPreviewAction(null)).rejects.toThrow("AUTH");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
  it("closes before redirecting a protected active-pair refusal", async () => {
    mocks.loadExportCandidates.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await expect(loadHeyReachExportPreviewAction(input)).rejects.toThrow(
      "REDIRECT",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.close.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.redirect.mock.invocationCallOrder[0]!,
    );
  });
  it.each([
    { outcome: "role_not_found" },
    { outcome: "invalid_request" },
    { outcome: "loaded", snapshot: { ...snapshot, roleId: id(99) } },
    {
      outcome: "loaded",
      snapshot: { ...snapshot, candidates: [candidate, candidate] },
    },
  ])(
    "never displays malformed/mismatched scope content: %j",
    async (result) => {
      mocks.loadExportCandidates.mockResolvedValue(result);
      expect(await loadHeyReachExportPreviewAction(input)).toEqual({
        outcome: "unavailable",
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );
  it("closes a failed read and exposes no exception details", async () => {
    mocks.loadExportCandidates.mockRejectedValue(
      new Error("private diagnostics"),
    );
    expect(await loadHeyReachExportPreviewAction(input)).toEqual({
      outcome: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});

// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  request: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  requestCandidateEnrichment: mocks.request,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({
  webLogger: { error: vi.fn() },
}));

import { requestCandidateEnrichmentAction } from "./sourcing-enrichment-actions";
import { idleSourcingEnrichmentActionState } from "./sourcing-results-state";

const ids = {
  auth: "00000000-0000-4000-8000-000000000001",
  idempotency: "00000000-0000-4000-8000-000000000002",
  member: "00000000-0000-4000-8000-000000000003",
  result: "00000000-0000-4000-8000-000000000004",
  role: "00000000-0000-4000-8000-000000000005",
  run: "00000000-0000-4000-8000-000000000006",
  workItem: "00000000-0000-4000-8000-000000000007",
} as const;

function form(overrides: Record<string, string> = {}) {
  const data = new FormData();
  for (const [name, value] of Object.entries({
    expectedPriceMilliCredits: "3000",
    expectedScoringReservationMilliUsd: "176",
    idempotencyKey: ids.idempotency,
    resultId: ids.result,
    roleId: ids.role,
    runId: ids.run,
    ...overrides,
  }))
    data.set(name, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: ids.auth,
    id: ids.member,
  });
});

describe("requestCandidateEnrichmentAction", () => {
  it("supplies the session actor and exact quote, then revalidates the Role", async () => {
    mocks.request.mockResolvedValue({
      enrichment: {
        completionRevision: 2,
        enrichmentWorkItemId: ids.workItem,
        generation: 1,
      },
      ok: true,
      outcome: "requested",
    });
    const state = await requestCandidateEnrichmentAction(
      idleSourcingEnrichmentActionState,
      form(),
    );
    expect(state).toEqual({
      generation: 1,
      outcome: "requested",
      resultId: ids.result,
      status: "success",
    });
    expect(mocks.request).toHaveBeenCalledWith(
      { close: mocks.close },
      expect.objectContaining({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        expectedPriceMilliCredits: 3_000,
        expectedScoringReservationMilliUsd: 176,
        idempotencyKey: ids.idempotency,
        resultId: ids.result,
        roleId: ids.role,
        runId: ids.run,
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${ids.role}/sourcing`,
    );
    expect(mocks.close).toHaveBeenCalled();
  });

  it.each([
    [{ expectedPriceMilliCredits: "0" }],
    [{ expectedPriceMilliCredits: "3000.5" }],
    [{ expectedScoringReservationMilliUsd: "-1" }],
    [{ resultId: "not-a-uuid" }],
    [{ actorMemberId: ids.member }],
  ])("refuses a tampered form %j without writing", async (overrides) => {
    const state = await requestCandidateEnrichmentAction(
      idleSourcingEnrichmentActionState,
      form(overrides),
    );
    expect(state).toMatchObject({ code: "invalid", status: "error" });
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("maps refusals to closed codes and redirects forbidden actors", async () => {
    mocks.request.mockResolvedValue({
      error: {
        code: "sourcing_enrichment_request_price_changed",
        kind: "conflict",
      },
      ok: false,
    });
    await expect(
      requestCandidateEnrichmentAction(
        idleSourcingEnrichmentActionState,
        form(),
      ),
    ).resolves.toMatchObject({ code: "price_changed", status: "error" });

    mocks.request.mockResolvedValue({
      error: {
        code: "sourcing_enrichment_request_forbidden",
        kind: "forbidden",
      },
      ok: false,
    });
    await requestCandidateEnrichmentAction(
      idleSourcingEnrichmentActionState,
      form(),
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reports an unavailable database without claiming success", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("offline");
    });
    await expect(
      requestCandidateEnrichmentAction(
        idleSourcingEnrichmentActionState,
        form(),
      ),
    ).resolves.toMatchObject({ code: "unavailable", status: "error" });
  });
});

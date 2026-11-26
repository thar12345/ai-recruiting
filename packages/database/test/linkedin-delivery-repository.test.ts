import { describe, expect, it, vi } from "vitest";
import { createLinkedInDeliveryRepository } from "../src/linkedin-delivery-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fence = { dispatchId: id(1), claimToken: id(2), claimGeneration: 3 };
const observationFence = {
  observationId: id(9),
  claimToken: id(2),
  claimGeneration: 1,
};
const credential = "b".repeat(64);
const specification = {
  stage: "invite",
  campaignName: `pv-li-invite-${id(7)}`,
  providerListId: "100",
  externalReference: id(7),
  connectionNote: "Hello {first_name}",
  recruitingMessage: "About {role_title}",
  senderFirstName: "Taylor",
  senderTitle: null,
  roleTitle: "Engineer",
  companyName: "Example Co",
};
const importClaim = {
  dispatchId: id(1),
  claimToken: id(2),
  claimGeneration: 1,
  operation: "import",
  stage: "invite",
  stageId: id(7),
  subjectId: id(8),
  companyId: id(3),
  roleId: id(4),
  physicalSenderId: id(5),
  workspaceId: "123",
  providerConnectionId: id(6),
  providerAccountId: "501",
  providerCampaignId: "200",
  enrollmentId: id(10),
  profileUrl: "https://www.linkedin.com/in/ada-example/",
  firstName: "Ada",
  lastName: "Lovelace",
  participationIds: [],
  specification,
};
const lead = {
  campaignLeadId: "77",
  memberId: "ACoAAB",
  campaignStatus: "InSequence",
  connectionStatus: "ConnectionAccepted",
  messageStatus: "None",
} as const;

class SyntheticError extends Error {}
function setup(result: unknown) {
  const execute = vi.fn<
    (
      query: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => [{ result }]);
  return {
    execute,
    repository: createLinkedInDeliveryRepository(
      execute,
      () => new SyntheticError(),
    ),
  };
}

describe("LinkedIn delivery repository", () => {
  it("claims slots with the exact claim scope and keeps the ledger subject", async () => {
    const { execute, repository } = setup({
      outcome: "claimed",
      claims: [importClaim],
    });
    const result = await repository.claimLinkedInDeliverySlots({
      limit: 5,
      claimToken: id(2),
      leaseSeconds: 120,
      credentialSha256: "a".repeat(64),
    });
    expect(result).toEqual({ outcome: "claimed", claims: [importClaim] });
    expect(execute.mock.calls[0]?.[0].join("?")).toBe(
      "select private.claim_linkedin_delivery_slots(?::integer,?::uuid,?::integer,?::text) as result",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      5,
      id(2),
      120,
      "a".repeat(64),
    ]);
  });
  it("refuses a claim without a well-formed key hash before any query", async () => {
    const { execute, repository } = setup({ outcome: "claimed", claims: [] });
    for (const credentialSha256 of ["A".repeat(64), "a".repeat(63), ""]) {
      await expect(
        repository.claimLinkedInDeliverySlots({
          limit: 1,
          claimToken: id(2),
          leaseSeconds: 120,
          credentialSha256,
        }),
      ).rejects.toBeInstanceOf(SyntheticError);
    }
    expect(execute).not.toHaveBeenCalled();
  });
  it("refuses a claim for another token, a start with a profile, or extra keys", async () => {
    for (const claim of [
      { ...importClaim, claimToken: id(11) },
      { ...importClaim, operation: "start" },
      { ...importClaim, extra: true },
      { ...importClaim, specification: { ...specification, stage: "message" } },
    ]) {
      const { repository } = setup({ outcome: "claimed", claims: [claim] });
      await expect(
        repository.claimLinkedInDeliverySlots({
          limit: 1,
          claimToken: id(2),
          leaseSeconds: 120,
          credentialSha256: "a".repeat(64),
        }),
      ).rejects.toBeInstanceOf(SyntheticError);
    }
  });
  it("keeps a blank last name null on an import claim", async () => {
    const claim = { ...importClaim, lastName: null };
    const { repository } = setup({ outcome: "claimed", claims: [claim] });
    await expect(
      repository.claimLinkedInDeliverySlots({
        limit: 1,
        claimToken: id(2),
        leaseSeconds: 120,
        credentialSha256: "a".repeat(64),
      }),
    ).resolves.toEqual({ outcome: "claimed", claims: [claim] });
  });
  it("keeps a missing frozen first name null on an import claim", async () => {
    const claim = { ...importClaim, firstName: null };
    const { repository } = setup({ outcome: "claimed", claims: [claim] });
    await expect(
      repository.claimLinkedInDeliverySlots({
        limit: 1,
        claimToken: id(2),
        leaseSeconds: 120,
        credentialSha256: "a".repeat(64),
      }),
    ).resolves.toEqual({ outcome: "claimed", claims: [claim] });
  });
  it("validates claim limits before any query", async () => {
    const { execute, repository } = setup({ outcome: "claimed", claims: [] });
    await expect(
      repository.claimLinkedInDeliverySlots({
        limit: 6,
        claimToken: id(2),
        leaseSeconds: 120,
        credentialSha256: "a".repeat(64),
      }),
    ).rejects.toBeInstanceOf(SyntheticError);
    expect(execute).not.toHaveBeenCalled();
  });
  it("parses admission refusals and deferrals with closed codes", async () => {
    const refused = setup({ outcome: "refused", code: "authority_revoked" });
    await expect(
      refused.repository.admitLinkedInDeliveryEffect(fence, {
        subjectId: id(8),
      }),
    ).resolves.toEqual({ outcome: "refused", code: "authority_revoked" });
    expect(refused.execute.mock.calls[0]?.[0].join("?")).toBe(
      "select private.admit_linkedin_delivery_effect(?::uuid,?::uuid,?::bigint,?::uuid) as result",
    );
    const deferred = setup({
      outcome: "deferred",
      code: "outside_window",
      retryAt: "2026-11-24T14:00:00+00:00",
    });
    await expect(
      deferred.repository.admitLinkedInDeliveryEffect(fence, {
        subjectId: id(8),
      }),
    ).resolves.toEqual({
      outcome: "deferred",
      code: "outside_window",
      retryAt: "2026-11-24T14:00:00+00:00",
    });
    const unknown = setup({ outcome: "refused", code: "made_up" });
    await expect(
      unknown.repository.admitLinkedInDeliveryEffect(fence, {
        subjectId: id(8),
      }),
    ).rejects.toBeInstanceOf(SyntheticError);
  });
  it("marks with the credential digest and refuses a prefixed digest", async () => {
    const { execute, repository } = setup({ outcome: "dispatching" });
    await expect(
      repository.markLinkedInDeliveryDispatching(fence, {
        subjectId: id(8),
        credentialSha256: credential,
      }),
    ).resolves.toEqual({ outcome: "dispatching" });
    expect(execute.mock.calls[0]?.[0].join("?")).toBe(
      "select private.mark_linkedin_delivery_dispatching(?::uuid,?::uuid,?::bigint,?::uuid,?::text) as result",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      3,
      id(8),
      credential,
    ]);
    await expect(
      repository.markLinkedInDeliveryDispatching(fence, {
        subjectId: id(8),
        credentialSha256: `sha256:${credential}`,
      }),
    ).rejects.toBeInstanceOf(SyntheticError);
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it.each([
    [{ kind: "not_dispatched", errorCode: "spec_unbuildable" }, "queued"],
    [{ kind: "acknowledged", importCounts: null }, "acknowledged"],
    [{ kind: "unknown", reason: "mutation_unresolved" }, "unknown"],
    [{ kind: "rate_limited" }, "queued"],
    [{ kind: "retryable", errorCode: "provider_unavailable" }, "queued"],
    [
      { kind: "operator_required", reason: "campaign_not_draft" },
      "operator_required",
    ],
    [{ kind: "membership", lead }, "observed"],
    [{ kind: "list_membership" }, "acknowledged"],
    [{ kind: "campaign_readback", status: "IN_PROGRESS" }, "observed"],
  ] as const)("records %j as exact JSON", async (result, state) => {
    const { execute, repository } = setup({ outcome: "recorded", state });
    await expect(
      repository.recordLinkedInDeliveryResult(fence, result),
    ).resolves.toEqual({ outcome: "recorded", state });
    expect(execute.mock.calls[0]?.at(-1)).toBe(JSON.stringify(result));
  });
  it("refuses an unknown result kind and a malformed lead before any query", async () => {
    const { execute, repository } = setup({
      outcome: "recorded",
      state: "observed",
    });
    await expect(
      repository.recordLinkedInDeliveryResult(fence, {
        kind: "membership",
        lead: { ...lead, connectionStatus: "Accepted" as never },
      }),
    ).rejects.toBeInstanceOf(SyntheticError);
    expect(execute).not.toHaveBeenCalled();
  });
  it("claims and settles observations", async () => {
    const claim = {
      observationId: id(9),
      claimToken: id(2),
      claimGeneration: 1,
      participationId: id(12),
      stage: "invite",
      stageId: id(7),
      workspaceId: "123",
      providerAccountId: "501",
      providerCampaignId: "200",
      profileUrl: "https://www.linkedin.com/in/ada-example/",
      memberId: null,
      specification,
    };
    const claimed = setup({ outcome: "claimed", claims: [claim] });
    await expect(
      claimed.repository.claimLinkedInDeliveryObservations({
        limit: 25,
        claimToken: id(2),
        leaseSeconds: 120,
      }),
    ).resolves.toEqual({ outcome: "claimed", claims: [claim] });
    const settled = setup({ outcome: "settled" });
    await expect(
      settled.repository.settleLinkedInDeliveryObservation(observationFence, {
        kind: "observed",
        lead,
      }),
    ).resolves.toEqual({ outcome: "settled" });
    expect(settled.execute.mock.calls[0]?.[0].join("?")).toBe(
      "select private.settle_linkedin_delivery_observation(?::uuid,?::uuid,?::bigint,?::jsonb) as result",
    );
  });
});

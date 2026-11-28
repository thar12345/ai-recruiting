import { describe, expect, it, vi } from "vitest";
import type {
  LinkedInStageParticipation,
  LinkedInDeliveryEffectSubject,
  LinkedInDeliveryEvidence,
} from "@provena/application";
import { createLinkedInDeliveryLedgerRepository } from "../src/linkedin-delivery-ledger-repository.ts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-11-22T12:00:00Z";
const participation: LinkedInStageParticipation = {
  participationId: id(1),
  enrollmentId: id(2),
  stageId: id(3),
  companyId: id(4),
  roleId: id(5),
  versionId: id(6),
  reviewId: id(7),
  senderContextId: id(8),
  senderAccountId: id(9),
  physicalSenderId: id(10),
  providerConnectionId: id(11),
  workspaceId: "123",
  providerAccountId: "456",
  profileUrl: "https://www.linkedin.com/in/synthetic-fixture/",
  renderingFingerprint: "a".repeat(64),
  providerListId: "789",
  providerCampaignId: "987",
  campaignLeadId: null,
  memberId: null,
};
const subject: LinkedInDeliveryEffectSubject = {
  subjectId: id(12),
  stageId: id(3),
  operation: "import",
  participationIds: [id(1)],
  scopeFingerprint: "b".repeat(64),
  requestFingerprint: "c".repeat(64),
  revision: 0,
  possibleDispatchAt: null,
  acknowledgedAt: null,
  unknownAt: null,
};
const ensure = { enrollmentId: id(2), stageId: id(3), correlationId: id(13) };
const effect = {
  operation: "import" as const,
  stageId: id(3),
  participationIds: [id(1)],
  correlationId: id(13),
};
const load = { roleId: id(5), enrollmentId: null };
function setup(result: unknown) {
  const execute = vi.fn<
    (
      query: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => [{ result }]);
  return {
    execute,
    port: createLinkedInDeliveryLedgerRepository(
      execute,
      () => new Error("opaque ledger unavailable"),
    ),
  };
}
describe("restrictive LinkedIn delivery ledger boundary", () => {
  it.each(["created", "replayed"] as const)(
    "retains exact original participation on %s",
    async (outcome) => {
      const s = setup({ outcome, participation });
      expect(await s.port.ensureLinkedInStageParticipation(ensure)).toEqual({
        outcome,
        participation,
      });
      expect(s.execute.mock.calls[0]?.slice(1)).toEqual([id(2), id(3), id(13)]);
    },
  );
  it.each(["not_found", "conflict", "invalid_request"] as const)(
    "retains participation refusal %s",
    async (outcome) => {
      expect(
        await setup({ outcome }).port.ensureLinkedInStageParticipation(ensure),
      ).toEqual({ outcome });
    },
  );
  it.each([
    { ...participation, enrollmentId: id(99) },
    { ...participation, stageId: id(99) },
    { ...participation, campaignLeadId: "101" },
    {
      ...participation,
      providerCampaignId: null,
      campaignLeadId: "101",
      memberId: "member-A",
    },
    {
      ...participation,
      profileUrl: "http://linkedin.com/in/synthetic-fixture",
    },
    { ...participation, renderingFingerprint: "x" },
    { ...participation, credential: "untrusted" },
  ])(
    "rejects contradictory or unrecognized participation output",
    async (value) => {
      await expect(
        setup({
          outcome: "created",
          participation: value,
        }).port.ensureLinkedInStageParticipation(ensure),
      ).rejects.toThrow(/^opaque ledger unavailable$/u);
    },
  );
  it("keeps campaign lead IDs separate from opaque LinkedIn member IDs", async () => {
    const p = {
      ...participation,
      campaignLeadId: "101",
      memberId: "urn:li:member:synthetic",
    };
    expect(
      await setup({
        outcome: "replayed",
        participation: p,
      }).port.ensureLinkedInStageParticipation(ensure),
    ).toEqual({ outcome: "replayed", participation: p });
  });
  it("retains unsafe-for-number large account identities losslessly as bookkeeping strings", async () => {
    const p = { ...participation, providerAccountId: "9007199254740993" };
    expect(
      await setup({
        outcome: "replayed",
        participation: p,
      }).port.ensureLinkedInStageParticipation(ensure),
    ).toMatchObject({
      participation: { providerAccountId: "9007199254740993" },
    });
  });
  it("freezes the exact effect recipient scope", async () => {
    const s = setup({ outcome: "created", subject });
    expect(await s.port.ensureLinkedInDeliveryEffectSubject(effect)).toEqual({
      outcome: "created",
      subject,
    });
    expect(s.execute.mock.calls[0]?.slice(1)).toEqual([
      "import",
      id(3),
      [id(1)],
      id(13),
    ]);
  });
  it.each([
    { ...subject, participationIds: [id(99)] },
    { ...subject, stageId: id(99) },
    { ...subject, operation: "start" },
    { ...subject, participationIds: [id(1), id(1)] },
    { ...subject, scopeFingerprint: "x" },
    { ...subject, unknownAt: at },
    { ...subject, acknowledgedAt: at },
    { ...subject, permit: true },
  ])(
    "rejects contradictory effect history or invented permission",
    async (value) => {
      await expect(
        setup({
          outcome: "created",
          subject: value,
        }).port.ensureLinkedInDeliveryEffectSubject(effect),
      ).rejects.toThrow(/^opaque ledger unavailable$/u);
    },
  );
  it("rejects invalid scope and correlation before SQL", async () => {
    const s = setup(null);
    await expect(
      s.port.ensureLinkedInStageParticipation({
        ...ensure,
        correlationId: "bad",
      }),
    ).rejects.toThrow("opaque ledger unavailable");
    for (const participationIds of [
      [],
      [id(1), id(1)],
      [id(1), id(2)],
      Array.from({ length: 1001 }, (_, n) => id(n + 1)),
    ])
      await expect(
        s.port.ensureLinkedInDeliveryEffectSubject({
          ...effect,
          participationIds,
        }),
      ).rejects.toThrow("opaque ledger unavailable");
    expect(s.execute).not.toHaveBeenCalled();
  });
  const evidence: readonly LinkedInDeliveryEvidence[] = [
    { kind: "dispatch_risk", observedAt: at },
    { kind: "acknowledgment", observedAt: at, providerCampaignId: "987" },
    { kind: "unknown", observedAt: at, reasonCode: "mutation_unresolved" },
    {
      kind: "membership",
      observedAt: at,
      participationId: id(1),
      providerCampaignId: "987",
      providerAccountId: "456",
      profileUrl: participation.profileUrl,
      campaignLeadId: "101",
      memberId: "opaque-member",
    },
  ];
  it.each(evidence)("records $kind as evidence only", async (value) => {
    const s = setup({ outcome: "recorded", revision: 1 });
    expect(
      await s.port.recordLinkedInDeliveryEffectEvidence({
        subjectId: id(12),
        expectedRevision: 0,
        evidence: value,
      }),
    ).toEqual({ outcome: "recorded", revision: 1 });
    expect(JSON.parse(String(s.execute.mock.calls[0]?.[3]))).toEqual(value);
  });
  it("does not serialize invalid Unicode, timestamps or invented evidence fields", async () => {
    const s = setup(null);
    const badMember = {
      kind: "membership" as const,
      observedAt: at,
      participationId: id(1),
      providerCampaignId: "987",
      providerAccountId: "456",
      profileUrl: participation.profileUrl,
      campaignLeadId: "101",
      memberId: "bad\uD800",
    };
    await expect(
      s.port.recordLinkedInDeliveryEffectEvidence({
        subjectId: id(12),
        expectedRevision: 0,
        evidence: badMember,
      }),
    ).rejects.toThrow("opaque ledger unavailable");
    await expect(
      s.port.recordLinkedInDeliveryEffectEvidence({
        subjectId: id(12),
        expectedRevision: 0,
        evidence: { kind: "dispatch_risk", observedAt: "2026-02-30T12:00:00Z" },
      }),
    ).rejects.toThrow("opaque ledger unavailable");
    const extra = {
      kind: "dispatch_risk" as const,
      observedAt: at,
      secret: "untrusted",
    };
    await expect(
      s.port.recordLinkedInDeliveryEffectEvidence({
        subjectId: id(12),
        expectedRevision: 0,
        evidence: extra,
      }),
    ).rejects.toThrow("opaque ledger unavailable");
    expect(s.execute).not.toHaveBeenCalled();
  });
  it.each([
    { outcome: "recorded", revision: null },
    { outcome: "recorded", revision: 0 },
    { outcome: "invalid_request", revision: 1 },
    { outcome: "sent", revision: 1 },
    { outcome: "replayed", revision: 9007199254740992 },
  ])("rejects invalid CAS result", async (result) => {
    await expect(
      setup(result).port.recordLinkedInDeliveryEffectEvidence({
        subjectId: id(12),
        expectedRevision: 0,
        evidence: evidence[0]!,
      }),
    ).rejects.toThrow("opaque ledger unavailable");
  });
  it.each(["incomplete", "not_found", "invalid_request"] as const)(
    "preserves control inventory refusal %s without an empty result",
    async (outcome) => {
      expect(
        await setup({ outcome }).port.loadLinkedInDeliveryControlTargets(load),
      ).toEqual({ outcome });
    },
  );
  it("retains uncertain and not-yet-attempted import subjects as possible control targets", async () => {
    const target = {
      ...participation,
      state: "possible_import",
      subjects: [subject],
    };
    expect(
      await setup({
        outcome: "loaded",
        targets: [target],
      }).port.loadLinkedInDeliveryControlTargets(load),
    ).toEqual({ outcome: "loaded", targets: [target] });
  });
  it.each([
    { ...participation, roleId: id(99), state: "not_attempted", subjects: [] },
    { ...participation, state: "not_attempted", subjects: [subject] },
    { ...participation, state: "membership_observed", subjects: [] },
    {
      ...participation,
      state: "possible_import",
      subjects: [{ ...subject, participationIds: [id(99)] }],
    },
  ])(
    "rejects wrong-role, misleading state or partial target linkage",
    async (target) => {
      await expect(
        setup({
          outcome: "loaded",
          targets: [target],
        }).port.loadLinkedInDeliveryControlTargets(load),
      ).rejects.toThrow("opaque ledger unavailable");
    },
  );
  it("rejects a partial or duplicate inventory disguised as complete", async () => {
    const target = { ...participation, state: "not_attempted", subjects: [] };
    for (const targets of [
      [target, target],
      Array.from({ length: 1001 }, () => target),
    ])
      await expect(
        setup({
          outcome: "loaded",
          targets,
        }).port.loadLinkedInDeliveryControlTargets(load),
      ).rejects.toThrow("opaque ledger unavailable");
  });
  it.each([
    " ACoSynthetic",
    "ACoSynthetic ",
    "\u00a0ACoSynthetic",
    "ACoSynthetic\u00a0",
  ])(
    "rejects padded member identity without rewriting it",
    async (memberId) => {
      const s = setup({ outcome: "recorded", revision: 1 });
      await expect(
        s.port.recordLinkedInDeliveryEffectEvidence({
          subjectId: id(12),
          expectedRevision: 0,
          evidence: {
            kind: "membership",
            observedAt: at,
            participationId: id(1),
            providerCampaignId: "987",
            providerAccountId: "456",
            profileUrl: participation.profileUrl,
            campaignLeadId: "101",
            memberId,
          },
        }),
      ).rejects.toThrow("opaque ledger unavailable");
      expect(s.execute).not.toHaveBeenCalled();
      const positive = { ...participation, campaignLeadId: "101", memberId };
      await expect(
        setup({
          outcome: "replayed",
          participation: positive,
        }).port.ensureLinkedInStageParticipation(ensure),
      ).rejects.toThrow("opaque ledger unavailable");
      await expect(
        setup({
          outcome: "loaded",
          targets: [
            { ...positive, state: "membership_observed", subjects: [] },
          ],
        }).port.loadLinkedInDeliveryControlTargets(load),
      ).rejects.toThrow("opaque ledger unavailable");
    },
  );
  it("never exposes raw database failures", async () => {
    const s = setup(null);
    s.execute.mockRejectedValue(
      new Error("private query and provider details"),
    );
    await expect(
      s.port.loadLinkedInDeliveryControlTargets(load),
    ).rejects.toThrow(/^opaque ledger unavailable$/u);
  });
});

import { describe, expect, it, vi } from "vitest";
import { createLinkedInRemoteControlsRepository } from "../src/linkedin-remote-controls-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const scope = { companyId: id(3), roleId: id(4) };
const fence = { executionId: id(5), claimToken: id(6), claimGeneration: 2 };
const fingerprint = "a".repeat(64);
const stopClaim = {
  executionId: id(5),
  claimToken: id(6),
  claimGeneration: 2,
  operation: "stop_lead",
  companyId: id(3),
  roleId: id(4),
  stageId: id(7),
  participationId: id(8),
  providerCampaignId: "200",
  providerAccountId: "501",
  workspaceId: "123",
  profileUrl: "https://www.linkedin.com/in/ada-example/",
  providerMemberId: null,
  attempts: 1,
};
const view = {
  executionId: id(5),
  operation: "pause_campaign",
  stageId: id(7),
  enrollmentId: null,
  state: "observed_paused",
  unknownReason: null,
  operatorReason: null,
  possibleDispatchAt: "2026-11-22T12:00:00.123456+00:00",
  acknowledgedAt: "2026-11-22T12:00:01+00:00",
  observedAt: "2026-11-22T12:00:02+00:00",
  quiescence: "unproven",
  revision: 6,
};
const inputs = {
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

function setup(result: unknown) {
  const execute = vi.fn<
    (
      query: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => [{ result }]);
  return {
    execute,
    port: createLinkedInRemoteControlsRepository(
      execute,
      () => new Error("opaque remote controls unavailable"),
    ),
  };
}

describe("LinkedIn remote control worker doors", () => {
  it("claims only through the protected worker door with the exact token", async () => {
    const s = setup({ outcome: "claimed", claims: [stopClaim] });
    await expect(
      s.port.claimLinkedInControlExecutions({
        limit: 10,
        claimToken: id(6),
        leaseSeconds: 300,
      }),
    ).resolves.toEqual({ outcome: "claimed", claims: [stopClaim] });
    const [query, ...values] = s.execute.mock.calls[0] ?? [];
    expect(query?.join(" ")).toContain(
      "private.claim_linkedin_control_executions(",
    );
    expect(values).toEqual([10, id(6), 300]);
  });

  it("rejects a claim that carries another token, missing scope or extra fields", async () => {
    for (const claim of [
      { ...stopClaim, claimToken: id(9) },
      { ...stopClaim, profileUrl: null },
      { ...stopClaim, operation: "pause_campaign" },
      { ...stopClaim, extra: true },
      { ...stopClaim, providerCampaignId: null },
    ]) {
      const s = setup({ outcome: "claimed", claims: [claim] });
      await expect(
        s.port.claimLinkedInControlExecutions({
          limit: 10,
          claimToken: id(6),
          leaseSeconds: 300,
        }),
      ).rejects.toThrow("opaque remote controls unavailable");
    }
  });

  it("refuses an out-of-range claim request before SQL", async () => {
    const s = setup({ outcome: "claimed", claims: [] });
    await expect(
      s.port.claimLinkedInControlExecutions({
        limit: 11,
        claimToken: id(6),
        leaseSeconds: 300,
      }),
    ).rejects.toThrow("opaque remote controls unavailable");
    expect(s.execute).not.toHaveBeenCalled();
  });

  it("maps controlled incomplete inventory to a closed refusal", async () => {
    const execute = vi.fn(async () => {
      throw Object.assign(new Error("driver detail"), { code: "P0617" });
    });
    const port = createLinkedInRemoteControlsRepository(
      execute,
      () => new Error("opaque"),
    );
    await expect(
      port.claimLinkedInControlExecutions({
        limit: 1,
        claimToken: id(6),
        leaseSeconds: 300,
      }),
    ).resolves.toEqual({ outcome: "incomplete" });
  });

  it("marks possible dispatch under the fence and parses closed outcomes", async () => {
    const s = setup({ outcome: "recorded", state: "dispatching" });
    await expect(s.port.markLinkedInControlDispatching(fence)).resolves.toEqual(
      { outcome: "recorded", state: "dispatching" },
    );
    expect(s.execute.mock.calls[0]?.slice(1)).toEqual([id(5), id(6), 2]);
    const stale = setup({ outcome: "stale" });
    await expect(
      stale.port.markLinkedInControlDispatching(fence),
    ).resolves.toEqual({ outcome: "stale" });
    const invented = setup({ outcome: "recorded", state: "cancelled" });
    await expect(
      invented.port.markLinkedInControlDispatching(fence),
    ).rejects.toThrow("opaque remote controls unavailable");
  });

  it("records a draft pause inactive under the fence and parses start_possible", async () => {
    const s = setup({ outcome: "recorded", state: "observed_inactive" });
    await expect(
      s.port.recordLinkedInControlDraftInactive(fence),
    ).resolves.toEqual({ outcome: "recorded", state: "observed_inactive" });
    expect(s.execute.mock.calls[0]?.slice(1)).toEqual([id(5), id(6), 2]);
    expect(s.execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.record_linkedin_control_draft_inactive(",
    );
    const started = setup({ outcome: "start_possible" });
    await expect(
      started.port.recordLinkedInControlDraftInactive(fence),
    ).resolves.toEqual({ outcome: "start_possible" });
    const stale = setup({ outcome: "stale" });
    await expect(
      stale.port.recordLinkedInControlDraftInactive(fence),
    ).resolves.toEqual({ outcome: "stale" });
    const invented = setup({ outcome: "paused" });
    await expect(
      invented.port.recordLinkedInControlDraftInactive(fence),
    ).rejects.toThrow("opaque remote controls unavailable");
  });

  it("sends only the closed result payload", async () => {
    const s = setup({ outcome: "recorded", state: "observed_paused" });
    await s.port.recordLinkedInControlResult(fence, {
      kind: "readback",
      campaignStatus: null,
      leadStatus: "Paused",
      providerMemberId: "member-1",
    });
    expect(JSON.parse(String(s.execute.mock.calls[0]?.[4]))).toEqual({
      kind: "readback",
      campaignStatus: null,
      leadStatus: "Paused",
      providerMemberId: "member-1",
    });
    const retry = setup({ outcome: "recorded", state: "requested" });
    await retry.port.recordLinkedInControlResult(fence, {
      kind: "retryable",
      errorCode: "provider_rate_limited",
    });
    expect(JSON.parse(String(retry.execute.mock.calls[0]?.[4]))).toEqual({
      kind: "retryable",
      errorCode: "provider_rate_limited",
    });
  });

  it("refuses an unclosed result before SQL", async () => {
    const s = setup({ outcome: "recorded", state: "requested" });
    await expect(
      s.port.recordLinkedInControlResult(fence, {
        kind: "retryable",
        errorCode: "Provider said 500: body",
      }),
    ).rejects.toThrow("opaque remote controls unavailable");
    await expect(
      s.port.recordLinkedInControlResult(fence, {
        kind: "operator_required",
        reason: "participation_unresolved",
      }),
    ).rejects.toThrow("opaque remote controls unavailable");
    await expect(
      s.port.recordLinkedInControlResult(
        { ...fence, claimGeneration: 0 },
        { kind: "acknowledged" },
      ),
    ).rejects.toThrow("opaque remote controls unavailable");
    expect(s.execute).not.toHaveBeenCalled();
  });

  it("loads the pinned specification through the fenced door", async () => {
    const s = setup({ outcome: "loaded", inputs });
    await expect(
      s.port.loadLinkedInControlSpecification(fence),
    ).resolves.toEqual({ outcome: "loaded", inputs });
    expect(s.execute.mock.calls[0]?.[0].join(" ")).toContain(
      "private.load_linkedin_control_specification(",
    );
    const mismatch = setup({
      outcome: "loaded",
      inputs: { ...inputs, campaignName: "pv-li-message-x" },
    });
    await expect(
      mismatch.port.loadLinkedInControlSpecification(fence),
    ).rejects.toThrow("opaque remote controls unavailable");
    const stale = setup({ outcome: "stale" });
    await expect(
      stale.port.loadLinkedInControlSpecification(fence),
    ).resolves.toEqual({ outcome: "stale" });
  });
});

describe("LinkedIn remote control Member doors", () => {
  it("binds both Member IDs and exact Company/Role scope on read", async () => {
    const s = setup({
      outcome: "loaded",
      executions: [view],
      pendingPauseIntentCount: 0,
      summarizedStops: {
        observedPaused: 1,
        observedInactive: 0,
        noRemoteResource: 2,
      },
      reviewFingerprint: fingerprint,
    });
    await expect(
      s.port.loadLinkedInControlExecutions(actor, scope),
    ).resolves.toEqual({
      outcome: "loaded",
      executions: [view],
      pendingPauseIntentCount: 0,
      summarizedStops: {
        observedPaused: 1,
        observedInactive: 0,
        noRemoteResource: 2,
      },
      reviewFingerprint: fingerprint,
    });
    expect(s.execute.mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
    ]);
  });

  it("never accepts proven quiescence or inconsistent reasons", async () => {
    for (const execution of [
      { ...view, quiescence: "proven" },
      { ...view, state: "unknown" },
      { ...view, operatorReason: "spec_unbuildable" },
      { ...view, stageId: null },
    ]) {
      const s = setup({
        outcome: "loaded",
        executions: [execution],
        pendingPauseIntentCount: 0,
        summarizedStops: {
          observedPaused: 1,
          observedInactive: 0,
          noRemoteResource: 2,
        },
        reviewFingerprint: fingerprint,
      });
      await expect(
        s.port.loadLinkedInControlExecutions(actor, scope),
      ).rejects.toThrow("opaque remote controls unavailable");
    }
  });

  it("never accepts a summarized stop endpoint as a listed row", async () => {
    for (const state of [
      "observed_paused",
      "observed_inactive",
      "no_remote_resource",
    ]) {
      const s = setup({
        outcome: "loaded",
        executions: [
          { ...view, operation: "stop_lead", enrollmentId: id(9), state },
        ],
        pendingPauseIntentCount: 0,
        summarizedStops: {
          observedPaused: 0,
          observedInactive: 0,
          noRemoteResource: 0,
        },
        reviewFingerprint: fingerprint,
      });
      await expect(
        s.port.loadLinkedInControlExecutions(actor, scope),
      ).rejects.toThrow("opaque remote controls unavailable");
    }
  });

  it("accepts every value the SQL member and resource checks accept", async () => {
    const s = setup({
      outcome: "claimed",
      claims: [
        {
          ...stopClaim,
          executionId: "0f0f0f0f-0000-0000-0000-000000000000",
          providerMemberId: "ACoAA\u200Bmember\u0085x",
          providerAccountId: "1234567890123456789",
          workspaceId: "workspace-not-numeric",
          profileUrl: `https://www.linkedin.com/in/${"a".repeat(3000)}/`,
        },
      ],
    });
    await expect(
      s.port.claimLinkedInControlExecutions({
        limit: 1,
        claimToken: id(6),
        leaseSeconds: 300,
      }),
    ).resolves.toMatchObject({ outcome: "claimed" });
    for (const member of [" padded", "padded\u00A0", "ctrl\u0001", ""]) {
      const refused = setup({
        outcome: "claimed",
        claims: [{ ...stopClaim, providerMemberId: member }],
      });
      await expect(
        refused.port.claimLinkedInControlExecutions({
          limit: 1,
          claimToken: id(6),
          leaseSeconds: 300,
        }),
      ).rejects.toThrow("opaque remote controls unavailable");
    }
  });

  it("accepts a stageless execution only for an unresolved participation", async () => {
    const unresolved = {
      ...view,
      operation: "stop_lead",
      stageId: null,
      enrollmentId: id(9),
      state: "operator_required",
      operatorReason: "participation_unresolved",
      possibleDispatchAt: null,
      acknowledgedAt: null,
      observedAt: null,
      revision: 0,
    };
    const s = setup({
      outcome: "loaded",
      executions: [unresolved],
      pendingPauseIntentCount: 0,
      summarizedStops: {
        observedPaused: 1,
        observedInactive: 0,
        noRemoteResource: 2,
      },
      reviewFingerprint: fingerprint,
    });
    await expect(
      s.port.loadLinkedInControlExecutions(actor, scope),
    ).resolves.toMatchObject({ executions: [unresolved] });
  });

  it("sends the reviewed Resume command and parses closed outcomes", async () => {
    const command = {
      ...scope,
      expectedGeneration: 2,
      reviewFingerprint: fingerprint,
      idempotencyKey: id(10),
      correlationId: id(11),
    };
    const s = setup({ outcome: "resumed", generation: 3 });
    await expect(s.port.resumeLinkedInRole(actor, command)).resolves.toEqual({
      outcome: "resumed",
      generation: 3,
    });
    expect(JSON.parse(String(s.execute.mock.calls[0]?.[3]))).toEqual(command);
    for (const outcome of [
      "conflict",
      "not_resumable",
      "controls_in_flight",
      "review_stale",
      "actor_forbidden",
      "not_found",
      "invalid_request",
      "incomplete",
    ]) {
      const refused = setup({ outcome });
      await expect(
        refused.port.resumeLinkedInRole(actor, command),
      ).resolves.toEqual({ outcome });
    }
    const invented = setup({ outcome: "restarted" });
    await expect(
      invented.port.resumeLinkedInRole(actor, command),
    ).rejects.toThrow("opaque remote controls unavailable");
    const badFingerprint = setup({ outcome: "resumed", generation: 3 });
    await expect(
      badFingerprint.port.resumeLinkedInRole(actor, {
        ...command,
        reviewFingerprint: "z",
      }),
    ).rejects.toThrow("opaque remote controls unavailable");
    expect(badFingerprint.execute).not.toHaveBeenCalled();
  });
});

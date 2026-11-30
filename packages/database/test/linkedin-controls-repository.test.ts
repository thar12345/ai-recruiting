import { describe, expect, it, vi } from "vitest";
import type { LinkedInControlIntent } from "@provena/application";
import { createLinkedInControlsRepository } from "../src/linkedin-controls-repository.ts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const scope = { companyId: id(3), roleId: id(4) };
const pause = {
  ...scope,
  expectedGeneration: 1,
  idempotencyKey: id(5),
  correlationId: id(6),
};
const stop = {
  ...scope,
  enrollmentId: id(7),
  expectedStatus: "pending" as const,
  idempotencyKey: id(5),
  correlationId: id(6),
};
const state = {
  outcome: "loaded",
  generation: 1,
  enabled: true,
  pauseKind: null,
  pausedAt: null,
  enrollments: [{ enrollmentId: id(7), status: "pending" }],
};
const local: LinkedInControlIntent = {
  intentId: id(8),
  ...scope,
  kind: "local_stop",
  cause: "manual_stop",
  sourceKey: `stop:${id(5)}`,
  target: {
    type: "local_enrollment",
    enrollmentId: id(7),
    proof: "proven_no_dispatch",
  },
  requestedAt: "2026-11-22T12:00:00Z",
  correlationId: id(6),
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
    port: createLinkedInControlsRepository(
      execute,
      () => new Error("opaque controls unavailable"),
    ),
  };
}
describe("Member and worker LinkedIn control boundaries", () => {
  it("binds both authenticated Member IDs and Company/Role on state read", async () => {
    const s = setup(state);
    expect(await s.port.loadLinkedInControlState(actor, scope)).toEqual(state);
    expect(s.execute.mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
    ]);
  });
  it("keeps missing activation explicit without a successful send authority", async () => {
    expect(
      await setup({
        ...state,
        generation: null,
        enabled: false,
        enrollments: [],
      }).port.loadLinkedInControlState(actor, scope),
    ).toMatchObject({ generation: null, enabled: false });
  });
  it("serializes generation CAS and receipt identity without provider targets", async () => {
    const s = setup({ outcome: "paused", generation: 2, intentsCreated: 1 });
    await s.port.pauseLinkedInRole(actor, pause);
    expect(s.execute.mock.calls[0]?.slice(1, 3)).toEqual([id(1), id(2)]);
    expect(JSON.parse(String(s.execute.mock.calls[0]?.[3]))).toEqual(pause);
  });
  it.each(["stopping", "stopped"] as const)(
    "preserves local outcome %s without claiming remote cancellation",
    async (outcome) => {
      const result = { outcome, generation: null, intentsCreated: 1 };
      const s = setup(result);
      expect(await s.port.stopLinkedInEnrollment(actor, stop)).toEqual(result);
      expect(JSON.parse(String(s.execute.mock.calls[0]?.[3]))).toEqual(stop);
    },
  );
  it.each([
    "actor_forbidden",
    "not_found",
    "not_activated",
    "invalid_request",
    "conflict",
    "incomplete",
  ] as const)("retains pause refusal %s", async (outcome) => {
    expect(
      await setup({ outcome }).port.pauseLinkedInRole(actor, pause),
    ).toEqual({ outcome });
  });
  it("rejects a success outcome from the wrong command", async () => {
    for (const outcome of ["stopped", "stopping"]) {
      await expect(
        setup({
          outcome,
          generation: 2,
          intentsCreated: 1,
        }).port.pauseLinkedInRole(actor, pause),
      ).rejects.toThrow("opaque controls unavailable");
    }
    await expect(
      setup({
        outcome: "paused",
        generation: 2,
        intentsCreated: 1,
      }).port.stopLinkedInEnrollment(actor, stop),
    ).rejects.toThrow("opaque controls unavailable");
  });
  it("does not query with invalid identity, generation, receipt key or extra target", async () => {
    const s = setup(null);
    await expect(
      s.port.loadLinkedInControlState(
        { ...actor, actorAuthUserId: "bad" },
        scope,
      ),
    ).rejects.toThrow("opaque controls unavailable");
    await expect(
      s.port.pauseLinkedInRole(actor, { ...pause, expectedGeneration: 0 }),
    ).rejects.toThrow("opaque controls unavailable");
    await expect(
      s.port.pauseLinkedInRole(actor, {
        ...pause,
        idempotencyKey: "bad\u0000",
      }),
    ).rejects.toThrow("opaque controls unavailable");
    const extra = { ...stop, providerCampaignId: "200" };
    await expect(s.port.stopLinkedInEnrollment(actor, extra)).rejects.toThrow(
      "opaque controls unavailable",
    );
    expect(s.execute).not.toHaveBeenCalled();
  });
  it.each([
    { ...state, generation: 0 },
    { ...state, generation: null },
    { ...state, pauseKind: "manual_pause", pausedAt: "2026-11-22T12:00:00Z" },
    { ...state, enabled: false, pauseKind: "manual_pause", pausedAt: null },
    { ...state, enrollments: [state.enrollments[0], state.enrollments[0]] },
    { ...state, enrollments: [{ enrollmentId: id(7), status: "queued" }] },
    { ...state, secret: "unexpected" },
  ])("rejects contradictory or unknown state", async (result) => {
    await expect(
      setup(result).port.loadLinkedInControlState(actor, scope),
    ).rejects.toThrow("opaque controls unavailable");
  });
  it("maps exact query inventory failure to closed incomplete without raw SQL details", async () => {
    const s = setup(null);
    s.execute.mockRejectedValue({
      code: "P0617",
      detail: "private query data",
    });
    expect(await s.port.stopLinkedInEnrollment(actor, stop)).toEqual({
      outcome: "incomplete",
    });
  });
  it("retains a proven local stop as a distinct inventory target", async () => {
    const s = setup({ outcome: "loaded", intents: [local] });
    expect(
      await s.port.loadLinkedInControlIntents({
        ...scope,
        enrollmentId: id(7),
      }),
    ).toEqual({ outcome: "loaded", intents: [local] });
  });
  it("retains a scoped shared-stage pause in an enrollment inventory", async () => {
    const stage: LinkedInControlIntent = {
      ...local,
      kind: "pause",
      cause: "manual_pause",
      target: {
        type: "stage",
        stageId: id(10),
        versionId: id(11),
        reviewId: id(12),
        senderContextId: id(13),
        senderAccountId: id(14),
        physicalSenderId: id(15),
        providerConnectionId: id(16),
        workspaceId: "123",
        providerAccountId: "501",
        providerCampaignId: null,
        providerListId: null,
      },
    };
    expect(
      await setup({
        outcome: "loaded",
        intents: [stage],
      }).port.loadLinkedInControlIntents({ ...scope, enrollmentId: id(7) }),
    ).toEqual({ outcome: "loaded", intents: [stage] });
  });
  it.each([
    { ...local, companyId: id(99) },
    { ...local, roleId: id(99) },
    { ...local, kind: "stop" },
    {
      ...local,
      target: {
        type: "local_enrollment",
        enrollmentId: id(7),
        proof: "provider_empty",
      },
    },
    {
      ...local,
      target: { type: "unresolved_enrollment", enrollmentId: id(7) },
      kind: "local_stop",
    },
    { ...local, requestedAt: "2026-02-30T12:00:00Z" },
    { ...local, remoteStopped: true },
  ])("rejects contradictory or invented control facts", async (value) => {
    await expect(
      setup({
        outcome: "loaded",
        intents: [value],
      }).port.loadLinkedInControlIntents({ ...scope, enrollmentId: null }),
    ).rejects.toThrow("opaque controls unavailable");
  });
  it("keeps remote mapping debt unresolved and refuses a wrong enrollment", async () => {
    const unresolved: LinkedInControlIntent = {
      ...local,
      kind: "stop",
      target: { type: "unresolved_enrollment", enrollmentId: id(7) },
    };
    expect(
      await setup({
        outcome: "loaded",
        intents: [unresolved],
      }).port.loadLinkedInControlIntents({ ...scope, enrollmentId: id(7) }),
    ).toEqual({ outcome: "loaded", intents: [unresolved] });
    await expect(
      setup({
        outcome: "loaded",
        intents: [unresolved],
      }).port.loadLinkedInControlIntents({ ...scope, enrollmentId: id(99) }),
    ).rejects.toThrow("opaque controls unavailable");
  });
  it("refuses duplicate or partial inventory, and preserves explicit incomplete", async () => {
    for (const intents of [
      [local, local],
      Array.from({ length: 1001 }, () => local),
    ])
      await expect(
        setup({ outcome: "loaded", intents }).port.loadLinkedInControlIntents({
          ...scope,
          enrollmentId: null,
        }),
      ).rejects.toThrow("opaque controls unavailable");
    expect(
      await setup({ outcome: "incomplete" }).port.loadLinkedInControlIntents({
        ...scope,
        enrollmentId: null,
      }),
    ).toEqual({ outcome: "incomplete" });
  });
  it("retains independent causes rather than collapsing a target", async () => {
    const reply: LinkedInControlIntent = {
      ...local,
      intentId: id(9),
      cause: "reply",
      sourceKey: `reply:${id(9)}`,
    };
    expect(
      await setup({
        outcome: "loaded",
        intents: [local, reply],
      }).port.loadLinkedInControlIntents({ ...scope, enrollmentId: null }),
    ).toEqual({ outcome: "loaded", intents: [local, reply] });
  });
  it("sanitizes every unrelated database failure", async () => {
    const s = setup(null);
    s.execute.mockRejectedValue(new Error("private upstream payload"));
    await expect(s.port.pauseLinkedInRole(actor, pause)).rejects.toThrow(
      /^opaque controls unavailable$/u,
    );
  });
});

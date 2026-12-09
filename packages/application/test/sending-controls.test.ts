import { describe, expect, it, vi } from "vitest";
import {
  checkSendingDayControl,
  deriveSendingControlEffect,
  parseSendingDayPolicy,
  planSendingControlSettlement,
  resolveSendingDayWindow,
  sameSendingControlFence,
  sameSendingControlIntent,
  sendingDayProofRequirements,
  type SendingControlFence,
  type SendingControlIntent,
  type SendingControlOperation,
  type SendingControlTransitionKind,
} from "@provena/domain";
import {
  executeSendingControl,
  parseSendingControlReceipt,
  type SendingControlEffect,
  type SendingControlObservation,
  type SendingControlReceipt,
  type SendingControlStore,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const initialTime = Date.parse("2026-09-14T15:00:00Z");
const policyResult = parseSendingDayPolicy({
  dailyCap: 30,
  rampStart: 10,
  rampIncrement: 4,
  rampRestartDays: 7,
  timeZone: "America/Chicago",
  windowStartMinute: 480,
  windowEndMinute: 960,
  weekdays: [1, 2, 3, 4, 5],
});
// Use the public parser so the fake does not create an alternative policy model.
if (policyResult.status !== "available")
  throw new Error("Invalid synthetic policy");
const policy = policyResult.value;
const resolvedWindow = resolveSendingDayWindow("2026-09-14", policy);
if (resolvedWindow.status !== "available" || resolvedWindow.value === null)
  throw new Error("Synthetic window missing");
const window = resolvedWindow.value;
function makeIntent(
  operation: SendingControlOperation = "activate",
  transitionKind: SendingControlTransitionKind = "launch",
): SendingControlIntent {
  return {
    requestId: id(1),
    providerCampaignId: id(2),
    campaignId: id(3),
    roleId: id(4),
    companyId: id(5),
    sendingInboxId: id(6),
    providerConnectionId: id(7),
    controlOrdinal: 1,
    desiredGeneration: 1,
    subject:
      operation === "leads_add"
        ? { kind: "send_release_batch", id: id(8) }
        : operation === "lead_stop" || operation === "lead_resume"
          ? { kind: "enrollment_control_transition", id: id(8) }
          : { kind: "provider_campaign_transition", id: id(8), transitionKind },
    operation,
    requestHash: "a".repeat(64),
  };
}
function barrier() {
  let open: () => void = () => {
    throw new Error("Barrier not initialized");
  };
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

/** In-memory test model only. Production must provide M9 transactions and their
 * actual SQL concurrency proof; these maps never become a runtime store. */
function harness(intent = makeIntent()) {
  let time = initialTime,
    serial = 20;
  let owner: SendingControlFence | null = null;
  let resolution: SendingControlObservation["resolution"] | "possible" =
    "not_dispatched";
  let desiredGeneration = intent.desiredGeneration;
  let activeRequestId: string | null = null;
  let currentProjection: string | null = null;
  const events: string[] = [];
  const receipts: SendingControlReceipt[] = [];
  const identities = new Map<string, SendingControlIntent>();
  const effectIdentity = deriveSendingControlEffect(intent);
  if (effectIdentity === null) throw new Error("Invalid test intent");
  identities.set(effectIdentity.idempotencyKey, intent);
  const store: SendingControlStore = {
    admit: vi.fn<SendingControlStore["admit"]>(async () => ({
      outcome: "admitted",
      admissionId: id(200),
    })),
    claim: vi.fn<SendingControlStore["claim"]>(async (request) => {
      events.push("claim");
      const key = deriveSendingControlEffect(request.intent)?.idempotencyKey;
      const stored = key === undefined ? undefined : identities.get(key);
      if (
        stored === undefined ||
        !sameSendingControlIntent(stored, request.intent)
      )
        return { outcome: "blocked", reason: "fingerprint_conflict" };
      const previous = receipts.at(-1);
      if (
        previous !== undefined &&
        sameSendingControlIntent(previous.intent, request.intent) &&
        ["confirmed", "rejected_permanently"].includes(
          previous.observation.resolution,
        )
      )
        return { outcome: "completed", receipt: previous };
      if (owner !== null && time < owner.expiresAt)
        return { outcome: "blocked", reason: "in_flight" };
      if (
        (resolution === "possible" || resolution === "ambiguous") &&
        activeRequestId !== request.intent.requestId
      )
        return { outcome: "blocked", reason: "predecessor_unresolved" };
      const mode =
        resolution === "possible" || resolution === "ambiguous"
          ? "reconcile"
          : "perform";
      owner = {
        ownerToken: id(serial++),
        ownerGeneration: serial,
        effectToken: id(serial++),
        effectGeneration: serial,
        acquiredAt: time,
        expiresAt: time + 60_000,
      };
      resolution = "possible";
      activeRequestId = request.intent.requestId;
      return { outcome: "claimed", intent: stored, fence: owner, mode };
    }),
    recheck: vi.fn<SendingControlStore["recheck"]>(async (request) => {
      events.push("recheck");
      if (owner === null || !sameSendingControlFence(owner, request.fence))
        return { outcome: "blocked", reason: "stale" };
      const dayControl = checkSendingDayControl({
        now: new Date(time),
        policy,
        mailboxId: intent.sendingInboxId,
        providerCampaignId: intent.providerCampaignId,
        policyRevision: "synthetic-1",
        desiredGeneration,
        totalAllowance: 30,
        authorization: {
          mailboxId: intent.sendingInboxId,
          providerCampaignId: intent.providerCampaignId,
          policyRevision: "synthetic-1",
          generation: intent.desiredGeneration,
          totalAllowance: 30,
          window,
          verifiedAt: initialTime,
          providerState:
            intent.operation === "activate" ? "inactive" : "active",
        },
        operation: intent.operation === "activate" ? "activate" : "release",
        verifiedCapabilities: sendingDayProofRequirements,
        countsComplete: true,
        priorOutcomesComplete: true,
        unresolvedControl: false,
        lifecycleReady: true,
        reviewCurrent: true,
        campaignHeld: false,
        mailboxHeld: false,
      });
      return {
        outcome: "ready",
        intent,
        fence: owner,
        checkedAt: time,
        validUntil: owner.expiresAt,
        headOrdinal: intent.controlOrdinal,
        desiredGeneration,
        predecessorUnresolved: false,
        dayControl,
        configurationWindow: window,
      };
    }),
    settle: vi.fn<SendingControlStore["settle"]>(async (request) => {
      events.push("settle");
      if (owner === null || !sameSendingControlFence(owner, request.fence))
        return { outcome: "stale" };
      const current =
        desiredGeneration === request.intent.desiredGeneration &&
        time < owner.expiresAt;
      const plan = planSendingControlSettlement(
        request.observation.resolution,
        current,
      );
      const receipt: SendingControlReceipt = {
        intent: request.intent,
        fence: request.fence,
        observation: request.observation,
        projection: plan.projectCurrent ? "current" : "evidence_only",
      };
      receipts.push(receipt);
      if (plan.projectCurrent) currentProjection = request.intent.operation;
      resolution = request.observation.resolution;
      owner = null;
      return { outcome: "settled", receipt };
    }),
    readSettlement: vi.fn<SendingControlStore["readSettlement"]>(
      async (request) => {
        events.push("readSettlement");
        const receipt = receipts.find(
          (item) =>
            sameSendingControlIntent(item.intent, request.intent) &&
            sameSendingControlFence(item.fence, request.fence),
        );
        return receipt === undefined
          ? { outcome: "unavailable" }
          : { outcome: "settled", receipt };
      },
    ),
  };
  const effect: SendingControlEffect = {
    intent,
    perform: vi.fn<SendingControlEffect["perform"]>(async () => {
      events.push("perform");
      return { outcome: "accepted", externalId: id(99) };
    }),
    reconcile: vi.fn<SendingControlEffect["reconcile"]>(async () => {
      events.push("reconcile");
      return {
        state: "confirmed",
        externalId: id(99),
        observedAt: new Date(time),
      };
    }),
  };
  return {
    intent,
    store,
    effect,
    events,
    receipts,
    clock: { now: () => new Date(time) },
    run: (priorUnknownSettlement: SendingControlFence | null = null) =>
      executeSendingControl(
        { store, effect },
        { intent, correlationId: id(9), priorUnknownSettlement },
        { now: () => new Date(time) },
      ),
    advance: (ms: number) => {
      time += ms;
    },
    setTime: (value: number) => {
      time = value;
    },
    supersede: () => {
      desiredGeneration++;
    },
    getOwner: () => owner,
    getResolution: () => resolution,
    getProjection: () => currentProjection,
    bind: (other: SendingControlIntent) => {
      const key = deriveSendingControlEffect(other)?.idempotencyKey;
      if (key !== undefined && !identities.has(key)) identities.set(key, other);
    },
  };
}

describe("ordered control executor preparation", () => {
  it("offers one repair authorization to recovered create claims", async () => {
    const h = harness(makeIntent("create"));
    vi.mocked(h.effect.reconcile).mockImplementationOnce(
      async (_context, _id, authorize) => {
        expect(authorize).toBeUndefined();
        return { state: "indeterminate", reasonCode: "readback_unavailable" };
      },
    );
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    vi.mocked(h.effect.reconcile).mockImplementationOnce(
      async (_context, _id, authorize) => {
        expect(authorize).toBeTypeOf("function");
        expect(await authorize?.()).toBeGreaterThan(initialTime);
        expect(await authorize?.()).toBeNull();
        return { state: "indeterminate", reasonCode: "readback_unavailable" };
      },
    );
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.store.recheck).toHaveBeenCalledTimes(2);
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
  });

  it.each([
    "activate",
    "pause",
    "update",
    "configure_day",
    "leads_add",
    "lead_resume",
    "lead_stop",
  ] as const)(
    "never offers inactive repair authority to unscoped recovered %s",
    async (operation) => {
      const h = harness(
        makeIntent(
          operation,
          operation === "pause"
            ? "pause"
            : operation === "update"
              ? "resume"
              : operation === "configure_day"
                ? "authorize_day"
                : "launch",
        ),
      );
      vi.mocked(h.effect.reconcile).mockImplementation(
        async (_context, _id, authorize) => {
          expect(authorize).toBeUndefined();
          return { state: "indeterminate", reasonCode: "readback_unavailable" };
        },
      );
      expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
      expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
      expect(h.effect.perform).toHaveBeenCalledTimes(1);
      expect(h.store.recheck).toHaveBeenCalledTimes(1);
    },
  );

  it("fences one recovered scoped configuration repair with fresh admission and the existing effect deadline", async () => {
    const h = harness(makeIntent("configure_day", "authorize_day"));
    Object.defineProperty(h.store, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    vi.mocked(h.store.admit).mockResolvedValue({
      outcome: "admitted",
      validUntil: initialTime + 1000,
    });
    vi.mocked(h.effect.reconcile).mockImplementationOnce(
      async (_context, _id, authorize) => {
        expect(authorize).toBeUndefined();
        return { state: "indeterminate", reasonCode: "day_mismatch" };
      },
    );
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    vi.mocked(h.effect.reconcile).mockImplementationOnce(
      async (_context, _id, authorize) => {
        expect(await authorize?.()).toBe(initialTime + 1000);
        expect(await authorize?.()).toBeNull();
        return {
          state: "indeterminate",
          reasonCode: "repair_readback_unknown",
        };
      },
    );
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
    expect(h.store.recheck).toHaveBeenCalledTimes(2);
    expect(h.store.admit).toHaveBeenCalledTimes(2);
    expect(
      h.receipts.every(
        (receipt) => receipt.observation.resolution === "ambiguous",
      ),
    ).toBe(true);
  });

  it.each([
    "held",
    "revoked",
    "expired_after_admission",
    "readback_deadline",
  ] as const)(
    "retains the original ambiguous configuration when repair is %s",
    async (cause) => {
      const h = harness(makeIntent("configure_day", "authorize_day"));
      Object.defineProperty(h.store, "admissionPolicy", {
        value: "scoped_acceptance_v1",
      });
      vi.mocked(h.store.admit).mockResolvedValue({
        outcome: "admitted",
        validUntil: initialTime + 1000,
      });
      vi.mocked(h.effect.reconcile).mockResolvedValueOnce({
        state: "indeterminate",
        reasonCode: "day_mismatch",
      });
      expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
      vi.mocked(h.effect.reconcile).mockImplementationOnce(
        async (_context, _id, authorize) => {
          if (cause === "held")
            vi.mocked(h.store.recheck).mockResolvedValueOnce({
              outcome: "blocked",
              reason: "held",
            });
          if (cause === "revoked")
            vi.mocked(h.store.admit).mockResolvedValueOnce({
              outcome: "denied",
              reason: "authorization_revoked",
            });
          if (cause === "expired_after_admission")
            vi.mocked(h.store.admit).mockImplementationOnce(async () => {
              h.advance(1001);
              return { outcome: "admitted", validUntil: initialTime + 1000 };
            });
          if (cause === "readback_deadline") h.advance(60_001);
          expect(await authorize?.()).toBeNull();
          return { state: "indeterminate", reasonCode: "repair_refused" };
        },
      );
      expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
      expect(h.effect.perform).toHaveBeenCalledTimes(1);
      expect(h.receipts.at(-1)?.observation.resolution).toBe("ambiguous");
    },
  );

  it("claims, freshly rechecks, mutates once, reads back and atomically settles", async () => {
    const h = harness();
    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "confirmed",
      projection: "current",
      replayed: false,
    });
    expect(h.events).toEqual([
      "claim",
      "recheck",
      "perform",
      "reconcile",
      "settle",
    ]);
    expect(await h.run()).toMatchObject({ outcome: "settled", replayed: true });
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
    expect(h.store.settle).toHaveBeenCalledTimes(1);
  });
  it("does not allow concurrent holders or callbacks to acquire a second mutation", async () => {
    const h = harness(),
      entered = barrier(),
      finish = barrier();
    vi.mocked(h.effect.perform).mockImplementation(async () => {
      entered.open();
      await finish.wait;
      return { outcome: "accepted", externalId: id(99) };
    });
    const first = h.run();
    await entered.wait;
    expect(await h.run()).toEqual({ outcome: "blocked", reason: "in_flight" });
    finish.open();
    await first;
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
  });
  it.each(["create", "activate", "pause"] as const)(
    "retains late %s as evidence after newer desired intent",
    async (operation) => {
      const h = harness(
        makeIntent(operation, operation === "pause" ? "pause" : "launch"),
      );
      vi.mocked(h.effect.perform).mockImplementation(async () => {
        h.supersede();
        return { outcome: "accepted", externalId: id(99) };
      });
      expect(await h.run()).toMatchObject({
        outcome: "settled",
        resolution: "confirmed",
        projection: "evidence_only",
      });
      expect(h.getProjection()).toBeNull();
    },
  );
  it("old HTTP completion cannot finalize or erase a takeover's claim", async () => {
    const h = harness(),
      entered = barrier(),
      finish = barrier();
    vi.mocked(h.effect.perform).mockImplementation(async () => {
      entered.open();
      await finish.wait;
      return { outcome: "accepted", externalId: id(99) };
    });
    const first = h.run();
    await entered.wait;
    const old = h.getOwner();
    h.advance(61_000);
    const takeover = await h.store.claim({
      intent: h.intent,
      correlationId: id(9),
    });
    expect(takeover).toMatchObject({ outcome: "claimed", mode: "reconcile" });
    const successor = h.getOwner();
    finish.open();
    expect(await first).toMatchObject({
      outcome: "settlement_unknown",
      requestId: h.intent.requestId,
    });
    expect(h.getOwner()).toEqual(successor);
    expect(h.getOwner()).not.toEqual(old);
    expect(h.receipts).toEqual([]);
    expect(h.getResolution()).toBe("possible");
  });
  it("expired ownership reconciles absence but never mutates in that same invocation", async () => {
    const h = harness();
    await h.store.claim({ intent: h.intent, correlationId: id(9) });
    h.advance(61_000);
    vi.mocked(h.effect.reconcile).mockImplementation(async () => ({
      state: "absent",
      observedAt: h.clock.now(),
    }));
    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "absent",
    });
    expect(h.effect.perform).not.toHaveBeenCalled();
    expect(h.store.recheck).not.toHaveBeenCalled();
    vi.mocked(h.effect.reconcile).mockImplementation(async () => ({
      state: "confirmed",
      externalId: id(99),
      observedAt: h.clock.now(),
    }));
    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "confirmed",
    });
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
  });
  it("two same-name matches remain ambiguous across repeated takeovers", async () => {
    const h = harness(makeIntent("create", "launch"));
    vi.mocked(h.effect.perform).mockResolvedValue({
      outcome: "ambiguous",
      reasonCode: "synthetic lost response",
    });
    vi.mocked(h.effect.reconcile).mockResolvedValue({
      state: "indeterminate",
      reasonCode: "two_matches",
    });
    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "ambiguous",
    });
    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "ambiguous",
    });
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
  });
  it("a different queued pause cannot take over an unresolved older activation", async () => {
    const h = harness();
    await h.store.claim({ intent: h.intent, correlationId: id(9) });
    const next: SendingControlIntent = {
      ...makeIntent("pause", "pause"),
      requestId: id(301),
      controlOrdinal: 2,
      subject: {
        kind: "provider_campaign_transition",
        id: id(302),
        transitionKind: "pause",
      },
    };
    h.bind(next);
    h.advance(61_000);
    const pause = vi.fn<SendingControlEffect["perform"]>();
    const result = await executeSendingControl(
      { store: h.store, effect: { ...h.effect, intent: next, perform: pause } },
      { intent: next, correlationId: id(9), priorUnknownSettlement: null },
      h.clock,
    );
    expect(result).toEqual({
      outcome: "blocked",
      reason: "predecessor_unresolved",
    });
    expect(pause).not.toHaveBeenCalled();
    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "confirmed",
    });
    expect(
      await h.store.claim({ intent: next, correlationId: id(9) }),
    ).toMatchObject({ outcome: "claimed", mode: "perform", intent: next });
  });
  it.each([
    "held",
    "review_required",
    "missing",
    "lifecycle_unavailable",
    "predecessor_unresolved",
  ] as const)(
    "does not dispatch after fresh %s refusal and records definite no-call",
    async (reason) => {
      const h = harness();
      vi.mocked(h.store.recheck).mockResolvedValue({
        outcome: "blocked",
        reason,
      });
      expect(await h.run()).toEqual({ outcome: "blocked", reason });
      expect(h.effect.perform).not.toHaveBeenCalled();
      expect(h.getResolution()).toBe("not_dispatched");
    },
  );
  it.each([
    "headOrdinal",
    "desiredGeneration",
    "fence",
    "intent",
    "predecessorUnresolved",
  ])("checks fresh %s rather than the earlier claim", async (key) => {
    const h = harness();
    const real = vi.mocked(h.store.recheck).getMockImplementation();
    if (real === undefined) throw new Error("Missing fake recheck");
    vi.mocked(h.store.recheck).mockImplementation(async (input) => {
      const raw = await real(input);
      if (raw.outcome !== "ready") return raw;
      if (key === "headOrdinal") return { ...raw, headOrdinal: 2 };
      if (key === "desiredGeneration") return { ...raw, desiredGeneration: 2 };
      if (key === "fence")
        return {
          ...raw,
          fence: {
            ...raw.fence,
            effectGeneration: raw.fence.effectGeneration + 1,
          },
        };
      if (key === "intent")
        return { ...raw, intent: { ...raw.intent, companyId: id(123) } };
      return { ...raw, predecessorUnresolved: true };
    });
    expect(await h.run()).toMatchObject({ outcome: "blocked" });
    expect(h.effect.perform).not.toHaveBeenCalled();
  });
  it("unknown provider dispatch is distinct from an unknown local commit", async () => {
    const h = harness();
    vi.mocked(h.effect.perform).mockRejectedValue(
      new Error("sensitive provider text"),
    );
    vi.mocked(h.effect.reconcile).mockRejectedValue(
      new Error("sensitive lookup"),
    );
    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "ambiguous",
    });
    expect(JSON.stringify(h.receipts)).not.toContain("sensitive");
    expect(h.store.readSettlement).not.toHaveBeenCalled();
  });
  it("a committed settlement whose response is lost replays exact proof with no second write/call", async () => {
    const h = harness();
    const real = vi.mocked(h.store.settle).getMockImplementation();
    if (real === undefined) throw new Error("Missing fake settlement");
    vi.mocked(h.store.settle).mockImplementation(async (input) => {
      await real(input);
      throw new Error("lost commit response");
    });
    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "confirmed",
      replayed: true,
    });
    expect(h.store.settle).toHaveBeenCalledTimes(1);
    expect(h.store.readSettlement).toHaveBeenCalledTimes(1);
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
  });
  it("unproved local settlement stays sticky using only the public continuation", async () => {
    const h = harness();
    vi.mocked(h.store.settle).mockRejectedValue(new Error("lost"));
    const first = await h.run();
    if (first.outcome !== "settlement_unknown")
      throw new Error("Expected unknown settlement");
    expect(first.requestId).toBe(h.intent.requestId);
    expect(Object.isFrozen(first.settlementFence)).toBe(true);
    h.supersede();
    vi.mocked(h.store.claim).mockResolvedValue({
      outcome: "blocked",
      reason: "held",
    });
    expect(await h.run(first.settlementFence)).toEqual(first);
    expect(h.store.claim).toHaveBeenCalledTimes(1);
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
  });
  it("recovers later visible committed proof with only the returned continuation", async () => {
    const h = harness();
    const write = vi.mocked(h.store.settle).getMockImplementation();
    const read = vi.mocked(h.store.readSettlement).getMockImplementation();
    if (write === undefined || read === undefined)
      throw new Error("Missing fake store");
    vi.mocked(h.store.settle).mockImplementation(async (input) => {
      await write(input);
      throw new Error("lost");
    });
    vi.mocked(h.store.readSettlement).mockResolvedValueOnce({
      outcome: "unavailable",
    });
    const first = await h.run();
    if (first.outcome !== "settlement_unknown")
      throw new Error("Expected unknown settlement");
    h.supersede();
    vi.mocked(h.store.claim).mockResolvedValue({
      outcome: "blocked",
      reason: "held",
    });
    vi.mocked(h.store.readSettlement).mockImplementation(read);
    expect(await h.run(first.settlementFence)).toMatchObject({
      outcome: "settled",
      resolution: "confirmed",
      replayed: true,
    });
    expect(h.store.claim).toHaveBeenCalledTimes(1);
    expect(h.store.settle).toHaveBeenCalledTimes(1);
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
  });
  it.each([
    "companyId",
    "roleId",
    "sendingInboxId",
    "providerCampaignId",
    "requestHash",
    "requestId",
  ])("does not trust echoed hash with changed %s association", async (key) => {
    const h = harness();
    const other = {
      ...h.intent,
      [key]: key === "requestHash" ? "b".repeat(64) : id(123),
    };
    expect(
      await executeSendingControl(
        { store: h.store, effect: { ...h.effect, intent: other } },
        { intent: other, correlationId: id(9), priorUnknownSettlement: null },
        h.clock,
      ),
    ).toEqual({ outcome: "blocked", reason: "fingerprint_conflict" });
    expect(h.effect.perform).not.toHaveBeenCalled();
  });
  it("refuses shared subject reuse between resume and day updates, even with the same hash", async () => {
    const h = harness(makeIntent("update", "resume"));
    const wrong: SendingControlIntent = {
      ...h.intent,
      operation: "configure_day",
      subject: {
        kind: "provider_campaign_transition",
        id: h.intent.subject.id,
        transitionKind: "authorize_day",
      },
    };
    expect(
      await executeSendingControl(
        { store: h.store, effect: { ...h.effect, intent: wrong } },
        { intent: wrong, correlationId: id(9), priorUnknownSettlement: null },
        h.clock,
      ),
    ).toEqual({ outcome: "blocked", reason: "fingerprint_conflict" });
    expect(h.effect.perform).not.toHaveBeenCalled();
  });
  it.each([null, id(99)])(
    "success with %s resource followed by absent readback cannot reopen the effect",
    async (externalId) => {
      const h = harness();
      vi.mocked(h.effect.perform).mockResolvedValue({
        outcome: "accepted",
        externalId,
      });
      vi.mocked(h.effect.reconcile).mockImplementation(async () => ({
        state: "absent",
        observedAt: h.clock.now(),
      }));
      expect(await h.run()).toMatchObject({
        outcome: "settled",
        resolution: "ambiguous",
      });
    },
  );
  it("requires matching identity and fresh readback time", async () => {
    const h = harness();
    vi.mocked(h.effect.reconcile).mockImplementation(async () => ({
      state: "confirmed",
      externalId: id(100),
      observedAt: h.clock.now(),
    }));
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    const stale = harness();
    vi.mocked(stale.effect.reconcile).mockResolvedValue({
      state: "confirmed",
      externalId: id(99),
      observedAt: new Date(initialTime - 1),
    });
    expect(await stale.run()).toMatchObject({ resolution: "ambiguous" });
  });
  it.each([
    "unknown",
    "throw",
    "absent",
    "mismatch",
    "expired",
    "malformed",
  ] as const)(
    "preserves an accepted ID through %s readback without granting replay",
    async (failure) => {
      const h = harness(makeIntent("create"));
      vi.mocked(h.effect.reconcile).mockImplementation(async () => {
        if (failure === "throw") throw new Error("Private provider detail");
        if (failure === "absent")
          return { state: "absent", observedAt: h.clock.now() };
        if (failure === "mismatch")
          return {
            state: "confirmed",
            externalId: id(100),
            observedAt: h.clock.now(),
          };
        if (failure === "malformed")
          return {
            state: "confirmed",
            externalId: [id(99)],
            observedAt: h.clock.now(),
          } as never;
        return { state: "indeterminate", reasonCode: "unavailable" };
      });
      if (failure === "expired")
        vi.mocked(h.effect.perform).mockImplementation(async () => {
          h.advance(60_000);
          return { outcome: "accepted", externalId: id(99) };
        });
      expect(await h.run()).toMatchObject({
        outcome: "settled",
        resolution: "ambiguous",
        projection: "evidence_only",
      });
      const receipt = h.receipts[0];
      expect(receipt?.observation.externalId).toBe(id(99));
      expect(parseSendingControlReceipt(receipt)).toEqual(receipt);
      expect(h.effect.perform).toHaveBeenCalledTimes(1);
      if (failure === "expired")
        expect(h.effect.reconcile).not.toHaveBeenCalled();
    },
  );
  it.each([false, true])(
    "only definite provider rejection can classify retryable=%s",
    async (retryable) => {
      const h = harness();
      vi.mocked(h.effect.perform).mockResolvedValue({
        outcome: "rejected",
        errorCode: "not stored",
        kind: "rate_limited",
        retryable,
      });
      expect(await h.run()).toMatchObject({
        outcome: "settled",
        resolution: retryable ? "rejected_retryable" : "rejected_permanently",
      });
      expect(h.effect.reconcile).not.toHaveBeenCalled();
      expect(JSON.stringify(h.receipts)).not.toContain("not stored");
    },
  );
  it.each(["activate", "leads_add", "lead_resume"] as const)(
    "%s cannot bypass current-day evidence",
    async (operation) => {
      const h = harness(makeIntent(operation));
      const real = vi.mocked(h.store.recheck).getMockImplementation();
      if (real === undefined) throw new Error("Missing fake recheck");
      vi.mocked(h.store.recheck).mockImplementation(async (input) => {
        const ready = await real(input);
        return ready.outcome === "ready"
          ? { ...ready, dayControl: null }
          : ready;
      });
      expect(await h.run()).toEqual({
        outcome: "blocked",
        reason: "day_authorization_required",
      });
      expect(h.effect.perform).not.toHaveBeenCalled();
    },
  );
  it("never extends prior-day configuration into the following day", async () => {
    const h = harness(makeIntent("configure_day", "authorize_day"));
    h.setTime(Date.parse("2026-09-15T14:00:00Z"));
    expect(await h.run()).toEqual({
      outcome: "blocked",
      reason: "day_authorization_required",
    });
    expect(h.effect.perform).not.toHaveBeenCalled();
  });
  it("bounds provider deadlines by the verified window and keeps total allowance unchanged", async () => {
    const h = harness();
    h.setTime(window.closesAt - 5000);
    expect(await h.run()).toMatchObject({ resolution: "confirmed" });
    expect(
      vi.mocked(h.effect.perform).mock.calls[0]?.[0].deadline.valueOf(),
    ).toBe(window.closesAt);
    const call = vi.mocked(h.store.recheck).mock.results[0];
    expect(call).toBeDefined();
    const ready = await call?.value;
    expect(ready).toMatchObject({ dayControl: { totalAllowance: 30 } });
  });
  it("retains late response ambiguity without opening another read past its deadline", async () => {
    const h = harness();
    vi.mocked(h.effect.perform).mockImplementation(async () => {
      h.advance(31_000);
      return { outcome: "accepted", externalId: id(99) };
    });
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.effect.reconcile).not.toHaveBeenCalled();
  });
  it("refuses changed-bound payload before even claiming", async () => {
    const h = harness();
    expect(
      await executeSendingControl(
        {
          store: h.store,
          effect: {
            ...h.effect,
            intent: { ...h.intent, requestHash: "b".repeat(64) },
          },
        },
        {
          intent: h.intent,
          correlationId: id(9),
          priorUnknownSettlement: null,
        },
        h.clock,
      ),
    ).toEqual({ outcome: "unavailable" });
    expect(h.store.claim).not.toHaveBeenCalled();
  });
  it("refuses incoherent receipt projection", async () => {
    const h = harness();
    await h.run();
    const receipt = h.receipts[0];
    expect(receipt).toBeDefined();
    expect(
      parseSendingControlReceipt({
        ...receipt,
        observation: {
          resolution: "ambiguous",
          externalId: null,
          reason: "provider_unknown",
        },
        projection: "current",
      }),
    ).toBeNull();
  });
  it.each([
    null,
    {},
    { intent: makeIntent() },
    {
      intent: makeIntent(),
      correlationId: id(9),
      priorUnknownSettlement: null,
      extra: "private",
    },
  ])(
    "validates the exact public command before any port call",
    async (input) => {
      const h = harness();
      expect(
        await executeSendingControl(
          { store: h.store, effect: h.effect },
          input,
          h.clock,
        ),
      ).toEqual({ outcome: "unavailable" });
      expect(h.store.claim).not.toHaveBeenCalled();
    },
  );
  it("checks the canonical unknown receipt even if no matching perform payload can now be bound", async () => {
    const h = harness();
    vi.mocked(h.store.settle).mockRejectedValue(new Error("lost"));
    const first = await h.run();
    if (first.outcome !== "settlement_unknown")
      throw new Error("Expected unknown result");
    const changedEffect = {
      ...h.effect,
      intent: { ...h.intent, requestHash: "b".repeat(64) },
    };
    expect(
      await executeSendingControl(
        { store: h.store, effect: changedEffect },
        {
          intent: h.intent,
          correlationId: id(9),
          priorUnknownSettlement: first.settlementFence,
        },
        h.clock,
      ),
    ).toEqual(first);
    expect(h.store.claim).toHaveBeenCalledTimes(1);
    expect(h.store.readSettlement).toHaveBeenCalledTimes(2);
  });
  it.each(["request", "fence", "observation"])(
    "mismatched %s readback cannot turn unknown commit into success",
    async (mismatch) => {
      const h = harness();
      const real = vi.mocked(h.store.settle).getMockImplementation();
      if (real === undefined) throw new Error("Missing fake settlement");
      vi.mocked(h.store.settle).mockImplementation(async (input) => {
        await real(input);
        throw new Error("lost");
      });
      vi.mocked(h.store.readSettlement).mockImplementation(async () => {
        const receipt = h.receipts[0];
        if (receipt === undefined) throw new Error("Missing receipt");
        return {
          outcome: "settled",
          receipt:
            mismatch === "request"
              ? {
                  ...receipt,
                  intent: { ...receipt.intent, requestId: id(201) },
                }
              : mismatch === "fence"
                ? {
                    ...receipt,
                    fence: { ...receipt.fence, effectToken: id(202) },
                  }
                : {
                    ...receipt,
                    observation: {
                      resolution: "ambiguous",
                      externalId: null,
                      reason: "provider_unknown",
                    },
                    projection: "evidence_only",
                  },
        };
      });
      expect(await h.run()).toMatchObject({ outcome: "settlement_unknown" });
      expect(h.effect.perform).toHaveBeenCalledTimes(1);
      expect(h.store.settle).toHaveBeenCalledTimes(1);
    },
  );
  it("propagates no raw store error and makes no provider call after an unknown claim", async () => {
    const h = harness();
    vi.mocked(h.store.claim).mockRejectedValue(
      new Error("sensitive database input"),
    );
    expect(await h.run()).toEqual({ outcome: "unavailable" });
    expect(h.effect.perform).not.toHaveBeenCalled();
    expect(h.store.settle).not.toHaveBeenCalled();
  });
  it.each([["transient"], { toString: () => "transient" }])(
    "refuses malformed rejection kind without coercing it into retry permission",
    async (kind) => {
      const h = harness();
      const rejected = {
        outcome: "rejected",
        kind: "transient",
        retryable: true,
        errorCode: "synthetic",
      } as const;
      // Model a broken adapter at runtime without weakening the production port.
      Object.defineProperty(rejected, "kind", { value: kind });
      vi.mocked(h.effect.perform).mockResolvedValue(rejected);
      vi.mocked(h.effect.reconcile).mockResolvedValue({
        state: "indeterminate",
        reasonCode: "unsupported",
      });
      expect(await h.run()).toMatchObject({
        outcome: "settled",
        resolution: "ambiguous",
      });
      expect(h.effect.reconcile).toHaveBeenCalledTimes(1);
      expect(h.getResolution()).not.toBe("rejected_retryable");
    },
  );

  it.each(["authorization_expired", "authorization_revoked"] as const)(
    "blocks activation when release authority is %s and records no dispatch",
    async (reason) => {
      const h = harness();
      vi.mocked(h.store.admit).mockResolvedValue({ outcome: "denied", reason });

      await expect(h.run()).resolves.toEqual({
        outcome: "blocked",
        reason: `release_authority_${reason}`,
      });

      expect(h.store.admit).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: "activate",
          controlRequestId: h.intent.requestId,
          effectSubjectId: h.intent.subject.id,
        }),
      );
      expect(h.effect.perform).not.toHaveBeenCalled();
      expect(h.effect.reconcile).not.toHaveBeenCalled();
      expect(h.receipts.at(-1)?.observation.resolution).toBe("not_dispatched");
    },
  );

  it("admits activation after the final recheck and immediately before perform", async () => {
    const h = harness();
    const order: string[] = [];
    vi.mocked(h.store.admit).mockImplementation(async () => {
      order.push("admit");
      h.events.push("admit");
      return { outcome: "admitted" };
    });
    vi.mocked(h.effect.perform).mockImplementation(async () => {
      order.push("perform");
      h.events.push("perform");
      return { outcome: "accepted", externalId: id(99) };
    });

    await expect(h.run()).resolves.toMatchObject({ outcome: "settled" });
    expect(order).toEqual(["admit", "perform"]);
    expect(h.events.indexOf("recheck")).toBeLessThan(
      h.events.indexOf("perform"),
    );
  });

  it("names a timed-out admission apart from an outage and never performs", async () => {
    const timedOut = harness();
    vi.mocked(timedOut.store.admit).mockResolvedValue({
      outcome: "unavailable",
      cause: "database_timeout",
    });
    await expect(timedOut.run()).resolves.toEqual({
      outcome: "blocked",
      reason: "release_authority_timeout",
    });
    expect(timedOut.effect.perform).not.toHaveBeenCalled();
    expect(timedOut.receipts.at(-1)?.observation.resolution).toBe(
      "not_dispatched",
    );

    for (const failure of [
      () => Promise.resolve({ outcome: "unavailable" as const }),
      () => Promise.reject(new Error("synthetic outage")),
    ]) {
      const h = harness();
      vi.mocked(h.store.admit).mockImplementation(failure);
      await expect(h.run()).resolves.toEqual({
        outcome: "blocked",
        reason: "release_authority_unavailable",
      });
      expect(h.effect.perform).not.toHaveBeenCalled();
    }
  });

  it("does not demand fresh authority while reconciling an uncertain activation", async () => {
    const h = harness();
    vi.mocked(h.effect.perform).mockRejectedValue(new Error("synthetic"));
    vi.mocked(h.effect.reconcile).mockResolvedValue({
      state: "indeterminate",
      reasonCode: "readback_unavailable",
    });

    await expect(h.run()).resolves.toMatchObject({ resolution: "ambiguous" });
    await expect(h.run()).resolves.toMatchObject({ resolution: "ambiguous" });

    expect(h.store.admit).toHaveBeenCalledTimes(1);
    expect(h.effect.perform).toHaveBeenCalledTimes(1);
    expect(h.effect.reconcile).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["create", "launch"],
    ["update", "resume"],
    ["configure_day", "authorize_day"],
    ["pause", "pause"],
    ["lead_stop", "stop"],
  ] as const)(
    "%s remains operable without release authority",
    async (operation, transitionKind) => {
      const h = harness(makeIntent(operation, transitionKind));
      vi.mocked(h.store.admit).mockResolvedValue({
        outcome: "denied",
        reason: "authorization_revoked",
      });

      await expect(h.run()).resolves.toMatchObject({ outcome: "settled" });
      expect(h.store.admit).not.toHaveBeenCalled();
      expect(h.effect.perform).toHaveBeenCalledTimes(1);
    },
  );
});

describe("scoped control admission also fences inactive mutations", () => {
  it.each([
    ["create", "launch"],
    ["update", "resume"],
    ["configure_day", "authorize_day"],
  ] as const)("requires scoped authority for %s", async (operation, kind) => {
    const h = harness(makeIntent(operation, kind));
    Object.defineProperty(h.store, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    vi.mocked(h.store.admit).mockResolvedValue({
      outcome: "denied",
      reason: "authorization_missing",
    });
    expect(await h.run()).toEqual({
      outcome: "blocked",
      reason: "release_authority_authorization_missing",
    });
    expect(h.effect.perform).not.toHaveBeenCalled();
    expect(h.receipts.at(-1)?.observation.resolution).toBe("not_dispatched");
  });
  it("refuses a scoped admission without its bounded dispatch deadline", async () => {
    const h = harness();
    Object.defineProperty(h.store, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    expect(await h.run()).toEqual({
      outcome: "blocked",
      reason: "release_authority_unavailable",
    });
    expect(h.effect.perform).not.toHaveBeenCalled();
  });
  it("clips the actual provider deadline to the scoped authorization", async () => {
    const h = harness();
    Object.defineProperty(h.store, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    vi.mocked(h.store.admit).mockResolvedValue(
      Object.assign(
        { outcome: "admitted" as const },
        {
          validUntil: initialTime + 1000,
        },
      ),
    );
    await h.run();
    expect(h.effect.perform).toHaveBeenCalledWith(
      expect.objectContaining({ deadline: new Date(initialTime + 1000) }),
    );
  });
  it("does not send after admission waited past its expiry", async () => {
    const h = harness();
    Object.defineProperty(h.store, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    vi.mocked(h.store.admit).mockImplementation(async () => {
      h.setTime(initialTime + 1001);
      return Object.assign(
        { outcome: "admitted" as const },
        { validUntil: initialTime + 1000 },
      );
    });
    expect(await h.run()).toEqual({
      outcome: "blocked",
      reason: "release_authority_authorization_expired",
    });
    expect(h.effect.perform).not.toHaveBeenCalled();
  });
  it("leaves exact owned pause available without positive admission", async () => {
    const h = harness(makeIntent("pause", "pause"));
    Object.defineProperty(h.store, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    await h.run();
    expect(h.store.admit).not.toHaveBeenCalled();
    expect(h.effect.perform).toHaveBeenCalledOnce();
  });
});

it("terminally records proven transport refusal without readback or an ambiguous effect", async () => {
  const h = harness();
  vi.mocked(h.effect.perform).mockResolvedValue({
    outcome: "not_dispatched",
    reasonCode: "scope_expired",
  });
  await expect(h.run()).resolves.toMatchObject({
    outcome: "settled",
    resolution: "not_dispatched",
  });
  expect(h.effect.reconcile).not.toHaveBeenCalled();
  expect(h.receipts[0]?.observation).toEqual({
    resolution: "not_dispatched",
    reason: "not_dispatched",
    externalId: null,
  });
});

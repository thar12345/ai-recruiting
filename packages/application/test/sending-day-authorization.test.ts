import { describe, expect, it, vi } from "vitest";
import {
  checkSendingDayControl,
  resolveSendingDayWindow,
  sendingDayProofRequirements,
  type SendingControlFence,
  type SendingControlIntent,
} from "@provena/domain";
import {
  ensureProviderCampaignDayAuthorization,
  prepareSendingDayControlInput,
  sendingDayAuthorizationCallers,
  type CampaignBodySanitizerPort,
  type SendingCampaignPort,
  type SendingCampaignSnapshot,
  type SendingControlReceipt,
  type SendingControlStore,
  type SendingDayAuthorizationCaller,
  type SendingDayAuthorizationRequest,
  type SendingDayAuthorizationStore,
  type SendingDayControlStep,
  type SendingDayPolicySource,
  type SendingDaySafety,
  type PreparedSendingDayControl,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const initialTime = Date.parse("2026-09-14T15:00:00Z");
const sanitizer: CampaignBodySanitizerPort = {
  sanitizeBody: (body) =>
    body === "<p>Hello {first_name}.</p>"
      ? {
          ok: true,
          html: body,
          model: [
            {
              kind: "paragraph",
              children: [{ kind: "text", text: "Hello {first_name}." }],
            },
          ],
          links: [],
          variables: ["{first_name}"],
        }
      : { ok: false, refusals: [{ code: "body_empty" }] },
};
function source(): SendingDayPolicySource {
  return {
    externalId: id(90),
    mailboxEmail: "priya@example.test",
    policyRevision: "policy-v1",
    policyDay: "2026-09-14",
    policy: {
      dailyCap: 30,
      rampStart: 10,
      rampIncrement: 4,
      rampRestartDays: 7,
      timeZone: "America/Chicago",
      weekdays: [1, 2, 3, 4, 5],
      windowStartMinute: 480,
      windowEndMinute: 960,
    },
    firstPossibleSendDay: "2026-09-14",
    history: [],
    providerReportedCap: null,
    totalAllowance: 10,
    copy: {
      versionId: id(10),
      roleTitle: "Senior SDR",
      sender: {
        inboxId: id(6),
        firstName: "Priya",
        lastName: "Nair",
        title: "Talent Partner",
        companyName: "Synthetic Co",
      },
      steps: [
        {
          id: id(11),
          position: 1,
          dayOffset: 0,
          subject: "A {role_title} for {first_name}",
          body: "<p>Hello {first_name}.</p>",
        },
        {
          id: id(12),
          position: 2,
          dayOffset: 3,
          subject: null,
          body: "<p>Hello {first_name}.</p>",
        },
      ],
    },
  };
}
function identity(
  operation: "pause" | "update" | "configure_day" | "activate",
  ordinal = 1,
  caller: SendingDayAuthorizationCaller = "daily_opening",
): Omit<SendingControlIntent, "requestHash"> {
  return {
    requestId: id(100 + ordinal),
    providerCampaignId: id(2),
    campaignId: id(3),
    roleId: id(4),
    companyId: id(5),
    sendingInboxId: id(6),
    providerConnectionId: id(7),
    controlOrdinal: ordinal,
    desiredGeneration: 1,
    subject: {
      kind: "provider_campaign_transition",
      id: id(operation === "update" ? 9 : 8),
      transitionKind:
        operation === "configure_day" || caller === "daily_opening"
          ? "authorize_day"
          : caller,
    },
    operation,
  };
}
async function prepare(
  operation:
    "pause" | "update" | "configure_day" | "activate" = "configure_day",
  ordinal = 1,
  value = source(),
  metadata = identity(operation, ordinal),
) {
  const prepared = await prepareSendingDayControlInput(
    {
      identity: metadata,
      source:
        operation === "pause"
          ? { externalId: value.externalId, mailboxEmail: value.mailboxEmail }
          : value,
    },
    sanitizer,
  );
  if (prepared === null) throw new Error("Synthetic preparation refused");
  return prepared;
}
type GeneralSafety = Extract<
  SendingDaySafety,
  { verifiedCapabilities: readonly unknown[] }
>;
function safety(): GeneralSafety {
  return {
    verifiedCapabilities: [...sendingDayProofRequirements],
    countsComplete: true,
    priorOutcomesComplete: true,
    unresolvedControl: false,
    lifecycleReady: true,
    reviewCurrent: true,
    campaignHeld: false,
    mailboxHeld: false,
    remainingObligationsComplete: true,
    inactivity: "confirmed",
    authorization: null,
  };
}
function snapshot(
  prepared: PreparedSendingDayControl,
): SendingCampaignSnapshot {
  const s = prepared.source;
  if (!("copy" in s) || prepared.serialization === null)
    throw new Error("Synthetic full source required");
  return {
    id: s.externalId,
    name: `provena:${prepared.intent.campaignId}:${prepared.intent.sendingInboxId}`,
    status: "paused",
    rawStatus: 2,
    mailboxEmails: [s.mailboxEmail],
    dailyLimit: s.totalAllowance,
    dailyMaxLeads: Math.max(30, s.totalAllowance),
    evergreen: false,
    day: {
      policyDay: s.policyDay,
      timezone: s.policy.timeZone,
      from: "08:00",
      to: "16:00",
      totalDailyLimit: s.totalAllowance,
    },
    stopOnReply: true,
    openTracking: false,
    linkTracking: false,
    unsubscribeHeader: false,
    sequences: prepared.serialization.sequences,
  };
}

/** Fake durable owner only. Real M9 must prove trigger association, ordered
 * allocation, both fences, current proof/holds and atomic proof settlement. */
async function harness(
  options: {
    caller?: SendingDayAuthorizationCaller;
    operations?: ("pause" | "update" | "configure_day" | "activate")[];
    source?: SendingDayPolicySource;
  } = {},
) {
  const request: SendingDayAuthorizationRequest = {
    providerCampaignId: id(2),
    requestOutboxId: id(40),
    caller: options.caller ?? "launch",
    correlationId: id(41),
  };
  const value = options.source ?? source();
  const prepared = await Promise.all(
    (options.operations ?? ["configure_day", "activate"]).map((op, index) =>
      prepare(op, index + 1, value, identity(op, index + 1, request.caller)),
    ),
  );
  let current = 0,
    time = initialTime,
    mode: "perform" | "reconcile" = "perform",
    safe = safety();
  let providerState = snapshot(await prepare("configure_day", 1, value));
  let spent = 12;
  const events: string[] = [],
    receipts = new Map<string, SendingControlReceipt>();
  const fence = (): SendingControlFence => ({
    ownerToken: id(20),
    ownerGeneration: 1,
    effectToken: id(21),
    effectGeneration: 1,
    acquiredAt: time,
    expiresAt: time + 60_000,
  });
  const days: SendingDayAuthorizationStore = {
    loadNext: vi.fn<SendingDayAuthorizationStore["loadNext"]>(async () => {
      events.push("load");
      const next = prepared[current];
      return next === undefined
        ? { outcome: "complete", request }
        : {
            outcome: "control",
            request,
            intent: next.intent,
            source: next.source,
            safety: next.intent.operation === "pause" ? null : safe,
          };
    }),
    settle: vi.fn<SendingDayAuthorizationStore["settle"]>(
      async ({ intent, fence: owner, observation, readback }) => {
        events.push(`settle:${intent.operation}`);
        const receipt: SendingControlReceipt = {
          intent,
          fence: owner,
          observation,
          projection:
            observation.resolution === "confirmed"
              ? "current"
              : "evidence_only",
        };
        receipts.set(intent.requestId, receipt);
        if (observation.resolution === "confirmed") {
          if (readback !== null)
            safe = { ...safe, authorization: readback.authorization };
          current++;
        }
        return { outcome: "settled", receipt };
      },
    ),
  };
  const controls: SendingControlStore = {
    admit: vi.fn<SendingControlStore["admit"]>(async () => ({
      outcome: "admitted",
      admissionId: id(200),
    })),
    claim: vi.fn<SendingControlStore["claim"]>(async ({ intent }) => {
      events.push(`claim:${intent.operation}`);
      const receipt = receipts.get(intent.requestId);
      return receipt === undefined
        ? { outcome: "claimed", intent, fence: fence(), mode }
        : { outcome: "completed", receipt };
    }),
    recheck: vi.fn<SendingControlStore["recheck"]>(
      async ({ intent, fence: owner }) => {
        events.push(`recheck:${intent.operation}`);
        const window = resolveSendingDayWindow(value.policyDay, value.policy);
        return {
          outcome: "ready",
          intent,
          fence: owner,
          checkedAt: time,
          validUntil: time + 20_000,
          headOrdinal: intent.controlOrdinal,
          desiredGeneration: intent.desiredGeneration,
          predecessorUnresolved: false,
          configurationWindow:
            window.status === "available" ? window.value : null,
          dayControl:
            intent.operation === "activate"
              ? checkSendingDayControl({
                  now: new Date(time),
                  policy: value.policy,
                  mailboxId: intent.sendingInboxId,
                  providerCampaignId: intent.providerCampaignId,
                  policyRevision: value.policyRevision,
                  desiredGeneration: intent.desiredGeneration,
                  totalAllowance: value.totalAllowance,
                  operation: "activate",
                  ...safe,
                })
              : null,
        };
      },
    ),
    settle: vi.fn<SendingControlStore["settle"]>(async () => {
      throw new Error("Separate settlement must never run");
    }),
    readSettlement: vi.fn<SendingControlStore["readSettlement"]>(
      async ({ intent }) => {
        events.push("read-settlement");
        const receipt = receipts.get(intent.requestId);
        return receipt === undefined
          ? { outcome: "unavailable" }
          : { outcome: "settled", receipt };
      },
    ),
  };
  const provider: Pick<
    SendingCampaignPort,
    | "pauseCampaign"
    | "updateCampaignSequence"
    | "configureCampaignDay"
    | "activateCampaign"
    | "readCampaign"
  > = {
    pauseCampaign: vi.fn(async () => {
      events.push("pause");
      providerState = { ...providerState, status: "paused", rawStatus: 2 };
      return { outcome: "accepted" as const, value: providerState };
    }),
    updateCampaignSequence: vi.fn(async ({ copy }) => {
      events.push("update");
      providerState = { ...providerState, sequences: copy.sequences };
      return { outcome: "accepted" as const, value: providerState };
    }),
    configureCampaignDay: vi.fn(async ({ day }) => {
      events.push("configure");
      providerState = {
        ...providerState,
        day,
        dailyLimit: day.totalDailyLimit,
        dailyMaxLeads: Math.max(30, day.totalDailyLimit),
        stopOnReply: true,
        openTracking: false,
        linkTracking: false,
        unsubscribeHeader: false,
      };
      return { outcome: "accepted" as const, value: providerState };
    }),
    activateCampaign: vi.fn(async () => {
      events.push("activate");
      providerState = { ...providerState, status: "active", rawStatus: 1 };
      return { outcome: "accepted" as const, value: providerState };
    }),
    readCampaign: vi.fn(async () => {
      events.push("read");
      return { outcome: "accepted" as const, value: providerState };
    }),
  };
  const ports = { days, controls, provider, sanitizer },
    clock = { now: () => new Date(time) };
  const input = { request, priorUnknownSettlement: null };
  return {
    ports,
    days,
    controls,
    provider,
    prepared,
    request,
    input,
    events,
    clock,
    value,
    run: (raw: unknown = input) =>
      ensureProviderCampaignDayAuthorization(ports, raw, clock),
    setTime: (next: number) => {
      time = next;
    },
    releaseDeferredControl: () => {
      const next = prepared[current];
      if (next !== undefined) receipts.delete(next.intent.requestId);
    },
    setMode: (next: typeof mode) => {
      mode = next;
    },
    setSafety: (next: Partial<GeneralSafety>) => {
      safe = { ...safe, ...next };
    },
    getSafety: () => safe,
    getState: () => providerState,
    setState: (next: Partial<SendingCampaignSnapshot>) => {
      providerState = { ...providerState, ...next };
    },
    getSpent: () => spent,
    setSpent: (next: number) => {
      spent = next;
    },
  };
}

describe("one day-authorization entrance", () => {
  it.each(sendingDayAuthorizationCallers)(
    "%s configures total, settles proof, freshly reloads, then activates without lead methods",
    async (caller) => {
      const h = await harness({ caller });
      expect(await h.run()).toEqual({ outcome: "complete" });
      expect(h.events).toEqual([
        "load",
        "claim:configure_day",
        "recheck:configure_day",
        "configure",
        "read",
        "settle:configure_day",
        "load",
        "claim:activate",
        "recheck:activate",
        "activate",
        "read",
        "settle:activate",
        "load",
      ]);
      expect(h.controls.settle).not.toHaveBeenCalled();
      expect(h.provider.configureCampaignDay).toHaveBeenCalledWith(
        {
          campaignId: id(90),
          day: expect.objectContaining({ totalDailyLimit: 10 }),
        },
        expect.anything(),
      );
      expect(h.getSpent()).toBe(12);
      const settlements = vi.mocked(h.days.settle).mock.calls;
      expect(settlements[0]?.[0].readback?.authorization.providerState).toBe(
        "inactive",
      );
      expect(settlements[1]?.[0].readback?.authorization.providerState).toBe(
        "active",
      );
      for (const [call] of settlements) {
        expect(call.fence.ownerToken).toBe(id(20));
        expect(call.fence.effectToken).toBe(id(21));
        expect(call.readback).toMatchObject({
          externalId: id(90),
          sourceVersionId: id(10),
          payloadSha256: h.prepared[0]?.serialization?.payloadSha256,
        });
      }
      expect(JSON.stringify(await h.run())).not.toMatch(
        /priya|Synthetic|Hello|payloadSha256|mailboxEmail/,
      );
    },
  );
  it("supports the four-control edited Resume while never sharing update/configure transition IDs", async () => {
    const h = await harness({
      caller: "resume",
      operations: ["pause", "update", "configure_day", "activate"],
    });
    expect(await h.run()).toEqual({ outcome: "continue" });
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(
      h.events.filter((value) =>
        ["pause", "update", "configure", "activate"].includes(value),
      ),
    ).toEqual(["pause", "update", "configure", "activate"]);
    expect(h.prepared[1]?.intent.subject.id).not.toBe(
      h.prepared[2]?.intent.subject.id,
    );
    expect(h.prepared[1]?.intent.requestHash).not.toBe(
      h.prepared[2]?.intent.requestHash,
    );
  });
  it("configures and activates a full 150-email day without a legacy 30-email gate", async () => {
    const original = source();
    const h = await harness({
      caller: "daily_opening",
      source: {
        ...original,
        policy: {
          ...original.policy,
          dailyCap: 150,
          rampStart: 150,
          weekdays: [1, 2, 3, 4, 5, 6, 7],
          windowEndMinute: 1140,
        },
        totalAllowance: 150,
        providerReportedCap: 150,
      },
    });
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledWith(
      expect.objectContaining({
        day: expect.objectContaining({ totalDailyLimit: 150 }),
      }),
      expect.anything(),
    );
    expect(h.provider.activateCampaign).toHaveBeenCalledOnce();
  });

  it("does not depend on new-member eligibility, queue size, remaining headroom or per-lead reply holds", async () => {
    const h = await harness({ caller: "daily_opening" });
    h.setSpent(100);
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.getSpent()).toBe(100);
    expect(Object.keys(h.input.request)).toEqual([
      "providerCampaignId",
      "requestOutboxId",
      "caller",
      "correlationId",
    ]);
  });
  it("Role-paused Resume sends stays closed without any provider control or application health-hold write", async () => {
    const h = await harness({ caller: "resume_sends" });
    vi.mocked(h.days.loadNext).mockResolvedValue({
      outcome: "blocked",
      request: h.request,
    });
    expect(await h.run()).toEqual({ outcome: "blocked" });
    expect(h.events).toEqual([]);
    expect(h.controls.claim).not.toHaveBeenCalled();
    expect(h.provider.pauseCampaign).not.toHaveBeenCalled();
  });
  it("allows a safety pause when all positive-send evidence is unavailable", async () => {
    const h = await harness({ caller: "resume", operations: ["pause"] });
    h.setSafety({
      verifiedCapabilities: [],
      lifecycleReady: false,
      reviewCurrent: false,
      campaignHeld: true,
    });
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.provider.pauseCampaign).toHaveBeenCalledOnce();
    expect(vi.mocked(h.days.settle).mock.calls[0]?.[0].readback).toBeNull();
  });
  it("pauses an active prior-day campaign before ordinary daily configuration and activation", async () => {
    const h = await harness({
      caller: "daily_opening",
      operations: ["pause", "configure_day", "activate"],
    });
    h.setState({ status: "active", rawStatus: 1 });
    h.setSpent(12);
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(
      h.events.filter((value) =>
        ["pause", "configure", "activate"].includes(value),
      ),
    ).toEqual(["pause", "configure", "activate"]);
    expect(h.getSpent()).toBe(12);
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.provider.pauseCampaign).toHaveBeenCalledOnce();
  });
  it("an unproved Resume can pause but cannot update copy or activate afterward", async () => {
    const h = await harness({
      caller: "resume",
      operations: ["pause", "update", "configure_day", "activate"],
    });
    h.setState({ status: "active", rawStatus: 1 });
    h.setSafety({ verifiedCapabilities: [] });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked" },
    });
    expect(h.provider.pauseCampaign).toHaveBeenCalledOnce();
    expect(h.provider.updateCampaignSequence).not.toHaveBeenCalled();
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    expect(h.getState()).toMatchObject({ status: "paused", rawStatus: 2 });
  });
  it("before opening configures today while activation stays closed", async () => {
    const h = await harness();
    h.setTime(Date.parse("2026-09-14T12:00:00Z"));
    expect(await h.run()).toMatchObject({
      outcome: "waiting_window",
    });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    expect(h.getSafety().authorization?.providerState).toBe("inactive");
    h.setTime(Date.parse("2026-09-14T15:00:00Z"));
    h.releaseDeferredControl();
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(h.provider.activateCampaign).toHaveBeenCalledOnce();
  });
  it("cannot activate from in-memory configuration readback when the persisted projection is missing", async () => {
    const h = await harness();
    const original = vi.mocked(h.days.settle).getMockImplementation();
    if (original === undefined) throw new Error("Missing fake implementation");
    vi.mocked(h.days.settle).mockImplementation(async (input) => {
      const result = await original(input);
      h.setSafety({ authorization: null });
      return result;
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked", reason: "day_authorization_required" },
    });
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
});

describe("current policy and scope gates", () => {
  it.each([
    { countsComplete: false },
    { priorOutcomesComplete: false },
    { remainingObligationsComplete: false },
    { unresolvedControl: true },
    { lifecycleReady: false },
    { reviewCurrent: false },
    { campaignHeld: true },
    { mailboxHeld: true },
    { inactivity: "unavailable" as const },
    ...sendingDayProofRequirements.map((missing) => ({
      verifiedCapabilities: sendingDayProofRequirements.filter(
        (proof) => proof !== missing,
      ),
    })),
  ])(
    "refuses a positive-send control with missing/held evidence: %j",
    async (gate) => {
      const h = await harness();
      h.setSafety(gate);
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        result: { outcome: "blocked" },
      });
      expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
      expect(h.provider.activateCampaign).not.toHaveBeenCalled();
      expect(vi.mocked(h.days.settle).mock.calls[0]?.[0]).toMatchObject({
        readback: null,
        observation: { resolution: "not_dispatched" },
      });
    },
  );
  it.each([
    "2026-09-15T05:00:00Z",
    "2026-09-14T21:00:00Z",
    "2026-09-13T15:00:00Z",
  ])("refuses stale/expired day %s", async (iso) => {
    const h = await harness();
    h.setTime(Date.parse(iso));
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked" },
    });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
  it("rechecks time after the protected await crosses midnight", async () => {
    const h = await harness();
    const original = vi.mocked(h.controls.recheck).getMockImplementation();
    if (original === undefined) throw new Error("Missing fake");
    vi.mocked(h.controls.recheck).mockImplementation(async (input) => {
      const result = await original(input);
      h.setTime(Date.parse("2026-09-15T05:00:00Z"));
      return result;
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked" },
    });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
  it("a fresh protected hold after configuration prevents activation despite the earlier healthy snapshot", async () => {
    const h = await harness();
    const original = vi.mocked(h.controls.recheck).getMockImplementation();
    if (original === undefined) throw new Error("Missing fake");
    vi.mocked(h.controls.recheck).mockImplementation((input) =>
      input.intent.operation === "activate"
        ? Promise.resolve({ outcome: "blocked", reason: "held" })
        : original(input),
    );
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked", reason: "held" },
    });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it.each([
    [{ outcome: "unavailable", cause: "database_timeout" }, "timeout"],
    [{ outcome: "unavailable" }, "unavailable"],
  ] as const)(
    "a Resume activation whose admission returns %j settles undispatched as release_authority_%s",
    async (admission, failure) => {
      const h = await harness({ caller: "resume" });
      vi.mocked(h.controls.admit).mockResolvedValue(admission);
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        intent: { operation: "activate" },
        result: { outcome: "blocked", reason: `release_authority_${failure}` },
      });
      expect(h.controls.admit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ operation: "activate" }),
      );
      expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
      expect(h.provider.activateCampaign).not.toHaveBeenCalled();
      expect(h.events.slice(-3)).toEqual([
        "claim:activate",
        "recheck:activate",
        "settle:activate",
      ]);
      expect(vi.mocked(h.days.settle).mock.lastCall?.[0]).toMatchObject({
        intent: { operation: "activate" },
        readback: null,
        observation: { resolution: "not_dispatched", reason: "not_dispatched" },
      });
    },
  );
  it("uses an independently proven prior expiry, not a Completed response alone", async () => {
    const h = await harness();
    h.setSafety({ inactivity: "verified_expiry" });
    expect(await h.run()).toEqual({ outcome: "complete" });
    const unknown = await harness();
    unknown.setState({ status: "completed", rawStatus: 3 });
    unknown.setSafety({ inactivity: "unavailable" });
    expect(await unknown.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked" },
    });
    expect(unknown.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
  it("Friday's deadline cannot reopen on the weekend", async () => {
    const value = {
      ...source(),
      policyDay: "2026-09-18",
      firstPossibleSendDay: "2026-09-18",
    };
    const h = await harness({ source: value });
    h.setTime(Date.parse("2026-09-19T15:00:00Z"));
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked" },
    });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
  it.each([
    ["2026-03-06", "2026-03-06T15:00:00Z", "2026-03-06T14:00:00Z"],
    ["2026-03-09", "2026-03-09T15:00:00Z", "2026-03-09T13:00:00Z"],
    ["2026-11-02", "2026-11-02T15:00:00Z", "2026-11-02T14:00:00Z"],
  ])("uses the canonical DST window for %s", async (day, now, opens) => {
    const h = await harness({
      source: { ...source(), policyDay: day, firstPossibleSendDay: day },
    });
    h.setTime(Date.parse(now));
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.getSafety().authorization?.window.opensAt).toBe(Date.parse(opens));
  });
  it("uses30 total with12 already spent, never18 headroom", async () => {
    const value = {
      ...source(),
      firstPossibleSendDay: "2026-09-07",
      totalAllowance: 30,
      history: Array.from({ length: 7 }, (_, i) => ({
        day: `2026-09-${String(i + 7).padStart(2, "0")}`,
        complete: true,
        sentCount: i < 5 ? 1 : 0,
        allowance: i < 5 ? 10 + 4 * i : 0,
      })),
    };
    const h = await harness({ source: value });
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.getState().dailyLimit).toBe(30);
    expect(h.getSpent()).toBe(12);
    const bad = await harness({ source: { ...value, totalAllowance: 18 } });
    expect(await bad.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked" },
    });
    expect(bad.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
  it("honors a lower provider ceiling without resetting spent", async () => {
    const h = await harness({
      source: { ...source(), providerReportedCap: 6, totalAllowance: 6 },
    });
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.getState().dailyLimit).toBe(6);
    expect(h.getSpent()).toBe(12);
  });
  it.each([false, true])(
    "seven calendar zero days restart10; unknown coverage=%s fails closed",
    async (unknown) => {
      const value = {
        ...source(),
        firstPossibleSendDay: "2026-09-06",
        history: Array.from({ length: 8 }, (_, i) => ({
          day: `2026-09-${String(i + 6).padStart(2, "0")}`,
          complete: !(unknown && i === 4),
          sentCount: i === 0 ? 1 : 0,
          allowance: i === 0 ? 30 : 0,
        })),
      };
      const h = await harness({ source: value });
      const result = await h.run();
      expect(result).toMatchObject(
        unknown
          ? { outcome: "control_result", result: { outcome: "blocked" } }
          : { outcome: "complete" },
      );
      expect(h.provider.configureCampaignDay).toHaveBeenCalledTimes(
        unknown ? 0 : 1,
      );
    },
  );
  it("zero allowance never configures or activates", async () => {
    const h = await harness({
      source: { ...source(), providerReportedCap: 0, totalAllowance: 0 },
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "blocked" },
    });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
});

describe("unknown dispatch and settlement remain distinct", () => {
  it("lost mutation response resolves only through direct exact readback", async () => {
    const h = await harness();
    const original = vi
      .mocked(h.provider.configureCampaignDay)
      .getMockImplementation();
    if (original === undefined) throw new Error("Missing fake");
    vi.mocked(h.provider.configureCampaignDay).mockImplementation(
      async (...args) => {
        await original(...args);
        throw new Error("private provider response");
      },
    );
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
  });
  it("unknown dispatch plus unavailable readback never becomes absent or a repeated mutation", async () => {
    const h = await harness();
    vi.mocked(h.provider.configureCampaignDay).mockRejectedValue(
      new Error("private response"),
    );
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "ambiguous",
      reasonCode: "private detail",
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: {
        outcome: "settled",
        resolution: "ambiguous",
        projection: "evidence_only",
      },
    });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    expect(vi.mocked(h.days.settle).mock.calls[0]?.[0].readback).toBeNull();
  });
  it("reconcile-only can preserve old matching evidence after day expiry without installing fresh authorization", async () => {
    const h = await harness({ operations: ["configure_day"] });
    h.setMode("reconcile");
    h.setTime(Date.parse("2026-09-15T15:00:00Z"));
    const original = vi.mocked(h.days.settle).getMockImplementation();
    if (original === undefined) throw new Error("Missing fake");
    vi.mocked(h.days.settle).mockImplementation(async (input) => {
      const result = await original(input);
      return result.outcome === "settled"
        ? {
            outcome: "settled",
            receipt: { ...result.receipt, projection: "evidence_only" },
          }
        : result;
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: {
        outcome: "settled",
        resolution: "confirmed",
        projection: "evidence_only",
      },
    });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.controls.recheck).not.toHaveBeenCalled();
    expect(vi.mocked(h.days.settle).mock.calls[0]?.[0].readback).toBeNull();
  });
  it("a lost local commit response uses only the public continuation before changed authorization", async () => {
    const h = await harness();
    const original = vi.mocked(h.days.settle).getMockImplementation();
    if (original === undefined) throw new Error("Missing fake");
    vi.mocked(h.days.settle).mockImplementation(async (input) => {
      await original(input);
      throw new Error("lost local commit");
    });
    const read = vi.mocked(h.controls.readSettlement).getMockImplementation();
    if (read === undefined) throw new Error("Missing fake");
    vi.mocked(h.controls.readSettlement).mockResolvedValue({
      outcome: "unavailable",
    });
    const first = await h.run();
    expect(first.outcome).toBe("settlement_unknown");
    if (first.outcome !== "settlement_unknown")
      throw new Error("Expected public continuation");
    vi.mocked(h.days.loadNext).mockRejectedValue(new Error("revoked actor"));
    expect(
      await h.run({
        request: h.request,
        priorUnknownSettlement: first.continuation,
      }),
    ).toEqual(first);
    vi.mocked(h.controls.readSettlement).mockImplementation(read);
    expect(
      await h.run({
        request: h.request,
        priorUnknownSettlement: first.continuation,
      }),
    ).toMatchObject({
      outcome: "control_result",
      result: { outcome: "settled", replayed: true },
    });
    expect(h.days.loadNext).toHaveBeenCalledOnce();
    expect(h.controls.claim).toHaveBeenCalledOnce();
    expect(h.days.settle).toHaveBeenCalledOnce();
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it.each(["actor_forbidden", "invalid_request", "unavailable"])(
    "pre-replay %s cannot erase unknown commit",
    async (outcome) => {
      const h = await harness();
      vi.mocked(h.days.settle).mockRejectedValue(new Error("unknown"));
      const first = await h.run();
      if (first.outcome !== "settlement_unknown")
        throw new Error("Expected unknown");
      vi.mocked(h.controls.readSettlement).mockResolvedValue({
        outcome,
      } as never);
      expect(
        await h.run({
          request: h.request,
          priorUnknownSettlement: first.continuation,
        }),
      ).toEqual(first);
      expect(h.days.loadNext).toHaveBeenCalledOnce();
    },
  );
  it.each(["late", "rollback"])(
    "%s provider response preserves accepted identity but no day proof",
    async (mode) => {
      const h = await harness();
      const original = vi
        .mocked(h.provider.configureCampaignDay)
        .getMockImplementation();
      if (original === undefined) throw new Error("Missing fake");
      vi.mocked(h.provider.configureCampaignDay).mockImplementation(
        async (...args) => {
          const result = await original(...args);
          h.setTime(initialTime + (mode === "late" ? 30_000 : -1));
          return result;
        },
      );
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        result: { outcome: "settled", resolution: "ambiguous" },
      });
      expect(h.provider.readCampaign).not.toHaveBeenCalled();
      expect(vi.mocked(h.days.settle).mock.calls[0]?.[0]).toMatchObject({
        readback: null,
        observation: { externalId: id(90) },
      });
    },
  );
  it.each([
    { id: id(91) },
    { name: "another campaign" },
    { mailboxEmails: ["wrong@example.test"] },
    { status: "active", rawStatus: 1 },
    { status: "completed", rawStatus: 3 },
    { dailyLimit: 9 },
    { dailyMaxLeads: 29 },
    { evergreen: true },
    { evergreen: null },
    { day: null },
    { sequences: null },
    { stopOnReply: false },
    { openTracking: true },
    { linkTracking: true },
    { unsubscribeHeader: true },
    { rawStatus: 999 },
  ])("readback drift remains ambiguous without proof: %j", async (drift) => {
    const h = await harness();
    const raw = { ...h.getState(), ...drift };
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "accepted",
      value: raw as SendingCampaignSnapshot,
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "settled", resolution: "ambiguous" },
    });
    expect(vi.mocked(h.days.settle).mock.calls[0]?.[0].readback).toBeNull();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it("wrong accepted mutation ID is retained as liability and cannot trigger read of another object", async () => {
    const h = await harness();
    vi.mocked(h.provider.configureCampaignDay).mockResolvedValue({
      outcome: "accepted",
      value: { ...h.getState(), id: id(91) },
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { outcome: "settled", resolution: "ambiguous" },
    });
    expect(h.provider.readCampaign).not.toHaveBeenCalled();
    expect(
      vi.mocked(h.days.settle).mock.calls[0]?.[0].observation.externalId,
    ).toBe(id(91));
  });
  it.each([null, 0, 1_000, Number.MAX_SAFE_INTEGER])(
    "preserves definite adapter rejection with retryAfterMs %s",
    async (retryAfterMs) => {
      const h = await harness();
      vi.mocked(h.provider.configureCampaignDay).mockResolvedValue({
        outcome: "rejected",
        errorCode: "provider_request_invalid",
        kind: "invalid_request",
        retryable: false,
        retryAfterMs,
      });
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        result: { resolution: "rejected_permanently" },
      });
      expect(h.provider.readCampaign).not.toHaveBeenCalled();
      expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    },
  );
  it.each([
    undefined,
    -1,
    0.5,
    Infinity,
    NaN,
    "1000",
    {},
    Number.MAX_SAFE_INTEGER + 1,
  ])(
    "malformed optional retryAfterMs %s retains ambiguity",
    async (retryAfterMs) => {
      const h = await harness();
      vi.mocked(h.provider.configureCampaignDay).mockResolvedValue({
        outcome: "rejected",
        errorCode: "invalid",
        kind: "invalid_request",
        retryable: false,
        retryAfterMs,
      } as never);
      vi.mocked(h.provider.readCampaign).mockResolvedValue({
        outcome: "ambiguous",
        reasonCode: "unverified",
      });
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        result: { resolution: "ambiguous" },
      });
      expect(h.provider.readCampaign).toHaveBeenCalledOnce();
    },
  );
  it.each([["transient"], { kind: "transient" }])(
    "malformed rejection kind %j is not definite rejection",
    async (kind) => {
      const h = await harness();
      vi.mocked(h.provider.configureCampaignDay).mockResolvedValue({
        outcome: "rejected",
        errorCode: "x",
        kind,
        retryable: true,
      } as never);
      vi.mocked(h.provider.readCampaign).mockResolvedValue({
        outcome: "ambiguous",
        reasonCode: "unknown",
      });
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        result: { resolution: "ambiguous" },
      });
    },
  );
});

describe("strict immutable boundaries", () => {
  it.each(["update", "configure_day", "activate"] as const)(
    "preserves an intentionally blank first subject through %s preparation",
    async (operation) => {
      const value = source();
      const blankSubjectSource = {
        ...value,
        copy: {
          ...value.copy,
          steps: value.copy.steps.map((step) =>
            step.position === 1 ? { ...step, subject: "" } : step,
          ),
        },
      };
      const metadata = identity(operation, 1, "resume");
      const prepared = await prepare(
        operation,
        1,
        blankSubjectSource,
        metadata,
      );
      if (!("copy" in prepared.source))
        throw new Error("Expected campaign copy");
      expect(prepared.source.copy.steps[0]?.subject).toBe("");
      expect(
        prepared.serialization?.sequences[0]?.steps[0]?.variants[0].subject,
      ).toBe("");
      expect(prepared.intent.requestHash).not.toBe(
        (await prepare(operation, 1, value, metadata)).intent.requestHash,
      );
    },
  );
  it("the digest binds total/day/copy/recipient/scope independently of request ID", async () => {
    const baseline = await prepare();
    const variants: SendingDayPolicySource[] = [
      { ...source(), totalAllowance: 9 },
      { ...source(), policyDay: "2026-09-15" },
      { ...source(), mailboxEmail: "other@example.test" },
      { ...source(), policyRevision: "policy-v2" },
      { ...source(), externalId: id(91) },
      { ...source(), providerReportedCap: 6 },
      { ...source(), copy: { ...source().copy, versionId: id(92) } },
    ];
    for (const value of variants)
      expect(
        (await prepare("configure_day", 1, value)).intent.requestHash,
      ).not.toBe(baseline.intent.requestHash);
    const changedRole = await prepare("configure_day", 1, source(), {
      ...identity("configure_day"),
      roleId: id(93),
    });
    expect(changedRole.intent.requestHash).not.toBe(
      baseline.intent.requestHash,
    );
  });
  it("captures all source values before the first digest await", async () => {
    const value = structuredClone(source());
    const pending = prepareSendingDayControlInput(
      { identity: identity("configure_day"), source: value },
      sanitizer,
    );
    // The caller owns this mutable transport object, not the frozen copy.
    Object.assign(value, { externalId: id(91), totalAllowance: 1 });
    Object.assign(value.copy.sender, { firstName: "Changed" });
    const result = await pending;
    expect(result?.source.externalId).toBe(id(90));
    expect(result?.intent.requestHash).toBe(
      (await prepare()).intent.requestHash,
    );
    expect(Object.isFrozen(result?.source)).toBe(true);
  });
  it.each([
    { ...source(), extra: true },
    { ...source(), mailboxEmail: "bad\n@example.test" },
    { ...source(), totalAllowance: "10" },
    { ...source(), totalAllowance: 151 },
    { ...source(), policy: { ...source().policy, windowEndMinute: 1440 } },
    {
      ...source(),
      history: [
        { day: "2026-09-13", complete: "yes", sentCount: 0, allowance: 0 },
      ],
    },
    {
      ...source(),
      copy: {
        ...source().copy,
        sender: { ...source().copy.sender, inboxId: id(99) },
      },
    },
    {
      ...source(),
      copy: {
        ...source().copy,
        steps: source().copy.steps.map((step) => ({
          ...step,
          body: "<script>bad</script>",
        })),
      },
    },
  ])(
    "refuses malformed/private source rather than relaxing the serializer",
    async (value) => {
      expect(
        await prepareSendingDayControlInput(
          { identity: identity("configure_day"), source: value },
          sanitizer,
        ),
      ).toBeNull();
    },
  );
  it.each([
    null,
    {},
    { request: null, priorUnknownSettlement: null },
    { request: { providerCampaignId: id(2) }, priorUnknownSettlement: null },
  ])("refuses malformed invocation %j before load", async (input) => {
    const h = await harness();
    expect(await h.run(input)).toEqual({ outcome: "unavailable" });
    expect(h.days.loadNext).not.toHaveBeenCalled();
  });
  it("rejects a changed trigger association even on a closed result", async () => {
    const h = await harness();
    vi.mocked(h.days.loadNext).mockResolvedValue({
      outcome: "complete",
      request: { ...h.request, requestOutboxId: id(99) },
    });
    expect(await h.run()).toEqual({ outcome: "unavailable" });
    expect(h.controls.claim).not.toHaveBeenCalled();
  });
  it.each([
    { caller: "launch", operation: "activate", transitionKind: "join" },
    { caller: "launch", operation: "activate", transitionKind: "resume" },
    { caller: "join", operation: "activate", transitionKind: "launch" },
    { caller: "resume", operation: "activate", transitionKind: "join" },
    {
      caller: "resume_sends",
      operation: "activate",
      transitionKind: "resume",
    },
    {
      caller: "daily_opening",
      operation: "activate",
      transitionKind: "launch",
    },
    {
      caller: "daily_opening",
      operation: "activate",
      transitionKind: "resume_sends",
    },
  ] as const)(
    "rejects $caller/$operation against a $transitionKind transition",
    async ({ caller, operation, transitionKind }) => {
      const h = await harness({ caller, operations: [operation] });
      const metadata = identity(operation, 1, caller);
      const incompatible = await prepare(operation, 1, source(), {
        ...metadata,
        subject: {
          kind: "provider_campaign_transition",
          id: metadata.subject.id,
          transitionKind,
        },
      });
      vi.mocked(h.days.loadNext).mockResolvedValue({
        outcome: "control",
        request: h.request,
        intent: incompatible.intent,
        source: incompatible.source,
        safety: safety(),
      });

      expect(await h.run()).toEqual({ outcome: "unavailable" });
      expect(h.controls.claim).not.toHaveBeenCalled();
      expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
      expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    },
  );
  it.each([
    { caller: "resume", operation: "update", transitionKind: "resume_sends" },
    {
      caller: "daily_opening",
      operation: "configure_day",
      transitionKind: "launch",
    },
    {
      caller: "launch",
      operation: "configure_day",
      transitionKind: "join",
    },
  ] as const)(
    "refuses to prepare $caller/$operation for a $transitionKind transition",
    async ({ caller, operation, transitionKind }) => {
      const metadata = identity(operation, 1, caller);
      await expect(
        prepareSendingDayControlInput(
          {
            identity: {
              ...metadata,
              subject: {
                kind: "provider_campaign_transition",
                id: metadata.subject.id,
                transitionKind,
              },
            },
            source: source(),
          },
          sanitizer,
        ),
      ).resolves.toBeNull();
    },
  );
  it("does not accept extra safety operands or truthy booleans", async () => {
    for (const changed of [
      { ...safety(), reviewCurrent: "yes" },
      { ...safety(), leadReplyHeld: true },
      {
        ...safety(),
        verifiedCapabilities: [
          ...sendingDayProofRequirements,
          sendingDayProofRequirements[0],
        ],
      },
    ]) {
      const h = await harness();
      const next = h.prepared[0];
      if (next === undefined) throw new Error("Missing fake");
      vi.mocked(h.days.loadNext).mockResolvedValue({
        outcome: "control",
        request: h.request,
        intent: next.intent,
        source: next.source,
        safety: changed,
      } as never);
      expect(await h.run()).toEqual({ outcome: "unavailable" });
      expect(h.controls.claim).not.toHaveBeenCalled();
    }
  });
  it("rejects altered source with an echoed unchanged hash", async () => {
    const h = await harness();
    const next = h.prepared[0];
    if (next === undefined) throw new Error("Missing fake");
    vi.mocked(h.days.loadNext).mockResolvedValue({
      outcome: "control",
      request: h.request,
      intent: next.intent,
      source: { ...source(), mailboxEmail: "different@example.test" },
      safety: safety(),
    });
    expect(await h.run()).toEqual({ outcome: "unavailable" });
    expect(h.controls.claim).not.toHaveBeenCalled();
  });
  it.each([
    "companyId",
    "roleId",
    "sendingInboxId",
    "providerConnectionId",
    "desiredGeneration",
  ] as const)(
    "cannot follow another resource/generation in %s",
    async (key) => {
      const h = await harness();
      const first = h.prepared[0];
      if (first === undefined) throw new Error("Missing fake");
      const changed = {
        ...identity("activate", 2),
        [key]: key === "desiredGeneration" ? 2 : id(99),
      };
      const next = await prepare(
        "activate",
        2,
        key === "sendingInboxId"
          ? {
              ...source(),
              copy: {
                ...source().copy,
                sender: { ...source().copy.sender, inboxId: id(99) },
              },
            }
          : source(),
        changed,
      );
      vi.mocked(h.days.loadNext)
        .mockResolvedValueOnce({
          outcome: "control",
          request: h.request,
          intent: first.intent,
          source: first.source,
          safety: safety(),
        })
        .mockImplementation(async () => ({
          outcome: "control",
          request: h.request,
          intent: next.intent,
          source: next.source,
          safety: h.getSafety(),
        }));
      expect(await h.run()).toEqual({ outcome: "unavailable" });
      expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    },
  );
  it("rejects Resume/configure update subject reuse even if their independently computed hashes are valid", async () => {
    const h = await harness({ caller: "resume", operations: ["update"] });
    const first = h.prepared[0];
    if (first === undefined) throw new Error("Missing fake");
    const metadata = identity("configure_day", 2);
    const next = await prepare("configure_day", 2, source(), {
      ...metadata,
      subject: {
        kind: "provider_campaign_transition",
        transitionKind: "authorize_day",
        id: first.intent.subject.id,
      },
    });
    vi.mocked(h.days.loadNext)
      .mockResolvedValueOnce({
        outcome: "control",
        request: h.request,
        intent: first.intent,
        source: first.source,
        safety: safety(),
      })
      .mockResolvedValue({
        outcome: "control",
        request: h.request,
        intent: next.intent,
        source: next.source,
        safety: safety(),
      });
    expect(await h.run()).toEqual({ outcome: "unavailable" });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
  it("cannot follow a repeated queue head indefinitely", async () => {
    const h = await harness();
    const first = h.prepared[0];
    if (first === undefined) throw new Error("Missing fake");
    const step: SendingDayControlStep = {
      outcome: "control",
      request: h.request,
      intent: first.intent,
      source: first.source,
      safety: safety(),
    };
    vi.mocked(h.days.loadNext).mockResolvedValue(step);
    expect(await h.run()).toEqual({ outcome: "unavailable" });
    expect(h.controls.claim).toHaveBeenCalledOnce();
  });
  it("a confirmed historical/evidence-only settlement does not advance into activation", async () => {
    const h = await harness();
    const original = vi.mocked(h.days.settle).getMockImplementation();
    if (original === undefined) throw new Error("Missing fake");
    vi.mocked(h.days.settle).mockImplementation(async (input) => {
      const result = await original(input);
      return result.outcome === "settled"
        ? {
            outcome: "settled",
            receipt: { ...result.receipt, projection: "evidence_only" },
          }
        : result;
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { projection: "evidence_only" },
    });
    expect(h.days.loadNext).toHaveBeenCalledOnce();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it("malformed readback, stale settlement and unavailable receipt preserve public unknown", async () => {
    const h = await harness();
    vi.mocked(h.days.settle).mockResolvedValue({ outcome: "stale" });
    const result = await h.run();
    expect(result).toMatchObject({
      outcome: "settlement_unknown",
      continuation: { intent: h.prepared[0]?.intent },
    });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
});

describe("unavailable current safety does not erase old liability", () => {
  it.each(["perform", "reconcile"] as const)(
    "null safety with %s owner",
    async (mode) => {
      const h = await harness({ operations: ["configure_day"] });
      h.setMode(mode);
      h.setTime(Date.parse("2026-09-15T15:00:00Z"));
      const first = h.prepared[0];
      if (first === undefined) throw new Error("Missing fake");
      vi.mocked(h.days.loadNext).mockResolvedValue({
        outcome: "control",
        request: h.request,
        intent: first.intent,
        source: first.source,
        safety: null,
      });
      const original = vi.mocked(h.days.settle).getMockImplementation();
      if (original === undefined) throw new Error("Missing fake");
      vi.mocked(h.days.settle).mockImplementation(async (input) => {
        const result = await original(input);
        return result.outcome === "settled"
          ? {
              outcome: "settled",
              receipt: { ...result.receipt, projection: "evidence_only" },
            }
          : result;
      });
      expect(await h.run()).toMatchObject(
        mode === "perform"
          ? {
              outcome: "control_result",
              result: {
                outcome: "blocked",
                reason: "day_authorization_required",
              },
            }
          : {
              outcome: "control_result",
              result: {
                outcome: "settled",
                resolution: "confirmed",
                projection: "evidence_only",
              },
            },
      );
      expect(h.controls.claim).toHaveBeenCalledOnce();
      expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
      expect(h.provider.activateCampaign).not.toHaveBeenCalled();
      expect(h.provider.readCampaign).toHaveBeenCalledTimes(
        mode === "reconcile" ? 1 : 0,
      );
      expect(vi.mocked(h.days.settle).mock.calls[0]?.[0].readback).toBeNull();
      expect(h.days.loadNext).toHaveBeenCalledOnce();
    },
  );
});

describe("explicit scoped authority in the ordinary day worker", () => {
  async function scopedHarness(
    change: Record<string, unknown> = {},
    totalAllowance = 10,
    operations?: ("configure_day" | "activate")[],
  ) {
    const original = source();
    const first = original.copy.steps[0]!;
    const second = original.copy.steps[1]!;
    const value = {
      ...original,
      totalAllowance,
      copy: {
        ...original.copy,
        steps: [
          first,
          { ...second, dayOffset: 1 },
          { ...second, id: id(13), position: 3, dayOffset: 2 },
        ],
      },
    };
    const h = await harness({
      source: value,
      ...(operations === undefined ? {} : { operations }),
    });
    const load = vi.mocked(h.days.loadNext).getMockImplementation()!;
    vi.mocked(h.days.loadNext).mockImplementation(async (request) => {
      const loaded = await load(request);
      if (loaded.outcome !== "control" || loaded.safety === null) return loaded;
      const { verifiedCapabilities: _capabilities, ...ordinary } =
        loaded.safety;
      void _capabilities;
      const scopedAuthority = {
        kind: "scoped_acceptance_v1",
        grantId: id(200),
        generation: 1,
        campaignId: id(3),
        providerCampaignId: id(2),
        sendingInboxId: id(6),
        providerConnectionId: id(7),
        sourceVersionId: id(10),
        payloadSha256: h.prepared[0]!.serialization!.payloadSha256,
        memberIds: [id(201), id(202), id(203)],
        policyDay: value.policyDay,
        opensAt: Date.parse("2026-09-14T13:00:00Z"),
        closesAt: Date.parse("2026-09-14T21:00:00Z"),
        validUntil: Date.parse("2026-09-16T21:00:00Z"),
        totalAllowance,
        lifetimeLiabilityLimit: 9,
        ...change,
      };
      return {
        ...loaded,
        safety: { ...ordinary, scopedAuthority },
      } as SendingDayControlStep;
    });
    return h;
  }
  async function repairHarness() {
    const h = await scopedHarness({}, 3, ["configure_day"]);
    h.setMode("reconcile");
    h.setState({ dailyLimit: 10 });
    vi.mocked(h.controls.admit).mockResolvedValue({
      outcome: "admitted",
      admissionId: id(200),
      validUntil: initialTime + 20_000,
    });
    Object.defineProperty(h.controls, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    const empty = {
      outcome: "accepted" as const,
      value: { items: [], nextCursor: null, pagination: "exhausted" as const },
    };
    const leads = vi.fn<NonNullable<SendingCampaignPort["listCampaignLeads"]>>(
      async () => empty,
    );
    const subsequences = vi.fn<
      NonNullable<SendingCampaignPort["listCampaignSubsequences"]>
    >(async () => empty);
    Object.assign(h.provider, {
      listCampaignLeads: leads,
      listCampaignSubsequences: subsequences,
    });
    return { ...h, leads, subsequences };
  }
  it("repairs only the empty inactive scoped campaign through fresh admission and strict reread", async () => {
    const h = await repairHarness();
    const result = await h.run();
    expect(h.controls.admit).toHaveBeenCalledOnce();
    expect(result).toEqual({ outcome: "complete" });
    expect(h.leads).toHaveBeenCalledOnce();
    expect(h.subsequences).toHaveBeenCalledOnce();
    expect(h.controls.recheck).toHaveBeenCalledOnce();
    expect(h.controls.admit).toHaveBeenCalledOnce();
    expect(h.provider.configureCampaignDay).toHaveBeenCalledExactlyOnceWith(
      {
        campaignId: id(90),
        day: expect.objectContaining({ totalDailyLimit: 3 }),
      },
      expect.any(Object),
    );
    expect(h.provider.readCampaign).toHaveBeenCalledTimes(3);
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    expect(h.events).toEqual([
      "load",
      "claim:configure_day",
      "read",
      "read",
      "recheck:configure_day",
      "configure",
      "read",
      "settle:configure_day",
      "load",
    ]);
    expect(
      vi.mocked(h.days.settle).mock.calls[0]?.[0].readback?.authorization
        .totalAllowance,
    ).toBe(3);
  });
  it.each([
    { status: "active", rawStatus: 1 },
    { status: "unknown", rawStatus: 999 },
    { id: id(91) },
    { name: "unrelated" },
    { mailboxEmails: ["other@example.test"] },
    { sequences: null },
    { evergreen: true },
    { stopOnReply: false },
  ])("never repairs unsafe or unrelated readback %j", async (drift) => {
    const h = await repairHarness();
    h.setState(drift as Partial<SendingCampaignSnapshot>);
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { resolution: "ambiguous" },
    });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.controls.admit).not.toHaveBeenCalled();
  });
  it.each(["leads", "subsequences"] as const)(
    "refuses nonempty %s inventory",
    async (kind) => {
      const h = await repairHarness();
      h[kind].mockResolvedValue({
        outcome: "accepted",
        value: {
          items: [{ id: id(301) }],
          nextCursor: null,
          pagination: "exhausted",
        },
      } as never);
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        result: { resolution: "ambiguous" },
      });
      expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
      expect(h.controls.admit).not.toHaveBeenCalled();
    },
  );
  it.each(["partial", "repeated", "unknown"])(
    "refuses unproven inventory %s",
    async (mode) => {
      const h = await repairHarness();
      h.leads.mockImplementation(
        async () =>
          ({
            outcome: "accepted",
            value: {
              items: [],
              nextCursor:
                mode === "partial"
                  ? id(h.leads.mock.calls.length + 400)
                  : "same",
              pagination: mode === "unknown" ? "unknown" : "more",
            },
          }) as never,
      );
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        result: { resolution: "ambiguous" },
      });
      expect(h.leads.mock.calls.length).toBeLessThanOrEqual(3);
      expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    },
  );
  it.each(["held", "revoked", "expired"])(
    "retains original ambiguity when fresh repair gate is %s",
    async (mode) => {
      const h = await repairHarness();
      if (mode === "held")
        vi.mocked(h.controls.recheck).mockResolvedValue({
          outcome: "blocked",
          reason: "held",
        });
      if (mode === "revoked")
        vi.mocked(h.controls.admit).mockResolvedValue({
          outcome: "denied",
          reason: "authorization_revoked",
        });
      if (mode === "expired")
        vi.mocked(h.controls.admit).mockImplementation(async () => {
          h.setTime(initialTime + 30_000);
          return {
            outcome: "admitted",
            admissionId: id(200),
            validUntil: initialTime + 20_000,
          };
        });
      expect(await h.run()).toMatchObject({
        outcome: "control_result",
        result: { resolution: "ambiguous" },
      });
      expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
      expect(
        vi.mocked(h.days.settle).mock.calls[0]?.[0].observation.resolution,
      ).toBe("ambiguous");
    },
  );
  it("requires strict post-repair readback without repeating corrective PATCH", async () => {
    const h = await repairHarness();
    vi.mocked(h.provider.configureCampaignDay).mockResolvedValue({
      outcome: "accepted",
      value: h.getState(),
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { resolution: "ambiguous" },
    });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(vi.mocked(h.days.settle).mock.calls[0]?.[0].readback).toBeNull();
  });
  it("requires both unfiltered inventory ports before repair", async () => {
    const h = await repairHarness();
    Object.assign(h.provider, { listCampaignLeads: undefined });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { resolution: "ambiguous" },
    });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.controls.admit).not.toHaveBeenCalled();
  });
  it("never converts a rejected corrective PATCH into absence of the original effect", async () => {
    const h = await repairHarness();
    vi.mocked(h.provider.configureCampaignDay).mockResolvedValue({
      outcome: "rejected",
      errorCode: "provider_http_429",
      kind: "rate_limited",
      retryable: true,
      retryAfterMs: 60_000,
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { resolution: "ambiguous" },
    });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(h.provider.readCampaign).toHaveBeenCalledTimes(2);
    expect(vi.mocked(h.days.settle).mock.calls[0]?.[0].readback).toBeNull();
  });
  it("checks the deadline after awaited inventory before requesting repair authority", async () => {
    const h = await repairHarness();
    h.leads.mockImplementation(async () => {
      h.setTime(initialTime + 30_000);
      return {
        outcome: "accepted",
        value: { items: [], nextCursor: null, pagination: "exhausted" },
      };
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { resolution: "ambiguous" },
    });
    expect(h.controls.admit).not.toHaveBeenCalled();
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
  it("stops when state changes during inventory reads", async () => {
    const h = await repairHarness();
    h.leads.mockImplementation(async () => {
      h.setState({ status: "active", rawStatus: 1 });
      return {
        outcome: "accepted",
        value: { items: [], nextCursor: null, pagination: "exhausted" },
      };
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: { resolution: "ambiguous" },
    });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.controls.admit).not.toHaveBeenCalled();
  });
  it("configures and activates through the same worker with no capability array in scoped input", async () => {
    const h = await scopedHarness();
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledOnce();
    expect(h.provider.activateCampaign).toHaveBeenCalledOnce();
    expect(h.controls.settle).not.toHaveBeenCalled();
    expect(h.getSpent()).toBe(12);
  });
  it("configures the three-recipient grant below the ordinary ten-send ramp", async () => {
    const h = await scopedHarness({}, 3);
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.provider.configureCampaignDay).toHaveBeenCalledWith(
      expect.objectContaining({
        day: expect.objectContaining({ totalDailyLimit: 3 }),
      }),
      expect.anything(),
    );
    expect(h.provider.activateCampaign).toHaveBeenCalledOnce();
    expect(
      vi
        .mocked(h.days.settle)
        .mock.calls.map(
          ([value]) => value.readback?.authorization.totalAllowance,
        ),
    ).toEqual([3, 3]);
  });
  it("does not let scoped permission raise the ordinary policy allowance", async () => {
    const h = await scopedHarness({}, 11);
    expect(await h.run()).not.toEqual({ outcome: "complete" });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it("reconciles an already configured three-send scope without repeating provider mutations", async () => {
    const h = await scopedHarness({}, 3, ["configure_day"]);
    h.setMode("reconcile");
    expect(await h.run()).toEqual({ outcome: "complete" });
    expect(h.provider.readCampaign).toHaveBeenCalledOnce();
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    expect(h.controls.admit).not.toHaveBeenCalled();
    expect(h.controls.recheck).not.toHaveBeenCalled();
    expect(
      vi.mocked(h.days.settle).mock.calls[0]?.[0].readback?.authorization
        .totalAllowance,
    ).toBe(3);
  });
  it("retains expired three-send scope evidence without installing current authorization", async () => {
    const h = await scopedHarness({}, 3, ["configure_day"]);
    h.setMode("reconcile");
    h.setTime(Date.parse("2026-09-15T15:00:00Z"));
    const settle = vi.mocked(h.days.settle).getMockImplementation()!;
    vi.mocked(h.days.settle).mockImplementation(async (input) => {
      const result = await settle(input);
      return result.outcome === "settled"
        ? {
            ...result,
            receipt: { ...result.receipt, projection: "evidence_only" },
          }
        : result;
    });
    expect(await h.run()).toMatchObject({
      outcome: "control_result",
      result: {
        outcome: "settled",
        resolution: "confirmed",
        projection: "evidence_only",
      },
    });
    expect(h.provider.readCampaign).toHaveBeenCalledOnce();
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    expect(h.controls.admit).not.toHaveBeenCalled();
    expect(vi.mocked(h.days.settle).mock.calls[0]?.[0].readback).toBeNull();
  });
  it("does not accept a source allowance that differs from the scoped permission", async () => {
    const h = await scopedHarness({ totalAllowance: 2 }, 3);
    expect(await h.run()).not.toEqual({ outcome: "complete" });
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it("retains scoped admission for configuration when reconstructing the control store", async () => {
    const h = await scopedHarness();
    Object.defineProperty(h.controls, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    vi.mocked(h.controls.admit).mockResolvedValue({
      outcome: "denied",
      reason: "authorization_revoked",
    });
    await h.run();
    expect(h.controls.admit).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "configure_day" }),
    );
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
    expect(h.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it.each([
    { campaignId: id(300) },
    { sendingInboxId: id(300) },
    { sourceVersionId: id(300) },
    { payloadSha256: "c".repeat(64) },
    { policyDay: "2026-09-15" },
    { lifetimeLiabilityLimit: 10 },
    { validUntil: Date.parse("2026-09-14T14:00:00Z") },
    { verifiedCapabilities: sendingDayProofRequirements },
  ])(
    "refuses mismatched or malformed grant before provider mutation %j",
    async (change) => {
      const h = await scopedHarness(change);
      expect((await h.run()).outcome).not.toBe("complete");
      expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
      expect(h.provider.activateCampaign).not.toHaveBeenCalled();
    },
  );
  it("does not borrow unverified unattended-expiry evidence for scoped activation", async () => {
    const h = await scopedHarness();
    h.setSafety({ inactivity: "verified_expiry" });
    expect((await h.run()).outcome).not.toBe("complete");
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
  it.each([
    { reviewCurrent: false },
    { campaignHeld: true },
    { countsComplete: false },
  ])("retains ordinary safety refusal %j", async (gate) => {
    const h = await scopedHarness();
    h.setSafety(gate);
    expect((await h.run()).outcome).not.toBe("complete");
    expect(h.provider.configureCampaignDay).not.toHaveBeenCalled();
  });
});

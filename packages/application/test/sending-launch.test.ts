import { describe, expect, it, vi } from "vitest";
import {
  sameSendingControlFence,
  sameSendingControlIntent,
  type SendingControlFence,
} from "@provena/domain";
import {
  inactiveCampaignReadbackMismatchFields,
  prepareSendingLaunchInput,
  runSendingLaunch,
  type CampaignBodySanitizerPort,
  type PreparedSendingLaunch,
  type SendingCampaignPort,
  type SendingCampaignSnapshot,
  type SendingControlReceipt,
  type SendingControlStore,
  type SendingLaunchIdentity,
  type SendingLaunchSource,
  type SendingLaunchStore,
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
function identity(
  kind: "launch" | "join" = "launch",
  inbox = 6,
): SendingLaunchIdentity {
  return {
    requestId: id(1),
    providerCampaignId: id(2),
    campaignId: id(3),
    roleId: id(4),
    companyId: id(5),
    sendingInboxId: id(inbox),
    providerConnectionId: id(7),
    controlOrdinal: 1,
    desiredGeneration: 1,
    subject: {
      kind: "provider_campaign_transition",
      id: id(8),
      transitionKind: kind,
    },
    operation: "create",
  };
}
function source(inbox = 6): SendingLaunchSource {
  return {
    mailboxEmail: "priya@example.test",
    day: {
      policyDay: "2026-09-14",
      timezone: "America/Chicago",
      from: "08:00",
      to: "16:00",
      totalDailyLimit: 10,
    },
    copy: {
      versionId: id(10),
      roleTitle: "Senior SDR",
      sender: {
        inboxId: id(inbox),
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
async function prepare(value = source(), metadata = identity()) {
  const result = await prepareSendingLaunchInput(
    { identity: metadata, source: value },
    sanitizer,
  );
  if (result.outcome !== "prepared")
    throw new Error("Synthetic source must prepare");
  return result.value;
}
function snapshot(
  prepared: PreparedSendingLaunch,
  external = id(90),
): SendingCampaignSnapshot {
  return {
    id: external,
    name: prepared.createInput.name,
    status: "draft",
    rawStatus: 0,
    mailboxEmails: [prepared.createInput.mailboxEmail],
    dailyLimit: prepared.createInput.day.totalDailyLimit,
    dailyMaxLeads: 30,
    evergreen: false,
    day: prepared.createInput.day,
    stopOnReply: true,
    openTracking: false,
    linkTracking: false,
    unsubscribeHeader: false,
    sequences: prepared.serialization.sequences,
  };
}
function barrier() {
  let open: () => void = () => {
    throw new Error("Uninitialized barrier");
  };
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

/** Synthetic durable-state model only. M9 must prove atomic SQL ownership,
 * uniqueness and mapping settlement; these maps are never a runtime adapter. */
async function harness(
  kind: "launch" | "join" = "launch",
  inbox = 6,
  scoped = false,
  initialSource = source(inbox),
) {
  const frozen = await prepare(initialSource, identity(kind, inbox));
  const intent = frozen.intent,
    events: string[] = [];
  let time = initialTime,
    externalId: string | null = null;
  let sourceValue = initialSource,
    mode: "perform" | "reconcile" = "perform",
    receipt: SendingControlReceipt | null = null;
  const fence: SendingControlFence = {
    ownerToken: id(20),
    ownerGeneration: 1,
    effectToken: id(21),
    effectGeneration: 1,
    acquiredAt: initialTime,
    expiresAt: initialTime + 60_000,
  };
  const launch: SendingLaunchStore = {
    load: vi.fn<SendingLaunchStore["load"]>(async ({ intent: requested }) => {
      events.push("load");
      return {
        outcome: "loaded",
        intent: requested,
        source: sourceValue,
        externalId,
      };
    }),
    recordSerialization: vi.fn<SendingLaunchStore["recordSerialization"]>(
      async ({ intent: requested, serialization }) => {
        events.push("serialise");
        return {
          outcome: "recorded",
          intent: requested,
          payloadSha256: serialization.payloadSha256,
        };
      },
    ),
  };
  const controls: SendingControlStore = {
    ...(scoped ? { admissionPolicy: "scoped_acceptance_v1" as const } : {}),
    admit: vi.fn<SendingControlStore["admit"]>(async () => {
      events.push("admit");
      return {
        outcome: "admitted",
        admissionId: id(200),
        validUntil: time + 10_000,
      };
    }),
    claim: vi.fn<SendingControlStore["claim"]>(async () => {
      events.push("claim");
      return receipt?.observation.resolution === "confirmed"
        ? { outcome: "completed", receipt }
        : { outcome: "claimed", intent, fence, mode };
    }),
    recheck: vi.fn<SendingControlStore["recheck"]>(async () => {
      events.push("recheck");
      return {
        outcome: "ready",
        intent,
        fence,
        checkedAt: time,
        validUntil: time + 20_000,
        headOrdinal: 1,
        desiredGeneration: 1,
        predecessorUnresolved: false,
        dayControl: null,
        configurationWindow: null,
      };
    }),
    settle: vi.fn<SendingControlStore["settle"]>(
      async ({ intent: requested, fence: claimed, observation }) => {
        events.push("settle");
        if (observation.externalId !== null)
          externalId = observation.externalId;
        mode = "reconcile";
        receipt = {
          intent: requested,
          fence: claimed,
          observation,
          projection:
            observation.resolution === "confirmed"
              ? "current"
              : "evidence_only",
        };
        return { outcome: "settled", receipt };
      },
    ),
    readSettlement: vi.fn<SendingControlStore["readSettlement"]>(
      async (request) => {
        events.push("read-settlement");
        return receipt !== null &&
          sameSendingControlIntent(receipt.intent, request.intent) &&
          sameSendingControlFence(receipt.fence, request.fence)
          ? { outcome: "settled", receipt }
          : { outcome: "unavailable" };
      },
    ),
  };
  const provider: Pick<
    SendingCampaignPort,
    | "createCampaign"
    | "updateCampaignSequence"
    | "readCampaign"
    | "listCampaigns"
  > = {
    createCampaign: vi.fn<SendingCampaignPort["createCampaign"]>(async () => {
      events.push("create");
      return { outcome: "accepted", value: snapshot(frozen) };
    }),
    updateCampaignSequence: vi.fn<
      SendingCampaignPort["updateCampaignSequence"]
    >(async () => {
      events.push("update");
      return { outcome: "accepted", value: snapshot(frozen) };
    }),
    readCampaign: vi.fn<SendingCampaignPort["readCampaign"]>(async () => {
      events.push("read");
      return { outcome: "accepted", value: snapshot(frozen) };
    }),
    listCampaigns: vi.fn<SendingCampaignPort["listCampaigns"]>(async () => {
      events.push("list");
      return {
        outcome: "accepted",
        value: {
          items: [snapshot(frozen)],
          nextCursor: null,
          pagination: "exhausted",
        },
      };
    }),
  };
  const recordReadbackMismatch = vi.fn();
  const clock = { now: () => new Date(time) };
  const ports = {
    launch,
    controls,
    provider,
    sanitizer,
    readbackTelemetry: { recordMismatch: recordReadbackMismatch },
  };
  return {
    frozen,
    intent,
    launch,
    controls,
    provider,
    recordReadbackMismatch,
    events,
    clock,
    ports,
    run: (priorUnknownSettlement: SendingControlFence | null = null) =>
      runSendingLaunch(
        ports,
        { intent, correlationId: id(30), priorUnknownSettlement },
        clock,
      ),
    external: (value: string | null) => {
      externalId = value;
    },
    source: (value: SendingLaunchSource) => {
      sourceValue = value;
    },
    reconcileOnly: () => {
      mode = "reconcile";
    },
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe("Launch and later-ready join preparation", () => {
  it.each(["launch", "join"] as const)(
    "%s preserves an approved blank first subject through create and readback",
    async (kind) => {
      const original = source();
      const h = await harness(kind, 6, false, {
        ...original,
        copy: {
          ...original.copy,
          steps: original.copy.steps.map((step) =>
            step.position === 1 ? { ...step, subject: "" } : step,
          ),
        },
      });
      expect(await h.run()).toMatchObject({
        outcome: "settled",
        resolution: "confirmed",
      });
      expect(h.launch.recordSerialization).toHaveBeenCalledOnce();
      expect(h.provider.createCampaign).toHaveBeenCalledExactlyOnceWith(
        h.frozen.createInput,
        expect.anything(),
      );
      expect(
        h.frozen.serialization.sequences[0].steps[0]?.variants[0].subject,
      ).toBe("");
    },
  );
  it.each(["launch", "join"] as const)(
    "%s serializes before one inactive create and readback",
    async (kind) => {
      const h = await harness(kind);
      expect(await h.run()).toEqual({
        outcome: "settled",
        requestId: h.intent.requestId,
        resolution: "confirmed",
        projection: "current",
        replayed: false,
      });
      expect(h.events).toEqual([
        "load",
        "serialise",
        "claim",
        "recheck",
        "create",
        "read",
        "settle",
      ]);
      expect(h.provider.createCampaign).toHaveBeenCalledExactlyOnceWith(
        h.frozen.createInput,
        expect.objectContaining({
          providerConnectionId: id(7),
          deadline: new Date(initialTime + 20_000),
        }),
      );
      expect(h.provider.listCampaigns).not.toHaveBeenCalled();
      expect(h.launch.recordSerialization).toHaveBeenCalledWith(
        expect.objectContaining({ serialization: h.frozen.serialization }),
      );
      expect(
        h.frozen.serialization.sequences[0].steps.map((step) => step.delay),
      ).toEqual([3, 0]);
      expect(
        h.frozen.serialization.sequences[0].steps[1]?.variants[0].subject,
      ).toBe("");
      expect(
        h.frozen.serialization.sequences[0].steps[0]?.variants[0].body.match(
          /Priya Nair/gu,
        ),
      ).toHaveLength(1);
      expect(await h.run()).toMatchObject({
        resolution: "confirmed",
        replayed: true,
      });
      expect(h.provider.createCampaign).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    "held",
    "missing",
    "lifecycle_unavailable",
    "review_required",
  ] as const)(
    "a protected %s refusal makes no serialization or provider call",
    async (reason) => {
      const h = await harness();
      vi.mocked(h.launch.load).mockResolvedValue({
        outcome: "blocked",
        reason,
      });
      expect(await h.run()).toEqual({ outcome: "blocked", reason });
      expect(h.launch.recordSerialization).not.toHaveBeenCalled();
      expect(h.controls.claim).not.toHaveBeenCalled();
      expect(h.provider.createCampaign).not.toHaveBeenCalled();
    },
  );
  it.each([null, 0, 60_000])(
    "preserves definite adapter rejection with retryAfterMs %s",
    async (retryAfterMs) => {
      const h = await harness();
      vi.mocked(h.provider.createCampaign).mockResolvedValue({
        outcome: "rejected",
        errorCode: "provider_http_429",
        kind: "rate_limited",
        retryable: true,
        retryAfterMs,
      });
      expect(await h.run()).toMatchObject({
        outcome: "settled",
        resolution: "rejected_retryable",
      });
      expect(h.provider.readCampaign).not.toHaveBeenCalled();
      expect(h.provider.listCampaigns).not.toHaveBeenCalled();
    },
  );
  it.each([-1, Infinity, "1000", undefined])(
    "retains ambiguity for malformed retryAfterMs %s",
    async (retryAfterMs) => {
      const h = await harness();
      vi.mocked(h.provider.createCampaign).mockResolvedValue({
        outcome: "rejected",
        errorCode: "invalid",
        kind: "invalid_request",
        retryable: false,
        retryAfterMs,
      } as never);
      vi.mocked(h.provider.listCampaigns).mockResolvedValue({
        outcome: "ambiguous",
        reasonCode: "unverified",
      });
      expect(await h.run()).toMatchObject({
        outcome: "settled",
        resolution: "ambiguous",
      });
    },
  );
  it("separate ready-mailbox join intent does not recreate a prepared mailbox", async () => {
    const first = await harness(),
      later = await harness("join", 16);
    expect(await first.run()).toMatchObject({ resolution: "confirmed" });
    vi.mocked(later.launch.load).mockResolvedValueOnce({
      outcome: "blocked",
      reason: "held",
    });
    expect(await later.run()).toEqual({ outcome: "blocked", reason: "held" });
    expect(await later.run()).toMatchObject({ resolution: "confirmed" });
    expect(first.provider.createCampaign).toHaveBeenCalledTimes(1);
    expect(later.provider.createCampaign).toHaveBeenCalledTimes(1);
    expect(later.frozen.createInput.name).not.toBe(
      first.frozen.createInput.name,
    );
  });
  it("one mailbox's provider failure cannot erase another mailbox's preparation", async () => {
    const first = await harness(),
      second = await harness("launch", 16);
    vi.mocked(second.provider.createCampaign).mockResolvedValue({
      outcome: "rejected",
      kind: "permanent",
      errorCode: "synthetic",
      retryable: false,
    });
    expect(await first.run()).toMatchObject({ resolution: "confirmed" });
    expect(await second.run()).toMatchObject({
      resolution: "rejected_permanently",
    });
    expect(await first.run()).toMatchObject({
      resolution: "confirmed",
      replayed: true,
    });
    expect(first.provider.createCampaign).toHaveBeenCalledTimes(1);
  });
  it("does not treat old initial schedule as today's activation permit", async () => {
    const h = await harness();
    const output = await h.run();
    expect(Object.keys(output).sort()).toEqual([
      "outcome",
      "projection",
      "replayed",
      "requestId",
      "resolution",
    ]);
    expect(JSON.stringify(output)).not.toMatch(
      /Priya|example|Senior|08:00|activate|allowance/u,
    );
    expect(Object.keys(h.ports.provider).sort()).toEqual([
      "createCampaign",
      "listCampaigns",
      "readCampaign",
      "updateCampaignSequence",
    ]);
  });
});

describe("immutable source and control association", () => {
  it.each([
    ["Company", { companyId: id(55) }],
    ["Role", { roleId: id(44) }],
    ["campaign", { campaignId: id(33) }],
    ["ordinal", { controlOrdinal: 2 }],
    ["generation", { desiredGeneration: 2 }],
    ["request", { requestId: id(100) }],
    ["connection", { providerConnectionId: id(77) }],
  ])("binds %s in the canonical hash", async (_name, change) => {
    expect(
      (await prepare(source(), { ...identity(), ...change })).intent
        .requestHash,
    ).not.toBe((await prepare()).intent.requestHash);
  });
  it.each([
    "mailbox",
    "day",
    "allowance",
    "version",
    "sender",
    "roleTitle",
    "copy",
    "providerLimits",
  ] as const)(
    "changed %s cannot reuse an immutable request",
    async (change) => {
      const h = await harness(),
        original = source();
      const changed: SendingLaunchSource =
        change === "mailbox"
          ? { ...original, mailboxEmail: "other@example.test" }
          : change === "day"
            ? { ...original, day: { ...original.day, policyDay: "2026-09-15" } }
            : change === "allowance"
              ? { ...original, day: { ...original.day, totalDailyLimit: 14 } }
              : {
                  ...original,
                  copy: {
                    ...original.copy,
                    ...(change === "version"
                      ? { versionId: id(110) }
                      : change === "sender"
                        ? {
                            sender: {
                              ...original.copy.sender,
                              firstName: "Other",
                            },
                          }
                        : change === "roleTitle"
                          ? { roleTitle: "Staff Engineer" }
                          : change === "providerLimits"
                            ? {
                                providerLimits: {
                                  bodyMaximumCharacters: 9_000,
                                  subjectMaximumCharacters: 150,
                                },
                              }
                            : {
                                steps: original.copy.steps.map((step) => ({
                                  ...step,
                                  subject:
                                    step.subject === null
                                      ? null
                                      : "Changed subject",
                                })),
                              }),
                  },
                };
      h.source(changed);
      expect(await h.run()).toEqual({
        outcome: "blocked",
        reason: "fingerprint_conflict",
      });
      expect(h.controls.claim).not.toHaveBeenCalled();
      expect(h.provider.createCampaign).not.toHaveBeenCalled();
    },
  );
  it("prepares a campaign with the 150-email provider capacity", async () => {
    const input = source();
    const result = await prepareSendingLaunchInput(
      {
        identity: identity(),
        source: { ...input, day: { ...input.day, totalDailyLimit: 150 } },
      },
      sanitizer,
    );
    expect(result).toMatchObject({
      outcome: "prepared",
      value: { createInput: { day: { totalDailyLimit: 150 } } },
    });
  });

  it("hashing canonicalizes object property order and freezes before digest yields", async () => {
    const input = source(),
      original = structuredClone(input);
    const promise = prepareSendingLaunchInput(
      {
        source: input,
        identity: Object.fromEntries(Object.entries(identity()).reverse()),
      },
      sanitizer,
    );
    Object.assign(input.day, { totalDailyLimit: 30 });
    Object.assign(input.copy.sender, { firstName: "Changed" });
    const prepared = await promise;
    expect(prepared).toEqual({
      outcome: "prepared",
      value: await prepare(original),
    });
    if (prepared.outcome !== "prepared") throw new Error("Expected prepared");
    expect(Object.isFrozen(prepared.value.createInput.day)).toBe(true);
    expect(Object.isFrozen(prepared.value.serialization.sourceSteps)).toBe(
      true,
    );
  });
  it.each([
    null,
    {},
    { identity: identity(), source: { ...source(), day: null } },
    { identity: identity(), source: { ...source(), mailboxEmail: "invalid" } },
    { identity: identity(), source: source(16) },
    { identity: { ...identity(), operation: "activate" }, source: source() },
    {
      identity: { ...identity(), requestHash: "a".repeat(64) },
      source: source(),
    },
    { identity: identity(), source: { ...source(), extra: "private" } },
    {
      identity: identity(),
      source: { ...source(), copy: { ...source().copy, steps: [null, null] } },
    },
  ])("refuses malformed or cross-mailbox preparation %#", async (input) => {
    expect(await prepareSendingLaunchInput(input, sanitizer)).toEqual({
      outcome: "unavailable",
    });
  });
  it.each([
    { totalDailyLimit: 0 },
    { totalDailyLimit: 151 },
    { totalDailyLimit: 1.2 },
    { policyDay: "2026-02-30" },
    { timezone: "Mars/Unknown" },
    { from: "16:00", to: "08:00" },
  ])("refuses malformed initial day %#", async (change) => {
    const input = source();
    expect(
      await prepareSendingLaunchInput(
        {
          identity: identity(),
          source: { ...input, day: { ...input.day, ...change } },
        },
        sanitizer,
      ),
    ).toEqual({ outcome: "unavailable" });
  });
  it("retains the serializer's named refusal without storing malformed copy", async () => {
    const h = await harness(),
      input = source();
    h.source({
      ...input,
      copy: {
        ...input.copy,
        steps: input.copy.steps.map((step) => ({
          ...step,
          body: "<script>private</script>",
        })),
      },
    });
    expect(await h.run()).toEqual({
      outcome: "copy_refused",
      code: "copy_refused",
      stepNumber: 1,
    });
    expect(h.launch.recordSerialization).not.toHaveBeenCalled();
  });
});

describe("uncertain create reconciliation", () => {
  it("reports only closed field labels for a readback diagnostic", async () => {
    const h = await harness();
    expect(
      inactiveCampaignReadbackMismatchFields(
        snapshot(h.frozen),
        id(90),
        h.frozen.createInput,
      ),
    ).toEqual([]);

    const mismatches = inactiveCampaignReadbackMismatchFields(
      {
        ...snapshot(h.frozen),
        name: "sensitive provider name",
        dailyLimit: 9,
        stopOnReply: false,
        sequences: null,
      },
      id(90),
      h.frozen.createInput,
    );
    expect(mismatches).toEqual([
      "name",
      "dailyLimit",
      "stopOnReply",
      "sequences",
    ]);
    expect(JSON.stringify(mismatches)).not.toMatch(
      /sensitive|provider name|example|hello/iu,
    );
    expect(
      inactiveCampaignReadbackMismatchFields(
        { ...snapshot(h.frozen), extra: true },
        id(90),
        h.frozen.createInput,
      ),
    ).toEqual(["shape"]);
  });

  it.each([
    ["id", { id: id(91) }],
    ["name", { name: "different" }],
    ["status", { status: "active" }],
    ["rawStatus", { rawStatus: 1 }],
    ["mailboxEmails", { mailboxEmails: [] }],
    ["dailyLimit", { dailyLimit: 9 }],
    ["dailyMaxLeads", { dailyMaxLeads: null }],
    ["evergreen", { evergreen: true }],
    ["evergreen", { evergreen: null }],
    ["day", { day: null }],
    ["stopOnReply", { stopOnReply: false }],
    ["openTracking", { openTracking: true }],
    ["linkTracking", { linkTracking: true }],
    ["unsubscribeHeader", { unsubscribeHeader: true }],
    ["sequences", { sequences: null }],
  ] as const)("reports the exact %s mismatch label", async (field, change) => {
    const h = await harness();
    expect(
      inactiveCampaignReadbackMismatchFields(
        { ...snapshot(h.frozen), ...change },
        id(90),
        h.frozen.createInput,
      ),
    ).toEqual([field]);
  });

  it("emits mismatch labels without provider values and preserves ambiguity", async () => {
    const h = await harness();
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "accepted",
      value: {
        ...snapshot(h.frozen),
        dailyLimit: 9,
        sequences: null,
      },
    });

    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.recordReadbackMismatch).toHaveBeenCalledExactlyOnceWith([
      "dailyLimit",
      "sequences",
    ]);
    expect(JSON.stringify(h.recordReadbackMismatch.mock.calls)).not.toMatch(
      /example|hello|priya|sensitive/iu,
    );
    expect(h.provider.updateCampaignSequence).not.toHaveBeenCalled();
  });

  it("reasserts the full safe switch set only for an otherwise exact draft, then confirms a fresh exact read", async () => {
    const h = await harness();
    vi.mocked(h.provider.readCampaign)
      .mockResolvedValueOnce({
        outcome: "accepted",
        value: {
          ...snapshot(h.frozen),
          evergreen: null,
          linkTracking: null,
          unsubscribeHeader: null,
        },
      })
      .mockResolvedValueOnce({
        outcome: "accepted",
        value: snapshot(h.frozen),
      });

    expect(await h.run()).toMatchObject({ resolution: "confirmed" });
    expect(h.provider.updateCampaignSequence).toHaveBeenCalledExactlyOnceWith(
      { campaignId: id(90), copy: h.frozen.createInput.copy },
      expect.any(Object),
    );
    expect(h.provider.readCampaign).toHaveBeenCalledTimes(2);
    expect(h.events).toEqual([
      "load",
      "serialise",
      "claim",
      "recheck",
      "create",
      "update",
      "settle",
    ]);
    expect(h.recordReadbackMismatch).toHaveBeenCalledExactlyOnceWith([
      "evergreen",
      "linkTracking",
      "unsubscribeHeader",
    ]);
    expect(h.provider).not.toHaveProperty("activateCampaign");
    expect(h.provider).not.toHaveProperty("addLeads");
  });

  it.each([
    { evergreen: null, linkTracking: null, unsubscribeHeader: null },
    { evergreen: true, linkTracking: false, unsubscribeHeader: false },
    { linkTracking: null, unsubscribeHeader: null },
    { linkTracking: true, unsubscribeHeader: true },
  ])(
    "keeps contrary or missing safe-switch readback ambiguous after reassertion: %j",
    async (switches) => {
      const h = await harness();
      vi.mocked(h.provider.readCampaign).mockResolvedValue({
        outcome: "accepted",
        value: { ...snapshot(h.frozen), ...switches },
      });

      expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
      expect(h.provider.updateCampaignSequence).toHaveBeenCalledTimes(1);
      expect(h.provider.readCampaign).toHaveBeenCalledTimes(2);
      expect(h.provider.createCampaign).toHaveBeenCalledTimes(1);
      expect(h.provider.listCampaigns).not.toHaveBeenCalled();
    },
  );

  it("does not patch when any non-switch operand also mismatches", async () => {
    const h = await harness();
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "accepted",
      value: {
        ...snapshot(h.frozen),
        status: "active",
        rawStatus: 1,
        linkTracking: null,
      },
    });

    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.updateCampaignSequence).not.toHaveBeenCalled();
    expect(h.provider.readCampaign).toHaveBeenCalledTimes(1);
  });

  it("preserves the original ambiguity when current readiness refuses draft repair", async () => {
    const h = await harness();
    h.reconcileOnly();
    vi.mocked(h.controls.recheck).mockResolvedValue({
      outcome: "blocked",
      reason: "held",
    });
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "accepted",
      value: { ...snapshot(h.frozen), linkTracking: null },
    });

    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.createCampaign).not.toHaveBeenCalled();
    expect(h.provider.updateCampaignSequence).not.toHaveBeenCalled();
    expect(h.controls.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        observation: expect.objectContaining({ resolution: "ambiguous" }),
      }),
    );
  });

  it.each([false, true])(
    "repairs an identified draft only after fresh authority (scoped=%s)",
    async (scoped) => {
      const h = await harness("launch", 6, scoped);
      h.reconcileOnly();
      vi.mocked(h.provider.readCampaign).mockResolvedValueOnce({
        outcome: "accepted",
        value: {
          ...snapshot(h.frozen),
          evergreen: null,
          linkTracking: null,
          unsubscribeHeader: null,
        },
      });
      expect(await h.run()).toMatchObject({ resolution: "confirmed" });
      expect(h.provider.createCampaign).not.toHaveBeenCalled();
      expect(h.provider.updateCampaignSequence).toHaveBeenCalledExactlyOnceWith(
        { campaignId: id(90), copy: h.frozen.createInput.copy },
        expect.objectContaining({
          deadline: new Date(initialTime + (scoped ? 10_000 : 20_000)),
        }),
      );
      expect(h.events).toEqual([
        "load",
        "serialise",
        "claim",
        "list",
        "recheck",
        ...(scoped ? ["admit"] : []),
        "update",
        "read",
        "settle",
      ]);
      expect(h.controls.admit).toHaveBeenCalledTimes(scoped ? 1 : 0);
    },
  );

  it.each([
    "authorization_revoked",
    "stale_control",
    "authorization_expired",
  ] as const)(
    "retains prior ambiguity when repair admission denies %s",
    async (reason) => {
      const h = await harness("launch", 6, true);
      h.reconcileOnly();
      vi.mocked(h.provider.readCampaign).mockResolvedValue({
        outcome: "accepted",
        value: { ...snapshot(h.frozen), evergreen: null },
      });
      vi.mocked(h.controls.admit).mockResolvedValue({
        outcome: "denied",
        reason,
      });
      expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
      expect(h.provider.createCampaign).not.toHaveBeenCalled();
      expect(h.provider.updateCampaignSequence).not.toHaveBeenCalled();
      expect(h.controls.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          observation: expect.objectContaining({ resolution: "ambiguous" }),
        }),
      );
    },
  );

  it("does not extend the recovery deadline while awaiting admission", async () => {
    const h = await harness("launch", 6, true);
    h.reconcileOnly();
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "accepted",
      value: { ...snapshot(h.frozen), evergreen: null },
    });
    vi.mocked(h.controls.admit).mockImplementation(async () => {
      h.advance(30_000);
      return {
        outcome: "admitted",
        admissionId: id(200),
        validUntil: initialTime + 60_000,
      };
    });
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.updateCampaignSequence).not.toHaveBeenCalled();
    expect(h.provider.createCampaign).not.toHaveBeenCalled();
  });

  it("keeps a lost corrective PATCH response ambiguous and recovers by readback without recreating", async () => {
    const h = await harness();
    h.reconcileOnly();
    vi.mocked(h.provider.readCampaign).mockResolvedValueOnce({
      outcome: "accepted",
      value: { ...snapshot(h.frozen), evergreen: null },
    });
    vi.mocked(h.provider.updateCampaignSequence).mockRejectedValueOnce(
      new Error("response lost"),
    );
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(await h.run()).toMatchObject({ resolution: "confirmed" });
    expect(h.provider.updateCampaignSequence).toHaveBeenCalledTimes(1);
    expect(h.controls.recheck).toHaveBeenCalledTimes(1);
    expect(h.provider.createCampaign).not.toHaveBeenCalled();
  });

  it("does not request repair authority when an inactive draft has different copy", async () => {
    const h = await harness("launch", 6, true);
    h.reconcileOnly();
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "accepted",
      value: { ...snapshot(h.frozen), evergreen: null, sequences: null },
    });
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.controls.recheck).not.toHaveBeenCalled();
    expect(h.controls.admit).not.toHaveBeenCalled();
    expect(h.provider.updateCampaignSequence).not.toHaveBeenCalled();
  });

  it("preserves ambiguity when the diagnostic sink fails", async () => {
    const h = await harness();
    h.recordReadbackMismatch.mockImplementation(() => {
      throw new Error("diagnostic unavailable");
    });
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "accepted",
      value: { ...snapshot(h.frozen), sequences: null },
    });

    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.recordReadbackMismatch).toHaveBeenCalledExactlyOnceWith([
      "sequences",
    ]);
  });

  it("preserves ambiguity when an async diagnostic sink rejects", async () => {
    const h = await harness();
    h.recordReadbackMismatch.mockRejectedValue(
      new Error("diagnostic unavailable"),
    );
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "accepted",
      value: { ...snapshot(h.frozen), sequences: null },
    });

    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.recordReadbackMismatch).toHaveBeenCalledExactlyOnceWith([
      "sequences",
    ]);
  });

  it("reconciliation-only recovery reads the provider without consulting mutable readiness or creating again", async () => {
    const h = await harness();
    h.reconcileOnly();
    vi.mocked(h.controls.recheck).mockResolvedValue({
      outcome: "blocked",
      reason: "held",
    });

    expect(await h.run()).toMatchObject({
      outcome: "settled",
      resolution: "confirmed",
    });
    expect(h.events).toEqual([
      "load",
      "serialise",
      "claim",
      "list",
      "read",
      "settle",
    ]);
    expect(h.controls.recheck).not.toHaveBeenCalled();
    expect(h.provider.createCampaign).not.toHaveBeenCalled();
    expect(h.provider.updateCampaignSequence).not.toHaveBeenCalled();
  });

  it("a lost create response requires unique full traversal then direct inactive ID read", async () => {
    const h = await harness();
    vi.mocked(h.provider.createCampaign).mockRejectedValue(
      new Error("sensitive provider response"),
    );
    expect(await h.run()).toMatchObject({ resolution: "confirmed" });
    expect(h.events).toEqual([
      "load",
      "serialise",
      "claim",
      "recheck",
      "list",
      "read",
      "settle",
    ]);
    expect(h.provider.readCampaign).toHaveBeenCalledWith(
      id(90),
      expect.any(Object),
    );
    expect(h.provider.createCampaign).toHaveBeenCalledTimes(1);
    expect(h.recordReadbackMismatch).not.toHaveBeenCalled();
  });
  it("known mapping cannot be recreated even if the control store wrongly returns perform", async () => {
    const h = await harness();
    h.external(id(90));
    expect(await h.run()).toMatchObject({ resolution: "confirmed" });
    expect(h.provider.createCampaign).not.toHaveBeenCalled();
    expect(h.provider.listCampaigns).not.toHaveBeenCalled();
    expect(h.provider.readCampaign).toHaveBeenCalledWith(
      id(90),
      expect.any(Object),
    );
  });
  it("known missing ID never falls back to name or recreates", async () => {
    const h = await harness();
    h.external(id(90));
    vi.mocked(h.provider.readCampaign).mockResolvedValue({
      outcome: "rejected",
      kind: "permanent",
      errorCode: "not_found",
      retryable: false,
    });
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.createCampaign).not.toHaveBeenCalled();
    expect(h.provider.listCampaigns).not.toHaveBeenCalled();
    expect(h.recordReadbackMismatch).not.toHaveBeenCalled();
  });
  it("zero matches cannot prove safe absence after possible dispatch", async () => {
    const h = await harness();
    h.reconcileOnly();
    vi.mocked(h.provider.listCampaigns).mockResolvedValue({
      outcome: "accepted",
      value: { items: [], nextCursor: null, pagination: "exhausted" },
    });
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.createCampaign).not.toHaveBeenCalled();
    expect(h.provider.readCampaign).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    "duplicate exact names remain ambiguous across pages=%s",
    async (acrossPages) => {
      const h = await harness();
      h.reconcileOnly();
      vi.mocked(h.provider.listCampaigns).mockResolvedValueOnce({
        outcome: "accepted",
        value: {
          items: acrossPages
            ? [snapshot(h.frozen)]
            : [snapshot(h.frozen), snapshot(h.frozen, id(91))],
          nextCursor: acrossPages ? "next" : null,
          pagination: acrossPages ? "more" : "exhausted",
        },
      });
      if (acrossPages)
        vi.mocked(h.provider.listCampaigns).mockResolvedValueOnce({
          outcome: "accepted",
          value: {
            items: [snapshot(h.frozen, id(91))],
            nextCursor: null,
            pagination: "exhausted",
          },
        });
      expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
      expect(h.provider.readCampaign).not.toHaveBeenCalled();
      expect(h.provider.createCampaign).not.toHaveBeenCalled();
    },
  );
  it("ignores fuzzy-name matches and preserves opaque cursor bytes", async () => {
    const h = await harness();
    h.reconcileOnly();
    vi.mocked(h.provider.listCampaigns).mockResolvedValueOnce({
      outcome: "accepted",
      value: {
        items: [
          {
            ...snapshot(h.frozen, id(91)),
            name: h.frozen.createInput.name + "-other",
          },
        ],
        nextCursor: "2026-09-14T12:31:04.003Z",
        pagination: "more",
      },
    });
    expect(await h.run()).toMatchObject({ resolution: "confirmed" });
    expect(h.provider.listCampaigns).toHaveBeenNthCalledWith(
      2,
      {
        name: h.frozen.createInput.name,
        cursor: "2026-09-14T12:31:04.003Z",
        previousCursors: ["2026-09-14T12:31:04.003Z"],
        limit: 100,
      },
      expect.any(Object),
    );
  });
  it.each([
    { id: id(91) },
    { name: "different" },
    { status: "active", rawStatus: 1 },
    { status: "paused", rawStatus: 2 },
    { status: "unknown", rawStatus: 100 },
    { mailboxEmails: [] },
    { mailboxEmails: ["other@example.test"] },
    { mailboxEmails: ["priya@example.test", "other@example.test"] },
    { stopOnReply: null },
    { stopOnReply: false },
    { openTracking: true },
    { linkTracking: true },
    { unsubscribeHeader: true },
    { dailyLimit: 9 },
    { dailyMaxLeads: null },
    { day: null },
    { sequences: null },
  ])(
    "direct-ID incomplete or mismatched readback stays ambiguous %#",
    async (change) => {
      const h = await harness();
      vi.mocked(h.provider.readCampaign).mockResolvedValue({
        outcome: "accepted",
        value: { ...snapshot(h.frozen), ...change } as SendingCampaignSnapshot,
      });
      expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
      expect(h.provider.listCampaigns).not.toHaveBeenCalled();
      expect(h.controls.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          observation: {
            resolution: "ambiguous",
            externalId: id(90),
            reason: "readback_unknown",
          },
        }),
      );
    },
  );
  it("accepted identity survives unavailable readback and later retry uses that ID only", async () => {
    const h = await harness();
    vi.mocked(h.provider.readCampaign).mockRejectedValueOnce(
      new Error("private"),
    );
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(await h.run()).toMatchObject({ resolution: "confirmed" });
    expect(h.provider.createCampaign).toHaveBeenCalledTimes(1);
    expect(h.provider.listCampaigns).not.toHaveBeenCalled();
  });
  it("accepted ID with incomplete create fields still uses exact direct read", async () => {
    const h = await harness();
    vi.mocked(h.provider.createCampaign).mockResolvedValue({
      outcome: "accepted",
      value: { ...snapshot(h.frozen), sequences: null },
    });
    expect(await h.run()).toMatchObject({ resolution: "confirmed" });
    expect(h.provider.listCampaigns).not.toHaveBeenCalled();
  });
  it.each([
    { items: [], pagination: "more", nextCursor: null },
    { items: [], pagination: "exhausted", nextCursor: "next" },
    { items: [null], pagination: "exhausted", nextCursor: null },
    { items: [], pagination: "more", nextCursor: "x".repeat(2049) },
  ])("malformed page cannot establish unique identity %#", async (page) => {
    const h = await harness();
    h.reconcileOnly();
    vi.mocked(h.provider.listCampaigns).mockResolvedValue({
      outcome: "accepted",
      value: page,
    } as never);
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.readCampaign).not.toHaveBeenCalled();
  });
  it("cyclic cursors stop without looping or accepting a partial match", async () => {
    const h = await harness();
    h.reconcileOnly();
    vi.mocked(h.provider.listCampaigns).mockResolvedValue({
      outcome: "accepted",
      value: { items: [], pagination: "more", nextCursor: "same" },
    });
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.listCampaigns).toHaveBeenCalledTimes(2);
  });
  it("ten-page limit is an unresolved bound, not absence or uniqueness proof", async () => {
    const h = await harness();
    h.reconcileOnly();
    let page = 0;
    vi.mocked(h.provider.listCampaigns).mockImplementation(async () => ({
      outcome: "accepted",
      value: { items: [], pagination: "more", nextCursor: `cursor-${page++}` },
    }));
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.listCampaigns).toHaveBeenCalledTimes(10);
    expect(h.provider.readCampaign).not.toHaveBeenCalled();
  });
  it("no next page or direct read starts after the shared deadline", async () => {
    const h = await harness();
    h.reconcileOnly();
    vi.mocked(h.provider.listCampaigns).mockImplementation(async () => {
      h.advance(31_000);
      return {
        outcome: "accepted",
        value: {
          items: [snapshot(h.frozen)],
          pagination: "exhausted",
          nextCursor: null,
        },
      };
    });
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.listCampaigns).toHaveBeenCalledTimes(1);
    expect(h.provider.readCampaign).not.toHaveBeenCalled();
  });
  it("a provider cannot extend the original deadline by mutating its context Date", async () => {
    const h = await harness();
    vi.mocked(h.provider.createCampaign).mockImplementation(
      async (_input, context) => {
        context.deadline.setTime(initialTime + 3_600_000);
        return { outcome: "accepted", value: snapshot(h.frozen) };
      },
    );
    vi.mocked(h.provider.readCampaign).mockImplementation(
      async (_id, context) => {
        expect(context.deadline.valueOf()).toBe(initialTime + 20_000);
        context.deadline.setTime(initialTime + 3_600_000);
        h.advance(21_000);
        return { outcome: "accepted", value: snapshot(h.frozen) };
      },
    );
    expect(await h.run()).toMatchObject({ resolution: "ambiguous" });
    expect(h.provider.readCampaign).toHaveBeenCalledTimes(1);
  });
});

describe("durable boundaries and safe retry continuations", () => {
  it.each(["load", "recordSerialization"] as const)(
    "unknown %s does not start a create",
    async (operation) => {
      const h = await harness();
      vi.mocked(h.launch[operation]).mockRejectedValue(
        new Error("private persistence detail"),
      );
      expect(await h.run()).toEqual({ outcome: "unavailable" });
      expect(h.controls.claim).not.toHaveBeenCalled();
      expect(h.provider.createCampaign).not.toHaveBeenCalled();
    },
  );
  it("wrong serialization acknowledgment cannot admit HTTP", async () => {
    const h = await harness();
    vi.mocked(h.launch.recordSerialization).mockResolvedValue({
      outcome: "recorded",
      intent: h.intent,
      payloadSha256: "a".repeat(64),
    });
    expect(await h.run()).toEqual({ outcome: "unavailable" });
    expect(h.controls.claim).not.toHaveBeenCalled();
  });
  it.each(["load", "recordSerialization"] as const)(
    "cross-Role %s association refuses before HTTP",
    async (operation) => {
      const h = await harness();
      const other = { ...h.intent, roleId: id(99) };
      if (operation === "load")
        vi.mocked(h.launch.load).mockResolvedValue({
          outcome: "loaded",
          intent: other,
          source: source(),
          externalId: null,
        });
      else
        vi.mocked(h.launch.recordSerialization).mockResolvedValue({
          outcome: "recorded",
          intent: other,
          payloadSha256: h.frozen.serialization.payloadSha256,
        });
      expect(await h.run()).toEqual({ outcome: "unavailable" });
      expect(h.controls.claim).not.toHaveBeenCalled();
      expect(h.provider.createCampaign).not.toHaveBeenCalled();
    },
  );
  it("a superseded control records evidence without claiming a current preparation", async () => {
    const h = await harness();
    vi.mocked(h.controls.settle).mockImplementation(
      async ({ intent, fence, observation }) => ({
        outcome: "settled",
        receipt: { intent, fence, observation, projection: "evidence_only" },
      }),
    );
    expect(await h.run()).toMatchObject({
      resolution: "confirmed",
      projection: "evidence_only",
    });
  });
  it("an intervening pause wins after serialization but before create", async () => {
    const h = await harness(),
      entered = barrier(),
      release = barrier();
    vi.mocked(h.launch.recordSerialization).mockImplementation(
      async (input) => {
        entered.open();
        await release.wait;
        return {
          outcome: "recorded",
          intent: input.intent,
          payloadSha256: input.serialization.payloadSha256,
        };
      },
    );
    const pending = h.run();
    await entered.wait;
    vi.mocked(h.controls.recheck).mockResolvedValue({
      outcome: "blocked",
      reason: "held",
    });
    release.open();
    expect(await pending).toEqual({ outcome: "blocked", reason: "held" });
    expect(h.provider.createCampaign).not.toHaveBeenCalled();
  });
  it("known settlement continuation survives authorization changes using only the returned handle", async () => {
    const h = await harness();
    const settle = vi.mocked(h.controls.settle).getMockImplementation();
    if (settle === undefined) throw new Error("Expected synthetic settlement");
    vi.mocked(h.controls.settle).mockImplementationOnce(async (input) => {
      await settle(input);
      throw new Error("lost commit response");
    });
    vi.mocked(h.controls.readSettlement).mockResolvedValueOnce({
      outcome: "unavailable",
    });
    const first = await h.run();
    if (first.outcome !== "settlement_unknown")
      throw new Error("Expected public continuation");
    vi.mocked(h.launch.load).mockResolvedValue({
      outcome: "blocked",
      reason: "review_required",
    });
    h.events.length = 0;
    expect(await h.run(first.settlementFence)).toMatchObject({
      resolution: "confirmed",
      replayed: true,
    });
    expect(h.events).toEqual(["read-settlement"]);
    expect(h.provider.createCampaign).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(first)).not.toMatch(/priya|example|Senior/u);
  });
  it("unavailable settlement read remains unknown without payload loading", async () => {
    const h = await harness();
    vi.mocked(h.controls.settle).mockRejectedValue(new Error("unknown"));
    vi.mocked(h.controls.readSettlement).mockResolvedValue({
      outcome: "unavailable",
    });
    const first = await h.run();
    if (first.outcome !== "settlement_unknown")
      throw new Error("Expected public continuation");
    h.events.length = 0;
    expect(await h.run(first.settlementFence)).toEqual(first);
    expect(h.events).toEqual([]);
    expect(h.provider.createCampaign).toHaveBeenCalledTimes(1);
  });
  it.each([
    null,
    {},
    { intent: null, correlationId: id(30), priorUnknownSettlement: null },
  ])("malformed request is unavailable %#", async (input) => {
    const h = await harness();
    expect(await runSendingLaunch(h.ports, input, h.clock)).toEqual({
      outcome: "unavailable",
    });
    expect(h.launch.load).not.toHaveBeenCalled();
  });
});

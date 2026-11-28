import { describe, expect, it, vi } from "vitest";
import {
  processLinkedInControlExecutions,
  type HeyReachCampaignLeadFact,
  type HeyReachCampaignLeadPage,
  type LinkedInControlExecutionClaim,
  type LinkedInControlSpecificationInputs,
} from "@provena/application";
import {
  FakeHeyReachDelivery,
  FakeLinkedInRemoteControlStore,
} from "../src/index.ts";

const ids = Array.from(
  { length: 8 },
  (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
);
const profileUrl = "https://www.linkedin.com/in/synthetic-candidate/";
const memberId = "ACoSyntheticMember";
const inputs: LinkedInControlSpecificationInputs = {
  stage: "invite",
  campaignName: "campaign",
  providerListId: "111",
  externalReference: ids[0]!,
  connectionNote: "Hi {first_name}, {sender_first_name} from {company_name}.",
  recruitingMessage: "Our {role_title} role.",
  senderFirstName: "Synthetic",
  senderTitle: "Manager",
  roleTitle: "Engineer",
  companyName: "Example",
};
function claim(
  overrides: Partial<LinkedInControlExecutionClaim> = {},
): LinkedInControlExecutionClaim {
  return {
    executionId: ids[0]!,
    claimToken: ids[1]!,
    claimGeneration: 1,
    operation: "stop_lead",
    companyId: ids[2]!,
    roleId: ids[3]!,
    stageId: ids[4]!,
    participationId: ids[5]!,
    providerCampaignId: "222",
    providerAccountId: "456",
    workspaceId: "123",
    profileUrl,
    providerMemberId: memberId,
    attempts: 0,
    ...overrides,
  };
}
const acknowledged = {
  outcome: "acknowledged" as const,
  campaignId: "222",
  importCounts: null,
  contactProof: false as const,
  cancellationProof: false as const,
};
function lead(
  campaignStatus: HeyReachCampaignLeadFact["campaignStatus"],
  member = memberId,
): HeyReachCampaignLeadFact {
  return {
    campaignLeadId: "999",
    memberId: member,
    senderAccountId: "456",
    profileUrl,
    campaignStatus,
    connectionStatus: "None",
    messageStatus: "None",
    lastActionAt: null,
  };
}
function campaign(
  status: "DRAFT" | "SCHEDULED" | "IN_PROGRESS" | "PAUSED" | "FINISHED",
) {
  return {
    outcome: "observed" as const,
    campaignId: "222",
    status,
    settingsVerification: "matched" as const,
    scheduleVerification: "matched" as const,
    contactProof: false as const,
    cancellationProof: false as const,
  };
}
const pauseClaim = () =>
  claim({
    operation: "pause_campaign",
    participationId: null,
    profileUrl: null,
    providerMemberId: null,
  });
function page(
  matches: readonly HeyReachCampaignLeadFact[],
  nextOffset: number | null,
): HeyReachCampaignLeadPage {
  return {
    outcome: "observed",
    matches,
    reportedTotalCount: 1000,
    nextOffset,
    absenceProof: false,
    pendingCoverage: "incomplete_by_provider_contract",
  };
}
function setup(claims: LinkedInControlExecutionClaim[] = [claim()]) {
  const store = new FakeLinkedInRemoteControlStore();
  store.claims = claims;
  for (const item of claims) store.specifications.set(item.executionId, inputs);
  const provider = new FakeHeyReachDelivery();
  const run = (now: () => Date = () => new Date("2026-11-22T12:00:00Z")) =>
    processLinkedInControlExecutions(
      { store, provider, workspaceId: "123" },
      { limit: 10, claimToken: ids[7]!, correlationId: ids[6]! },
      { now, deadline: new Date("2026-11-22T12:03:00Z") },
    );
  const results = () =>
    store.calls
      .filter((call) => call.operation === "result")
      .map((c) => c.result);
  const operations = () =>
    provider.requests.map((request) => request.operation);
  return { store, provider, run, results, operations };
}

describe("LinkedIn remote negative-control processor", () => {
  it("marks dispatching before stopLead, records acknowledgement, then reads the lead back", async () => {
    const s = setup();
    s.provider.scriptedMutationResults.push(acknowledged);
    s.provider.scriptedCampaignLeadPageResults.push(
      page([lead("Paused")], null),
    );
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [{ executionId: ids[0], outcome: "observed_paused" }],
    });
    expect(s.store.lastClaimCommand).toEqual({
      limit: 10,
      claimToken: ids[7],
      leaseSeconds: 300,
    });
    expect(s.store.calls.map((c) => c.operation)).toEqual([
      "claim",
      "specification",
      "dispatching",
      "result",
      "result",
    ]);
    expect(s.operations()).toEqual(["stopLead", "readCampaignLeadPage"]);
    expect(s.provider.requests[0]?.input).toEqual(
      expect.objectContaining({
        campaignId: "222",
        profileUrl,
        memberId,
        specification: expect.objectContaining({
          workspaceId: "123",
          listId: "111",
          senderAccountId: "456",
          providerText: "Hi {FIRST_NAME}, Synthetic from Example.",
        }),
      }),
    );
    expect(s.results()).toEqual([
      { kind: "acknowledged" },
      {
        kind: "readback",
        campaignStatus: null,
        leadStatus: "Paused",
        providerMemberId: memberId,
      },
    ]);
  });

  it("never treats acknowledgement or PAUSED as cancellation and records contradictions", async () => {
    const s = setup();
    s.provider.scriptedMutationResults.push(acknowledged);
    s.provider.scriptedCampaignLeadPageResults.push(
      page([lead("InSequence")], null),
    );
    expect((await s.run()).outcome).toBe("processed");
    expect(s.results().at(-1)).toEqual(
      expect.objectContaining({ kind: "readback", leadStatus: "InSequence" }),
    );
    const pause = setup([
      claim({
        operation: "pause_campaign",
        participationId: null,
        profileUrl: null,
        providerMemberId: null,
      }),
    ]);
    pause.provider.scriptedMutationResults.push(acknowledged);
    pause.provider.scriptedCampaignResults.push(campaign("IN_PROGRESS"), {
      outcome: "observed",
      campaignId: "222",
      status: "PAUSED",
      settingsVerification: "matched",
      scheduleVerification: "matched",
      contactProof: false,
      cancellationProof: false,
    });
    const result = await pause.run();
    expect(pause.operations()).toEqual([
      "readCampaign",
      "pauseCampaign",
      "readCampaign",
    ]);
    expect(pause.results()).toEqual([
      { kind: "acknowledged" },
      {
        kind: "readback",
        campaignStatus: "PAUSED",
        leadStatus: null,
        providerMemberId: null,
      },
    ]);
    // observed_paused is a readback fact; nothing reports quiescence.
    expect(JSON.stringify(result)).not.toMatch(/cancel|quiescent/u);
  });

  it("records a pause of a DRAFT campaign inactive without asking HeyReach to pause it", async () => {
    // HeyReach refuses Pause on a draft, and a draft sends nothing.
    const s = setup([pauseClaim()]);
    s.provider.scriptedCampaignResults.push(campaign("DRAFT"));
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [{ executionId: ids[0], outcome: "observed_inactive" }],
    });
    expect(s.operations()).toEqual(["readCampaign"]);
    expect(s.store.calls.map((c) => c.operation)).toEqual([
      "claim",
      "specification",
      "draft",
    ]);
    expect(s.results()).toEqual([]);
  });

  it("pauses at HeyReach when a Start for the draft may have been sent", async () => {
    const s = setup([pauseClaim()]);
    s.store.startPossible.add(ids[0]!);
    s.provider.scriptedMutationResults.push(acknowledged);
    s.provider.scriptedCampaignResults.push(
      campaign("DRAFT"),
      campaign("PAUSED"),
    );
    await s.run();
    expect(s.operations()).toEqual([
      "readCampaign",
      "pauseCampaign",
      "readCampaign",
    ]);
    expect(s.store.calls.map((c) => c.operation)).toContain("dispatching");
    expect(s.results().at(-1)).toEqual(
      expect.objectContaining({ kind: "readback", campaignStatus: "PAUSED" }),
    );
  });

  it("resolves a null member id by a bounded scan before dispatch", async () => {
    const s = setup([claim({ providerMemberId: null })]);
    s.provider.scriptedCampaignLeadPageResults.push(
      page([], 100),
      page([lead("InSequence", "ACoResolved")], null),
      page([lead("Paused", "ACoResolved")], null),
    );
    s.provider.scriptedMutationResults.push(acknowledged);
    await s.run();
    expect(s.operations()).toEqual([
      "readCampaignLeadPage",
      "readCampaignLeadPage",
      "stopLead",
      "readCampaignLeadPage",
    ]);
    expect(s.provider.requests[1]?.input).toEqual(
      expect.objectContaining({ offset: 100, limit: 100 }),
    );
    expect(s.provider.requests[2]?.input).toEqual(
      expect.objectContaining({ memberId: "ACoResolved" }),
    );
  });

  it("records member_unresolved, never absence, after five unmatched pages and does not dispatch", async () => {
    const s = setup([claim({ providerMemberId: null })]);
    for (let i = 1; i <= 6; i += 1)
      s.provider.scriptedCampaignLeadPageResults.push(page([], i * 100));
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [{ executionId: ids[0], outcome: "unknown" }],
    });
    expect(s.operations()).toEqual(Array(5).fill("readCampaignLeadPage"));
    expect(s.results()).toEqual([
      { kind: "unknown", reason: "member_unresolved" },
    ]);
    expect(s.store.calls.some((c) => c.operation === "dispatching")).toBe(
      false,
    );
  });

  it("records spec_unbuildable without any provider call when copy cannot render", async () => {
    const s = setup();
    s.store.specifications.set(ids[0]!, {
      ...inputs,
      senderFirstName: null,
    });
    expect((await s.run()).outcome).toBe("processed");
    expect(s.results()).toEqual([
      { kind: "operator_required", reason: "spec_unbuildable" },
    ]);
    expect(s.provider.requests).toEqual([]);
    const missingList = setup();
    missingList.store.specifications.set(ids[0]!, {
      ...inputs,
      providerListId: null,
    });
    await missingList.run();
    expect(missingList.results()).toEqual([
      { kind: "operator_required", reason: "spec_unbuildable" },
    ]);
    expect(missingList.provider.requests).toEqual([]);
  });

  it("maps ambiguous, retryable, unauthorized and definite rejections", async () => {
    const cases = [
      [
        { outcome: "ambiguous", reasonCode: "x" },
        { kind: "unknown", reason: "mutation_unresolved" },
      ],
      [
        {
          outcome: "rejected",
          errorCode: "heyreach_delivery_request_rejected",
          kind: "rate_limited",
          retryable: true,
        },
        { kind: "retryable", errorCode: "provider_rate_limited" },
      ],
      [
        {
          outcome: "rejected",
          errorCode: "heyreach_delivery_request_rejected",
          kind: "unauthorized",
          retryable: false,
        },
        { kind: "retryable", errorCode: "unauthorized" },
      ],
      [
        {
          outcome: "rejected",
          errorCode: "heyreach_delivery_request_rejected",
          kind: "invalid_request",
          retryable: false,
        },
        { kind: "operator_required", reason: "provider_rejected" },
      ],
      [
        {
          outcome: "rejected",
          errorCode: "heyreach_delivery_input_invalid",
          kind: "invalid_request",
          retryable: false,
        },
        { kind: "operator_required", reason: "spec_unbuildable" },
      ],
    ] as const;
    for (const [mutation, expected] of cases) {
      const s = setup();
      s.provider.scriptedMutationResults.push(mutation);
      s.provider.scriptedCampaignLeadPageResults.push(page([], null));
      await s.run();
      expect(s.results()[0]).toEqual(expected);
      if (expected.kind === "unknown") {
        // Unresolved mutations still get readback; an invisible lead is unknown.
        expect(s.results()[1]).toEqual({
          kind: "unknown",
          reason: "lead_not_visible",
        });
      } else {
        expect(s.results()).toHaveLength(1);
        expect(s.operations()).toEqual(["stopLead"]);
      }
    }
  });

  it("records read failures as unknown and scope mismatches by reason", async () => {
    const s = setup([
      claim({
        operation: "pause_campaign",
        participationId: null,
        profileUrl: null,
        providerMemberId: null,
      }),
    ]);
    s.provider.scriptedMutationResults.push(acknowledged);
    s.provider.scriptedCampaignResults.push(
      // An unreadable campaign before the call is paused at HeyReach as before.
      { outcome: "unavailable", errorCode: "rate_limited" },
      { outcome: "unavailable", errorCode: "scope_mismatch" },
    );
    await s.run();
    expect(s.operations()).toEqual([
      "readCampaign",
      "pauseCampaign",
      "readCampaign",
    ]);
    expect(s.results().at(-1)).toEqual({
      kind: "unknown",
      reason: "scope_mismatch",
    });
    const read = setup();
    read.provider.scriptedMutationResults.push(acknowledged);
    read.provider.scriptedCampaignLeadPageResults.push({
      outcome: "unavailable",
      errorCode: "rate_limited",
    });
    await read.run();
    expect(read.results().at(-1)).toEqual({
      kind: "unknown",
      reason: "read_unavailable",
    });
    const missing = setup();
    missing.provider.scriptedMutationResults.push(acknowledged);
    missing.provider.scriptedCampaignLeadPageResults.push({
      outcome: "unavailable",
      errorCode: "not_found",
    });
    await missing.run();
    expect(missing.results().at(-1)).toEqual({
      kind: "operator_required",
      reason: "provider_not_found",
    });
    const other = setup();
    other.provider.scriptedMutationResults.push(acknowledged);
    other.provider.scriptedCampaignLeadPageResults.push(
      page([lead("Paused", "ACoSomeoneElse")], null),
    );
    await other.run();
    expect(other.results().at(-1)).toEqual({
      kind: "unknown",
      reason: "scope_mismatch",
    });
  });

  it("stops without dispatch when the fence is lost and defers past the deadline", async () => {
    const s = setup();
    s.store.staleAt.set(ids[0]!, "dispatching");
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [{ executionId: ids[0], outcome: "stale" }],
    });
    expect(s.provider.requests).toEqual([]);
    const late = setup();
    expect(await late.run(() => new Date("2026-11-22T12:05:00Z"))).toEqual({
      outcome: "processed",
      executions: [{ executionId: ids[0], outcome: "deferred" }],
    });
    expect(late.store.calls.map((c) => c.operation)).toEqual(["claim"]);
  });

  it("refuses a foreign workspace and passes through claim refusals", async () => {
    const s = setup([claim({ workspaceId: "999" })]);
    await s.run();
    expect(s.results()).toEqual([
      { kind: "retryable", errorCode: "workspace_unavailable" },
    ]);
    expect(s.provider.requests).toEqual([]);
    const incomplete = setup();
    incomplete.store.claimOutcome = "incomplete";
    expect(await incomplete.run()).toEqual({ outcome: "incomplete" });
  });

  it("uses only negative-control and read methods and keeps output free of personal data", async () => {
    const s = setup(
      Array.from({ length: 12 }, (_, i) =>
        claim({
          executionId: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`,
        }),
      ),
    );
    s.provider.mutationResult = acknowledged;
    s.provider.campaignLeadPageResult = page([lead("Paused")], null);
    const result = await s.run();
    expect(result.outcome === "processed" && result.executions).toHaveLength(
      10,
    );
    expect(new Set(s.operations())).toEqual(
      new Set(["stopLead", "readCampaignLeadPage"]),
    );
    const serialized = JSON.stringify(result);
    for (const forbidden of [
      profileUrl,
      memberId,
      "Synthetic",
      "Example",
      "Hi ",
    ])
      expect(serialized).not.toContain(forbidden);
  });

  it("isolates a poison specification so later healthy claims are still processed", async () => {
    const poison = claim({ executionId: ids[1]! });
    const healthy = claim({ executionId: ids[2]! });
    const s = setup([poison, healthy]);
    const malformed = { ...inputs };
    Object.defineProperty(malformed, "connectionNote", {
      enumerable: true,
      get() {
        throw new Error("spec_parse_failed");
      },
    });
    s.store.specifications.set(ids[1]!, malformed);
    s.provider.mutationResult = acknowledged;
    s.provider.campaignLeadPageResult = page([lead("Paused")], null);
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [
        { executionId: ids[1], outcome: "operator_required" },
        { executionId: ids[2], outcome: "observed_paused" },
      ],
    });
    expect(
      s.store.calls
        .filter((c) => c.executionId === ids[1] && c.operation === "result")
        .map((c) => c.result),
    ).toEqual([{ kind: "operator_required", reason: "spec_unbuildable" }]);
    expect(s.operations()).toEqual(["stopLead", "readCampaignLeadPage"]);
  });

  it("aborts on a transient specification store failure so a later claim still completes", async () => {
    const transient = claim({ executionId: ids[1]! });
    const healthy = claim({ executionId: ids[2]! });
    const s = setup([transient, healthy]);
    const load = s.store.loadLinkedInControlSpecification.bind(s.store);
    vi.spyOn(s.store, "loadLinkedInControlSpecification").mockImplementation(
      async (fence) => {
        if (
          fence.executionId === ids[1] &&
          s.store.lastClaimCommand?.claimToken === ids[7]
        )
          throw new Error("connection reset");
        return load(fence);
      },
    );
    s.provider.mutationResult = acknowledged;
    s.provider.campaignLeadPageResult = page([lead("Paused")], null);
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [
        { executionId: ids[1], outcome: "aborted" },
        { executionId: ids[2], outcome: "observed_paused" },
      ],
    });
    expect(
      s.store.calls.filter(
        (c) => c.executionId === ids[1] && c.operation === "result",
      ),
    ).toEqual([]);
    // After lease expiry the same execution is re-claimed under a new token.
    s.store.claims = [transient];
    expect(
      await processLinkedInControlExecutions(
        { store: s.store, provider: s.provider, workspaceId: "123" },
        { limit: 10, claimToken: ids[6]!, correlationId: ids[6]! },
        {
          now: () => new Date("2026-11-22T12:06:00Z"),
          deadline: new Date("2026-11-22T12:09:00Z"),
        },
      ),
    ).toEqual({
      outcome: "processed",
      executions: [{ executionId: ids[1], outcome: "observed_paused" }],
    });
  });

  it("never records a throw after the dispatch mark as not sent and continues with peers", async () => {
    const thrown = claim({ executionId: ids[1]! });
    const healthy = claim({ executionId: ids[2]! });
    const s = setup([thrown, healthy]);
    s.provider.mutationResult = acknowledged;
    s.provider.campaignLeadPageResult = page([lead("Paused")], null);
    const stop = s.provider.stopLead.bind(s.provider);
    vi.spyOn(s.provider, "stopLead").mockImplementationOnce(
      async (input, context) => {
        await stop(input, context);
        throw new Error("socket closed");
      },
    );
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [
        { executionId: ids[1], outcome: "aborted" },
        { executionId: ids[2], outcome: "observed_paused" },
      ],
    });
    expect(
      s.store.calls.filter(
        (c) => c.executionId === ids[1] && c.operation === "result",
      ),
    ).toEqual([]);
    expect(s.operations()).toEqual([
      "stopLead",
      "stopLead",
      "readCampaignLeadPage",
    ]);
  });

  it("aborts without a record when a pre-dispatch provider read throws", async () => {
    const s = setup([claim({ providerMemberId: null })]);
    vi.spyOn(s.provider, "readCampaignLeadPage").mockRejectedValue(
      new Error("boom"),
    );
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [{ executionId: ids[0], outcome: "aborted" }],
    });
    expect(s.results()).toEqual([]);
    expect(s.store.calls.some((c) => c.operation === "dispatching")).toBe(
      false,
    );
  });

  it("reports an inactive readback as observed_inactive, not a contradiction", async () => {
    const s = setup();
    s.provider.scriptedMutationResults.push(acknowledged);
    s.provider.scriptedCampaignLeadPageResults.push(
      page([lead("Finished")], null),
    );
    expect(await s.run()).toEqual({
      outcome: "processed",
      executions: [{ executionId: ids[0], outcome: "observed_inactive" }],
    });
  });
});

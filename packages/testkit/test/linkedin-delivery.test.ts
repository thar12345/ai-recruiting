import { describe, expect, it } from "vitest";
import {
  linkedInDeliveryLeaseSeconds,
  linkedInDeliveryObservationLeaseSeconds,
  observeLinkedInDelivery,
  processLinkedInDeliverySlots,
  type HeyReachCampaignLeadFact,
  type HeyReachCampaignLeadPage,
  type HeyReachCampaignObservation,
  type LinkedInControlSpecificationInputs,
  type LinkedInDeliveryDispatchClaim,
  type LinkedInDeliveryObservationClaim,
  type LinkedInDeliveryProcessorPorts,
} from "@provena/application";
import {
  FakeHeyReachDelivery,
  FakeLinkedInDeliveryStore,
  InMemoryProviderIdempotency,
} from "../src/index.ts";

const ids = Array.from(
  { length: 10 },
  (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
);
const profileUrl = "https://www.linkedin.com/in/synthetic-candidate/";
const credentialSha256 = "b".repeat(64);
const specification: LinkedInControlSpecificationInputs = {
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
  overrides: Partial<LinkedInDeliveryDispatchClaim> = {},
): LinkedInDeliveryDispatchClaim {
  return {
    dispatchId: ids[0]!,
    claimToken: ids[1]!,
    claimGeneration: 1,
    operation: "import",
    stage: "invite",
    stageId: ids[2]!,
    companyId: ids[3]!,
    roleId: ids[4]!,
    physicalSenderId: ids[5]!,
    workspaceId: "123",
    providerConnectionId: ids[6]!,
    providerAccountId: "456",
    providerCampaignId: "222",
    subjectId: ids[7]!,
    enrollmentId: ids[8]!,
    profileUrl,
    firstName: "Synthetic",
    lastName: "Candidate",
    participationIds: [],
    specification,
    ...overrides,
  };
}
const listed = {
  outcome: "observed",
  matchingLeads: 1,
  firstNameVerification: "matched",
  absenceProof: false,
} as const;
const acknowledged = {
  outcome: "acknowledged" as const,
  campaignId: "222",
  importCounts: { added: 1, updated: 0, failed: 0 },
  contactProof: false as const,
  cancellationProof: false as const,
};
function lead(senderAccountId = "456"): HeyReachCampaignLeadFact {
  return {
    campaignLeadId: "999",
    memberId: "ACoSyntheticMember",
    senderAccountId,
    profileUrl,
    campaignStatus: "InSequence",
    connectionStatus: "ConnectionSent",
    messageStatus: "None",
    lastActionAt: "2026-11-23T12:00:00.000Z",
  };
}
function page(
  matches: readonly HeyReachCampaignLeadFact[],
): HeyReachCampaignLeadPage {
  return {
    outcome: "observed",
    matches,
    reportedTotalCount: matches.length,
    nextOffset: null,
    absenceProof: false,
    pendingCoverage: "incomplete_by_provider_contract",
  };
}
function campaign(
  status: "DRAFT" | "IN_PROGRESS",
  verification: "matched" | "mismatch" | "unavailable" = "matched",
): HeyReachCampaignObservation {
  return {
    outcome: "observed",
    campaignId: "222",
    status,
    settingsVerification: "matched",
    scheduleVerification: verification,
    contactProof: false,
    cancellationProof: false,
  };
}
function harness() {
  const store = new FakeLinkedInDeliveryStore();
  const provider = new FakeHeyReachDelivery();
  const idempotency = new InMemoryProviderIdempotency();
  const ports: LinkedInDeliveryProcessorPorts = {
    store,
    provider,
    idempotency,
    workspaceId: "123",
    credentialSha256,
  };
  return { store, provider, idempotency, ports };
}
const command = { limit: 5, claimToken: ids[1]!, correlationId: ids[9]! };
const results = (store: FakeLinkedInDeliveryStore) =>
  store.calls.filter((c) => c.operation === "result").map((c) => c.result);
const mutations = (provider: FakeHeyReachDelivery) =>
  provider.requests.filter(
    (r) => r.operation === "addLead" || r.operation === "startCampaign",
  );

describe("processLinkedInDeliverySlots", () => {
  it("admits, marks with the credential digest, imports once, records and reads back", async () => {
    const h = harness();
    h.store.claims = [claim()];
    h.provider.mutationResult = acknowledged;
    h.provider.listLeadResult = listed;
    await expect(
      processLinkedInDeliverySlots(h.ports, command),
    ).resolves.toEqual({
      outcome: "processed",
      slots: [{ dispatchId: ids[0], outcome: "acknowledged" }],
    });
    expect(h.store.lastClaimCommand).toEqual({
      limit: 5,
      claimToken: ids[1],
      leaseSeconds: linkedInDeliveryLeaseSeconds,
      credentialSha256,
    });
    expect(h.store.calls.map((c) => c.operation)).toEqual([
      "claim",
      "admit",
      "mark",
      "result",
      "result",
    ]);
    expect(h.store.calls[2]).toMatchObject({
      subjectId: ids[7],
      credentialSha256,
    });
    const [add] = mutations(h.provider);
    expect(add?.operation).toBe("addLead");
    expect(add?.context.idempotencyKey).toBe(
      `v1|heyreach_linkedin_import|${ids[7]}`,
    );
    expect(add?.input).toMatchObject({ profileUrl, firstName: "Synthetic" });
    expect(results(h.store)).toEqual([
      {
        kind: "acknowledged",
        importCounts: { added: 1, updated: 0, failed: 0 },
      },
      { kind: "list_membership" },
    ]);
    const reads = h.provider.requests.filter(
      (r) => r.operation === "readListLead",
    );
    expect(reads).toHaveLength(1);
    expect(reads[0]?.input).toMatchObject({
      profileUrl,
      firstName: "Synthetic",
    });
    expect(
      h.provider.requests.some((r) => r.operation === "readCampaignLeadPage"),
    ).toBe(false);
  });

  it.each([
    [
      "absent from the list",
      {
        outcome: "observed",
        matchingLeads: 0,
        firstNameVerification: "unavailable",
        absenceProof: false,
      },
    ],
    [
      "listed under another first name",
      {
        outcome: "observed",
        matchingLeads: 1,
        firstNameVerification: "mismatch",
        absenceProof: false,
      },
    ],
    ["unreadable", { outcome: "unavailable", errorCode: "read_failed" }],
  ] as const)(
    "leaves an acknowledged import %s to the observation sweep",
    async (_name, observation) => {
      const h = harness();
      h.store.claims = [claim()];
      h.provider.mutationResult = acknowledged;
      h.provider.listLeadResult = observation;
      await expect(
        processLinkedInDeliverySlots(h.ports, command),
      ).resolves.toEqual({
        outcome: "processed",
        slots: [{ dispatchId: ids[0], outcome: "acknowledged" }],
      });
      expect(results(h.store)).toEqual([
        {
          kind: "acknowledged",
          importCounts: { added: 1, updated: 0, failed: 0 },
        },
      ]);
    },
  );

  it("clamps the run to five slots", async () => {
    const h = harness();
    await processLinkedInDeliverySlots(h.ports, { ...command, limit: 50 });
    expect(h.store.lastClaimCommand?.limit).toBe(5);
  });

  it.each([
    [
      "admission refused",
      "admissions",
      { outcome: "refused", code: "authority_revoked" },
      "refused",
    ],
    [
      "admission deferred",
      "admissions",
      {
        outcome: "deferred",
        code: "outside_window",
        retryAt: "2026-11-24T14:00:00.000Z",
      },
      "deferred",
    ],
    [
      "mark refused",
      "marks",
      { outcome: "refused", code: "credential_mismatch" },
      "refused",
    ],
    [
      "mark deferred",
      "marks",
      {
        outcome: "deferred",
        code: "budget_exhausted",
        retryAt: "2026-11-24T05:00:00.000Z",
      },
      "deferred",
    ],
    ["mark stale", "marks", { outcome: "stale" }, "stale"],
  ] as const)(
    "calls no provider when %s",
    async (_name, door, answer, outcome) => {
      const h = harness();
      h.store.claims = [claim()];
      h.provider.mutationResult = acknowledged;
      if (door === "admissions") h.store.admissions.set(ids[0]!, answer);
      else h.store.marks.set(ids[0]!, answer);
      const result = await processLinkedInDeliverySlots(h.ports, command);
      expect(result).toEqual({
        outcome: "processed",
        slots: [{ dispatchId: ids[0], outcome }],
      });
      expect(h.provider.requests).toHaveLength(0);
      expect(results(h.store)).toEqual([]);
    },
  );

  it.each([null, ""])(
    "refuses an import whose last name is %j before admission",
    async (lastName) => {
      const h = harness();
      h.store.claims = [claim({ lastName })];
      h.provider.mutationResult = acknowledged;
      await expect(
        processLinkedInDeliverySlots(h.ports, command),
      ).resolves.toEqual({
        outcome: "processed",
        slots: [{ dispatchId: ids[0], outcome: "operator_required" }],
      });
      expect(results(h.store)).toEqual([
        { kind: "operator_required", reason: "spec_unbuildable" },
      ]);
      expect(h.provider.requests).toHaveLength(0);
    },
  );

  it("refuses an import without a frozen first name before admission", async () => {
    const h = harness();
    h.store.claims = [claim({ firstName: null })];
    h.provider.mutationResult = acknowledged;
    await expect(
      processLinkedInDeliverySlots(h.ports, command),
    ).resolves.toEqual({
      outcome: "processed",
      slots: [{ dispatchId: ids[0], outcome: "operator_required" }],
    });
    expect(h.store.calls.map((c) => c.operation)).toEqual(["claim", "result"]);
    expect(results(h.store)).toEqual([
      { kind: "operator_required", reason: "spec_unbuildable" },
    ]);
    expect(h.provider.requests).toHaveLength(0);
  });

  it("calls no provider when the mark finds the campaign paused by Resume", async () => {
    const h = harness();
    h.store.claims = [claim()];
    h.provider.mutationResult = acknowledged;
    h.store.marks.set(ids[0]!, {
      outcome: "refused",
      code: "provider_campaign_paused",
    });
    await processLinkedInDeliverySlots(h.ports, command);
    expect(h.provider.requests).toHaveLength(0);
    expect(results(h.store)).toEqual([]);
  });

  it("never sends a claim for another workspace", async () => {
    const h = harness();
    h.store.claims = [claim({ workspaceId: "999" })];
    await processLinkedInDeliverySlots(h.ports, command);
    expect(h.provider.requests).toHaveLength(0);
    expect(h.store.calls.some((c) => c.operation === "mark")).toBe(false);
    expect(results(h.store)).toEqual([
      { kind: "not_dispatched", errorCode: "workspace_mismatch" },
    ]);
  });

  it("records an ambiguous import as unknown and never imports again", async () => {
    const h = harness();
    h.store.claims = [claim()];
    h.provider.mutationResult = {
      outcome: "ambiguous",
      reasonCode: "heyreach_delivery_response_uncertain",
    };
    await processLinkedInDeliverySlots(h.ports, command);
    expect(results(h.store)).toEqual([
      { kind: "unknown", reason: "mutation_unresolved" },
    ]);
    h.provider.mutationResult = acknowledged;
    const second = await processLinkedInDeliverySlots(h.ports, command);
    expect(second).toEqual({
      outcome: "processed",
      slots: [{ dispatchId: ids[0], outcome: "in_flight" }],
    });
    expect(mutations(h.provider)).toHaveLength(1);
  });

  it("maps definite rejections without guessing", async () => {
    const h = harness();
    h.store.claims = [claim()];
    h.provider.scriptedMutationResults.push(
      {
        outcome: "rejected",
        errorCode: "heyreach_delivery_request_rejected",
        kind: "rate_limited",
        retryable: true,
      },
      {
        outcome: "rejected",
        errorCode: "heyreach_delivery_request_rejected",
        kind: "permanent",
        retryable: false,
      },
    );
    await processLinkedInDeliverySlots(h.ports, command);
    // A definite 429 released the effect, so the next run may try again.
    await processLinkedInDeliverySlots(h.ports, command);
    expect(results(h.store)).toEqual([
      { kind: "rate_limited" },
      { kind: "operator_required", reason: "provider_rejected" },
    ]);
    expect(mutations(h.provider)).toHaveLength(2);
  });

  it("starts a DRAFT whose schedule HeyReach does not read back", async () => {
    const h = harness();
    h.store.claims = [
      claim({
        operation: "start",
        enrollmentId: null,
        profileUrl: null,
        firstName: null,
        lastName: null,
        participationIds: [ids[8]!],
      }),
    ];
    h.provider.scriptedCampaignResults.push(
      campaign("DRAFT", "unavailable"),
      campaign("IN_PROGRESS"),
    );
    h.provider.mutationResult = { ...acknowledged, importCounts: null };
    await processLinkedInDeliverySlots(h.ports, command);
    expect(mutations(h.provider).map((m) => m.operation)).toEqual([
      "startCampaign",
    ]);
  });

  it("starts only a matched DRAFT, once, and reads the campaign back", async () => {
    const h = harness();
    h.store.claims = [
      claim({
        operation: "start",
        enrollmentId: null,
        profileUrl: null,
        firstName: null,
        lastName: null,
        participationIds: [ids[8]!],
      }),
    ];
    h.provider.scriptedCampaignResults.push(
      campaign("DRAFT"),
      campaign("IN_PROGRESS"),
    );
    h.provider.mutationResult = { ...acknowledged, importCounts: null };
    await processLinkedInDeliverySlots(h.ports, command);
    const [start] = mutations(h.provider);
    expect(start?.operation).toBe("startCampaign");
    expect(start?.context.idempotencyKey).toBe(
      `v1|heyreach_linkedin_start|${ids[7]}`,
    );
    expect(results(h.store)).toEqual([
      { kind: "acknowledged", importCounts: null },
      { kind: "campaign_readback", status: "IN_PROGRESS" },
    ]);
  });

  it.each([
    [campaign("IN_PROGRESS"), "campaign_not_draft"],
    [campaign("DRAFT", "mismatch"), "campaign_settings_unverified"],
  ] as const)("refuses to start from %o", async (observed, reason) => {
    const h = harness();
    h.store.claims = [
      claim({
        operation: "start",
        profileUrl: null,
        firstName: null,
        lastName: null,
      }),
    ];
    h.provider.campaignResult = observed;
    h.provider.mutationResult = acknowledged;
    await processLinkedInDeliverySlots(h.ports, command);
    expect(mutations(h.provider)).toHaveLength(0);
    expect(h.store.calls.some((c) => c.operation === "admit")).toBe(false);
    expect(results(h.store)).toEqual([{ kind: "operator_required", reason }]);
  });

  it("calls the provider outside every store transaction", async () => {
    const h = harness();
    h.store.claims = [claim()];
    let open: boolean | null = null;
    h.provider.addLead = () => {
      open = h.idempotency.transactionOpen;
      return Promise.resolve(acknowledged);
    };
    await processLinkedInDeliverySlots(h.ports, command);
    expect(open).toBe(false);
  });

  it("never pauses, stops or restarts", async () => {
    const h = harness();
    h.store.claims = [claim()];
    h.provider.mutationResult = acknowledged;
    h.provider.campaignLeadPageResult = page([lead()]);
    await processLinkedInDeliverySlots(h.ports, command);
    expect(
      h.provider.requests.filter((r) =>
        ["pauseCampaign", "stopLead"].includes(r.operation),
      ),
    ).toEqual([]);
  });
});

function observationClaim(
  overrides: Partial<LinkedInDeliveryObservationClaim> = {},
): LinkedInDeliveryObservationClaim {
  return {
    observationId: ids[0]!,
    claimToken: ids[1]!,
    claimGeneration: 1,
    participationId: ids[2]!,
    stage: "invite",
    stageId: ids[3]!,
    workspaceId: "123",
    providerAccountId: "456",
    providerCampaignId: "222",
    profileUrl,
    memberId: null,
    specification,
    ...overrides,
  };
}

describe("observeLinkedInDelivery", () => {
  function observer() {
    const store = new FakeLinkedInDeliveryStore();
    const provider = new FakeHeyReachDelivery();
    return { store, provider, ports: { store, provider, workspaceId: "123" } };
  }

  it("settles readback facts with identifiers and statuses only", async () => {
    const h = observer();
    h.store.observationClaims = [observationClaim()];
    h.provider.campaignLeadPageResult = page([lead()]);
    await expect(observeLinkedInDelivery(h.ports, command)).resolves.toEqual({
      outcome: "processed",
      observations: [{ observationId: ids[0], outcome: "settled" }],
    });
    expect(h.store.settlements[0]?.result).toEqual({
      kind: "observed",
      lead: {
        campaignLeadId: "999",
        memberId: "ACoSyntheticMember",
        campaignStatus: "InSequence",
        connectionStatus: "ConnectionSent",
        messageStatus: "None",
      },
    });
    expect(linkedInDeliveryObservationLeaseSeconds).toBe(300);
  });

  it.each([
    [page([]), { kind: "not_visible" }],
    [page([lead("777")]), { kind: "scope_mismatch" }],
    [
      { outcome: "unavailable", errorCode: "rate_limited" } as const,
      { kind: "read_unavailable", errorCode: "rate_limited" },
    ],
  ] as const)(
    "never reads absence or another sender as a fact: %o",
    async (observed, result) => {
      const h = observer();
      h.store.observationClaims = [observationClaim()];
      h.provider.campaignLeadPageResult = observed;
      await observeLinkedInDelivery(h.ports, command);
      expect(h.store.settlements[0]?.result).toEqual(result);
    },
  );

  it("makes no mutation", async () => {
    const h = observer();
    h.store.observationClaims = [observationClaim({ memberId: "other" })];
    h.provider.campaignLeadPageResult = page([lead()]);
    await observeLinkedInDelivery(h.ports, command);
    expect(h.store.settlements[0]?.result).toEqual({ kind: "scope_mismatch" });
    expect(h.provider.requests.map((r) => r.operation)).toEqual([
      "readCampaignLeadPage",
    ]);
  });
});

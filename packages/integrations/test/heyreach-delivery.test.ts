// Documented synthetic fixtures, checked against HeyReach's API on 2026-11-22.
// These establish parser/transport behavior, never live delivery or cancellation.
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  HeyReachDeliveryLead,
  HeyReachDeliveryTarget,
  ProviderCallContext,
} from "@provena/application";
vi.mock("server-only", () => ({}));
import { createHeyReachDelivery } from "../src/heyreach/delivery.ts";
import {
  heyReachTorontoSchedule,
  serializeHeyReachStage,
} from "../src/heyreach/campaign-contract.ts";

const target: HeyReachDeliveryTarget = {
  campaignId: "999",
  specification: {
    workspaceId: "123",
    name: "Provena synthetic delivery stage",
    listId: "456",
    senderAccountId: "789",
    stage: "invite",
    externalReference: "synthetic_stage",
    providerText: "Hi {FIRST_NAME}",
    exclusions: {
      excludeContactedFromOtherCampaigns: true,
      excludeHasOtherAccConversations: true,
      excludeContactedFromSenderInOtherCampaign: true,
      excludeFromLeadBlacklist: true,
      excludeFromCompanyBlacklist: true,
      excludeListId: null,
    },
  },
};
const profileUrl = "https://www.linkedin.com/in/provena-synthetic-probe/";
const lead: HeyReachDeliveryLead = {
  ...target,
  profileUrl,
  firstName: "Synthetic",
  lastName: "Candidate",
};
const context = (): ProviderCallContext => ({
  correlationId: "synthetic-correlation",
  idempotencyKey: "synthetic-effect",
  reconciliationTag: "synthetic-tag",
  providerConnectionId: "synthetic-connection",
  deadline: new Date(Date.now() + 30_000),
});
function setup(responses: Response[] = []) {
  const fetchApi = vi.fn<typeof fetch>();
  for (const response of responses) fetchApi.mockResolvedValueOnce(response);
  return {
    fetchApi,
    port: createHeyReachDelivery({
      apiKey: "synthetic-key",
      workspaceId: "123",
      fetchApi,
    }),
  };
}
function campaign() {
  return {
    id: 999,
    name: target.specification.name,
    status: "IN_PROGRESS",
    linkedInUserListId: 456,
    campaignAccountIds: [789],
    excludeInOtherCampaigns: true,
    excludeHasOtherAccConversations: true,
    excludeContactedFromSenderInOtherCampaign: true,
    excludeFromLeadBlacklist: true,
    excludeFromCompanyBlacklist: true,
    excludeListId: null,
    schedule: heyReachTorontoSchedule,
  };
}
function campaignLead() {
  return {
    id: 10,
    linkedInUserProfile: {
      linkedin_id: "synthetic_member",
      profileUrl,
      firstName: "DROP_PRIVATE_NAME",
      emailAddress: "DROP_PRIVATE_EMAIL",
    },
    linkedInSenderId: 789,
    leadCampaignStatus: "Pending",
    leadConnectionStatus: "None",
    leadMessageStatus: "None",
    lastActionTime: null,
  };
}
const pageRequest = { ...target, profileUrl, offset: 0, limit: 2 };
const receipt = {
  outcome: "acknowledged",
  campaignId: "999",
  importCounts: null,
  contactProof: false,
  cancellationProof: false,
};
afterEach(() => vi.useRealTimers());

describe("HeyReach delivery mutations", () => {
  it("imports exactly one frozen recipient into the draft's own list", async () => {
    const { port, fetchApi } = setup([
      Response.json({
        addedLeadsCount: 1,
        updatedLeadsCount: 0,
        failedLeadsCount: 0,
      }),
    ]);
    expect(await port.addLead(lead, context())).toEqual({
      ...receipt,
      importCounts: { added: 1, updated: 0, failed: 0 },
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const [url, init] = fetchApi.mock.calls[0] ?? [];
    // HeyReach answers AddLeadsToCampaignV2 on a DRAFT with 400 "You cannot
    // add new leads to a draft campaign"; list leads are enrolled at Start.
    expect(url).toBe(
      "https://api.heyreach.io/api/public/list/AddLeadsToListV2",
    );
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      cache: "no-store",
    });
    expect(typeof init?.body).toBe("string");
    expect(JSON.parse(String(init?.body))).toEqual({
      listId: 456,
      leads: [
        {
          firstName: "Synthetic",
          lastName: "Candidate",
          location: "",
          summary: "",
          companyName: "",
          position: "",
          about: "",
          emailAddress: "",
          customUserFields: [],
          profileUrl,
        },
      ],
    });
  });
  it.each([{ addedLeadsCount: 0, updatedLeadsCount: 1, failedLeadsCount: 0 }])(
    "retains import counters as acknowledgments without claiming contact",
    async (counts) => {
      const { port } = setup([Response.json(counts)]);
      const result = await port.addLead(lead, context());
      expect(result).toMatchObject({
        outcome: "acknowledged",
        contactProof: false,
      });
      expect(result).not.toHaveProperty("actualSentAt");
    },
  );
  it.each([
    { addedLeadsCount: 0, updatedLeadsCount: 0, failedLeadsCount: 0 },
    { addedLeadsCount: 0, updatedLeadsCount: 0, failedLeadsCount: 1 },
  ])("refuses an import that left the list unchanged", async (counts) => {
    const { port } = setup([Response.json(counts)]);
    expect(await port.addLead(lead, context())).toEqual({
      outcome: "rejected",
      errorCode: "heyreach_import_not_added",
      kind: "permanent",
      retryable: false,
    });
  });
  it("starts, pauses and stops as separate one-request effects", async () => {
    const { port, fetchApi } = setup([
      new Response(null, { status: 200 }),
      new Response(null, { status: 200 }),
      new Response(null, { status: 204 }),
    ]);
    expect(await port.startCampaign(target, context())).toEqual(receipt);
    expect(await port.pauseCampaign(target, context())).toEqual(receipt);
    expect(
      await port.stopLead(
        { ...target, profileUrl, memberId: "synthetic_member" },
        context(),
      ),
    ).toEqual(receipt);
    expect(fetchApi.mock.calls.map(([url]) => url)).toEqual([
      "https://api.heyreach.io/api/public/campaign/StartCampaign?campaignId=999",
      "https://api.heyreach.io/api/public/campaign/Pause?campaignId=999",
      "https://api.heyreach.io/api/public/campaign/StopLeadInCampaign",
    ]);
    expect(fetchApi.mock.calls[0]?.[1]?.body).toBeUndefined();
    expect(JSON.parse(String(fetchApi.mock.calls[2]?.[1]?.body))).toEqual({
      campaignId: 999,
      leadMemberId: "synthetic_member",
      leadUrl: profileUrl,
    });
  });
  it("accepts the documented null stop body as a receipt", async () => {
    const { port } = setup([Response.json(null)]);
    expect(
      await port.stopLead(
        { ...target, profileUrl, memberId: "synthetic_member" },
        context(),
      ),
    ).toEqual(receipt);
  });
  it("holds a stop answered with an unexpected body", async () => {
    const { port } = setup([Response.json({ ok: true })]);
    expect(
      await port.stopLead(
        { ...target, profileUrl, memberId: "synthetic_member" },
        context(),
      ),
    ).toMatchObject({
      outcome: "ambiguous",
      reasonCode: "heyreach_control_response_invalid",
    });
  });
  it("accepts the documented pause envelope only as a receipt", async () => {
    const { port } = setup([
      Response.json({ totalCount: "1", items: [{ id: 999 }] }),
    ]);
    expect(await port.pauseCampaign(target, context())).toEqual(receipt);
  });
  it.each([
    { addedLeadsCount: 1, updatedLeadsCount: 1, failedLeadsCount: 0 },
    { addedLeadsCount: -1, updatedLeadsCount: 0, failedLeadsCount: 0 },
    { addedLeadsCount: "1", updatedLeadsCount: 0, failedLeadsCount: 0 },
  ])("holds malformed import acknowledgments", async (counts) => {
    const { port, fetchApi } = setup([Response.json(counts)]);
    expect(await port.addLead(lead, context())).toMatchObject({
      outcome: "ambiguous",
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
  it.each([408, 425, 500, 503])(
    "holds HTTP %i mutations without retry",
    async (status) => {
      const { port, fetchApi } = setup([
        new Response("private provider error", { status }),
      ]);
      expect(await port.startCampaign(target, context())).toMatchObject({
        outcome: "ambiguous",
      });
      expect(fetchApi).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    [401, "unauthorized", false],
    [403, "unauthorized", false],
    [409, "conflict", false],
    [429, "rate_limited", true],
    [400, "invalid_request", false],
  ])(
    "classifies a definite HTTP %i rejection",
    async (status, kind, retryable) => {
      const { port } = setup([new Response(null, { status: Number(status) })]);
      expect(await port.startCampaign(target, context())).toMatchObject({
        outcome: "rejected",
        kind,
        retryable,
      });
    },
  );
  it.each([
    new Response("not json"),
    new Response(new Uint8Array([255])),
    new Response("x".repeat(262145)),
    Response.json({ unexpected: "private canary" }),
  ])(
    "retains malformed/lost response uncertainty without private errors",
    async (response) => {
      const { port } = setup([response]);
      const result = await port.addLead(lead, context());
      expect(result).toMatchObject({ outcome: "ambiguous" });
      expect(JSON.stringify(result)).not.toContain("private canary");
    },
  );
  it("does not promote an unknown control response to an acknowledgment", async () => {
    const { port } = setup([Response.json({ error: "private body" })]);
    expect(await port.startCampaign(target, context())).toMatchObject({
      outcome: "ambiguous",
    });
  });
  it("aborts at the bounded deadline and retains a possible side effect", async () => {
    vi.useFakeTimers();
    const { port, fetchApi } = setup();
    fetchApi.mockImplementation(
      async (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("private socket outcome")),
          ),
        ),
    );
    const pending = port.startCampaign(target, {
      ...context(),
      deadline: new Date(Date.now() + 60_000),
    });
    await vi.advanceTimersByTimeAsync(20_000);
    const result = await pending;
    expect(result).toMatchObject({ outcome: "ambiguous" });
    expect(JSON.stringify(result)).not.toContain("private socket outcome");
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
  it("retains a thrown lost-response outcome without automatically replaying", async () => {
    const { port, fetchApi } = setup();
    fetchApi.mockRejectedValue(new Error("private connection detail"));
    const result = await port.addLead(lead, context());
    expect(result).toMatchObject({ outcome: "ambiguous" });
    expect(JSON.stringify(result)).not.toContain("private connection detail");
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
  it("pins the validated write scope even if the caller mutates its object while awaiting a response", async () => {
    const { port, fetchApi } = setup();
    let release: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchApi.mockImplementation(async () => {
      await barrier;
      return Response.json({
        addedLeadsCount: 1,
        updatedLeadsCount: 0,
        failedLeadsCount: 0,
      });
    });
    const mutable = { ...lead, specification: { ...lead.specification } };
    const pending = port.addLead(mutable, context());
    mutable.campaignId = "1000";
    mutable.specification.listId = "457";
    mutable.firstName = "Replacement";
    release();
    expect(await pending).toMatchObject({
      outcome: "acknowledged",
      campaignId: "999",
    });
    const body = JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body));
    expect(body.listId).toBe(456);
    expect(body.leads[0]).toMatchObject({ firstName: "Synthetic" });
  });
});

describe("HeyReach delivery admission boundaries", () => {
  it("pins the configured key/workspace binding when constructing the adapter", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(campaign()));
    const options = {
      apiKey: "synthetic-original",
      workspaceId: "123",
      fetchApi,
    };
    const port = createHeyReachDelivery(options);
    options.apiKey = "synthetic-replacement";
    options.workspaceId = "124";
    expect(await port.readCampaign(target, context())).toMatchObject({
      outcome: "observed",
    });
    expect(fetchApi.mock.calls[0]?.[1]?.headers).toEqual({
      "X-API-KEY": "synthetic-original",
    });
  });
  it("fails closed without a key or canonical configured workspace", async () => {
    for (const options of [
      { apiKey: "", workspaceId: "123" },
      { apiKey: "synthetic", workspaceId: "0123" },
    ]) {
      const fetchApi = vi.fn<typeof fetch>();
      const port = createHeyReachDelivery({ ...options, fetchApi });
      expect(await port.startCampaign(target, context())).toMatchObject({
        outcome: "rejected",
      });
      expect(await port.readCampaign(target, context())).toMatchObject({
        outcome: "unavailable",
      });
      expect(fetchApi).not.toHaveBeenCalled();
    }
  });
  it("rejects wrong workspace, IDs, profile and missing referenced names before HTTP", async () => {
    const { port, fetchApi } = setup();
    for (const changed of [
      { ...lead, campaignId: "0999" },
      { ...lead, specification: { ...lead.specification, workspaceId: "124" } },
      { ...lead, profileUrl: "https://evil.invalid/in/person/" },
      { ...lead, firstName: "" },
      { ...lead, firstName: "{MY_FIRST_NAME}" },
    ])
      expect(await port.addLead(changed, context())).toMatchObject({
        outcome: "rejected",
        kind: "invalid_request",
      });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("permits an absent unused name without inventing a replacement", async () => {
    const { port, fetchApi } = setup([
      Response.json({
        addedLeadsCount: 1,
        updatedLeadsCount: 0,
        failedLeadsCount: 0,
      }),
    ]);
    expect(
      await port.addLead(
        {
          ...lead,
          firstName: "",
          specification: {
            ...lead.specification,
            providerText: "A synthetic opportunity",
          },
        },
        context(),
      ),
    ).toMatchObject({ outcome: "acknowledged" });
    expect(
      JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body)).leads[0].firstName,
    ).toBe("");
  });
  it("validates UTF-16 length after first-name expansion instead of truncating it", async () => {
    const { port, fetchApi } = setup();
    const specification = {
      ...lead.specification,
      providerText: "a".repeat(288) + "{FIRST_NAME}",
    };
    // A draft that fits can expand over the cap because an emoji uses two units.
    expect(
      await port.addLead(
        { ...lead, firstName: "😀".repeat(7), specification },
        context(),
      ),
    ).toMatchObject({ outcome: "rejected", kind: "invalid_request" });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it.each(["$'", "$&", "$`"])(
    "treats %s in a name literally when enforcing expanded limits",
    async (prefix) => {
      const { port, fetchApi } = setup();
      const specification = {
        ...lead.specification,
        providerText: "a".repeat(288) + "{FIRST_NAME}",
      };
      expect(
        await port.addLead(
          { ...lead, firstName: prefix + "x".repeat(12), specification },
          context(),
        ),
      ).toMatchObject({ outcome: "rejected", kind: "invalid_request" });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );
  it.each(["$'", "$&", "$`"])(
    "keeps a valid literal %s name eligible across repeated variables",
    async (prefix) => {
      const { port, fetchApi } = setup([
        Response.json({
          addedLeadsCount: 1,
          updatedLeadsCount: 0,
          failedLeadsCount: 0,
        }),
      ]);
      const firstName = prefix + "x".repeat(5);
      const specification = {
        ...lead.specification,
        providerText: "a".repeat(276) + "{FIRST_NAME}{FIRST_NAME}",
      };
      expect(
        await port.addLead({ ...lead, firstName, specification }, context()),
      ).toMatchObject({ outcome: "acknowledged" });
      expect(
        JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body)).leads[0]
          .firstName,
      ).toBe(firstName);
    },
  );
  it("makes no import call without a last name, which HeyReach requires", async () => {
    const { port, fetchApi } = setup();
    expect(
      await port.addLead({ ...lead, lastName: "" }, context()),
    ).toMatchObject({ outcome: "rejected", retryable: false });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("makes no call for a deadline already expired or invalid", async () => {
    const { port, fetchApi } = setup();
    for (const deadline of [new Date(0), new Date(Number.NaN)]) {
      expect(
        await port.startCampaign(target, { ...context(), deadline }),
      ).toMatchObject({ outcome: "rejected" });
      expect(
        await port.readCampaign(target, { ...context(), deadline }),
      ).toMatchObject({ outcome: "unavailable" });
    }
    expect(fetchApi).not.toHaveBeenCalled();
  });
});

describe("HeyReach exact stage readback", () => {
  it("retains actual campaign state while verifying identity/settings/calendar separately", async () => {
    const { port, fetchApi } = setup([Response.json(campaign())]);
    expect(await port.readCampaign(target, context())).toEqual({
      outcome: "observed",
      campaignId: "999",
      status: "IN_PROGRESS",
      settingsVerification: "matched",
      scheduleVerification: "matched",
      contactProof: false,
      cancellationProof: false,
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
  it("compares readback against the original validated scope across the HTTP await", async () => {
    const { port, fetchApi } = setup();
    let release: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchApi.mockImplementation(async () => {
      await barrier;
      return Response.json(campaign());
    });
    const mutable = { ...target, specification: { ...target.specification } };
    const pending = port.readCampaign(mutable, context());
    mutable.specification.name = "Replacement";
    release();
    expect(await pending).toMatchObject({
      outcome: "observed",
      campaignId: "999",
    });
  });
  it.each([
    { id: 1000 },
    { name: "Other stage" },
    { linkedInUserListId: 457 },
    { campaignAccountIds: [790] },
    { campaignAccountIds: [789, 790] },
  ])("rejects contradictory stage identity", async (changed) => {
    const { port } = setup([Response.json({ ...campaign(), ...changed })]);
    expect(await port.readCampaign(target, context())).toEqual({
      outcome: "unavailable",
      errorCode: "scope_mismatch",
    });
  });
  it("does not invent unobservable blacklist/calendar verification", async () => {
    const incomplete: Partial<ReturnType<typeof campaign>> = campaign();
    delete incomplete.excludeFromLeadBlacklist;
    delete incomplete.excludeFromCompanyBlacklist;
    delete incomplete.schedule;
    const { port } = setup([Response.json(incomplete)]);
    expect(await port.readCampaign(target, context())).toMatchObject({
      outcome: "observed",
      settingsVerification: "unavailable",
      scheduleVerification: "unavailable",
    });
  });
  it("keeps wrong safety settings/calendar explicit", async () => {
    const { port } = setup([
      Response.json({
        ...campaign(),
        excludeFromLeadBlacklist: false,
        schedule: { ...heyReachTorontoSchedule, timeZoneId: "America/Chicago" },
      }),
    ]);
    expect(await port.readCampaign(target, context())).toMatchObject({
      settingsVerification: "mismatch",
      scheduleVerification: "mismatch",
    });
  });
  it("requires the exact text graph and rejects hidden voice/extra contact branches", async () => {
    const expected = serializeHeyReachStage(target.specification);
    const { port } = setup([
      Response.json(expected),
      Response.json({
        ...expected,
        payload: {
          messages: [],
          fallbackMessage: "",
          messageVersions: [{ type: "VOICE" }],
        },
      }),
    ]);
    expect(await port.readSequence(target, context())).toMatchObject({
      sequenceVerification: "matched",
    });
    expect(await port.readSequence(target, context())).toMatchObject({
      sequenceVerification: "mismatch",
    });
  });
  it("closes a deeply nested bounded response without a recursive parser failure", async () => {
    let graph: unknown = {
      nodeType: "END",
      actionDelay: 0,
      actionDelayUnit: "HOUR",
    };
    for (let depth = 0; depth < 1000; depth++)
      graph = {
        nodeType: "MESSAGE",
        actionDelay: 0,
        actionDelayUnit: "HOUR",
        payload: { messages: ["Synthetic"], fallbackMessage: "Synthetic" },
        unconditionalNode: graph,
      };
    const response = Response.json(graph);
    expect(
      new TextEncoder().encode(await response.clone().text()).byteLength,
    ).toBeLessThan(262144);
    const { port } = setup([response]);
    await expect(port.readSequence(target, context())).resolves.toMatchObject({
      outcome: "observed",
      sequenceVerification: "mismatch",
    });
  });
  it.each([401, 404, 429, 500])(
    "treats HTTP %i read failures as unavailable, never absence",
    async (status) => {
      const { port } = setup([new Response(null, { status })]);
      const result = await port.readCampaign(target, context());
      expect(result).toMatchObject({ outcome: "unavailable" });
      expect(result).not.toHaveProperty("absenceProof", true);
    },
  );
});

describe("HeyReach bounded membership evidence", () => {
  it("reads exact list membership/name without exposing other profile data", async () => {
    const { port, fetchApi } = setup([
      Response.json({
        totalCount: "1",
        items: [
          {
            profileUrl: profileUrl.slice(0, -1),
            firstName: "Synthetic",
            emailAddress: "DROP_PRIVATE_EMAIL",
          },
        ],
      }),
    ]);
    const result = await port.readListLead(lead, context());
    expect(result).toEqual({
      outcome: "observed",
      matchingLeads: 1,
      firstNameVerification: "matched",
      absenceProof: false,
    });
    expect(JSON.stringify(result)).not.toContain("DROP_PRIVATE_EMAIL");
    expect(JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body))).toEqual({
      listId: 456,
      offset: 0,
      limit: 2,
      leadProfileUrl: profileUrl,
    });
  });
  it("keeps a changed frozen name explicit", async () => {
    const { port } = setup([
      Response.json({
        totalCount: 1,
        items: [{ profileUrl, firstName: "Different" }],
      }),
    ]);
    expect(await port.readListLead(lead, context())).toMatchObject({
      firstNameVerification: "mismatch",
    });
  });
  it("never turns an empty list or campaign page into safe re-import permission", async () => {
    const { port } = setup([
      Response.json({ totalCount: "0", items: [] }),
      Response.json({ totalCount: 0, items: [] }),
    ]);
    expect(await port.readListLead(lead, context())).toEqual({
      outcome: "observed",
      matchingLeads: 0,
      firstNameVerification: "unavailable",
      absenceProof: false,
    });
    expect(await port.readCampaignLeadPage(pageRequest, context())).toEqual({
      outcome: "observed",
      matches: [],
      reportedTotalCount: 0,
      nextOffset: null,
      absenceProof: false,
      pendingCoverage: "incomplete_by_provider_contract",
    });
  });
  it("reads one page, pins the exact sender and distinguishes member from campaign-lead identity", async () => {
    const { port, fetchApi } = setup([
      Response.json({
        totalCount: 3,
        items: [
          campaignLead(),
          {
            ...campaignLead(),
            id: 11,
            linkedInUserProfile: {
              linkedin_id: "synthetic_other",
              profileUrl:
                "https://www.linkedin.com/in/provena-synthetic-other/",
            },
          },
        ],
      }),
    ]);
    const result = await port.readCampaignLeadPage(pageRequest, context());
    expect(result).toEqual({
      outcome: "observed",
      matches: [
        {
          campaignLeadId: "10",
          memberId: "synthetic_member",
          senderAccountId: "789",
          profileUrl,
          campaignStatus: "Pending",
          connectionStatus: "None",
          messageStatus: "None",
          lastActionAt: null,
        },
      ],
      reportedTotalCount: 3,
      nextOffset: 2,
      absenceProof: false,
      pendingCoverage: "incomplete_by_provider_contract",
    });
    expect(JSON.stringify(result)).not.toContain("DROP_PRIVATE");
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body))).toEqual({
      campaignId: 999,
      offset: 0,
      limit: 2,
      timeFilter: "Everywhere",
    });
  });
  it.each([
    "",
    " ",
    " synthetic_member",
    "synthetic_member ",
    "\u00a0synthetic_member",
    "synthetic_member\ufeff",
  ])("rejects an unusable immutable member identity %j", async (memberId) => {
    const { port } = setup([
      Response.json({
        totalCount: 1,
        items: [
          {
            ...campaignLead(),
            linkedInUserProfile: { linkedin_id: memberId, profileUrl },
          },
        ],
      }),
    ]);
    expect(await port.readCampaignLeadPage(pageRequest, context())).toEqual({
      outcome: "unavailable",
      errorCode: "response_invalid",
    });
  });
  it("rejects a wrong sender rather than using another hiring manager", async () => {
    const { port } = setup([
      Response.json({
        totalCount: 1,
        items: [{ ...campaignLead(), linkedInSenderId: 790 }],
      }),
    ]);
    expect(await port.readCampaignLeadPage(pageRequest, context())).toEqual({
      outcome: "unavailable",
      errorCode: "scope_mismatch",
    });
  });
  it("holds a contradictory sender on another row of the same pinned stage", async () => {
    const other = {
      ...campaignLead(),
      id: 11,
      linkedInSenderId: 790,
      linkedInUserProfile: {
        linkedin_id: "synthetic_other",
        profileUrl: "https://www.linkedin.com/in/provena-synthetic-other/",
      },
    };
    const { port } = setup([
      Response.json({ totalCount: 2, items: [campaignLead(), other] }),
    ]);
    expect(await port.readCampaignLeadPage(pageRequest, context())).toEqual({
      outcome: "unavailable",
      errorCode: "scope_mismatch",
    });
  });
  it("rejects duplicate rows instead of counting them as independent evidence", async () => {
    const { port } = setup([
      Response.json({ totalCount: 2, items: [campaignLead(), campaignLead()] }),
    ]);
    expect(await port.readCampaignLeadPage(pageRequest, context())).toEqual({
      outcome: "unavailable",
      errorCode: "pagination_inconsistent",
    });
  });
  it("rejects an unrelated profile returned by the exact list filter", async () => {
    const { port } = setup([
      Response.json({
        totalCount: 1,
        items: [
          {
            profileUrl: "https://www.linkedin.com/in/provena-synthetic-other/",
            firstName: "Synthetic",
          },
        ],
      }),
    ]);
    expect(await port.readListLead(lead, context())).toEqual({
      outcome: "unavailable",
      errorCode: "scope_mismatch",
    });
  });
});

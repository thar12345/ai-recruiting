import { describe, expect, it, vi } from "vitest";
import type {
  HeyReachDraftSpecification,
  ProviderCallContext,
} from "@provena/application";
vi.mock("server-only", () => ({}));
import { createHeyReachCampaigns } from "../src/heyreach/campaigns.ts";
import {
  heyReachTorontoSchedule,
  matchesHeyReachSequence,
  serializeHeyReachStage,
} from "../src/heyreach/campaign-contract.ts";

const spec: HeyReachDraftSpecification = {
  workspaceId: "123",
  name: "Provena synthetic inactive stage",
  listId: "456",
  senderAccountId: "789",
  stage: "invite",
  externalReference: "synthetic_stage",
  providerText: "Hello {FIRST_NAME}",
  exclusions: {
    excludeContactedFromOtherCampaigns: true,
    excludeHasOtherAccConversations: true,
    excludeContactedFromSenderInOtherCampaign: true,
    excludeFromLeadBlacklist: true,
    excludeFromCompanyBlacklist: true,
    excludeListId: null,
  },
};
function context(): ProviderCallContext {
  return {
    correlationId: "synthetic-correlation",
    idempotencyKey: "synthetic-key",
    providerConnectionId: "synthetic-connection",
    reconciliationTag: "synthetic-tag",
    deadline: new Date(Date.now() + 30000),
  };
}
const emptyList = {
  id: 456,
  name: spec.name,
  totalItemsCount: 0,
  campaignIds: ["999"],
};
function campaign() {
  return {
    id: 999,
    name: spec.name,
    status: "DRAFT",
    linkedInUserListId: 456,
    campaignAccountIds: [789],
    progressStats: { totalUsers: 0 },
    excludeInOtherCampaigns: true,
    excludeHasOtherAccConversations: true,
    excludeContactedFromSenderInOtherCampaign: true,
    excludeFromLeadBlacklist: true,
    excludeFromCompanyBlacklist: true,
    excludeListId: null,
  };
}
function setup(responses: Response[]) {
  const fetchApi = vi.fn<typeof fetch>();
  for (const response of responses) fetchApi.mockResolvedValueOnce(response);
  return {
    fetchApi,
    port: createHeyReachCampaigns({
      apiKey: "synthetic-key",
      workspaceId: "123",
      fetchApi,
    }),
  };
}
const preflight = () => [Response.json(emptyList), Response.json(campaign())];

describe("inactive HeyReach stage serializer", () => {
  it("checks connection before exactly one invitation with no DM or withdrawal", () => {
    const node = serializeHeyReachStage(spec);
    expect(node.nodeType).toBe("CHECK_IS_CONNECTION");
    expect(node.conditionalNode?.nodeType).toBe("END");
    expect(node.unconditionalNode?.nodeType).toBe("CONNECTION_REQUEST");
    expect(node.unconditionalNode?.payload?.toBeWithdrawnAfterDays).toBeNull();
    expect(node.unconditionalNode?.unconditionalNode).toEqual({
      nodeType: "END",
      actionDelay: 100,
      actionDelayUnit: "DAY",
    });
    expect(JSON.stringify(node)).not.toContain('"MESSAGE"');
  });
  it("keeps the continuation message separate and zero-delay", () => {
    const node = serializeHeyReachStage({ ...spec, stage: "message" });
    expect(node).toMatchObject({
      nodeType: "MESSAGE",
      actionDelay: 0,
      unconditionalNode: { nodeType: "END", actionDelay: 3 },
    });
    expect(node).not.toHaveProperty("conditionalNode");
    expect(JSON.stringify(node)).not.toContain("CONNECTION_REQUEST");
  });
  it("compares semantic wire values despite provider null optional metadata", () => {
    const node = serializeHeyReachStage({ ...spec, stage: "message" });
    expect(
      matchesHeyReachSequence({ ...node, conditionalNode: null }, node),
    ).toBe(true);
    expect(
      matchesHeyReachSequence(
        {
          ...node,
          payload: { messages: ["Changed"], fallbackMessage: "Changed" },
        },
        node,
      ),
    ).toBe(false);
  });
});

describe("HeyReach inactive campaign adapter", () => {
  it("uses the explicit Toronto seven-day schedule and single sender and inactive graph on Create", async () => {
    const { port, fetchApi } = setup([
      Response.json({ ...emptyList, campaignIds: [] }),
      Response.json({ campaignId: 999 }),
    ]);
    expect(await port.createDraft(spec, context())).toEqual({
      outcome: "accepted",
      externalId: "999",
    });
    const request = fetchApi.mock.calls[1]![1];
    const body = JSON.parse(String(request?.body));
    expect(body).toMatchObject({
      linkedInAccountIds: [789],
      schedule: heyReachTorontoSchedule,
    });
    expect(body.sequence).toEqual(serializeHeyReachStage(spec));
    expect(fetchApi.mock.calls.map(([url]) => String(url))).not.toContain(
      expect.stringContaining("StartCampaign"),
    );
  });
  it("sends both blacklist protections and every exclusion on settings replacement", async () => {
    const { port, fetchApi } = setup([
      ...preflight(),
      new Response(null, { status: 204 }),
    ]);
    expect(
      await port.writeSettings(
        { campaignId: "999", specification: spec },
        context(),
      ),
    ).toEqual({ outcome: "accepted", externalId: "999" });
    expect(JSON.parse(String(fetchApi.mock.calls[2]![1]?.body))).toMatchObject({
      campaignId: 999,
      excludeFromLeadBlacklist: true,
      excludeFromCompanyBlacklist: true,
      excludeContactedFromOtherCampaigns: true,
      excludeHasOtherAccConversations: true,
      excludeContactedFromSenderInOtherCampaign: true,
      excludeListId: null,
    });
  });
  it("refuses configured workspace mismatch and invalid note length before a socket", async () => {
    const { port, fetchApi } = setup([]);
    expect(
      (await port.createDraft({ ...spec, workspaceId: "999" }, context()))
        .outcome,
    ).toBe("rejected");
    expect(
      (
        await port.createDraft(
          { ...spec, providerText: "x".repeat(301) },
          context(),
        )
      ).outcome,
    ).toBe("rejected");
    expect(
      (
        await port.createDraft(
          { ...spec, providerText: "Hi {sender_name}" },
          context(),
        )
      ).outcome,
    ).toBe("rejected");
    expect(
      (
        await port.createDraft(
          { ...spec, providerText: "<p>Hello</p>" },
          context(),
        )
      ).outcome,
    ).toBe("rejected");
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("refuses noncanonical immutable names instead of validating one payload and sending another", async () => {
    const { port, fetchApi } = setup([]);
    expect(
      (await port.createDraft({ ...spec, name: "  Valid name  " }, context()))
        .outcome,
    ).toBe("rejected");
    expect(
      (
        await port.createDraft(
          { ...spec, name: " ".repeat(1000) + "Valid name" },
          context(),
        )
      ).outcome,
    ).toBe("rejected");
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("holds an enrolled or paused campaign before sequence replacement", async () => {
    const { port, fetchApi } = setup([
      Response.json(emptyList),
      Response.json({
        ...campaign(),
        status: "PAUSED",
        progressStats: { totalUsers: 1 },
      }),
    ]);
    expect(
      await port.writeSequence(
        { campaignId: "999", specification: spec },
        context(),
      ),
    ).toMatchObject({
      outcome: "rejected",
      kind: "conflict",
      retryable: false,
    });
    expect(
      fetchApi.mock.calls.every(([, request]) => request?.method === "GET"),
    ).toBe(true);
  });
  it("holds a list that belongs to another campaign before Create", async () => {
    const { port, fetchApi } = setup([Response.json(emptyList)]);
    expect(await port.createDraft(spec, context())).toMatchObject({
      outcome: "rejected",
      kind: "conflict",
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
  it("returns ambiguous on lost or malformed Create response without replay", async () => {
    const malformed = setup([
      Response.json({ ...emptyList, campaignIds: [] }),
      Response.json({ wrongId: 999 }),
    ]);
    expect((await malformed.port.createDraft(spec, context())).outcome).toBe(
      "ambiguous",
    );
    expect(malformed.fetchApi).toHaveBeenCalledTimes(2);
    const lost = setup([Response.json({ ...emptyList, campaignIds: [] })]);
    lost.fetchApi.mockRejectedValueOnce(new Error("private upstream details"));
    expect((await lost.port.createDraft(spec, context())).outcome).toBe(
      "ambiguous",
    );
    expect(lost.fetchApi).toHaveBeenCalledTimes(2);
  });
  it("reports missing schedule readback separately from a matched draft", async () => {
    const { port } = setup([
      Response.json(campaign()),
      Response.json(emptyList),
      Response.json(serializeHeyReachStage(spec)),
    ]);
    expect(
      await port.inspectDraft(
        { campaignId: "999", specification: spec },
        context(),
      ),
    ).toEqual({
      outcome: "matched",
      campaignId: "999",
      scheduleVerification: "unavailable",
    });
  });
  it("requires exact sequence, exclusions and source identity", async () => {
    const settings = setup([
      Response.json({ ...campaign(), excludeFromLeadBlacklist: false }),
      Response.json(emptyList),
    ]);
    expect(
      await settings.port.inspectDraft(
        { campaignId: "999", specification: spec },
        context(),
      ),
    ).toEqual({ outcome: "mismatch", reason: "settings" });
    const wrongSender = setup([
      Response.json({ ...campaign(), campaignAccountIds: [1000] }),
    ]);
    expect(
      await wrongSender.port.inspectDraft(
        { campaignId: "999", specification: spec },
        context(),
      ),
    ).toEqual({ outcome: "mismatch", reason: "campaign_identity" });
    const changedSequence = setup([
      Response.json(campaign()),
      Response.json(emptyList),
      Response.json(
        serializeHeyReachStage({ ...spec, providerText: "Changed" }),
      ),
    ]);
    expect(
      await changedSequence.port.inspectDraft(
        { campaignId: "999", specification: spec },
        context(),
      ),
    ).toEqual({ outcome: "mismatch", reason: "sequence" });
  });
  it("uses a bounded deadline and never calls Start, Resume or lead import", async () => {
    const { port, fetchApi } = setup([]);
    expect(
      (
        await port.createEmptyList(
          { workspaceId: "123", name: "Synthetic list" },
          { ...context(), deadline: new Date(0) },
        )
      ).outcome,
    ).toBe("ambiguous");
    expect(fetchApi).not.toHaveBeenCalled();
    expect(port).not.toHaveProperty("start");
    expect(port).not.toHaveProperty("resume");
    expect(port).not.toHaveProperty("addLeads");
  });
  it("recovers campaign create only with exact graph reference and exclusive empty source", async () => {
    const item = {
      id: 999,
      name: spec.name,
      linkedInUserListId: 456,
      campaignAccountIds: [789],
    };
    const good = setup([
      Response.json({ totalCount: 1, items: [item] }),
      Response.json(campaign()),
      Response.json(emptyList),
      Response.json(serializeHeyReachStage(spec)),
    ]);
    expect(await good.port.findCreatedDraft(spec, context())).toMatchObject({
      state: "confirmed",
      externalId: "999",
    });
    const wrong = setup([
      Response.json({ totalCount: 1, items: [item] }),
      Response.json(campaign()),
      Response.json(emptyList),
      Response.json(
        serializeHeyReachStage({ ...spec, externalReference: "other_stage" }),
      ),
    ]);
    expect((await wrong.port.findCreatedDraft(spec, context())).state).toBe(
      "indeterminate",
    );
  });
  it("holds duplicate or incomplete same-name campaign matches without adopting either", async () => {
    const item = {
      id: 999,
      name: spec.name,
      linkedInUserListId: 456,
      campaignAccountIds: [789],
    };
    for (const result of [
      { totalCount: 2, items: [item, { ...item, id: 1000 }] },
      { totalCount: 11, items: [item] },
    ]) {
      const s = setup([Response.json(result)]);
      expect((await s.port.findCreatedDraft(spec, context())).state).toBe(
        "indeterminate",
      );
      expect(s.fetchApi).toHaveBeenCalledTimes(1);
    }
  });
});

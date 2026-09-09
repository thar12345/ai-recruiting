import { describe, expect, it } from "vitest";

import {
  acceptedAdd,
  createFakeSendingCampaign,
  FakeSendingCallError,
  leadPage,
  leadSnapshot,
  type FakeSendingEntry,
} from "./release-provider-fake.js";

const context = {
  correlationId: "correlation-one",
  deadline: new Date("2026-09-14T15:00:30Z"),
  idempotencyKey: "v1|instantly_leads_add|batch-one",
  providerConnectionId: "connection-one",
  reconciliationTag: "batch-one",
};

const leads = [
  {
    enrollmentId: "enrollment-a",
    email: "a@example.test",
    firstName: "A",
    lastName: null,
  },
  {
    enrollmentId: "enrollment-b",
    email: "b@example.test",
    firstName: "B",
    lastName: null,
  },
];
const markDispatched = async () => ({ outcome: "marked" as const });

/**
 * The harness is an instrument, so it is tested on cases whose answer is known
 * before anything trusts it on a case whose answer is not. Every property here
 * is one a silently-optimistic fake would get wrong.
 */
describe("fake sending campaign", () => {
  it("records an entry but no dispatch when the request never leaves", async () => {
    const fake = createFakeSendingCampaign({
      addLeads: [{ interrupt: "before_request" }],
    });

    await expect(
      fake.port.addLeads(
        { campaignId: "provider-campaign-one", leads },
        context,
        markDispatched,
      ),
    ).resolves.toEqual({
      outcome: "not_dispatched",
      reasonCode: "transport_failed_before_request",
    });

    // Both halves. The first proves the orchestration reached the call site;
    // without it the second would pass for code that never ran.
    expect(fake.callsTo("addLeads")).toHaveLength(1);
    expect(fake.dispatchesTo("addLeads")).toHaveLength(0);
  });

  it("records a dispatch when the request left and the response was lost", async () => {
    const fake = createFakeSendingCampaign({
      addLeads: [{ interrupt: "after_request" }],
    });

    const failure = await fake.port
      .addLeads(
        { campaignId: "provider-campaign-one", leads },
        context,
        markDispatched,
      )
      .catch((cause: unknown) => cause);

    expect(failure).toBeInstanceOf(FakeSendingCallError);
    expect((failure as FakeSendingCallError).dispatched).toBe(true);
    expect(fake.callsTo("addLeads")).toHaveLength(1);
    expect(fake.dispatchesTo("addLeads")).toHaveLength(1);
  });

  it("distinguishes the two interrupts, which is the point of the fake", async () => {
    const before = createFakeSendingCampaign({
      addLeads: [{ interrupt: "before_request" }],
    });
    const after = createFakeSendingCampaign({
      addLeads: [{ interrupt: "after_request" }],
    });
    const call = (fake: ReturnType<typeof createFakeSendingCampaign>) =>
      fake.port
        .addLeads(
          { campaignId: "provider-campaign-one", leads },
          context,
          markDispatched,
        )
        .catch(() => undefined);

    await Promise.all([call(before), call(after)]);

    // The typed outcome and transport evidence distinguish the safe replay.
    expect(before.dispatches).toHaveLength(0);
    expect(after.dispatches).toHaveLength(1);
  });

  it("runs the interleaving hook after the dispatch and before the outcome", async () => {
    const order: string[] = [];
    const fake = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      duringRequest: (entry: FakeSendingEntry) => {
        order.push(`during:${entry.method}:${fake.dispatches.length}`);
      },
    });

    const result = await fake.port.addLeads(
      { campaignId: "provider-campaign-one", leads },
      context,
      markDispatched,
    );
    order.push("resolved");

    // The hook sees the dispatch already recorded: it runs at the instant the
    // request is genuinely in flight, not before it and not after it resolved.
    expect(order).toEqual(["during:addLeads:1", "resolved"]);
    expect(result.outcome).toBe("accepted");
  });

  it("runs the hook for a lost response but not for a request that never left", async () => {
    const fired: string[] = [];
    const lost = createFakeSendingCampaign({
      addLeads: [{ interrupt: "after_request" }],
      duringRequest: () => void fired.push("lost"),
    });
    const never = createFakeSendingCampaign({
      addLeads: [{ interrupt: "before_request" }],
      duringRequest: () => void fired.push("never"),
    });

    await lost.port
      .addLeads(
        { campaignId: "provider-campaign-one", leads },
        context,
        markDispatched,
      )
      .catch(() => undefined);
    await never.port
      .addLeads(
        { campaignId: "provider-campaign-one", leads },
        context,
        markDispatched,
      )
      .catch(() => undefined);

    // Suppression committed while a call is in flight must still land for the
    // call whose request left. A request that never left has no such window.
    expect(fired).toEqual(["lost"]);
  });

  it("carries the frozen subjects and the effect key through for assertion", async () => {
    const fake = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
    });

    await fake.port.addLeads(
      { campaignId: "provider-campaign-one", leads },
      context,
      markDispatched,
    );

    expect(fake.dispatchesTo("addLeads")[0]).toEqual({
      method: "addLeads",
      campaignId: "provider-campaign-one",
      subjects: ["enrollment-a", "enrollment-b"],
      correlationId: "correlation-one",
      idempotencyKey: "v1|instantly_leads_add|batch-one",
    });
  });

  it("consumes one scripted behaviour per call rather than repeating the first", async () => {
    const fake = createFakeSendingCampaign({
      addLeads: [
        { interrupt: null, result: acceptedAdd(2) },
        { interrupt: "after_request" },
      ],
    });

    const first = await fake.port.addLeads(
      { campaignId: "provider-campaign-one", leads },
      context,
      markDispatched,
    );
    const second = await fake.port
      .addLeads(
        { campaignId: "provider-campaign-one", leads },
        context,
        markDispatched,
      )
      .catch((cause: unknown) => cause);

    expect(first.outcome).toBe("accepted");
    expect(second).toBeInstanceOf(FakeSendingCallError);
  });

  it("throws rather than inventing a success when the script runs out", async () => {
    // The failing-optimistically hazard, asserted directly. A fake that
    // answered a second unplanned add with a default success would let a
    // duplicate-add bug through as a pass.
    const fake = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
    });

    await fake.port.addLeads(
      { campaignId: "provider-campaign-one", leads },
      context,
      markDispatched,
    );

    await expect(
      fake.port.addLeads(
        { campaignId: "provider-campaign-one", leads },
        context,
        markDispatched,
      ),
    ).rejects.toThrow(/no scripted addLeads call at index 1/);
    expect(fake.dispatchesTo("addLeads")).toHaveLength(1);
  });

  it("throws on a method the release path has no business calling", async () => {
    const fake = createFakeSendingCampaign({});
    await expect(
      fake.port.activateCampaign("provider-campaign-one", context),
    ).rejects.toThrow(/does not script activateCampaign/);
  });

  it("scripts a listing that omits a lead and one that is truncated", async () => {
    const fake = createFakeSendingCampaign({
      listLeads: [
        {
          interrupt: null,
          result: leadPage([
            leadSnapshot({
              enrollmentId: "enrollment-a",
              email: "a@example.test",
            }),
          ]),
        },
        {
          interrupt: null,
          result: leadPage(
            [
              leadSnapshot({
                enrollmentId: "enrollment-b",
                email: "b@example.test",
              }),
            ],
            "more",
          ),
        },
      ],
    });
    const request = {
      campaignId: "provider-campaign-one",
      emails: ["a@example.test", "b@example.test"],
      cursor: null,
      limit: 100,
      previousCursors: [],
    };

    const complete = await fake.port.listLeads(request, context);
    const truncated = await fake.port.listLeads(request, context);

    expect(complete.outcome === "accepted" && complete.value.pagination).toBe(
      "exhausted",
    );
    expect(truncated.outcome === "accepted" && truncated.value.pagination).toBe(
      "more",
    );
  });
});

import { describe, expect, it } from "vitest";

import { runSendingReleaseSweep } from "../../src/sending/release-sweep.ts";
import {
  acceptedAdd,
  createFakeSendingCampaign,
  leadPage,
  leadSnapshot,
} from "./release-provider-fake.js";
import {
  batch,
  claimed,
  createFakeReleaseStore,
  opening,
} from "./release-store-fake.js";

const clock = { now: () => new Date("2026-09-14T15:00:00Z") };
const options = {
  correlationId: "correlation-one",
  deadlineMs: 200_000,
  batchLimit: 50,
  campaignLimit: 50,
  memberLimit: 100,
  leaseSeconds: 120,
};

let minted = 0;
const tokens = {
  ownerToken: () => `owner-${(minted += 1)}`,
  effectToken: () => `effect-${(minted += 1)}`,
  runId: () => "run-one",
};

const bothLeads = [
  leadSnapshot({
    enrollmentId: "enrollment-a",
    email: "a@example.test",
    campaignId: "instantly-campaign-one",
  }),
  leadSnapshot({
    enrollmentId: "enrollment-b",
    email: "b@example.test",
    campaignId: "instantly-campaign-one",
  }),
];

describe("runSendingReleaseSweep", () => {
  it("recovers an unfinished batch before it considers any fresh demand", async () => {
    const store = createFakeReleaseStore({
      open: [
        {
          batchId: "batch-open",
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          state: "prepared",
          unsettledCount: 2,
        },
      ],
      batches: [batch({ batchId: "batch-open" })],
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
      ],
      openings: { "provider-campaign-one": opening() },
      releaseMembers: [
        {
          outcome: "released",
          batchId: "batch-new",
          releasedCount: 2,
          ledgerDay: "2026-09-14",
        },
      ],
    });
    const provider = createFakeSendingCampaign({
      // The recovered batch reads back; the new batch adds and reads back.
      listLeads: [
        { interrupt: null, result: leadPage(bothLeads) },
        { interrupt: null, result: leadPage(bothLeads) },
      ],
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
    });
    store.suppress("never", []);

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );

    // Order, by command sequence. Recovery precedes admission: the open batch
    // is loaded before any opening is read and before anything is released.
    // Reading the campaign list first is not admission -- it carries the
    // generation every control is minted against and decides nothing.
    const order = store.calls.map((call) => call.command);
    expect(order.indexOf("loadReleaseBatch")).toBeLessThan(
      order.indexOf("loadReleaseOpening"),
    );
    expect(order.indexOf("loadReleaseBatch")).toBeLessThan(
      order.indexOf("releaseMembers"),
    );
    expect(summary.batchesRecovered).toBe(1);
    expect(summary.batchesReleased).toBe(1);
  });

  it("renews the day for outstanding follow-ups and releases nothing", async () => {
    const store = createFakeReleaseStore({
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
      ],
      openings: {
        "provider-campaign-one": opening({
          outstandingFollowUps: 4,
          queuedEligible: 0,
          remainingCapacity: 0,
          dayAuthorized: false,
          openingState: "day_not_authorized",
        }),
      },
    });
    const provider = createFakeSendingCampaign({});

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );

    // The opening was reached and the renewal was asked for, with no release.
    expect(store.callsTo("loadReleaseOpening")).toHaveLength(1);
    expect(store.callsTo("requestDayAuthorization")[0]?.detail).toMatchObject({
      ledgerDay: "2026-09-14",
      desiredGeneration: 4,
    });
    expect(summary.daysRenewed).toBe(1);
    expect(store.callsTo("releaseMembers")).toHaveLength(0);
    expect(provider.entries).toHaveLength(0);
  });

  it("does not release under a day it has only just asked for", async () => {
    // Renewal requests the transition; the day becomes authorized when the
    // ordered owner configures and reads it back. Releasing here would send
    // under an authorization nobody confirmed.
    const store = createFakeReleaseStore({
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
      ],
      openings: {
        "provider-campaign-one": opening({
          queuedEligible: 5,
          dayAuthorized: false,
          openingState: "day_not_authorized",
        }),
      },
    });
    const provider = createFakeSendingCampaign({});

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );

    expect(summary.daysRenewed).toBe(1);
    expect(store.callsTo("releaseMembers")).toHaveLength(0);
    expect(provider.dispatches).toHaveLength(0);
  });

  it("adds nothing anywhere when the composition is inactive", async () => {
    const store = createFakeReleaseStore({
      open: [
        {
          batchId: "batch-open",
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          state: "prepared",
          unsettledCount: 2,
        },
      ],
      batches: [
        batch({ batchId: "batch-open" }),
        batch({ batchId: "batch-new" }),
      ],
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
      ],
      openings: { "provider-campaign-one": opening() },
      releaseMembers: [
        {
          outcome: "released",
          batchId: "batch-new",
          releasedCount: 2,
          ledgerDay: "2026-09-14",
        },
      ],
    });

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: null },
      options,
      tokens,
      clock,
    );

    // Recovery discovery still ran, but fresh admission and day transitions
    // are refused before either can create a liability with no consumer.
    expect(store.callsTo("listOpenReleaseBatches")).toHaveLength(1);
    expect(summary.batchesRecovered).toBe(1);
    expect(summary.campaignsConsidered).toBe(0);
    expect(summary.compositionInactive).toBe(1);
    expect(store.callsTo("listReleaseCampaigns")).toHaveLength(0);
    expect(store.callsTo("releaseMembers")).toHaveLength(0);
    expect(store.callsTo("claimLeadsAddControl")).toHaveLength(0);
    expect(store.settlements).toHaveLength(0);
  });

  it("reclaims the same ordered control identity after an interrupted run", async () => {
    const openBatch = batch({ batchId: "batch-stable" });
    const store = createFakeReleaseStore({
      open: [
        {
          batchId: openBatch.batchId,
          providerCampaignId: openBatch.providerCampaignId,
          sendingInboxId: openBatch.sendingInboxId,
          state: "prepared",
          unsettledCount: 2,
        },
      ],
      batches: [openBatch],
      claim: [claimed("reconcile")],
    });
    const provider = createFakeSendingCampaign({
      listLeads: [
        { interrupt: null, result: leadPage(bothLeads) },
        { interrupt: null, result: leadPage(bothLeads) },
      ],
    });

    await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );
    await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );

    expect(
      store
        .callsTo("enqueueLeadsAddControl")
        .map((call) => call.detail.requestId),
    ).toEqual(["batch-stable", "batch-stable"]);
  });

  it("stops the sweep when a provider refusal is retryable", async () => {
    const store = createFakeReleaseStore({
      open: [
        {
          batchId: "batch-rate-limited",
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          state: "prepared",
          unsettledCount: 2,
        },
      ],
      batches: [batch({ batchId: "batch-rate-limited" })],
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
      ],
    });
    const provider = createFakeSendingCampaign({
      addLeads: [
        {
          interrupt: null,
          result: {
            outcome: "rejected",
            errorCode: "provider_rate_limited",
            kind: "rate_limited",
            retryable: true,
          },
        },
      ],
    });

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );

    expect(summary.retryableFailures).toBe(1);
    expect(summary.refused).toBe(1);
    expect(store.callsTo("listReleaseCampaigns")).toHaveLength(0);
  });

  it("resumes an outage-held batch before renewing a follow-up-only day", async () => {
    const store = createFakeReleaseStore({
      open: [
        {
          batchId: "batch-retry",
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          state: "prepared",
          unsettledCount: 2,
        },
      ],
      batches: [batch({ batchId: "batch-retry" })],
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
      ],
      openings: {
        "provider-campaign-one": opening({
          candidateMemberIds: [],
          dayAuthorized: false,
          openingState: "day_not_authorized",
          outstandingFollowUps: 2,
          queuedEligible: 0,
          remainingCapacity: 0,
        }),
      },
    });
    const provider = createFakeSendingCampaign({
      addLeads: [
        {
          interrupt: null,
          result: {
            outcome: "rejected",
            errorCode: "provider_rate_limited",
            kind: "rate_limited",
            retryable: true,
          },
        },
        { interrupt: null, result: acceptedAdd(2) },
      ],
      listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
    });

    const interrupted = await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );
    expect(interrupted.retryableFailures).toBe(1);
    expect(store.callsTo("requestDayAuthorization")).toHaveLength(0);

    const resumed = await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );
    const secondRunCalls = store.calls.slice(
      store.calls.findLastIndex(
        (call) => call.command === "listOpenReleaseBatches",
      ),
    );
    expect(resumed).toMatchObject({ batchesRecovered: 1, daysRenewed: 1 });
    expect(
      secondRunCalls.findIndex((call) => call.command === "loadReleaseBatch"),
    ).toBeLessThan(
      secondRunCalls.findIndex(
        (call) => call.command === "requestDayAuthorization",
      ),
    );
    expect(store.callsTo("releaseMembers")).toHaveLength(0);
  });

  it("stops fresh admission after a permanent provider refusal", async () => {
    const store = createFakeReleaseStore({
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
        {
          providerCampaignId: "provider-campaign-two",
          sendingInboxId: "mailbox-two",
          desiredGeneration: 2,
        },
      ],
      openings: {
        "provider-campaign-one": opening(),
        "provider-campaign-two": opening({
          providerCampaignId: "provider-campaign-two",
          sendingInboxId: "mailbox-two",
        }),
      },
      releaseMembers: [
        {
          outcome: "released",
          batchId: "batch-terminal",
          releasedCount: 2,
          ledgerDay: "2026-09-14",
        },
      ],
      batches: [batch({ batchId: "batch-terminal" })],
    });
    const provider = createFakeSendingCampaign({
      addLeads: [
        {
          interrupt: null,
          result: {
            outcome: "rejected",
            errorCode: "provider_campaign_disabled",
            kind: "permanent",
            retryable: false,
          },
        },
      ],
    });

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );

    expect(summary.refused).toBe(1);
    expect(summary.batchesReleased).toBe(1);
    expect(store.callsTo("settleTerminalLeadsAddFailure")).toHaveLength(1);
    expect(store.callsTo("loadReleaseOpening")).toHaveLength(1);
    expect(store.callsTo("releaseMembers")).toHaveLength(1);
  });

  it("keyset-pages every recovery batch instead of repeating a fixed prefix", async () => {
    const cursorA = {
      observedAt: "2026-09-14T14:00:00.000Z",
      id: "batch-a",
    };
    const cursorB = {
      observedAt: "2026-09-14T14:01:00.000Z",
      id: "batch-b",
    };
    const store = createFakeReleaseStore({
      openPages: [
        [
          {
            batchId: "batch-a",
            providerCampaignId: "provider-campaign-one",
            sendingInboxId: "mailbox-one",
            state: "prepared",
            unsettledCount: 2,
            scanCursor: cursorA,
          },
        ],
        [
          {
            batchId: "batch-b",
            providerCampaignId: "provider-campaign-one",
            sendingInboxId: "mailbox-one",
            state: "prepared",
            unsettledCount: 2,
            scanCursor: cursorB,
          },
        ],
        [],
      ],
      batches: [batch({ batchId: "batch-a" }), batch({ batchId: "batch-b" })],
    });

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: null },
      { ...options, batchLimit: 1 },
      tokens,
      clock,
    );

    expect(summary.batchesRecovered).toBe(2);
    expect(store.callsTo("listOpenReleaseBatches")).toHaveLength(3);
    expect(
      store.callsTo("loadReleaseBatch").map((call) => call.batchId),
    ).toEqual(["batch-a", "batch-b"]);
  });

  it("keyset-pages every release campaign instead of repeating a fixed prefix", async () => {
    const store = createFakeReleaseStore({
      campaignPages: [
        [
          {
            providerCampaignId: "provider-campaign-one",
            sendingInboxId: "mailbox-one",
            desiredGeneration: 4,
            scanCursor: {
              observedAt: null,
              id: "provider-campaign-one",
            },
          },
        ],
        [
          {
            providerCampaignId: "provider-campaign-two",
            sendingInboxId: "mailbox-two",
            desiredGeneration: 4,
            scanCursor: {
              observedAt: "2026-09-14T14:00:00.000Z",
              id: "provider-campaign-two",
            },
          },
        ],
        [],
      ],
      openings: {
        "provider-campaign-one": opening({
          queuedEligible: 0,
          candidateMemberIds: [],
        }),
        "provider-campaign-two": opening({
          providerCampaignId: "provider-campaign-two",
          sendingInboxId: "mailbox-two",
          queuedEligible: 0,
          candidateMemberIds: [],
        }),
      },
    });

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: createFakeSendingCampaign({}).port },
      { ...options, campaignLimit: 1 },
      tokens,
      clock,
    );

    expect(summary.campaignsConsidered).toBe(2);
    expect(store.callsTo("listReleaseCampaigns")).toHaveLength(3);
  });

  it("replays one slot key per opening so a repeat spends no new capacity", async () => {
    const store = createFakeReleaseStore({
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
      ],
      openings: { "provider-campaign-one": opening() },
      releaseMembers: [
        {
          outcome: "released",
          batchId: "batch-new",
          releasedCount: 2,
          ledgerDay: "2026-09-14",
        },
      ],
      batches: [batch({ batchId: "batch-new" })],
    });
    const provider = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
    });

    await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      options,
      tokens,
      clock,
    );

    const call = store.callsTo("releaseMembers")[0]?.detail;
    // The mailbox, run and slot are the replay key. It is derived from the
    // opening rather than minted per attempt, so a retry is the same release.
    expect(call).toMatchObject({
      runId: "run-one",
      sendingInboxId: "mailbox-one",
      slotKey: "2026-09-14|2",
    });
  });

  it("stops between units of work when the budget is spent", async () => {
    let nowMs = Date.parse("2026-09-14T15:00:00Z");
    const store = createFakeReleaseStore({
      campaigns: [
        {
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          desiredGeneration: 4,
        },
      ],
      open: [
        {
          batchId: "batch-a",
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          state: "prepared",
          unsettledCount: 1,
        },
        {
          batchId: "batch-b",
          providerCampaignId: "provider-campaign-one",
          sendingInboxId: "mailbox-one",
          state: "prepared",
          unsettledCount: 1,
        },
      ],
      batches: [batch({ batchId: "batch-a" }), batch({ batchId: "batch-b" })],
    });
    const provider = createFakeSendingCampaign({
      // One scripted call each. If the budget failed to stop the sweep, the
      // second batch would exhaust the script and the fake would throw rather
      // than quietly return a success.
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
      // Time passes where it really passes: across the provider call.
      duringRequest: (entry) => {
        if (entry.method === "addLeads") nowMs += 10_000;
      },
    });

    const summary = await runSendingReleaseSweep(
      { store: store.store, provider: provider.port },
      { ...options, deadlineMs: 5_000 },
      tokens,
      { now: () => new Date(nowMs) },
    );

    expect(summary.batchesRecovered).toBe(1);
    // The second batch was never started, rather than half-attempted.
    expect(store.callsTo("loadReleaseBatch")).toHaveLength(1);
  });
});

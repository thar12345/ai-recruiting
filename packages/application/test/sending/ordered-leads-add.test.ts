import { describe, expect, it, vi } from "vitest";

import { runOrderedLeadsAdd } from "../../src/sending/ordered-leads-add.ts";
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
  member,
} from "./release-store-fake.js";

const clock = { now: () => new Date("2026-09-14T15:00:00Z") };
const command = {
  batchId: "batch-one",
  controlRequestId: "control-request-one",
  ownerToken: "owner-token-one",
  effectToken: "effect-token-one",
  correlationId: "correlation-one",
  leaseSeconds: 120,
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

/**
 * The crash matrix. Each cell names the interruption point rather than
 * simulating one with an error: `before_request` means the request never left
 * the process, `after_request` means it left and the response was lost, and the
 * provider fake records those as different facts.
 */
describe("runOrderedLeadsAdd", () => {
  it("reloads a terminal not-dispatched batch without reopening any work", async () => {
    const store = createFakeReleaseStore({
      batches: [
        batch({
          batchId: command.batchId,
          state: "failed",
          members: [
            member({
              sequenceEnrollmentId: "enrollment-a",
              normalizedEmail: "a@example.test",
              outcome: "not_dispatched",
            }),
          ],
        }),
      ],
    });
    const provider = createFakeSendingCampaign({});

    await expect(
      runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      ),
    ).resolves.toEqual({
      outcome: "reconciled",
      batchId: command.batchId,
      accepted: 0,
      listingComplete: true,
    });
    expect(store.calls.map((call) => call.command)).toEqual([
      "loadReleaseBatch",
    ]);
    expect(provider.callsTo("addLeads")).toHaveLength(0);
    expect(provider.callsTo("listLeads")).toHaveLength(0);
  });

  it("matches provider addresses using canonical case-insensitive identity", async () => {
    const store = createFakeReleaseStore({
      batches: [batch({ batchId: "batch-one" })],
      claim: [claimed("reconcile")],
    });
    const provider = createFakeSendingCampaign({
      listLeads: [
        {
          interrupt: null,
          result: leadPage(
            bothLeads.map((lead) => ({
              ...lead,
              email: lead.email?.toUpperCase() ?? null,
            })),
          ),
        },
      ],
    });

    await runOrderedLeadsAdd(
      { store: store.store, provider: provider.port },
      command,
      clock,
    );

    expect(store.settlements[0]?.resolution).toBe("confirmed");
    expect(
      store.enrollmentSettlements[0]?.items.map((item) => item.normalizedEmail),
    ).toEqual(["a@example.test", "b@example.test"]);
    expect(provider.callsTo("addLeads")).toHaveLength(0);
  });

  it.each([false, true])(
    "keeps two provider IDs for one enrollment ambiguous (across pages: %s)",
    async (acrossPages) => {
      const first = bothLeads[0]!;
      const duplicate = { ...first, id: "different-provider-lead" };
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
        claim: [claimed("reconcile")],
      });
      const provider = createFakeSendingCampaign({
        listLeads: acrossPages
          ? [
              { interrupt: null, result: leadPage([first], "more") },
              { interrupt: null, result: leadPage([duplicate, bothLeads[1]!]) },
            ]
          : [{ interrupt: null, result: leadPage([...bothLeads, duplicate]) }],
      });

      await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(store.settlements[0]?.resolution).toBe("ambiguous");
      expect(store.enrollmentSettlements[0]?.items).toMatchObject([
        {
          sequenceEnrollmentId: "enrollment-a",
          outcome: "not_observed",
          providerLeadId: null,
        },
        { sequenceEnrollmentId: "enrollment-b", outcome: "accepted" },
      ]);
      expect(provider.callsTo("addLeads")).toHaveLength(0);
    },
  );

  it.each([false, true])(
    "deduplicates repeated provider IDs only when identity agrees (conflicting identity: %s)",
    async (conflictingIdentity) => {
      const first = bothLeads[0]!;
      const repeated = conflictingIdentity
        ? { ...bothLeads[1]!, id: first.id }
        : { ...first };
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
        claim: [claimed("reconcile")],
      });
      const provider = createFakeSendingCampaign({
        listLeads: [
          { interrupt: null, result: leadPage([first], "more") },
          {
            interrupt: null,
            result: leadPage(
              conflictingIdentity ? [repeated] : [repeated, bothLeads[1]!],
            ),
          },
        ],
      });

      await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(store.settlements[0]?.resolution).toBe(
        conflictingIdentity ? "ambiguous" : "confirmed",
      );
      expect(
        store.enrollmentSettlements[0]?.items.map((item) => item.outcome),
      ).toEqual(
        conflictingIdentity
          ? ["not_observed", "not_observed"]
          : ["accepted", "accepted"],
      );
      expect(provider.callsTo("addLeads")).toHaveLength(0);
    },
  );

  it.each([
    "authorization_expired",
    "authorization_revoked",
    "prior_role_contact",
    "concurrent_outreach",
    "outcome_uncertain",
  ] as const)(
    "does not add leads when release authority is %s",
    async (reason) => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      store.store.admit = vi
        .fn()
        .mockResolvedValue({ outcome: "denied", reason });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      });

      await expect(
        runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        ),
      ).resolves.toEqual({
        outcome: "refused_before_dispatch",
        batchId: "batch-one",
        reason: `release_authority_${reason}`,
      });

      expect(store.store.admit).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: "leads_add",
          controlRequestId: command.controlRequestId,
          effectSubjectId: command.batchId,
        }),
      );
      expect(provider.callsTo("addLeads")).toHaveLength(0);
      expect(store.callsTo("retryLeadsAddControl")).toHaveLength(1);
    },
  );

  it.each([
    [{ outcome: "unavailable", cause: "database_timeout" }, "timeout"],
    [{ outcome: "unavailable" }, "unavailable"],
  ] as const)(
    "releases the claim without reaching the provider when admission returns %j",
    async (admission, failure) => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      store.store.admit = vi.fn().mockResolvedValue(admission);
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      });

      await expect(
        runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        ),
      ).resolves.toEqual({
        outcome: "refused_before_dispatch",
        batchId: "batch-one",
        reason: `release_authority_${failure}`,
      });

      expect(store.store.admit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ operation: "leads_add" }),
      );
      expect(provider.entries).toEqual([]);
      expect(store.callsTo("retryLeadsAddControl")).toEqual([
        expect.objectContaining({
          detail: {
            requestId: command.controlRequestId,
            ownerGeneration: 7,
            effectGeneration: 2,
          },
        }),
      ]);
      for (const settlement of [
        "markLeadsAddDispatched",
        "settleLeadsAddControl",
        "settleNotDispatchedLeadsAdd",
        "settleTerminalLeadsAddFailure",
        "settleLeadsAddBatch",
      ] as const)
        expect(store.callsTo(settlement)).toEqual([]);
    },
  );

  it("adds the frozen inputs once and settles by reading them back", async () => {
    const store = createFakeReleaseStore({
      batches: [batch({ batchId: "batch-one" })],
    });
    const provider = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
    });

    const result = await runOrderedLeadsAdd(
      { store: store.store, provider: provider.port },
      command,
      clock,
    );

    expect(result).toMatchObject({
      outcome: "added",
      batchId: "batch-one",
      accepted: 2,
      listingComplete: true,
    });
    expect(provider.dispatchesTo("addLeads")).toHaveLength(1);
    // The frozen inputs, not a re-read of the person.
    expect(provider.dispatchesTo("addLeads")[0]?.subjects).toEqual([
      "enrollment-a",
      "enrollment-b",
    ]);
    expect(store.settlements[0]?.resolution).toBe("confirmed");
  });

  it.each([
    "suppression_found",
    "prior_role_contact",
    "concurrent_outreach",
    "outcome_uncertain",
    "campaign_not_live",
    "outside_window",
  ] as const)(
    "does not dispatch when %s becomes true while effect admission waits",
    async (reason) => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      let admitted = false;
      const checkSafety = store.store.checkReleaseSafety;
      store.store.checkReleaseSafety = async (input) => {
        const checked = await checkSafety(input);
        return admitted && reason !== "suppression_found"
          ? { reason }
          : checked;
      };
      store.store.admit = vi.fn(async () => {
        // The first safety read has passed. A commit/window change while the
        // admission transaction awaits its locks must still prevent transport.
        expect(store.callsTo("checkReleaseSafety")).toHaveLength(1);
        admitted = true;
        if (reason === "suppression_found")
          store.suppress("batch-one", ["enrollment-a"]);
        return { outcome: "admitted" as const, admissionId: "admission-one" };
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
        listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
      expect(result).toEqual({
        outcome: "refused_before_dispatch",
        batchId: "batch-one",
        reason,
      });
      expect(store.callsTo("markLeadsAddDispatched")).toHaveLength(0);
      expect(store.callsTo("settleNotDispatchedLeadsAdd")).toEqual([
        expect.objectContaining({
          batchId: "batch-one",
          detail: {
            requestId: command.controlRequestId,
            ownerToken: "owner-token-one",
            ownerGeneration: 7,
            effectToken: "effect-token-one",
            effectGeneration: 2,
          },
        }),
      ]);
      // The immutable effect is terminal, never released for another add.
      expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
      expect(store.settlements).toHaveLength(0);
      expect(provider.callsTo("listLeads")).toHaveLength(0);
    },
  );

  it("does not add after scoped admission expires during its final safety read", async () => {
    const store = createFakeReleaseStore({
      batches: [batch({ batchId: "batch-one" })],
    });
    let now = clock.now().valueOf();
    Object.defineProperty(store.store, "admissionPolicy", {
      value: "scoped_acceptance_v1",
    });
    store.store.admit = async () => ({
      outcome: "admitted",
      admissionId: "one",
      validUntil: now + 100,
    });
    const check = store.store.checkReleaseSafety;
    let checks = 0;
    store.store.checkReleaseSafety = async (input) => {
      const result = await check(input);
      if (++checks === 2) now += 100;
      return result;
    };
    const provider = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
    });
    const result = await runOrderedLeadsAdd(
      { store: store.store, provider: provider.port },
      command,
      { now: () => new Date(now) },
    );
    expect(result).toMatchObject({
      outcome: "refused_before_dispatch",
      reason: "release_authority_authorization_expired",
    });
    expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
    expect(store.callsTo("markLeadsAddDispatched")).toHaveLength(0);
    expect(store.callsTo("settleNotDispatchedLeadsAdd")).toHaveLength(1);
    expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
  });

  it("retains ambiguity if the final pre-dispatch safety read fails", async () => {
    const store = createFakeReleaseStore({
      batches: [batch({ batchId: "batch-one" })],
    });
    const checkSafety = store.store.checkReleaseSafety;
    store.store.admit = vi.fn(async () => {
      store.store.checkReleaseSafety = async () => {
        throw new Error("safety_read_unavailable");
      };
      return { outcome: "admitted" as const, admissionId: "admission-one" };
    });
    const provider = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
    });

    const result = await runOrderedLeadsAdd(
      { store: store.store, provider: provider.port },
      command,
      clock,
    );

    expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
    expect(result).toMatchObject({ outcome: "ambiguous" });
    expect(store.callsTo("markLeadsAddDispatched")).toHaveLength(0);
    expect(store.callsTo("settleNotDispatchedLeadsAdd")).toHaveLength(0);
    expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
    expect(store.settlements[0]?.resolution).toBe("ambiguous");

    // Recovery observes provider state; even a now-clear safety result cannot
    // turn the unknown outcome into permission for another physical add.
    store.store.checkReleaseSafety = checkSafety;
    store.store.claimLeadsAddControl = async () => ({
      outcome: "completed",
      resolution: "ambiguous",
    });
    const recoveryProvider = createFakeSendingCampaign({
      listLeads: [{ interrupt: null, result: leadPage([]) }],
    });
    await runOrderedLeadsAdd(
      { store: store.store, provider: recoveryProvider.port },
      command,
      clock,
    );
    expect(recoveryProvider.callsTo("addLeads")).toHaveLength(0);
    expect(recoveryProvider.callsTo("listLeads")).toHaveLength(1);
  });

  it("cannot settle a pre-dispatch safety refusal through a superseded claim", async () => {
    const store = createFakeReleaseStore({
      batches: [batch({ batchId: "batch-one" })],
      settleNotDispatched: [{ outcome: "stale" }],
    });
    store.store.admit = vi.fn(async () => {
      store.suppress("batch-one", ["enrollment-a"]);
      return { outcome: "admitted" as const, admissionId: "admission-one" };
    });
    const provider = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
    });

    await expect(
      runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      ),
    ).resolves.toEqual({
      outcome: "not_claimed",
      batchId: "batch-one",
      reason: "not_dispatched_settlement_stale",
    });
    expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
    expect(store.callsTo("settleNotDispatchedLeadsAdd")).toHaveLength(1);
    expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
    expect(store.settlements).toHaveLength(0);
    expect(store.enrollmentSettlements).toHaveLength(0);
  });

  it("makes the batch UUID the effect subject", async () => {
    const store = createFakeReleaseStore({
      batches: [batch({ batchId: "batch-one" })],
    });
    const provider = createFakeSendingCampaign({
      addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
    });

    await runOrderedLeadsAdd(
      { store: store.store, provider: provider.port },
      command,
      clock,
    );

    // The identity, not merely that some key was used.
    expect(provider.dispatchesTo("addLeads")[0]?.idempotencyKey).toBe(
      "v1|instantly_leads_add|batch-one",
    );
    expect(store.callsTo("enqueueLeadsAddControl")[0]?.batchId).toBe(
      "batch-one",
    );
  });

  it("uses the frozen database request hash after partial settlement", async () => {
    const frozenHash = "7".repeat(64);
    const full = createFakeReleaseStore({
      batches: [batch({ batchId: "batch-one", requestHash: frozenHash })],
      claim: [{ outcome: "in_flight" }],
    });
    const partial = createFakeReleaseStore({
      batches: [
        batch({
          batchId: "batch-one",
          requestHash: frozenHash,
          members: [
            member({
              sequenceEnrollmentId: "enrollment-a",
              normalizedEmail: "a@example.test",
              outcome: "accepted",
            }),
            member({
              sequenceEnrollmentId: "enrollment-b",
              normalizedEmail: "b@example.test",
            }),
          ],
        }),
      ],
      claim: [{ outcome: "in_flight" }],
    });

    await runOrderedLeadsAdd(
      { store: full.store, provider: createFakeSendingCampaign({}).port },
      command,
      clock,
    );
    await runOrderedLeadsAdd(
      { store: partial.store, provider: createFakeSendingCampaign({}).port },
      command,
      clock,
    );

    expect(
      partial.callsTo("enqueueLeadsAddControl")[0]?.detail.requestHash,
    ).toBe(frozenHash);
    expect(full.callsTo("enqueueLeadsAddControl")[0]?.detail.requestHash).toBe(
      frozenHash,
    );
  });

  describe("crash matrix", () => {
    it("terminally settles a typed provider non-dispatch", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      // Interrupted inside the adapter before the request was dispatched.
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: "before_request" }],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      // Both halves: the call site was reached, and no request left.
      expect(provider.callsTo("addLeads")).toHaveLength(1);
      expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
      // The adapter's typed result proves its transport was never entered.
      expect(result).toMatchObject({
        outcome: "refused_before_dispatch",
        batchId: "batch-one",
        reason: "transport_failed_before_request",
      });
      expect(store.callsTo("markLeadsAddDispatched")).toHaveLength(0);
      expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
      expect(store.callsTo("settleNotDispatchedLeadsAdd")).toHaveLength(1);
      expect(store.callsTo("settleNotDispatchedLeadsAdd")[0]).toMatchObject({
        batchId: "batch-one",
        detail: {
          requestId: command.controlRequestId,
          ownerToken: "owner-token-one",
          ownerGeneration: 7,
          effectToken: "effect-token-one",
          effectGeneration: 2,
        },
      });
      expect(store.settlements).toHaveLength(0);
    });

    it.each([
      "dispatch_boundary_invalid",
      "provider_deadline_expired_before_call",
    ])(
      "terminally settles typed provider non-dispatch reason %s",
      async (reasonCode) => {
        const store = createFakeReleaseStore({
          batches: [batch({ batchId: "batch-one" })],
        });
        const provider = createFakeSendingCampaign({
          addLeads: [{ interrupt: "before_request", errorCode: reasonCode }],
        });

        expect(
          await runOrderedLeadsAdd(
            { store: store.store, provider: provider.port },
            command,
            clock,
          ),
        ).toMatchObject({
          outcome: "refused_before_dispatch",
          reason: reasonCode,
        });
        expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
        expect(store.callsTo("markLeadsAddDispatched")).toHaveLength(0);
        expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
        expect(store.callsTo("settleNotDispatchedLeadsAdd")).toHaveLength(1);
        expect(store.settlements).toHaveLength(0);
      },
    );

    it("does not reopen the immutable batch after provider non-dispatch", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: "before_request" }],
      });

      expect(
        await runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        ),
      ).toMatchObject({ outcome: "refused_before_dispatch" });
      expect(provider.callsTo("addLeads")).toHaveLength(1);
      expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
      expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
      expect(store.callsTo("settleNotDispatchedLeadsAdd")).toHaveLength(1);
      expect(store.callsTo("markLeadsAddDispatched")).toHaveLength(0);
    });

    it("does not enter transport when the durable dispatch marker is stale", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
        markLeadsAdd: [{ outcome: "stale" }],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      });

      expect(
        await runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        ),
      ).toMatchObject({
        outcome: "refused_before_dispatch",
        reason: "dispatch_marker_stale",
      });
      expect(provider.callsTo("addLeads")).toHaveLength(1);
      expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
      expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
      expect(store.callsTo("settleNotDispatchedLeadsAdd")).toHaveLength(1);
    });

    it.each(["stale", "missing"] as const)(
      "fails closed when typed non-dispatch settlement is %s",
      async (outcome) => {
        const store = createFakeReleaseStore({
          batches: [batch({ batchId: "batch-one" })],
          settleNotDispatched: [{ outcome }],
        });
        const provider = createFakeSendingCampaign({
          addLeads: [{ interrupt: "before_request" }],
        });

        await expect(
          runOrderedLeadsAdd(
            { store: store.store, provider: provider.port },
            command,
            clock,
          ),
        ).resolves.toEqual({
          outcome: "not_claimed",
          batchId: "batch-one",
          reason: `not_dispatched_settlement_${outcome}`,
        });
        expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
        expect(store.callsTo("settleNotDispatchedLeadsAdd")).toHaveLength(1);
      },
    );

    it("keeps an untyped boundary failure ambiguous rather than replaying", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      store.store.markLeadsAddDispatched = vi.fn(async () => {
        throw new Error("synthetic_marker_failure");
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
      });

      expect(
        await runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        ),
      ).toMatchObject({ outcome: "ambiguous" });
      expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
      expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
      expect(store.settlements[0]?.resolution).toBe("ambiguous");
    });

    it("timeout after add: the request left, and the liability is retained", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      // Interrupted after the request was dispatched and before its response.
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: "after_request" }],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(provider.dispatchesTo("addLeads")).toHaveLength(1);
      expect(result).toMatchObject({ outcome: "ambiguous", dispatched: true });
      expect(store.settlements[0]?.resolution).toBe("ambiguous");
      // No enrollment was observed, so none may be settled either way.
      expect(store.enrollmentSettlements).toHaveLength(0);
    });

    it("delayed visibility: a complete listing that omits a lead refuses nothing", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
        // Complete, and one lead is simply not visible yet.
        listLeads: [{ interrupt: null, result: leadPage([bothLeads[0]!]) }],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      const items = store.enrollmentSettlements[0]?.items ?? [];
      expect(
        items.find((item) => item.sequenceEnrollmentId === "enrollment-b"),
      ).toMatchObject({ outcome: "not_observed" });
      // Absence is never refusal, however complete the listing claimed to be.
      expect(items.map((item) => item.outcome)).not.toContain(
        "definitely_refused",
      );
      expect(result).toMatchObject({ outcome: "added", accepted: 1 });
      expect(store.settlements[0]?.resolution).toBe("ambiguous");
    });

    it("partial pages: a truncated listing cannot settle the batch", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
        listLeads: [{ interrupt: null, result: leadPage(bothLeads, "more") }],
      });

      await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(store.enrollmentSettlements[0]?.listingComplete).toBe(false);
      expect(store.settlements[0]?.resolution).toBe("ambiguous");
      expect(
        store.enrollmentSettlements[0]?.items.map((item) => item.outcome),
      ).toEqual(["not_observed", "not_observed"]);
    });

    it.each([false, true])(
      "recovers an incomplete listing without adopting unseen conflicts or adding again (conflict: %s)",
      async (conflict) => {
        const first = bothLeads[0]!;
        const store = createFakeReleaseStore({
          batches: [
            batch({
              batchId: "batch-one",
              members: [
                member({
                  sequenceEnrollmentId: "enrollment-a",
                  normalizedEmail: "a@example.test",
                }),
              ],
            }),
          ],
          claim: [claimed("perform"), claimed("reconcile")],
        });
        const provider = createFakeSendingCampaign({
          addLeads: [{ interrupt: null, result: acceptedAdd(1) }],
          listLeads: [
            { interrupt: null, result: leadPage([first], "more") },
            { interrupt: "before_request" },
            {
              interrupt: null,
              result: leadPage(
                conflict
                  ? [first, { ...first, id: "different-provider-lead" }]
                  : [first],
              ),
            },
          ],
        });

        const initial = await runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        );
        expect(initial).toMatchObject({
          outcome: "added",
          accepted: 0,
          listingComplete: false,
        });
        expect(store.settlements[0]?.resolution).toBe("ambiguous");
        expect(store.enrollmentSettlements[0]?.items).toMatchObject([
          { outcome: "not_observed", providerLeadId: null },
        ]);

        const recovered = await runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        );
        expect(recovered).toMatchObject({
          outcome: "reconciled",
          accepted: conflict ? 0 : 1,
          listingComplete: true,
        });
        expect(store.settlements[1]?.resolution).toBe(
          conflict ? "ambiguous" : "confirmed",
        );
        expect(provider.callsTo("addLeads")).toHaveLength(1);
        expect(provider.dispatchesTo("addLeads")).toHaveLength(1);
        expect(store.callsTo("releaseMembers")).toHaveLength(0);
      },
    );

    it("follows every provider page before declaring readback complete", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
        listLeads: [
          {
            interrupt: null,
            result: leadPage([bothLeads[0]!], "more"),
          },
          { interrupt: null, result: leadPage([bothLeads[1]!]) },
        ],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(provider.callsTo("listLeads")).toHaveLength(2);
      expect(store.enrollmentSettlements[0]?.listingComplete).toBe(true);
      expect(store.settlements[0]?.resolution).toBe("confirmed");
      expect(result).toMatchObject({ outcome: "added", accepted: 2 });
    });

    it("takeover: a reconciling claim recovers the same batch without adding", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
        // The previous holder's lease lapsed; the effect claim was taken over.
        claim: [claimed("reconcile")],
      });
      const provider = createFakeSendingCampaign({
        listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      // Identity, not "a batch".
      expect(result).toMatchObject({
        outcome: "reconciled",
        batchId: "batch-one",
        accepted: 2,
      });
      expect(store.callsTo("loadReleaseBatch")[0]?.batchId).toBe("batch-one");
      expect(store.enrollmentSettlements[0]?.releaseBatchId).toBe("batch-one");
      // The whole point of reconcile mode: the provider may already have acted.
      expect(provider.callsTo("addLeads")).toHaveLength(0);
      expect(provider.dispatchesTo("addLeads")).toHaveLength(0);
    });

    it("reconciles a completed ambiguous control without adding again", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one", state: "ambiguous" })],
        claim: [{ outcome: "completed", resolution: "ambiguous" }],
      });
      const provider = createFakeSendingCampaign({
        listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(result).toMatchObject({
        outcome: "reconciled",
        batchId: "batch-one",
        accepted: 2,
      });
      expect(provider.callsTo("addLeads")).toHaveLength(0);
      expect(provider.callsTo("listLeads")).toHaveLength(1);
      expect(store.enrollmentSettlements).toHaveLength(1);
      expect(store.settlements).toHaveLength(0);
    });

    it("takeover keeps the mailbox sticky", async () => {
      const store = createFakeReleaseStore({
        batches: [
          batch({ batchId: "batch-one", sendingInboxId: "mailbox-seven" }),
        ],
        claim: [claimed("reconcile")],
      });
      const provider = createFakeSendingCampaign({
        listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
      });

      await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      // The same mailbox by value, not merely that one was chosen.
      expect(store.enrollmentSettlements[0]?.items[0]?.sendingInboxId).toBe(
        "mailbox-seven",
      );
    });
  });

  describe("suppression during HTTP", () => {
    it("accepted, then suppressed in flight: cancellation is owed, not stopped here", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
        listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
        // Committed at the one instant the request is genuinely in flight.
        duringRequest: (entry) => {
          if (entry.method === "addLeads")
            store.suppress("batch-one", ["enrollment-a"]);
        },
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      // The add stands and is settled by readback; the cancellation is carried
      // as an unresolved liability rather than discarded.
      expect(result).toMatchObject({
        outcome: "added",
        accepted: 2,
        cancellationOwed: true,
      });
      // The recheck after the call ran, and no stop was issued: `lead_stop`
      // belongs to the ordered lane's enrollment subject, which SND-10 owns.
      expect(store.callsTo("checkReleaseSafety")).toHaveLength(3);
      expect(provider.callsTo("stopLead")).toHaveLength(0);
    });

    it("does not report cancellation owed when nothing was suppressed", async () => {
      // The control for the assertion above: without it, `cancellationOwed`
      // could be hard-true and the test above would still pass.
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
        listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(result).toMatchObject({
        outcome: "added",
        cancellationOwed: false,
      });
    });

    it("retains cancellation without stopping when the add is ambiguous", async () => {
      // The middle state, asserted on its own. Nothing was observed, so there
      // is no lead to stop and no refusal to settle: the liability stands.
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: "after_request" }],
        duringRequest: () => store.suppress("batch-one", ["enrollment-a"]),
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(result).toMatchObject({ outcome: "ambiguous", dispatched: true });
      // Entered the call, dispatched, and stopped nothing: a stop cannot finish
      // merely because the lead is not visible yet.
      expect(provider.dispatchesTo("addLeads")).toHaveLength(1);
      expect(provider.callsTo("stopLead")).toHaveLength(0);
      expect(store.settlements[0]?.resolution).toBe("ambiguous");
      // And the middle state resolves nothing: the batch was never rechecked
      // after the call, because there was no observed outcome to recheck for.
      expect(store.callsTo("checkReleaseSafety")).toHaveLength(2);
    });

    it("refuses before dispatch when suppression is already committed", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
        safety: [{ reason: "suppression_found" }],
      });
      const provider = createFakeSendingCampaign({});

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(result).toMatchObject({
        outcome: "refused_before_dispatch",
        reason: "suppression_found",
      });
      // The recheck ran and the provider was never entered.
      expect(store.callsTo("checkReleaseSafety")).toHaveLength(1);
      expect(provider.entries).toHaveLength(0);
      // The current pre-dispatch fences are released, so recovery can claim the
      // same immutable intent after the safety condition clears.
      expect(store.callsTo("retryLeadsAddControl")).toHaveLength(1);
      expect(store.settlements).toHaveLength(0);
    });
  });

  describe("closed doors", () => {
    it("releases a definite retryable refusal before asking Inngest to retry", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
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

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(result).toMatchObject({
        outcome: "refused_by_provider",
        retryable: true,
      });
      expect(store.callsTo("retryLeadsAddControl")).toHaveLength(1);
      expect(store.settlements).toHaveLength(0);
    });

    it("does not mutate members when atomic control settlement is stale", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
        settleLeadsAdd: [{ outcome: "stale", projection: null }],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(2) }],
        listLeads: [{ interrupt: null, result: leadPage(bothLeads) }],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(result).toMatchObject({
        outcome: "not_claimed",
        reason: "control_settlement_stale",
      });
      expect(store.callsTo("settlePendingEnrollments")).toHaveLength(0);
      expect(store.callsTo("settleLeadsAddBatch")).toHaveLength(1);
    });

    it("adds nothing when the composition is inactive", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: null },
        command,
        clock,
      );

      // The path was entered and the batch was found; nothing was claimed and
      // nothing was called. Asserting only the second half would pass for a
      // handler that never ran.
      expect(store.callsTo("loadReleaseBatch")).toHaveLength(1);
      expect(result).toEqual({
        outcome: "composition_inactive",
        batchId: "batch-one",
      });
      expect(store.callsTo("claimLeadsAddControl")).toHaveLength(0);
      expect(store.settlements).toHaveLength(0);
    });

    it.each([
      ["unauthorized", "provider_unauthorized"],
      ["permanent", "campaign_not_found"],
      ["invalid_request", "provider_request_invalid"],
      ["conflict", "provider_conflict"],
      ["unknown", "provider_unknown_rejection"],
    ] as const)(
      "atomically settles a definite non-retryable %s failure",
      async (kind, errorCode) => {
        const store = createFakeReleaseStore({
          batches: [batch({ batchId: "batch-one" })],
        });
        const provider = createFakeSendingCampaign({
          addLeads: [
            {
              interrupt: null,
              result: {
                outcome: "rejected",
                errorCode,
                kind,
                retryable: false,
              },
            },
          ],
        });

        const result = await runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        );

        expect(result).toMatchObject({
          outcome: "refused_by_provider",
          errorCode,
          retryable: false,
        });
        expect(provider.dispatchesTo("addLeads")).toHaveLength(1);
        expect(store.settlements).toHaveLength(0);
        expect(store.callsTo("settleTerminalLeadsAddFailure")).toHaveLength(1);
        expect(
          store.callsTo("settleTerminalLeadsAddFailure")[0]?.detail,
        ).toEqual({
          errorCode,
          kind,
        });
      },
    );

    it.each([
      ["conflict", true, "conflict"],
      ["invalid_request", true, "invalid_request"],
      ["permanent", true, "permanent"],
      ["unauthorized", true, "unauthorized"],
      ["unknown", true, "unknown"],
      ["rate_limited", false, "unknown"],
      ["transient", false, "unknown"],
    ] as const)(
      "fails closed for contradictory %s/retryable=%s provider evidence",
      async (kind, retryable, terminalKind) => {
        const store = createFakeReleaseStore({
          batches: [batch({ batchId: "batch-one" })],
        });
        const provider = createFakeSendingCampaign({
          addLeads: [
            {
              interrupt: null,
              result: {
                outcome: "rejected",
                errorCode: `provider_inconsistent_${kind}`,
                kind,
                retryable,
              },
            },
          ],
        });

        expect(
          await runOrderedLeadsAdd(
            { store: store.store, provider: provider.port },
            command,
            clock,
          ),
        ).toMatchObject({
          outcome: "refused_by_provider",
          retryable: false,
        });
        expect(store.callsTo("retryLeadsAddControl")).toHaveLength(0);
        expect(
          store.callsTo("settleTerminalLeadsAddFailure")[0]?.detail,
        ).toEqual({
          errorCode: `provider_inconsistent_${kind}`,
          kind: terminalKind,
        });
      },
    );

    it("does not relabel a terminal-settlement failure as provider ambiguity", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
      });
      store.store.settleTerminalLeadsAddFailure = vi.fn(async () => {
        throw new Error("synthetic_terminal_write_failure");
      });
      const provider = createFakeSendingCampaign({
        addLeads: [
          {
            interrupt: null,
            result: {
              outcome: "rejected",
              errorCode: "campaign_not_found",
              kind: "permanent",
              retryable: false,
            },
          },
        ],
      });

      await expect(
        runOrderedLeadsAdd(
          { store: store.store, provider: provider.port },
          command,
          clock,
        ),
      ).rejects.toThrow("synthetic_terminal_write_failure");
      expect(store.settlements).toHaveLength(0);
    });

    it("refuses to overtake an unresolved lane predecessor", async () => {
      const store = createFakeReleaseStore({
        batches: [batch({ batchId: "batch-one" })],
        claim: [{ outcome: "predecessor_unresolved" }],
      });
      const provider = createFakeSendingCampaign({});

      const result = await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      expect(result).toMatchObject({
        outcome: "not_claimed",
        reason: "predecessor_unresolved",
      });
      expect(provider.entries).toHaveLength(0);
    });

    it("pushes only the members a partial settlement left unobserved", async () => {
      const store = createFakeReleaseStore({
        batches: [
          batch({
            batchId: "batch-one",
            members: [
              member({
                sequenceEnrollmentId: "enrollment-a",
                normalizedEmail: "a@example.test",
                outcome: "accepted",
              }),
              member({
                sequenceEnrollmentId: "enrollment-b",
                normalizedEmail: "b@example.test",
              }),
            ],
          }),
        ],
      });
      const provider = createFakeSendingCampaign({
        addLeads: [{ interrupt: null, result: acceptedAdd(1) }],
        listLeads: [{ interrupt: null, result: leadPage([bothLeads[1]!]) }],
      });

      await runOrderedLeadsAdd(
        { store: store.store, provider: provider.port },
        command,
        clock,
      );

      // An already-accepted member is not added a second time.
      expect(provider.dispatchesTo("addLeads")[0]?.subjects).toEqual([
        "enrollment-b",
      ]);
    });
  });
});

import { describe, expect, it, vi } from "vitest";

import type { LiveLocalOutreachPermitClaimsV1 } from "@provena/domain";

import {
  liveLocalOutreachCampaignMutationForOperation,
  liveLocalOutreachOperationCapabilities,
  runLiveLocalOutreachEffect,
  runLiveLocalOutreachOneShot,
  type LiveLocalOutreachEffectLedgerPort,
  type LiveLocalOutreachEffectRequest,
  type LiveLocalOutreachProviderOperation,
} from "../src/live-local-outreach-execution.js";

const id = (suffix: string) =>
  `10000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

type OutreachClaims = Extract<
  LiveLocalOutreachPermitClaimsV1,
  Readonly<{ phase: "outreach_execution" }>
>;
type CampaignMutationBounds = NonNullable<
  OutreachClaims["campaignMutationBounds"]
>;
type ContactEnrichmentClaims = Extract<
  LiveLocalOutreachPermitClaimsV1,
  Readonly<{ phase: "contact_enrichment" }>
>;

function claims(): OutreachClaims {
  return {
    actorMemberId: id("1"),
    audience: "provena-live-local-outreach",
    bounds: {
      campaignMutations: 5,
      contactEnrichmentCalls: 0,
      contactEnrichmentCredits: 0,
      orders: 0,
      recipients: 3,
      sends: 9,
    },
    campaignId: id("4"),
    campaignMutationBounds: {
      activate: 1,
      configureDay: 1,
      create: 1,
      pause: 1,
      update: 1,
    },
    campaignVersionId: id("7"),
    capabilities: ["campaign_mutation", "email_send", "recipient_release"],
    companyId: id("2"),
    databaseIdentity: `sha256:${"a".repeat(64)}`,
    expiresAt: "2026-09-10T14:15:00.000Z",
    issuedAt: "2026-09-10T14:00:00.000Z",
    phase: "outreach_execution",
    roleId: id("3"),
    runId: id("5"),
    schemaVersion: 1,
    sendingInboxId: id("6"),
    subjects: [1, 2, 3].map((ordinal) => ({
      candidacyId: id(String(10 + ordinal)),
      personId: id(String(20 + ordinal)),
      testRecipient: {
        digest: `hmac-sha256:${String(ordinal).repeat(64)}`,
        kind: "hmac-sha256" as const,
      },
    })),
  };
}

const campaignOperations = [
  ["instantly_campaign_create", "create"],
  ["instantly_campaign_update", "update"],
  ["instantly_campaign_configure_day", "configureDay"],
  ["instantly_campaign_activate", "activate"],
  ["instantly_campaign_pause", "pause"],
] as const;

function campaignRequest(
  operation: (typeof campaignOperations)[number][0],
): LiveLocalOutreachEffectRequest &
  Readonly<{ operation: LiveLocalOutreachProviderOperation }> {
  return {
    claimToken: id("131"),
    operation,
    operationId: id("132"),
    requestHash: "c".repeat(64),
    reservedCreditedLiability: 0n,
    reservedSendLiability: 0,
    subject: null,
  };
}

function contactEnrichmentClaims(): ContactEnrichmentClaims {
  return {
    actorMemberId: id("1"),
    audience: "provena-live-local-outreach",
    bounds: {
      campaignMutations: 0,
      contactEnrichmentCalls: 3,
      contactEnrichmentCredits: 6,
      orders: 0,
      recipients: 0,
      sends: 0,
    },
    campaignId: id("4"),
    capabilities: ["contact_enrichment"],
    companyId: id("2"),
    databaseIdentity: `sha256:${"a".repeat(64)}`,
    expiresAt: "2026-09-10T14:15:00.000Z",
    issuedAt: "2026-09-10T14:00:00.000Z",
    phase: "contact_enrichment",
    roleId: id("3"),
    runId: id("5"),
    schemaVersion: 1,
    subjects: [1, 2, 3].map((ordinal) => ({
      candidacyId: id(String(10 + ordinal)),
      personId: id(String(20 + ordinal)),
      testRecipient: {
        digest: `hmac-sha256:${String(ordinal).repeat(64)}`,
        kind: "hmac-sha256" as const,
      },
    })),
  };
}

function contactEnrichmentRequest(
  reservedCreditedLiability: bigint,
): LiveLocalOutreachEffectRequest &
  Readonly<{ operation: LiveLocalOutreachProviderOperation }> {
  return {
    ...request(1),
    operation: "enrich_personal_email",
    operationId: id("141"),
    reservedCreditedLiability,
  };
}

function request(
  ordinal = 1,
): LiveLocalOutreachEffectRequest &
  Readonly<{ operation: LiveLocalOutreachProviderOperation }> {
  return {
    claimToken: id("31"),
    operation: "instantly_leads_add",
    operationId: id(String(20 + ordinal)),
    requestHash: "b".repeat(64),
    reservedCreditedLiability: 0n,
    reservedSendLiability: 0,
    subject: {
      candidacyId: id(String(10 + ordinal)),
      personId: id(String(20 + ordinal)),
      testRecipientHash: `hmac-sha256:${String(ordinal).repeat(64)}`,
    },
  };
}

function ledger(
  overrides: Partial<LiveLocalOutreachEffectLedgerPort> = {},
): LiveLocalOutreachEffectLedgerPort {
  return {
    reserve: vi
      .fn<LiveLocalOutreachEffectLedgerPort["reserve"]>()
      .mockResolvedValue({ outcome: "reserved", effectId: id("40") }),
    markCallingAfterSafetyRecheck: vi
      .fn<LiveLocalOutreachEffectLedgerPort["markCallingAfterSafetyRecheck"]>()
      .mockResolvedValue({ outcome: "calling" }),
    settleEffectAndHaltOnDispute: vi
      .fn<LiveLocalOutreachEffectLedgerPort["settleEffectAndHaltOnDispute"]>()
      .mockImplementation(async (settlement) =>
        settlement.state === "succeeded"
          ? {
              actualCreditedLiability:
                settlement.actualCreditedLiability ?? "0",
              creditOverage: "none",
              outcome: "settled",
              runState: "active",
            }
          : {
              actualCreditedLiability: settlement.actualCreditedLiability,
              creditOverage:
                settlement.actualCreditedLiability === null
                  ? "unknown"
                  : "none",
              haltCode:
                settlement.actualCreditedLiability === null
                  ? "credit_evidence_unknown"
                  : settlement.resolutionCode,
              outcome: "settled",
              runState: "halted",
            },
      ),
    haltRun: vi
      .fn<LiveLocalOutreachEffectLedgerPort["haltRun"]>()
      .mockResolvedValue("halted"),
    ...overrides,
  };
}

const clock = { now: () => new Date("2026-09-10T14:05:00.000Z") };
const checkedPayload = Object.freeze({ token: "checked-private-input" });
const clear = async () => ({
  outcome: "clear" as const,
  value: checkedPayload,
});

describe("live-local Outreach immediate effect boundary", () => {
  it("keeps the exact closed provider-control operation vocabulary", () => {
    expect(liveLocalOutreachOperationCapabilities).toEqual({
      email_send_liability: "email_send",
      enrich_personal_email: "contact_enrichment",
      instantly_campaign_activate: "campaign_mutation",
      instantly_campaign_configure_day: "campaign_mutation",
      instantly_campaign_create: "campaign_mutation",
      instantly_campaign_pause: "campaign_mutation",
      instantly_campaign_update: "campaign_mutation",
      instantly_domain_order: "instantly_order",
      instantly_leads_add: "recipient_release",
    });
    expect(liveLocalOutreachCampaignMutationForOperation).toEqual({
      instantly_campaign_activate: "activate",
      instantly_campaign_configure_day: "configureDay",
      instantly_campaign_create: "create",
      instantly_campaign_pause: "pause",
      instantly_campaign_update: "update",
    });
  });

  it.each(campaignOperations)(
    "authorizes the exact signed %s operation",
    async (operation) => {
      const boundary = ledger();
      await expect(
        runLiveLocalOutreachEffect(
          { ledger: boundary },
          {
            claims: claims(),
            request: campaignRequest(operation),
            recheckPrivateRequest: clear,
            call: async () => ({
              actualCreditedLiability: "0",
              resolutionCode: "provider_accepted",
              state: "succeeded" as const,
              value: operation,
            }),
          },
          clock,
        ),
      ).resolves.toMatchObject({ outcome: "settled", state: "succeeded" });
      expect(boundary.reserve).toHaveBeenCalledWith(
        expect.objectContaining({
          capability: "campaign_mutation",
          idempotencyKey: `v1|${operation}|${id("132")}`,
          operation,
        }),
      );
    },
  );

  it.each(campaignOperations)(
    "refuses %s when its exact signed operation bound is zero",
    async (operation, mutation) => {
      const authorized = claims();
      const campaignMutationBounds: CampaignMutationBounds = {
        ...authorized.campaignMutationBounds!,
        [mutation]: 0,
      };
      const scoped: OutreachClaims = {
        ...authorized,
        bounds: { ...authorized.bounds, campaignMutations: 4 },
        campaignMutationBounds,
      };
      const boundary = ledger();
      const call = vi.fn();
      await expect(
        runLiveLocalOutreachEffect(
          { ledger: boundary },
          {
            claims: scoped,
            request: campaignRequest(operation),
            recheckPrivateRequest: clear,
            call,
          },
          clock,
        ),
      ).resolves.toEqual({ outcome: "invalid_scope" });
      expect(boundary.reserve).not.toHaveBeenCalled();
      expect(call).not.toHaveBeenCalled();
    },
  );

  it("requires the signed campaign version before any campaign mutation", async () => {
    const boundary = ledger();
    const call = vi.fn();
    const { campaignVersionId: omitted, ...withoutCampaignVersion } = claims();
    expect(omitted).toBe(id("7"));
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: withoutCampaignVersion as never,
          request: campaignRequest("instantly_campaign_activate"),
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({ outcome: "invalid_scope" });
    expect(boundary.reserve).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("preflights repeated use of a one-shot campaign operation", async () => {
    const boundary = ledger();
    const call = vi.fn();
    const first = campaignRequest("instantly_campaign_create");
    await expect(
      runLiveLocalOutreachOneShot(
        { ledger: boundary },
        {
          claims: claims(),
          work: [
            { request: first, recheckPrivateRequest: clear, call },
            {
              request: {
                ...first,
                claimToken: id("133"),
                operationId: id("134"),
              },
              recheckPrivateRequest: clear,
              call,
            },
          ],
        },
        clock,
      ),
    ).resolves.toEqual([{ outcome: "invalid_scope" }]);
    expect(boundary.reserve).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("commits reserve and calling before one effect, then settles", async () => {
    const calls: string[] = [];
    const boundary = ledger({
      reserve: vi.fn(async () => {
        calls.push("reserve");
        return { outcome: "reserved" as const, effectId: id("40") };
      }),
      markCallingAfterSafetyRecheck: vi.fn(async () => {
        calls.push("calling");
        return { outcome: "calling" as const };
      }),
      settleEffectAndHaltOnDispute: vi.fn(async () => {
        calls.push("settle");
        return {
          actualCreditedLiability: "0",
          creditOverage: "none" as const,
          outcome: "settled" as const,
          runState: "active" as const,
        };
      }),
    });

    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: async () => {
            calls.push("recheck");
            return { outcome: "clear", value: checkedPayload };
          },
          call: async (checked) => {
            expect(checked).toBe(checkedPayload);
            calls.push("provider");
            return {
              actualCreditedLiability: "0",
              resolutionCode: "provider_accepted",
              state: "succeeded",
              value: { providerId: "accepted-1" },
            };
          },
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "settled",
      state: "succeeded",
      value: { providerId: "accepted-1" },
    });
    expect(calls).toEqual([
      "reserve",
      "recheck",
      "calling",
      "provider",
      "settle",
    ]);
    expect(boundary.reserve).toHaveBeenCalledWith(
      expect.objectContaining({
        capability: "recipient_release",
        idempotencyKey: `v1|instantly_leads_add|${id("21")}`,
        operation: "instantly_leads_add",
        operationId: id("21"),
      }),
    );
  });

  it("refuses a subject not carried by the exact permit before reservation", async () => {
    const boundary = ledger();
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: {
            ...request(),
            subject: { ...request().subject!, personId: id("99") },
          },
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({ outcome: "invalid_scope" });
    expect(boundary.reserve).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("never dispatches a replayed or already-calling reservation", async () => {
    const boundary = ledger({
      reserve: vi.fn().mockResolvedValue({
        effectId: id("40"),
        outcome: "replayed",
        state: "calling",
      }),
    });
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "reconciliation_required",
      state: "calling",
    });
    expect(boundary.markCallingAfterSafetyRecheck).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(boundary.haltRun).toHaveBeenCalledWith(
      expect.objectContaining({ haltCode: "replayed_effect_disputed" }),
    );
  });

  it("continues an exact replay that is still safely reserved", async () => {
    const boundary = ledger({
      reserve: vi.fn().mockResolvedValue({
        effectId: id("40"),
        outcome: "replayed",
        state: "reserved",
      }),
    });
    const call = vi.fn(async () => ({
      actualCreditedLiability: "0",
      resolutionCode: "provider_accepted",
      state: "succeeded" as const,
      value: "accepted",
    }));
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toMatchObject({ outcome: "settled", state: "succeeded" });
    expect(boundary.markCallingAfterSafetyRecheck).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledOnce();
  });

  it("requires a canonical UUID operation identity", async () => {
    const boundary = ledger();
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: {
            ...request(),
            operationId: "------------------------------------",
          },
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({ outcome: "invalid_scope" });
    expect(boundary.reserve).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("refuses an operation outside the closed capability mapping", async () => {
    const boundary = ledger();
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: {
            ...request(),
            operation: "arbitrary_provider_mutation" as never,
          },
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({ outcome: "invalid_scope" });
    expect(boundary.reserve).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("never treats email-send liability as a direct provider operation", async () => {
    const boundary = ledger();
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: {
            ...request(),
            operation: "email_send_liability",
            reservedSendLiability: 1,
          } as never,
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({ outcome: "invalid_scope" });
    expect(boundary.reserve).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("preflights liability-only work before an earlier provider effect", async () => {
    const boundary = ledger();
    const call = vi.fn(async () => ({
      actualCreditedLiability: "0",
      resolutionCode: "provider_accepted",
      state: "succeeded" as const,
      value: "must-not-run",
    }));
    await expect(
      runLiveLocalOutreachOneShot(
        { ledger: boundary },
        {
          claims: claims(),
          work: [
            { request: request(1), recheckPrivateRequest: clear, call },
            {
              request: {
                ...request(1),
                claimToken: id("39"),
                operation: "email_send_liability",
                operationId: id("49"),
                reservedSendLiability: 1,
              },
              recheckPrivateRequest: clear,
              call,
            },
          ] as never,
        },
        clock,
      ),
    ).resolves.toEqual([{ outcome: "invalid_scope" }]);
    expect(boundary.reserve).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("rechecks expiry after reservation and before marking possible effect", async () => {
    const boundary = ledger();
    const now = vi
      .fn<() => Date>()
      .mockReturnValueOnce(new Date("2026-09-10T14:14:59.000Z"))
      .mockReturnValueOnce(new Date("2026-09-10T14:15:00.000Z"));
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call,
        },
        { now },
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "refused_before_call",
      reason: "permit_expired_before_call",
    });
    expect(boundary.markCallingAfterSafetyRecheck).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
      expect.objectContaining({
        resolutionCode: "permit_expired_before_call",
        state: "failed",
      }),
    );
  });

  it("rechecks expiry again after the asynchronous boundary recheck", async () => {
    const boundary = ledger();
    const now = vi
      .fn<() => Date>()
      .mockReturnValueOnce(new Date("2026-09-10T14:14:58.000Z"))
      .mockReturnValueOnce(new Date("2026-09-10T14:14:59.000Z"))
      .mockReturnValueOnce(new Date("2026-09-10T14:15:00.000Z"));
    const recheck = vi.fn(clear);
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: recheck,
          call,
        },
        { now },
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "refused_before_call",
      reason: "permit_expired_during_recheck",
    });
    expect(recheck).toHaveBeenCalledOnce();
    expect(boundary.markCallingAfterSafetyRecheck).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
      expect.objectContaining({
        resolutionCode: "permit_expired_during_recheck",
        state: "failed",
      }),
    );
  });

  it("never calls with a malformed private recheck result", async () => {
    const boundary = ledger();
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: async () => ({ outcome: "clear" }) as never,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "refused_before_call",
      reason: "boundary_recheck_invalid",
    });
    expect(boundary.markCallingAfterSafetyRecheck).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("never calls when the exact private payload is refused", async () => {
    const boundary = ledger();
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: async () => ({
            outcome: "refused",
            reason: "recipient_digest_mismatch",
          }),
          call,
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "refused_before_call",
      reason: "recipient_digest_mismatch",
    });
    expect(boundary.markCallingAfterSafetyRecheck).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });

  it("requires the atomic database safety recheck to mark calling", async () => {
    const boundary = ledger({
      markCallingAfterSafetyRecheck: vi.fn().mockResolvedValue({
        outcome: "refused",
        reason: "mailbox_no_longer_ready",
      }),
    });
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "refused_before_call",
      reason: "mailbox_no_longer_ready",
    });
    expect(call).not.toHaveBeenCalled();
    expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
      expect.objectContaining({
        resolutionCode: "mailbox_no_longer_ready",
        state: "failed",
      }),
    );
    expect(boundary.haltRun).toHaveBeenCalledWith({
      databaseIdentity: claims().databaseIdentity,
      haltCode: "mailbox_no_longer_ready",
      runId: claims().runId,
    });
  });

  it("halts when the atomic calling transition has an unknown result", async () => {
    const boundary = ledger({
      markCallingAfterSafetyRecheck: vi
        .fn()
        .mockRejectedValue(new Error("lost")),
    });
    const call = vi.fn();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "reconciliation_required",
      state: "calling",
    });
    expect(call).not.toHaveBeenCalled();
    expect(boundary.haltRun).toHaveBeenCalledWith(
      expect.objectContaining({ haltCode: "calling_transition_unknown" }),
    );
  });

  it("settles an unclassified throw as ambiguous and never retries", async () => {
    const boundary = ledger();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call: async () => {
            throw new Error("private provider response");
          },
        },
        clock,
      ),
    ).resolves.toEqual({
      creditOverage: "none",
      effectId: id("40"),
      outcome: "settled_and_halted",
      reason: "provider_call_threw",
      state: "ambiguous",
    });
    expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
      expect.objectContaining({
        actualCreditedLiability: "0",
        resolutionCode: "provider_call_threw",
        state: "ambiguous",
      }),
    );
    expect(boundary.haltRun).not.toHaveBeenCalled();
  });

  it("requires a definite provider failure to settle and halt atomically", async () => {
    const boundary = ledger();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call: async () => ({
            actualCreditedLiability: "0",
            resolutionCode: "provider_refused",
            state: "failed",
          }),
        },
        clock,
      ),
    ).resolves.toEqual({
      creditOverage: "none",
      effectId: id("40"),
      outcome: "settled_and_halted",
      reason: "provider_refused",
      state: "failed",
    });
    expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
      expect.objectContaining({
        resolutionCode: "provider_refused",
        state: "failed",
      }),
    );
    expect(boundary.haltRun).not.toHaveBeenCalled();
  });

  it("retains a successful per-effect credit overage and reports the atomic halt", async () => {
    const boundary = ledger({
      settleEffectAndHaltOnDispute: vi.fn(async (settlement) => {
        expect(settlement.actualCreditedLiability).toBe("2");
        return {
          actualCreditedLiability: "2",
          creditOverage: "per_effect" as const,
          haltCode: "effect_credit_overage",
          outcome: "settled" as const,
          runState: "halted" as const,
        };
      }),
    });
    const result = await runLiveLocalOutreachEffect(
      { ledger: boundary },
      {
        claims: contactEnrichmentClaims(),
        request: contactEnrichmentRequest(1n),
        recheckPrivateRequest: clear,
        call: async () => ({
          actualCreditedLiability: "2",
          resolutionCode: "provider_accepted",
          state: "succeeded" as const,
          value: { privateEnrichment: "must-not-escape" },
        }),
      },
      clock,
    );
    expect(result).toEqual({
      creditOverage: "per_effect",
      effectId: id("40"),
      outcome: "settled_and_halted",
      reason: "effect_credit_overage",
      state: "succeeded",
    });
    expect(result).not.toHaveProperty("value");
    expect(boundary.haltRun).not.toHaveBeenCalled();
  });

  it("never exposes an overage success when settlement reports the run active", async () => {
    const boundary = ledger({
      settleEffectAndHaltOnDispute: vi.fn().mockResolvedValue({
        actualCreditedLiability: "2",
        creditOverage: "none",
        outcome: "settled",
        runState: "active",
      }),
    });
    const result = await runLiveLocalOutreachEffect(
      { ledger: boundary },
      {
        claims: contactEnrichmentClaims(),
        request: contactEnrichmentRequest(1n),
        recheckPrivateRequest: clear,
        call: async () => ({
          actualCreditedLiability: "2",
          resolutionCode: "provider_accepted",
          state: "succeeded" as const,
          value: { privateEnrichment: "must-not-escape" },
        }),
      },
      clock,
    );
    expect(result).toEqual({
      effectId: id("40"),
      outcome: "settlement_required",
      state: "succeeded",
    });
    expect(result).not.toHaveProperty("value");
    expect(boundary.haltRun).toHaveBeenCalledWith(
      expect.objectContaining({ haltCode: "credited_liability_overage" }),
    );
  });

  it.each(["failed", "ambiguous"] as const)(
    "preserves a dispatched %s state when an overage settlement incorrectly reports active",
    async (state) => {
      const boundary = ledger({
        settleEffectAndHaltOnDispute: vi.fn().mockResolvedValue({
          actualCreditedLiability: "2",
          creditOverage: "none",
          outcome: "settled",
          runState: "active",
        }),
      });
      await expect(
        runLiveLocalOutreachEffect(
          { ledger: boundary },
          {
            claims: contactEnrichmentClaims(),
            request: contactEnrichmentRequest(1n),
            recheckPrivateRequest: clear,
            call: async () => ({
              actualCreditedLiability: "2",
              resolutionCode: `provider_${state}`,
              state,
            }),
          },
          clock,
        ),
      ).resolves.toEqual({
        effectId: id("40"),
        outcome: "settlement_required",
        state,
      });
      expect(boundary.haltRun).toHaveBeenCalledWith(
        expect.objectContaining({ haltCode: "credited_liability_overage" }),
      );
    },
  );

  it("reports a cumulative signed-credit overage returned by atomic settlement", async () => {
    const boundary = ledger({
      settleEffectAndHaltOnDispute: vi.fn(async (settlement) => {
        expect(settlement.actualCreditedLiability).toBe("2");
        return {
          actualCreditedLiability: "2",
          creditOverage: "cumulative" as const,
          haltCode: "cumulative_credit_overage",
          outcome: "settled" as const,
          runState: "halted" as const,
        };
      }),
    });
    const result = await runLiveLocalOutreachEffect(
      { ledger: boundary },
      {
        claims: contactEnrichmentClaims(),
        request: contactEnrichmentRequest(2n),
        recheckPrivateRequest: clear,
        call: async () => ({
          actualCreditedLiability: "2",
          resolutionCode: "provider_accepted",
          state: "succeeded" as const,
          value: { privateEnrichment: "must-not-escape" },
        }),
      },
      clock,
    );
    expect(result).toEqual({
      creditOverage: "cumulative",
      effectId: id("40"),
      outcome: "settled_and_halted",
      reason: "cumulative_credit_overage",
      state: "succeeded",
    });
    expect(result).not.toHaveProperty("value");
    expect(boundary.haltRun).not.toHaveBeenCalled();
  });

  it("retains canonical fractional enrichment credit evidence", async () => {
    const boundary = ledger({
      settleEffectAndHaltOnDispute: vi.fn(async (settlement) => ({
        actualCreditedLiability: settlement.actualCreditedLiability,
        creditOverage: "none" as const,
        outcome: "replayed" as const,
        runState: "active" as const,
      })),
    });
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: contactEnrichmentClaims(),
          request: contactEnrichmentRequest(2n),
          recheckPrivateRequest: clear,
          call: async () => ({
            actualCreditedLiability: "1.125",
            resolutionCode: "provider_accepted",
            state: "succeeded",
            value: "private-result",
          }),
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "settled",
      state: "succeeded",
      value: "private-result",
    });
    expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
      expect.objectContaining({ actualCreditedLiability: "1.125" }),
    );
  });

  it.each(["failed", "ambiguous"] as const)(
    "retains fractional evidence for a dispatched %s outcome",
    async (state) => {
      const boundary = ledger();
      await expect(
        runLiveLocalOutreachEffect(
          { ledger: boundary },
          {
            claims: contactEnrichmentClaims(),
            request: contactEnrichmentRequest(2n),
            recheckPrivateRequest: clear,
            call: async () => ({
              actualCreditedLiability: "0.375",
              resolutionCode: `provider_${state}`,
              state,
            }),
          },
          clock,
        ),
      ).resolves.toMatchObject({ outcome: "settled_and_halted", state });
      expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
        expect.objectContaining({ actualCreditedLiability: "0.375", state }),
      );
    },
  );

  it.each(["failed", "ambiguous"] as const)(
    "classifies null credit evidence for a dispatched %s outcome as unknown and halted",
    async (state) => {
      const boundary = ledger();
      await expect(
        runLiveLocalOutreachEffect(
          { ledger: boundary },
          {
            claims: contactEnrichmentClaims(),
            request: contactEnrichmentRequest(2n),
            recheckPrivateRequest: clear,
            call: async () => ({
              actualCreditedLiability: null,
              resolutionCode: `provider_${state}`,
              state,
            }),
          },
          clock,
        ),
      ).resolves.toEqual({
        creditOverage: "unknown",
        effectId: id("40"),
        outcome: "settled_and_halted",
        reason: "credit_evidence_unknown",
        state,
      });
    },
  );

  it.each([
    "00",
    "01.25",
    "1.0",
    "1.230",
    "1e2",
    "0.1234567890",
    "1000000000.1",
  ])("rejects noncanonical enrichment credit evidence %s", async (actual) => {
    const boundary = ledger();
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: contactEnrichmentClaims(),
          request: contactEnrichmentRequest(2n),
          recheckPrivateRequest: clear,
          call: async () => ({
            actualCreditedLiability: actual,
            resolutionCode: "provider_accepted",
            state: "succeeded" as const,
            value: "must-not-escape",
          }),
        },
        clock,
      ),
    ).resolves.toMatchObject({
      creditOverage: "unknown",
      outcome: "settled_and_halted",
      state: "ambiguous",
    });
    expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
      expect.objectContaining({ actualCreditedLiability: null }),
    );
  });

  it("fails closed when an authoritative replay does not echo exact credit evidence", async () => {
    const boundary = ledger({
      settleEffectAndHaltOnDispute: vi.fn().mockResolvedValue({
        actualCreditedLiability: "1.124",
        creditOverage: "none",
        outcome: "replayed",
        runState: "active",
      }),
    });
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: contactEnrichmentClaims(),
          request: contactEnrichmentRequest(2n),
          recheckPrivateRequest: clear,
          call: async () => ({
            actualCreditedLiability: "1.125",
            resolutionCode: "provider_accepted",
            state: "succeeded",
            value: "must-not-escape",
          }),
        },
        clock,
      ),
    ).resolves.toMatchObject({ outcome: "settlement_required" });
    expect(boundary.haltRun).toHaveBeenCalledWith(
      expect.objectContaining({ haltCode: "effect_settlement_required" }),
    );
  });

  it("fails closed when a non-enrichment effect reports positive credits", async () => {
    const boundary = ledger();
    const result = await runLiveLocalOutreachEffect(
      { ledger: boundary },
      {
        claims: claims(),
        request: request(),
        recheckPrivateRequest: clear,
        call: async () => ({
          actualCreditedLiability: "1",
          resolutionCode: "provider_accepted",
          state: "succeeded" as const,
          value: { providerId: "must-not-escape" },
        }),
      },
      clock,
    );
    expect(result).toEqual({
      creditOverage: "none",
      effectId: id("40"),
      outcome: "settled_and_halted",
      reason: "provider_result_invalid",
      state: "ambiguous",
    });
    expect(result).not.toHaveProperty("value");
    expect(boundary.settleEffectAndHaltOnDispute).toHaveBeenCalledWith(
      expect.objectContaining({
        actualCreditedLiability: "0",
        resolutionCode: "provider_result_invalid",
        state: "ambiguous",
      }),
    );
  });

  it("reports failed settlement without exposing a success value", async () => {
    const boundary = ledger({
      settleEffectAndHaltOnDispute: vi
        .fn()
        .mockResolvedValue({ outcome: "refused" }),
    });
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call: async () => ({
            actualCreditedLiability: "0",
            resolutionCode: "provider_accepted",
            state: "succeeded",
            value: { providerId: "must-not-escape" },
          }),
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "settlement_required",
      state: "succeeded",
    });
    expect(boundary.haltRun).toHaveBeenCalledWith(
      expect.objectContaining({ haltCode: "effect_settlement_required" }),
    );
  });

  it("fails closed on a settlement result with fields outside the closed shape", async () => {
    const boundary = ledger({
      settleEffectAndHaltOnDispute: vi.fn().mockResolvedValue({
        actualCreditedLiability: "0",
        creditOverage: "none",
        outcome: "settled",
        providerDetail: "must-not-be-accepted",
        runState: "active",
      } as never),
    });
    const call = vi.fn(async () => ({
      actualCreditedLiability: "0",
      resolutionCode: "provider_accepted",
      state: "succeeded" as const,
      value: "must-not-escape",
    }));
    await expect(
      runLiveLocalOutreachEffect(
        { ledger: boundary },
        {
          claims: claims(),
          request: request(),
          recheckPrivateRequest: clear,
          call,
        },
        clock,
      ),
    ).resolves.toEqual({
      effectId: id("40"),
      outcome: "settlement_required",
      state: "succeeded",
    });
    expect(boundary.haltRun).toHaveBeenCalledWith(
      expect.objectContaining({ haltCode: "effect_settlement_required" }),
    );
  });

  it("runs explicit work sequentially and stops at the first ambiguity", async () => {
    const boundary = ledger();
    const third = vi.fn();
    const results = await runLiveLocalOutreachOneShot(
      { ledger: boundary },
      {
        claims: claims(),
        work: [
          {
            request: request(1),
            recheckPrivateRequest: clear,
            call: async () => ({
              actualCreditedLiability: "0",
              resolutionCode: "provider_accepted",
              state: "succeeded" as const,
              value: "first",
            }),
          },
          {
            request: { ...request(2), claimToken: id("32") },
            recheckPrivateRequest: clear,
            call: async () => ({
              actualCreditedLiability: "0",
              resolutionCode: "provider_unknown",
              state: "ambiguous" as const,
            }),
          },
          {
            request: { ...request(3), claimToken: id("33") },
            recheckPrivateRequest: clear,
            call: third,
          },
        ],
      },
      clock,
    );
    expect(results).toHaveLength(2);
    expect(results[1]).toMatchObject({ state: "ambiguous" });
    expect(third).not.toHaveBeenCalled();
  });

  it("refuses an over-bound work list before reserving a partial run", async () => {
    const boundary = ledger();
    const work = [1, 2, 3, 1].map((ordinal, index) => ({
      request: {
        ...request(ordinal),
        claimToken: id(String(31 + index)),
        operation: "email_send_liability" as const,
        operationId: id(String(41 + index)),
        reservedSendLiability: 3,
      },
      recheckPrivateRequest: clear,
      call: async () => ({
        actualCreditedLiability: "0",
        resolutionCode: "provider_accepted",
        state: "succeeded" as const,
        value: "unexpected",
      }),
    }));
    await expect(
      runLiveLocalOutreachOneShot(
        { ledger: boundary },
        { claims: claims(), work: work as never },
        clock,
      ),
    ).resolves.toEqual([{ outcome: "invalid_scope" }]);
    expect(boundary.reserve).not.toHaveBeenCalled();
  });

  it("enforces the three-send ceiling independently for every subject", async () => {
    const boundary = ledger();
    const work = [1, 2, 3].map((sequence) => ({
      request: {
        ...request(1),
        claimToken: id(String(50 + sequence)),
        operation: "email_send_liability" as const,
        operationId: id(String(60 + sequence)),
        reservedSendLiability: 3,
      },
      recheckPrivateRequest: clear,
      call: async () => ({
        actualCreditedLiability: "0",
        resolutionCode: "provider_accepted",
        state: "succeeded" as const,
        value: "unexpected",
      }),
    }));
    await expect(
      runLiveLocalOutreachOneShot(
        { ledger: boundary },
        { claims: claims(), work: work as never },
        clock,
      ),
    ).resolves.toEqual([{ outcome: "invalid_scope" }]);
    expect(boundary.reserve).not.toHaveBeenCalled();
  });

  it("counts distinct send-liable subjects against maxRecipients", async () => {
    const boundary = ledger();
    const baseClaims = claims();
    const narrowedClaims: LiveLocalOutreachPermitClaimsV1 = {
      ...baseClaims,
      bounds: { ...baseClaims.bounds, recipients: 1, sends: 3 },
    };
    const work = [1, 2, 3].map((ordinal) => ({
      request: {
        ...request(ordinal),
        claimToken: id(String(100 + ordinal)),
        operation:
          ordinal === 1
            ? ("instantly_leads_add" as const)
            : ("email_send_liability" as const),
        operationId: id(String(110 + ordinal)),
        reservedSendLiability: ordinal === 1 ? 0 : 1,
      },
      recheckPrivateRequest: clear,
      call: async () => ({
        actualCreditedLiability: "0",
        resolutionCode: "provider_accepted",
        state: "succeeded" as const,
        value: "unexpected",
      }),
    }));
    await expect(
      runLiveLocalOutreachOneShot(
        { ledger: boundary },
        { claims: narrowedClaims, work: work as never },
        clock,
      ),
    ).resolves.toEqual([{ outcome: "invalid_scope" }]);
    expect(boundary.reserve).not.toHaveBeenCalled();
  });

  it("permits at most one recipient release for each exact subject", async () => {
    const boundary = ledger();
    const release = (suffix: number) => ({
      request: {
        ...request(1),
        operation: "instantly_leads_add" as const,
        claimToken: id(String(70 + suffix)),
        operationId: id(String(80 + suffix)),
        reservedSendLiability: 0,
      },
      recheckPrivateRequest: clear,
      call: async () => ({
        actualCreditedLiability: "0",
        resolutionCode: "provider_accepted",
        state: "succeeded" as const,
        value: "unexpected",
      }),
    });
    await expect(
      runLiveLocalOutreachOneShot(
        { ledger: boundary },
        { claims: claims(), work: [release(1), release(2)] },
        clock,
      ),
    ).resolves.toEqual([{ outcome: "invalid_scope" }]);
    expect(boundary.reserve).not.toHaveBeenCalled();
  });

  it("validates every work item before the first effect is reserved", async () => {
    const boundary = ledger();
    const first = vi.fn(async () => ({
      actualCreditedLiability: "0",
      resolutionCode: "provider_accepted",
      state: "succeeded" as const,
      value: "unexpected",
    }));
    await expect(
      runLiveLocalOutreachOneShot(
        { ledger: boundary },
        {
          claims: claims(),
          work: [
            { request: request(1), recheckPrivateRequest: clear, call: first },
            {
              request: {
                ...request(2),
                claimToken: id("92"),
                subject: { ...request(2).subject!, personId: id("99") },
              },
              recheckPrivateRequest: clear,
              call: first,
            },
          ],
        },
        clock,
      ),
    ).resolves.toEqual([{ outcome: "invalid_scope" }]);
    expect(boundary.reserve).not.toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();
  });
});

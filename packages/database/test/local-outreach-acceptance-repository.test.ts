import { describe, expect, it, vi } from "vitest";

import {
  createLocalOutreachAcceptanceRepository,
  LocalOutreachAcceptanceRepositoryError,
  type CreateLocalOutreachAcceptanceRunInput,
  type LocalOutreachAcceptanceQueryExecutor,
} from "../src/local-outreach-acceptance-repository.js";

const id = (suffix: string) =>
  `10000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const databaseIdentity = `sha256:${"a".repeat(64)}`;

function createInput(
  overrides: Partial<CreateLocalOutreachAcceptanceRunInput> = {},
): CreateLocalOutreachAcceptanceRunInput {
  return {
    databaseIdentity,
    runId: id("1"),
    actorMemberId: id("5"),
    companyId: id("2"),
    roleId: id("3"),
    campaignId: id("4"),
    campaignMutationBounds: null,
    campaignVersionId: null,
    sendingInboxId: null,
    phase: "sending_setup",
    sendingPlanDigest: `sha256:${"b".repeat(64)}`,
    recipients: [1, 2, 3].map((ordinal) => ({
      ordinal: ordinal as 1 | 2 | 3,
      candidacyId: id(String(10 + ordinal)),
      personId: id(String(20 + ordinal)),
      testRecipientHash: `hmac-sha256:${String(ordinal).repeat(64)}`,
    })),
    capabilities: ["instantly_order"],
    maxOrders: 1,
    maxContactEnrichmentCalls: 0,
    maxContactEnrichmentCreditedLiability: 0n,
    maxCampaignMutations: 0,
    maxRecipients: 0,
    maxSends: 0,
    issuedAt: new Date("2026-09-10T13:50:00.000Z"),
    expiresAt: new Date("2026-09-10T14:00:00.000Z"),
    ...overrides,
  };
}

function sqlText(
  execute: ReturnType<typeof vi.fn<LocalOutreachAcceptanceQueryExecutor>>,
) {
  return execute.mock.calls[0]?.[0].join("$") ?? "";
}

describe("operator-only local Outreach acceptance repository", () => {
  it("binds the complete exact run scope and hard bounds", async () => {
    const execute = vi
      .fn<LocalOutreachAcceptanceQueryExecutor>()
      .mockResolvedValue([
        { value: { schemaVersion: 1, outcome: "created", runId: id("1") } },
      ]);
    const input = createInput();

    await expect(
      createLocalOutreachAcceptanceRepository(execute).createRun(input),
    ).resolves.toEqual({
      schemaVersion: 1,
      outcome: "created",
      runId: id("1"),
    });
    expect(sqlText(execute)).toContain(
      "private.create_local_outreach_acceptance_run(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      input.databaseIdentity,
      input.runId,
      input.companyId,
      input.roleId,
      input.campaignId,
      null,
      JSON.stringify(input.recipients),
      input.capabilities,
      1,
      0,
      0n,
      0,
      0,
      0,
      input.expiresAt,
      input.actorMemberId,
      input.phase,
      input.sendingPlanDigest,
      input.issuedAt,
      null,
      "null",
    ]);
  });

  it("accepts the separate inbox-independent contact-enrichment phase", async () => {
    const execute = vi
      .fn<LocalOutreachAcceptanceQueryExecutor>()
      .mockResolvedValue([
        { value: { schemaVersion: 1, outcome: "created", runId: id("1") } },
      ]);
    const input = createInput({
      phase: "contact_enrichment",
      sendingPlanDigest: null,
      capabilities: ["contact_enrichment"],
      maxOrders: 0,
      maxContactEnrichmentCalls: 3,
      maxContactEnrichmentCreditedLiability: 6n,
    });

    await expect(
      createLocalOutreachAcceptanceRepository(execute).createRun(input),
    ).resolves.toMatchObject({ outcome: "created" });
  });

  it("binds an exact outreach version and one-shot campaign operations", async () => {
    const execute = vi
      .fn<LocalOutreachAcceptanceQueryExecutor>()
      .mockResolvedValue([
        { value: { schemaVersion: 1, outcome: "created", runId: id("1") } },
      ]);
    const campaignMutationBounds = {
      activate: 1,
      configureDay: 1,
      create: 1,
      pause: 1,
      update: 1,
    } as const;
    const input = createInput({
      campaignMutationBounds,
      campaignVersionId: id("7"),
      capabilities: ["campaign_mutation", "email_send", "recipient_release"],
      maxCampaignMutations: 5,
      maxOrders: 0,
      maxRecipients: 3,
      maxSends: 9,
      phase: "outreach_execution",
      sendingInboxId: id("6"),
      sendingPlanDigest: null,
    });

    await expect(
      createLocalOutreachAcceptanceRepository(execute).createRun(input),
    ).resolves.toMatchObject({ outcome: "created" });
    expect(execute.mock.calls[0]?.slice(-2)).toEqual([
      input.campaignVersionId,
      JSON.stringify(campaignMutationBounds),
    ]);
  });

  it.each([
    ["unknown database", { databaseIdentity: "production" }],
    ["two recipients", { recipients: createInput().recipients.slice(0, 2) }],
    [
      "duplicate recipient hash",
      {
        recipients: createInput().recipients.map((recipient) => ({
          ...recipient,
          testRecipientHash: `hmac-sha256:${"a".repeat(64)}`,
        })),
      },
    ],
    [
      "unkeyed recipient digest",
      {
        recipients: createInput().recipients.map((recipient, index) => ({
          ...recipient,
          testRecipientHash: `sha256:${String(index + 1).repeat(64)}`,
        })),
      },
    ],
    ["oversized order bound", { maxOrders: 2 }],
    [
      "repeated campaign operation",
      {
        campaignMutationBounds: {
          activate: 2,
          configureDay: 0,
          create: 0,
          pause: 0,
          update: 0,
        },
        campaignVersionId: id("7"),
        capabilities: ["campaign_mutation"],
        maxCampaignMutations: 2,
        maxOrders: 0,
        phase: "outreach_execution",
        sendingInboxId: id("6"),
        sendingPlanDigest: null,
      },
    ],
    [
      "setup capability outside its phase",
      {
        capabilities: ["instantly_order", "recipient_release"],
      },
    ],
    [
      "outreach phase carrying order authority",
      {
        phase: "outreach_execution",
        sendingInboxId: id("6"),
        sendingPlanDigest: null,
        capabilities: ["instantly_order", "recipient_release"],
        maxRecipients: 3,
      },
    ],
    [
      "permit longer than fifteen minutes",
      { expiresAt: new Date("2026-09-10T14:06:00.000Z") },
    ],
    [
      "duplicate capability",
      { capabilities: ["contact_enrichment", "contact_enrichment"] },
    ],
  ])("refuses %s before querying", async (_label, overrides) => {
    const execute = vi.fn<LocalOutreachAcceptanceQueryExecutor>();
    await expect(
      createLocalOutreachAcceptanceRepository(execute).createRun(
        createInput(
          overrides as Partial<CreateLocalOutreachAcceptanceRunInput>,
        ),
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("maps the phase-1 reservation refusal without inventing a fence", async () => {
    const execute = vi
      .fn<LocalOutreachAcceptanceQueryExecutor>()
      .mockResolvedValue([
        {
          value: { schemaVersion: 1, outcome: "refused" },
        },
      ]);

    await expect(
      createLocalOutreachAcceptanceRepository(execute).reserveEffect({
        databaseIdentity,
        runId: id("1"),
        capability: "contact_enrichment",
        idempotencyKey: `v1|enrich_personal_email|${id("21")}`,
        requestHash: "a".repeat(64),
        candidacyId: id("11"),
        personId: id("21"),
        testRecipientHash: `hmac-sha256:${"1".repeat(64)}`,
        reservedCreditedLiability: 2n,
        reservedSendLiability: 0,
        claimToken: id("32"),
      }),
    ).resolves.toEqual({ schemaVersion: 1, outcome: "refused" });
    expect(sqlText(execute)).toContain(
      "private.reserve_local_outreach_acceptance_effect(",
    );
  });

  it("rejects a recipient-less email-send reservation before querying", async () => {
    const execute = vi.fn<LocalOutreachAcceptanceQueryExecutor>();
    await expect(
      createLocalOutreachAcceptanceRepository(execute).reserveEffect({
        databaseIdentity,
        runId: id("1"),
        capability: "email_send",
        idempotencyKey: `v1|send_initial|${id("21")}`,
        requestHash: "a".repeat(64),
        candidacyId: null,
        personId: null,
        testRecipientHash: null,
        reservedCreditedLiability: 0n,
        reservedSendLiability: 1,
        claimToken: id("32"),
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("maps inert effect doors and the operator-only monotonic halt", async () => {
    const execute = vi
      .fn<LocalOutreachAcceptanceQueryExecutor>()
      .mockResolvedValueOnce([{ value: "refused" }])
      .mockResolvedValueOnce([{ value: "refused" }])
      .mockResolvedValueOnce([{ value: "halted" }]);
    const repository = createLocalOutreachAcceptanceRepository(execute);
    const fence = {
      databaseIdentity,
      runId: id("1"),
      effectId: id("31"),
      claimToken: id("32"),
    };

    await expect(repository.markEffectCalling(fence)).resolves.toBe("refused");
    await expect(
      repository.settleEffect({
        ...fence,
        state: "ambiguous",
        resolutionCode: "provider_unknown",
        actualCreditedLiability: 0n,
      }),
    ).resolves.toBe("refused");
    await expect(
      repository.haltRun({
        databaseIdentity,
        runId: id("1"),
        haltCode: "operator_stop",
      }),
    ).resolves.toBe("halted");
  });

  it("rejects malformed database answers and redacts query failures", async () => {
    const malformed = vi
      .fn<LocalOutreachAcceptanceQueryExecutor>()
      .mockResolvedValue([{ value: "enabled" }]);
    await expect(
      createLocalOutreachAcceptanceRepository(malformed).configureDatabase({
        databaseIdentity,
        confirmation: "CONFIGURE_DISPOSABLE_LOCAL_ACCEPTANCE_DATABASE",
      }),
    ).rejects.toBeInstanceOf(LocalOutreachAcceptanceRepositoryError);

    const failed = vi
      .fn<LocalOutreachAcceptanceQueryExecutor>()
      .mockRejectedValue(new Error("secret connection detail"));
    await expect(
      createLocalOutreachAcceptanceRepository(failed).haltRun({
        databaseIdentity,
        runId: id("1"),
        haltCode: "operator_stop",
      }),
    ).rejects.toEqual(
      new LocalOutreachAcceptanceRepositoryError("query_failed"),
    );
  });
});

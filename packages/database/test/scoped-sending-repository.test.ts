import { describe, expect, it, vi } from "vitest";
import type {
  SendingControlFence,
  SendingControlIntent,
} from "@provena/domain";
import { createScopedSendingRepository } from "../src/scoped-sending-repository.ts";

const id = (n: number) =>
  `15100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = {
  grantId: id(1),
  providerCredentialSha256: `sha256:${"a".repeat(64)}`,
};
const sanitizer = {
  sanitizeBody: () => ({ ok: false as const, refusals: [] }),
};
const intent: SendingControlIntent = {
  requestId: id(10),
  providerCampaignId: id(2),
  campaignId: id(3),
  roleId: id(4),
  companyId: id(5),
  sendingInboxId: id(6),
  providerConnectionId: id(7),
  controlOrdinal: 2,
  desiredGeneration: 1,
  subject: { kind: "scoped_sending_stop", id: id(8) },
  operation: "pause",
  requestHash: "b".repeat(64),
};
const fence: SendingControlFence = {
  ownerToken: id(20),
  ownerGeneration: 1,
  effectToken: id(21),
  effectGeneration: 1,
  acquiredAt: 1000,
  expiresAt: 2000,
};
const admission = {
  ...scope,
  controlRequestId: intent.requestId,
  expectedClaimToken: fence.ownerToken,
  expectedClaimGeneration: 1,
  expectedEffectClaimToken: fence.effectToken,
  expectedEffectClaimGeneration: 1,
  correlationId: id(22),
};
type ScopedSendingExecutor = Parameters<
  typeof createScopedSendingRepository
>[0];
function store(value: unknown) {
  const execute = vi.fn<ScopedSendingExecutor>(async () => value);
  return {
    execute,
    repository: createScopedSendingRepository(execute, sanitizer),
  };
}
const readyScope = {
  schemaVersion: 1,
  outcome: "ready",
  grantId: id(1),
  campaignId: id(3),
  providerCampaignId: id(2),
  sendingInboxId: id(6),
  providerConnectionId: id(7),
  sourceVersionId: id(9),
  payloadSha256: "b".repeat(64),
  externalCampaignId: "campaign-synthetic",
  mailboxEmail: "sender@example.test",
  members: [
    {
      campaignMembershipId: id(30),
      contactMethodId: id(31),
      contactValue: "recipient@example.test",
      enrollmentId: null,
      externalLeadId: null,
    },
  ],
};

describe("scoped Sending protected repository", () => {
  it.each([
    "launch",
    "join",
    "pause",
    "resume",
    "resume_sends",
    "authorize_day",
    "halt",
  ])(
    "decodes canonical scoped %s work for the guarded worker",
    async (kind) => {
      const work = {
        outcome: "ready",
        grantId: scope.grantId,
        campaignId: id(2),
        providerCampaignId: id(3),
        sendingInboxId: id(4),
        memberIds: [id(5)],
        currentDay: "2026-09-22",
        pendingTransitions: [
          {
            transitionId: id(6),
            outboxEventId: id(7),
            correlationId: id(8),
            kind,
          },
        ],
      };
      expect(
        await store([{ value: work }]).repository.listScopedSendingWork({
          ...scope,
          limit: 10,
        }),
      ).toEqual(work);
      const invalidWork = {
        ...work,
        pendingTransitions: [
          { ...work.pendingTransitions[0], kind: "unregistered_command" },
        ],
      };
      await expect(
        store([{ value: invalidWork }]).repository.listScopedSendingWork({
          ...scope,
          limit: 10,
        }),
      ).rejects.toThrow("scoped_sending_invalid_result");
    },
  );
  it.each(["restored", "replayed", "not_due", "conflict"] as const)(
    "returns the protected calendar restoration outcome %s",
    async (outcome) => {
      const { repository, execute } = store([
        { value: { schemaVersion: 1, outcome } },
      ]);
      expect(
        await repository.restoreExpiredScopedSendingCalendar(scope.grantId),
      ).toBe(outcome);
      expect(execute.mock.calls[0]?.slice(1)).toEqual([scope.grantId]);
      expect(execute.mock.calls[0]?.[0].join("?")).toContain(
        "private.restore_expired_scoped_sending_calendar",
      );
    },
  );
  it.each([
    { schemaVersion: 2, outcome: "restored" },
    { schemaVersion: 1, outcome: "approved" },
    { outcome: "restored" },
  ])("rejects malformed calendar restoration evidence %#", async (value) => {
    await expect(
      store([{ value }]).repository.restoreExpiredScopedSendingCalendar(
        scope.grantId,
      ),
    ).rejects.toThrow("scoped_sending_invalid_result");
  });
  it("binds the private scope to parameterized SQL and returns pending identity without inventing lead evidence", async () => {
    const { repository, execute } = store([{ value: readyScope }]);
    expect(
      await repository.loadScopedSendingProviderScope(scope),
    ).toMatchObject({ outcome: "ready", members: readyScope.members });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      scope.grantId,
      scope.providerCredentialSha256,
    ]);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_scoped_sending_provider_scope",
    );
  });
  it("decodes the amended four-contact scope but refuses a fifth", async () => {
    const members = Array.from({ length: 5 }, (_, i) => ({
      ...readyScope.members[0]!,
      campaignMembershipId: id(100 + i),
      contactMethodId: id(200 + i),
      contactValue: `recipient-${i}@example.test`,
    }));
    expect(
      await store([
        { value: { ...readyScope, members: members.slice(0, 4) } },
      ]).repository.loadScopedSendingProviderScope(scope),
    ).toMatchObject({ members: members.slice(0, 4) });
    await expect(
      store([
        { value: { ...readyScope, members } },
      ]).repository.loadScopedSendingProviderScope(scope),
    ).rejects.toThrow("scoped_sending_invalid_result");
  });
  it.each([
    { ...readyScope, grantId: id(99) },
    { ...readyScope, members: [] },
    { ...readyScope, members: [readyScope.members[0], readyScope.members[0]] },
    { ...readyScope, payloadSha256: "not-a-hash" },
    {
      ...readyScope,
      members: [{ ...readyScope.members[0], enrollmentId: "bad" }],
    },
  ])("rejects malformed or mismatched provider scope %#", async (value) => {
    await expect(
      store([{ value }]).repository.loadScopedSendingProviderScope(scope),
    ).rejects.toThrow("scoped_sending_invalid_result");
  });
  it.each([
    [],
    [{ value: readyScope }, { value: readyScope }],
    { value: readyScope },
    [{ value: null }],
  ])("refuses a non-single protected envelope %#", async (value) => {
    await expect(
      store(value).repository.loadScopedSendingProviderScope(scope),
    ).rejects.toThrow("scoped_sending_invalid_result");
  });
  it("keeps refusal content-free", async () => {
    expect(
      await store([
        { value: { outcome: "unavailable", members: readyScope.members } },
      ]).repository.loadScopedSendingProviderScope(scope),
    ).toEqual({ outcome: "unavailable" });
  });
  it.each(["admitted", "replayed"] as const)(
    "decodes bounded epoch integers for %s without losing bigint precision",
    async (outcome) => {
      expect(
        await store([
          {
            value: {
              outcome,
              admissionId: id(40),
              validUntil: "1800000000000",
            },
          },
        ]).repository.admitScopedSendingControl(admission),
      ).toEqual({ outcome, admissionId: id(40), validUntil: 1800000000000 });
    },
  );
  it.each(["9007199254740993", 1.5, -1, "1e3"])(
    "rejects unsafe admission validity %s",
    async (validUntil) => {
      await expect(
        store([
          { value: { outcome: "admitted", admissionId: id(40), validUntil } },
        ]).repository.admitScopedSendingControl(admission),
      ).rejects.toThrow("scoped_sending_invalid_result");
    },
  );
  it("refuses malformed claim inputs before SQL", async () => {
    const { repository, execute } = store([]);
    await expect(
      repository.admitScopedSendingControl({
        ...admission,
        expectedClaimGeneration: Number.MAX_SAFE_INTEGER + 1,
      }),
    ).rejects.toThrow();
    await expect(
      repository.admitScopedSendingControl({
        ...admission,
        expectedEffectClaimToken: "other",
      }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
  it.each([
    "prior_role_contact",
    "concurrent_outreach",
    "outcome_uncertain",
  ] as const)("preserves scoped contact-policy denial %s", async (reason) => {
    expect(
      await store([
        { value: { outcome: "denied", reason } },
      ]).repository.admitScopedSendingControl(admission),
    ).toEqual({ outcome: "denied", reason });
  });
  it("reports a cancelled scoped admission as a timeout and rethrows any other failure", async () => {
    const { repository, execute } = store([]);
    execute.mockRejectedValueOnce({
      code: "P2010",
      meta: {
        driverAdapterError: {
          cause: {
            originalCode: "57014",
            originalMessage: "canceling statement due to statement timeout",
          },
        },
      },
    });
    await expect(
      repository.admitScopedSendingControl(admission),
    ).resolves.toEqual({ outcome: "unavailable", cause: "database_timeout" });
    const outage = new Error("synthetic outage");
    execute.mockRejectedValueOnce(outage);
    await expect(repository.admitScopedSendingControl(admission)).rejects.toBe(
      outage,
    );
  });
  it("keeps named admission refusal and rejects invented vocabulary", async () => {
    expect(
      await store([
        { value: { outcome: "denied", reason: "authorization_expired" } },
      ]).repository.admitScopedSendingControl(admission),
    ).toEqual({ outcome: "denied", reason: "authorization_expired" });
    await expect(
      store([
        { value: { outcome: "denied", reason: "looks_safe" } },
      ]).repository.admitScopedSendingControl(admission),
    ).rejects.toThrow();
  });
  it("accepts only a Pause for the exact due obligation", async () => {
    const value = {
      outcome: "control",
      intent,
      source: {
        externalId: "campaign-synthetic",
        mailboxEmail: "sender@example.test",
      },
    };
    const input = {
      obligationId: id(8),
      candidateRequestId: id(10),
      correlationId: id(22),
    };
    expect(
      await store([{ value }]).repository.loadScopedSendingStopControl(input),
    ).toEqual(value);
    await expect(
      store([{ value }]).repository.loadScopedSendingStopControl({
        ...input,
        obligationId: id(99),
      }),
    ).rejects.toThrow();
    await expect(
      store([
        { value: { ...value, intent: { ...intent, operation: "activate" } } },
      ]).repository.loadScopedSendingStopControl(input),
    ).rejects.toThrow();
  });
  it.each([
    { predecessorUnresolved: "false" },
    { dayControl: {} },
    { configurationWindow: {} },
    { validUntil: 1000 },
    { headOrdinal: "9007199254740993" },
  ])("refuses malformed cleanup readiness %#", async (changed) => {
    const value = {
      outcome: "ready",
      checkedAt: 1000,
      validUntil: 2000,
      headOrdinal: 2,
      desiredGeneration: 1,
      predecessorUnresolved: false,
      dayControl: null,
      configurationWindow: null,
      ...changed,
    };
    await expect(
      store([{ value }]).repository.recheckScopedSendingStopControl({
        intent,
        fence,
        correlationId: id(22),
      }),
    ).rejects.toThrow("scoped_sending_invalid_result");
  });
  it("preserves unresolved predecessors rather than coercing their truth", async () => {
    const value = {
      outcome: "ready",
      checkedAt: 1000,
      validUntil: 2000,
      headOrdinal: "2",
      desiredGeneration: 1,
      predecessorUnresolved: true,
      dayControl: null,
      configurationWindow: null,
    };
    expect(
      await store([{ value }]).repository.recheckScopedSendingStopControl({
        intent,
        fence,
        correlationId: id(22),
      }),
    ).toEqual({ ...value, intent, fence, headOrdinal: 2 });
  });
  it("rejects unsafe row counters and decodes native bigint values", async () => {
    const row = {
      providerCampaignId: id(2),
      sendingInboxId: id(6),
      desiredGeneration: 5n,
      scanObservedAt: null,
    };
    expect(
      await store([row]).repository.listScopedSendingReleaseCampaigns({
        ...scope,
        limit: 5,
      }),
    ).toEqual([
      {
        providerCampaignId: id(2),
        sendingInboxId: id(6),
        desiredGeneration: 5,
        scanCursor: { id: id(2), observedAt: null },
      },
    ]);
    await expect(
      store([
        { ...row, desiredGeneration: 9007199254740993n },
      ]).repository.listScopedSendingReleaseCampaigns({ ...scope, limit: 5 }),
    ).rejects.toThrow();
  });
  it("refuses out-of-bounds discovery before issuing SQL", async () => {
    const { execute, repository } = store([]);
    await expect(
      repository.listScopedSendingWork({ ...scope, limit: 101 }),
    ).rejects.toThrow("scoped_sending_invalid_input");
    expect(execute).not.toHaveBeenCalled();
  });
});

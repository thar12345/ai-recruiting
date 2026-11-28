import { describe, expect, it, vi } from "vitest";
import { createLinkedInAdmissionRepository } from "../src/linkedin-admission-repository.ts";
const id = "31600000-0000-4000-8000-000000000001";
const other = "31600000-0000-4000-8000-000000000002";
const actor = { actorMemberId: id, actorAuthUserId: other };
function repo(value: unknown) {
  const execute = vi.fn(async () => value);
  return {
    execute,
    port: createLinkedInAdmissionRepository(
      execute,
      () => new Error("sanitized"),
    ),
  };
}
describe("LinkedIn admission repository", () => {
  it("returns durable already-admitted identity without constructing another intent", async () => {
    const result = {
      outcome: "already_admitted",
      enrollmentId: id,
      membershipId: id,
      versionId: id,
      senderContextId: id,
      senderAccountId: id,
      queueEnteredAt: "2026-11-22T10:00:00Z",
    };
    const { port } = repo([{ value: result }]);
    await expect(
      port.admitLinkedInCandidate({ membershipId: id, correlationId: other }),
    ).resolves.toEqual({
      ...result,
      queueEnteredAt: new Date(result.queueEnteredAt),
    });
  });
  it.each([
    "prior_role_contact",
    "concurrent_outreach",
    "outcome_uncertain",
    "sender_profile_conflict",
    "rendering_invalid",
  ])("preserves %s safety refusal", async (reason) => {
    const { port } = repo([{ value: { outcome: "excluded", reason } }]);
    await expect(
      port.admitLinkedInCandidate({ membershipId: id, correlationId: other }),
    ).resolves.toEqual({ outcome: "excluded", reason });
  });
  it("rejects a fabricated or incomplete refusal", async () => {
    const { port } = repo([
      { value: { outcome: "excluded", reason: "skip_suppression" } },
    ]);
    await expect(
      port.admitLinkedInCandidate({ membershipId: id, correlationId: other }),
    ).rejects.toThrow("sanitized");
  });
  it("rejects a receipt attributed to another candidate", async () => {
    const { port } = repo([
      {
        value: {
          outcome: "admitted",
          enrollmentId: id,
          membershipId: other,
          versionId: id,
          senderContextId: id,
          senderAccountId: id,
          queueEnteredAt: "2026-11-22T10:00:00Z",
        },
      },
    ]);
    await expect(
      port.admitLinkedInCandidate({ membershipId: id, correlationId: other }),
    ).rejects.toThrow("sanitized");
  });
  it("does not accept provider success as admission authority", async () => {
    const { port } = repo([{ value: { outcome: "sent" } }]);
    await expect(
      port.admitLinkedInCandidate({ membershipId: id, correlationId: other }),
    ).rejects.toThrow("sanitized");
  });
  it("caps reconciliation work before issuing a database query", async () => {
    const { port, execute } = repo([]);
    await expect(
      port.listPendingLinkedInAdmissions({ roleId: null, limit: 251 }),
    ).rejects.toThrow("sanitized");
    expect(execute).not.toHaveBeenCalled();
  });
  it("rejects repeated worklist IDs", async () => {
    const { port } = repo([{ value: [id, id] }]);
    await expect(
      port.listPendingLinkedInAdmissions({ roleId: null, limit: 100 }),
    ).rejects.toThrow("sanitized");
  });
  it("cannot fabricate a provider-absence proof from an unknown result", async () => {
    const { port } = repo([{ value: { outcome: "unknown" } }]);
    await expect(
      port.releaseLinkedInPreContactReservation({ enrollmentId: id }),
    ).rejects.toThrow("sanitized");
  });
  it("preserves missing admission observations as unevaluated", async () => {
    const result = {
      outcome: "loaded",
      observations: [
        {
          membershipId: id,
          enrollmentId: null,
          reason: null,
          observedAt: null,
        },
      ],
    };
    const { port } = repo([{ value: result }]);
    await expect(
      port.loadLinkedInAdmissionStatus(actor, {
        roleId: other,
        membershipIds: [id],
      }),
    ).resolves.toEqual(result);
  });
  it("rejects duplicate scoped results concealing another requested row", async () => {
    const observation = {
      membershipId: id,
      enrollmentId: null,
      reason: null,
      observedAt: null,
    };
    const { port } = repo([
      {
        value: { outcome: "loaded", observations: [observation, observation] },
      },
    ]);
    await expect(
      port.loadLinkedInAdmissionStatus(actor, {
        roleId: other,
        membershipIds: [id, other],
      }),
    ).rejects.toThrow("sanitized");
  });
  it("keeps exact-version activation conflicts explicit", async () => {
    const { port } = repo([{ value: { outcome: "conflict" } }]);
    await expect(
      port.activateLinkedInRole(actor, {
        roleId: id,
        expectedVersionId: id,
        expectedSenderContextId: id,
        expectedLockVersion: BigInt(3),
        idempotencyKey: "activate",
        correlationId: other,
      }),
    ).resolves.toEqual({ outcome: "conflict" });
  });
});

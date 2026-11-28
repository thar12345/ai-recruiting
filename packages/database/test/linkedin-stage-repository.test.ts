import { describe, expect, it, vi } from "vitest";
import { createLinkedInStageRepository } from "../src/linkedin-stage-repository.ts";
const stageId = "00000000-0000-4000-8000-000000000001";
function setup(value: unknown) {
  const execute = vi.fn<
    (
      query: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => value);
  return {
    execute,
    port: createLinkedInStageRepository(execute, () => new Error("sanitized")),
  };
}
describe("LinkedIn stage repository", () => {
  it("reads bounded identifier-only recovery rows", async () => {
    const s = setup([
      { result: [{ stageId, companyId: stageId, roleId: stageId }] },
    ]);
    expect(await s.port.recoverLinkedInStagePreparations({ limit: 2 })).toEqual(
      [{ stageId, companyId: stageId, roleId: stageId }],
    );
  });
  it("rejects oversized recovery and unexpected result keys", async () => {
    for (const result of [
      [{ stageId, companyId: stageId, roleId: stageId, copy: "private" }],
      [1, 2, 3],
    ]) {
      const s = setup([{ result }]);
      await expect(
        s.port.recoverLinkedInStagePreparations({ limit: 2 }),
      ).rejects.toThrow("sanitized");
    }
  });
  it("rejects malformed identifier before database access", async () => {
    const s = setup([]);
    await expect(
      s.port.claimLinkedInStagePreparation({ stageId: "wrong" }),
    ).rejects.toThrow("sanitized");
    expect(s.execute).not.toHaveBeenCalled();
  });
  it("does not expose raw database failures", async () => {
    const s = setup(null);
    s.execute.mockRejectedValue(new Error("private upstream body"));
    await expect(
      s.port.claimLinkedInStagePreparation({ stageId }),
    ).rejects.toThrow(/^sanitized$/u);
  });
  it("maps fenced refusals without success and rejects unknown outcomes", async () => {
    for (const outcome of ["stale", "held"]) {
      const s = setup([{ result: { outcome } }]);
      expect(
        await s.port.authorizeLinkedInStageEffect({
          stageId,
          claimToken: stageId,
          generation: 1,
          operation: "sequence",
        }),
      ).toEqual({ outcome });
    }
    const s = setup([{ result: { outcome: "sent" } }]);
    await expect(
      s.port.claimLinkedInStagePreparation({ stageId }),
    ).rejects.toThrow("sanitized");
  });
  it("serializes lock versions losslessly", async () => {
    const s = setup([{ result: { outcome: "conflict" } }]);
    await s.port.requestLinkedInStagePreparation(
      { actorMemberId: stageId, actorAuthUserId: stageId },
      {
        companyId: stageId,
        roleId: stageId,
        versionId: stageId,
        senderContextId: stageId,
        enrollmentId: null,
        stage: "invite",
        expectedLockVersion: 9007199254740993n,
        idempotencyKey: stageId,
        correlationId: stageId,
      },
    );
    expect(s.execute.mock.calls[0]?.[3]).toContain(
      '"expectedLockVersion":"9007199254740993"',
    );
  });
});

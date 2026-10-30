import { describe, expect, it, vi } from "vitest";
import { createCompanyCreationRepository } from "../src/company-creation-repository.ts";
const id = "00000000-0000-4000-8000-000000000101";
const command = {
  actorMemberId: id,
  actorAuthUserId: id,
  name: "Acme Labs",
  primaryDomain: null,
  trainingUse: "denied" as const,
  idempotencyKey: id,
  correlationId: id,
};
const row = {
  outcome: "created",
  companyId: id,
  companySlug: "acme-labs",
  jobId: id,
  outboxEventId: id,
  replayed: false,
};
describe("Company creation repository", () => {
  it("calls the single guarded transaction with identifiers as bound parameters", async () => {
    const execute = vi.fn().mockResolvedValue([row]);
    expect(
      await createCompanyCreationRepository(
        execute,
        () => new Error("safe"),
      ).createCompany(command),
    ).toEqual(row);
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      id,
      id,
      "Acme Labs",
      null,
      "denied",
      id,
      id,
    ]);
  });
  it.each(
    [
      [],
      [row, row],
      [{ ...row, companySlug: "../roles" }],
      [{ ...row, replayed: true }],
      [{ ...row, unexpected: true }],
      [{ ...row, outboxEventId: null }],
      [{ ...row, outcome: "surprise" }],
    ].map((value) => ({ value })),
  )("rejects incomplete or unexpected result data", async ({ value }) => {
    const repository = createCompanyCreationRepository(
      vi.fn().mockResolvedValue(value),
      () => new Error("safe"),
    );
    await expect(repository.createCompany(command)).rejects.toThrow("safe");
  });
  it.each([
    "actor_forbidden",
    "company_already_exists",
    "company_inactive",
    "idempotency_conflict",
    "invalid_request",
  ])("keeps %s a refusal", async (outcome) => {
    const repository = createCompanyCreationRepository(
      vi.fn().mockResolvedValue([
        {
          outcome,
          companyId: null,
          companySlug: null,
          jobId: null,
          outboxEventId: null,
          replayed: false,
        },
      ]),
      () => new Error("safe"),
    );
    expect(await repository.createCompany(command)).toEqual({ outcome });
  });
});

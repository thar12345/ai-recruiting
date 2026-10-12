import { describe, expect, it, vi } from "vitest";

import {
  loadCompanyDataUsePolicies,
  recordCompanyDataUsePolicy,
  type CompanyDataUsePolicyPort,
  type RecordCompanyDataUsePolicyCommand,
} from "../src/index.js";

const actor = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000102",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
} as const;
const companyId = "00000000-0000-4000-8000-000000000201";
const command: RecordCompanyDataUsePolicyCommand = {
  ...actor,
  basisCode: "client_instruction",
  companyId,
  correlationId: "00000000-0000-4000-8000-000000000301",
  documentReference: "  Email of 2026-10-01  ",
  effectiveFrom: "2026-10-01",
  expectedLockVersion: "3",
  idempotencyKey: "00000000-0000-4000-8000-000000000302",
  note: "",
  now: new Date("2026-10-12T00:00:00Z"),
  trainingUse: "denied",
};

function port(): CompanyDataUsePolicyPort & {
  load: ReturnType<typeof vi.fn>;
  record: ReturnType<typeof vi.fn>;
} {
  const load = vi.fn();
  const record = vi.fn();
  return {
    load,
    loadCompanyDataUsePolicies: load,
    record,
    recordCompanyDataUsePolicy: record,
  };
}

describe("recordCompanyDataUsePolicy", () => {
  it("sends the canonical policy with the actor and the expected version", async () => {
    const database = port();
    database.record.mockResolvedValue({
      lockVersion: "4",
      outcome: "recorded",
      policyId: "00000000-0000-4000-8000-000000000401",
      wasReplayed: false,
    });

    await expect(
      recordCompanyDataUsePolicy(database, command),
    ).resolves.toEqual({
      lockVersion: "4",
      outcome: "recorded",
      policyId: "00000000-0000-4000-8000-000000000401",
      wasReplayed: false,
    });
    expect(database.record).toHaveBeenCalledExactlyOnceWith({
      ...actor,
      basisCode: "client_instruction",
      companyId,
      correlationId: command.correlationId,
      documentReference: "Email of 2026-10-01",
      effectiveFrom: new Date("2026-10-01T00:00:00Z"),
      expectedLockVersion: "3",
      idempotencyKey: command.idempotencyKey,
      note: null,
      trainingUse: "denied",
    });
  });

  it.each([
    ["training choice", { trainingUse: "maybe" }, "invalid_training_use"],
    ["basis", { basisCode: "verbal" }, "invalid_basis_code"],
    ["date", { effectiveFrom: "2026-10-13" }, "invalid_effective_from"],
    ["note", { note: "x".repeat(2001) }, "invalid_note"],
  ])(
    "returns the %s validation code without calling the port",
    async (_label, override, code) => {
      const database = port();
      await expect(
        recordCompanyDataUsePolicy(database, { ...command, ...override }),
      ).resolves.toEqual({ code, outcome: "invalid_input" });
      expect(database.record).not.toHaveBeenCalled();
    },
  );

  it.each([
    { companyId: "nope" },
    { idempotencyKey: "nope" },
    { correlationId: "nope" },
    { expectedLockVersion: "01" },
    { expectedLockVersion: "-1" },
    { expectedLockVersion: "" },
  ])("refuses malformed identifiers and versions %#", async (override) => {
    const database = port();
    await expect(
      recordCompanyDataUsePolicy(database, { ...command, ...override }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(database.record).not.toHaveBeenCalled();
  });

  it("passes a database refusal through unchanged", async () => {
    const database = port();
    database.record.mockResolvedValue({ outcome: "lock_conflict" });
    await expect(
      recordCompanyDataUsePolicy(database, command),
    ).resolves.toEqual({ outcome: "lock_conflict" });
  });
});

describe("loadCompanyDataUsePolicies", () => {
  it("reads through the port for a well-formed Company id", async () => {
    const database = port();
    database.load.mockResolvedValue({ outcome: "actor_forbidden" });
    await expect(
      loadCompanyDataUsePolicies(database, actor, companyId),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    expect(database.load).toHaveBeenCalledExactlyOnceWith(actor, companyId);
  });

  it("treats a malformed Company id as not found without reading", async () => {
    const database = port();
    await expect(
      loadCompanyDataUsePolicies(database, actor, "nope"),
    ).resolves.toEqual({ outcome: "not_found" });
    expect(database.load).not.toHaveBeenCalled();
  });
});

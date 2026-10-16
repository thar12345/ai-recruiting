import { describe, expect, it, vi } from "vitest";

import {
  createCompanyDataUsePolicyRepository,
  type CompanyDataUsePolicyQueryExecutor,
} from "../src/company-data-use-policy-repository.js";

const ids = Object.freeze({
  auth: "00000000-0000-4000-8000-000000000001",
  company: "00000000-0000-4000-8000-000000000002",
  correlation: "00000000-0000-4000-8000-000000000003",
  idempotency: "00000000-0000-4000-8000-000000000004",
  member: "00000000-0000-4000-8000-000000000005",
  newer: "00000000-0000-4000-8000-000000000006",
  older: "00000000-0000-4000-8000-000000000007",
});
const actor = {
  actorAuthUserId: ids.auth,
  actorMemberId: ids.member,
} as const;
const safeError = "Safe data-use policy failure.";

function entry(policyId: string, overrides: Record<string, unknown> = {}) {
  return {
    basisCode: "contract_amendment",
    documentReference: "MSA section 9",
    effectiveFrom: "2026-10-01T00:00:00.000000Z",
    note: null,
    policyId,
    recordedAt: "2026-10-02T09:30:00.123456Z",
    recordedByDisplayName: "Synthetic Recorder",
    recordedByMemberId: ids.member,
    trainingUse: "allowed",
    ...overrides,
  };
}
const loadedRow = {
  companyLockVersion: "2",
  currentPolicyId: ids.newer,
  outcome: "loaded",
  policiesJson: [
    entry(ids.newer, { trainingUse: "denied" }),
    entry(ids.older, { effectiveFrom: "2026-09-01T00:00:00.000000Z" }),
  ],
};
const recordCommand = {
  ...actor,
  basisCode: "client_instruction",
  companyId: ids.company,
  correlationId: ids.correlation,
  documentReference: null,
  effectiveFrom: new Date("2026-10-01T00:00:00Z"),
  expectedLockVersion: "2",
  idempotencyKey: ids.idempotency,
  note: "Client asked by email",
  trainingUse: "denied",
} as const;

function repository(execute: CompanyDataUsePolicyQueryExecutor) {
  return createCompanyDataUsePolicyRepository(
    execute,
    () => new Error(safeError),
  );
}

describe("Company data-use policy repository: load", () => {
  it("maps the history newest first with dates and the current pointer", async () => {
    const execute = vi
      .fn<CompanyDataUsePolicyQueryExecutor>()
      .mockResolvedValue([loadedRow]);

    const result = await repository(execute).loadCompanyDataUsePolicies(
      actor,
      ids.company,
    );

    expect(result).toEqual({
      outcome: "loaded",
      snapshot: {
        companyLockVersion: "2",
        currentPolicyId: ids.newer,
        policies: [
          {
            basisCode: "contract_amendment",
            documentReference: "MSA section 9",
            effectiveFrom: new Date("2026-10-01T00:00:00Z"),
            note: null,
            policyId: ids.newer,
            recordedAt: new Date("2026-10-02T09:30:00.123Z"),
            recordedByDisplayName: "Synthetic Recorder",
            recordedByMemberId: ids.member,
            trainingUse: "denied",
          },
          expect.objectContaining({ policyId: ids.older }),
        ],
      },
    });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain(
      "private.load_company_data_use_policies(",
    );
    expect(values).toEqual([ids.member, ids.auth, ids.company]);
  });

  it("maps a Company with no policy to an empty history", async () => {
    const execute = vi
      .fn<CompanyDataUsePolicyQueryExecutor>()
      .mockResolvedValue([
        {
          companyLockVersion: "0",
          currentPolicyId: null,
          outcome: "loaded",
          policiesJson: [],
        },
      ]);
    await expect(
      repository(execute).loadCompanyDataUsePolicies(actor, ids.company),
    ).resolves.toEqual({
      outcome: "loaded",
      snapshot: {
        companyLockVersion: "0",
        currentPolicyId: null,
        policies: [],
      },
    });
  });

  it.each(["actor_forbidden", "not_found"])(
    "maps the %s refusal",
    async (outcome) => {
      const execute = vi
        .fn<CompanyDataUsePolicyQueryExecutor>()
        .mockResolvedValue([
          {
            companyLockVersion: null,
            currentPolicyId: null,
            outcome,
            policiesJson: null,
          },
        ]);
      await expect(
        repository(execute).loadCompanyDataUsePolicies(actor, ids.company),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    ["no rows", []],
    ["two rows", [loadedRow, loadedRow]],
    ["an extra key", [{ ...loadedRow, extra: true }]],
    ["an unknown outcome", [{ ...loadedRow, outcome: "maybe" }]],
    ["a refusal that carries data", [{ ...loadedRow, outcome: "not_found" }]],
    ["a malformed lock version", [{ ...loadedRow, companyLockVersion: "02" }]],
    [
      "a pointer that is not the first row",
      [{ ...loadedRow, currentPolicyId: ids.older }],
    ],
    ["a pointer without history", [{ ...loadedRow, policiesJson: [] }]],
    ["history without a pointer", [{ ...loadedRow, currentPolicyId: null }]],
    [
      "an unknown training value",
      [
        {
          ...loadedRow,
          policiesJson: [entry(ids.newer, { trainingUse: "yes" })],
        },
      ],
    ],
    [
      "an unknown basis",
      [
        {
          ...loadedRow,
          policiesJson: [entry(ids.newer, { basisCode: "verbal" })],
        },
      ],
    ],
    [
      "a date without microseconds",
      [
        {
          ...loadedRow,
          policiesJson: [entry(ids.newer, { effectiveFrom: "2026-10-01" })],
        },
      ],
    ],
    [
      "an entry with a missing key",
      [
        {
          ...loadedRow,
          policiesJson: [{ ...entry(ids.newer), note: undefined }],
        },
      ],
    ],
    [
      "more than the bounded history",
      [
        {
          ...loadedRow,
          policiesJson: Array.from({ length: 201 }, () => entry(ids.newer)),
        },
      ],
    ],
  ])("fails closed on %s", async (_label, rows) => {
    const execute = vi
      .fn<CompanyDataUsePolicyQueryExecutor>()
      .mockResolvedValue(rows);
    await expect(
      repository(execute).loadCompanyDataUsePolicies(actor, ids.company),
    ).rejects.toThrow(safeError);
  });

  it("raises the safe error when the database call fails", async () => {
    const execute = vi
      .fn<CompanyDataUsePolicyQueryExecutor>()
      .mockRejectedValue(new Error("synthetic secret"));
    await expect(
      repository(execute).loadCompanyDataUsePolicies(actor, ids.company),
    ).rejects.toThrow(safeError);
  });
});

describe("Company data-use policy repository: record", () => {
  it("passes the exact command to the door and maps a recording", async () => {
    const execute = vi
      .fn<CompanyDataUsePolicyQueryExecutor>()
      .mockResolvedValue([
        {
          lockVersion: "3",
          outcome: "recorded",
          policyId: ids.newer,
          wasReplayed: false,
        },
      ]);

    await expect(
      repository(execute).recordCompanyDataUsePolicy(recordCommand),
    ).resolves.toEqual({
      lockVersion: "3",
      outcome: "recorded",
      policyId: ids.newer,
      wasReplayed: false,
    });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    const sql = query?.join("?");
    expect(sql).toContain("private.record_company_data_use_policy(");
    expect(sql).toContain("?::pg_catalog.int8");
    expect(sql).toContain("?::pg_catalog.timestamptz");
    expect(values).toEqual([
      ids.member,
      ids.auth,
      ids.company,
      "2",
      "denied",
      "client_instruction",
      null,
      "2026-10-01T00:00:00.000Z",
      "Client asked by email",
      ids.idempotency,
      ids.correlation,
    ]);
  });

  it.each([
    "actor_forbidden",
    "company_inactive",
    "idempotency_conflict",
    "invalid_request",
    "lock_conflict",
    "not_found",
  ])(
    "maps the %s refusal and tolerates the current lock version",
    async (outcome) => {
      const execute = vi
        .fn()
        .mockResolvedValue([
          { lockVersion: "5", outcome, policyId: null, wasReplayed: false },
        ]);
      await expect(
        repository(execute).recordCompanyDataUsePolicy(recordCommand),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    ["no rows", []],
    [
      "an extra key",
      [
        {
          extra: 1,
          lockVersion: "3",
          outcome: "recorded",
          policyId: ids.newer,
          wasReplayed: false,
        },
      ],
    ],
    [
      "a recording without a policy id",
      [
        {
          lockVersion: "3",
          outcome: "recorded",
          policyId: null,
          wasReplayed: false,
        },
      ],
    ],
    [
      "a recording without a replay flag",
      [
        {
          lockVersion: "3",
          outcome: "recorded",
          policyId: ids.newer,
          wasReplayed: null,
        },
      ],
    ],
    [
      "a refusal that names a policy",
      [
        {
          lockVersion: null,
          outcome: "lock_conflict",
          policyId: ids.newer,
          wasReplayed: false,
        },
      ],
    ],
    [
      "an unknown outcome",
      [
        {
          lockVersion: null,
          outcome: "saved",
          policyId: null,
          wasReplayed: false,
        },
      ],
    ],
  ])("fails closed on %s", async (_label, rows) => {
    const execute = vi
      .fn<CompanyDataUsePolicyQueryExecutor>()
      .mockResolvedValue(rows);
    await expect(
      repository(execute).recordCompanyDataUsePolicy(recordCommand),
    ).rejects.toThrow(safeError);
  });

  it("raises the safe error when the database call fails", async () => {
    const execute = vi
      .fn<CompanyDataUsePolicyQueryExecutor>()
      .mockRejectedValue(new Error("synthetic secret"));
    await expect(
      repository(execute).recordCompanyDataUsePolicy(recordCommand),
    ).rejects.toThrow(safeError);
  });
});

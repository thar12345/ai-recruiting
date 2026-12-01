import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type {
  BeginRoleTalentStudyCommand,
  CompleteRoleTalentStudyCommand,
  RoleTalentStudyResultPayload,
} from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../../src/client.ts";
import {
  createRoleTalentStudyRepository,
  type RoleTalentStudyQueryExecutor,
} from "../../src/talent-intelligence/index.ts";

const ids = {
  actor: "11111111-1111-4111-8111-111111111111",
  auth: "11111111-1111-4111-8111-111111111112",
  correlation: "99999999-9999-4999-8999-999999999999",
  market: "77777777-7777-4777-8777-777777777777",
  role: "33333333-3333-4333-8333-333333333333",
  study: "55555555-5555-4555-8555-555555555555",
};
const fingerprint = "a".repeat(64);
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi.fn<RoleTalentStudyQueryExecutor>().mockResolvedValue(rows);
  return { execute, ...createRoleTalentStudyRepository(execute, error) };
}
type Executor = ReturnType<typeof repository>["execute"];

function door(execute: Executor): string {
  const text = execute.mock.calls[0]![0].join("?");
  return /from (private\.[a-z_]+)\(/u.exec(text)![1]!;
}
function sent(execute: Executor): readonly unknown[] {
  return execute.mock.calls[0]!.slice(1);
}
function casts(execute: Executor): readonly string[] {
  return [
    ...execute.mock.calls[0]![0].join("?").matchAll(
      /\?::pg_catalog\.([a-z0-9]+(?:\[\])?)/gu,
    ),
  ].map((match) => match[1]!);
}

const settingsJson = (overrides: Record<string, unknown> = {}) => ({
  policyVersion: 3,
  role_study_daily_limit_micro_usd: 15_000_000,
  role_study_feeder_minimum_people: 3,
  role_study_max_age_days: 60,
  role_study_minimum_companies: 10,
  role_study_minimum_sample: 30,
  role_study_peer_tracking_count: 5,
  role_study_reserve_micro_usd_per_result: 9000,
  role_study_sample_limit: 300,
  role_study_size_range_percent: 300,
  role_study_title_minimum_people: 3,
  ...overrides,
});
const settings = {
  dailyLimitMicroUsd: 15_000_000,
  feederMinimumPeople: 3,
  maxAgeDays: 60,
  minimumCompanies: 10,
  minimumSample: 30,
  peerTrackingCount: 5,
  reserveMicroUsdPerResult: 9000,
  sampleLimit: 300,
  sizeRangePercent: 300,
  titleMinimumPeople: 3,
};

describe("the request doors", () => {
  const workerCommand = {
    briefFingerprint: fingerprint,
    correlationId: ids.correlation,
    idempotencyKey: "r1:abc:2026-11-30",
    roleId: ids.role,
  };

  it("send the Role, the fingerprint, the key and the correlation id with their casts", async () => {
    const { execute, worker } = repository([
      { outcome: "requested", reason: "first", studyId: ids.study },
    ]);
    const answer = await worker.requestRoleTalentStudy({
      ...workerCommand,
      roleId: ids.role.toUpperCase(),
    });
    expect(door(execute)).toBe("private.request_role_talent_study");
    expect(sent(execute)).toEqual([
      ids.role,
      fingerprint,
      "r1:abc:2026-11-30",
      ids.correlation,
    ]);
    expect(casts(execute)).toEqual(["uuid", "text", "text", "uuid"]);
    expect(answer).toEqual({
      outcome: "requested",
      reason: "first",
      studyId: ids.study,
    });
  });

  it("read every outcome of the worker door and refuse a field that does not belong to it", async () => {
    for (const outcome of [
      "already_active",
      "already_current",
      "recently_failed",
    ] as const) {
      const { worker } = repository([
        { outcome, reason: null, studyId: ids.study },
      ]);
      expect(await worker.requestRoleTalentStudy(workerCommand)).toEqual({
        outcome,
        reason: null,
        studyId: ids.study,
      });
    }
    for (const outcome of [
      "role_not_found",
      "idempotency_conflict",
      "invalid_request",
    ] as const) {
      const { worker } = repository([{ outcome, reason: null, studyId: null }]);
      expect(await worker.requestRoleTalentStudy(workerCommand)).toEqual({
        outcome,
      });
    }
    for (const row of [
      { outcome: "requested", reason: null, studyId: ids.study },
      { outcome: "requested", reason: "other", studyId: ids.study },
      { outcome: "already_active", reason: "first", studyId: ids.study },
      { outcome: "already_active", reason: null, studyId: null },
      { outcome: "role_not_found", reason: null, studyId: ids.study },
      { outcome: "actor_forbidden", reason: null, studyId: null },
      { outcome: "made_up", reason: null, studyId: null },
      { extra: 1, outcome: "requested", reason: "first", studyId: ids.study },
    ]) {
      const { worker } = repository([row]);
      await expect(
        worker.requestRoleTalentStudy(workerCommand),
      ).rejects.toThrow("database unavailable");
    }
    const { worker: twoRows } = repository([
      { outcome: "requested", reason: "first", studyId: ids.study },
      { outcome: "requested", reason: "first", studyId: ids.study },
    ]);
    await expect(twoRows.requestRoleTalentStudy(workerCommand)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("send the Member door its actor first and read actor_forbidden, which the worker door never answers", async () => {
    const { execute, member } = repository([
      { outcome: "requested", reason: "member", studyId: ids.study },
    ]);
    await member.requestRoleTalentStudyForMember({
      actorAuthUserId: ids.auth,
      actorMemberId: ids.actor,
      ...workerCommand,
      idempotencyKey: "ask-1",
    });
    expect(door(execute)).toBe("private.request_role_talent_study_for_member");
    expect(sent(execute)).toEqual([
      ids.actor,
      ids.auth,
      ids.role,
      fingerprint,
      "ask-1",
      ids.correlation,
    ]);
    const forbidden = repository([
      { outcome: "actor_forbidden", reason: null, studyId: null },
    ]);
    expect(
      await forbidden.member.requestRoleTalentStudyForMember({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.actor,
        ...workerCommand,
        idempotencyKey: "ask-1",
      }),
    ).toEqual({ outcome: "actor_forbidden" });
    const recently = repository([
      { outcome: "recently_failed", reason: null, studyId: ids.study },
    ]);
    await expect(
      recently.member.requestRoleTalentStudyForMember({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.actor,
        ...workerCommand,
        idempotencyKey: "ask-1",
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuse an operand the door could not take, without a query", async () => {
    const { execute, member, worker } = repository([]);
    for (const bad of [
      { ...workerCommand, roleId: "nope" },
      { ...workerCommand, briefFingerprint: "A".repeat(64) },
      { ...workerCommand, briefFingerprint: "abc" },
      { ...workerCommand, idempotencyKey: "" },
      { ...workerCommand, idempotencyKey: "k".repeat(161) },
      { ...workerCommand, correlationId: "nope" },
    ]) {
      await expect(worker.requestRoleTalentStudy(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    await expect(
      member.requestRoleTalentStudyForMember({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.actor,
        ...workerCommand,
        idempotencyKey: "k".repeat(129),
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the walk door", () => {
  const row = (overrides: Record<string, unknown> = {}) => [
    {
      finished: false,
      outcome: "listed",
      roleIds: [ids.role],
      scannedCount: 100,
      ...overrides,
    },
  ];

  it("sends the window and reads the Roles, how many were read and whether the lap ended", async () => {
    const { execute, worker } = repository(row());
    expect(await worker.walkRoleTalentStudyRoles({ scanLimit: 100 })).toEqual({
      finished: false,
      outcome: "listed",
      roleIds: [ids.role],
      scannedCount: 100,
    });
    expect(door(execute)).toBe("private.walk_role_talent_study_roles");
    expect(sent(execute)).toEqual([100]);
    expect(casts(execute)).toEqual(["int4"]);
  });

  it("reads busy and invalid_request as bare outcomes", async () => {
    for (const outcome of ["busy", "invalid_request"] as const) {
      const { worker } = repository([
        { finished: null, outcome, roleIds: null, scannedCount: null },
      ]);
      expect(await worker.walkRoleTalentStudyRoles({ scanLimit: 100 })).toEqual(
        {
          outcome,
        },
      );
    }
  });

  it("refuses a lap that ends with a full window, one that ends short, more Roles than read, a repeat and a bound broken", async () => {
    for (const bad of [
      row({ finished: true }),
      row({ finished: false, scannedCount: 50 }),
      row({ finished: true, scannedCount: 50, roleIds: [ids.role, ids.role] }),
      row({ roleIds: Array.from({ length: 101 }, () => ids.role) }),
      row({ scannedCount: 101 }),
      row({ roleIds: [ids.role, ids.actor], scannedCount: 1, finished: true }),
      [
        {
          finished: null,
          outcome: "busy",
          roleIds: [ids.role],
          scannedCount: null,
        },
      ],
    ]) {
      const { worker } = repository(bad);
      await expect(
        worker.walkRoleTalentStudyRoles({ scanLimit: 100 }),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, worker } = repository(row());
    await expect(
      worker.walkRoleTalentStudyRoles({ scanLimit: 0 }),
    ).rejects.toThrow();
    await expect(
      worker.walkRoleTalentStudyRoles({ scanLimit: 201 }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the claim door", () => {
  const claimedRow = (overrides: Record<string, unknown> = {}) => [
    {
      briefFingerprint: fingerprint,
      interruptedCount: 1,
      outcome: "claimed",
      roleId: ids.role,
      settingsJson: settingsJson(),
      studyId: ids.study,
      ...overrides,
    },
  ];

  it("sends the study and the excluded list and reads the settings of the version", async () => {
    const { execute, worker } = repository(claimedRow());
    const answer = await worker.claimRoleTalentStudy({
      excludedStudyIds: [ids.market.toUpperCase()],
      studyId: ids.study,
    });
    expect(door(execute)).toBe("private.claim_role_talent_study");
    expect(sent(execute)).toEqual([ids.study, [ids.market]]);
    expect(casts(execute)).toEqual(["uuid", "uuid[]"]);
    expect(answer).toEqual({
      briefFingerprint: fingerprint,
      interruptedCount: 1,
      outcome: "claimed",
      policyVersion: 3,
      roleId: ids.role,
      settings,
      studyId: ids.study,
    });
    expect(Object.isFrozen(answer)).toBe(true);
  });

  it("sends no study for the next one due, and reads what is not claimed", async () => {
    const { execute, worker } = repository(
      claimedRow({
        briefFingerprint: null,
        interruptedCount: 0,
        outcome: "empty",
        roleId: null,
        settingsJson: null,
        studyId: null,
      }),
    );
    expect(
      await worker.claimRoleTalentStudy({
        excludedStudyIds: [],
        studyId: null,
      }),
    ).toEqual({ interruptedCount: 0, outcome: "empty" });
    expect(sent(execute)).toEqual([null, []]);
    for (const outcome of ["busy", "not_due", "not_found"] as const) {
      const other = repository(
        claimedRow({
          briefFingerprint: null,
          interruptedCount: 2,
          outcome,
          roleId: null,
          settingsJson: null,
          studyId: null,
        }),
      );
      expect(
        await other.worker.claimRoleTalentStudy({
          excludedStudyIds: [],
          studyId: ids.study,
        }),
      ).toEqual({ interruptedCount: 2, outcome });
    }
    const invalid = repository([
      {
        briefFingerprint: null,
        interruptedCount: null,
        outcome: "invalid_request",
        roleId: null,
        settingsJson: null,
        studyId: null,
      },
    ]);
    expect(
      await invalid.worker.claimRoleTalentStudy({
        excludedStudyIds: [],
        studyId: null,
      }),
    ).toEqual({ outcome: "invalid_request" });
  });

  it("refuses a claim with a missing field, an extra or missing setting, a bad version or count, and a field on an empty answer", async () => {
    const withoutSetting = { ...settingsJson() } as Record<string, unknown>;
    delete withoutSetting.role_study_sample_limit;
    for (const bad of [
      claimedRow({ studyId: null }),
      claimedRow({ briefFingerprint: "nope" }),
      claimedRow({ settingsJson: withoutSetting }),
      claimedRow({ settingsJson: { ...settingsJson(), extra: 1 } }),
      claimedRow({ settingsJson: settingsJson({ policyVersion: 0 }) }),
      claimedRow({
        settingsJson: settingsJson({ role_study_sample_limit: "300" }),
      }),
      claimedRow({
        settingsJson: settingsJson({ role_study_sample_limit: -1 }),
      }),
      claimedRow({ interruptedCount: 101 }),
      claimedRow({ outcome: "empty" }),
      claimedRow({ outcome: "made_up" }),
    ]) {
      const { worker } = repository(bad);
      await expect(
        worker.claimRoleTalentStudy({ excludedStudyIds: [], studyId: null }),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses an operand the door could not take", async () => {
    const { execute, worker } = repository(claimedRow());
    for (const bad of [
      { excludedStudyIds: ["nope"], studyId: null },
      { excludedStudyIds: [], studyId: "nope" },
      {
        excludedStudyIds: Array.from({ length: 501 }, () => ids.market),
        studyId: null,
      },
    ]) {
      await expect(worker.claimRoleTalentStudy(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the companies door", () => {
  const company = (overrides: Record<string, unknown> = {}) => ({
    crustCompanyId: "6001",
    headcount: 100,
    industryKeys: ["software"],
    marketCompanyId: ids.market,
    trackingStatus: "tracked",
    ...overrides,
  });
  const read = (overrides: Record<string, unknown> = {}) => [
    {
      companiesJson: {
        candidates: [company()],
        candidatesTruncated: false,
        client: company({ trackingStatus: "dormant" }),
        named: [company({ crustCompanyId: null, headcount: null })],
        unresolvedNamedCount: 2,
        ...overrides,
      },
      outcome: "read",
    },
  ];
  const command = {
    clientDomain: "client.example",
    namedTexts: ["Acme Robotics"],
    studyId: ids.study,
  };

  it("sends the study, the domain and the names and reads the companies without a name or a domain", async () => {
    const { execute, worker } = repository(read());
    const answer = await worker.readRoleTalentStudyCompanies(command);
    expect(door(execute)).toBe("private.read_role_talent_study_companies");
    expect(sent(execute)).toEqual([
      ids.study,
      "client.example",
      ["Acme Robotics"],
    ]);
    expect(casts(execute)).toEqual(["uuid", "text", "text[]"]);
    expect(answer).toMatchObject({
      companies: {
        candidates: [
          {
            crustCompanyId: "6001",
            headcount: 100,
            industryKeys: ["software"],
            marketCompanyId: ids.market,
            trackingStatus: "tracked",
          },
        ],
        candidatesTruncated: false,
        unresolvedNamedCount: 2,
      },
      outcome: "read",
    });
    if (answer.outcome === "read") {
      expect(answer.companies.client?.trackingStatus).toBe("dormant");
      expect(answer.companies.named[0]?.crustCompanyId).toBeNull();
    }
  });

  it("reads not_found and invalid_request and refuses a company that carries a name or a domain", async () => {
    for (const outcome of ["not_found", "invalid_request"] as const) {
      const { worker } = repository([{ companiesJson: null, outcome }]);
      expect(await worker.readRoleTalentStudyCompanies(command)).toEqual({
        outcome,
      });
    }
    for (const bad of [
      read({ candidates: [{ ...company(), name: "Acme" }] }),
      read({ client: { ...company(), domain: "acme.example" } }),
      read({ unresolvedNamedCount: 51 }),
      read({ named: Array.from({ length: 51 }, () => company()) }),
      read({ candidates: Array.from({ length: 2001 }, () => company()) }),
      read({ extra: 1 }),
      [{ companiesJson: read()[0]!.companiesJson, outcome: "not_found" }],
    ]) {
      const { worker } = repository(bad);
      await expect(
        worker.readRoleTalentStudyCompanies(command),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("answers unreadable, and does not raise, for a read whose content cannot be used", async () => {
    for (const bad of [
      read({ candidates: [company({ trackingStatus: "dormant" })] }),
      read({ candidates: [company({ industryKeys: ["a", "a"] })] }),
      read({ candidates: [company({ industryKeys: [""] })] }),
      read({ candidates: [company({ industryKeys: ["x".repeat(201)] })] }),
      read({
        candidates: [
          company({
            industryKeys: Array.from({ length: 101 }, (_, i) => `k${i}`),
          }),
        ],
      }),
      read({ candidates: [company({ industryKeys: [1] })] }),
      read({ candidates: [company({ crustCompanyId: "9".repeat(65) })] }),
      read({ candidates: [company(), company()] }),
      read({ candidatesTruncated: true }),
      read({ client: company({ industryKeys: [""] }) }),
    ]) {
      const { worker } = repository(bad);
      expect(await worker.readRoleTalentStudyCompanies(command)).toEqual({
        outcome: "unreadable",
      });
    }
  });

  it("reads every key the door can make of a label, as it is and not as JavaScript would make it", async () => {
    const keys = ["Software", " ", "\tfintech", "x".repeat(200)];
    const { worker } = repository(
      read({ candidates: [company({ industryKeys: keys })] }),
    );
    const answer = await worker.readRoleTalentStudyCompanies(command);
    if (answer.outcome !== "read") throw new Error("expected read");
    expect(answer.companies.candidates[0]?.industryKeys).toEqual(keys);
  });

  const many = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      company({
        crustCompanyId: String(10_000 + index),
        marketCompanyId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      }),
    );

  it("reads a cut list of exactly 2000 candidates as truncated", async () => {
    const { worker } = repository(
      read({ candidates: many(2000), candidatesTruncated: true }),
    );
    const answer = await worker.readRoleTalentStudyCompanies(command);
    if (answer.outcome !== "read") throw new Error("expected read");
    expect(answer.companies.candidates).toHaveLength(2000);
    expect(answer.companies.candidatesTruncated).toBe(true);
  });

  it("reads exactly 2000 candidates that were all the door found as not truncated", async () => {
    const { worker } = repository(
      read({ candidates: many(2000), candidatesTruncated: false }),
    );
    const answer = await worker.readRoleTalentStudyCompanies(command);
    if (answer.outcome !== "read") throw new Error("expected read");
    expect(answer.companies.candidates).toHaveLength(2000);
    expect(answer.companies.candidatesTruncated).toBe(false);
  });

  it("refuses an operand the door could not take", async () => {
    const { execute, worker } = repository(read());
    for (const bad of [
      { ...command, studyId: "nope" },
      { ...command, namedTexts: Array.from({ length: 51 }, (_, i) => `n${i}`) },
      { ...command, namedTexts: [" "] },
      { ...command, namedTexts: ["x".repeat(301)] },
      { ...command, namedTexts: [1 as unknown as string] },
      { ...command, clientDomain: "x".repeat(2049) },
    ]) {
      await expect(worker.readRoleTalentStudyCompanies(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
    await worker.readRoleTalentStudyCompanies({
      ...command,
      clientDomain: null,
    });
    expect(sent(execute)[1]).toBeNull();
  });
});

describe("the begin door", () => {
  const command: BeginRoleTalentStudyCommand = {
    briefFingerprint: fingerprint,
    comparison: {
      candidatesTruncated: false,
      clientHeadcount: 100,
      industrySource: "client",
      marketCompanyIds: [ids.market, ids.role],
      sizeBasis: "client_stage",
      widened: false,
    },
    functionKey: "sales",
    seniorityMax: "director",
    seniorityMin: "senior",
    studyId: ids.study,
  };
  const admitted = (overrides: Record<string, unknown> = {}) => [
    {
      crustCompanyIds: ["6001", "6002"],
      nextEligibleAt: null,
      outcome: "admitted",
      sampleLimit: 300,
      settingsJson: settingsJson(),
      ...overrides,
    },
  ];

  it("sends the study, the fingerprint, the comparison as a document, the function and the band", async () => {
    const { execute, worker } = repository(admitted());
    const answer = await worker.beginRoleTalentStudy(command);
    expect(door(execute)).toBe("private.begin_role_talent_study");
    const values = sent(execute);
    expect(values.slice(0, 2)).toEqual([ids.study, fingerprint]);
    expect(JSON.parse(values[2] as string)).toEqual({
      candidatesTruncated: false,
      clientHeadcount: 100,
      industrySource: "client",
      marketCompanyIds: [ids.market, ids.role],
      sizeBasis: "client_stage",
      widened: false,
    });
    expect(values.slice(3)).toEqual(["sales", "senior", "director"]);
    expect(casts(execute)).toEqual([
      "uuid",
      "text",
      "jsonb",
      "text",
      "text",
      "text",
    ]);
    expect(answer).toEqual({
      crustCompanyIds: ["6001", "6002"],
      outcome: "admitted",
      sampleLimit: 300,
      settings,
    });
  });

  it("reads waiting with its time and the other outcomes as bare", async () => {
    const waiting = repository([
      {
        crustCompanyIds: null,
        nextEligibleAt: new Date("2026-11-30T10:00:02.000Z"),
        outcome: "waiting",
        sampleLimit: null,
        settingsJson: null,
      },
    ]);
    expect(await waiting.worker.beginRoleTalentStudy(command)).toEqual({
      nextEligibleAt: new Date("2026-11-30T10:00:02.000Z"),
      outcome: "waiting",
    });
    for (const outcome of [
      "daily_limit_reached",
      "cap_reached",
      "not_eligible",
      "brief_changed",
      "not_found",
      "invalid_request",
    ] as const) {
      const bare = repository([
        {
          crustCompanyIds: null,
          nextEligibleAt: null,
          outcome,
          sampleLimit: null,
          settingsJson: null,
        },
      ]);
      expect(await bare.worker.beginRoleTalentStudy(command)).toEqual({
        outcome,
      });
    }
  });

  it("refuses an answer with the wrong number of ids, an id that is not a Crustdata id, a limit out of bounds or a field it should not have", async () => {
    for (const bad of [
      admitted({ crustCompanyIds: ["6001"] }),
      admitted({ crustCompanyIds: ["6001", "abc"] }),
      admitted({ crustCompanyIds: ["6001", "0123"] }),
      admitted({ sampleLimit: 0 }),
      admitted({ sampleLimit: 501 }),
      admitted({ nextEligibleAt: new Date() }),
      admitted({ settingsJson: null }),
      [
        {
          crustCompanyIds: ["6001"],
          nextEligibleAt: null,
          outcome: "cap_reached",
          sampleLimit: null,
          settingsJson: null,
        },
      ],
      [
        {
          crustCompanyIds: null,
          nextEligibleAt: null,
          outcome: "waiting",
          sampleLimit: null,
          settingsJson: null,
        },
      ],
    ]) {
      const { worker } = repository(bad);
      await expect(worker.beginRoleTalentStudy(command)).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("refuses an operand the door could not take", async () => {
    const { execute, worker } = repository(admitted());
    for (const bad of [
      { ...command, briefFingerprint: "zz" },
      { ...command, functionKey: "other" as never },
      { ...command, functionKey: "astrology" as never },
      { ...command, seniorityMin: "staff" as never },
      {
        ...command,
        comparison: { ...command.comparison, marketCompanyIds: [] },
      },
      {
        ...command,
        comparison: {
          ...command.comparison,
          marketCompanyIds: [ids.market, ids.market],
        },
      },
      {
        ...command,
        comparison: {
          ...command.comparison,
          marketCompanyIds: Array.from(
            { length: 51 },
            (_, index) =>
              `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          ),
        },
      },
      {
        ...command,
        comparison: { ...command.comparison, sizeBasis: "made_up" as never },
      },
      {
        ...command,
        comparison: { ...command.comparison, clientHeadcount: -1 },
      },
      {
        ...command,
        comparison: { ...command.comparison, widened: "yes" as never },
      },
    ]) {
      await expect(worker.beginRoleTalentStudy(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the end door", () => {
  it("sends the code and reads the closed outcomes", async () => {
    const { execute, worker } = repository([{ outcome: "ended" }]);
    expect(
      await worker.endRoleTalentStudy({
        resultCode: "no_comparison_companies",
        studyId: ids.study,
      }),
    ).toEqual({ outcome: "ended" });
    expect(door(execute)).toBe("private.end_role_talent_study");
    expect(sent(execute)).toEqual([ids.study, "no_comparison_companies"]);
    for (const outcome of ["unchanged", "not_found", "invalid_request"]) {
      const other = repository([{ outcome }]);
      expect(
        await other.worker.endRoleTalentStudy({
          resultCode: "brief_changed",
          studyId: ids.study,
        }),
      ).toEqual({ outcome });
    }
    const bad = repository([{ outcome: "released" }]);
    await expect(
      bad.worker.endRoleTalentStudy({
        resultCode: "brief_changed",
        studyId: ids.study,
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      worker.endRoleTalentStudy({
        resultCode: "provider_failed" as never,
        studyId: ids.study,
      }),
    ).rejects.toThrow("database unavailable");
  });
});

describe("the complete door", () => {
  const payload: RoleTalentStudyResultPayload = {
    droppedCount: 2,
    feeders: [
      {
        companyName: "Gamma Systems",
        earlyJoinerCount: 1,
        earlyJoinerKnownCount: 2,
        employerKey: "crust:9004001",
        medianTenureMonths: 21,
        peopleCount: 9,
        providerCompanyId: "9004001",
        rank: 1,
        shareBp: 3000,
        tenureSampleSize: 8,
      },
    ],
    feedersOmitted: 0,
    medianRoleTenureMonths: 14,
    poolEstimate: 4200,
    providerRowCount: 32,
    roleTenureSampleSize: 26,
    sampleSize: 30,
    titles: [{ normalizedTitle: null, peopleCount: 5, title: "AE" }],
    titlesOmitted: 0,
  };
  const recorded = (status: string, resultCode: string | null = null) => [
    { outcome: "recorded", resultCode, status },
  ];

  it("sends a sampled answer with the credits and the counts as one document with exactly their keys", async () => {
    const { execute, worker } = repository(recorded("completed"));
    const answer = await worker.completeRoleTalentStudy({
      answer: "sampled",
      creditsUsedMilli: 5000,
      result: {
        ...payload,
        ...({ personName: "Dana" } as object),
      } as RoleTalentStudyResultPayload,
      studyId: ids.study,
    });
    expect(door(execute)).toBe("private.complete_role_talent_study");
    const values = sent(execute);
    expect(values.slice(0, 5)).toEqual([
      ids.study,
      "sampled",
      5000,
      null,
      null,
    ]);
    const document = JSON.parse(values[5] as string);
    expect(Object.keys(document).sort()).toEqual([
      "droppedCount",
      "feeders",
      "feedersOmitted",
      "medianRoleTenureMonths",
      "poolEstimate",
      "providerRowCount",
      "roleTenureSampleSize",
      "sampleSize",
      "titles",
      "titlesOmitted",
    ]);
    expect(Object.keys(document.feeders[0]).sort()).toEqual([
      "companyName",
      "earlyJoinerCount",
      "earlyJoinerKnownCount",
      "employerKey",
      "medianTenureMonths",
      "peopleCount",
      "providerCompanyId",
      "rank",
      "shareBp",
      "tenureSampleSize",
    ]);
    expect(JSON.stringify(document)).not.toContain("Dana");
    expect(casts(execute)).toEqual([
      "uuid",
      "text",
      "int8",
      "int8",
      "text",
      "jsonb",
    ]);
    expect(answer).toEqual({
      outcome: "recorded",
      resultCode: null,
      status: "completed",
    });
  });

  it("sends every other answer with its own fields and no document", async () => {
    const cases: readonly [CompleteRoleTalentStudyCommand, unknown[]][] = [
      [
        {
          answer: "failed",
          creditsUsedMilli: 0,
          errorCode: "provider_unavailable",
          studyId: ids.study,
        },
        [ids.study, "failed", 0, null, "provider_unavailable", null],
      ],
      [
        {
          answer: "ambiguous",
          creditsUsedMilli: null,
          errorCode: "provider_timeout",
          studyId: ids.study,
        },
        [ids.study, "ambiguous", null, null, "provider_timeout", null],
      ],
      [
        {
          answer: "refused",
          errorCode: "provider_rate_limited",
          retryAfterMs: 90_000,
          studyId: ids.study,
        },
        [ids.study, "refused", null, 90_000, "provider_rate_limited", null],
      ],
      [
        { answer: "not_sent", errorCode: null, studyId: ids.study },
        [ids.study, "not_sent", null, null, null, null],
      ],
    ];
    for (const [command, expected] of cases) {
      const { execute, worker } = repository([
        { outcome: "released", resultCode: null, status: "queued" },
      ]);
      await worker.completeRoleTalentStudy(command);
      expect(sent(execute)).toEqual(expected);
    }
  });

  it("reads every outcome and refuses an answer that does not agree with itself", async () => {
    const command: CompleteRoleTalentStudyCommand = {
      answer: "failed",
      creditsUsedMilli: 0,
      errorCode: "provider_unavailable",
      studyId: ids.study,
    };
    const good: readonly [unknown, unknown][] = [
      [
        recorded("failed", "provider_failed"),
        {
          outcome: "recorded",
          resultCode: "provider_failed",
          status: "failed",
        },
      ],
      [
        recorded("thin"),
        { outcome: "recorded", resultCode: null, status: "thin" },
      ],
      [
        [{ outcome: "released", resultCode: null, status: "queued" }],
        { outcome: "released", resultCode: null, status: "queued" },
      ],
      [
        [{ outcome: "unchanged", resultCode: "interrupted", status: "failed" }],
        { outcome: "unchanged", resultCode: "interrupted", status: "failed" },
      ],
      [
        [{ outcome: "unchanged", resultCode: null, status: "sampling" }],
        { outcome: "unchanged", resultCode: null, status: "sampling" },
      ],
      [
        [{ outcome: "not_found", resultCode: null, status: null }],
        { outcome: "not_found", resultCode: null, status: null },
      ],
      [
        [{ outcome: "invalid_request", resultCode: null, status: null }],
        { outcome: "invalid_request", resultCode: null, status: null },
      ],
    ];
    for (const [rows, expected] of good) {
      const { worker } = repository(rows);
      expect(await worker.completeRoleTalentStudy(command)).toEqual(expected);
    }
    for (const bad of [
      recorded("failed"),
      recorded("completed", "provider_failed"),
      recorded("queued"),
      recorded("sampling"),
      recorded("made_up"),
      recorded("failed", "made_up"),
      [{ outcome: "released", resultCode: null, status: "completed" }],
      [{ outcome: "not_found", resultCode: null, status: "failed" }],
      [{ outcome: "made_up", resultCode: null, status: null }],
    ]) {
      const { worker } = repository(bad);
      await expect(worker.completeRoleTalentStudy(command)).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("refuses an operand the door could not take", async () => {
    const { execute, worker } = repository(
      recorded("failed", "provider_failed"),
    );
    for (const bad of [
      {
        answer: "failed",
        creditsUsedMilli: -1,
        errorCode: "provider_unavailable",
        studyId: ids.study,
      },
      {
        answer: "failed",
        creditsUsedMilli: 1_000_001,
        errorCode: "provider_unavailable",
        studyId: ids.study,
      },
      {
        answer: "failed",
        creditsUsedMilli: 0,
        errorCode: "made_up",
        studyId: ids.study,
      },
      {
        answer: "ambiguous",
        creditsUsedMilli: 0,
        errorCode: "provider_credits_exhausted",
        studyId: ids.study,
      },
      {
        answer: "refused",
        errorCode: "provider_rate_limited",
        retryAfterMs: 86_400_001,
        studyId: ids.study,
      },
      { answer: "not_sent", errorCode: "made_up", studyId: ids.study },
      { answer: "made_up", studyId: ids.study },
      {
        answer: "failed",
        creditsUsedMilli: 0,
        errorCode: "provider_unavailable",
        studyId: "nope",
      },
      {
        answer: "sampled",
        creditsUsedMilli: 0,
        result: {
          ...payload,
          feeders: Array.from({ length: 501 }, () => payload.feeders[0]),
        },
        studyId: ids.study,
      },
      {
        answer: "sampled",
        creditsUsedMilli: 0,
        result: {
          ...payload,
          feeders: [{ ...payload.feeders[0], peopleCount: 2 }],
        },
        studyId: ids.study,
      },
    ] as unknown as CompleteRoleTalentStudyCommand[]) {
      await expect(worker.completeRoleTalentStudy(bad)).rejects.toThrow(
        "database unavailable",
      );
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the peers door", () => {
  it("sends the study and the limit and reads the peers", async () => {
    const { execute, worker } = repository([
      {
        outcome: "read",
        peersJson: [
          { companyName: "Gamma Systems", providerCompanyId: "9004001" },
        ],
      },
    ]);
    expect(
      await worker.readRoleTalentStudyFeederPeers({
        limit: 5,
        studyId: ids.study,
      }),
    ).toEqual({
      outcome: "read",
      peers: [{ companyName: "Gamma Systems", providerCompanyId: "9004001" }],
    });
    expect(door(execute)).toBe("private.read_role_talent_study_feeder_peers");
    expect(sent(execute)).toEqual([ids.study, 5]);
    for (const outcome of ["not_ready", "not_found", "invalid_request"]) {
      const other = repository([{ outcome, peersJson: null }]);
      expect(
        await other.worker.readRoleTalentStudyFeederPeers({
          limit: 5,
          studyId: ids.study,
        }),
      ).toEqual({ outcome });
    }
  });

  it("refuses a peer with a name, a repeat, an id that is not a Crustdata id, too many, and a limit out of bounds", async () => {
    const peer = { companyName: "Gamma", providerCompanyId: "9004001" };
    for (const peersJson of [
      [{ ...peer, name: "x" }],
      [{ ...peer, companyName: " padded " }],
      [{ ...peer, providerCompanyId: "abc" }],
      [peer, peer],
      Array.from({ length: 26 }, (_, index) => ({
        ...peer,
        providerCompanyId: String(1000 + index),
      })),
    ]) {
      const { worker } = repository([{ outcome: "read", peersJson }]);
      await expect(
        worker.readRoleTalentStudyFeederPeers({ limit: 5, studyId: ids.study }),
      ).rejects.toThrow("database unavailable");
    }
    const { execute, worker } = repository([]);
    for (const limit of [-1, 26, 1.5]) {
      await expect(
        worker.readRoleTalentStudyFeederPeers({ limit, studyId: ids.study }),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the load doors", () => {
  const feeder = (overrides: Record<string, unknown> = {}) => ({
    companyName: "Gamma Systems",
    earlyJoinerCount: 1,
    earlyJoinerKnownCount: 2,
    marketCompanyId: ids.market,
    medianTenureMonths: 21,
    peopleCount: 9,
    providerCompanyId: "9004001",
    rank: 1,
    shareBp: 3000,
    tenureSampleSize: 8,
    ...overrides,
  });
  const study = (overrides: Record<string, unknown> = {}) => ({
    briefFingerprint: fingerprint,
    comparisonCompanyCount: 3,
    feeders: [
      feeder(),
      feeder({
        peopleCount: 3,
        rank: 2,
        providerCompanyId: null,
        marketCompanyId: null,
        medianTenureMonths: null,
        tenureSampleSize: 0,
        earlyJoinerCount: 0,
        earlyJoinerKnownCount: 0,
      }),
    ],
    hiddenFeederCount: 2,
    industrySource: "client",
    medianRoleTenureMonths: 14,
    poolEstimate: 4200,
    quality: "usable",
    ranAt: "2026-11-30T09:00:00.000Z",
    roleId: ids.role,
    roleTenureSampleSize: 26,
    sampleSize: 30,
    sizeBasis: "client_stage",
    studyId: ids.study,
    titles: [
      { normalizedTitle: "Account Executive", peopleCount: 12, title: "AE" },
    ],
    widened: false,
    ...overrides,
  });
  const row = (
    studyJson: unknown = study(),
    activeJson: unknown = null,
    outcome = "loaded",
  ) => [{ activeJson, outcome, studyJson }];

  it("send the Role (and the actor first for a Member) and read the study with its dates as dates", async () => {
    const { execute, worker } = repository(row());
    const answer = await worker.loadRoleTalentStudy({ roleId: ids.role });
    expect(door(execute)).toBe("private.load_role_talent_study");
    expect(sent(execute)).toEqual([ids.role]);
    if (answer.outcome !== "loaded") throw new Error("expected loaded");
    expect(answer.active).toBeNull();
    expect(answer.study?.ranAt).toEqual(new Date("2026-11-30T09:00:00.000Z"));
    expect(answer.study?.feeders).toHaveLength(2);
    expect(answer.study?.feeders[0]).toMatchObject({
      marketCompanyId: ids.market,
      peopleCount: 9,
      providerCompanyId: "9004001",
    });
    const member = repository(row());
    await member.member.loadRoleTalentStudyForMember({
      actorAuthUserId: ids.auth,
      actorMemberId: ids.actor,
      roleId: ids.role,
    });
    expect(door(member.execute)).toBe(
      "private.load_role_talent_study_for_member",
    );
    expect(sent(member.execute)).toEqual([ids.actor, ids.auth, ids.role]);
  });

  it("read no study, an active study and the closed outcomes", async () => {
    const active = repository(
      row(null, {
        requestedAt: "2026-11-30T09:30:00+00:00",
        status: "queued",
        studyId: ids.study,
      }),
    );
    expect(
      await active.worker.loadRoleTalentStudy({ roleId: ids.role }),
    ).toEqual({
      active: {
        requestedAt: new Date("2026-11-30T09:30:00.000Z"),
        status: "queued",
        studyId: ids.study,
      },
      outcome: "loaded",
      study: null,
    });
    const missing = repository(row(null, null, "role_not_found"));
    expect(
      await missing.worker.loadRoleTalentStudy({ roleId: ids.role }),
    ).toEqual({
      outcome: "role_not_found",
    });
    const forbidden = repository(row(null, null, "actor_forbidden"));
    expect(
      await forbidden.member.loadRoleTalentStudyForMember({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.actor,
        roleId: ids.role,
      }),
    ).toEqual({ outcome: "actor_forbidden" });
    const workerForbidden = repository(row(null, null, "actor_forbidden"));
    await expect(
      workerForbidden.worker.loadRoleTalentStudy({ roleId: ids.role }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuse a study with a key too many or too few, a cost or a reservation, a feeder below three people or out of order, and figures that disagree", async () => {
    const without = { ...study() } as Record<string, unknown>;
    delete without.quality;
    const feeders = (items: unknown[]) => study({ feeders: items });
    for (const bad of [
      without,
      { ...study(), reservationId: ids.market },
      { ...study(), costMicroUsd: 1 },
      study({ quality: "great" }),
      study({ ranAt: "yesterday" }),
      study({ sampleSize: 501 }),
      study({ comparisonCompanyCount: 0 }),
      study({ comparisonCompanyCount: 51 }),
      study({ medianRoleTenureMonths: null }),
      study({ medianRoleTenureMonths: 1201 }),
      study({ roleTenureSampleSize: 31 }),
      study({ poolEstimate: -1 }),
      feeders([feeder({ peopleCount: 2 })]),
      feeders([feeder({ name: "Gamma" })]),
      feeders([feeder({ peopleCount: 31 })]),
      feeders([feeder({ shareBp: 10001 })]),
      feeders([feeder({ providerCompanyId: "x" })]),
      feeders([feeder({ medianTenureMonths: null })]),
      feeders([feeder({ earlyJoinerCount: 3, earlyJoinerKnownCount: 2 })]),
      feeders([feeder({ companyName: " Gamma" })]),
      feeders([feeder(), feeder({ rank: 1 })]),
      feeders([
        feeder({ peopleCount: 4 }),
        feeder({ peopleCount: 5, rank: 2 }),
      ]),
      feeders(
        Array.from({ length: 501 }, (_, index) =>
          feeder({ rank: index + 1, peopleCount: 3 }),
        ),
      ),
      study({
        titles: [{ normalizedTitle: null, peopleCount: 1, title: "AE" }],
      }),
      study({
        titles: [
          { normalizedTitle: null, peopleCount: 3, title: "AE", extra: 1 },
        ],
      }),
      study({ hiddenFeederCount: -1 }),
    ]) {
      const { worker } = repository(row(bad));
      await expect(
        worker.loadRoleTalentStudy({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
    for (const bad of [
      row(null, {
        requestedAt: "2026-11-30T09:30:00Z",
        status: "sampling",
        studyId: ids.study,
        extra: 1,
      }),
      row(null, {
        requestedAt: "2026-11-30T09:30:00Z",
        status: "completed",
        studyId: ids.study,
      }),
      row(study(), null, "role_not_found"),
    ]) {
      const { worker } = repository(bad);
      await expect(
        worker.loadRoleTalentStudy({ roleId: ids.role }),
      ).rejects.toThrow("database unavailable");
    }
  });
});

describe("the repository's failures", () => {
  it("turn a failing query into the runtime error, saying nothing of the cause", async () => {
    const execute = vi
      .fn<RoleTalentStudyQueryExecutor>()
      .mockRejectedValue(new Error("connection says PRIVATE"));
    const { member, worker } = createRoleTalentStudyRepository(execute, error);
    await expect(
      worker.claimRoleTalentStudy({ excludedStudyIds: [], studyId: null }),
    ).rejects.toThrow("database unavailable");
    await expect(
      member.loadRoleTalentStudyForMember({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.actor,
        roleId: ids.role,
      }),
    ).rejects.toThrow("database unavailable");
  });
});

describe("the doors' runtime", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the Member doors to the web runtime and the others to the worker", async () => {
    prisma.query
      .mockResolvedValueOnce([
        { outcome: "requested", reason: "member", studyId: ids.study },
      ])
      .mockResolvedValueOnce([
        { activeJson: null, outcome: "role_not_found", studyJson: null },
      ])
      .mockResolvedValueOnce([
        { outcome: "requested", reason: "first", studyId: ids.study },
      ])
      .mockResolvedValueOnce([
        { finished: true, outcome: "listed", roleIds: [], scannedCount: 0 },
      ])
      .mockResolvedValueOnce([
        {
          briefFingerprint: null,
          interruptedCount: 0,
          outcome: "empty",
          roleId: null,
          settingsJson: null,
          studyId: null,
        },
      ])
      .mockResolvedValueOnce([{ companiesJson: null, outcome: "not_found" }])
      .mockResolvedValueOnce([
        {
          crustCompanyIds: null,
          nextEligibleAt: null,
          outcome: "not_found",
          sampleLimit: null,
          settingsJson: null,
        },
      ])
      .mockResolvedValueOnce([{ outcome: "not_found" }])
      .mockResolvedValueOnce([
        { outcome: "not_found", resultCode: null, status: null },
      ])
      .mockResolvedValueOnce([{ outcome: "not_found", peersJson: null }])
      .mockResolvedValueOnce([
        { activeJson: null, outcome: "role_not_found", studyJson: null },
      ]);
    const memberCommand = {
      actorAuthUserId: ids.auth,
      actorMemberId: ids.actor,
      briefFingerprint: fingerprint,
      correlationId: ids.correlation,
      idempotencyKey: "ask-1",
      roleId: ids.role,
    };
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.requestRoleTalentStudyForMember(memberCommand),
    ).resolves.toMatchObject({ outcome: "requested" });
    await expect(
      web.loadRoleTalentStudyForMember({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.actor,
        roleId: ids.role,
      }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    const asWorker = web as unknown as ReturnType<typeof createDatabase>;
    for (const call of [
      () =>
        asWorker.requestRoleTalentStudy({
          briefFingerprint: fingerprint,
          correlationId: ids.correlation,
          idempotencyKey: "k",
          roleId: ids.role,
        }),
      () => asWorker.walkRoleTalentStudyRoles({ scanLimit: 100 }),
      () =>
        asWorker.claimRoleTalentStudy({ excludedStudyIds: [], studyId: null }),
      () =>
        asWorker.readRoleTalentStudyCompanies({
          clientDomain: null,
          namedTexts: [],
          studyId: ids.study,
        }),
      () =>
        asWorker.endRoleTalentStudy({
          resultCode: "brief_changed",
          studyId: ids.study,
        }),
      () =>
        asWorker.readRoleTalentStudyFeederPeers({
          limit: 5,
          studyId: ids.study,
        }),
      () => asWorker.loadRoleTalentStudy({ roleId: ids.role }),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    await web.close();
    await expect(
      web.requestRoleTalentStudyForMember(memberCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.requestRoleTalentStudy({
        briefFingerprint: fingerprint,
        correlationId: ids.correlation,
        idempotencyKey: "k",
        roleId: ids.role,
      }),
    ).resolves.toMatchObject({ outcome: "requested" });
    await expect(
      worker.walkRoleTalentStudyRoles({ scanLimit: 100 }),
    ).resolves.toEqual({
      finished: true,
      outcome: "listed",
      roleIds: [],
      scannedCount: 0,
    });
    await expect(
      worker.claimRoleTalentStudy({ excludedStudyIds: [], studyId: null }),
    ).resolves.toEqual({ interruptedCount: 0, outcome: "empty" });
    await expect(
      worker.readRoleTalentStudyCompanies({
        clientDomain: null,
        namedTexts: [],
        studyId: ids.study,
      }),
    ).resolves.toEqual({ outcome: "not_found" });
    await expect(
      worker.beginRoleTalentStudy({
        briefFingerprint: fingerprint,
        comparison: {
          candidatesTruncated: false,
          clientHeadcount: null,
          industrySource: "none",
          marketCompanyIds: [ids.market],
          sizeBasis: "unknown",
          widened: false,
        },
        functionKey: "sales",
        seniorityMax: "senior",
        seniorityMin: "senior",
        studyId: ids.study,
      }),
    ).resolves.toEqual({ outcome: "not_found" });
    await expect(
      worker.endRoleTalentStudy({
        resultCode: "brief_changed",
        studyId: ids.study,
      }),
    ).resolves.toEqual({ outcome: "not_found" });
    await expect(
      worker.completeRoleTalentStudy({
        answer: "not_sent",
        errorCode: null,
        studyId: ids.study,
      }),
    ).resolves.toMatchObject({ outcome: "not_found" });
    await expect(
      worker.readRoleTalentStudyFeederPeers({ limit: 5, studyId: ids.study }),
    ).resolves.toEqual({ outcome: "not_found" });
    await expect(
      worker.loadRoleTalentStudy({ roleId: ids.role }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    const asWeb = worker as unknown as typeof web;
    await expect(
      asWeb.requestRoleTalentStudyForMember(memberCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      asWeb.loadRoleTalentStudyForMember({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.actor,
        roleId: ids.role,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await worker.close();
    await expect(
      worker.loadRoleTalentStudy({ roleId: ids.role }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).toHaveBeenCalledTimes(11);
  });
});

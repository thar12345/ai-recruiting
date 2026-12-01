import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type {
  BeginAutonomousSourcingPersonaRunCommand,
  CompleteAutonomousSourcingPersonaRunCommand,
} from "@provena/application";
import {
  autonomousSourcingPersonaRunBeginOutcomes,
  autonomousSourcingPersonaRunCompleteOutcomes,
  autonomousSourcingPersonaRunFailOutcomes,
  autonomousSourcingPersonaRunFailureReasons,
  type AutonomousSourcingRolePersonaSpec,
} from "@provena/domain";

import {
  createAutonomousSourcingPersonaRunWorkerRepository,
  createAutonomousSourcingRolePersonaRepository,
} from "../src/autonomous-sourcing/role-persona-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ids = {
  actor: { actorAuthUserId: id(2), actorMemberId: id(1) },
  brief: id(11),
  company: id(30),
  correlation: id(12),
  key: id(13),
  persona: id(40),
  role: id(10),
  run: id(20),
};

class RepositoryError extends Error {}
const createError = () => new RepositoryError("refused");

const spec: AutonomousSourcingRolePersonaSpec = {
  currentEmployers: [id(30), id(31)],
  educationLevel: "none",
  employment: "current",
  experienceYears: { max: 8, min: 3 },
  locations: ["London"],
  minTenureMonths: 12,
  pastEmployers: [id(32)],
  schemaVersion: 2,
  titles: ["Payments Engineer"],
};

const brief = {
  antiPatterns: [],
  company: {
    growth: [],
    sellsTo: [],
    stage: {
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: 50,
      latestRound: null,
    },
    stageAndFunding: [],
    whatTheyDo: [],
  },
  locationRule: [],
  mustHaves: [
    { id: "m1", sourceKey: "must_have:1", text: "Five years of payments" },
  ],
  namedCompanies: [],
  niceToHaves: [],
  role: { companyId: id(21), id: ids.role, title: "Payments lead" },
  schemaVersion: 1,
  seniority: {
    band: { levelMax: "senior", levelMin: "mid", yearsMax: 10, yearsMin: 3 },
    texts: [],
  },
  targetBackgrounds: [],
};

const numbers = {
  approved: 1,
  codePassed: 8,
  found: 10,
  maybe: 2,
  no: 3,
  rejected: 1,
  strong: 3,
};

/** A document with one key removed. */
function withoutKey(
  document: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(document).filter(([name]) => name !== key),
  );
}

function personaJson(overrides: Record<string, unknown> = {}) {
  return {
    educationLevel: "none",
    employment: "current",
    experienceYearsMax: 8,
    experienceYearsMin: 3,
    held: false,
    heldAt: null,
    label: "Payments engineers",
    locations: ["London"],
    lockVersion: 2,
    minTenureMonths: 12,
    numbers,
    origin: "agent",
    pastEmployers: [
      { name: "Cobalt", skipped: false, targetCompanyId: id(32) },
    ],
    personaId: ids.persona,
    rationale: "Engineers at payment companies.",
    sourceCompanies: [
      { name: "Aurora Pay", skipped: true, targetCompanyId: id(30) },
      { name: "Brightwell", skipped: false, targetCompanyId: id(31) },
    ],
    titles: ["Payments Engineer"],
    versionCount: 2,
    versionCreatedAt: "2026-11-29T12:00:00.123456+00:00",
    versionNumber: 2,
    ...overrides,
  };
}

function runJson(overrides: Record<string, unknown> = {}) {
  return {
    completedAt: "2026-11-29T12:05:00+00:00",
    createdAt: "2026-11-29T12:00:00+00:00",
    failureReason: null,
    personasKept: 1,
    personasRetired: 1,
    personasWritten: 2,
    runId: ids.run,
    status: "completed",
    trigger: "feedback",
    ...overrides,
  };
}

function loadRow(overrides: Record<string, unknown> = {}) {
  return [
    {
      latestRunJson: runJson(),
      outcome: "loaded",
      personasJson: [personaJson()],
      uncoveredJson: [{ name: "Delta Rails", targetCompanyId: id(33) }],
      ...overrides,
    },
  ];
}

const personaInputs = {
  held: false,
  label: "Payments engineers",
  numbers,
  personaId: ids.persona,
  rationale: "Engineers at payment companies.",
  spec,
  versionId: id(41),
  versionNumber: 2,
};

function inputsJson(overrides: Record<string, unknown> = {}) {
  return {
    brief,
    briefId: ids.brief,
    cycleId: null,
    learningsVersionId: id(50),
    lessons: [
      { origin: "agent", ref: "l1", text: "Prefers payments over lending" },
      { origin: "human", ref: "l2", text: "Skip consultancies" },
    ],
    limits: { companyPool: 40, personasMax: 15, sourceCompaniesMax: 12 },
    personas: [personaInputs],
    previousUncovered: [id(33)],
    roleId: ids.role,
    runId: ids.run,
    targetCompanies: [
      {
        domain: "aurora.example.test",
        listPosition: 1,
        name: "Aurora Pay",
        providerCompanyId: null,
        sources: [
          { reason: "Strong payments team", sourceGroup: "recommended" },
        ],
        targetCompanyId: id(30),
      },
    ],
    trigger: "first",
    ...overrides,
  };
}

function beginRow(overrides: Record<string, unknown> = {}) {
  return [
    {
      inputsJson: inputsJson(),
      outcome: "opened",
      runId: ids.run,
      ...overrides,
    },
  ];
}

const beginCommand: BeginAutonomousSourcingPersonaRunCommand = {
  briefId: ids.brief,
  correlationId: ids.correlation,
  cycleId: null,
  requestKey: ids.key,
  requestedByMemberId: null,
  roleId: ids.role,
  trigger: "first",
};

const completeCommand: CompleteAutonomousSourcingPersonaRunCommand = {
  aiRunId: id(21),
  correlationId: ids.correlation,
  retiredPersonaIds: [id(42)],
  runId: ids.run,
  uncoveredTargetCompanyIds: [id(33)],
  writes: [
    { label: "Payments engineers", personaId: null, rationale: "Why.", spec },
    {
      label: "Ledger engineers",
      personaId: ids.persona,
      rationale: "Why.",
      spec,
    },
  ],
};

function executorReturning(rows: unknown) {
  return vi.fn(async () => rows);
}
type Executor = ReturnType<typeof executorReturning>;
function valuesOf(execute: Executor, call = 0): readonly unknown[] {
  const arguments_ = execute.mock.calls[call] as unknown as unknown[];
  return arguments_.slice(1);
}
function readRepository(execute: Executor) {
  return createAutonomousSourcingRolePersonaRepository(execute, createError);
}
function workerRepository(execute: Executor) {
  return createAutonomousSourcingPersonaRunWorkerRepository(
    execute,
    createError,
  );
}

describe("the role persona read", () => {
  it("returns the personas, the newest run and the uncovered companies, typed", async () => {
    const execute = executorReturning(loadRow());
    const result = await readRepository(
      execute,
    ).loadAutonomousSourcingRolePersonas(ids.actor, ids.role.toUpperCase());
    expect(result).toEqual({
      latestRun: {
        completedAt: new Date("2026-11-29T12:05:00+00:00"),
        createdAt: new Date("2026-11-29T12:00:00+00:00"),
        failureReason: null,
        personasKept: 1,
        personasRetired: 1,
        personasWritten: 2,
        runId: ids.run,
        status: "completed",
        trigger: "feedback",
      },
      outcome: "loaded",
      personas: [
        {
          educationLevel: "none",
          employment: "current",
          experienceYearsMax: 8,
          experienceYearsMin: 3,
          held: false,
          heldAt: null,
          label: "Payments engineers",
          locations: ["London"],
          lockVersion: BigInt(2),
          minTenureMonths: 12,
          numbers,
          origin: "agent",
          pastEmployers: [
            { name: "Cobalt", skipped: false, targetCompanyId: id(32) },
          ],
          personaId: ids.persona,
          rationale: "Engineers at payment companies.",
          sourceCompanies: [
            { name: "Aurora Pay", skipped: true, targetCompanyId: id(30) },
            { name: "Brightwell", skipped: false, targetCompanyId: id(31) },
          ],
          titles: ["Payments Engineer"],
          versionCount: 2,
          versionCreatedAt: new Date("2026-11-29T12:00:00.123456+00:00"),
          versionNumber: 2,
        },
      ],
      uncoveredCompanies: [{ name: "Delta Rails", targetCompanyId: id(33) }],
    });
    expect(valuesOf(execute)).toEqual([
      ids.actor.actorMemberId,
      ids.actor.actorAuthUserId,
      ids.role,
    ]);
  });

  it("reads a held persona, an open range and no newest run", async () => {
    const execute = executorReturning(
      loadRow({
        latestRunJson: null,
        personasJson: [
          personaJson({
            experienceYearsMax: null,
            held: true,
            heldAt: "2026-11-29T11:00:00+00:00",
          }),
        ],
        uncoveredJson: [],
      }),
    );
    const result = await readRepository(
      execute,
    ).loadAutonomousSourcingRolePersonas(ids.actor, ids.role);
    expect(result).toMatchObject({
      latestRun: null,
      outcome: "loaded",
      personas: [
        {
          experienceYearsMax: null,
          held: true,
          heldAt: new Date("2026-11-29T11:00:00+00:00"),
        },
      ],
      uncoveredCompanies: [],
    });
  });

  it.each(["actor_forbidden", "role_not_found"] as const)(
    "answers %s with nothing else",
    async (outcome) => {
      const execute = executorReturning([
        {
          latestRunJson: null,
          outcome,
          personasJson: null,
          uncoveredJson: null,
        },
      ]);
      await expect(
        readRepository(execute).loadAutonomousSourcingRolePersonas(
          ids.actor,
          ids.role,
        ),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each<[string, unknown]>([
    ["no row", []],
    ["two rows", [...loadRow(), ...loadRow()]],
    ["an unknown outcome", loadRow({ outcome: "loaded_twice" })],
    [
      "a refusal that carries personas",
      [
        {
          latestRunJson: null,
          outcome: "actor_forbidden",
          personasJson: [],
          uncoveredJson: null,
        },
      ],
    ],
    ["an extra key on the row", [{ ...loadRow()[0], extra: 1 }]],
    ["a missing key on the row", [{ outcome: "loaded", personasJson: [] }]],
    ["personas that are not a list", loadRow({ personasJson: {} })],
    [
      "thirty-one personas",
      loadRow({
        personasJson: Array.from({ length: 31 }, (_, index) =>
          personaJson({ personaId: id(100 + index) }),
        ),
      }),
    ],
    [
      "a persona listed twice",
      loadRow({ personasJson: [personaJson(), personaJson()] }),
    ],
    [
      "an extra key on a persona",
      loadRow({ personasJson: [{ ...personaJson(), spec: {} }] }),
    ],
    [
      "a missing key on a persona",
      loadRow({
        personasJson: [withoutKey(personaJson(), "numbers")],
      }),
    ],
    [
      "a persona id that is not an id",
      loadRow({ personasJson: [personaJson({ personaId: "persona" })] }),
    ],
    ["an empty label", loadRow({ personasJson: [personaJson({ label: "" })] })],
    ["no title", loadRow({ personasJson: [personaJson({ titles: [] })] })],
    [
      "nine titles",
      loadRow({
        personasJson: [
          personaJson({
            titles: Array.from(
              { length: 9 },
              (_, index) => `Title ${String(index)}`,
            ),
          }),
        ],
      }),
    ],
    [
      "six locations",
      loadRow({
        personasJson: [
          personaJson({ locations: ["A", "B", "C", "D", "E", "F"] }),
        ],
      }),
    ],
    [
      "a range whose maximum is below its minimum",
      loadRow({ personasJson: [personaJson({ experienceYearsMax: 2 })] }),
    ],
    [
      "a minimum above fifty years",
      loadRow({
        personasJson: [
          personaJson({ experienceYearsMin: 51, experienceYearsMax: null }),
        ],
      }),
    ],
    [
      "a tenure above 120 months",
      loadRow({ personasJson: [personaJson({ minTenureMonths: 121 })] }),
    ],
    [
      "an unknown education level",
      loadRow({ personasJson: [personaJson({ educationLevel: "phd" })] }),
    ],
    [
      "an unknown employment",
      loadRow({ personasJson: [personaJson({ employment: "past" })] }),
    ],
    [
      "an unknown origin",
      loadRow({ personasJson: [personaJson({ origin: "robot" })] }),
    ],
    [
      "a version number above the version count",
      loadRow({ personasJson: [personaJson({ versionNumber: 3 })] }),
    ],
    [
      "a lock version of zero",
      loadRow({ personasJson: [personaJson({ lockVersion: 0 })] }),
    ],
    [
      "a takeover with no time",
      loadRow({ personasJson: [personaJson({ held: true })] }),
    ],
    [
      "a time with no takeover",
      loadRow({
        personasJson: [personaJson({ heldAt: "2026-11-29T11:00:00+00:00" })],
      }),
    ],
    [
      "a timestamp that is not a date",
      loadRow({
        personasJson: [personaJson({ versionCreatedAt: "yesterday" })],
      }),
    ],
    [
      "no source company",
      loadRow({ personasJson: [personaJson({ sourceCompanies: [] })] }),
    ],
    [
      "a company twice",
      loadRow({
        personasJson: [
          personaJson({
            pastEmployers: [
              { name: "Cobalt", skipped: false, targetCompanyId: id(32) },
              { name: "Cobalt", skipped: false, targetCompanyId: id(32) },
            ],
          }),
        ],
      }),
    ],
    [
      "a company with an extra key",
      loadRow({
        personasJson: [
          personaJson({
            pastEmployers: [
              {
                extra: 1,
                name: "Cobalt",
                skipped: false,
                targetCompanyId: id(32),
              },
            ],
          }),
        ],
      }),
    ],
    [
      "a company whose skipped flag is not a boolean",
      loadRow({
        personasJson: [
          personaJson({
            pastEmployers: [
              { name: "Cobalt", skipped: "no", targetCompanyId: id(32) },
            ],
          }),
        ],
      }),
    ],
    [
      "a number that is negative",
      loadRow({
        personasJson: [personaJson({ numbers: { ...numbers, found: -1 } })],
      }),
    ],
    [
      "a number that is missing",
      loadRow({ personasJson: [personaJson({ numbers: { found: 1 } })] }),
    ],
    [
      "an extra number",
      loadRow({
        personasJson: [personaJson({ numbers: { ...numbers, extra: 1 } })],
      }),
    ],
    [
      "a run that failed with no reason",
      loadRow({ latestRunJson: runJson({ status: "failed" }) }),
    ],
    [
      "a run with a reason that did not fail",
      loadRow({ latestRunJson: runJson({ failureReason: "output_invalid" }) }),
    ],
    [
      "a run with an unknown reason",
      loadRow({
        latestRunJson: runJson({ failureReason: "bored", status: "failed" }),
      }),
    ],
    [
      "a writing run that has an end",
      loadRow({
        latestRunJson: runJson({
          status: "writing",
          personasKept: 0,
          personasRetired: 0,
          personasWritten: 0,
        }),
      }),
    ],
    [
      "a completed run that has no end",
      loadRow({ latestRunJson: runJson({ completedAt: null }) }),
    ],
    [
      "a failed run with counts",
      loadRow({
        latestRunJson: runJson({
          failureReason: "output_invalid",
          status: "failed",
        }),
      }),
    ],
    [
      "a run with an unknown trigger",
      loadRow({ latestRunJson: runJson({ trigger: "daily" }) }),
    ],
    [
      "a run with an extra key",
      loadRow({ latestRunJson: { ...runJson(), extra: 1 } }),
    ],
    [
      "an uncovered company with an extra key",
      loadRow({
        uncoveredJson: [{ extra: 1, name: "A", targetCompanyId: id(33) }],
      }),
    ],
    [
      "an uncovered company that is not an id",
      loadRow({ uncoveredJson: [{ name: "A", targetCompanyId: "company" }] }),
    ],
  ])("refuses %s", async (_name, rows) => {
    const execute = executorReturning(rows);
    await expect(
      readRepository(execute).loadAutonomousSourcingRolePersonas(
        ids.actor,
        ids.role,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a malformed actor or Role before the query", async () => {
    const execute = executorReturning(loadRow());
    const repository = readRepository(execute);
    await expect(
      repository.loadAutonomousSourcingRolePersonas(
        { ...ids.actor, actorMemberId: "member" },
        ids.role,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      repository.loadAutonomousSourcingRolePersonas(ids.actor, "role"),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a driver failure into the repository error", async () => {
    const execute = vi.fn(async () => {
      throw new Error("connection reset by 10.0.0.1");
    });
    await expect(
      readRepository(execute).loadAutonomousSourcingRolePersonas(
        ids.actor,
        ids.role,
      ),
    ).rejects.toThrow("refused");
  });
});

describe("the persona run begin door", () => {
  it("reads the inputs of an opened run and normalizes ids before the query", async () => {
    const execute = executorReturning(beginRow());
    const result = await workerRepository(
      execute,
    ).beginAutonomousSourcingPersonaRun({
      ...beginCommand,
      briefId: ids.brief.toUpperCase(),
      roleId: ids.role.toUpperCase(),
    });
    expect(result).toMatchObject({
      inputs: {
        briefId: ids.brief,
        cycleId: null,
        learningsVersionId: id(50),
        lessons: [
          { origin: "agent", ref: "l1" },
          { origin: "human", ref: "l2" },
        ],
        limits: { companyPool: 40, personasMax: 15, sourceCompaniesMax: 12 },
        personas: [{ held: false, personaId: ids.persona, spec }],
        previousUncovered: [id(33)],
        roleId: ids.role,
        runId: ids.run,
        trigger: "first",
      },
      outcome: "opened",
      runId: ids.run,
    });
    expect(valuesOf(execute)).toEqual([
      ids.role,
      ids.key,
      "first",
      null,
      ids.brief,
      null,
      ids.correlation,
    ]);
  });

  it("reads a replay as it reads an opening", async () => {
    const execute = executorReturning(beginRow({ outcome: "replayed" }));
    await expect(
      workerRepository(execute).beginAutonomousSourcingPersonaRun(beginCommand),
    ).resolves.toMatchObject({ outcome: "replayed", runId: ids.run });
  });

  it("passes the cycle and the Member of a Member request", async () => {
    const execute = executorReturning(
      beginRow({
        inputsJson: inputsJson({ cycleId: id(60), trigger: "member_request" }),
      }),
    );
    await workerRepository(execute).beginAutonomousSourcingPersonaRun({
      ...beginCommand,
      cycleId: id(60),
      requestedByMemberId: id(1),
      trigger: "member_request",
    });
    expect(valuesOf(execute)).toEqual([
      ids.role,
      ids.key,
      "member_request",
      id(60),
      ids.brief,
      id(1),
      ids.correlation,
    ]);
  });

  it.each(["run_open", "ended"] as const)(
    "reads %s with the run and no inputs",
    async (outcome) => {
      const execute = executorReturning([
        { inputsJson: null, outcome, runId: ids.run },
      ]);
      await expect(
        workerRepository(execute).beginAutonomousSourcingPersonaRun(
          beginCommand,
        ),
      ).resolves.toEqual({ outcome, runId: ids.run });
    },
  );

  it.each(
    autonomousSourcingPersonaRunBeginOutcomes.filter(
      (outcome) =>
        !["opened", "replayed", "run_open", "ended"].includes(outcome),
    ),
  )("reads the refusal %s with nothing else", async (outcome) => {
    const execute = executorReturning([
      { inputsJson: null, outcome, runId: null },
    ]);
    await expect(
      workerRepository(execute).beginAutonomousSourcingPersonaRun(beginCommand),
    ).resolves.toEqual({ outcome });
  });

  it.each<[string, unknown]>([
    ["an unknown outcome", beginRow({ outcome: "queued" })],
    ["an extra key", [{ ...beginRow()[0], extra: 1 }]],
    ["an opening with no run", beginRow({ runId: null })],
    ["an opening with no inputs", beginRow({ inputsJson: null })],
    [
      "a refusal that names a run",
      [{ inputsJson: null, outcome: "role_inactive", runId: ids.run }],
    ],
    [
      "a refusal that carries inputs",
      [{ inputsJson: inputsJson(), outcome: "role_inactive", runId: null }],
    ],
    [
      "run_open with no run",
      [{ inputsJson: null, outcome: "run_open", runId: null }],
    ],
    [
      "ended with inputs",
      [{ inputsJson: inputsJson(), outcome: "ended", runId: ids.run }],
    ],
    [
      "inputs of another run",
      beginRow({ inputsJson: inputsJson({ runId: id(99) }) }),
    ],
    [
      "inputs of another Role",
      beginRow({ inputsJson: inputsJson({ roleId: id(99) }) }),
    ],
    [
      "inputs of another trigger",
      beginRow({ inputsJson: inputsJson({ trigger: "feedback" }) }),
    ],
    [
      "inputs of another cycle",
      beginRow({ inputsJson: inputsJson({ cycleId: id(60) }) }),
    ],
    [
      "inputs of another brief",
      beginRow({ inputsJson: inputsJson({ briefId: id(99) }) }),
    ],
    [
      "a brief that is not a brief",
      beginRow({
        inputsJson: inputsJson({ brief: { ...brief, schemaVersion: 2 } }),
      }),
    ],
    [
      "a brief of another Role",
      beginRow({
        inputsJson: inputsJson({
          brief: { ...brief, role: { ...brief.role, id: id(99) } },
        }),
      }),
    ],
    [
      "an extra key in the inputs",
      beginRow({ inputsJson: { ...inputsJson(), extra: 1 } }),
    ],
    [
      "a missing key in the inputs",
      beginRow({
        inputsJson: withoutKey(inputsJson(), "lessons"),
      }),
    ],
    [
      "a lesson with an unknown origin",
      beginRow({
        inputsJson: inputsJson({
          lessons: [{ origin: "model", ref: "l1", text: "x" }],
        }),
      }),
    ],
    [
      "more companies than the pool",
      beginRow({
        inputsJson: inputsJson({
          limits: { companyPool: 1, personasMax: 15, sourceCompaniesMax: 12 },
          targetCompanies: [0, 1].map((index) => ({
            domain: null,
            listPosition: index + 1,
            name: `Company ${String(index)}`,
            providerCompanyId: null,
            sources: [],
            targetCompanyId: id(70 + index),
          })),
        }),
      }),
    ],
    [
      "a company with an extra key",
      beginRow({
        inputsJson: inputsJson({
          targetCompanies: [
            {
              domain: null,
              extra: 1,
              listPosition: 1,
              name: "A",
              providerCompanyId: null,
              sources: [],
              targetCompanyId: id(30),
            },
          ],
        }),
      }),
    ],
    [
      "a company position of zero",
      beginRow({
        inputsJson: inputsJson({
          targetCompanies: [
            {
              domain: null,
              listPosition: 0,
              name: "A",
              providerCompanyId: null,
              sources: [],
              targetCompanyId: id(30),
            },
          ],
        }),
      }),
    ],
    [
      "a persona listed twice",
      beginRow({
        inputsJson: inputsJson({ personas: [personaInputs, personaInputs] }),
      }),
    ],
    [
      "a persona with an extra key",
      beginRow({
        inputsJson: inputsJson({ personas: [{ ...personaInputs, extra: 1 }] }),
      }),
    ],
    [
      "a persona spec with a tenth key",
      beginRow({
        inputsJson: inputsJson({
          personas: [
            { ...personaInputs, spec: { ...spec, keywords: ["payments"] } },
          ],
        }),
      }),
    ],
    [
      "a persona spec of schema version 1",
      beginRow({
        inputsJson: inputsJson({
          personas: [{ ...personaInputs, spec: { ...spec, schemaVersion: 1 } }],
        }),
      }),
    ],
    [
      "a persona spec with no current employer",
      beginRow({
        inputsJson: inputsJson({
          personas: [
            { ...personaInputs, spec: { ...spec, currentEmployers: [] } },
          ],
        }),
      }),
    ],
    [
      "a persona spec that names an employer twice",
      beginRow({
        inputsJson: inputsJson({
          personas: [
            {
              ...personaInputs,
              spec: { ...spec, pastEmployers: [id(32), id(32)] },
            },
          ],
        }),
      }),
    ],
    [
      "a persona spec with an experience range that is not whole",
      beginRow({
        inputsJson: inputsJson({
          personas: [
            {
              ...personaInputs,
              spec: { ...spec, experienceYears: { max: 8, min: 3.5 } },
            },
          ],
        }),
      }),
    ],
    [
      "a persona spec with an unknown education level",
      beginRow({
        inputsJson: inputsJson({
          personas: [
            { ...personaInputs, spec: { ...spec, educationLevel: "phd" } },
          ],
        }),
      }),
    ],
    [
      "a persona spec with too many titles",
      beginRow({
        inputsJson: inputsJson({
          personas: [
            {
              ...personaInputs,
              spec: {
                ...spec,
                titles: Array.from(
                  { length: 9 },
                  (_, index) => `T${String(index)}`,
                ),
              },
            },
          ],
        }),
      }),
    ],
    [
      "limits with an extra key",
      beginRow({
        inputsJson: inputsJson({
          limits: {
            companyPool: 40,
            extra: 1,
            personasMax: 15,
            sourceCompaniesMax: 12,
          },
        }),
      }),
    ],
    [
      "a previous uncovered company that is not an id",
      beginRow({ inputsJson: inputsJson({ previousUncovered: ["company"] }) }),
    ],
    ["no row", []],
  ])("refuses %s", async (_name, rows) => {
    const execute = executorReturning(rows);
    await expect(
      workerRepository(execute).beginAutonomousSourcingPersonaRun(beginCommand),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it.each<[string, Partial<BeginAutonomousSourcingPersonaRunCommand>]>([
    ["a Role that is not an id", { roleId: "role" }],
    ["a request key that is not an id", { requestKey: "key" }],
    ["a brief that is not an id", { briefId: "brief" }],
    ["a correlation id that is not an id", { correlationId: "correlation" }],
    ["a cycle that is not an id", { cycleId: "cycle" }],
    [
      "a Member that is not an id",
      { requestedByMemberId: "member", trigger: "member_request" },
    ],
    ["a Member request without a Member", { trigger: "member_request" }],
    ["a Member on another trigger", { requestedByMemberId: id(1) }],
    ["a trigger outside the five", { trigger: "daily" as never }],
  ])("refuses %s before the query", async (_name, change) => {
    const execute = executorReturning(beginRow());
    await expect(
      workerRepository(execute).beginAutonomousSourcingPersonaRun({
        ...beginCommand,
        ...change,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the persona run complete door", () => {
  const counts = {
    personasKept: 1,
    personasRetired: 1,
    personasWritten: 2,
  };

  it("sends the writes as one document and normalizes every id", async () => {
    const execute = executorReturning([{ outcome: "completed", ...counts }]);
    const result = await workerRepository(
      execute,
    ).completeAutonomousSourcingPersonaRun({
      ...completeCommand,
      aiRunId: completeCommand.aiRunId.toUpperCase(),
      retiredPersonaIds: [id(42).toUpperCase()],
      runId: ids.run.toUpperCase(),
      uncoveredTargetCompanyIds: [id(33).toUpperCase()],
      writes: [
        {
          label: "Ledger engineers",
          personaId: ids.persona.toUpperCase(),
          rationale: "Why.",
          spec,
        },
      ],
    });
    expect(result).toEqual({ outcome: "completed", ...counts });
    const values = valuesOf(execute);
    expect(values[0]).toBe(ids.run);
    expect(values[1]).toBe(id(21));
    expect(JSON.parse(values[2] as string)).toEqual([
      {
        label: "Ledger engineers",
        personaId: ids.persona,
        rationale: "Why.",
        spec,
      },
    ]);
    expect(values.slice(3)).toEqual([[id(42)], [id(33)], ids.correlation]);
  });

  it("sends a new persona as a null persona id", async () => {
    const execute = executorReturning([{ outcome: "replayed", ...counts }]);
    await expect(
      workerRepository(execute).completeAutonomousSourcingPersonaRun(
        completeCommand,
      ),
    ).resolves.toEqual({ outcome: "replayed", ...counts });
    const [first] = JSON.parse(valuesOf(execute)[2] as string) as Array<{
      personaId: string | null;
    }>;
    expect(first?.personaId).toBeNull();
  });

  it.each(
    autonomousSourcingPersonaRunCompleteOutcomes.filter(
      (outcome) => outcome !== "completed" && outcome !== "replayed",
    ),
  )("reads the refusal %s with no counts", async (outcome) => {
    const execute = executorReturning([
      {
        outcome,
        personasKept: null,
        personasRetired: null,
        personasWritten: null,
      },
    ]);
    await expect(
      workerRepository(execute).completeAutonomousSourcingPersonaRun(
        completeCommand,
      ),
    ).resolves.toEqual({ outcome });
  });

  it.each<[string, unknown]>([
    ["an unknown outcome", [{ outcome: "done", ...counts }]],
    ["an extra key", [{ extra: 1, outcome: "completed", ...counts }]],
    [
      "a completion with no counts",
      [
        {
          outcome: "completed",
          personasKept: null,
          personasRetired: null,
          personasWritten: null,
        },
      ],
    ],
    [
      "a completion with a negative count",
      [{ outcome: "completed", ...counts, personasKept: -1 }],
    ],
    [
      "a completion with a count that is text",
      [{ outcome: "completed", ...counts, personasKept: "1" }],
    ],
    ["a refusal that carries counts", [{ outcome: "spec_invalid", ...counts }]],
    ["no row", []],
  ])("refuses %s", async (_name, rows) => {
    const execute = executorReturning(rows);
    await expect(
      workerRepository(execute).completeAutonomousSourcingPersonaRun(
        completeCommand,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it.each<[string, Partial<CompleteAutonomousSourcingPersonaRunCommand>]>([
    ["a run that is not an id", { runId: "run" }],
    ["an AI run that is not an id", { aiRunId: "ai" }],
    ["a correlation id that is not an id", { correlationId: "correlation" }],
    ["a retirement that is not an id", { retiredPersonaIds: ["persona"] }],
    [
      "an uncovered company that is not an id",
      { uncoveredTargetCompanyIds: ["company"] },
    ],
    [
      "a persona that is not an id",
      { writes: [{ label: "A", personaId: "persona", rationale: "B", spec }] },
    ],
  ])("refuses %s before the query", async (_name, change) => {
    const execute = executorReturning([{ outcome: "completed", ...counts }]);
    await expect(
      workerRepository(execute).completeAutonomousSourcingPersonaRun({
        ...completeCommand,
        ...change,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the persona run fail door", () => {
  it.each(autonomousSourcingPersonaRunFailOutcomes)(
    "reads the outcome %s",
    async (outcome) => {
      const execute = executorReturning([{ outcome }]);
      await expect(
        workerRepository(execute).failAutonomousSourcingPersonaRun({
          correlationId: ids.correlation,
          failureReason: "output_invalid",
          runId: ids.run.toUpperCase(),
        }),
      ).resolves.toEqual({ outcome });
      expect(valuesOf(execute)).toEqual([
        ids.run,
        "output_invalid",
        ids.correlation,
      ]);
    },
  );

  it.each<[string, unknown]>([
    ["an unknown outcome", [{ outcome: "done" }]],
    ["an extra key", [{ extra: 1, outcome: "failed" }]],
    ["no row", []],
  ])("refuses %s", async (_name, rows) => {
    const execute = executorReturning(rows);
    await expect(
      workerRepository(execute).failAutonomousSourcingPersonaRun({
        correlationId: ids.correlation,
        failureReason: "output_invalid",
        runId: ids.run,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a malformed id and a reason outside the closed list before the query", async () => {
    const execute = executorReturning([{ outcome: "failed" }]);
    const repository = workerRepository(execute);
    await expect(
      repository.failAutonomousSourcingPersonaRun({
        correlationId: ids.correlation,
        failureReason: "output_invalid",
        runId: "run",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      repository.failAutonomousSourcingPersonaRun({
        correlationId: "correlation",
        failureReason: "output_invalid",
        runId: ids.run,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      repository.failAutonomousSourcingPersonaRun({
        correlationId: ids.correlation,
        failureReason: "out_of_ideas" as never,
        runId: ids.run,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("passes every closed reason", async () => {
    const execute = executorReturning([{ outcome: "failed" }]);
    for (const failureReason of autonomousSourcingPersonaRunFailureReasons) {
      await workerRepository(execute).failAutonomousSourcingPersonaRun({
        correlationId: ids.correlation,
        failureReason,
        runId: ids.run,
      });
    }
    expect(execute).toHaveBeenCalledTimes(
      autonomousSourcingPersonaRunFailureReasons.length,
    );
  });
});

describe("the role persona repositories in the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves the read to the web runtime only and the run doors to the worker only", async () => {
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.beginAutonomousSourcingPersonaRun(beginCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.completeAutonomousSourcingPersonaRun(completeCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.failAutonomousSourcingPersonaRun({
        correlationId: ids.correlation,
        failureReason: "output_invalid",
        runId: ids.run,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    prisma.query.mockResolvedValue(loadRow());
    await expect(
      web.loadAutonomousSourcingRolePersonas(ids.actor, ids.role),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingRolePersonas(ids.actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockClear();
    await expect(
      worker.loadAutonomousSourcingRolePersonas(ids.actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    prisma.query.mockResolvedValue([{ outcome: "failed" }]);
    await expect(
      worker.failAutonomousSourcingPersonaRun({
        correlationId: ids.correlation,
        failureReason: "output_invalid",
        runId: ids.run,
      }),
    ).resolves.toEqual({ outcome: "failed" });
    prisma.query.mockResolvedValue(beginRow({ outcome: "replayed" }));
    await expect(
      worker.beginAutonomousSourcingPersonaRun(beginCommand),
    ).resolves.toMatchObject({ outcome: "replayed" });
    prisma.query.mockResolvedValue([
      {
        outcome: "completed",
        personasKept: 0,
        personasRetired: 0,
        personasWritten: 2,
      },
    ]);
    await expect(
      worker.completeAutonomousSourcingPersonaRun(completeCommand),
    ).resolves.toMatchObject({ outcome: "completed" });
    await worker.close();
    await expect(
      worker.beginAutonomousSourcingPersonaRun(beginCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});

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

import {
  autonomousSourcingRolePersonaAddOutcomes,
  autonomousSourcingRolePersonaChangeOutcomes,
  autonomousSourcingRolePersonaEditContextOutcomes,
  autonomousSourcingRolePersonaEditOutcomes,
  type AutonomousSourcingRolePersona,
  type AutonomousSourcingRolePersonaSpec,
} from "@provena/domain";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import { createAutonomousSourcingRolePersonaEditRepository } from "../src/autonomous-sourcing/role-persona-edit-repository.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ids = {
  actor: { actorAuthUserId: id(2), actorMemberId: id(1) },
  correlation: id(12),
  key: id(13),
  persona: id(40),
  role: id(10),
  version: id(41),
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
const persona: AutonomousSourcingRolePersona = {
  label: "Payments engineers",
  rationale: "Engineers at payment companies.",
  spec,
};
const member = {
  ...ids.actor,
  correlationId: ids.correlation,
  idempotencyKey: ids.key,
  roleId: ids.role,
};

function stateJson(overrides: Record<string, unknown> = {}) {
  return {
    held: true,
    heldAt: "2026-11-29T12:00:00.123456+00:00",
    heldByName: "Active Member",
    label: "Payments engineers",
    lockVersion: 2,
    origin: "human_edit",
    personaId: ids.persona,
    possiblyOutOfDate: true,
    rationale: "Engineers at payment companies.",
    retiredAt: null,
    retiredByName: null,
    retiredNote: null,
    retiredReason: null,
    spec,
    status: "active",
    versionCreatedByName: "Active Member",
    versionId: ids.version,
    versionNumber: 2,
    ...overrides,
  };
}

function retiredJson(overrides: Record<string, unknown> = {}) {
  return stateJson({
    held: false,
    heldAt: null,
    heldByName: null,
    origin: "agent",
    personaId: id(42),
    possiblyOutOfDate: false,
    retiredAt: "2026-11-29T12:10:00+00:00",
    retiredByName: "Second Member",
    retiredNote: "Not a fit",
    retiredReason: "member_retired",
    status: "retired",
    versionCreatedByName: null,
    versionId: id(43),
    versionNumber: 1,
    ...overrides,
  });
}

function contextJson(overrides: Record<string, unknown> = {}) {
  return {
    currentBriefId: id(50),
    limits: { personasMax: 15, sourceCompaniesMax: 12 },
    offerableCompanies: [
      { listPosition: 1, name: "Aurora Pay", targetCompanyId: id(30) },
      { listPosition: 2, name: "Brightwell", targetCompanyId: id(31) },
    ],
    personas: [stateJson(), retiredJson()],
    roleBrainVersionId: id(60),
    roleId: ids.role,
    seniorityBand: {
      levelMax: "senior",
      levelMin: "mid",
      yearsMax: 10,
      yearsMin: 3,
    },
    ...overrides,
  };
}

function withoutKey(
  document: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(document).filter(([name]) => name !== key),
  );
}

function executorReturning(rows: unknown) {
  return vi.fn(async () => rows);
}
type Executor = ReturnType<typeof executorReturning>;
function valuesOf(execute: Executor, call = 0): readonly unknown[] {
  const arguments_ = execute.mock.calls[call] as unknown as unknown[];
  return arguments_.slice(1);
}
function repository(execute: Executor) {
  return createAutonomousSourcingRolePersonaEditRepository(
    execute,
    createError,
  );
}

const loadRow = (overrides: Record<string, unknown> = {}) => [
  { contextJson: contextJson(), outcome: "loaded", ...overrides },
];

describe("the role persona edit context read", () => {
  it("returns the band, the limits, the offerable companies and every persona, typed", async () => {
    const execute = executorReturning(loadRow());
    const result = await repository(
      execute,
    ).loadAutonomousSourcingRolePersonaEditContext(
      ids.actor,
      ids.role.toUpperCase(),
    );
    expect(result).toEqual({
      context: {
        currentBriefId: id(50),
        limits: { personasMax: 15, sourceCompaniesMax: 12 },
        offerableCompanies: [
          { listPosition: 1, name: "Aurora Pay", targetCompanyId: id(30) },
          { listPosition: 2, name: "Brightwell", targetCompanyId: id(31) },
        ],
        personas: [
          {
            held: true,
            heldAt: new Date("2026-11-29T12:00:00.123456+00:00"),
            heldByName: "Active Member",
            label: "Payments engineers",
            lockVersion: BigInt(2),
            origin: "human_edit",
            personaId: ids.persona,
            possiblyOutOfDate: true,
            rationale: "Engineers at payment companies.",
            retiredAt: null,
            retiredByName: null,
            retiredNote: null,
            retiredReason: null,
            spec,
            status: "active",
            versionCreatedByName: "Active Member",
            versionId: ids.version,
            versionNumber: 2,
          },
          {
            held: false,
            heldAt: null,
            heldByName: null,
            label: "Payments engineers",
            lockVersion: BigInt(2),
            origin: "agent",
            personaId: id(42),
            possiblyOutOfDate: false,
            rationale: "Engineers at payment companies.",
            retiredAt: new Date("2026-11-29T12:10:00+00:00"),
            retiredByName: "Second Member",
            retiredNote: "Not a fit",
            retiredReason: "member_retired",
            spec,
            status: "retired",
            versionCreatedByName: null,
            versionId: id(43),
            versionNumber: 1,
          },
        ],
        roleBrainVersionId: id(60),
        roleId: ids.role,
        seniorityBand: {
          levelMax: "senior",
          levelMin: "mid",
          yearsMax: 10,
          yearsMin: 3,
        },
      },
      outcome: "loaded",
    });
    expect(valuesOf(execute)).toEqual([
      ids.actor.actorMemberId,
      ids.actor.actorAuthUserId,
      ids.role,
    ]);
  });

  it("reads a Role with no band, no brief and no persona", async () => {
    const result = await repository(
      executorReturning(
        loadRow({
          contextJson: contextJson({
            currentBriefId: null,
            offerableCompanies: [],
            personas: [],
            roleBrainVersionId: null,
            seniorityBand: null,
          }),
        }),
      ),
    ).loadAutonomousSourcingRolePersonaEditContext(ids.actor, ids.role);
    expect(result).toMatchObject({
      context: {
        currentBriefId: null,
        offerableCompanies: [],
        personas: [],
        seniorityBand: null,
      },
      outcome: "loaded",
    });
  });

  it.each(
    autonomousSourcingRolePersonaEditContextOutcomes.filter(
      (outcome) => outcome !== "loaded",
    ),
  )("returns %s with no document", async (outcome) => {
    await expect(
      repository(
        executorReturning([{ contextJson: null, outcome }]),
      ).loadAutonomousSourcingRolePersonaEditContext(ids.actor, ids.role),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", loadRow({ outcome: "elsewhere" })],
    [
      "a document with a refused outcome",
      [{ contextJson: contextJson(), outcome: "not_role_personas" }],
    ],
    ["no document when loaded", loadRow({ contextJson: null })],
    ["an extra key on the row", [{ ...loadRow()[0], extra: 1 }]],
    ["two rows", [...loadRow(), ...loadRow()]],
    ["no rows", []],
    [
      "an extra key in the document",
      loadRow({ contextJson: { ...contextJson(), extra: 1 } }),
    ],
    [
      "a missing key in the document",
      loadRow({ contextJson: withoutKey(contextJson(), "currentBriefId") }),
    ],
    ["another Role", loadRow({ contextJson: contextJson({ roleId: id(99) }) })],
    [
      "a band that is not valid",
      loadRow({
        contextJson: contextJson({
          seniorityBand: {
            levelMax: "junior",
            levelMin: "senior",
            yearsMax: 1,
            yearsMin: 3,
          },
        }),
      }),
    ],
    [
      "a band without its Role Brain version",
      loadRow({ contextJson: contextJson({ roleBrainVersionId: null }) }),
    ],
    [
      "a limit of zero",
      loadRow({
        contextJson: contextJson({
          limits: { personasMax: 0, sourceCompaniesMax: 12 },
        }),
      }),
    ],
    [
      "an extra limit",
      loadRow({
        contextJson: contextJson({
          limits: { extra: 1, personasMax: 15, sourceCompaniesMax: 12 },
        }),
      }),
    ],
    [
      "an offerable company twice",
      loadRow({
        contextJson: contextJson({
          offerableCompanies: [
            { listPosition: 1, name: "A", targetCompanyId: id(30) },
            { listPosition: 2, name: "A", targetCompanyId: id(30) },
          ],
        }),
      }),
    ],
    [
      "a malformed company id",
      loadRow({
        contextJson: contextJson({
          offerableCompanies: [
            { listPosition: 1, name: "A", targetCompanyId: "x" },
          ],
        }),
      }),
    ],
    [
      "a persona twice",
      loadRow({
        contextJson: contextJson({ personas: [stateJson(), stateJson()] }),
      }),
    ],
    [
      "a persona with an extra key",
      loadRow({
        contextJson: contextJson({ personas: [{ ...stateJson(), extra: 1 }] }),
      }),
    ],
    [
      "an unknown status",
      loadRow({
        contextJson: contextJson({
          personas: [stateJson({ status: "paused" })],
        }),
      }),
    ],
    [
      "an unknown origin",
      loadRow({
        contextJson: contextJson({
          personas: [stateJson({ origin: "model" })],
        }),
      }),
    ],
    [
      "a Member's version with no author",
      loadRow({
        contextJson: contextJson({
          personas: [stateJson({ versionCreatedByName: null })],
        }),
      }),
    ],
    [
      "a writer's version with an author",
      loadRow({
        contextJson: contextJson({
          personas: [
            stateJson({ origin: "agent", versionCreatedByName: "Someone" }),
          ],
        }),
      }),
    ],
    [
      "a hold with no time",
      loadRow({
        contextJson: contextJson({ personas: [stateJson({ heldAt: null })] }),
      }),
    ],
    [
      "a hold with no name",
      loadRow({
        contextJson: contextJson({
          personas: [stateJson({ heldByName: null })],
        }),
      }),
    ],
    [
      "a retired persona that is held",
      loadRow({
        contextJson: contextJson({
          personas: [
            retiredJson({
              held: true,
              heldAt: "2026-11-29T12:00:00+00:00",
              heldByName: "Active Member",
            }),
          ],
        }),
      }),
    ],
    [
      "a retirement with no reason",
      loadRow({
        contextJson: contextJson({
          personas: [retiredJson({ retiredReason: null })],
        }),
      }),
    ],
    [
      "a retirement with no time",
      loadRow({
        contextJson: contextJson({
          personas: [retiredJson({ retiredAt: null })],
        }),
      }),
    ],
    [
      "a note on a writer's retirement",
      loadRow({
        contextJson: contextJson({
          personas: [retiredJson({ retiredReason: "writer_dropped" })],
        }),
      }),
    ],
    [
      "a retirement time on an active persona",
      loadRow({
        contextJson: contextJson({
          personas: [stateJson({ retiredAt: "2026-11-29T12:10:00+00:00" })],
        }),
      }),
    ],
    [
      "an out-of-date persona that is not held",
      loadRow({
        contextJson: contextJson({
          personas: [
            stateJson({
              held: false,
              heldAt: null,
              heldByName: null,
              possiblyOutOfDate: true,
            }),
          ],
        }),
      }),
    ],
    [
      "a lock version of zero",
      loadRow({
        contextJson: contextJson({ personas: [stateJson({ lockVersion: 0 })] }),
      }),
    ],
    [
      "a spec with an extra key",
      loadRow({
        contextJson: contextJson({
          personas: [stateJson({ spec: { ...spec, keywords: ["go"] } })],
        }),
      }),
    ],
    [
      "a spec with an unknown education level",
      loadRow({
        contextJson: contextJson({
          personas: [stateJson({ spec: { ...spec, educationLevel: "phd" } })],
        }),
      }),
    ],
    [
      "an empty label",
      loadRow({
        contextJson: contextJson({ personas: [stateJson({ label: "" })] }),
      }),
    ],
    [
      "a bad timestamp",
      loadRow({
        contextJson: contextJson({
          personas: [stateJson({ heldAt: "later" })],
        }),
      }),
    ],
  ])("throws the configured error for %s", async (_name, rows) => {
    await expect(
      repository(
        executorReturning(rows),
      ).loadAutonomousSourcingRolePersonaEditContext(ids.actor, ids.role),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a malformed identifier before any query", async () => {
    const execute = executorReturning(loadRow());
    await expect(
      repository(execute).loadAutonomousSourcingRolePersonaEditContext(
        ids.actor,
        "x",
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      repository(execute).loadAutonomousSourcingRolePersonaEditContext(
        { actorAuthUserId: "x", actorMemberId: ids.actor.actorMemberId },
        ids.role,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

const editCommand = {
  ...member,
  expectedLockVersion: BigInt(2),
  persona,
  personaId: ids.persona,
};
const editRow = (overrides: Record<string, unknown> = {}) => [
  {
    lockVersion: BigInt(3),
    outcome: "edited",
    versionId: id(44),
    versionNumber: 3,
    wasReplayed: false,
    ...overrides,
  },
];

describe("the role persona edit door", () => {
  it("passes the arguments in the door's order and returns the new version", async () => {
    const execute = executorReturning(editRow());
    const result = await repository(execute).editAutonomousSourcingRolePersona({
      ...editCommand,
      personaId: ids.persona.toUpperCase(),
    });
    expect(result).toEqual({
      lockVersion: BigInt(3),
      outcome: "edited",
      versionId: id(44),
      versionNumber: 3,
    });
    expect(valuesOf(execute)).toEqual([
      ids.actor.actorMemberId,
      ids.actor.actorAuthUserId,
      ids.role,
      ids.persona,
      BigInt(2),
      "Payments engineers",
      "Engineers at payment companies.",
      JSON.stringify(spec),
      ids.key,
      ids.correlation,
    ]);
  });

  it.each([
    "unchanged",
    "stale",
    "persona_retired",
    "company_not_offered",
    "label_duplicate",
  ])("reports the persona's version with %s", async (outcome) => {
    await expect(
      repository(
        executorReturning(editRow({ outcome })),
      ).editAutonomousSourcingRolePersona(editCommand),
    ).resolves.toEqual({
      lockVersion: BigInt(3),
      outcome,
      versionId: id(44),
      versionNumber: 3,
    });
  });

  it("reads a replay with its flag", async () => {
    await expect(
      repository(
        executorReturning(editRow({ outcome: "replayed", wasReplayed: true })),
      ).editAutonomousSourcingRolePersona(editCommand),
    ).resolves.toMatchObject({ outcome: "replayed" });
  });

  it.each(
    autonomousSourcingRolePersonaEditOutcomes.filter(
      (outcome) =>
        ![
          "edited",
          "replayed",
          "unchanged",
          "stale",
          "persona_retired",
          "company_not_offered",
          "label_duplicate",
        ].includes(outcome),
    ),
  )("returns %s with no state", async (outcome) => {
    await expect(
      repository(
        executorReturning(
          editRow({
            lockVersion: null,
            outcome,
            versionId: null,
            versionNumber: null,
          }),
        ),
      ).editAutonomousSourcingRolePersona(editCommand),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", editRow({ outcome: "elsewhere" })],
    ["a flag that disagrees", editRow({ wasReplayed: true })],
    ["a refusal that carries a version", editRow({ outcome: "spec_invalid" })],
    ["an edit with no version", editRow({ versionId: null })],
    ["a malformed version id", editRow({ versionId: "x" })],
    ["a version number of zero", editRow({ versionNumber: 0 })],
    ["a lock version of zero", editRow({ lockVersion: BigInt(0) })],
    ["an extra key", [{ ...editRow()[0], extra: 1 }]],
    ["no rows", []],
  ])("throws the configured error for %s", async (_name, rows) => {
    await expect(
      repository(executorReturning(rows)).editAutonomousSourcingRolePersona(
        editCommand,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it.each([
    ["a malformed key", { idempotencyKey: "x" }],
    ["a negative lock version", { expectedLockVersion: BigInt(-1) }],
    [
      "a lock version that is not a bigint",
      { expectedLockVersion: 2 as never },
    ],
    ["a malformed persona id", { personaId: "x" }],
    [
      "a persona with no titles",
      { persona: { ...persona, spec: { ...spec, titles: [] } } },
    ],
  ])("refuses %s before any query", async (_name, overrides) => {
    const execute = executorReturning(editRow());
    await expect(
      repository(execute).editAutonomousSourcingRolePersona({
        ...editCommand,
        ...overrides,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

const addRow = (overrides: Record<string, unknown> = {}) => [
  {
    lockVersion: BigInt(1),
    outcome: "added",
    personaId: id(45),
    versionId: id(46),
    wasReplayed: false,
    ...overrides,
  },
];

describe("the role persona add door", () => {
  const addCommand = { ...member, persona };

  it("passes the arguments in the door's order and returns the new persona", async () => {
    const execute = executorReturning(addRow());
    await expect(
      repository(execute).addAutonomousSourcingRolePersona(addCommand),
    ).resolves.toEqual({
      lockVersion: BigInt(1),
      outcome: "added",
      personaId: id(45),
      versionId: id(46),
    });
    expect(valuesOf(execute)).toEqual([
      ids.actor.actorMemberId,
      ids.actor.actorAuthUserId,
      ids.role,
      "Payments engineers",
      "Engineers at payment companies.",
      JSON.stringify(spec),
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads a replay", async () => {
    await expect(
      repository(
        executorReturning(addRow({ outcome: "replayed", wasReplayed: true })),
      ).addAutonomousSourcingRolePersona(addCommand),
    ).resolves.toMatchObject({ outcome: "replayed", personaId: id(45) });
  });

  it.each(
    autonomousSourcingRolePersonaAddOutcomes.filter(
      (outcome) => outcome !== "added" && outcome !== "replayed",
    ),
  )("returns %s with no state", async (outcome) => {
    await expect(
      repository(
        executorReturning(
          addRow({
            lockVersion: null,
            outcome,
            personaId: null,
            versionId: null,
          }),
        ),
      ).addAutonomousSourcingRolePersona(addCommand),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", addRow({ outcome: "elsewhere" })],
    ["a flag that disagrees", addRow({ wasReplayed: true })],
    ["a refusal that carries a persona", addRow({ outcome: "persona_count" })],
    ["an add with no persona", addRow({ personaId: null })],
    ["a lock version other than 1", addRow({ lockVersion: BigInt(2) })],
    ["an extra key", [{ ...addRow()[0], extra: 1 }]],
  ])("throws the configured error for %s", async (_name, rows) => {
    await expect(
      repository(executorReturning(rows)).addAutonomousSourcingRolePersona(
        addCommand,
      ),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a malformed identifier before any query", async () => {
    const execute = executorReturning(addRow());
    await expect(
      repository(execute).addAutonomousSourcingRolePersona({
        ...addCommand,
        roleId: "x",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

const changeRow = (overrides: Record<string, unknown> = {}) => [
  {
    held: false,
    lockVersion: BigInt(3),
    outcome: "retired",
    personaStatus: "retired",
    wasReplayed: false,
    ...overrides,
  },
];
const changeCommand = {
  ...member,
  expectedLockVersion: BigInt(2),
  personaId: ids.persona,
};

describe("the role persona retire, restore and release doors", () => {
  it("passes the arguments of each door in its order", async () => {
    const retire = executorReturning(changeRow());
    await repository(retire).retireAutonomousSourcingRolePersona({
      ...changeCommand,
      note: "Not a fit",
    });
    expect(valuesOf(retire)).toEqual([
      ids.actor.actorMemberId,
      ids.actor.actorAuthUserId,
      ids.role,
      ids.persona,
      BigInt(2),
      "Not a fit",
      ids.key,
      ids.correlation,
    ]);
    const restore = executorReturning(
      changeRow({ held: true, outcome: "restored", personaStatus: "active" }),
    );
    await repository(restore).restoreAutonomousSourcingRolePersona(
      changeCommand,
    );
    const release = executorReturning(
      changeRow({ outcome: "released", personaStatus: "active" }),
    );
    await repository(release).releaseAutonomousSourcingRolePersona(
      changeCommand,
    );
    for (const execute of [restore, release]) {
      expect(valuesOf(execute)).toEqual([
        ids.actor.actorMemberId,
        ids.actor.actorAuthUserId,
        ids.role,
        ids.persona,
        BigInt(2),
        ids.key,
        ids.correlation,
      ]);
    }
  });

  it("returns what each door did, with the persona's state", async () => {
    await expect(
      repository(
        executorReturning(changeRow()),
      ).retireAutonomousSourcingRolePersona({
        ...changeCommand,
        note: "Out",
      }),
    ).resolves.toEqual({
      held: false,
      lockVersion: BigInt(3),
      outcome: "retired",
      personaStatus: "retired",
    });
    await expect(
      repository(
        executorReturning(
          changeRow({
            held: true,
            outcome: "restored",
            personaStatus: "active",
          }),
        ),
      ).restoreAutonomousSourcingRolePersona(changeCommand),
    ).resolves.toEqual({
      held: true,
      lockVersion: BigInt(3),
      outcome: "restored",
      personaStatus: "active",
    });
    await expect(
      repository(
        executorReturning(
          changeRow({ outcome: "released", personaStatus: "active" }),
        ),
      ).releaseAutonomousSourcingRolePersona(changeCommand),
    ).resolves.toEqual({
      held: false,
      lockVersion: BigInt(3),
      outcome: "released",
      personaStatus: "active",
    });
  });

  it("reads a refusal that reports the persona and one decided before it was read", async () => {
    await expect(
      repository(
        executorReturning(
          changeRow({
            held: true,
            outcome: "last_persona",
            personaStatus: "active",
          }),
        ),
      ).retireAutonomousSourcingRolePersona({ ...changeCommand, note: "Out" }),
    ).resolves.toEqual({
      held: true,
      lockVersion: BigInt(3),
      outcome: "last_persona",
      personaStatus: "active",
    });
    await expect(
      repository(
        executorReturning(
          changeRow({
            held: null,
            lockVersion: null,
            outcome: "persona_not_found",
            personaStatus: null,
          }),
        ),
      ).releaseAutonomousSourcingRolePersona(changeCommand),
    ).resolves.toEqual({ outcome: "persona_not_found" });
  });

  it("reads a replay", async () => {
    await expect(
      repository(
        executorReturning(
          changeRow({ outcome: "replayed", wasReplayed: true }),
        ),
      ).retireAutonomousSourcingRolePersona({ ...changeCommand, note: "Out" }),
    ).resolves.toMatchObject({ outcome: "replayed" });
  });

  it("accepts for each door only the outcomes it can answer", async () => {
    const reject = (
      door: "retire" | "restore" | "release",
      outcome: string,
    ) => {
      const rows = executorReturning(
        changeRow({ held: false, outcome, personaStatus: "active" }),
      );
      const port = repository(rows);
      return door === "retire"
        ? port.retireAutonomousSourcingRolePersona({
            ...changeCommand,
            note: "Out",
          })
        : door === "restore"
          ? port.restoreAutonomousSourcingRolePersona(changeCommand)
          : port.releaseAutonomousSourcingRolePersona(changeCommand);
    };
    for (const outcome of [
      "restored",
      "released",
      "persona_count",
      "label_duplicate",
    ]) {
      await expect(reject("retire", outcome)).rejects.toBeInstanceOf(
        RepositoryError,
      );
    }
    for (const outcome of ["retired", "released", "last_persona"]) {
      await expect(reject("restore", outcome)).rejects.toBeInstanceOf(
        RepositoryError,
      );
    }
    for (const outcome of [
      "retired",
      "restored",
      "last_persona",
      "persona_count",
      "label_duplicate",
    ]) {
      await expect(reject("release", outcome)).rejects.toBeInstanceOf(
        RepositoryError,
      );
    }
    expect(autonomousSourcingRolePersonaChangeOutcomes).toContain(
      "persona_count",
    );
  });

  it.each([
    ["an unknown outcome", changeRow({ outcome: "elsewhere" })],
    ["a flag that disagrees", changeRow({ wasReplayed: true })],
    [
      "a retirement that reports an active persona",
      changeRow({ personaStatus: "active" }),
    ],
    ["a retirement that reports a hold", changeRow({ held: true })],
    ["a held retired persona", changeRow({ held: true, outcome: "stale" })],
    [
      "a refusal decided early that carries state",
      changeRow({ outcome: "role_not_found" }),
    ],
    ["a missing state", changeRow({ personaStatus: null })],
    ["an unknown status", changeRow({ personaStatus: "paused" })],
    ["a lock version of zero", changeRow({ lockVersion: BigInt(0) })],
    ["an extra key", [{ ...changeRow()[0], extra: 1 }]],
    ["no rows", []],
  ])("throws the configured error for %s", async (_name, rows) => {
    await expect(
      repository(executorReturning(rows)).retireAutonomousSourcingRolePersona({
        ...changeCommand,
        note: "Out",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it("refuses a restore that reports an inactive persona", async () => {
    await expect(
      repository(
        executorReturning(
          changeRow({
            held: true,
            outcome: "restored",
            personaStatus: "retired",
          }),
        ),
      ).restoreAutonomousSourcingRolePersona(changeCommand),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      repository(
        executorReturning(
          changeRow({
            held: false,
            outcome: "restored",
            personaStatus: "active",
          }),
        ),
      ).restoreAutonomousSourcingRolePersona(changeCommand),
    ).rejects.toBeInstanceOf(RepositoryError);
  });

  it.each([
    ["a malformed key", { idempotencyKey: "x" }],
    ["a negative lock version", { expectedLockVersion: BigInt(-1) }],
    ["a malformed persona id", { personaId: "x" }],
  ])("refuses %s before any query", async (_name, overrides) => {
    const execute = executorReturning(changeRow());
    const port = repository(execute);
    await expect(
      port.retireAutonomousSourcingRolePersona({
        ...changeCommand,
        ...overrides,
        note: "Out",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      port.restoreAutonomousSourcingRolePersona({
        ...changeCommand,
        ...overrides,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    await expect(
      port.releaseAutonomousSourcingRolePersona({
        ...changeCommand,
        ...overrides,
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an empty note before any query", async () => {
    const execute = executorReturning(changeRow());
    await expect(
      repository(execute).retireAutonomousSourcingRolePersona({
        ...changeCommand,
        note: "",
      }),
    ).rejects.toBeInstanceOf(RepositoryError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the role persona edit repository in the database client", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });

  it("serves all six methods to the web runtime only", async () => {
    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    await expect(
      worker.loadAutonomousSourcingRolePersonaEditContext(ids.actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.editAutonomousSourcingRolePersona(editCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.addAutonomousSourcingRolePersona({ ...member, persona }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.retireAutonomousSourcingRolePersona({
        ...changeCommand,
        note: "Out",
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.restoreAutonomousSourcingRolePersona(changeCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.releaseAutonomousSourcingRolePersona(changeCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();

    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    prisma.query.mockResolvedValue(loadRow());
    await expect(
      web.loadAutonomousSourcingRolePersonaEditContext(ids.actor, ids.role),
    ).resolves.toMatchObject({ outcome: "loaded" });
    prisma.query.mockResolvedValue(editRow());
    await expect(
      web.editAutonomousSourcingRolePersona(editCommand),
    ).resolves.toMatchObject({ outcome: "edited" });
    prisma.query.mockResolvedValue(addRow());
    await expect(
      web.addAutonomousSourcingRolePersona({ ...member, persona }),
    ).resolves.toMatchObject({ outcome: "added" });
    prisma.query.mockResolvedValue(changeRow());
    await expect(
      web.retireAutonomousSourcingRolePersona({
        ...changeCommand,
        note: "Out",
      }),
    ).resolves.toMatchObject({ outcome: "retired" });
    prisma.query.mockResolvedValue(
      changeRow({ held: true, outcome: "restored", personaStatus: "active" }),
    );
    await expect(
      web.restoreAutonomousSourcingRolePersona(changeCommand),
    ).resolves.toMatchObject({ outcome: "restored" });
    prisma.query.mockResolvedValue(
      changeRow({ outcome: "released", personaStatus: "active" }),
    );
    await expect(
      web.releaseAutonomousSourcingRolePersona(changeCommand),
    ).resolves.toMatchObject({ outcome: "released" });
    await web.close();
    await expect(
      web.releaseAutonomousSourcingRolePersona(changeCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
  });
});

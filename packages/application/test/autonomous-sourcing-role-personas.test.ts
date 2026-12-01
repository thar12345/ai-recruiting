import { describe, expect, it, vi } from "vitest";

import {
  autonomousSourcingPersonaRunFailureReasons,
  autonomousSourcingPersonaRunTriggers,
  type AutonomousSourcingRolePersonaSpec,
} from "@provena/domain";

import {
  beginAutonomousSourcingPersonaRun,
  completeAutonomousSourcingPersonaRun,
  failAutonomousSourcingPersonaRun,
  loadAutonomousSourcingRolePersonas,
  type AutonomousSourcingPersonaRunWorkerPort,
  type AutonomousSourcingRolePersonaReadPort,
  type BeginAutonomousSourcingPersonaRunCommand,
  type CompleteAutonomousSourcingPersonaRunCommand,
} from "../src/index.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const spec: AutonomousSourcingRolePersonaSpec = {
  currentEmployers: [id(30)],
  educationLevel: "none",
  employment: "current",
  experienceYears: { max: 8, min: 3 },
  locations: ["London"],
  minTenureMonths: 12,
  pastEmployers: [],
  schemaVersion: 2,
  titles: ["Payments Engineer"],
};
const begin: BeginAutonomousSourcingPersonaRunCommand = {
  briefId: id(11),
  correlationId: id(12),
  cycleId: null,
  requestKey: id(13),
  requestedByMemberId: null,
  roleId: id(10),
  trigger: "first",
};
const complete: CompleteAutonomousSourcingPersonaRunCommand = {
  aiRunId: id(21),
  correlationId: id(22),
  retiredPersonaIds: [],
  runId: id(20),
  uncoveredTargetCompanyIds: [],
  writes: [{ label: "Payments", personaId: null, rationale: "Why.", spec }],
};

function workerPort() {
  const port = {
    beginAutonomousSourcingPersonaRun: vi.fn(),
    completeAutonomousSourcingPersonaRun: vi.fn(),
    failAutonomousSourcingPersonaRun: vi.fn(),
  } satisfies AutonomousSourcingPersonaRunWorkerPort;
  return port;
}

describe("loadAutonomousSourcingRolePersonas", () => {
  it("passes a well-formed read to the port and returns its answer", async () => {
    const answer = {
      latestRun: null,
      outcome: "loaded" as const,
      personas: [],
      uncoveredCompanies: [],
    };
    const port = {
      loadAutonomousSourcingRolePersonas: vi.fn().mockResolvedValue(answer),
    } satisfies AutonomousSourcingRolePersonaReadPort;
    await expect(
      loadAutonomousSourcingRolePersonas(port, actor, id(10)),
    ).resolves.toBe(answer);
    expect(port.loadAutonomousSourcingRolePersonas).toHaveBeenCalledWith(
      actor,
      id(10),
    );
  });

  it("refuses a malformed actor or Role before the port", async () => {
    const port = {
      loadAutonomousSourcingRolePersonas: vi.fn(),
    } satisfies AutonomousSourcingRolePersonaReadPort;
    await expect(
      loadAutonomousSourcingRolePersonas(
        port,
        { ...actor, actorMemberId: "not-an-id" },
        id(10),
      ),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    await expect(
      loadAutonomousSourcingRolePersonas(port, actor, "not-an-id"),
    ).resolves.toEqual({ outcome: "role_not_found" });
    expect(port.loadAutonomousSourcingRolePersonas).not.toHaveBeenCalled();
  });
});

describe("beginAutonomousSourcingPersonaRun", () => {
  it("passes a well-formed command through and returns the answer", async () => {
    const port = workerPort();
    port.beginAutonomousSourcingPersonaRun.mockResolvedValue({
      outcome: "run_open",
      runId: id(20),
    });
    await expect(
      beginAutonomousSourcingPersonaRun(port, begin),
    ).resolves.toEqual({ outcome: "run_open", runId: id(20) });
    expect(port.beginAutonomousSourcingPersonaRun).toHaveBeenCalledWith(begin);
  });

  it("accepts a Member request that names its Member and every trigger without one", async () => {
    const port = workerPort();
    port.beginAutonomousSourcingPersonaRun.mockResolvedValue({
      outcome: "not_role_personas",
    });
    for (const trigger of autonomousSourcingPersonaRunTriggers) {
      const command =
        trigger === "member_request"
          ? { ...begin, requestedByMemberId: id(1), trigger }
          : { ...begin, trigger };
      await beginAutonomousSourcingPersonaRun(port, command);
    }
    expect(port.beginAutonomousSourcingPersonaRun).toHaveBeenCalledTimes(
      autonomousSourcingPersonaRunTriggers.length,
    );
  });

  it.each<[string, Partial<BeginAutonomousSourcingPersonaRunCommand>]>([
    ["a Role that is not an id", { roleId: "role" }],
    ["a request key that is not an id", { requestKey: "key" }],
    ["a brief that is not an id", { briefId: "brief" }],
    ["a correlation id that is not an id", { correlationId: "correlation" }],
    ["a cycle that is not an id", { cycleId: "cycle" }],
    ["a Member request with no Member", { trigger: "member_request" }],
    ["a Member on another trigger", { requestedByMemberId: id(1) }],
    [
      "a Member that is not an id",
      { requestedByMemberId: "member", trigger: "member_request" },
    ],
    [
      "a trigger outside the five",
      {
        trigger:
          "daily" as unknown as BeginAutonomousSourcingPersonaRunCommand["trigger"],
      },
    ],
  ])("refuses %s before the port", async (_name, change) => {
    const port = workerPort();
    await expect(
      beginAutonomousSourcingPersonaRun(port, { ...begin, ...change }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.beginAutonomousSourcingPersonaRun).not.toHaveBeenCalled();
  });
});

describe("completeAutonomousSourcingPersonaRun", () => {
  it("passes a well-formed command through and returns the answer", async () => {
    const port = workerPort();
    const answer = {
      outcome: "completed" as const,
      personasKept: 0,
      personasRetired: 0,
      personasWritten: 1,
    };
    port.completeAutonomousSourcingPersonaRun.mockResolvedValue(answer);
    await expect(
      completeAutonomousSourcingPersonaRun(port, complete),
    ).resolves.toBe(answer);
    expect(port.completeAutonomousSourcingPersonaRun).toHaveBeenCalledWith(
      complete,
    );
  });

  it.each<[string, Partial<CompleteAutonomousSourcingPersonaRunCommand>]>([
    ["a run that is not an id", { runId: "run" }],
    ["an AI run that is not an id", { aiRunId: "ai" }],
    ["a correlation id that is not an id", { correlationId: "correlation" }],
    [
      "a persona that is not an id",
      {
        writes: [{ label: "A", personaId: "persona", rationale: "B", spec }],
      },
    ],
    ["a retirement that is not an id", { retiredPersonaIds: ["persona"] }],
    [
      "an uncovered company that is not an id",
      { uncoveredTargetCompanyIds: ["company"] },
    ],
    [
      "a persona written twice",
      {
        writes: [
          { label: "A", personaId: id(40), rationale: "B", spec },
          { label: "C", personaId: id(40), rationale: "D", spec },
        ],
      },
    ],
    [
      "a persona both written and retired",
      {
        retiredPersonaIds: [id(40)],
        writes: [{ label: "A", personaId: id(40), rationale: "B", spec }],
      },
    ],
    ["a persona retired twice", { retiredPersonaIds: [id(40), id(40)] }],
    [
      "a company twice among the uncovered",
      { uncoveredTargetCompanyIds: [id(30), id(30).toUpperCase()] },
    ],
    [
      "thirty-one writes",
      {
        writes: Array.from({ length: 31 }, (_, index) => ({
          label: `Persona ${String(index)}`,
          personaId: null,
          rationale: "Why.",
          spec,
        })),
      },
    ],
  ])("refuses %s before the port", async (_name, change) => {
    const port = workerPort();
    await expect(
      completeAutonomousSourcingPersonaRun(port, { ...complete, ...change }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.completeAutonomousSourcingPersonaRun).not.toHaveBeenCalled();
  });

  it("accepts thirty writes", async () => {
    const port = workerPort();
    port.completeAutonomousSourcingPersonaRun.mockResolvedValue({
      outcome: "persona_count",
    });
    await completeAutonomousSourcingPersonaRun(port, {
      ...complete,
      writes: Array.from({ length: 30 }, (_, index) => ({
        label: `Persona ${String(index)}`,
        personaId: null,
        rationale: "Why.",
        spec,
      })),
    });
    expect(port.completeAutonomousSourcingPersonaRun).toHaveBeenCalledTimes(1);
  });
});

describe("failAutonomousSourcingPersonaRun", () => {
  it("passes a well-formed command through for every closed reason", async () => {
    const port = workerPort();
    port.failAutonomousSourcingPersonaRun.mockResolvedValue({
      outcome: "failed",
    });
    for (const failureReason of autonomousSourcingPersonaRunFailureReasons) {
      await expect(
        failAutonomousSourcingPersonaRun(port, {
          correlationId: id(22),
          failureReason,
          runId: id(20),
        }),
      ).resolves.toEqual({ outcome: "failed" });
    }
    expect(port.failAutonomousSourcingPersonaRun).toHaveBeenCalledTimes(
      autonomousSourcingPersonaRunFailureReasons.length,
    );
  });

  it("refuses a run or correlation id that is not an id before the port", async () => {
    const port = workerPort();
    await expect(
      failAutonomousSourcingPersonaRun(port, {
        correlationId: id(22),
        failureReason: "output_invalid",
        runId: "run",
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      failAutonomousSourcingPersonaRun(port, {
        correlationId: "correlation",
        failureReason: "output_invalid",
        runId: id(20),
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.failAutonomousSourcingPersonaRun).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";

import {
  loadAutonomousSourcingRolePersonaStats,
  runAutonomousSourcingRolePersonaUpkeep,
  type ApplyAutonomousSourcingRolePersonaUpkeepPortResult,
  type AutonomousSourcingRolePersonaStats,
  type AutonomousSourcingRolePersonaStatsReadPort,
} from "../src/index.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const command = { correlationId: id(2), cycleId: id(1) } as const;
const none = { exhausted: 0, flagged: 0, retired: 0 } as const;

function applied(
  overrides: Partial<
    Extract<
      ApplyAutonomousSourcingRolePersonaUpkeepPortResult,
      { outcome: "applied" | "replayed" }
    >
  > = {},
): ApplyAutonomousSourcingRolePersonaUpkeepPortResult {
  return {
    counts: none,
    decision: "reuse",
    outcome: "applied",
    personaRunId: null,
    reasons: [],
    runOutcome: null,
    upkeepId: id(10),
    ...overrides,
  };
}

function doors(answer: ApplyAutonomousSourcingRolePersonaUpkeepPortResult) {
  const apply = vi.fn().mockResolvedValue(answer);
  return { apply, doors: { applyAutonomousSourcingRolePersonaUpkeep: apply } };
}

describe("runAutonomousSourcingRolePersonaUpkeep", () => {
  it("reuses the personas of a round whose upkeep found nothing to change", async () => {
    const { apply, doors: fake } = doors(applied());
    const result = await runAutonomousSourcingRolePersonaUpkeep(
      { doors: fake, rolePersonasEnabled: true },
      command,
    );
    expect(result).toEqual({
      counts: none,
      decision: "reuse",
      outcome: "reused",
      personaRunId: null,
      reasons: [],
      runOutcome: null,
      upkeepId: id(10),
    });
    expect(apply).toHaveBeenCalledWith(command);
  });

  it("asks the round to wait for the run an unanswered cluster requested", async () => {
    const { doors: fake } = doors(
      applied({
        decision: "write",
        personaRunId: id(20),
        reasons: ["feedback"],
        runOutcome: "queued",
      }),
    );
    const result = await runAutonomousSourcingRolePersonaUpkeep(
      { doors: fake, rolePersonasEnabled: true },
      command,
    );
    expect(result).toMatchObject({
      decision: "write",
      outcome: "writing_requested",
      personaRunId: id(20),
      reasons: ["feedback"],
      runOutcome: "queued",
    });
  });

  it("asks the round to wait for a changed brief's run just the same", async () => {
    const { doors: fake } = doors(
      applied({
        decision: "write",
        personaRunId: id(21),
        reasons: ["brief_changed", "lessons"],
        runOutcome: "queued",
      }),
    );
    const result = await runAutonomousSourcingRolePersonaUpkeep(
      { doors: fake, rolePersonasEnabled: true },
      command,
    );
    expect(result).toMatchObject({
      outcome: "writing_requested",
      reasons: ["brief_changed", "lessons"],
    });
  });

  it("reports the counts of a retirement that forced a run", async () => {
    const { doors: fake } = doors(
      applied({
        counts: { exhausted: 1, flagged: 1, retired: 2 },
        decision: "write",
        personaRunId: id(22),
        reasons: ["retire_floor"],
        runOutcome: "queued",
      }),
    );
    const result = await runAutonomousSourcingRolePersonaUpkeep(
      { doors: fake, rolePersonasEnabled: true },
      command,
    );
    expect(result).toMatchObject({
      counts: { exhausted: 1, flagged: 1, retired: 2 },
      outcome: "writing_requested",
      reasons: ["retire_floor"],
    });
  });

  it("says the writer is busy when another run was already writing", async () => {
    const { doors: fake } = doors(
      applied({
        decision: "write",
        personaRunId: null,
        reasons: ["feedback"],
        runOutcome: "run_open",
      }),
    );
    const result = await runAutonomousSourcingRolePersonaUpkeep(
      { doors: fake, rolePersonasEnabled: true },
      command,
    );
    expect(result).toMatchObject({
      outcome: "writer_busy",
      personaRunId: null,
      runOutcome: "run_open",
    });
  });

  it("returns a repeat as replayed with the stored decision", async () => {
    const { doors: fake } = doors(
      applied({
        decision: "write",
        outcome: "replayed",
        personaRunId: id(20),
        reasons: ["feedback"],
        runOutcome: "queued",
      }),
    );
    const result = await runAutonomousSourcingRolePersonaUpkeep(
      { doors: fake, rolePersonasEnabled: true },
      command,
    );
    expect(result).toMatchObject({
      decision: "write",
      outcome: "replayed",
      personaRunId: id(20),
      runOutcome: "queued",
    });
  });

  it.each([
    "invalid_request",
    "not_found",
    "not_role_personas",
    "role_inactive",
    "cycle_ended",
    "already_planned",
  ] as const)("passes the door's refusal %s on", async (outcome) => {
    const { doors: fake } = doors({ outcome });
    expect(
      await runAutonomousSourcingRolePersonaUpkeep(
        { doors: fake, rolePersonasEnabled: true },
        command,
      ),
    ).toEqual({ outcome });
  });

  it("answers not_enabled before any door when the gate is off", async () => {
    const { apply, doors: fake } = doors(applied());
    expect(
      await runAutonomousSourcingRolePersonaUpkeep(
        { doors: fake, rolePersonasEnabled: false },
        command,
      ),
    ).toEqual({ outcome: "not_enabled" });
    expect(apply).not.toHaveBeenCalled();
  });

  it("refuses a bad cycle or correlation id before any door", async () => {
    const { apply, doors: fake } = doors(applied());
    for (const bad of [
      { ...command, cycleId: "not-an-id" },
      { ...command, correlationId: "" },
    ]) {
      expect(
        await runAutonomousSourcingRolePersonaUpkeep(
          { doors: fake, rolePersonasEnabled: true },
          bad,
        ),
      ).toEqual({ outcome: "invalid_request" });
    }
    expect(apply).not.toHaveBeenCalled();
  });

  it("carries only ids, codes and counts", async () => {
    const { doors: fake } = doors(
      applied({
        decision: "write",
        personaRunId: id(20),
        reasons: ["feedback", "uncovered_companies"],
        runOutcome: "queued",
      }),
    );
    const result = await runAutonomousSourcingRolePersonaUpkeep(
      { doors: fake, rolePersonasEnabled: true },
      command,
    );
    for (const value of Object.values(result)) {
      expect(["string", "number", "object"]).toContain(typeof value);
    }
    expect(Object.keys(result).sort()).toEqual([
      "counts",
      "decision",
      "outcome",
      "personaRunId",
      "reasons",
      "runOutcome",
      "upkeepId",
    ]);
  });
});

const stats: readonly AutonomousSourcingRolePersonaStats[] = [
  {
    exhausted: false,
    flagged: false,
    held: false,
    lowApproval: false,
    personaId: id(30),
    retiredReason: null,
    status: "active",
    totals: {
      approved: 3,
      codePassed: 5,
      found: 20,
      maybe: 0,
      no: 1,
      rejected: 1,
      sampleApproved: 0,
      sampleRejected: 1,
      strong: 4,
    },
    versions: [],
  },
];

describe("loadAutonomousSourcingRolePersonaStats", () => {
  const actor = { actorAuthUserId: id(41), actorMemberId: id(40) };

  function readPort() {
    const load = vi
      .fn()
      .mockResolvedValue({ outcome: "loaded", personas: stats });
    const port: Pick<
      AutonomousSourcingRolePersonaStatsReadPort,
      "loadAutonomousSourcingRolePersonaStats"
    > = { loadAutonomousSourcingRolePersonaStats: load };
    return { load, port };
  }

  it("reads the numbers of a Role for an active Member", async () => {
    const { load, port } = readPort();
    expect(
      await loadAutonomousSourcingRolePersonaStats(port, actor, id(50)),
    ).toEqual({ outcome: "loaded", personas: stats });
    expect(load).toHaveBeenCalledWith(actor, id(50));
  });

  it("refuses a bad actor or Role before the port", async () => {
    const { load, port } = readPort();
    expect(
      await loadAutonomousSourcingRolePersonaStats(
        port,
        { ...actor, actorMemberId: "nope" },
        id(50),
      ),
    ).toEqual({ outcome: "actor_forbidden" });
    expect(
      await loadAutonomousSourcingRolePersonaStats(port, actor, "nope"),
    ).toEqual({ outcome: "role_not_found" });
    expect(load).not.toHaveBeenCalled();
  });
});

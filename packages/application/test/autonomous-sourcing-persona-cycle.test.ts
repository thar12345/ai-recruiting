import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { autonomousSourcingPersonaCycleRequestedEnvelopeSchema } from "@provena/contracts";
import {
  autonomousSourcingPersonaCycleOpenOutcomes,
  findPersonalDataMatches,
  findUnsafeEventValues,
  type AutonomousSourcingBriefInputs,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  autonomousSourcingPersonaCycleStageDoors,
  autonomousSourcingPersonaCycleTargetDoors,
  autonomousSourcingPersonaCycleUpkeepNext,
  autonomousSourcingPersonaCycleWriterStop,
  checkAutonomousSourcingPersonaCycleWriter,
  deadLetterAutonomousSourcingPersonaCycle,
  finalizeAutonomousSourcingPersonaCycleStep,
  handOverAutonomousSourcingPersonaCycleToJudging,
  loadAutonomousSourcingCyclePanel,
  planAutonomousSourcingPersonaCycleStep,
  runAutonomousSourcingPersonaCycleSearchRound,
  startAutonomousSourcingPersonaCycle,
  type AutonomousSourcingPersonaCycleCounts,
  type AutonomousSourcingPersonaSearchPlanPort,
  type AutonomousSourcingPersonaSearchWorkerPort,
  type FinalizeAutonomousSourcingPersonaCyclePortResult,
  type LoadAutonomousSourcingPersonaCycleWriterPortResult,
  type MoveAutonomousSourcingPersonaCycleStagePortResult,
  type OpenAutonomousSourcingPersonaCyclePortResult,
  type RunAutonomousSourcingRolePersonaUpkeepResult,
  type SaveAutonomousSourcingPersonaSearchPlanResult,
} from "../src/index.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);
const correlationId = id(3);
const requestKey = id(4);
const memberId = id(5);
const leaseEnd = "2026-11-29T12:00:00.000Z";

/**
 * Read at runtime, as the brief's own tests read them: a static import across packages would cross
 * the boundary dependency-cruiser enforces.
 */
const vectorsPath = fileURLToPath(
  new URL(
    "../../domain/src/autonomous-sourcing/brief.vectors.json",
    import.meta.url,
  ),
);
const vectors = JSON.parse(readFileSync(vectorsPath, "utf8")) as {
  builds: ReadonlyArray<{
    expected: { missing?: readonly string[]; outcome: string };
    inputs: AutonomousSourcingBriefInputs;
  }>;
};
const readyVector = vectors.builds.find(
  (entry) => entry.expected.outcome === "ready",
);
const notReadyVector = vectors.builds.find(
  (entry) => entry.expected.outcome === "not_ready",
);
if (readyVector === undefined || notReadyVector === undefined) {
  throw new Error("missing brief vectors");
}
const roleId = readyVector.inputs.role.id;
const briefId = id(60);

function briefs(
  options: Readonly<{
    inputs?: AutonomousSourcingBriefInputs | null;
    save?: unknown[];
  }> = {},
) {
  const inputs =
    options.inputs === undefined ? readyVector!.inputs : options.inputs;
  const saves = [
    ...(options.save ?? [
      { briefId, fingerprint: "f".repeat(64), outcome: "saved" },
    ]),
  ];
  const source = {
    loadAutonomousSourcingBriefInputs: vi.fn(async () =>
      inputs === null
        ? { outcome: "role_not_found" as const }
        : { inputs: structuredClone(inputs), outcome: "loaded" as const },
    ),
  };
  const store = {
    saveAutonomousSourcingBriefSnapshot: vi.fn(
      async () => (saves.length > 1 ? saves.shift() : saves[0]) as never,
    ),
  };
  return { source, store };
}

function openDoor(...answers: OpenAutonomousSourcingPersonaCyclePortResult[]) {
  const queue = [...answers];
  const open = vi.fn(
    async () => (queue.length > 1 ? queue.shift() : queue[0])!,
  );
  return { open, doors: { openAutonomousSourcingPersonaCycle: open } };
}

const startCommand = {
  correlationId,
  requestKey,
  requestedByMemberId: null,
  roleId,
  trigger: "switch_on",
} as const;

describe("startAutonomousSourcingPersonaCycle", () => {
  it("refuses with the gate off and calls nothing", async () => {
    const brief = briefs();
    const { open, doors } = openDoor({ cycleId, outcome: "opened" });
    const result = await startAutonomousSourcingPersonaCycle(
      { briefs: brief, doors },
      startCommand,
      { rolePersonasEnabled: false },
    );
    expect(result).toEqual({ outcome: "feature_disabled" });
    expect(
      brief.source.loadAutonomousSourcingBriefInputs,
    ).not.toHaveBeenCalled();
    expect(
      brief.store.saveAutonomousSourcingBriefSnapshot,
    ).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("refuses a request that is not valid before it reads anything", async () => {
    for (const bad of [
      { ...startCommand, roleId: "not-a-uuid" },
      { ...startCommand, requestKey: "nope" },
      { ...startCommand, correlationId: "nope" },
      { ...startCommand, trigger: "nightly" as never },
      { ...startCommand, trigger: "manual" as const },
      { ...startCommand, requestedByMemberId: memberId },
      {
        ...startCommand,
        requestedByMemberId: "not-a-uuid",
        trigger: "manual" as const,
      },
    ]) {
      const brief = briefs();
      const { open, doors } = openDoor({ cycleId, outcome: "opened" });
      expect(
        await startAutonomousSourcingPersonaCycle(
          { briefs: brief, doors },
          bad,
          { rolePersonasEnabled: true },
        ),
      ).toEqual({ outcome: "invalid_request" });
      expect(
        brief.source.loadAutonomousSourcingBriefInputs,
      ).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    }
  });

  it("snapshots the brief and opens the round on it", async () => {
    const brief = briefs();
    const { open, doors } = openDoor({ cycleId, outcome: "opened" });
    const result = await startAutonomousSourcingPersonaCycle(
      { briefs: brief, doors },
      { ...startCommand, requestedByMemberId: memberId, trigger: "manual" },
      { rolePersonasEnabled: true },
    );
    expect(result).toEqual({ cycleId, outcome: "opened" });
    expect(open).toHaveBeenCalledWith({
      briefId,
      correlationId,
      requestKey,
      requestedByMemberId: memberId,
      roleId,
      trigger: "manual",
    });
  });

  it("passes a replay through with the round it opened", async () => {
    const { doors } = openDoor({ cycleId, outcome: "replayed" });
    expect(
      await startAutonomousSourcingPersonaCycle(
        { briefs: briefs(), doors },
        startCommand,
        { rolePersonasEnabled: true },
      ),
    ).toEqual({ cycleId, outcome: "replayed" });
  });

  it("names the missing parts of a brief that is not ready and opens nothing", async () => {
    const brief = briefs({ inputs: notReadyVector!.inputs });
    const { open, doors } = openDoor({ cycleId, outcome: "opened" });
    const result = await startAutonomousSourcingPersonaCycle(
      { briefs: brief, doors },
      startCommand,
      { rolePersonasEnabled: true },
    );
    expect(result).toMatchObject({ outcome: "not_ready" });
    expect(
      (result as { missing: readonly string[] }).missing.length,
    ).toBeGreaterThan(0);
    expect(
      brief.store.saveAutonomousSourcingBriefSnapshot,
    ).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("answers a Role that is not found", async () => {
    const { open, doors } = openDoor({ cycleId, outcome: "opened" });
    expect(
      await startAutonomousSourcingPersonaCycle(
        { briefs: briefs({ inputs: null }), doors },
        startCommand,
        { rolePersonasEnabled: true },
      ),
    ).toEqual({ outcome: "role_not_found" });
    expect(open).not.toHaveBeenCalled();
  });

  it("takes the snapshot again once when the brief went stale between the snapshot and the open", async () => {
    const brief = briefs();
    const { open, doors } = openDoor(
      { outcome: "brief_stale" },
      { cycleId, outcome: "opened" },
    );
    expect(
      await startAutonomousSourcingPersonaCycle(
        { briefs: brief, doors },
        startCommand,
        { rolePersonasEnabled: true },
      ),
    ).toEqual({ cycleId, outcome: "opened" });
    expect(
      brief.store.saveAutonomousSourcingBriefSnapshot,
    ).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("answers brief_stale after a second stale open", async () => {
    const brief = briefs();
    const { open, doors } = openDoor({ outcome: "brief_stale" });
    expect(
      await startAutonomousSourcingPersonaCycle(
        { briefs: brief, doors },
        startCommand,
        { rolePersonasEnabled: true },
      ),
    ).toEqual({ outcome: "brief_stale" });
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("answers brief_stale when the sources change under two snapshots and opens nothing", async () => {
    const brief = briefs({ save: [{ outcome: "sources_changed" }] });
    const { open, doors } = openDoor({ cycleId, outcome: "opened" });
    expect(
      await startAutonomousSourcingPersonaCycle(
        { briefs: brief, doors },
        startCommand,
        { rolePersonasEnabled: true },
      ),
    ).toEqual({ outcome: "brief_stale" });
    expect(
      brief.store.saveAutonomousSourcingBriefSnapshot,
    ).toHaveBeenCalledTimes(2);
    expect(open).not.toHaveBeenCalled();
  });

  it("recovers when the sources change under one snapshot only", async () => {
    const brief = briefs({
      save: [
        { outcome: "sources_changed" },
        { briefId, fingerprint: "f".repeat(64), outcome: "existing" },
      ],
    });
    const { doors } = openDoor({ cycleId, outcome: "opened" });
    expect(
      await startAutonomousSourcingPersonaCycle(
        { briefs: brief, doors },
        startCommand,
        { rolePersonasEnabled: true },
      ),
    ).toEqual({ cycleId, outcome: "opened" });
  });

  it("throws when the snapshot store refuses a brief the source built", async () => {
    for (const outcome of ["fingerprint_conflict", "invalid_request"]) {
      const { open, doors } = openDoor({ cycleId, outcome: "opened" });
      await expect(
        startAutonomousSourcingPersonaCycle(
          { briefs: briefs({ save: [{ outcome }] }), doors },
          startCommand,
          { rolePersonasEnabled: true },
        ),
      ).rejects.toThrow("autonomous_sourcing_persona_cycle_brief_refused");
      expect(open).not.toHaveBeenCalled();
    }
  });

  it("passes every other outcome of the open door through", async () => {
    for (const outcome of autonomousSourcingPersonaCycleOpenOutcomes) {
      if (
        outcome === "opened" ||
        outcome === "replayed" ||
        outcome === "brief_stale"
      ) {
        continue;
      }
      const { doors } = openDoor({ outcome });
      expect(
        await startAutonomousSourcingPersonaCycle(
          { briefs: briefs(), doors },
          startCommand,
          { rolePersonasEnabled: true },
        ),
      ).toEqual({ outcome });
    }
  });
});

// ---------------------------------------------------------------------------
// The doors the shared steps take
// ---------------------------------------------------------------------------

function fakeCycleDoors() {
  return {
    beginAutonomousSourcingTargetLookup: vi.fn(async () => ({
      lookupId: id(20),
      outcome: "admitted" as const,
    })),
    claimAutonomousSourcingPersonaCycle: vi.fn(async () => ({
      claimToken,
      companyId: id(8),
      cycleId,
      leaseExpiresAt: leaseEnd,
      outcome: "claimed" as const,
      pendingLookups: [],
      roleId: id(7),
    })),
    claimAutonomousSourcingPersonaCycleStageLookups: vi.fn(async () => ({
      claimToken,
      leaseExpiresAt: leaseEnd,
      outcome: "claimed" as const,
      pending: [],
    })),
    admitAutonomousSourcingStageCrustCall: vi.fn(async () => ({
      nextEligibleAt: null,
      outcome: "admitted" as const,
    })),
    beginAutonomousSourcingStageLookup: vi.fn(async () => ({
      outcome: "not_found" as const,
    })),
    failAutonomousSourcingCycle: vi.fn(async () => ({
      outcome: "failed" as const,
    })),
    recordAutonomousSourcingStageLookup: vi.fn(async () => ({
      outcome: "recorded" as const,
    })),
    recordAutonomousSourcingTargetLookup: vi.fn(async () => ({
      outcome: "recorded" as const,
    })),
    releaseAutonomousSourcingCycle: vi.fn(async () => ({
      outcome: "released" as const,
    })),
    moveAutonomousSourcingPersonaCycleStage: vi.fn(
      async (): Promise<MoveAutonomousSourcingPersonaCycleStagePortResult> => ({
        notReachedCount: 0,
        outcome: "moved",
        status: "searching",
      }),
    ),
    finalizeAutonomousSourcingPersonaCycle: vi.fn(
      async (): Promise<FinalizeAutonomousSourcingPersonaCyclePortResult> => ({
        counts: counts(),
        outcome: "completed",
      }),
    ),
    deadLetterAutonomousSourcingPersonaCycle: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    loadAutonomousSourcingPersonaCycleWriter: vi.fn(
      async (): Promise<LoadAutonomousSourcingPersonaCycleWriterPortResult> => ({
        activePersonaCount: 2,
        failureReason: null,
        outcome: "loaded",
        runId: null,
        state: "none",
      }),
    ),
  };
}

function counts(): AutonomousSourcingPersonaCycleCounts {
  return {
    dropped: {
      duplicate: 0,
      education: 0,
      employer: 1,
      excludedEmployer: 0,
      experience: 0,
      identityConflict: 0,
      location: 0,
      pastEmployer: 0,
      pipeline: 0,
      quarantined: 0,
      redactedProfile: 0,
      suppressed: 0,
      tenure: 0,
      title: 2,
    },
    personaRun: null,
    personasUsed: 2,
    profilesFound: 9,
    searchesNotSent: 1,
    searchesPlanned: 4,
    searchesSent: 3,
    searchesSkipped: 0,
    stored: 6,
  };
}

describe("the doors the shared steps take", () => {
  it("routes the target step's claim to the persona claim and every other door to the old door", async () => {
    const port = fakeCycleDoors();
    const doors = autonomousSourcingPersonaCycleTargetDoors(port);
    await doors.claimAutonomousSourcingCycle(cycleId);
    expect(port.claimAutonomousSourcingPersonaCycle).toHaveBeenCalledWith(
      cycleId,
    );
    const begin = {
      claimToken,
      cycleId,
      skipReason: null,
      targetCompanyId: id(30),
    };
    await doors.beginAutonomousSourcingTargetLookup(begin);
    expect(port.beginAutonomousSourcingTargetLookup).toHaveBeenCalledWith(
      begin,
    );
    const release = { claimToken, cycleId };
    await doors.releaseAutonomousSourcingCycle(release);
    expect(port.releaseAutonomousSourcingCycle).toHaveBeenCalledWith(release);
    const fail = {
      claimToken,
      cycleId,
      errorCode: "provider_credits_exhausted" as const,
    };
    await doors.failAutonomousSourcingCycle(fail);
    expect(port.failAutonomousSourcingCycle).toHaveBeenCalledWith(fail);
    expect(Object.keys(doors).sort()).toEqual([
      "beginAutonomousSourcingTargetLookup",
      "claimAutonomousSourcingCycle",
      "failAutonomousSourcingCycle",
      "recordAutonomousSourcingTargetLookup",
      "releaseAutonomousSourcingCycle",
    ]);
  });

  it("routes the stage step's claim to the persona stage claim and every other door to the old door", async () => {
    const port = fakeCycleDoors();
    const doors = autonomousSourcingPersonaCycleStageDoors(port);
    await doors.claimAutonomousSourcingStageLookups(cycleId, "employers");
    expect(
      port.claimAutonomousSourcingPersonaCycleStageLookups,
    ).toHaveBeenCalledWith(cycleId, "employers");
    await doors.beginAutonomousSourcingStageLookup({
      claimToken,
      cycleId,
      kind: "exa_company",
      providerCompanyId: "prov-1",
    });
    expect(port.beginAutonomousSourcingStageLookup).toHaveBeenCalledTimes(1);
    await doors.releaseAutonomousSourcingCycle({ claimToken, cycleId });
    expect(port.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    expect(Object.keys(doors).sort()).toEqual([
      "admitAutonomousSourcingStageCrustCall",
      "beginAutonomousSourcingStageLookup",
      "claimAutonomousSourcingStageLookups",
      "recordAutonomousSourcingStageLookup",
      "releaseAutonomousSourcingCycle",
    ]);
  });
});

// ---------------------------------------------------------------------------
// The writer and the upkeep
// ---------------------------------------------------------------------------

describe("checkAutonomousSourcingPersonaCycleWriter", () => {
  it("reads every state of the writer", async () => {
    for (const state of ["none", "writing", "completed", "failed"] as const) {
      const port = fakeCycleDoors();
      port.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue({
        activePersonaCount: 3,
        failureReason: state === "failed" ? "output_invalid" : null,
        outcome: "loaded",
        runId: state === "none" ? null : id(70),
        state,
      });
      expect(
        await checkAutonomousSourcingPersonaCycleWriter(port, { cycleId }),
      ).toEqual({
        activePersonaCount: 3,
        failureReason: state === "failed" ? "output_invalid" : null,
        outcome: state,
      });
    }
  });

  it("refuses a bad id before the door and answers not_found for a cycle it does not know", async () => {
    const port = fakeCycleDoors();
    expect(
      await checkAutonomousSourcingPersonaCycleWriter(port, {
        cycleId: "nope",
      }),
    ).toEqual({ outcome: "not_found" });
    expect(
      port.loadAutonomousSourcingPersonaCycleWriter,
    ).not.toHaveBeenCalled();
    port.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue({
      outcome: "not_found",
    });
    expect(
      await checkAutonomousSourcingPersonaCycleWriter(port, { cycleId }),
    ).toEqual({ outcome: "not_found" });
    port.loadAutonomousSourcingPersonaCycleWriter.mockResolvedValue({
      outcome: "invalid_request",
    });
    await expect(
      checkAutonomousSourcingPersonaCycleWriter(port, { cycleId }),
    ).rejects.toThrow("autonomous_sourcing_persona_plan_invalid");
  });
});

describe("autonomousSourcingPersonaCycleWriterStop", () => {
  it("names a hard stop for the switch, the Role and the caps", () => {
    for (const reason of [
      "not_enabled",
      "role_inactive",
      "cycle_cap_reached",
      "monthly_cap_reached",
    ] as const) {
      expect(autonomousSourcingPersonaCycleWriterStop(reason)).toEqual({
        hard: true,
        stopReason: reason,
      });
    }
  });

  it("names a soft stop for an unavailable prompt and for every other failure", () => {
    expect(
      autonomousSourcingPersonaCycleWriterStop("prompt_unavailable"),
    ).toEqual({ hard: false, stopReason: "persona_prompt_unavailable" });
    for (const reason of [
      "output_invalid",
      "completion_refused",
      "workflow_retries_exhausted",
      "provider_unavailable",
      "provider_rate_limited",
      "cycle_ended",
      "attempt_interrupted",
    ] as const) {
      expect(autonomousSourcingPersonaCycleWriterStop(reason)).toEqual({
        hard: false,
        stopReason: "persona_agent_unavailable",
      });
    }
  });

  it("names no stop for a run that did not fail", () => {
    expect(autonomousSourcingPersonaCycleWriterStop(null)).toBeNull();
  });
});

describe("autonomousSourcingPersonaCycleUpkeepNext", () => {
  const found = {
    counts: { exhausted: 0, flagged: 0, retired: 0 },
    decision: "reuse",
    personaRunId: null,
    reasons: [],
    runOutcome: null,
    upkeepId: id(40),
  } as const;

  it("plans at once for reused personas", () => {
    expect(
      autonomousSourcingPersonaCycleUpkeepNext({ ...found, outcome: "reused" }),
    ).toEqual({ next: "plan" });
  });

  it("waits for the writer when it was requested or already busy", () => {
    const write = {
      ...found,
      decision: "write",
      reasons: ["first"],
    } as const;
    expect(
      autonomousSourcingPersonaCycleUpkeepNext({
        ...write,
        outcome: "writing_requested",
        personaRunId: id(70),
        runOutcome: "queued",
      }),
    ).toEqual({ next: "wait_for_writer" });
    expect(
      autonomousSourcingPersonaCycleUpkeepNext({
        ...write,
        outcome: "writer_busy",
        runOutcome: "run_open",
      }),
    ).toEqual({ next: "wait_for_writer" });
  });

  it("reads the decision of a replay", () => {
    expect(
      autonomousSourcingPersonaCycleUpkeepNext({
        ...found,
        outcome: "replayed",
      }),
    ).toEqual({ next: "plan" });
    expect(
      autonomousSourcingPersonaCycleUpkeepNext({
        ...found,
        decision: "write",
        outcome: "replayed",
        reasons: ["first"],
        runOutcome: "replayed",
      }),
    ).toEqual({ next: "wait_for_writer" });
  });

  it("maps every refusal and throws for a malformed request", () => {
    const next = (outcome: string) =>
      autonomousSourcingPersonaCycleUpkeepNext({
        outcome,
      } as RunAutonomousSourcingRolePersonaUpkeepResult);
    expect(next("already_planned")).toEqual({ next: "plan" });
    expect(next("not_enabled")).toEqual({
      next: "stop",
      stopReason: "not_enabled",
    });
    expect(next("not_role_personas")).toEqual({
      next: "stop",
      stopReason: "not_enabled",
    });
    expect(next("role_inactive")).toEqual({
      next: "stop",
      stopReason: "role_inactive",
    });
    expect(next("cycle_ended")).toEqual({ next: "ended" });
    expect(next("not_found")).toEqual({ next: "ended" });
    expect(() => next("invalid_request")).toThrow(
      "autonomous_sourcing_persona_upkeep_invalid",
    );
  });
});

// ---------------------------------------------------------------------------
// The plan step
// ---------------------------------------------------------------------------

function planPort(
  save: SaveAutonomousSourcingPersonaSearchPlanResult,
): AutonomousSourcingPersonaSearchPlanPort & {
  save: ReturnType<typeof vi.fn>;
} {
  const saveMock = vi.fn(async () => save);
  return {
    loadAutonomousSourcingPersonaSearchPlanInputs: vi.fn(async () => ({
      inputs: {
        cycleId,
        exhaustedFingerprints: [],
        headroom: { cycleMicroUsd: 1_000_000, monthMicroUsd: 1_000_000 },
        limits: {
          marketSearchesPerPersona: 1,
          marketSpendShareMaxPercent: 50,
          searchesMax: 10,
        },
        numResults: 50,
        personas: [],
        reserveMicroUsd: 17_000,
        roleId: id(7),
      },
      outcome: "loaded" as const,
    })),
    save: saveMock,
    saveAutonomousSourcingPersonaSearchPlan: saveMock,
  };
}

const planSummary = (
  overrides: Partial<{
    plannedCount: number;
    notSentCount: number;
    stopReason:
      "search_limit" | "cycle_cap_reached" | "monthly_cap_reached" | null;
    exhaustedPersonaIds: string[];
  }> = {},
) => ({
  exhaustedPersonaIds: [],
  notSentCount: 0,
  plannedCount: 4,
  stopReason: null,
  ...overrides,
});

describe("planAutonomousSourcingPersonaCycleStep", () => {
  const plan = (
    port: ReturnType<typeof fakeCycleDoors>,
    save: SaveAutonomousSourcingPersonaSearchPlanResult,
  ) =>
    planAutonomousSourcingPersonaCycleStep(
      {
        doors: port,
        mentionsProtectedAttribute: () => false,
        plan: planPort(save),
      },
      { correlationId, cycleId },
    );

  it("plans under the claim, moves the round to searching and releases", async () => {
    const port = fakeCycleDoors();
    const result = await plan(port, {
      outcome: "planned",
      summary: planSummary({ exhaustedPersonaIds: [id(80)], notSentCount: 1 }),
    });
    expect(result).toEqual({
      exhaustedPersonaCount: 1,
      notSentCount: 1,
      outcome: "planned",
      plannedCount: 4,
      retryAt: null,
      stopReason: null,
    });
    expect(port.moveAutonomousSourcingPersonaCycleStage).toHaveBeenCalledWith({
      claimToken,
      cycleId,
      toStatus: "searching",
    });
    expect(port.releaseAutonomousSourcingCycle).toHaveBeenCalledWith({
      claimToken,
      cycleId,
    });
    expect(JSON.stringify(result)).not.toContain(claimToken);
  });

  it("does not move a round whose plan holds no search", async () => {
    const port = fakeCycleDoors();
    const result = await plan(port, {
      outcome: "planned",
      summary: planSummary({
        plannedCount: 0,
        stopReason: "monthly_cap_reached",
      }),
    });
    expect(result).toMatchObject({
      outcome: "nothing_planned",
      plannedCount: 0,
      stopReason: "monthly_cap_reached",
    });
    expect(port.moveAutonomousSourcingPersonaCycleStage).not.toHaveBeenCalled();
    expect(port.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
  });

  it("keeps a cap as the stop and drops the plan's own search limit", async () => {
    expect(
      await plan(fakeCycleDoors(), {
        outcome: "planned",
        summary: planSummary({ stopReason: "cycle_cap_reached" }),
      }),
    ).toMatchObject({ stopReason: "cycle_cap_reached" });
    expect(
      await plan(fakeCycleDoors(), {
        outcome: "planned",
        summary: planSummary({ stopReason: "search_limit" }),
      }),
    ).toMatchObject({ outcome: "planned", stopReason: null });
  });

  it("answers a replayed plan and finds the round already searching", async () => {
    const port = fakeCycleDoors();
    port.moveAutonomousSourcingPersonaCycleStage.mockResolvedValue({
      notReachedCount: 0,
      outcome: "unchanged",
      status: "searching",
    });
    expect(
      await plan(port, { outcome: "replayed", summary: planSummary() }),
    ).toMatchObject({ outcome: "planned", plannedCount: 4 });
  });

  it("releases the claim and throws after a plan the database refuses twice", async () => {
    const port = fakeCycleDoors();
    await expect(
      plan(port, { outcome: "refused", refusalCode: "cycle_cap" }),
    ).rejects.toThrow("autonomous_sourcing_persona_plan_refused");
    expect(port.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    expect(port.moveAutonomousSourcingPersonaCycleStage).not.toHaveBeenCalled();
  });

  it("returns a busy claim with its lease end and calls nothing else", async () => {
    const port = fakeCycleDoors();
    port.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
      outcome: "busy",
      retryAt: leaseEnd,
    } as never);
    const plans = planPort({ outcome: "planned", summary: planSummary() });
    expect(
      await planAutonomousSourcingPersonaCycleStep(
        {
          doors: port,
          mentionsProtectedAttribute: () => false,
          plan: plans,
        },
        { correlationId, cycleId },
      ),
    ).toMatchObject({ outcome: "busy", retryAt: leaseEnd });
    expect(
      plans.loadAutonomousSourcingPersonaSearchPlanInputs,
    ).not.toHaveBeenCalled();
    expect(port.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("returns a stale or missing round from the claim without a plan", async () => {
    for (const outcome of ["stale", "not_found"] as const) {
      const port = fakeCycleDoors();
      port.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
        outcome,
      } as never);
      expect(
        await plan(port, { outcome: "planned", summary: planSummary() }),
      ).toMatchObject({ outcome });
    }
  });

  it("reports a stale move and a release that found the claim gone", async () => {
    const port = fakeCycleDoors();
    port.moveAutonomousSourcingPersonaCycleStage.mockResolvedValue({
      outcome: "stale",
    });
    expect(
      await plan(port, { outcome: "planned", summary: planSummary() }),
    ).toMatchObject({ outcome: "stale" });
    const lost = fakeCycleDoors();
    lost.releaseAutonomousSourcingCycle.mockResolvedValue({
      outcome: "stale",
    } as never);
    expect(
      await plan(lost, { outcome: "planned", summary: planSummary() }),
    ).toMatchObject({ outcome: "stale" });
  });
});

// ---------------------------------------------------------------------------
// The search round
// ---------------------------------------------------------------------------

type SearchDoors = ReturnType<typeof fakeCycleDoors> &
  AutonomousSourcingPersonaSearchWorkerPort & {
    claimAutonomousSourcingPersonaSearch: ReturnType<typeof vi.fn>;
  };

function searchDoors(
  port: ReturnType<typeof fakeCycleDoors>,
  claim: Awaited<
    ReturnType<
      AutonomousSourcingPersonaSearchWorkerPort["claimAutonomousSourcingPersonaSearch"]
    >
  > = { outcome: "done" },
): SearchDoors {
  return {
    ...port,
    claimAutonomousSourcingPersonaSearch: vi.fn(async () => claim),
    markAutonomousSourcingPersonaSearchDispatched: vi.fn(),
    persistAutonomousSourcingPersonaResults: vi.fn(),
    settleAutonomousSourcingPersonaSearch: vi.fn(),
  };
}

const gate = {
  admitExaRequest: vi.fn(),
  ensureGlobalProviderConnectionId: vi.fn(async () => id(90)),
  recordExaRateCooldown: vi.fn(),
};
const search = { provider: "exa" as const, search: vi.fn() };

describe("runAutonomousSourcingPersonaCycleSearchRound", () => {
  it("claims, runs the search step and releases, answering counts only", async () => {
    const doors = searchDoors(fakeCycleDoors());
    const result = await runAutonomousSourcingPersonaCycleSearchRound(
      { doors, gate, rolePersonasEnabled: true, search },
      { cycleId },
    );
    expect(result).toEqual({
      duplicates: 0,
      outcome: "searches_done",
      retryAt: null,
      searched: 0,
      stopReason: null,
      stored: 0,
      suppressed: 0,
    });
    expect(doors.claimAutonomousSourcingPersonaCycle).toHaveBeenCalledWith(
      cycleId,
    );
    expect(doors.claimAutonomousSourcingPersonaSearch).toHaveBeenCalledWith(
      cycleId,
    );
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledWith({
      claimToken,
      cycleId,
    });
    expect(JSON.stringify(result)).not.toContain(claimToken);
  });

  it("passes the search step's stop through and releases", async () => {
    const doors = searchDoors(fakeCycleDoors(), {
      outcome: "monthly_cap_reached",
    });
    expect(
      await runAutonomousSourcingPersonaCycleSearchRound(
        { doors, gate, rolePersonasEnabled: true, search },
        { cycleId },
      ),
    ).toMatchObject({
      outcome: "searches_done",
      stopReason: "monthly_cap_reached",
    });
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
  });

  it("answers waiting when a normal search is active and releases", async () => {
    const doors = searchDoors(fakeCycleDoors(), { outcome: "waiting" });
    expect(
      await runAutonomousSourcingPersonaCycleSearchRound(
        { doors, gate, rolePersonasEnabled: true, search },
        { cycleId },
      ),
    ).toMatchObject({ outcome: "searches_waiting" });
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
  });

  it("runs no search for a gate that is off, but still claims nothing the step would use", async () => {
    const doors = searchDoors(fakeCycleDoors());
    expect(
      await runAutonomousSourcingPersonaCycleSearchRound(
        { doors, gate, rolePersonasEnabled: false, search },
        { cycleId },
      ),
    ).toMatchObject({ outcome: "searches_done", stopReason: "not_enabled" });
    expect(doors.claimAutonomousSourcingPersonaSearch).not.toHaveBeenCalled();
  });

  it("returns a busy claim and a stale or missing round without running the step", async () => {
    const busy = searchDoors(fakeCycleDoors());
    busy.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
      outcome: "busy",
      retryAt: leaseEnd,
    } as never);
    expect(
      await runAutonomousSourcingPersonaCycleSearchRound(
        { doors: busy, gate, rolePersonasEnabled: true, search },
        { cycleId },
      ),
    ).toMatchObject({ outcome: "busy", retryAt: leaseEnd });
    expect(busy.claimAutonomousSourcingPersonaSearch).not.toHaveBeenCalled();
    for (const outcome of ["stale", "not_found"] as const) {
      const doors = searchDoors(fakeCycleDoors());
      doors.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
        outcome,
      } as never);
      expect(
        await runAutonomousSourcingPersonaCycleSearchRound(
          { doors, gate, rolePersonasEnabled: true, search },
          { cycleId },
        ),
      ).toMatchObject({ outcome });
    }
  });

  it("reports a round whose claim was lost before the release as stale", async () => {
    const doors = searchDoors(fakeCycleDoors());
    doors.releaseAutonomousSourcingCycle.mockResolvedValue({
      outcome: "stale",
    } as never);
    expect(
      await runAutonomousSourcingPersonaCycleSearchRound(
        { doors, gate, rolePersonasEnabled: true, search },
        { cycleId },
      ),
    ).toMatchObject({ outcome: "stale" });
  });

  it("releases the claim when the step throws, so the retry settles the search at once", async () => {
    const doors = searchDoors(fakeCycleDoors());
    doors.claimAutonomousSourcingPersonaSearch.mockRejectedValue(
      new Error("database_unavailable"),
    );
    await expect(
      runAutonomousSourcingPersonaCycleSearchRound(
        { doors, gate, rolePersonasEnabled: true, search },
        { cycleId },
      ),
    ).rejects.toThrow("database_unavailable");
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
    doors.releaseAutonomousSourcingCycle.mockRejectedValue(
      new Error("release_failed"),
    );
    await expect(
      runAutonomousSourcingPersonaCycleSearchRound(
        { doors, gate, rolePersonasEnabled: true, search },
        { cycleId },
      ),
    ).rejects.toThrow("database_unavailable");
  });
});

// ---------------------------------------------------------------------------
// The hand-over, the close and the dead letter
// ---------------------------------------------------------------------------

describe("handOverAutonomousSourcingPersonaCycleToJudging", () => {
  it("claims, moves the round to judging and releases", async () => {
    const port = fakeCycleDoors();
    port.moveAutonomousSourcingPersonaCycleStage.mockResolvedValue({
      notReachedCount: 3,
      outcome: "moved",
      status: "judging",
    });
    expect(
      await handOverAutonomousSourcingPersonaCycleToJudging(port, { cycleId }),
    ).toEqual({ notReachedCount: 3, outcome: "handed_over" });
    expect(port.moveAutonomousSourcingPersonaCycleStage).toHaveBeenCalledWith({
      claimToken,
      cycleId,
      toStatus: "judging",
    });
    expect(port.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
  });

  it("answers a repeat as handed over", async () => {
    const port = fakeCycleDoors();
    port.moveAutonomousSourcingPersonaCycleStage.mockResolvedValue({
      notReachedCount: 0,
      outcome: "unchanged",
      status: "judging",
    });
    expect(
      await handOverAutonomousSourcingPersonaCycleToJudging(port, { cycleId }),
    ).toEqual({ notReachedCount: 0, outcome: "handed_over" });
  });

  it("returns busy, stale and not found, and throws for a move the database refuses", async () => {
    const busy = fakeCycleDoors();
    busy.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
      outcome: "busy",
      retryAt: leaseEnd,
    } as never);
    expect(
      await handOverAutonomousSourcingPersonaCycleToJudging(busy, { cycleId }),
    ).toEqual({ outcome: "busy", retryAt: leaseEnd });
    for (const outcome of ["stale", "not_found"] as const) {
      const port = fakeCycleDoors();
      port.moveAutonomousSourcingPersonaCycleStage.mockResolvedValue({
        outcome,
      });
      expect(
        await handOverAutonomousSourcingPersonaCycleToJudging(port, {
          cycleId,
        }),
      ).toEqual({ outcome });
    }
    const refused = fakeCycleDoors();
    refused.moveAutonomousSourcingPersonaCycleStage.mockResolvedValue({
      outcome: "invalid_state",
    });
    await expect(
      handOverAutonomousSourcingPersonaCycleToJudging(refused, { cycleId }),
    ).rejects.toThrow("autonomous_sourcing_persona_cycle_hand_over_refused");
    expect(refused.releaseAutonomousSourcingCycle).toHaveBeenCalledTimes(1);
  });
});

describe("finalizeAutonomousSourcingPersonaCycleStep", () => {
  it("claims for the lease alone and closes the round with its stop reason", async () => {
    const port = fakeCycleDoors();
    const result = await finalizeAutonomousSourcingPersonaCycleStep(port, {
      cycleId,
      stopReason: "search_budget_exhausted",
    });
    expect(result).toEqual({ counts: counts(), outcome: "completed" });
    expect(port.claimAutonomousSourcingPersonaCycle).toHaveBeenCalledWith(
      cycleId,
      {
        refreshTargets: false,
      },
    );
    expect(port.finalizeAutonomousSourcingPersonaCycle).toHaveBeenCalledWith({
      claimToken,
      cycleId,
      stopReason: "search_budget_exhausted",
    });
  });

  it("answers a replay, busy, stale and not found", async () => {
    const replay = fakeCycleDoors();
    replay.finalizeAutonomousSourcingPersonaCycle.mockResolvedValue({
      counts: counts(),
      outcome: "replayed",
    });
    expect(
      await finalizeAutonomousSourcingPersonaCycleStep(replay, {
        cycleId,
        stopReason: null,
      }),
    ).toEqual({ counts: counts(), outcome: "replayed" });
    const busy = fakeCycleDoors();
    busy.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
      outcome: "busy",
      retryAt: leaseEnd,
    } as never);
    expect(
      await finalizeAutonomousSourcingPersonaCycleStep(busy, {
        cycleId,
        stopReason: null,
      }),
    ).toEqual({ outcome: "busy", retryAt: leaseEnd });
    expect(busy.finalizeAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    for (const outcome of ["stale", "not_found"] as const) {
      const port = fakeCycleDoors();
      port.claimAutonomousSourcingPersonaCycle.mockResolvedValue({
        outcome,
      } as never);
      expect(
        await finalizeAutonomousSourcingPersonaCycleStep(port, {
          cycleId,
          stopReason: null,
        }),
      ).toEqual({ outcome });
    }
    const lost = fakeCycleDoors();
    lost.finalizeAutonomousSourcingPersonaCycle.mockResolvedValue({
      outcome: "stale",
    });
    expect(
      await finalizeAutonomousSourcingPersonaCycleStep(lost, {
        cycleId,
        stopReason: null,
      }),
    ).toEqual({ outcome: "stale" });
  });

  it("throws when the database refuses the close of a claimed round", async () => {
    for (const outcome of ["invalid_state", "invalid_request"] as const) {
      const port = fakeCycleDoors();
      port.finalizeAutonomousSourcingPersonaCycle.mockResolvedValue({
        outcome,
      });
      await expect(
        finalizeAutonomousSourcingPersonaCycleStep(port, {
          cycleId,
          stopReason: null,
        }),
      ).rejects.toThrow("autonomous_sourcing_persona_cycle_finalize_refused");
    }
  });
});

describe("deadLetterAutonomousSourcingPersonaCycle", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: id(8),
    correlationId,
    outboxEventId: id(9),
    recordId: cycleId,
    roleId: id(7),
    schemaVersion: 1,
  };

  it("dead-letters the cycle named by the original envelope", async () => {
    expect(
      autonomousSourcingPersonaCycleRequestedEnvelopeSchema.safeParse(envelope)
        .success,
    ).toBe(true);
    const port = fakeCycleDoors();
    expect(
      await deadLetterAutonomousSourcingPersonaCycle(port, envelope),
    ).toEqual({ outcome: "dead_lettered" });
    expect(port.deadLetterAutonomousSourcingPersonaCycle).toHaveBeenCalledWith(
      cycleId,
    );
  });

  it("answers not_found for an envelope that does not parse and never guesses an id", async () => {
    const port = fakeCycleDoors();
    for (const bad of [
      null,
      {},
      { ...envelope, recordId: "nope" },
      { ...envelope, extra: "key" },
      { ...envelope, companyId: null },
    ]) {
      expect(await deadLetterAutonomousSourcingPersonaCycle(port, bad)).toEqual(
        {
          outcome: "not_found",
        },
      );
    }
    expect(
      port.deadLetterAutonomousSourcingPersonaCycle,
    ).not.toHaveBeenCalled();
  });
});

describe("loadAutonomousSourcingCyclePanel", () => {
  const actor = { actorAuthUserId: id(11), actorMemberId: id(12) };
  it("refuses a bad actor or Role before the door", async () => {
    const door = vi.fn();
    const port = { loadAutonomousSourcingCyclePanel: door };
    expect(
      await loadAutonomousSourcingCyclePanel(
        port,
        { actorAuthUserId: "nope", actorMemberId: id(12) },
        id(7),
      ),
    ).toEqual({ outcome: "actor_forbidden" });
    expect(await loadAutonomousSourcingCyclePanel(port, actor, "nope")).toEqual(
      {
        outcome: "role_not_found",
      },
    );
    expect(door).not.toHaveBeenCalled();
  });

  it("returns what the door answers for an active Member and a Role", async () => {
    const door = vi.fn(async () => ({
      outcome: "loaded" as const,
      panel: null,
    }));
    expect(
      await loadAutonomousSourcingCyclePanel(
        { loadAutonomousSourcingCyclePanel: door },
        actor,
        id(7),
      ),
    ).toEqual({ outcome: "loaded", panel: null });
    expect(door).toHaveBeenCalledWith(actor, id(7));
  });
});

describe("what a step carries", () => {
  it("holds identifiers, codes and counts only", async () => {
    const results = [
      await planAutonomousSourcingPersonaCycleStep(
        {
          doors: fakeCycleDoors(),
          mentionsProtectedAttribute: () => false,
          plan: planPort({ outcome: "planned", summary: planSummary() }),
        },
        { correlationId, cycleId },
      ),
      await runAutonomousSourcingPersonaCycleSearchRound(
        {
          doors: searchDoors(fakeCycleDoors()),
          gate,
          rolePersonasEnabled: true,
          search,
        },
        { cycleId },
      ),
      await handOverAutonomousSourcingPersonaCycleToJudging(fakeCycleDoors(), {
        cycleId,
      }),
      await finalizeAutonomousSourcingPersonaCycleStep(fakeCycleDoors(), {
        cycleId,
        stopReason: null,
      }),
      await checkAutonomousSourcingPersonaCycleWriter(fakeCycleDoors(), {
        cycleId,
      }),
    ];
    for (const result of results) {
      expect(findUnsafeEventValues(result)).toEqual([]);
      expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
      expect(JSON.stringify(result)).not.toContain(claimToken);
    }
  });
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  autonomousSourcingEnrolOutcomes,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingStartWaits,
  findPersonalDataMatches,
  findUnsafeEventValues,
  type AutonomousSourcingBriefInputs,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  autonomousSourcingEnrolmentCandidateLimit,
  autonomousSourcingEnrolmentLimit,
  autonomousSourcingFirstRoundLimit,
  enrolAutonomousSourcingRoles,
  loadAutonomousSourcingStartState,
  openAutonomousSourcingFirstRounds,
  startAutonomousSourcingRolePersonas,
  type AutonomousSourcingRoleStartPortState,
  type AutonomousSourcingRoleStartToOpen,
  type EnrolAutonomousSourcingRolePortResult,
  type OpenAutonomousSourcingPersonaCyclePortResult,
  type RecordAutonomousSourcingRoleStartAttemptPortResult,
} from "../src/index.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const correlationId = id(3);
const memberId = id(5);
const authUserId = id(6);

/** Read at runtime, as the brief's own tests read them: a static import across packages would cross the boundary. */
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
const ready = vectors.builds[0]!.inputs;
const notReadyVectors = [1, 3, 4, 6, 7, 11].map(
  (index) => vectors.builds[index]!,
);

function briefSource(
  inputsFor: (roleId: string) => AutonomousSourcingBriefInputs | null = () =>
    ready,
) {
  return {
    loadAutonomousSourcingBriefInputs: vi.fn(async (roleId: string) => {
      const inputs = inputsFor(roleId);
      return inputs === null
        ? { outcome: "role_not_found" as const }
        : { inputs: structuredClone(inputs), outcome: "loaded" as const };
    }),
  };
}

function enrolPort(
  candidates: readonly string[],
  answer: (
    roleId: string,
  ) =>
    | EnrolAutonomousSourcingRolePortResult
    | Promise<EnrolAutonomousSourcingRolePortResult> = () => ({
    buildId: id(900),
    outcome: "started",
    startId: id(901),
  }),
) {
  return {
    enrolAutonomousSourcingRole: vi.fn(
      async (command: { roleId: string; correlationId: string }) =>
        answer(command.roleId),
    ),
    listAutonomousSourcingRolesToEnrol: vi.fn(async () => candidates),
  };
}

const roleIds = (count: number) =>
  Array.from({ length: count }, (_, index) => id(1000 + index));

describe("enrolAutonomousSourcingRoles", () => {
  it("states its per-pass bounds", () => {
    expect(autonomousSourcingEnrolmentLimit).toBe(10);
    expect(autonomousSourcingEnrolmentCandidateLimit).toBe(100);
    expect(autonomousSourcingFirstRoundLimit).toBe(20);
  });

  it("asks for the candidate limit and stops at the starts limit when more candidates are ready", async () => {
    const starts = enrolPort(roleIds(12));
    const onFailure = vi.fn();
    const result = await enrolAutonomousSourcingRoles(
      { briefs: briefSource(), starts },
      { correlationId, onFailure },
    );
    expect(starts.listAutonomousSourcingRolesToEnrol).toHaveBeenCalledWith(100);
    expect(starts.enrolAutonomousSourcingRole).toHaveBeenCalledTimes(10);
    expect(result).toMatchObject({
      busy: 0,
      candidates: 12,
      failed: 0,
      refused: 0,
      skippedNotReady: 0,
      started: 10,
    });
    expect(starts.enrolAutonomousSourcingRole).toHaveBeenNthCalledWith(1, {
      correlationId,
      roleId: id(1000),
    });
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("keeps going past Roles that do not start until its limit is reached", async () => {
    const roles = roleIds(14);
    const starts = enrolPort(roles, (roleId) =>
      roles.indexOf(roleId) < 3
        ? { buildId: null, outcome: "busy", startId: null }
        : { buildId: id(900), outcome: "started", startId: id(901) },
    );
    const result = await enrolAutonomousSourcingRoles(
      { briefs: briefSource(), starts },
      { correlationId, onFailure: vi.fn() },
    );
    expect(starts.enrolAutonomousSourcingRole).toHaveBeenCalledTimes(13);
    expect(result).toMatchObject({ busy: 3, started: 10 });
  });

  it.each(notReadyVectors.map((entry) => [entry.expected.missing, entry]))(
    "skips a Role whose brief lacks %j and never calls the door",
    async (missing, entry) => {
      const starts = enrolPort([id(1000)]);
      const result = await enrolAutonomousSourcingRoles(
        { briefs: briefSource(() => entry.inputs), starts },
        { correlationId, onFailure: vi.fn() },
      );
      expect(starts.enrolAutonomousSourcingRole).not.toHaveBeenCalled();
      expect(result.skippedNotReady).toBe(1);
      expect(result.started).toBe(0);
      for (const part of missing as readonly string[]) {
        expect(
          result.notReadyParts[part as keyof typeof result.notReadyParts],
        ).toBe(1);
      }
    },
  );

  it("refuses a Role the brief cannot find without calling the door", async () => {
    const starts = enrolPort([id(1000)]);
    const result = await enrolAutonomousSourcingRoles(
      { briefs: briefSource(() => null), starts },
      { correlationId, onFailure: vi.fn() },
    );
    expect(starts.enrolAutonomousSourcingRole).not.toHaveBeenCalled();
    expect(result.refused).toBe(1);
  });

  it.each(
    autonomousSourcingEnrolOutcomes.filter(
      (outcome) => outcome !== "invalid_request",
    ),
  )("counts the door's answer %s", async (outcome) => {
    const starts = enrolPort([id(1000)], () => ({
      buildId: outcome === "started" ? id(900) : null,
      outcome,
      startId: outcome === "started" ? id(901) : null,
    }));
    const result = await enrolAutonomousSourcingRoles(
      { briefs: briefSource(), starts },
      { correlationId, onFailure: vi.fn() },
    );
    expect({
      busy: result.busy,
      failed: result.failed,
      refused: result.refused,
      started: result.started,
    }).toEqual({
      busy: outcome === "busy" ? 1 : 0,
      failed: 0,
      refused: outcome === "started" || outcome === "busy" ? 0 : 1,
      started: outcome === "started" ? 1 : 0,
    });
  });

  it("counts an invalid request from the door as a failure, since the ids came from the database", async () => {
    const onFailure = vi.fn();
    const result = await enrolAutonomousSourcingRoles(
      {
        briefs: briefSource(),
        starts: enrolPort([id(1000)], () => ({
          buildId: null,
          outcome: "invalid_request",
          startId: null,
        })),
      },
      { correlationId, onFailure },
    );
    expect(result.failed).toBe(1);
    expect(onFailure).toHaveBeenCalledWith({
      errorName: "AutonomousSourcingEnrolInvalid",
      roleId: id(1000),
    });
  });

  it("isolates a Role whose door throws and reports its id and error name only", async () => {
    const onFailure = vi.fn();
    const starts = enrolPort([id(1000), id(1001), id(1002)], (roleId) => {
      if (roleId === id(1000)) {
        throw new TypeError(
          "connection to a-secret-host failed for someone@example.test",
        );
      }
      return { buildId: id(900), outcome: "started", startId: id(901) };
    });
    const result = await enrolAutonomousSourcingRoles(
      { briefs: briefSource(), starts },
      { correlationId, onFailure },
    );
    expect(result).toMatchObject({ failed: 1, started: 2 });
    expect(starts.enrolAutonomousSourcingRole).toHaveBeenCalledTimes(3);
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith({
      errorName: "TypeError",
      roleId: id(1000),
    });
  });

  it("isolates a Role whose brief cannot be read", async () => {
    const onFailure = vi.fn();
    const source = {
      loadAutonomousSourcingBriefInputs: vi.fn(async (roleId: string) => {
        if (roleId === id(1000)) throw new RangeError("boom");
        return { inputs: structuredClone(ready), outcome: "loaded" as const };
      }),
    };
    const starts = enrolPort([id(1000), id(1001)]);
    const result = await enrolAutonomousSourcingRoles(
      { briefs: source, starts },
      { correlationId, onFailure },
    );
    expect(result).toMatchObject({ failed: 1, started: 1 });
    expect(onFailure).toHaveBeenCalledWith({
      errorName: "RangeError",
      roleId: id(1000),
    });
  });

  it("does nothing for no candidate", async () => {
    const starts = enrolPort([]);
    const result = await enrolAutonomousSourcingRoles(
      { briefs: briefSource(), starts },
      { correlationId, onFailure: vi.fn() },
    );
    expect(result).toMatchObject({ candidates: 0, started: 0 });
    expect(starts.enrolAutonomousSourcingRole).not.toHaveBeenCalled();
  });

  it("answers ids and counts only", async () => {
    const result = await enrolAutonomousSourcingRoles(
      { briefs: briefSource(), starts: enrolPort(roleIds(3)) },
      { correlationId, onFailure: vi.fn() },
    );
    expect(findUnsafeEventValues(result)).toEqual([]);
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The first round of a start
// ---------------------------------------------------------------------------

const briefId = id(60);
const cycleId = id(70);

function cycleStart(
  ...answers: OpenAutonomousSourcingPersonaCyclePortResult[]
) {
  const queue = [...answers];
  const open = vi.fn(
    async () => (queue.length > 1 ? queue.shift() : queue[0])!,
  );
  return {
    open,
    cycleStart: {
      briefs: {
        source: briefSource(),
        store: {
          saveAutonomousSourcingBriefSnapshot: vi.fn(
            async () =>
              ({
                briefId,
                fingerprint: "f".repeat(64),
                outcome: "saved",
              }) as never,
          ),
        },
      },
      doors: { openAutonomousSourcingPersonaCycle: open },
    },
  };
}

function startsPort(
  pending: readonly AutonomousSourcingRoleStartToOpen[],
  record: (command: {
    startId: string;
    attemptOutcome: string;
  }) => RecordAutonomousSourcingRoleStartAttemptPortResult = () => ({
    outcome: "recorded",
    status: "opened",
  }),
) {
  return {
    listAutonomousSourcingRoleStartsToOpen: vi.fn(async () => pending),
    recordAutonomousSourcingRoleStartAttempt: vi.fn(
      async (command: { startId: string; attemptOutcome: string }) =>
        record(command),
    ),
  };
}

const automaticStart = {
  roleId: id(1000),
  startId: id(2000),
  startKind: "automatic",
} as const;
const memberStart = {
  roleId: id(1001),
  startId: id(2001),
  startKind: "member",
} as const;

describe("openAutonomousSourcingFirstRounds", () => {
  it("opens each start with the trigger of its kind, the start's id as key and no Member", async () => {
    const { open, cycleStart: dependencies } = cycleStart({
      cycleId,
      outcome: "opened",
    });
    const starts = startsPort([automaticStart, memberStart]);
    const onFailure = vi.fn();
    const result = await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts },
      { correlationId, onFailure, rolePersonasEnabled: true },
    );
    expect(starts.listAutonomousSourcingRoleStartsToOpen).toHaveBeenCalledWith(
      20,
    );
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        briefId,
        requestKey: id(2000),
        requestedByMemberId: null,
        roleId: id(1000),
        trigger: "auto_start",
      }),
    );
    expect(open).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        requestKey: id(2001),
        requestedByMemberId: null,
        roleId: id(1001),
        trigger: "switch_on",
      }),
    );
    expect(result).toMatchObject({
      alreadySettled: 0,
      cancelled: 0,
      failed: 0,
      opened: 2,
      starts: 2,
      stoppedByGate: false,
      superseded: 0,
      waiting: 0,
    });
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("records an opened round with its cycle and a replayed one the same way", async () => {
    for (const outcome of ["opened", "replayed"] as const) {
      const { cycleStart: dependencies } = cycleStart({ cycleId, outcome });
      const starts = startsPort([automaticStart]);
      await openAutonomousSourcingFirstRounds(
        { cycleStart: dependencies, starts },
        { correlationId, onFailure: vi.fn(), rolePersonasEnabled: true },
      );
      expect(
        starts.recordAutonomousSourcingRoleStartAttempt,
      ).toHaveBeenCalledWith({
        attemptOutcome: outcome,
        correlationId,
        cycleId,
        missingParts: [],
        startId: id(2000),
      });
    }
  });

  it.each(
    autonomousSourcingPersonaCycleOpenOutcomes.filter(
      (outcome) =>
        outcome !== "opened" &&
        outcome !== "replayed" &&
        outcome !== "invalid_request",
    ),
  )("records the round's answer %s with no cycle", async (outcome) => {
    const { cycleStart: dependencies } = cycleStart({ outcome } as never);
    const starts = startsPort([automaticStart], () => ({
      outcome: "recorded",
      status: "pending",
    }));
    const result = await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts },
      { correlationId, onFailure: vi.fn(), rolePersonasEnabled: true },
    );
    expect(
      starts.recordAutonomousSourcingRoleStartAttempt,
    ).toHaveBeenCalledWith({
      attemptOutcome: outcome,
      correlationId,
      cycleId: null,
      missingParts: [],
      startId: id(2000),
    });
    expect(result.waiting).toBe(1);
  });

  it("records not_ready with the parts the brief lacks", async () => {
    const dependencies = cycleStart({ outcome: "brief_stale" }).cycleStart;
    dependencies.briefs.source = briefSource(() => notReadyVectors[5]!.inputs);
    const starts = startsPort([automaticStart], () => ({
      outcome: "recorded",
      status: "pending",
    }));
    await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts },
      { correlationId, onFailure: vi.fn(), rolePersonasEnabled: true },
    );
    expect(
      starts.recordAutonomousSourcingRoleStartAttempt,
    ).toHaveBeenCalledWith({
      attemptOutcome: "not_ready",
      correlationId,
      cycleId: null,
      missingParts: [
        "role_brain_not_approved",
        "company_brain_missing",
        "client_stage_unknown",
        "role_title_screened",
      ],
      startId: id(2000),
    });
    expect(
      dependencies.doors.openAutonomousSourcingPersonaCycle,
    ).not.toHaveBeenCalled();
  });

  it("counts a start by the state its record leaves it in", async () => {
    const answers = ["opened", "superseded", "cancelled", "pending"] as const;
    const pending = answers.map((_, index) => ({
      roleId: id(1100 + index),
      startId: id(2100 + index),
      startKind: "automatic" as const,
    }));
    const { cycleStart: dependencies } = cycleStart({
      cycleId,
      outcome: "opened",
    });
    const starts = startsPort(pending, (command) => ({
      outcome: "recorded",
      status:
        answers[
          pending.findIndex((entry) => entry.startId === command.startId)
        ]!,
    }));
    const result = await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts },
      { correlationId, onFailure: vi.fn(), rolePersonasEnabled: true },
    );
    expect(result).toMatchObject({
      cancelled: 1,
      opened: 1,
      starts: 4,
      superseded: 1,
      waiting: 1,
    });
  });

  it("stops without recording anything when the gate is off", async () => {
    const { open, cycleStart: dependencies } = cycleStart({
      cycleId,
      outcome: "opened",
    });
    const starts = startsPort([automaticStart, memberStart]);
    const result = await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts },
      { correlationId, onFailure: vi.fn(), rolePersonasEnabled: false },
    );
    expect(result.stoppedByGate).toBe(true);
    expect(result.starts).toBe(2);
    expect(open).not.toHaveBeenCalled();
    expect(
      starts.recordAutonomousSourcingRoleStartAttempt,
    ).not.toHaveBeenCalled();
  });

  it("counts a start the round refuses as invalid as a failure and goes on", async () => {
    const onFailure = vi.fn();
    const { cycleStart: dependencies } = cycleStart({
      cycleId,
      outcome: "opened",
    });
    const starts = startsPort([
      { ...automaticStart, startId: "not-a-uuid" },
      memberStart,
    ]);
    const result = await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts },
      { correlationId, onFailure, rolePersonasEnabled: true },
    );
    expect(result).toMatchObject({ failed: 1, opened: 1 });
    expect(onFailure).toHaveBeenCalledWith({
      errorName: "AutonomousSourcingFirstRoundInvalid",
      roleId: id(1000),
    });
  });

  it("counts a record the database refuses as a failure and a settled start as settled", async () => {
    const onFailure = vi.fn();
    const { cycleStart: dependencies } = cycleStart({
      cycleId,
      outcome: "opened",
    });
    const starts = startsPort([automaticStart, memberStart], (command) =>
      command.startId === automaticStart.startId
        ? { outcome: "not_found", status: null }
        : { outcome: "already_settled", status: "cancelled" },
    );
    const result = await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts },
      { correlationId, onFailure, rolePersonasEnabled: true },
    );
    expect(result).toMatchObject({ alreadySettled: 1, failed: 1, opened: 0 });
    expect(onFailure).toHaveBeenCalledWith({
      errorName: "AutonomousSourcingFirstRoundRecordRefused",
      roleId: id(1000),
    });
  });

  it("isolates a start whose door throws and reports its Role and error name only", async () => {
    const onFailure = vi.fn();
    const { cycleStart: dependencies } = cycleStart({
      cycleId,
      outcome: "opened",
    });
    const starts = startsPort([automaticStart, memberStart], (command) => {
      if (command.startId === automaticStart.startId) {
        throw new Error("a message with someone@example.test in it");
      }
      return { outcome: "recorded", status: "opened" };
    });
    const result = await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts },
      { correlationId, onFailure, rolePersonasEnabled: true },
    );
    expect(result).toMatchObject({ failed: 1, opened: 1 });
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith({
      errorName: "Error",
      roleId: id(1000),
    });
  });

  it("does nothing for no start and answers ids and counts only", async () => {
    const { open, cycleStart: dependencies } = cycleStart({
      cycleId,
      outcome: "opened",
    });
    const result = await openAutonomousSourcingFirstRounds(
      { cycleStart: dependencies, starts: startsPort([]) },
      { correlationId, onFailure: vi.fn(), rolePersonasEnabled: true },
    );
    expect(result).toMatchObject({ starts: 0, opened: 0 });
    expect(open).not.toHaveBeenCalled();
    expect(findUnsafeEventValues(result)).toEqual([]);
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The web
// ---------------------------------------------------------------------------

const startCommand = {
  actorAuthUserId: authUserId,
  actorMemberId: memberId,
  correlationId,
  expectedLockVersion: 0n,
  idempotencyKey: id(8),
  roleId: id(1000),
} as const;

describe("startAutonomousSourcingRolePersonas", () => {
  it("refuses with the gate off and calls nothing", async () => {
    const port = {
      startAutonomousSourcingRolePersonas: vi.fn(async () => ({
        lockVersion: 1n,
        outcome: "started" as const,
        startId: id(9),
        wasReplayed: false,
      })),
    };
    const result = await startAutonomousSourcingRolePersonas(
      port,
      startCommand,
      {
        rolePersonasEnabled: false,
      },
    );
    expect(result).toEqual({
      lockVersion: null,
      outcome: "feature_disabled",
      startId: null,
      wasReplayed: false,
    });
    expect(port.startAutonomousSourcingRolePersonas).not.toHaveBeenCalled();
  });

  it("refuses a request that is not valid before the database is reached", async () => {
    const port = { startAutonomousSourcingRolePersonas: vi.fn() };
    for (const [bad, outcome] of [
      [{ ...startCommand, actorMemberId: "no" }, "actor_forbidden"],
      [{ ...startCommand, actorAuthUserId: "no" }, "actor_forbidden"],
      [{ ...startCommand, roleId: "no" }, "invalid_request"],
      [{ ...startCommand, idempotencyKey: "no" }, "invalid_request"],
      [{ ...startCommand, correlationId: "no" }, "invalid_request"],
      [{ ...startCommand, expectedLockVersion: -1n }, "invalid_request"],
    ] as const) {
      const result = await startAutonomousSourcingRolePersonas(port, bad, {
        rolePersonasEnabled: true,
      });
      expect(result.outcome).toBe(outcome);
    }
    expect(port.startAutonomousSourcingRolePersonas).not.toHaveBeenCalled();
  });

  it("returns the door's answer for a valid request", async () => {
    const answer = {
      lockVersion: 1n,
      outcome: "started" as const,
      startId: id(9),
      wasReplayed: false,
    };
    const port = {
      startAutonomousSourcingRolePersonas: vi.fn(async () => answer),
    };
    const result = await startAutonomousSourcingRolePersonas(
      port,
      startCommand,
      {
        rolePersonasEnabled: true,
      },
    );
    expect(result).toEqual(answer);
    expect(port.startAutonomousSourcingRolePersonas).toHaveBeenCalledWith(
      startCommand,
    );
    expect(
      findUnsafeEventValues({
        ...result,
        lockVersion: String(result.lockVersion),
      }),
    ).toEqual([]);
  });
});

function portState(
  overrides: Partial<AutonomousSourcingRoleStartPortState> = {},
): AutonomousSourcingRoleStartPortState {
  return {
    enabled: true,
    openCycleId: null,
    pauseReason: null,
    personaMode: "role_personas",
    roleId: id(1000),
    roleTitle: "Head of Sales",
    running: true,
    start: null,
    waits: [],
    ...overrides,
  };
}

describe("loadAutonomousSourcingStartState", () => {
  const actor = { actorAuthUserId: authUserId, actorMemberId: memberId };

  it("refuses an actor or an id that is not valid before the database is reached", async () => {
    const port = { loadAutonomousSourcingStartState: vi.fn() };
    expect(
      await loadAutonomousSourcingStartState(
        port,
        { ...actor, actorMemberId: "no" },
        [id(1000)],
      ),
    ).toEqual({ outcome: "actor_forbidden" });
    expect(await loadAutonomousSourcingStartState(port, actor, ["no"])).toEqual(
      {
        outcome: "invalid_request",
      },
    );
    expect(
      await loadAutonomousSourcingStartState(port, actor, roleIds(501)),
    ).toEqual({ outcome: "invalid_request" });
    expect(port.loadAutonomousSourcingStartState).not.toHaveBeenCalled();
  });

  it("forwards the door's refusals", async () => {
    for (const outcome of ["actor_forbidden", "invalid_request"] as const) {
      const port = {
        loadAutonomousSourcingStartState: vi.fn(async () => ({ outcome })),
      };
      expect(
        await loadAutonomousSourcingStartState(port, actor, [id(1000)]),
      ).toEqual({ outcome });
    }
  });

  it("returns a state without the title, as the database gave it", async () => {
    const state = portState({
      start: {
        attemptCount: 0,
        buildId: id(900),
        buildStatus: "queued",
        createdAt: "2026-11-29T10:00:00.000Z",
        endReason: null,
        firstCycleId: null,
        kind: "automatic",
        lastAttemptedAt: null,
        lastMissingParts: [],
        lastOutcome: null,
        openedAt: null,
        startId: id(901),
        status: "pending",
      },
    });
    const port = {
      loadAutonomousSourcingStartState: vi.fn(async () => ({
        outcome: "loaded" as const,
        states: [state],
      })),
    };
    const result = await loadAutonomousSourcingStartState(port, actor, [
      id(1000),
    ]);
    expect(result.outcome).toBe("loaded");
    const expected = Object.fromEntries(
      Object.entries(state).filter(([key]) => key !== "roleTitle"),
    );
    expect(result).toEqual({ outcome: "loaded", states: [expected] });
    expect(JSON.stringify(result)).not.toContain("Head of Sales");
    expect(port.loadAutonomousSourcingStartState).toHaveBeenCalledWith(actor, [
      id(1000),
    ]);
    expect(findUnsafeEventValues(result)).toEqual([]);
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
  });

  it("adds the title screen to a Role the screen flags, in its place in the list, and says it is not running", async () => {
    const port = {
      loadAutonomousSourcingStartState: vi.fn(async () => ({
        outcome: "loaded" as const,
        states: [
          portState({
            roleTitle: "Young Sales Lead",
            running: true,
            waits: [
              "client_stage_unknown",
              "no_target_companies",
              "sourcing_search_active",
            ],
          }),
        ],
      })),
    };
    const result = await loadAutonomousSourcingStartState(port, actor, [
      id(1000),
    ]);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.states[0]!.waits).toEqual([
      "client_stage_unknown",
      "role_title_screened",
      "no_target_companies",
      "sourcing_search_active",
    ]);
    expect(result.states[0]!.running).toBe(false);
    expect(JSON.stringify(result)).not.toContain("Young");
    const waits = result.states[0]!.waits;
    expect(waits).toEqual(
      autonomousSourcingStartWaits.filter((wait) => waits.includes(wait)),
    );
  });

  it("flags a title the brief would cut to a flagged text and leaves a clean one alone", async () => {
    const port = {
      loadAutonomousSourcingStartState: vi.fn(async () => ({
        outcome: "loaded" as const,
        states: [
          portState({ roleId: id(1000), roleTitle: "  Young Sales Lead  " }),
          portState({ roleId: id(1001), roleTitle: "Head of Sales" }),
        ],
      })),
    };
    const result = await loadAutonomousSourcingStartState(port, actor, [
      id(1000),
      id(1001),
    ]);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.states.map((state) => state.waits)).toEqual([
      ["role_title_screened"],
      [],
    ]);
    expect(result.states.map((state) => state.running)).toEqual([false, true]);
  });
});

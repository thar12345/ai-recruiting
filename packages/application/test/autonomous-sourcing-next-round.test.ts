import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  autonomousSourcingPersonaCycleOpenOutcomes,
  findPersonalDataMatches,
  findUnsafeEventValues,
  type AutonomousSourcingBriefInputs,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  advanceAutonomousSourcingPersonaRole,
  advanceAutonomousSourcingPersonaRoles,
  autonomousSourcingPersonaAdvanceLimit,
  loadAutonomousSourcingRoleSummary,
  loadAutonomousSourcingWeekRule,
  pauseAutonomousSourcingByMember,
  requestAutonomousSourcingExtraRound,
  resumeAutonomousSourcingV2,
  updateRoleWeeklyApprovalTarget,
  type AutonomousSourcingNextRoundPort,
  type AutonomousSourcingPersonaAdvancePort,
  type AutonomousSourcingPersonaVisit,
  type AutonomousSourcingRoleNextRoundSummary,
  type OpenNextAutonomousSourcingPersonaCyclePortResult,
} from "../src/index.ts";

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
const correlationId = id(3);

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
const notReady = vectors.builds[1]!;

function briefs(
  inputsFor: (roleId: string) => AutonomousSourcingBriefInputs | null = () =>
    ready,
) {
  const source = {
    loadAutonomousSourcingBriefInputs: vi.fn(async (roleId: string) => {
      const inputs = inputsFor(roleId);
      return inputs === null
        ? { outcome: "role_not_found" as const }
        : { inputs: structuredClone(inputs), outcome: "loaded" as const };
    }),
  };
  const store = {
    saveAutonomousSourcingBriefSnapshot: vi.fn(async () => ({
      briefId: id(700),
      fingerprint: "a".repeat(64),
      outcome: "saved" as const,
    })),
  };
  return { source, store };
}

const visitOf = (
  outcome: AutonomousSourcingPersonaVisit["outcome"],
  rest: Partial<AutonomousSourcingPersonaVisit> = {},
): AutonomousSourcingPersonaVisit => ({
  hold: null,
  outcome,
  startTrigger: null,
  state: null,
  ...rest,
});

function personaPort(
  roleIds: readonly string[],
  visit: (
    roleId: string,
  ) =>
    | AutonomousSourcingPersonaVisit
    | Promise<AutonomousSourcingPersonaVisit> = () =>
    visitOf("ready", { startTrigger: "threshold", state: "starting" }),
  open: () => OpenNextAutonomousSourcingPersonaCyclePortResult = () => ({
    cycleId: id(800),
    outcome: "opened",
  }),
) {
  return {
    advanceAutonomousSourcingPersonaRole: vi.fn(
      async (command: { roleId: string; correlationId: string }) =>
        visit(command.roleId),
    ),
    listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => roleIds),
    openNextAutonomousSourcingPersonaCycle: vi.fn<
      AutonomousSourcingPersonaAdvancePort["openNextAutonomousSourcingPersonaCycle"]
    >(async () => open()),
  } satisfies AutonomousSourcingPersonaAdvancePort;
}

let keyCounter = 0;
const createRequestKey = () => id(1000 + (keyCounter += 1));

const memberCommand = {
  ...actor,
  correlationId,
  expectedLockVersion: 4,
  idempotencyKey: id(9),
  roleId: id(100),
};

function nextRoundPort() {
  return {
    loadAutonomousSourcingRoleSummary:
      vi.fn<
        AutonomousSourcingNextRoundPort["loadAutonomousSourcingRoleSummary"]
      >(),
    loadAutonomousSourcingWeekRule:
      vi.fn<
        AutonomousSourcingNextRoundPort["loadAutonomousSourcingWeekRule"]
      >(),
    pauseAutonomousSourcingByMember: vi.fn<
      AutonomousSourcingNextRoundPort["pauseAutonomousSourcingByMember"]
    >(async () => ({
      lockVersion: 5,
      outcome: "paused" as const,
      wasReplayed: false,
    })),
    requestAutonomousSourcingExtraRound: vi.fn(async () => ({
      lockVersion: 5,
      outcome: "requested" as const,
      wasReplayed: false,
    })),
    resumeAutonomousSourcingV2: vi.fn(async () => ({
      lifted: "member_paused" as const,
      lockVersion: 5,
      outcome: "resumed" as const,
      wasReplayed: false,
    })),
    updateRoleWeeklyApprovalTarget: vi.fn(async () => ({
      outcome: "updated" as const,
    })),
  } satisfies AutonomousSourcingNextRoundPort;
}

describe("a Member's commands", () => {
  it("refuses a malformed identity or request before any port call", async () => {
    const port = nextRoundPort();
    for (const call of [
      (command: typeof memberCommand) =>
        pauseAutonomousSourcingByMember(port, command),
      (command: typeof memberCommand) =>
        resumeAutonomousSourcingV2(port, command),
      (command: typeof memberCommand) =>
        requestAutonomousSourcingExtraRound(port, command),
    ]) {
      expect(
        (await call({ ...memberCommand, actorMemberId: "not-a-uuid" })).outcome,
      ).toBe("actor_forbidden");
      expect(
        (await call({ ...memberCommand, actorAuthUserId: "" })).outcome,
      ).toBe("actor_forbidden");
      for (const broken of [
        { roleId: "nope" },
        { idempotencyKey: "nope" },
        { correlationId: "nope" },
        { expectedLockVersion: -1 },
        { expectedLockVersion: 1.5 },
        { expectedLockVersion: Number.NaN },
      ]) {
        const result = await call({ ...memberCommand, ...broken });
        expect(result).toMatchObject({
          lockVersion: null,
          outcome: "invalid_request",
          wasReplayed: false,
        });
      }
    }
    expect(port.pauseAutonomousSourcingByMember).not.toHaveBeenCalled();
    expect(port.resumeAutonomousSourcingV2).not.toHaveBeenCalled();
    expect(port.requestAutonomousSourcingExtraRound).not.toHaveBeenCalled();
  });

  it("passes every answer of the doors through", async () => {
    const port = nextRoundPort();
    expect(await pauseAutonomousSourcingByMember(port, memberCommand)).toEqual({
      lockVersion: 5,
      outcome: "paused",
      wasReplayed: false,
    });
    expect(await resumeAutonomousSourcingV2(port, memberCommand)).toEqual({
      lifted: "member_paused",
      lockVersion: 5,
      outcome: "resumed",
      wasReplayed: false,
    });
    expect(
      await requestAutonomousSourcingExtraRound(port, memberCommand),
    ).toEqual({ lockVersion: 5, outcome: "requested", wasReplayed: false });
    expect(port.pauseAutonomousSourcingByMember).toHaveBeenCalledWith(
      memberCommand,
    );
    port.pauseAutonomousSourcingByMember.mockResolvedValueOnce({
      lockVersion: 5,
      outcome: "already_paused",
      wasReplayed: false,
    });
    expect(
      (await pauseAutonomousSourcingByMember(port, memberCommand)).outcome,
    ).toBe("already_paused");
  });

  it("freezes the answers it returns", async () => {
    const port = nextRoundPort();
    expect(
      Object.isFrozen(
        await pauseAutonomousSourcingByMember(port, memberCommand),
      ),
    ).toBe(true);
    expect(
      Object.isFrozen(await resumeAutonomousSourcingV2(port, memberCommand)),
    ).toBe(true);
  });

  it("refuses a target outside 1 to 50 or a malformed command before any port call", async () => {
    const port = nextRoundPort();
    const command = {
      ...actor,
      correlationId,
      expectedTarget: 3,
      roleId: id(100),
      target: 5,
    };
    expect(
      (
        await updateRoleWeeklyApprovalTarget(port, {
          ...command,
          actorMemberId: "x",
        })
      ).outcome,
    ).toBe("actor_forbidden");
    for (const broken of [
      { target: 0 },
      { target: 51 },
      { target: 2.5 },
      { target: Number.NaN },
      { expectedTarget: 0 },
      { expectedTarget: 51 },
      { roleId: "nope" },
      { correlationId: "nope" },
    ]) {
      expect(
        (await updateRoleWeeklyApprovalTarget(port, { ...command, ...broken }))
          .outcome,
      ).toBe("invalid_request");
    }
    expect(port.updateRoleWeeklyApprovalTarget).not.toHaveBeenCalled();
    expect(
      (await updateRoleWeeklyApprovalTarget(port, { ...command, target: 1 }))
        .outcome,
    ).toBe("updated");
    expect(
      (await updateRoleWeeklyApprovalTarget(port, { ...command, target: 50 }))
        .outcome,
    ).toBe("updated");
    expect(port.updateRoleWeeklyApprovalTarget).toHaveBeenCalledTimes(2);
  });

  it("reads the summary and the week rule through the port and refuses a bad identity", async () => {
    const port = nextRoundPort();
    const summary = {
      awaitingReview: 4,
      cycle: null,
      enabled: true,
      lockVersion: 2,
      next: "paused",
      pause: { reason: "member_paused", resumable: true, since: new Date() },
      personaMode: "role_personas",
      roleId: id(100),
      spend: {
        capIsPolicyDefault: true,
        capMicroUsd: 500_000_000,
        monthMicroUsd: 1_000,
        monthResetsAt: new Date("2026-12-01T00:00:00Z"),
      },
      state: "starting",
      week: {
        approved: 3,
        extraRound: null,
        resetsAt: new Date("2026-12-07T00:00:00Z"),
        startsOn: "2026-11-30",
        target: 3,
        timeZone: "UTC",
      },
    } satisfies AutonomousSourcingRoleNextRoundSummary;
    port.loadAutonomousSourcingRoleSummary.mockResolvedValue({
      outcome: "loaded",
      summary,
    });
    port.loadAutonomousSourcingWeekRule.mockResolvedValue({
      outcome: "loaded",
      timeZone: "UTC",
    });
    expect(
      await loadAutonomousSourcingRoleSummary(port, actor, id(100)),
    ).toEqual({ outcome: "loaded", summary });
    expect(await loadAutonomousSourcingWeekRule(port, actor)).toEqual({
      outcome: "loaded",
      timeZone: "UTC",
    });
    expect(
      (await loadAutonomousSourcingRoleSummary(port, actor, "nope")).outcome,
    ).toBe("invalid_request");
    expect(
      (
        await loadAutonomousSourcingRoleSummary(
          port,
          { ...actor, actorMemberId: "x" },
          id(100),
        )
      ).outcome,
    ).toBe("actor_forbidden");
    expect(
      (
        await loadAutonomousSourcingWeekRule(port, {
          ...actor,
          actorAuthUserId: "",
        })
      ).outcome,
    ).toBe("actor_forbidden");
    expect(port.loadAutonomousSourcingRoleSummary).toHaveBeenCalledTimes(1);
    expect(port.loadAutonomousSourcingWeekRule).toHaveBeenCalledTimes(1);
  });
});

describe("the persona sweep", () => {
  it("calls no door while the gate is off", async () => {
    const port = personaPort([id(100)]);
    const input = { briefs: briefs(), createRequestKey, port };
    expect(
      await advanceAutonomousSourcingPersonaRole(
        input,
        { correlationId, roleId: id(100) },
        { rolePersonasEnabled: false },
      ),
    ).toEqual({ outcome: "feature_disabled" });
    const swept = await advanceAutonomousSourcingPersonaRoles(input, {
      correlationId,
      onFailure: vi.fn(),
      rolePersonasEnabled: false,
    });
    expect(swept).toMatchObject({ roles: 0, stoppedByGate: true, started: 0 });
    expect(
      port.listAutonomousSourcingPersonaRolesToAdvance,
    ).not.toHaveBeenCalled();
    expect(port.advanceAutonomousSourcingPersonaRole).not.toHaveBeenCalled();
    expect(
      input.briefs.source.loadAutonomousSourcingBriefInputs,
    ).not.toHaveBeenCalled();
  });

  it("refuses a malformed id before any door", async () => {
    const port = personaPort([]);
    const input = { briefs: briefs(), createRequestKey, port };
    for (const command of [
      { correlationId, roleId: "nope" },
      { correlationId: "nope", roleId: id(100) },
    ]) {
      expect(
        await advanceAutonomousSourcingPersonaRole(input, command, {
          rolePersonasEnabled: true,
        }),
      ).toEqual({ outcome: "invalid_request" });
    }
    expect(port.advanceAutonomousSourcingPersonaRole).not.toHaveBeenCalled();
  });

  it("opens the next threshold round of a Role that is ready, through the next-round door with a fresh key", async () => {
    const port = personaPort([id(100)]);
    const input = { briefs: briefs(), createRequestKey, port };
    const result = await advanceAutonomousSourcingPersonaRole(
      input,
      { correlationId, roleId: id(100) },
      { rolePersonasEnabled: true },
    );
    expect(result).toEqual({
      cycleId: id(800),
      outcome: "started",
      replayed: false,
    });
    expect(
      input.briefs.store.saveAutonomousSourcingBriefSnapshot,
    ).toHaveBeenCalledTimes(1);
    expect(port.openNextAutonomousSourcingPersonaCycle).toHaveBeenCalledTimes(
      1,
    );
    const call = port.openNextAutonomousSourcingPersonaCycle.mock.calls[0]?.[0];
    expect(call).toMatchObject({
      briefId: id(700),
      correlationId,
      requestedByMemberId: null,
      roleId: id(100),
      trigger: "threshold",
    });
    expect(call?.requestKey).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("reports a replayed round and names a refusal of the open door", async () => {
    const replayed = personaPort([id(100)], undefined, () => ({
      cycleId: id(801),
      outcome: "replayed",
    }));
    expect(
      await advanceAutonomousSourcingPersonaRole(
        { briefs: briefs(), createRequestKey, port: replayed },
        { correlationId, roleId: id(100) },
        { rolePersonasEnabled: true },
      ),
    ).toEqual({ cycleId: id(801), outcome: "started", replayed: true });
    const refused = personaPort([id(100)], undefined, () => ({
      outcome: "monthly_cap_reached",
    }));
    expect(
      await advanceAutonomousSourcingPersonaRole(
        { briefs: briefs(), createRequestKey, port: refused },
        { correlationId, roleId: id(100) },
        { rolePersonasEnabled: true },
      ),
    ).toEqual({ outcome: "refused", reason: "monthly_cap_reached" });
    for (const outcome of autonomousSourcingPersonaCycleOpenOutcomes) {
      if (outcome === "opened" || outcome === "replayed") continue;
      if (outcome === "invalid_request") continue;
      const port = personaPort([id(100)], undefined, () => ({ outcome }));
      const result = await advanceAutonomousSourcingPersonaRole(
        { briefs: briefs(), createRequestKey, port },
        { correlationId, roleId: id(100) },
        { rolePersonasEnabled: true },
      );
      // A stale brief is taken once more, then named.
      expect(result).toEqual({ outcome: "refused", reason: outcome });
    }
  });

  it("answers held and not_starting from the next-round door, and opens nothing", async () => {
    for (const outcome of ["held", "not_starting"] as const) {
      const port = personaPort([id(100)], undefined, () => ({ outcome }));
      expect(
        await advanceAutonomousSourcingPersonaRole(
          { briefs: briefs(), createRequestKey, port },
          { correlationId, roleId: id(100) },
          { rolePersonasEnabled: true },
        ),
      ).toEqual({ outcome });
      expect(port.openNextAutonomousSourcingPersonaCycle).toHaveBeenCalledTimes(
        1,
      );
    }
  });

  it("opens nothing for a Role the visit does not call ready, and never reads its brief", async () => {
    for (const outcome of [
      "paused",
      "waiting",
      "held",
      "not_enabled",
      "not_role_personas",
      "busy",
      "not_found",
    ] as const) {
      const port = personaPort([id(100)], () => visitOf(outcome));
      const input = { briefs: briefs(), createRequestKey, port };
      expect(
        await advanceAutonomousSourcingPersonaRole(
          input,
          { correlationId, roleId: id(100) },
          { rolePersonasEnabled: true },
        ),
      ).toEqual({ outcome });
      expect(
        port.openNextAutonomousSourcingPersonaCycle,
      ).not.toHaveBeenCalled();
      expect(
        input.briefs.source.loadAutonomousSourcingBriefInputs,
      ).not.toHaveBeenCalled();
    }
  });

  it("opens nothing for a brief that is not ready and names what is missing", async () => {
    const port = personaPort([id(100)]);
    const result = await advanceAutonomousSourcingPersonaRole(
      { briefs: briefs(() => notReady.inputs), createRequestKey, port },
      { correlationId, roleId: id(100) },
      { rolePersonasEnabled: true },
    );
    expect(result.outcome).toBe("not_ready");
    expect(port.openNextAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
  });

  it("counts every Role of a pass and goes on past a Role that throws", async () => {
    const outcomes = new Map<string, AutonomousSourcingPersonaVisit>([
      [
        id(101),
        visitOf("ready", { startTrigger: "threshold", state: "starting" }),
      ],
      [id(102), visitOf("paused", { state: "paused" })],
      [
        id(103),
        visitOf("held", {
          hold: "member_paused",
          startTrigger: "threshold",
          state: "starting",
        }),
      ],
      [id(104), visitOf("waiting", { state: "waiting_for_cycle" })],
      [id(105), visitOf("busy")],
      [id(106), visitOf("not_enabled", { state: "not_enabled" })],
      [
        id(107),
        visitOf("ready", { startTrigger: "threshold", state: "starting" }),
      ],
      [
        id(108),
        visitOf("ready", { startTrigger: "threshold", state: "starting" }),
      ],
    ]);
    const port = personaPort([...outcomes.keys(), id(109)], (roleId) => {
      if (roleId === id(109)) throw new TypeError("boom Quillfeather");
      return outcomes.get(roleId)!;
    });
    port.openNextAutonomousSourcingPersonaCycle
      .mockResolvedValueOnce({ cycleId: id(800), outcome: "opened" })
      .mockResolvedValueOnce({ outcome: "not_starting" })
      .mockResolvedValueOnce({ outcome: "held" });
    const failures: unknown[] = [];
    const result = await advanceAutonomousSourcingPersonaRoles(
      { briefs: briefs(), createRequestKey, port },
      {
        correlationId,
        onFailure: (failure) => failures.push(failure),
        rolePersonasEnabled: true,
      },
    );
    expect(
      port.listAutonomousSourcingPersonaRolesToAdvance,
    ).toHaveBeenCalledWith(autonomousSourcingPersonaAdvanceLimit);
    expect(result).toEqual({
      busy: 1,
      failed: 1,
      held: 2,
      notReady: 0,
      paused: 1,
      roles: 9,
      skipped: 1,
      started: 1,
      stoppedByGate: false,
      waiting: 2,
    });
    expect(failures).toEqual([{ errorName: "TypeError", roleId: id(109) }]);
    expect(JSON.stringify(failures)).not.toContain("Quillfeather");
  });

  it("holds ids, codes and counts and no personal data in what it returns", async () => {
    const port = personaPort([id(100), id(101)]);
    const result = await advanceAutonomousSourcingPersonaRoles(
      { briefs: briefs(), createRequestKey, port },
      { correlationId, onFailure: vi.fn(), rolePersonasEnabled: true },
    );
    expect(findUnsafeEventValues(result)).toEqual([]);
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
    const single = await advanceAutonomousSourcingPersonaRole(
      { briefs: briefs(), createRequestKey, port },
      { correlationId, roleId: id(100) },
      { rolePersonasEnabled: true },
    );
    expect(findUnsafeEventValues(single)).toEqual([]);
  });
});

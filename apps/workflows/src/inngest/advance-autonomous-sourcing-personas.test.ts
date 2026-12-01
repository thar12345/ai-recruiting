// @vitest-environment node

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const logged = vi.hoisted(
  () => [] as { fields: Record<string, unknown>; message: string }[],
);
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    info: vi.fn((fields: Record<string, unknown>, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import type { AutonomousSourcingBriefInputs } from "@provena/domain";
import { assertNoPersonalData } from "@provena/testkit";

import {
  autonomousSourcingPersonaAdvanceRequestedEvent,
  createAdvanceAutonomousSourcingPersonas,
} from "./advance-autonomous-sourcing-personas";

/** Read at runtime, as the brief's own tests read them: a static import across packages would cross the boundary. */
const vectorsPath = fileURLToPath(
  new URL(
    "../../../../packages/domain/src/autonomous-sourcing/brief.vectors.json",
    import.meta.url,
  ),
);
const vectors = JSON.parse(readFileSync(vectorsPath, "utf8")) as {
  builds: ReadonlyArray<{ inputs: AutonomousSourcingBriefInputs }>;
};
const readyInputs = vectors.builds[0]!.inputs;
const notReadyInputs = vectors.builds[1]!.inputs;

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = (n: number) => id(1000 + n);
const briefId = id(60);
const cycleId = id(70);
const correlationId = id(80);
const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const tick = {
  data: { cron: "*/5 * * * *" },
  name: "inngest/scheduled.timer",
};
const requested = (overrides: Record<string, unknown> = {}) => ({
  data: {
    candidacyId: null,
    causationId: null,
    companyId: id(21),
    correlationId,
    outboxEventId: id(90),
    recordId: roleId(1),
    roleId: roleId(1),
    schemaVersion: 1,
    ...overrides,
  },
  name: "provena/autonomous-sourcing-persona-advance.requested.v1",
});

const client = () =>
  new Inngest({ id: "advance-autonomous-sourcing-personas-test", isDev: true });

type Database = Parameters<typeof createAdvanceAutonomousSourcingPersonas>[1];

const ready = {
  hold: null,
  outcome: "ready" as const,
  startTrigger: "threshold" as const,
  state: "starting",
};
const visitOf = (outcome: string, rest: Record<string, unknown> = {}) => ({
  hold: null,
  outcome,
  startTrigger: null,
  state: null,
  ...rest,
});

function database(overrides: Record<string, unknown> = {}) {
  const store = {
    briefId,
    fingerprint: "f".repeat(64),
    outcome: "saved" as const,
  };
  const doors = {
    advanceAutonomousSourcingPersonaRole: vi.fn(async () => ready),
    listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => []),
    loadAutonomousSourcingBriefInputs: vi.fn(async () => ({
      inputs: structuredClone(readyInputs),
      outcome: "loaded" as const,
    })),
    openNextAutonomousSourcingPersonaCycle: vi.fn(async () => ({
      cycleId,
      outcome: "opened" as const,
    })),
    readAutonomousSourcingBriefSnapshot: vi.fn(),
    saveAutonomousSourcingBriefSnapshot: vi.fn(async () => store),
  };
  return { ...doors, ...overrides } as unknown as typeof doors;
}

const run = (
  doors: Database,
  event: Record<string, unknown> = tick,
  enabled = true,
  options: Record<string, unknown> = {},
) =>
  new InngestTestEngine({
    function: createAdvanceAutonomousSourcingPersonas(client(), doors, enabled),
  }).execute({ events: [event as never], ...options });

const noCounts = {
  busy: 0,
  failed: 0,
  held: 0,
  not_ready: 0,
  paused: 0,
  roles: 0,
  skipped: 0,
  started: 0,
  waiting: 0,
};

beforeEach(() => {
  logged.length = 0;
});

describe("advance autonomous sourcing persona rounds", () => {
  it("runs on the event and every five minutes, one sweeper at a time, with two crash retries", () => {
    const fn = createAdvanceAutonomousSourcingPersonas(
      client(),
      database(),
      true,
    );
    expect(fn.opts).toMatchObject({
      concurrency: { limit: 1 },
      id: "advance-autonomous-sourcing-personas-v1",
      retries: 2,
    });
    expect(fn.opts.triggers).toHaveLength(2);
    expect(fn.opts.triggers).toContainEqual({ cron: "*/5 * * * *" });
    expect(fn.opts.triggers).toContainEqual(
      expect.objectContaining({
        event: "provena/autonomous-sourcing-persona-advance.requested.v1",
      }),
    );
    expect(autonomousSourcingPersonaAdvanceRequestedEvent.name).toBe(
      "provena/autonomous-sourcing-persona-advance.requested.v1",
    );
  });

  it("runs no step and calls no door with the gate off, for either trigger", async () => {
    for (const event of [tick, requested()]) {
      const doors = database({
        listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => [
          roleId(1),
        ]),
      });
      const result = await run(doors, event, false);
      expect(result.error).toBeUndefined();
      expect(result.result).toEqual({ enabled: false });
      expect(Object.keys(result.state)).toEqual([]);
      for (const door of Object.values(doors)) {
        expect(door).not.toHaveBeenCalled();
      }
    }
    expect(logged).toEqual([]);
  });

  it("visits every listed Role on a tick and opens the next round of the ones that are ready", async () => {
    const doors = database({
      advanceAutonomousSourcingPersonaRole: vi.fn(
        async (command: { roleId: string }) =>
          command.roleId === roleId(1)
            ? ready
            : visitOf("waiting", { state: "waiting_for_cycle" }),
      ),
      listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => [
        roleId(1),
        roleId(2),
      ]),
    });
    const result = await run(doors);
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      enabled: true,
      ...noCounts,
      roles: 2,
      started: 1,
      waiting: 1,
    });
    expect(
      doors.listAutonomousSourcingPersonaRolesToAdvance,
    ).toHaveBeenCalledExactlyOnceWith(500);
    expect(doors.advanceAutonomousSourcingPersonaRole.mock.calls).toEqual(
      [1, 2].map((n) => [
        { correlationId: expect.stringMatching(uuidV4), roleId: roleId(n) },
      ]),
    );
    expect(
      doors.openNextAutonomousSourcingPersonaCycle,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        briefId,
        requestKey: expect.stringMatching(uuidV4),
        requestedByMemberId: null,
        roleId: roleId(1),
        trigger: "threshold",
      }),
    );
    expect(Object.keys(result.state)).toHaveLength(1);
    expect(logged.map((entry) => entry.message)).toEqual([
      "autonomous_sourcing_persona_roles_advanced",
    ]);
  });

  it("opens nothing for a Role held, paused, waiting or busy, and counts each", async () => {
    const outcomes = new Map<string, ReturnType<typeof visitOf>>([
      [
        roleId(1),
        visitOf("held", {
          hold: "member_paused",
          startTrigger: "threshold",
          state: "starting",
        }),
      ],
      [
        roleId(2),
        visitOf("held", {
          hold: "weekly_target_met",
          startTrigger: "threshold",
          state: "starting",
        }),
      ],
      [roleId(3), visitOf("paused", { state: "paused" })],
      [roleId(4), visitOf("waiting", { state: "waiting_for_decisions" })],
      [roleId(5), visitOf("busy")],
      [roleId(6), visitOf("not_enabled", { state: "not_enabled" })],
    ]);
    const doors = database({
      advanceAutonomousSourcingPersonaRole: vi.fn(
        async (command: { roleId: string }) => outcomes.get(command.roleId)!,
      ),
      listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => [
        ...outcomes.keys(),
      ]),
    });
    const result = await run(doors);
    expect(result.result).toEqual({
      enabled: true,
      ...noCounts,
      busy: 1,
      held: 2,
      paused: 1,
      roles: 6,
      skipped: 1,
      waiting: 1,
    });
    expect(doors.openNextAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
    expect(doors.loadAutonomousSourcingBriefInputs).not.toHaveBeenCalled();
  });

  it("counts a held answer of the next-round door and a brief that is not ready, and opens nothing for them", async () => {
    const held = database({
      listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => [
        roleId(1),
      ]),
      openNextAutonomousSourcingPersonaCycle: vi.fn(async () => ({
        outcome: "held" as const,
      })),
    });
    expect((await run(held)).result).toMatchObject({ held: 1, started: 0 });
    const notReady = database({
      listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => [
        roleId(1),
      ]),
      loadAutonomousSourcingBriefInputs: vi.fn(async () => ({
        inputs: structuredClone(notReadyInputs),
        outcome: "loaded" as const,
      })),
    });
    expect((await run(notReady)).result).toMatchObject({
      not_ready: 1,
      started: 0,
    });
    expect(
      notReady.openNextAutonomousSourcingPersonaCycle,
    ).not.toHaveBeenCalled();
  });

  it("goes on after one Role's door throws, counts it, and logs the Role and the error name only", async () => {
    const advanceAutonomousSourcingPersonaRole = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("canary secret text"))
      .mockResolvedValue(ready);
    const result = await run(
      database({
        advanceAutonomousSourcingPersonaRole,
        listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => [
          roleId(1),
          roleId(2),
        ]),
      }),
    );
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ failed: 1, started: 1 });
    expect(logged[0]).toEqual({
      fields: { error_name: "TypeError", role_id: roleId(1) },
      message: "autonomous_sourcing_persona_advance_role_failed",
    });
    expect(JSON.stringify(logged)).not.toContain("canary");
    expect(JSON.stringify(result.result)).not.toContain("canary");
  });

  it("fails the step when the list door fails, so the retries run it again", async () => {
    const result = await run(
      database({
        listAutonomousSourcingPersonaRolesToAdvance: vi
          .fn()
          .mockRejectedValue(new Error("database unavailable")),
      }),
    );
    expect(result.error).toBeDefined();
  });

  it("visits just the Role of an event, in one step, with the event's correlation id", async () => {
    const doors = database();
    const result = await run(doors, requested());
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ enabled: true, outcome: "started" });
    expect(
      doors.listAutonomousSourcingPersonaRolesToAdvance,
    ).not.toHaveBeenCalled();
    expect(
      doors.advanceAutonomousSourcingPersonaRole,
    ).toHaveBeenCalledExactlyOnceWith({
      correlationId,
      roleId: roleId(1),
    });
    expect(doors.openNextAutonomousSourcingPersonaCycle).toHaveBeenCalledTimes(
      1,
    );
    expect(Object.keys(result.state)).toHaveLength(1);
    expect(logged).toEqual([
      {
        fields: { outcome: "started", role_id: roleId(1) },
        message: "autonomous_sourcing_persona_role_advanced",
      },
    ]);
  });

  it("opens nothing for an event whose Role is held, and says so", async () => {
    const doors = database({
      advanceAutonomousSourcingPersonaRole: vi.fn(async () =>
        visitOf("held", {
          hold: "weekly_target_met",
          startTrigger: "threshold",
          state: "starting",
        }),
      ),
    });
    const result = await run(doors, requested());
    expect(result.result).toEqual({ enabled: true, outcome: "held" });
    expect(doors.openNextAutonomousSourcingPersonaCycle).not.toHaveBeenCalled();
  });

  it("fails the run, before any step and any door, for an event whose envelope is not valid", async () => {
    for (const bad of [
      requested({ roleId: "nope" }),
      requested({ extra: "x" }),
      requested({ candidacyId: id(5) }),
      requested({ companyId: null }),
    ]) {
      const doors = database();
      const result = await run(doors, bad);
      expect(result.error).toMatchObject({ name: "EventValidationError" });
      expect(Object.keys(result.state)).toEqual([]);
      for (const door of Object.values(doors)) {
        expect(door).not.toHaveBeenCalled();
      }
    }
  });

  it("calls no door twice on a replay: a step Inngest remembers is not run again", async () => {
    const tickDoors = database({
      listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => [
        roleId(1),
      ]),
    });
    const replay = await run(tickDoors, tick, true, {
      steps: [
        {
          handler: () => ({ ...noCounts, started: 1 }),
          id: "advance-persona-roles",
        },
      ],
    });
    expect(replay.error).toBeUndefined();
    for (const door of Object.values(tickDoors)) {
      expect(door).not.toHaveBeenCalled();
    }
    const eventDoors = database();
    const replayed = await run(eventDoors, requested(), true, {
      steps: [
        { handler: () => ({ outcome: "started" }), id: "advance-persona-role" },
      ],
    });
    expect(replayed.error).toBeUndefined();
    expect(replayed.result).toEqual({ enabled: true, outcome: "started" });
    for (const door of Object.values(eventDoors)) {
      expect(door).not.toHaveBeenCalled();
    }
  });

  it("answers counts and codes only, in its result and its logs", async () => {
    const doors = database({
      listAutonomousSourcingPersonaRolesToAdvance: vi.fn(async () => [
        roleId(1),
      ]),
    });
    const result = await run(doors);
    assertNoPersonalData("persona advance result", result.result);
    assertNoPersonalData("persona advance log records", logged);
    expect(JSON.stringify(result.result)).not.toContain(roleId(1));
    expect(JSON.stringify(result.result)).not.toContain("Head of Sales");
    expect(JSON.stringify(logged)).not.toContain("Head of Sales");
    expect(JSON.stringify(logged)).not.toContain(briefId);
    expect(JSON.stringify(logged)).not.toContain(cycleId);

    logged.length = 0;
    const single = await run(database(), requested());
    assertNoPersonalData("persona advance event result", single.result);
    assertNoPersonalData("persona advance event log records", logged);
  });
});

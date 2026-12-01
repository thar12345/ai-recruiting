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

import { createEnrolAutonomousSourcingRoles } from "./enrol-autonomous-sourcing-roles";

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
const titleScreenedInputs = vectors.builds[7]!.inputs;

const id = (n: number): string =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = (n: number) => id(1000 + n);
const startId = (n: number) => id(2000 + n);
const briefId = id(60);
const cycleId = id(70);

const tick = {
  data: { cron: "*/5 * * * *" },
  name: "inngest/scheduled.timer",
};
const uuidV4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const client = () =>
  new Inngest({ id: "enrol-autonomous-sourcing-roles-test", isDev: true });

type Database = Parameters<typeof createEnrolAutonomousSourcingRoles>[1];

function database(overrides: Record<string, unknown> = {}) {
  const store = {
    briefId,
    fingerprint: "f".repeat(64),
    outcome: "saved" as const,
  };
  const doors = {
    enrolAutonomousSourcingRole: vi.fn(async () => ({
      buildId: id(900),
      outcome: "started" as const,
      startId: id(901),
    })),
    listAutonomousSourcingRoleStartsToOpen: vi.fn(async () => []),
    listAutonomousSourcingRolesToEnrol: vi.fn(async () => []),
    loadAutonomousSourcingBriefInputs: vi.fn(async () => ({
      inputs: structuredClone(readyInputs),
      outcome: "loaded" as const,
    })),
    openAutonomousSourcingPersonaCycle: vi.fn(async () => ({
      cycleId,
      outcome: "opened" as const,
    })),
    readAutonomousSourcingBriefSnapshot: vi.fn(),
    recordAutonomousSourcingRoleStartAttempt: vi.fn(async () => ({
      outcome: "recorded" as const,
      status: "opened" as const,
    })),
    saveAutonomousSourcingBriefSnapshot: vi.fn(async () => store),
  };
  return { ...doors, ...overrides } as unknown as typeof doors;
}

const run = (
  doors: Database,
  enabled = true,
  options: Record<string, unknown> = {},
) =>
  new InngestTestEngine({
    function: createEnrolAutonomousSourcingRoles(client(), doors, enabled),
  }).execute({ events: [tick], ...options });

const noEnrol = {
  busy: 0,
  candidates: 0,
  failed: 0,
  refused: 0,
  skipped_not_ready: 0,
  started: 0,
};
const noOpen = {
  first_round_already_settled: 0,
  first_round_cancelled: 0,
  first_round_failed: 0,
  first_round_opened: 0,
  first_round_starts: 0,
  first_round_superseded: 0,
  first_round_waiting: 0,
};

beforeEach(() => {
  logged.length = 0;
});

describe("enrol autonomous sourcing roles cron", () => {
  it("runs every five minutes, one sweeper at a time, with two crash retries", () => {
    const fn = createEnrolAutonomousSourcingRoles(client(), database(), true);
    expect(fn.opts).toMatchObject({
      concurrency: { limit: 1 },
      id: "enrol-autonomous-sourcing-roles-v1",
      retries: 2,
      triggers: [{ cron: "*/5 * * * *" }],
    });
  });

  it("runs no step and calls no door with the gate off", async () => {
    const doors = database({
      listAutonomousSourcingRolesToEnrol: vi.fn(async () => [roleId(1)]),
      listAutonomousSourcingRoleStartsToOpen: vi.fn(async () => [
        { roleId: roleId(1), startId: startId(1), startKind: "automatic" },
      ]),
    });
    const result = await run(doors, false);
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ enabled: false });
    expect(Object.keys(result.state)).toEqual([]);
    for (const door of Object.values(doors)) {
      expect(door).not.toHaveBeenCalled();
    }
    expect(logged).toEqual([]);
  });

  it("starts nothing and opens nothing when nothing is due, in two steps that report counts only", async () => {
    const result = await run(database());
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ enabled: true, ...noEnrol, ...noOpen });
    expect(Object.keys(result.state)).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
  });

  it("starts the Roles listed and opens the first round of the starts whose build ended", async () => {
    const doors = database({
      listAutonomousSourcingRoleStartsToOpen: vi.fn(async () => [
        { roleId: roleId(5), startId: startId(5), startKind: "automatic" },
        { roleId: roleId(6), startId: startId(6), startKind: "member" },
      ]),
      listAutonomousSourcingRolesToEnrol: vi.fn(async () => [
        roleId(1),
        roleId(2),
      ]),
    });
    const result = await run(doors);
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      enabled: true,
      ...noEnrol,
      ...noOpen,
      candidates: 2,
      first_round_opened: 2,
      first_round_starts: 2,
      started: 2,
    });
    expect(
      doors.listAutonomousSourcingRolesToEnrol,
    ).toHaveBeenCalledExactlyOnceWith(100);
    expect(doors.enrolAutonomousSourcingRole.mock.calls).toEqual(
      [1, 2].map((n) => [
        { correlationId: expect.stringMatching(uuidV4), roleId: roleId(n) },
      ]),
    );
    expect(
      doors.listAutonomousSourcingRoleStartsToOpen,
    ).toHaveBeenCalledExactlyOnceWith(20);
    expect(doors.openAutonomousSourcingPersonaCycle.mock.calls).toEqual([
      [
        expect.objectContaining({
          requestKey: startId(5),
          requestedByMemberId: null,
          roleId: roleId(5),
          trigger: "auto_start",
        }),
      ],
      [
        expect.objectContaining({
          requestKey: startId(6),
          requestedByMemberId: null,
          roleId: roleId(6),
          trigger: "switch_on",
        }),
      ],
    ]);
    expect(doors.recordAutonomousSourcingRoleStartAttempt.mock.calls).toEqual([
      [
        {
          attemptOutcome: "opened",
          correlationId: expect.stringMatching(uuidV4),
          cycleId,
          missingParts: [],
          startId: startId(5),
        },
      ],
      [
        {
          attemptOutcome: "opened",
          correlationId: expect.stringMatching(uuidV4),
          cycleId,
          missingParts: [],
          startId: startId(6),
        },
      ],
    ]);
    expect(logged.map((entry) => entry.message)).toEqual([
      "autonomous_sourcing_roles_enrolled",
      "autonomous_sourcing_first_rounds_opened",
    ]);
  });

  it("starts at most ten Roles in one pass, with twelve ready", async () => {
    const roles = Array.from({ length: 12 }, (_, index) => roleId(index + 1));
    const doors = database({
      listAutonomousSourcingRolesToEnrol: vi.fn(async () => roles),
    });
    const result = await run(doors);
    expect(doors.enrolAutonomousSourcingRole).toHaveBeenCalledTimes(10);
    expect(result.result).toMatchObject({ candidates: 12, started: 10 });
  });

  it("skips a Role whose brief is not ready, and whose title the screen flags, without calling the door", async () => {
    const doors = database({
      listAutonomousSourcingRolesToEnrol: vi.fn(async () => [
        roleId(1),
        roleId(2),
      ]),
      loadAutonomousSourcingBriefInputs: vi.fn(async (id: string) => ({
        inputs: structuredClone(
          id === roleId(1) ? titleScreenedInputs : readyInputs,
        ),
        outcome: "loaded" as const,
      })),
    });
    const result = await run(doors);
    expect(result.result).toMatchObject({
      candidates: 2,
      skipped_not_ready: 1,
      started: 1,
    });
    expect(doors.enrolAutonomousSourcingRole).toHaveBeenCalledExactlyOnceWith({
      correlationId: expect.stringMatching(uuidV4),
      roleId: roleId(2),
    });
    expect(logged[0]).toMatchObject({
      fields: { not_ready_parts: { role_title_screened: 1 } },
      message: "autonomous_sourcing_roles_enrolled",
    });
  });

  it("counts a busy Role and every refusal, and keeps going", async () => {
    const answers = [
      { buildId: null, outcome: "busy", startId: null },
      { buildId: null, outcome: "monthly_cap_reached", startId: null },
      { buildId: null, outcome: "has_settings", startId: null },
      { buildId: id(900), outcome: "started", startId: id(901) },
    ] as const;
    const enrolAutonomousSourcingRole = vi.fn();
    for (const answer of answers) {
      enrolAutonomousSourcingRole.mockResolvedValueOnce(answer);
    }
    const result = await run(
      database({
        enrolAutonomousSourcingRole,
        listAutonomousSourcingRolesToEnrol: vi.fn(async () => [
          roleId(1),
          roleId(2),
          roleId(3),
          roleId(4),
        ]),
      }),
    );
    expect(result.result).toMatchObject({
      busy: 1,
      candidates: 4,
      refused: 2,
      started: 1,
    });
  });

  it("goes on after one Role's door throws, counts it, and logs the Role and the error name only", async () => {
    const enrolAutonomousSourcingRole = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("canary secret text"))
      .mockResolvedValue({
        buildId: id(900),
        outcome: "started",
        startId: id(901),
      });
    const result = await run(
      database({
        enrolAutonomousSourcingRole,
        listAutonomousSourcingRolesToEnrol: vi.fn(async () => [
          roleId(1),
          roleId(2),
        ]),
      }),
    );
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ failed: 1, started: 1 });
    expect(logged[0]).toEqual({
      fields: { error_name: "TypeError", role_id: roleId(1) },
      message: "autonomous_sourcing_enrolment_role_failed",
    });
    expect(JSON.stringify(logged)).not.toContain("canary");
    expect(JSON.stringify(result.result)).not.toContain("canary");
  });

  it("goes on after one start's first round fails, counts it and logs the Role and the error name only", async () => {
    const recordAutonomousSourcingRoleStartAttempt = vi
      .fn()
      .mockRejectedValueOnce(new RangeError("canary secret text"))
      .mockResolvedValue({ outcome: "recorded", status: "pending" });
    const result = await run(
      database({
        listAutonomousSourcingRoleStartsToOpen: vi.fn(async () => [
          { roleId: roleId(5), startId: startId(5), startKind: "automatic" },
          { roleId: roleId(6), startId: startId(6), startKind: "automatic" },
        ]),
        recordAutonomousSourcingRoleStartAttempt,
      }),
    );
    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      first_round_failed: 1,
      first_round_starts: 2,
      first_round_waiting: 1,
    });
    expect(logged).toContainEqual({
      fields: { error_name: "RangeError", role_id: roleId(5) },
      message: "autonomous_sourcing_first_round_failed",
    });
    expect(JSON.stringify(logged)).not.toContain("canary");
  });

  it("counts every state a start can be left in", async () => {
    const statuses = ["opened", "superseded", "cancelled", "pending"] as const;
    const recordAutonomousSourcingRoleStartAttempt = vi.fn();
    for (const status of statuses) {
      recordAutonomousSourcingRoleStartAttempt.mockResolvedValueOnce({
        outcome: "recorded",
        status,
      });
    }
    const result = await run(
      database({
        listAutonomousSourcingRoleStartsToOpen: vi.fn(async () =>
          [1, 2, 3, 4].map((n) => ({
            roleId: roleId(n),
            startId: startId(n),
            startKind: "automatic" as const,
          })),
        ),
        recordAutonomousSourcingRoleStartAttempt,
      }),
    );
    expect(result.result).toMatchObject({
      first_round_cancelled: 1,
      first_round_opened: 1,
      first_round_starts: 4,
      first_round_superseded: 1,
      first_round_waiting: 1,
    });
  });

  it("fails the first step when the list door fails, so the retries run it again, and opens nothing", async () => {
    const doors = database({
      listAutonomousSourcingRolesToEnrol: vi
        .fn()
        .mockRejectedValue(new Error("database unavailable")),
    });
    const result = await run(doors);
    expect(result.error).toBeDefined();
    expect(doors.listAutonomousSourcingRoleStartsToOpen).not.toHaveBeenCalled();
  });

  it("fails the second step when its list door fails, so the retries run it again", async () => {
    const result = await run(
      database({
        listAutonomousSourcingRoleStartsToOpen: vi
          .fn()
          .mockRejectedValue(new Error("database unavailable")),
      }),
    );
    expect(result.error).toBeDefined();
  });

  it("calls no door twice on a replay: a step Inngest remembers is not run again", async () => {
    const doors = database({
      listAutonomousSourcingRoleStartsToOpen: vi.fn(async () => [
        { roleId: roleId(5), startId: startId(5), startKind: "automatic" },
      ]),
      listAutonomousSourcingRolesToEnrol: vi.fn(async () => [roleId(1)]),
    });
    const second = await run(doors, true, {
      steps: [
        { handler: () => ({ ...noEnrol, started: 1 }), id: "enrol-new-roles" },
      ],
    });
    expect(second.error).toBeUndefined();
    expect(doors.listAutonomousSourcingRolesToEnrol).not.toHaveBeenCalled();
    expect(doors.enrolAutonomousSourcingRole).not.toHaveBeenCalled();
    expect(doors.openAutonomousSourcingPersonaCycle).toHaveBeenCalledTimes(1);

    const both = database();
    const replay = await run(both, true, {
      steps: [
        { handler: () => ({ ...noEnrol, started: 1 }), id: "enrol-new-roles" },
        { handler: () => ({ ...noOpen }), id: "open-first-rounds" },
      ],
    });
    expect(replay.error).toBeUndefined();
    for (const door of Object.values(both)) {
      expect(door).not.toHaveBeenCalled();
    }
  });

  it("answers counts only, in its result and its logs", async () => {
    const doors = database({
      listAutonomousSourcingRoleStartsToOpen: vi.fn(async () => [
        { roleId: roleId(5), startId: startId(5), startKind: "automatic" },
      ]),
      listAutonomousSourcingRolesToEnrol: vi.fn(async () => [roleId(1)]),
    });
    const result = await run(doors);
    assertNoPersonalData("enrol result", result.result);
    assertNoPersonalData("enrol log records", logged);
    for (const text of [JSON.stringify(result.result)]) {
      expect(text).not.toContain(roleId(1));
      expect(text).not.toContain(startId(5));
      expect(text).not.toContain("Head of Sales");
    }
    expect(JSON.stringify(logged)).not.toContain("Head of Sales");
  });
});

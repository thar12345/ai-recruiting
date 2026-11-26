import { describe, expect, it, vi } from "vitest";

import {
  addAutonomousSourcingExclusion,
  liftAutonomousSourcingExclusion,
  loadAutonomousSourcingExclusions,
  type AddAutonomousSourcingExclusionResult,
  type LiftAutonomousSourcingExclusionResult,
  type LoadAutonomousSourcingExclusionsPortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(8), actorMemberId: id(7) };

describe("loading a Role's exclusions", () => {
  it("hands the actor and the Role to the port and returns what it reads", async () => {
    const loaded: LoadAutonomousSourcingExclusionsPortResult = {
      outcome: "loaded",
      view: {
        truncated: false,
        exclusions: [
          {
            exclusionId: id(1),
            kind: "client_self",
            origin: "system",
            displayName: "Synthetic Client",
            domain: "client.example.test",
            note: null,
            createdAt: new Date("2026-11-20T10:00:00Z"),
            createdByName: null,
            lockVersion: 0,
            liftable: false,
            matchedCount: 0,
          },
        ],
        matches: [{ targetCompanyId: id(2), exclusionId: id(1) }],
      },
    };
    const read = vi.fn(async () => loaded);
    expect(
      await loadAutonomousSourcingExclusions(
        { loadAutonomousSourcingExclusions: read },
        actor,
        id(9),
      ),
    ).toBe(loaded);
    expect(read).toHaveBeenCalledWith(actor, id(9));
  });

  it("returns a refusal as the port gave it", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const read = vi.fn(async () => ({ outcome }) as const);
      expect(
        await loadAutonomousSourcingExclusions(
          { loadAutonomousSourcingExclusions: read },
          actor,
          id(9),
        ),
      ).toEqual({ outcome });
    }
  });
});

describe("excluding a company", () => {
  const command = {
    ...actor,
    roleId: id(9),
    subject: { source: "typed", displayName: "Partner Co", domain: null },
    note: null,
    idempotencyKey: id(10),
    correlationId: id(11),
  } as const;

  it("hands the command to the port and returns the effect it reports", async () => {
    const result: AddAutonomousSourcingExclusionResult = {
      outcome: "excluded",
      exclusionId: id(1),
      lockVersion: BigInt(0),
      matchedCount: 2,
      cancelledSearchCount: 1,
      wasReplayed: false,
    };
    const add = vi.fn(async () => result);
    expect(
      await addAutonomousSourcingExclusion(
        { addAutonomousSourcingExclusion: add },
        command,
      ),
    ).toBe(result);
    expect(add).toHaveBeenCalledWith(command);
  });

  it("returns a refusal that decided before the exclusion existed", async () => {
    const result: AddAutonomousSourcingExclusionResult = {
      outcome: "name_invalid",
      exclusionId: null,
      lockVersion: null,
      matchedCount: null,
      cancelledSearchCount: null,
      wasReplayed: false,
    };
    const add = vi.fn(async () => result);
    expect(
      await addAutonomousSourcingExclusion(
        { addAutonomousSourcingExclusion: add },
        { ...command, subject: { source: "listed", targetCompanyId: id(3) } },
      ),
    ).toBe(result);
  });
});

describe("stopping to exclude a company", () => {
  it("hands the command to the port and returns its answer", async () => {
    const command = {
      ...actor,
      roleId: id(9),
      exclusionId: id(1),
      expectedLockVersion: BigInt(0),
      idempotencyKey: id(10),
      correlationId: id(11),
    };
    const result: LiftAutonomousSourcingExclusionResult = {
      outcome: "lifted",
      lockVersion: BigInt(1),
      wasReplayed: false,
    };
    const lift = vi.fn(async () => result);
    expect(
      await liftAutonomousSourcingExclusion(
        { liftAutonomousSourcingExclusion: lift },
        command,
      ),
    ).toBe(result);
    expect(lift).toHaveBeenCalledWith(command);
  });
});

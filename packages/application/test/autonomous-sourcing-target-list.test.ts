import { describe, expect, it, vi } from "vitest";

import {
  loadAutonomousSourcingTargetList,
  type LoadAutonomousSourcingTargetListPortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(8), actorMemberId: id(7) };

describe("loading a Role's target list", () => {
  it("hands the actor and the Role to the port and returns what it reads", async () => {
    const loaded: LoadAutonomousSourcingTargetListPortResult = {
      outcome: "loaded",
      view: {
        enabled: true,
        pauseReason: null,
        cycleNumber: 2,
        truncated: false,
        companies: [
          {
            targetCompanyId: id(1),
            position: 1,
            name: "Aurora Pay",
            domain: "aurora.example.test",
            identified: true,
            status: "queued",
            statusReason: null,
            excluded: false,
            pinned: true,
            lockVersion: 3,
            sources: [
              {
                group: "mentioned",
                reason: "Aurora Pay",
                lastSeenAt: new Date("2026-11-20T10:00:00Z"),
              },
            ],
            lastSearch: null,
          },
        ],
      },
    };
    const read = vi.fn(async () => loaded);
    expect(
      await loadAutonomousSourcingTargetList(
        { loadAutonomousSourcingTargetList: read },
        actor,
        id(9),
      ),
    ).toBe(loaded);
    expect(read).toHaveBeenCalledWith(actor, id(9));
  });

  it.each([
    { outcome: "actor_forbidden" as const },
    { outcome: "role_not_found" as const },
  ])("passes the refusal $outcome through unchanged", async (refusal) => {
    const read = vi.fn(async () => refusal);
    expect(
      await loadAutonomousSourcingTargetList(
        { loadAutonomousSourcingTargetList: read },
        actor,
        id(9),
      ),
    ).toEqual(refusal);
    expect(read).toHaveBeenCalledWith(actor, id(9));
  });
});

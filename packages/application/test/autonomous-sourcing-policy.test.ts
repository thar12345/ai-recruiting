import {
  autonomousSourcingPolicyDefaults,
  defaultMarketSignalRulesDocument,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  loadAutonomousSourcingPolicy,
  type AutonomousSourcingCurrentPolicy,
  type AutonomousSourcingPolicyPort,
} from "../src/autonomous-sourcing-policy.js";

const actor = Object.freeze({
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});

describe("autonomous sourcing policy", () => {
  it("reads the settings in force through the port with the actor and returns them unchanged", async () => {
    const policy: AutonomousSourcingCurrentPolicy = Object.freeze({
      changedAt: new Date("2026-11-19T17:00:00Z"),
      marketSignalRules: defaultMarketSignalRulesDocument,
      origin: "migration",
      policyVersionId: "11111111-1111-4111-8111-111111111111",
      reason: null,
      settings: Object.freeze(
        Object.fromEntries(
          Object.entries(autonomousSourcingPolicyDefaults).filter(
            (entry): entry is [string, number] => typeof entry[1] === "number",
          ),
        ),
      ),
      switchSettings: Object.freeze({ move_read_enabled: true }),
      dateSettings: Object.freeze({ autostart_roles_created_from: null }),
      versionNumber: 1,
    });
    const loaded = Object.freeze({ outcome: "loaded" as const, policy });
    const port: Pick<
      AutonomousSourcingPolicyPort,
      "loadAutonomousSourcingPolicy"
    > = { loadAutonomousSourcingPolicy: vi.fn().mockResolvedValue(loaded) };

    await expect(loadAutonomousSourcingPolicy(port, actor)).resolves.toBe(
      loaded,
    );
    expect(port.loadAutonomousSourcingPolicy).toHaveBeenCalledExactlyOnceWith(
      actor,
    );
  });

  it("does not hide a refusal or a fault", async () => {
    const refused = Object.freeze({ outcome: "actor_forbidden" as const });

    await expect(
      loadAutonomousSourcingPolicy(
        { loadAutonomousSourcingPolicy: vi.fn().mockResolvedValue(refused) },
        actor,
      ),
    ).resolves.toBe(refused);
    await expect(
      loadAutonomousSourcingPolicy(
        {
          loadAutonomousSourcingPolicy: vi
            .fn()
            .mockRejectedValue(new Error("down")),
        },
        actor,
      ),
    ).rejects.toThrow("down");
  });
});

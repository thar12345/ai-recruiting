import { describe, expect, it, vi } from "vitest";
import {
  loadSourcingCardProfiles,
  type SourcingCardProfilesCommand,
  type SourcingCardProfilesOutcome,
  type SourcingCardProfilesPort,
} from "../src/sourcing-card-profiles.ts";

const command: SourcingCardProfilesCommand = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  includeProfile: false,
  resultIds: Object.freeze(["00000000-0000-4000-8000-000000000005"]),
  roleId: "00000000-0000-4000-8000-000000000003",
  runId: "00000000-0000-4000-8000-000000000004",
});

function portReturning(outcome: SourcingCardProfilesOutcome) {
  const load = vi
    .fn<SourcingCardProfilesPort["loadSourcingCardProfiles"]>()
    .mockResolvedValue(outcome);
  return {
    load,
    port: { loadSourcingCardProfiles: load } satisfies SourcingCardProfilesPort,
  };
}

describe("loadSourcingCardProfiles", () => {
  it("passes the exact command to the port and returns a loaded outcome unchanged", async () => {
    const loaded: SourcingCardProfilesOutcome = Object.freeze({
      outcome: "loaded",
      rows: Object.freeze([
        Object.freeze({
          location: "Lisbon, Portugal",
          photoUrl: "https://images.example.test/face.jpg",
          profile: null,
          resultId: command.resultIds[0] ?? "",
        }),
      ]),
    });
    const { load, port } = portReturning(loaded);

    await expect(loadSourcingCardProfiles(port, command)).resolves.toBe(loaded);
    expect(load).toHaveBeenCalledExactlyOnceWith(command);
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "run_not_found",
    "invalid_request",
  ] as const)("returns the %s refusal unchanged", async (outcome) => {
    const refusal: SourcingCardProfilesOutcome = Object.freeze({ outcome });
    const { port } = portReturning(refusal);

    await expect(loadSourcingCardProfiles(port, command)).resolves.toBe(
      refusal,
    );
  });

  it("lets a port failure through", async () => {
    const load = vi
      .fn<SourcingCardProfilesPort["loadSourcingCardProfiles"]>()
      .mockRejectedValue(new Error("unavailable"));

    await expect(
      loadSourcingCardProfiles({ loadSourcingCardProfiles: load }, command),
    ).rejects.toThrow("unavailable");
  });
});

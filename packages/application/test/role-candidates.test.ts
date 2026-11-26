import { describe, expect, it, vi } from "vitest";

import {
  loadRoleCandidateDetail,
  loadRoleCandidates,
  roleCandidateHistoryActorKinds,
  roleCandidatesMaximumPageSize,
  type LoadRoleCandidateDetailCommand,
  type LoadRoleCandidateDetailOutcome,
  type LoadRoleCandidatesCommand,
  type LoadRoleCandidatesOutcome,
  type RoleCandidatesPort,
} from "../src/role-candidates.ts";

const command: LoadRoleCandidatesCommand = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  limit: 50,
  offset: 0,
  roleId: "00000000-0000-4000-8000-000000000003",
  state: null,
});

const detailCommand: LoadRoleCandidateDetailCommand = Object.freeze({
  actorAuthUserId: command.actorAuthUserId,
  actorMemberId: command.actorMemberId,
  candidacyId: "00000000-0000-4000-8000-000000000004",
  roleId: command.roleId,
});

function portReturning(outcome: LoadRoleCandidatesOutcome) {
  const loadMock = vi
    .fn<RoleCandidatesPort["loadRoleCandidates"]>()
    .mockResolvedValue(outcome);
  const port: RoleCandidatesPort = {
    loadRoleCandidates: loadMock,
    loadRoleCandidateDetail: vi.fn(),
  };
  return { loadMock, port };
}

function detailPortReturning(outcome: LoadRoleCandidateDetailOutcome) {
  const loadMock = vi
    .fn<RoleCandidatesPort["loadRoleCandidateDetail"]>()
    .mockResolvedValue(outcome);
  const port: RoleCandidatesPort = {
    loadRoleCandidates: vi.fn(),
    loadRoleCandidateDetail: loadMock,
  };
  return { loadMock, port };
}

describe("loadRoleCandidates", () => {
  it("passes the exact command to the port and returns its outcome unchanged", async () => {
    const loaded: LoadRoleCandidatesOutcome = Object.freeze({
      outcome: "loaded",
      rows: [],
      summary: Object.freeze({
        filteredTotal: 0,
        limit: 50,
        offset: 0,
        pageCount: 0,
        roleId: command.roleId,
        stateCounts: Object.freeze({
          client_approved: 0,
          client_passed: 0,
          cpl_approved: 0,
          cpl_rejected: 0,
          hired: 0,
          in_sequence: 0,
          interviewing: 0,
          introduced: 0,
          offer: 0,
          offer_declined: 0,
          published: 0,
          rejected_by_client: 0,
          replied: 0,
          scheduled: 0,
          submitted: 0,
          surfaced: 0,
        }),
        total: 0,
      }),
    });
    const { loadMock, port } = portReturning(loaded);

    await expect(loadRoleCandidates(port, command)).resolves.toBe(loaded);
    expect(loadMock).toHaveBeenCalledExactlyOnceWith(command);
  });

  it.each(["actor_forbidden", "invalid_request", "role_not_found"] as const)(
    "returns the %s refusal unchanged",
    async (outcome) => {
      const { port } = portReturning({ outcome });

      await expect(loadRoleCandidates(port, command)).resolves.toEqual({
        outcome,
      });
    },
  );

  it("passes a state filter through to the port", async () => {
    const filtered = { ...command, offset: 50, state: "cpl_approved" } as const;
    const { loadMock, port } = portReturning({ outcome: "role_not_found" });

    await loadRoleCandidates(port, filtered);

    expect(loadMock).toHaveBeenCalledExactlyOnceWith(filtered);
  });

  it("lets a port failure reach the caller", async () => {
    const port: RoleCandidatesPort = {
      loadRoleCandidates: vi
        .fn<RoleCandidatesPort["loadRoleCandidates"]>()
        .mockRejectedValue(new Error("synthetic")),
      loadRoleCandidateDetail: vi.fn(),
    };

    await expect(loadRoleCandidates(port, command)).rejects.toThrow(
      "synthetic",
    );
  });

  it("caps a page at the size the database door accepts", () => {
    expect(roleCandidatesMaximumPageSize).toBe(100);
  });
});

describe("loadRoleCandidateDetail", () => {
  it("passes the exact command to the port and returns its outcome unchanged", async () => {
    const loaded: LoadRoleCandidateDetailOutcome = Object.freeze({
      detail: Object.freeze({
        candidacyId: detailCommand.candidacyId,
        currentCompanyName: "Northwind",
        currentState: "surfaced",
        currentTitle: "Staff Engineer",
        foundBy: null,
        fullName: "Ada Pipeline",
        headline: null,
        history: Object.freeze([
          Object.freeze({
            actorDisplayName: null,
            actorKind: "system",
            fromState: null,
            occurredAt: new Date("2026-09-01T10:00:00Z"),
            sequenceNumber: 1,
            toState: "surfaced",
          }),
        ]),
        linkedinOnly: false,
        origin: "autonomous_sourcing",
        profile: null,
        score: null,
        stateSince: new Date("2026-09-01T10:00:00Z"),
        tier: null,
      }),
      outcome: "loaded",
    });
    const { loadMock, port } = detailPortReturning(loaded);

    await expect(loadRoleCandidateDetail(port, detailCommand)).resolves.toBe(
      loaded,
    );
    expect(loadMock).toHaveBeenCalledExactlyOnceWith(detailCommand);
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "role_not_found",
  ] as const)("returns the %s refusal unchanged", async (outcome) => {
    const { port } = detailPortReturning({ outcome });

    await expect(loadRoleCandidateDetail(port, detailCommand)).resolves.toEqual(
      { outcome },
    );
  });

  it("lets a port failure reach the caller", async () => {
    const port: RoleCandidatesPort = {
      loadRoleCandidates: vi.fn(),
      loadRoleCandidateDetail: vi
        .fn<RoleCandidatesPort["loadRoleCandidateDetail"]>()
        .mockRejectedValue(new Error("synthetic")),
    };

    await expect(loadRoleCandidateDetail(port, detailCommand)).rejects.toThrow(
      "synthetic",
    );
  });

  it("names every kind of actor the event store records", () => {
    expect(roleCandidateHistoryActorKinds).toEqual([
      "member",
      "person",
      "external_user",
      "system",
      "provider",
    ]);
  });
});

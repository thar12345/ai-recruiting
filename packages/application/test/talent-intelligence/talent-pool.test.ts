import { describe, expect, it, vi } from "vitest";

import {
  findPersonalDataMatches,
  talentPoolMatchMaximum,
  talentPoolMatchReasonKeys,
  type TalentRoleBriefInputs,
} from "@provena/domain";

import {
  loadRolePoolMatches,
  loadRolePoolMatchesForMember,
  loadTalentPool,
  loadTalentPoolForMember,
  prepareRolePoolMatches,
  refreshTalentPoolPage,
  type LoadRolePoolMatchesPortResult,
  type PersonProfileRefreshWorkerPort,
  type TalentPoolMatch,
  type TalentPoolMatchesAnswer,
  type TalentPoolMemberPort,
  type TalentPoolWorkerPort,
  type TalentRoleBriefMemberPort,
  type TalentRoleBriefSource,
} from "../../src/index.js";

const syntheticPersonalData = {
  emailAddress: "synthetic.candidate@example.com",
  phoneNumber: "+1 (415) 555-0139",
};

/** The text detectors find nothing in what a use case returns, the location text included. */
function expectNoPersonalText(value: unknown): void {
  expect(findPersonalDataMatches(JSON.stringify(value))).toEqual([]);
}

type RequestPort =
  PersonProfileRefreshWorkerPort["requestPersonProfileRefreshForPoolMatch"];

const roleId = "33333333-3333-4333-8333-333333333333";
const correlationId = "99999999-9999-4999-8999-999999999999";
const actor = {
  actorAuthUserId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  actorMemberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};

function inputs(
  overrides: Partial<TalentRoleBriefInputs> = {},
  locationRules: readonly string[] = ["Based in the US or Canada"],
): TalentRoleBriefInputs {
  return {
    approved: {
      locationRules: locationRules.map((text, index) => ({
        key: `location_rule:${String(index)}`,
        text,
      })),
      mustHaves: [{ key: "must_have:0", text: "Five years of closing" }],
      seniorityBand: {
        levelMax: "lead",
        levelMin: "senior",
        yearsMax: 12,
        yearsMin: 5,
      },
      source: {
        approvedAt: new Date("2026-11-01T10:00:00.000Z"),
        kind: "role_brain",
        versionId: "11111111-1111-4111-8111-111111111111",
        versionNumber: 3,
      },
      targetCompanies: [],
    },
    clientStage: null,
    companyDomain: "client.example",
    companyId: "22222222-2222-4222-8222-222222222222",
    companyName: "Client Co",
    functionCorrection: "sales",
    roleId,
    roleTitle: "Account Executive",
    ...overrides,
  };
}

function briefs(value: TalentRoleBriefInputs | null): TalentRoleBriefSource {
  return {
    readTalentRoleBriefInputs: vi.fn(async () =>
      value === null
        ? ({ outcome: "role_not_found" } as const)
        : ({ inputs: value, outcome: "found" } as const),
    ),
  };
}

function memberBriefs(
  value: TalentRoleBriefInputs | null,
  forbidden = false,
): Pick<TalentRoleBriefMemberPort, "readTalentRoleBriefInputsForMember"> {
  return {
    readTalentRoleBriefInputsForMember: vi.fn(async () =>
      forbidden
        ? ({ outcome: "actor_forbidden" } as const)
        : value === null
          ? ({ outcome: "role_not_found" } as const)
          : ({
              correctionLockVersion: 0,
              inputs: value,
              outcome: "found",
            } as const),
    ),
  };
}

const person = (n: number) =>
  `66666666-6666-4666-8666-${String(n).padStart(12, "0")}`;

function match(n: number, overrides: Partial<TalentPoolMatch> = {}) {
  return {
    endedBy: "client_passed",
    endedOn: "2026-03",
    endedReasonCodes: ["too_senior"],
    endedReasonList: "slack_client_pass_reasons",
    entryId: `55555555-5555-4555-8555-${String(n).padStart(12, "0")}`,
    freshness: "fresh",
    furthestStage: "sent_to_client",
    kind: "second_in_line",
    lastJob: {
      functionKey: "sales",
      seniorityMax: "senior",
      seniorityMin: "mid",
    },
    locationText: "Austin, TX",
    originKind: {
      functionKey: "sales",
      seniorityMax: "lead",
      seniorityMin: "senior",
    },
    originRoleFilled: false,
    originRoleId: null,
    ownClient: false,
    personId: person(n),
    profileFreshAt: new Date("2026-11-20T10:00:00.000Z"),
    ...overrides,
  } satisfies TalentPoolMatch;
}

function answer(
  matches: readonly TalentPoolMatch[],
  overrides: Partial<TalentPoolMatchesAnswer> = {},
): TalentPoolMatchesAnswer {
  return {
    candidateCount: matches.length + 3,
    excluded: {
      alreadyInRole: 1,
      beforeRevisit: 0,
      notFound: 0,
      recentlyContacted: 2,
      suppressed: 0,
      worksAtClient: 0,
    },
    matches,
    policyVersion: 1,
    recentContactDays: 90,
    roleId,
    roleKind: {
      functionKey: "sales",
      seniorityMax: "lead",
      seniorityMin: "senior",
    },
    staleAfterDays: 120,
    truncatedCount: 0,
    ...overrides,
  };
}

const loaded = (
  value: TalentPoolMatchesAnswer,
): LoadRolePoolMatchesPortResult => ({ answer: value, outcome: "loaded" });

function workerDoors(result: LoadRolePoolMatchesPortResult) {
  return {
    loadRolePoolMatches: vi.fn(async () => result),
  } satisfies Pick<TalentPoolWorkerPort, "loadRolePoolMatches">;
}

describe("refreshTalentPoolPage", () => {
  it("makes one door call with the page size and passes the counts through", async () => {
    const page = {
      awaitingRecordCount: 1,
      closedCount: 0,
      openedCount: 2,
      outcome: "refreshed",
      pageFull: true,
      passComplete: false,
      readCount: 500,
      unchangedCount: 40,
      updatedCount: 1,
    } as const;
    const doors = { refreshTalentPoolEntries: vi.fn(async () => page) };
    await expect(refreshTalentPoolPage({ doors })).resolves.toEqual(page);
    expect(doors.refreshTalentPoolEntries).toHaveBeenCalledExactlyOnceWith({
      limit: 500,
    });
  });

  it("passes busy through", async () => {
    const doors = {
      refreshTalentPoolEntries: vi.fn(
        async () => ({ outcome: "busy" }) as const,
      ),
    };
    await expect(refreshTalentPoolPage({ doors })).resolves.toEqual({
      outcome: "busy",
    });
  });
});

describe("loadRolePoolMatches", () => {
  it("makes no call for a Role id that is not one", async () => {
    const source = briefs(inputs());
    const doors = workerDoors(loaded(answer([])));
    await expect(
      loadRolePoolMatches({ briefs: source, doors }, { roleId: "role" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(source.readTalentRoleBriefInputs).not.toHaveBeenCalled();
    expect(doors.loadRolePoolMatches).not.toHaveBeenCalled();
  });

  it("answers a Role that has no brief without asking the pool", async () => {
    const doors = workerDoors(loaded(answer([])));
    await expect(
      loadRolePoolMatches({ briefs: briefs(null), doors }, { roleId }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    expect(doors.loadRolePoolMatches).not.toHaveBeenCalled();
  });

  it("answers a brief that is not ready with what it lacks, without asking the pool", async () => {
    const doors = workerDoors(loaded(answer([])));
    const result = await loadRolePoolMatches(
      { briefs: briefs(inputs({ approved: null })), doors },
      { roleId },
    );
    expect(result).toEqual({
      missing: ["approved_role_brain", "seniority_band"],
      outcome: "role_not_ready",
    });
    expect(doors.loadRolePoolMatches).not.toHaveBeenCalled();
  });

  it("asks the pool for the most it returns and says a Role the pool calls not ready has nothing missing from its brief", async () => {
    const doors = workerDoors({ outcome: "role_not_ready" });
    await expect(
      loadRolePoolMatches({ briefs: briefs(inputs()), doors }, { roleId }),
    ).resolves.toEqual({ missing: [], outcome: "role_not_ready" });
    expect(doors.loadRolePoolMatches).toHaveBeenCalledExactlyOnceWith({
      limit: 200,
      roleId,
    });
  });

  it.each(["role_not_found", "invalid_request"] as const)(
    "passes %s from the pool through",
    async (outcome) => {
      await expect(
        loadRolePoolMatches(
          { briefs: briefs(inputs()), doors: workerDoors({ outcome }) },
          { roleId },
        ),
      ).resolves.toEqual({ outcome });
    },
  );

  it("says the kind is pending when the recorded kind is not the brief's function or band", async () => {
    for (const roleKind of [
      {
        functionKey: "engineering",
        seniorityMax: "lead",
        seniorityMin: "senior",
      },
      { functionKey: "sales", seniorityMax: "lead", seniorityMin: "mid" },
      { functionKey: "sales", seniorityMax: "manager", seniorityMin: "senior" },
    ] as const) {
      await expect(
        loadRolePoolMatches(
          {
            briefs: briefs(inputs()),
            doors: workerDoors(loaded(answer([match(1)], { roleKind }))),
          },
          { roleId },
        ),
      ).resolves.toEqual({ outcome: "role_kind_pending" });
    }
  });

  it("drops a match whose country the brief rules out, keeps one whose location it cannot read, and never returns the location text", async () => {
    const result = await loadRolePoolMatches(
      {
        briefs: briefs(inputs()),
        doors: workerDoors(
          loaded(
            answer([
              match(1, { locationText: "Austin, TX" }),
              match(2, { locationText: "Paris, France" }),
              match(3, { locationText: "Greater Boston Area" }),
              match(4, { locationText: null }),
              match(5, { locationText: "Toronto, Canada" }),
              match(6, {
                locationText: `${syntheticPersonalData.emailAddress} ${syntheticPersonalData.phoneNumber}`,
              }),
            ]),
          ),
        ),
      },
      { roleId },
    );
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") throw new Error();
    expect(result.served.matches.map((served) => served.personId)).toEqual([
      person(1),
      person(3),
      person(4),
      person(5),
      person(6),
    ]);
    expect(result.served.matches.map((served) => served.location)).toEqual([
      "compatible",
      "unchecked",
      "unchecked",
      "compatible",
      "unchecked",
    ]);
    expect(result.served.excluded).toEqual({
      alreadyInRole: 1,
      beforeRevisit: 0,
      locationIncompatible: 1,
      notFound: 0,
      recentlyContacted: 2,
      suppressed: 0,
      worksAtClient: 0,
    });
    const text = JSON.stringify(result);
    for (const location of [
      "Austin",
      "Paris",
      "Boston",
      "Toronto",
      syntheticPersonalData.emailAddress,
      syntheticPersonalData.phoneNumber,
    ]) {
      expect(text).not.toContain(location);
    }
    expect(text).not.toContain("locationText");
    for (const served of result.served.matches) {
      expect(Object.keys(served)).not.toContain("locationText");
    }
    expectNoPersonalText(result);
  });

  it("keeps every match when the brief has no location rule, and treats a rule it cannot read as unchecked", async () => {
    const people = [
      match(1, { locationText: "Paris, France" }),
      match(2, { locationText: "Austin, TX" }),
    ];
    const none = await loadRolePoolMatches(
      {
        briefs: briefs(inputs({}, [])),
        doors: workerDoors(loaded(answer(people))),
      },
      { roleId },
    );
    const unreadable = await loadRolePoolMatches(
      {
        briefs: briefs(inputs({}, ["Not in India", "Remote in Europe"])),
        doors: workerDoors(loaded(answer(people))),
      },
      { roleId },
    );
    for (const result of [none, unreadable]) {
      expect(result.outcome).toBe("loaded");
      if (result.outcome !== "loaded") throw new Error();
      expect(result.served.matches).toHaveLength(2);
      expect(result.served.excluded.locationIncompatible).toBe(0);
    }
    if (none.outcome === "loaded") {
      expect(none.served.matches.map((served) => served.location)).toEqual([
        "compatible",
        "compatible",
      ]);
    }
    if (unreadable.outcome === "loaded") {
      expect(
        unreadable.served.matches.map((served) => served.location),
      ).toEqual(["unchecked", "unchecked"]);
    }
  });

  it("keeps at most a hundred matches after the location rule, counting everyone it dropped", async () => {
    const people = Array.from({ length: 130 }, (_, index) =>
      match(index + 1, {
        locationText: index % 13 === 0 ? "Paris, France" : "Austin, TX",
      }),
    );
    const result = await loadRolePoolMatches(
      {
        briefs: briefs(inputs()),
        doors: workerDoors(loaded(answer(people))),
      },
      { roleId },
    );
    if (result.outcome !== "loaded") throw new Error();
    expect(result.served.matches).toHaveLength(talentPoolMatchMaximum);
    expect(result.served.excluded.locationIncompatible).toBe(10);
    expect(result.served.matches[0]!.personId).toBe(person(2));
    expect(
      result.served.matches.some((served) => served.personId === person(1)),
    ).toBe(false);
  });

  it("names each reason with a template key that is one of the 26", async () => {
    const result = await loadRolePoolMatches(
      {
        briefs: briefs(inputs()),
        doors: workerDoors(
          loaded(
            answer([
              match(1, { originRoleFilled: true }),
              match(2, {
                endedBy: "rejected_by_client",
                furthestStage: "interviewed",
              }),
              match(3, {
                endedBy: "not_now_reply",
                endedReasonCodes: ["bad_timing"],
                endedReasonList: "triage_not_interested_chips",
                furthestStage: "cpl_approved",
                kind: "not_now",
              }),
            ]),
          ),
        ),
      },
      { roleId },
    );
    if (result.outcome !== "loaded") throw new Error();
    expect(result.served.matches.map((served) => served.reasonKey)).toEqual([
      "second_in_line.sent_to_client.role_filled",
      "second_in_line.interviewed.rejected_by_client",
      "not_now",
    ]);
    for (const served of result.served.matches) {
      expect(talentPoolMatchReasonKeys).toContain(served.reasonKey);
    }
  });

  it("does not change what the database said about freshness, the origin Role or the counts", async () => {
    const result = await loadRolePoolMatches(
      {
        briefs: briefs(inputs()),
        doors: workerDoors(
          loaded(
            answer(
              [
                match(1, { freshness: "stale" }),
                match(2, {
                  ownClient: true,
                  originRoleId: roleId.replace("3", "4"),
                }),
              ],
              { truncatedCount: 7 },
            ),
          ),
        ),
      },
      { roleId },
    );
    if (result.outcome !== "loaded") throw new Error();
    expect(result.served.candidateCount).toBe(5);
    expect(result.served.truncatedCount).toBe(7);
    expect(result.served.matches[0]!.freshness).toBe("stale");
    expect(result.served.matches[0]!.originRoleId).toBeNull();
    expect(result.served.matches[1]!.originRoleId).not.toBeNull();
  });
});

describe("loadRolePoolMatchesForMember", () => {
  const memberDoors = (
    result: Awaited<
      ReturnType<TalentPoolMemberPort["loadRolePoolMatchesForMember"]>
    >,
  ) => ({
    loadRolePoolMatchesForMember: vi.fn(async () => result),
  });

  it("makes no call for a Role id or an actor that is not one", async () => {
    const source = memberBriefs(inputs());
    const doors = memberDoors(loaded(answer([])));
    await expect(
      loadRolePoolMatchesForMember({ briefs: source, doors }, actor, {
        roleId: "role",
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      loadRolePoolMatchesForMember(
        { briefs: source, doors },
        { actorAuthUserId: actor.actorAuthUserId, actorMemberId: "member" },
        { roleId },
      ),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(source.readTalentRoleBriefInputsForMember).not.toHaveBeenCalled();
    expect(doors.loadRolePoolMatchesForMember).not.toHaveBeenCalled();
  });

  it("passes an inactive Member and a missing Role through from the brief", async () => {
    const doors = memberDoors(loaded(answer([])));
    await expect(
      loadRolePoolMatchesForMember(
        { briefs: memberBriefs(null, true), doors },
        actor,
        { roleId },
      ),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    await expect(
      loadRolePoolMatchesForMember(
        { briefs: memberBriefs(null), doors },
        actor,
        { roleId },
      ),
    ).resolves.toEqual({ outcome: "role_not_found" });
    expect(doors.loadRolePoolMatchesForMember).not.toHaveBeenCalled();
  });

  it("passes an inactive Member through from the door", async () => {
    await expect(
      loadRolePoolMatchesForMember(
        {
          briefs: memberBriefs(inputs()),
          doors: memberDoors({ outcome: "actor_forbidden" }),
        },
        actor,
        { roleId },
      ),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
  });

  it("applies the location rule and removes the location text for a Member too", async () => {
    const doors = memberDoors(
      loaded(
        answer([
          match(1, { locationText: "Paris, France" }),
          match(2, { locationText: "Austin, TX" }),
        ]),
      ),
    );
    const result = await loadRolePoolMatchesForMember(
      { briefs: memberBriefs(inputs()), doors },
      actor,
      { roleId },
    );
    if (result.outcome !== "loaded") throw new Error();
    expect(result.served.matches.map((served) => served.personId)).toEqual([
      person(2),
    ]);
    expect(JSON.stringify(result)).not.toContain("Austin");
    expect(doors.loadRolePoolMatchesForMember).toHaveBeenCalledExactlyOnceWith(
      actor,
      { limit: 200, roleId },
    );
  });

  it("says the kind is pending for a Member too", async () => {
    await expect(
      loadRolePoolMatchesForMember(
        {
          briefs: memberBriefs(inputs()),
          doors: memberDoors(
            loaded(
              answer([], {
                roleKind: {
                  functionKey: "legal",
                  seniorityMax: "lead",
                  seniorityMin: "senior",
                },
              }),
            ),
          ),
        },
        actor,
        { roleId },
      ),
    ).resolves.toEqual({ outcome: "role_kind_pending" });
  });
});

describe("prepareRolePoolMatches", () => {
  const now = () => new Date("2026-11-30T23:59:59.000Z");
  const refreshed = (outcome: string) =>
    ({ nextEligibleAt: null, outcome, reason: null, refresh: null }) as never;

  function dependencies(
    matches: readonly TalentPoolMatch[],
    request = vi.fn<RequestPort>(async () => refreshed("requested")),
  ) {
    return {
      briefs: briefs(inputs()),
      doors: workerDoors(loaded(answer(matches))),
      now,
      refreshes: { requestPersonProfileRefreshForPoolMatch: request },
    };
  }

  it("passes every outcome that is not a loaded answer through, asking for nothing", async () => {
    const request = vi.fn<RequestPort>(async () => refreshed("requested"));
    await expect(
      prepareRolePoolMatches(
        {
          briefs: briefs(inputs({ approved: null })),
          doors: workerDoors(loaded(answer([]))),
          refreshes: { requestPersonProfileRefreshForPoolMatch: request },
        },
        { correlationId, roleId },
      ),
    ).resolves.toMatchObject({ outcome: "role_not_ready" });
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses a correlation id that is not one before any call", async () => {
    const deps = dependencies([match(1)]);
    await expect(
      prepareRolePoolMatches(deps, { correlationId: "nope", roleId }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(deps.doors.loadRolePoolMatches).not.toHaveBeenCalled();
  });

  it("returns only fresh matches as ready and asks for a refresh of the stale ones only", async () => {
    const request = vi.fn<RequestPort>(async () => refreshed("requested"));
    const result = await prepareRolePoolMatches(
      dependencies(
        [
          match(1, { freshness: "fresh" }),
          match(2, { freshness: "stale" }),
          match(3, { freshness: "refresh_pending" }),
          match(4, { freshness: "stale" }),
        ],
        request,
      ),
      { correlationId, roleId },
    );
    if (result.outcome !== "prepared") throw new Error();
    expect(result.ready.map((served) => served.personId)).toEqual([person(1)]);
    expect(result.awaitingRefreshCount).toBe(3);
    expect(result.refreshRequestedCount).toBe(2);
    expect(result.refreshRefusedCounts).toEqual({});
    expect(request.mock.calls.map(([call]) => call)).toEqual([
      {
        correlationId,
        idempotencyKey: `talent-pool:${roleId}:${person(2)}:2026-11-30`,
        personId: person(2),
        roleId,
      },
      {
        correlationId,
        idempotencyKey: `talent-pool:${roleId}:${person(4)}:2026-11-30`,
        personId: person(4),
        roleId,
      },
    ]);
  });

  it("asks for at most twenty-five refreshes in a call, and counts a request already queued as requested", async () => {
    const request = vi.fn<RequestPort>(async () =>
      refreshed("already_requested"),
    );
    const result = await prepareRolePoolMatches(
      dependencies(
        Array.from({ length: 30 }, (_, index) =>
          match(index + 1, { freshness: "stale" }),
        ),
        request,
      ),
      { correlationId, roleId },
    );
    if (result.outcome !== "prepared") throw new Error();
    expect(request).toHaveBeenCalledTimes(25);
    expect(result.refreshRequestedCount).toBe(25);
    expect(result.awaitingRefreshCount).toBe(30);
    expect(result.ready).toEqual([]);
  });

  it("counts what the profile refresh refused, by its outcome", async () => {
    const outcomes = [
      "suppressed",
      "recently_checked",
      "suppressed",
      "requested",
    ];
    const request = vi.fn<RequestPort>(async () =>
      refreshed(outcomes.shift()!),
    );
    const result = await prepareRolePoolMatches(
      dependencies(
        [1, 2, 3, 4].map((n) => match(n, { freshness: "stale" })),
        request,
      ),
      { correlationId, roleId },
    );
    if (result.outcome !== "prepared") throw new Error();
    expect(result.refreshRefusedCounts).toEqual({
      recently_checked: 1,
      suppressed: 2,
    });
    expect(result.refreshRequestedCount).toBe(1);
  });

  it("asks for nothing when no match is stale, and carries the counts the pool gave", async () => {
    const request = vi.fn<RequestPort>(async () => refreshed("requested"));
    const result = await prepareRolePoolMatches(
      dependencies(
        [match(1), match(2, { freshness: "refresh_pending" })],
        request,
      ),
      { correlationId, roleId },
    );
    if (result.outcome !== "prepared") throw new Error();
    expect(request).not.toHaveBeenCalled();
    expect(result.candidateCount).toBe(5);
    expect(result.truncatedCount).toBe(0);
    expect(result.excluded.locationIncompatible).toBe(0);
    expect(result.excluded.recentlyContacted).toBe(2);
  });

  it("tells the caller how many people lay beyond the scan ceiling", async () => {
    const request = vi.fn<RequestPort>(async () => refreshed("requested"));
    const result = await prepareRolePoolMatches(
      {
        ...dependencies([match(1)], request),
        doors: workerDoors(loaded(answer([match(1)], { truncatedCount: 12 }))),
      },
      { correlationId, roleId },
    );
    if (result.outcome !== "prepared") throw new Error();
    expect(result.truncatedCount).toBe(12);
  });

  it("asks only for people the location rule kept", async () => {
    const request = vi.fn<RequestPort>(async () => refreshed("requested"));
    await prepareRolePoolMatches(
      dependencies(
        [
          match(1, { freshness: "stale", locationText: "Paris, France" }),
          match(2, { freshness: "stale", locationText: "Austin, TX" }),
        ],
        request,
      ),
      { correlationId, roleId },
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("leaves no personal data in what it returns", async () => {
    const result = await prepareRolePoolMatches(
      dependencies([match(1, { freshness: "stale" })]),
      { correlationId, roleId },
    );
    expectNoPersonalText(result);
    expect(JSON.stringify(result)).not.toContain("Austin");
  });
});

describe("loadTalentPool", () => {
  const query = {
    afterEntryId: null,
    kind: null,
    limit: 50,
    personId: null,
    status: "open",
  } as const;
  const page = {
    outcome: "loaded",
    page: { entries: [], nextAfterEntryId: null },
  } as const;

  it("passes a valid request to the door and its answer back", async () => {
    const doors = { loadTalentPool: vi.fn(async () => page) };
    await expect(loadTalentPool({ doors }, query)).resolves.toEqual(page);
    expect(doors.loadTalentPool).toHaveBeenCalledExactlyOnceWith(query);
  });

  it.each([
    ["a status that is not one", { ...query, status: "weird" as never }],
    ["a kind that is not one", { ...query, kind: "weird" as never }],
    ["a limit of none", { ...query, limit: 0 }],
    ["a limit above two hundred", { ...query, limit: 201 }],
    ["a limit that is not whole", { ...query, limit: 1.5 }],
    ["a person that is not an id", { ...query, personId: "person" }],
    ["a cursor that is not an id", { ...query, afterEntryId: "entry" }],
  ])("makes no call for %s", async (_label, bad) => {
    const doors = { loadTalentPool: vi.fn(async () => page) };
    await expect(loadTalentPool({ doors }, bad)).resolves.toEqual({
      outcome: "invalid_request",
    });
    expect(doors.loadTalentPool).not.toHaveBeenCalled();
  });

  it("makes no call for a Member id that is not one, and passes an inactive Member through", async () => {
    const doors = {
      loadTalentPoolForMember: vi.fn(async () => ({
        outcome: "actor_forbidden" as const,
      })),
    };
    await expect(
      loadTalentPoolForMember(
        { doors },
        { actorAuthUserId: "x", actorMemberId: actor.actorMemberId },
        query,
      ),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(doors.loadTalentPoolForMember).not.toHaveBeenCalled();
    await expect(
      loadTalentPoolForMember({ doors }, actor, query),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    expect(doors.loadTalentPoolForMember).toHaveBeenCalledExactlyOnceWith(
      actor,
      query,
    );
  });
});

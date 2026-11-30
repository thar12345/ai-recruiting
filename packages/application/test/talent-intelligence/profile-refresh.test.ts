import { describe, expect, it, vi } from "vitest";

import {
  findPersonalDataMatches,
  type CareerHistoryInput,
  type CareerHistoryJob,
} from "@provena/domain";

import {
  endAbandonedPersonProfileRefreshes,
  loadPersonProfileRefreshesForMember,
  personProfileRefreshStepBatchSize,
  queueReadyPoolProfileRefreshes,
  readyPoolQueueLimit,
  requestPersonProfileRefreshForMember,
  requestPersonProfileRefreshForPoolMatch,
  runPersonProfileRefreshStep,
  type BeginPersonProfileRefreshPortResult,
  type ClaimPersonProfileRefreshesPortResult,
  type PersonProfileRefreshFetchOutcome,
  type PersonProfileRefreshProviderPort,
  type PersonProfileRefreshWorkerPort,
  type ReadProfileCareerHistoryPortResult,
  type RecordPersonProfileRefreshPortResult,
} from "../../src/index.ts";

const id = (n: number) =>
  `7e1f${String(n).padStart(4, "0")}-b3c4-4d5e-9f60-a7b8c9d0e1f2`;
const now = new Date("2026-11-30T10:00:00.000Z");
const correlationId = id(900);
const profileUrl = "https://www.linkedin.com/in/synthetic-refresh-person";

/** The search projection of one person, as Crustdata's person enrich answers it. */
function personData(
  employer: { id: number; name: string; domain: string | null; start: string },
  over: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    basic_profile: {
      current_title: "Engineer",
      headline: "Builds things",
      location: "Toronto",
      name: "Synthetic Person",
    },
    crustdata_person_id: "4242",
    experience: {
      employment_details: {
        current: [
          {
            company_website: employer.domain,
            crustdata_company_id: employer.id,
            name: employer.name,
            start_date: `${employer.start}-01T00:00:00`,
            title: "Engineer",
          },
        ],
        past: [],
      },
    },
    social_handles: {
      professional_network_identifier: { profile_url: profileUrl },
    },
    ...over,
  };
}

const acme = {
  domain: "acme.example.test",
  id: 1,
  name: "Acme",
  start: "2022-03",
} as const;
const globex = {
  domain: "globex.example.test",
  id: 2,
  name: "Globex",
  start: "2026-08",
} as const;

function job(overrides: Partial<CareerHistoryJob> = {}): CareerHistoryJob {
  return {
    employerDomain: null,
    employerName: "Acme",
    endDate: null,
    providerCompanyId: "1",
    source: "current",
    sourceIndex: 0,
    startDate: { precision: "month", value: "2022-03" },
    title: "Engineer",
    ...overrides,
  };
}

function history(
  jobs: readonly CareerHistoryJob[],
  overrides: Partial<CareerHistoryInput> = {},
): CareerHistoryInput {
  return {
    jobs,
    provider: "crust",
    schemaVersion: 4,
    truncated: false,
    ...overrides,
  };
}

const admitted = (
  previousHistory: CareerHistoryInput | null = history([job()]),
): BeginPersonProfileRefreshPortResult => ({
  linkedinUrl: profileUrl,
  nextEligibleAt: null,
  outcome: "admitted",
  previousHistory,
  previousSnapshotId: id(500),
  resultCode: null,
});

const notAdmitted = (
  outcome: BeginPersonProfileRefreshPortResult["outcome"],
  over: Partial<BeginPersonProfileRefreshPortResult> = {},
): BeginPersonProfileRefreshPortResult => ({
  linkedinUrl: null,
  nextEligibleAt: null,
  outcome,
  previousHistory: null,
  previousSnapshotId: null,
  resultCode: null,
  ...over,
});

const claimOf = (
  ...refreshIds: readonly string[]
): ClaimPersonProfileRefreshesPortResult => ({
  interruptedCount: 0,
  outcome: "claimed",
  refreshes: refreshIds.map((refreshId) => ({
    refreshId,
    requestedFor: "member" as const,
  })),
});

const recorded = (
  refreshOutcome: RecordPersonProfileRefreshPortResult["refreshOutcome"],
  resultCode: RecordPersonProfileRefreshPortResult["resultCode"] = null,
): RecordPersonProfileRefreshPortResult => ({
  outcome: "recorded",
  refreshOutcome,
  resultCode,
});

type DoorScript = Readonly<{
  claims?: readonly ClaimPersonProfileRefreshesPortResult[];
  begins?: readonly BeginPersonProfileRefreshPortResult[];
  histories?: readonly ReadProfileCareerHistoryPortResult[];
  records?: readonly RecordPersonProfileRefreshPortResult[];
}>;

function setup(script: DoorScript, provider: PersonProfileRefreshProviderPort) {
  const claims = [...(script.claims ?? [])];
  const begins = [...(script.begins ?? [])];
  const histories = [...(script.histories ?? [])];
  const records = [...(script.records ?? [])];
  const doors = {
    beginPersonProfileRefresh: vi.fn(async () => {
      const next = begins.shift();
      if (next === undefined) throw new Error("no scripted begin");
      return next;
    }),
    claimPersonProfileRefreshes: vi.fn(async () => {
      const next = claims.shift();
      if (next === undefined) throw new Error("no scripted claim");
      return next;
    }),
    readProfileCareerHistory: vi.fn(async () => {
      const next = histories.shift();
      if (next === undefined) throw new Error("no scripted history");
      return next;
    }),
    recordPersonProfileRefresh: vi.fn<
      PersonProfileRefreshWorkerPort["recordPersonProfileRefresh"]
    >(async () => {
      const next = records.shift();
      if (next === undefined) throw new Error("no scripted record");
      return next;
    }),
  } satisfies Pick<
    PersonProfileRefreshWorkerPort,
    | "beginPersonProfileRefresh"
    | "claimPersonProfileRefreshes"
    | "readProfileCareerHistory"
    | "recordPersonProfileRefresh"
  >;
  return {
    doors,
    run: (excluded: readonly string[] = []) =>
      runPersonProfileRefreshStep(
        { doors, now: () => now, provider },
        { correlationId, excludedRefreshIds: excluded },
      ),
  };
}

const providerOf = (
  ...answers: readonly PersonProfileRefreshFetchOutcome[]
): PersonProfileRefreshProviderPort & { calls: () => number } => {
  const queue = [...answers];
  let calls = 0;
  return {
    calls: () => calls,
    refresh: async () => {
      calls += 1;
      const next = queue.shift();
      if (next === undefined) throw new Error("no scripted answer");
      return next;
    },
  };
};

const readHistory = (
  value: CareerHistoryInput | null,
): ReadProfileCareerHistoryPortResult => ({
  history: value,
  outcome: "read",
});

describe("a step that refreshes a profile", () => {
  it("claims a batch of five at most", () => {
    expect(personProfileRefreshStepBatchSize).toBe(5);
  });

  it("records a changed profile with its normalised row and no move", async () => {
    const provider = providerOf({
      creditsUsedMilli: 1000,
      outcome: "matched",
      personData: personData(acme),
    });
    const { doors, run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        histories: [readHistory(history([job({ title: "Staff Engineer" })]))],
        records: [recorded("changed")],
      },
      provider,
    );
    const result = await run();
    expect(result).toMatchObject({
      counts: { admitted: 1, changed: 1, claimed: 1, moved: 0 },
      excluded: [id(1)],
      outcome: "continue",
      sleepUntil: null,
      stopReason: null,
    });
    const command = doors.recordPersonProfileRefresh.mock.calls[0]![0];
    expect(command).toMatchObject({
      answer: "matched",
      creditsUsedMilli: 1000,
      move: null,
      refreshId: id(1),
    });
    if (command.answer !== "matched") throw new Error("expected matched");
    expect(Object.keys(command.row).sort()).toEqual([
      "contentChecksum",
      "currentCompanyName",
      "currentTitle",
      "firstName",
      "fullName",
      "headline",
      "lastName",
      "linkedinUrl",
      "photoUrl",
      "profileJson",
      "providerPersonId",
    ]);
    expect(command.row.providerPersonId).toBe("4242");
    expect(command.row.linkedinUrl).toBe(profileUrl);
    expect(command.row.contentChecksum).toMatch(/^[0-9a-f]{64}$/u);
    expect(doors.readProfileCareerHistory).toHaveBeenCalledWith({
      profileJson: command.row.profileJson,
      provider: "crust",
      schemaVersion: 4,
    });
  });

  it("asks Crustdata once, for the canonical URL the door gave", async () => {
    const refresh = vi.fn(async () => ({
      creditsUsedMilli: null,
      outcome: "not_found" as const,
    }));
    const { run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        records: [recorded("not_found")],
      },
      { refresh },
    );
    await run();
    expect(refresh).toHaveBeenCalledTimes(1);
    const [url, context] = refresh.mock.calls[0] as unknown as [
      string,
      { correlationId: string; deadline: Date },
    ];
    expect(url).toBe(profileUrl);
    expect(context.correlationId).toBe(correlationId);
    expect(context.deadline.toISOString()).toBe("2026-11-30T10:00:30.000Z");
  });

  it("records an identical profile as unchanged", async () => {
    const { run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        histories: [readHistory(history([job()]))],
        records: [recorded("unchanged")],
      },
      providerOf({
        creditsUsedMilli: null,
        outcome: "matched",
        personData: personData(acme),
      }),
    );
    expect((await run()).counts).toMatchObject({ changed: 0, unchanged: 1 });
  });

  it("sends the move when the current employer changed", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        histories: [
          readHistory(
            history([
              job({
                employerDomain: "globex.example.test",
                employerName: "Globex",
                providerCompanyId: "2",
                startDate: { precision: "month", value: "2026-08" },
              }),
              job({
                endDate: { precision: "month", value: "2026-07" },
                source: "past",
                sourceIndex: 0,
              }),
            ]),
          ),
        ],
        records: [recorded("moved")],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: personData(globex),
      }),
    );
    const result = await run();
    expect(result.counts).toMatchObject({ moved: 1, moveNotStored: 0 });
    const command = doors.recordPersonProfileRefresh.mock.calls[0]![0];
    if (command.answer !== "matched") throw new Error("expected matched");
    expect(command.move).toEqual({
      fromDomain: null,
      fromName: "Acme",
      fromProvider: "crust",
      fromProviderCompanyId: "1",
      movedMonth: "2026-08-01",
      toDomain: "globex.example.test",
      toName: "Globex",
      toProviderCompanyId: "2",
    });
  });

  it("stores a paid, valid profile and records the move with no month when the profile dates the new job outside the door's range", async () => {
    for (const value of ["2031-01", "1850-05"]) {
      const { doors, run } = setup(
        {
          begins: [admitted()],
          claims: [claimOf(id(1))],
          histories: [
            readHistory(
              history([
                job({
                  employerDomain: "globex.example.test",
                  employerName: "Globex",
                  providerCompanyId: "2",
                  startDate: { precision: "month", value },
                }),
                job({
                  endDate: { precision: "month", value: "2026-07" },
                  source: "past",
                  sourceIndex: 0,
                }),
              ]),
            ),
          ],
          records: [recorded("moved")],
        },
        providerOf({
          creditsUsedMilli: 1000,
          outcome: "matched",
          personData: personData(globex),
        }),
      );
      const result = await run();
      expect(result.counts).toMatchObject({
        failed: 0,
        moveNotStored: 0,
        moved: 1,
      });
      expect(doors.recordPersonProfileRefresh).toHaveBeenCalledTimes(1);
      const command = doors.recordPersonProfileRefresh.mock.calls[0]![0];
      if (command.answer !== "matched") throw new Error("expected matched");
      expect(command.move).toMatchObject({
        movedMonth: null,
        toName: "Globex",
      });
    }
  });

  it("counts a move the database did not store", async () => {
    const { run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        histories: [
          readHistory(
            history([
              job({
                employerName: "Globex",
                providerCompanyId: "2",
                startDate: { precision: "month", value: "2026-08" },
              }),
            ]),
          ),
        ],
        records: [recorded("changed")],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: personData(globex),
      }),
    );
    expect((await run()).counts).toMatchObject({
      changed: 1,
      moveNotStored: 1,
      moved: 0,
    });
  });

  it("sends no move when an Exa history and the new history name the employer alike", async () => {
    const { doors, run } = setup(
      {
        begins: [
          admitted(
            history(
              [job({ employerName: "  ACME   Co ", providerCompanyId: "x1" })],
              { provider: "exa", schemaVersion: 5 },
            ),
          ),
        ],
        claims: [claimOf(id(1))],
        histories: [
          readHistory(
            history([job({ employerName: "acme co", providerCompanyId: "9" })]),
          ),
        ],
        records: [recorded("changed")],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: personData({ ...acme, id: 9, name: "acme co" }),
      }),
    );
    await run();
    const command = doors.recordPersonProfileRefresh.mock.calls[0]![0];
    if (command.answer !== "matched") throw new Error("expected matched");
    expect(command.move).toBeNull();
  });

  it("sends no move when the person had no readable previous history or the new one cannot be read", async () => {
    const none = setup(
      {
        begins: [admitted(null)],
        claims: [claimOf(id(1))],
        histories: [readHistory(history([job({ employerName: "Globex" })]))],
        records: [recorded("changed")],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: personData(globex),
      }),
    );
    await none.run();
    const first = none.doors.recordPersonProfileRefresh.mock.calls[0]![0];
    if (first.answer !== "matched") throw new Error("expected matched");
    expect(first.move).toBeNull();
    const unreadable = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        histories: [readHistory(null)],
        records: [recorded("changed")],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: personData(globex),
      }),
    );
    await unreadable.run();
    const second =
      unreadable.doors.recordPersonProfileRefresh.mock.calls[0]![0];
    if (second.answer !== "matched") throw new Error("expected matched");
    expect(second.move).toBeNull();
  });

  it("uses the URL it asked for when the answer carries none", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        histories: [readHistory(history([job()]))],
        records: [recorded("changed")],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: personData(acme, { social_handles: {} }),
      }),
    );
    await run();
    const command = doors.recordPersonProfileRefresh.mock.calls[0]![0];
    if (command.answer !== "matched") throw new Error("expected matched");
    expect(command.row.linkedinUrl).toBe(profileUrl);
  });

  it("settles a person Crustdata does not return, and one it redacted", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted(), admitted()],
        claims: [claimOf(id(1), id(2))],
        records: [recorded("not_found"), recorded("not_found")],
      },
      providerOf(
        { creditsUsedMilli: 0, outcome: "not_found" },
        { creditsUsedMilli: null, outcome: "redacted" },
      ),
    );
    const result = await run();
    expect(result.counts.notFound).toBe(2);
    expect(doors.recordPersonProfileRefresh.mock.calls.map(([c]) => c)).toEqual(
      [
        { answer: "not_found", creditsUsedMilli: 0, refreshId: id(1) },
        { answer: "redacted", creditsUsedMilli: null, refreshId: id(2) },
      ],
    );
  });

  it("records a profile the normaliser refuses as payload_refused, charged what Crustdata reported", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        records: [recorded(null, "payload_refused")],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: { basic_profile: {} },
      }),
    );
    const result = await run();
    expect(result.counts.failed).toBe(1);
    expect(doors.readProfileCareerHistory).not.toHaveBeenCalled();
    expect(doors.recordPersonProfileRefresh).toHaveBeenCalledWith({
      answer: "failed",
      creditsUsedMilli: 1000,
      errorCode: "payload_refused",
      refreshId: id(1),
    });
  });

  it("settles a stored answer the door refuses as payload_refused instead of leaving it dispatching", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        histories: [readHistory(history([job()]))],
        records: [
          {
            outcome: "invalid_request",
            refreshOutcome: null,
            resultCode: null,
          },
          recorded(null, "payload_refused"),
        ],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: personData(acme),
      }),
    );
    const result = await run();
    expect(result.counts.failed).toBe(1);
    expect(doors.recordPersonProfileRefresh).toHaveBeenCalledTimes(2);
    expect(doors.recordPersonProfileRefresh.mock.calls[1]![0]).toEqual({
      answer: "failed",
      creditsUsedMilli: 1000,
      errorCode: "payload_refused",
      refreshId: id(1),
    });
  });

  it("settles a failed call and an ambiguous one", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted(), admitted()],
        claims: [claimOf(id(1), id(2))],
        records: [
          recorded(null, "provider_failed"),
          recorded(null, "provider_timeout"),
        ],
      },
      providerOf(
        {
          creditsUsedMilli: 1000,
          errorCode: "provider_response_malformed",
          outcome: "failed",
        },
        {
          creditsUsedMilli: null,
          errorCode: "provider_timeout",
          outcome: "ambiguous",
        },
      ),
    );
    const result = await run();
    expect(result.counts).toMatchObject({ ambiguous: 1, failed: 1 });
    expect(doors.recordPersonProfileRefresh.mock.calls.map(([c]) => c)).toEqual(
      [
        {
          answer: "failed",
          creditsUsedMilli: 1000,
          errorCode: "provider_response_malformed",
          refreshId: id(1),
        },
        {
          answer: "ambiguous",
          creditsUsedMilli: null,
          errorCode: "provider_timeout",
          refreshId: id(2),
        },
      ],
    );
  });

  it("settles a call that threw as unreadable", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        records: [recorded(null, "provider_unavailable")],
      },
      {
        refresh: async () => {
          throw new Error("socket closed");
        },
      },
    );
    await run();
    expect(doors.recordPersonProfileRefresh).toHaveBeenCalledWith({
      answer: "ambiguous",
      creditsUsedMilli: null,
      errorCode: "provider_unavailable",
      refreshId: id(1),
    });
  });

  it("releases a request the provider refused before any charge and leaves it out of the run", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        records: [
          { outcome: "released", refreshOutcome: null, resultCode: null },
        ],
      },
      providerOf({
        errorCode: "provider_unavailable",
        outcome: "refused",
        retryAfterMs: null,
      }),
    );
    const result = await run();
    expect(result).toMatchObject({
      counts: { released: 1 },
      excluded: [id(1)],
      outcome: "continue",
    });
    expect(doors.recordPersonProfileRefresh).toHaveBeenCalledWith({
      answer: "refused",
      errorCode: "provider_unavailable",
      refreshId: id(1),
      retryAfterMs: null,
    });
  });

  it("sleeps until a rate-limited provider's retry-after, and stops when it asks for more than an hour", async () => {
    const sleeping = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        records: [
          { outcome: "released", refreshOutcome: null, resultCode: null },
        ],
      },
      providerOf({
        errorCode: "provider_rate_limited",
        outcome: "refused",
        retryAfterMs: 90_000.7,
      }),
    );
    const slept = await sleeping.run();
    expect(slept).toMatchObject({
      outcome: "sleep",
      sleepUntil: "2026-11-30T10:01:30.000Z",
    });
    expect(sleeping.doors.recordPersonProfileRefresh).toHaveBeenCalledWith({
      answer: "refused",
      errorCode: "provider_rate_limited",
      refreshId: id(1),
      retryAfterMs: 90_000,
    });
    const stopping = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        records: [
          { outcome: "released", refreshOutcome: null, resultCode: null },
        ],
      },
      providerOf({
        errorCode: "provider_rate_limited",
        outcome: "refused",
        retryAfterMs: 2 * 60 * 60 * 1000,
      }),
    );
    expect(await stopping.run()).toMatchObject({
      outcome: "stopped",
      stopReason: "provider_rate_limited",
    });
  });

  it("stops the run on an account-level refusal, after recording it", async () => {
    const { doors, run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1), id(2))],
        records: [
          { outcome: "released", refreshOutcome: null, resultCode: null },
        ],
      },
      providerOf({
        errorCode: "provider_credits_exhausted",
        outcome: "refused",
        retryAfterMs: null,
      }),
    );
    const result = await run();
    expect(result).toMatchObject({
      outcome: "stopped",
      stopReason: "provider_credits_exhausted",
    });
    expect(doors.beginPersonProfileRefresh).toHaveBeenCalledTimes(1);
  });

  it("stops at the cap and leaves the rest of the claim untouched", async () => {
    const provider = providerOf({
      creditsUsedMilli: null,
      outcome: "not_found",
    });
    const { doors, run } = setup(
      {
        begins: [admitted(), notAdmitted("cap_reached")],
        claims: [claimOf(id(1), id(2), id(3))],
        records: [recorded("not_found")],
      },
      provider,
    );
    const result = await run();
    expect(result).toMatchObject({
      counts: { admitted: 1, claimed: 2, notFound: 1 },
      outcome: "stopped",
      stopReason: "cap_reached",
    });
    expect(result.excluded).toEqual([id(1), id(2)]);
    expect(doors.beginPersonProfileRefresh).toHaveBeenCalledTimes(2);
    expect(provider.calls()).toBe(1);
  });

  it("stops at the daily share without a call", async () => {
    const provider = providerOf();
    const { run } = setup(
      {
        begins: [notAdmitted("daily_limit_reached")],
        claims: [claimOf(id(1))],
      },
      provider,
    );
    expect(await run()).toMatchObject({
      outcome: "stopped",
      stopReason: "daily_limit_reached",
    });
    expect(provider.calls()).toBe(0);
  });

  it("sleeps until the pacing allows the call and keeps the request in the claim", async () => {
    const provider = providerOf();
    const { run } = setup(
      {
        begins: [
          notAdmitted("waiting", {
            nextEligibleAt: new Date("2026-11-30T10:00:04.000Z"),
          }),
        ],
        claims: [claimOf(id(1))],
      },
      provider,
    );
    const result = await run();
    expect(result).toMatchObject({
      excluded: [],
      outcome: "sleep",
      sleepUntil: "2026-11-30T10:00:04.000Z",
    });
    expect(provider.calls()).toBe(0);
  });

  it("stops instead of sleeping for the rest of a long pacing hold", async () => {
    const { run } = setup(
      {
        begins: [
          notAdmitted("waiting", {
            nextEligibleAt: new Date("2026-11-30T13:00:00.000Z"),
          }),
        ],
        claims: [claimOf(id(1))],
      },
      providerOf(),
    );
    expect(await run()).toMatchObject({
      outcome: "stopped",
      stopReason: "provider_rate_limited",
    });
  });

  it("counts an ended request and goes on with the next", async () => {
    const provider = providerOf({
      creditsUsedMilli: null,
      outcome: "not_found",
    });
    const { run } = setup(
      {
        begins: [
          notAdmitted("ended", { resultCode: "suppressed" }),
          notAdmitted("not_eligible"),
          notAdmitted("not_found"),
          admitted(),
        ],
        claims: [claimOf(id(1), id(2), id(3), id(4))],
        records: [recorded("not_found")],
      },
      provider,
    );
    const result = await run();
    expect(result.counts).toMatchObject({ admitted: 1, claimed: 4, ended: 1 });
    expect(result.excluded).toEqual([id(1), id(2), id(3), id(4)]);
    expect(provider.calls()).toBe(1);
  });

  it("is done when nothing is claimed, and counts the calls a claim interrupted", async () => {
    const empty = setup(
      { claims: [{ interruptedCount: 2, outcome: "empty", refreshes: [] }] },
      providerOf(),
    );
    expect(await empty.run()).toMatchObject({
      counts: { claimed: 0, interrupted: 2 },
      outcome: "done",
      stopReason: "nothing_left",
    });
    const claimed = setup(
      {
        begins: [notAdmitted("not_eligible")],
        claims: [
          {
            interruptedCount: 1,
            outcome: "claimed",
            refreshes: [{ refreshId: id(1), requestedFor: "member" }],
          },
        ],
      },
      providerOf(),
    );
    expect((await claimed.run()).counts.interrupted).toBe(1);
  });

  it("passes the excluded requests to the claim, the latest 500 at most", async () => {
    const excluded = Array.from({ length: 600 }, (_unused, n) => id(n + 1));
    const { doors, run } = setup(
      { claims: [{ interruptedCount: 0, outcome: "empty", refreshes: [] }] },
      providerOf(),
    );
    const result = await run(excluded);
    expect(doors.claimPersonProfileRefreshes).toHaveBeenCalledWith({
      excludedRefreshIds: excluded.slice(-500),
      limit: 5,
    });
    expect(result.excluded).toEqual(excluded.slice(-500));
  });

  it("throws on a door that answers what it should not, so the step is retried", async () => {
    await expect(
      setup({ claims: [{ outcome: "invalid_request" }] }, providerOf()).run(),
    ).rejects.toThrow("person_profile_refresh_claim_refused");
    await expect(
      setup(
        { begins: [notAdmitted("invalid_request")], claims: [claimOf(id(1))] },
        providerOf(),
      ).run(),
    ).rejects.toThrow("person_profile_refresh_admission_invalid");
    await expect(
      setup(
        { begins: [notAdmitted("admitted")], claims: [claimOf(id(1))] },
        providerOf(),
      ).run(),
    ).rejects.toThrow("person_profile_refresh_admission_invalid");
    await expect(
      setup(
        { begins: [notAdmitted("waiting")], claims: [claimOf(id(1))] },
        providerOf(),
      ).run(),
    ).rejects.toThrow("person_profile_refresh_admission_invalid");
    await expect(
      setup(
        {
          begins: [admitted()],
          claims: [claimOf(id(1))],
          records: [
            {
              outcome: "invalid_request",
              refreshOutcome: null,
              resultCode: null,
            },
          ],
        },
        providerOf({ creditsUsedMilli: null, outcome: "not_found" }),
      ).run(),
    ).rejects.toThrow("person_profile_refresh_settlement_refused");
    await expect(
      setup(
        {
          begins: [admitted()],
          claims: [claimOf(id(1))],
          records: [
            { outcome: "not_found", refreshOutcome: null, resultCode: null },
          ],
        },
        providerOf({ creditsUsedMilli: null, outcome: "not_found" }),
      ).run(),
    ).rejects.toThrow("person_profile_refresh_missing");
  });

  it("throws when a door fails after the call, leaving the request dispatching for the claim to end", async () => {
    const provider = providerOf({
      creditsUsedMilli: null,
      outcome: "not_found",
    });
    const { doors, run } = setup(
      { begins: [admitted()], claims: [claimOf(id(1))] },
      provider,
    );
    doors.recordPersonProfileRefresh.mockRejectedValueOnce(
      new Error("connection reset"),
    );
    await expect(run()).rejects.toThrow("connection reset");
    expect(provider.calls()).toBe(1);
  });

  it("returns nothing a person could be named by", async () => {
    const { run } = setup(
      {
        begins: [admitted()],
        claims: [claimOf(id(1))],
        histories: [
          readHistory(
            history([
              job({
                employerName: "Globex",
                providerCompanyId: "2",
                startDate: { precision: "month", value: "2026-08" },
              }),
            ]),
          ),
        ],
        records: [recorded("moved")],
      },
      providerOf({
        creditsUsedMilli: 1000,
        outcome: "matched",
        personData: personData(globex),
      }),
    );
    const result = await run();
    expect(findPersonalDataMatches(JSON.stringify(result))).toEqual([]);
    const text = JSON.stringify(result);
    for (const secret of [
      "Synthetic Person",
      "synthetic-refresh-person",
      "Globex",
      "Acme",
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(result).sort()).toEqual([
      "counts",
      "excluded",
      "outcome",
      "sleepUntil",
      "stopReason",
    ]);
    expect(Object.isFrozen(result)).toBe(true);
  });
});

describe("the Member, pool and queue use cases", () => {
  const actor = { actorAuthUserId: id(2), actorMemberId: id(1) };
  const answer = {
    nextEligibleAt: null,
    outcome: "requested" as const,
    reason: null,
    refresh: null,
  };

  it("passes a well-formed Member request to the door", async () => {
    const requestPersonProfileRefresh = vi.fn(async () => answer);
    const command = {
      ...actor,
      correlationId: id(9),
      idempotencyKey: "ask-1",
      personId: id(3),
      roleId: null,
    };
    expect(
      await requestPersonProfileRefreshForMember(
        { port: { requestPersonProfileRefresh } },
        command,
      ),
    ).toBe(answer);
    expect(requestPersonProfileRefresh).toHaveBeenCalledWith(command);
  });

  it("refuses a malformed Member request without a call", async () => {
    const requestPersonProfileRefresh = vi.fn(async () => answer);
    const port = { requestPersonProfileRefresh };
    const good = {
      ...actor,
      correlationId: id(9),
      idempotencyKey: "ask-1",
      personId: id(3),
      roleId: id(4),
    };
    for (const bad of [
      { ...good, actorMemberId: "nope" },
      { ...good, actorAuthUserId: "" },
      { ...good, personId: "nope" },
      { ...good, roleId: "nope" },
      { ...good, correlationId: "nope" },
      { ...good, idempotencyKey: "" },
      { ...good, idempotencyKey: "k".repeat(129) },
    ]) {
      expect(await requestPersonProfileRefreshForMember({ port }, bad)).toEqual(
        {
          nextEligibleAt: null,
          outcome: "invalid_request",
          reason: null,
          refresh: null,
        },
      );
    }
    expect(requestPersonProfileRefresh).not.toHaveBeenCalled();
    await requestPersonProfileRefreshForMember(
      { port },
      { ...good, idempotencyKey: "k".repeat(128) },
    );
    expect(requestPersonProfileRefresh).toHaveBeenCalledTimes(1);
  });

  it("loads a person's refreshes and refuses a malformed id locally", async () => {
    const loadPersonProfileRefreshes = vi.fn(async () => ({
      outcome: "person_not_found" as const,
    }));
    await loadPersonProfileRefreshesForMember(
      { port: { loadPersonProfileRefreshes } },
      { ...actor, personId: id(3) },
    );
    expect(loadPersonProfileRefreshes).toHaveBeenCalledTimes(1);
    expect(
      await loadPersonProfileRefreshesForMember(
        { port: { loadPersonProfileRefreshes } },
        { ...actor, personId: "nope" },
      ),
    ).toEqual({ outcome: "person_not_found" });
    expect(loadPersonProfileRefreshes).toHaveBeenCalledTimes(1);
  });

  it("asks for the pool, with a Role", async () => {
    const poolDoor = vi.fn(async () => answer);
    const port = { requestPersonProfileRefreshForPoolMatch: poolDoor };
    const command = {
      correlationId: id(9),
      idempotencyKey: "match-1",
      personId: id(3),
      roleId: id(4),
    };
    await requestPersonProfileRefreshForPoolMatch({ port }, command);
    expect(poolDoor).toHaveBeenCalledWith(command);
    expect(
      (
        await requestPersonProfileRefreshForPoolMatch(
          { port },
          { ...command, roleId: "nope" },
        )
      ).outcome,
    ).toBe("invalid_request");
    expect(poolDoor).toHaveBeenCalledTimes(1);
  });

  it("tops up the Ready pool with one door call and names nobody", async () => {
    const queueDoor = vi.fn(async () => ({
      outcome: "queued" as const,
      queuedCount: 3,
    }));
    const result = await queueReadyPoolProfileRefreshes_({
      queueReadyPoolProfileRefreshes: queueDoor,
    });
    expect(result).toEqual({ outcome: "queued", queuedCount: 3 });
    expect(queueDoor).toHaveBeenCalledWith({
      correlationId,
      limit: readyPoolQueueLimit,
    });
    expect(readyPoolQueueLimit).toBe(25);
    await expect(
      queueReadyPoolProfileRefreshes_({
        queueReadyPoolProfileRefreshes: async () => ({
          outcome: "invalid_request",
          queuedCount: null,
        }),
      }),
    ).rejects.toThrow("person_profile_refresh_queue_refused");
  });
});

function queueReadyPoolProfileRefreshes_(
  doors: Pick<PersonProfileRefreshWorkerPort, "queueReadyPoolProfileRefreshes">,
) {
  return queueReadyPoolProfileRefreshes({ doors }, { correlationId });
}

describe("endAbandonedPersonProfileRefreshes", () => {
  it("asks the claim door for one request it never works and reports what was interrupted", async () => {
    const claimPersonProfileRefreshes = vi.fn(async () => ({
      interruptedCount: 3,
      outcome: "empty" as const,
      refreshes: [] as const,
    }));
    const result = await endAbandonedPersonProfileRefreshes({
      doors: { claimPersonProfileRefreshes },
    });
    expect(result).toEqual({ interruptedCount: 3 });
    expect(claimPersonProfileRefreshes).toHaveBeenCalledTimes(1);
    expect(claimPersonProfileRefreshes).toHaveBeenCalledWith({
      excludedRefreshIds: [],
      limit: 1,
    });
  });

  it("throws when the door refuses, so the run retries", async () => {
    await expect(
      endAbandonedPersonProfileRefreshes({
        doors: {
          claimPersonProfileRefreshes: async () => ({
            outcome: "invalid_request" as const,
          }),
        },
      }),
    ).rejects.toThrow("person_profile_refresh_claim_refused");
  });
});

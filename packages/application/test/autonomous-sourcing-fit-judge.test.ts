import type {
  AutonomousSourcingBrief,
  AutonomousSourcingFitRejection,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  buildAutonomousSourcingFitJudgeRequest,
  closeAutonomousSourcingFitJudgeStageStep,
  pinAutonomousSourcingFitJudgePrompt,
  rankAutonomousSourcingFitCandidates,
  runAutonomousSourcingFitJudgeStep,
  toAutonomousSourcingFitProfile,
  type AutonomousSourcingFitJudgeCandidate,
  type AutonomousSourcingFitJudgeOutcome,
  type AutonomousSourcingFitJudgePendingBatch,
  type AutonomousSourcingFitJudgeRequest,
  type AutonomousSourcingFitJudgeStepDependencies,
  type BeginAutonomousSourcingFitJudgementCommand,
  type BeginAutonomousSourcingFitJudgementPortResult,
  type LoadAutonomousSourcingFitJudgeExamplesPortResult,
  type SettleAutonomousSourcingFitJudgementCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);
const now = new Date("2026-11-30T10:00:00.000Z");

const band = {
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
} as const;

const brief: AutonomousSourcingBrief = {
  antiPatterns: [
    { id: "a1", sourceKey: "anti_pattern:1", text: "Only agency work" },
  ],
  company: {
    growth: [{ text: "Doubled headcount last year" }],
    sellsTo: [{ text: "Banks and wallets" }],
    stage: {
      fundingTotalUsd: 50_000_000,
      growthBasisPoints: 12_000,
      headcount: 300,
      latestRound: "Series B",
    },
    stageAndFunding: [{ text: "A Series B company" }],
    whatTheyDo: [{ text: "Card payment processing" }],
  },
  locationRule: [
    { sourceKey: "location_rule:1", text: "London or remote in the UK" },
  ],
  mustHaves: [
    { id: "m1", sourceKey: "must_have:1", text: "Runs payment systems" },
    {
      id: "m2",
      sourceKey: "must_have:2",
      text: "Has owned an on-call rotation",
    },
  ],
  namedCompanies: [{ sourceKey: "target-1", text: "Aurora Pay" }],
  niceToHaves: [
    {
      id: "n1",
      sourceKey: "nice_to_have:1",
      text: "Maintains an open-source library",
    },
  ],
  role: { companyId: id(90), id: id(91), title: "Payments Engineer" },
  schemaVersion: 1,
  seniority: {
    band,
    texts: [{ sourceKey: "seniority:1", text: "Senior level" }],
  },
  targetBackgrounds: [{ sourceKey: "target_background:1", text: "Fintech" }],
};

const secrets = [
  "Zed Quill",
  "zed-quill",
  "photo.example.test",
  "zed@example.test",
  "Employer Description Text",
];

const profileJson = {
  currentCompanyName: "Employer One",
  currentEmployerDescriptionStored: "Employer Description Text",
  currentEmployment: [
    {
      companyId: 4242,
      employerName: "Employer One",
      endDate: null,
      providerCompanyId: "prov-4242",
      startDate: { precision: "month", value: "2019-01" },
      title: "Senior Payments Engineer",
    },
  ],
  currentTitle: "Senior Payments Engineer",
  email: "zed@example.test",
  fullName: "Zed Quill",
  headline: "Payments",
  linkedinUrl: "https://linkedin.example.test/in/zed-quill",
  location: "London",
  pastEmployment: [
    {
      companyId: 77,
      employerName: "Earlier Co",
      endDate: { precision: "month", value: "2018-12" },
      startDate: { precision: "month", value: "2014-01" },
      title: "Engineer",
    },
  ],
  photoUrl: "https://photo.example.test/zed.png",
  profileText:
    "Ran the payment ledger for six years. Owned the on-call rotation. Maintainer of a Kafka client library.",
  schemaVersion: 4,
  schools: [{ endYear: 2012, name: "State University", startYear: 2008 }],
  signal: "open to work",
} as const;

const persona = {
  educationLevel: "bachelor",
  employment: "current",
  experienceYears: { max: 8, min: 3 },
  locations: ["London"],
  minTenureMonths: 12,
  pastEmployers: ["Brightwell"],
  sourceCompanies: ["Aurora Pay"],
  titles: ["Payments Engineer"],
};

const goodAnswer = {
  antiPatterns: [],
  confidence: "high",
  mustHaves: [
    {
      basis: "stated",
      id: "m1",
      inference: null,
      quotes: ["Ran the payment ledger for six years"],
      reading: "met",
    },
    {
      basis: "stated",
      id: "m2",
      inference: null,
      quotes: ["Owned the on-call rotation"],
      reading: "met",
    },
  ],
  niceToHaves: [
    {
      id: "n1",
      quotes: ["Maintainer of a Kafka client library"],
      reading: "met",
    },
  ],
  reason: "The profile shows payment systems work.",
  stillToCheck: "Confirm the notice period.",
  verdict: "strong",
};
// A quote that is not on the profile: code rejects it and asks once more.
const badQuoteAnswer = {
  ...goodAnswer,
  mustHaves: [
    { ...goodAnswer.mustHaves[0]!, quotes: ["Ran payments on the moon"] },
    goodAnswer.mustHaves[1]!,
  ],
};
// A protected answer: thrown out, and the profile retried from scratch.
const protectedAnswer = { ...goodAnswer, reason: "A young engineer." };

function succeeded(output: unknown): AutonomousSourcingFitJudgeOutcome {
  return {
    inputTokenCount: 1000,
    outcome: "succeeded",
    output,
    outputTokenCount: 500,
    usage: null,
  };
}
function failed(
  errorCode: Extract<
    AutonomousSourcingFitJudgeOutcome,
    { outcome: "failed" }
  >["errorCode"],
): AutonomousSourcingFitJudgeOutcome {
  return { errorCode, outcome: "failed", retryable: false };
}

type World = {
  deps: AutonomousSourcingFitJudgeStepDependencies;
  settled: SettleAutonomousSourcingFitJudgementCommand[];
  begun: BeginAutonomousSourcingFitJudgementCommand[];
  /** The examples door's calls: the batch, its claim token and the AI run of the call. */
  exampleLoads: { aiRunId: string; batchClaimToken: string; batchId: string }[];
  requests: AutonomousSourcingFitJudgeRequest[];
  planned: string[][];
  released: number;
  clockMs: { value: number };
};

/**
 * A round in memory that answers the way the doors do: a batch is one result with two attempts of up
 * to two calls, a repair request leaves it queued, a judged answer persists it, and a second failed
 * attempt does too.
 */
function world(
  script:
    | readonly AutonomousSourcingFitJudgeOutcome[]
    | ((
        request: AutonomousSourcingFitJudgeRequest,
        call: number,
      ) => AutonomousSourcingFitJudgeOutcome),
  options: {
    candidates?: readonly AutonomousSourcingFitJudgeCandidate[];
    pending?: readonly AutonomousSourcingFitJudgePendingBatch[];
    limit?: number;
    planned?: boolean;
    persona?: typeof persona | null;
    refuse?: (
      command: BeginAutonomousSourcingFitJudgementCommand,
      call: number,
    ) => string | null;
    settleOutcome?: "stale" | "invalid_request";
    callMilliseconds?: number;
    budgetMilliseconds?: number;
    waveSize?: number;
    claim?: "busy" | "stale" | "not_found";
    loadOutcome?: "prompt_unavailable";
    repairUnavailable?: boolean;
    /** What the examples door answers, by call number from 0. */
    examples?: (
      call: number,
    ) => LoadAutonomousSourcingFitJudgeExamplesPortResult;
  } = {},
): World {
  const candidates = options.candidates ?? [];
  const batches = new Map<
    string,
    {
      attempts: number;
      resultId: string;
      status: string;
      lastRun: string;
      turn: number;
    }
  >();
  const pendingList =
    options.pending ??
    candidates.map((candidate, index) => ({
      attemptCount: 0,
      batchId: id(1000 + index),
      batchIndex: index,
      resultId: candidate.resultId,
    }));
  for (const batch of pendingList) {
    batches.set(batch.batchId, {
      attempts: batch.attemptCount,
      lastRun: "",
      resultId: batch.resultId,
      status: "queued",
      turn: 0,
    });
  }
  const state: World = {
    begun: [],
    clockMs: { value: now.getTime() },
    deps: undefined as never,
    exampleLoads: [],
    planned: [],
    released: 0,
    requests: [],
    settled: [],
  };
  let planned = options.planned ?? false;
  let begins = 0;
  let calls = 0;
  const judge = vi.fn(async (request: AutonomousSourcingFitJudgeRequest) => {
    state.requests.push(request);
    state.clockMs.value += options.callMilliseconds ?? 0;
    const call = calls;
    calls += 1;
    return typeof script === "function"
      ? script(request, call)
      : (script[call] ?? failed("provider_unknown_failure"));
  });
  const doors = {
    beginAutonomousSourcingFitJudgement: vi.fn(
      async (
        command: BeginAutonomousSourcingFitJudgementCommand,
      ): Promise<BeginAutonomousSourcingFitJudgementPortResult> => {
        state.begun.push(command);
        const refusal = options.refuse?.(command, begins) ?? null;
        begins += 1;
        if (refusal !== null)
          return {
            outcome: refusal,
          } as BeginAutonomousSourcingFitJudgementPortResult;
        const batch = batches.get(command.batchId)!;
        if (
          command.repairOfAiRunId !== null &&
          options.repairUnavailable === true
        ) {
          return { outcome: "repair_unavailable" };
        }
        if (command.repairOfAiRunId === null) {
          if (batch.attempts >= 2 || batch.status === "persisted")
            return { outcome: "already_settled" };
          batch.attempts += 1;
          batch.turn = 1;
        } else {
          batch.turn = 2;
        }
        batch.status = "claimed";
        batch.lastRun = id(5000 + begins);
        return {
          attemptNumber: batch.attempts,
          batchClaimToken: id(4000 + begins),
          brief,
          briefId: id(60),
          aiRunId: batch.lastRun,
          examples: [],
          jsonSchema: { type: "object" },
          learnings: ["Prefers fintech experience", "Likes a young team", ""],
          learningsVersionId: null,
          model: "gpt-6-sol",
          outcome: "admitted",
          persona: options.persona === undefined ? persona : options.persona,
          personaVersionId: id(61),
          projectionVersion: 2,
          promptTemplate: "Judge one profile.",
          promptVersionId: id(62),
          reasoningEffort: "high",
          row: {
            profileJson,
            profileSnapshotId: id(63),
            resultId: batch.resultId,
          },
          seniorityBand: band,
          turn: batch.turn as 1 | 2,
        };
      },
    ),
    claimAutonomousSourcingPersonaCycle: vi.fn(async () =>
      options.claim === "busy"
        ? ({ outcome: "busy", retryAt: "2026-11-30T10:05:00.000Z" } as const)
        : options.claim !== undefined
          ? ({ outcome: options.claim } as const)
          : ({
              cycleId,
              claimToken,
              companyId: id(3),
              leaseExpiresAt: "2026-11-30T10:11:00.000Z",
              outcome: "claimed",
              pendingLookups: [],
              roleId: id(4),
            } as const),
    ),
    closeAutonomousSourcingFitJudgeStage: vi.fn(),
    loadAutonomousSourcingFitJudgeExamples: vi.fn(
      async (command: {
        aiRunId: string;
        batchClaimToken: string;
        batchId: string;
      }): Promise<LoadAutonomousSourcingFitJudgeExamplesPortResult> => {
        const call = state.exampleLoads.length;
        state.exampleLoads.push(command);
        return options.examples?.(call) ?? { examples: [], outcome: "loaded" };
      },
    ),
    loadAutonomousSourcingFitJudgeStage: vi.fn(async () => {
      if (options.loadOutcome === "prompt_unavailable")
        return { outcome: "prompt_unavailable" } as const;
      return {
        candidates: planned ? [] : candidates,
        limit: options.limit ?? 200,
        outcome: "loaded",
        pending: planned
          ? [...batches.entries()]
              .filter(
                ([, batch]) => batch.status === "queued" && batch.attempts < 2,
              )
              .map(([batchId, batch], index) => ({
                attemptCount: batch.attempts,
                batchId,
                batchIndex: index,
                resultId: batch.resultId,
              }))
          : [],
        planned,
      } as const;
    }),
    pinAutonomousSourcingFitJudgePrompt: vi.fn(),
    planAutonomousSourcingFitJudgements: vi.fn(
      async (command: { resultIds: readonly string[] }) => {
        state.planned.push([...command.resultIds]);
        planned = true;
        batches.clear();
        command.resultIds.forEach((resultId, index) => {
          batches.set(id(1000 + index), {
            attempts: 0,
            lastRun: "",
            resultId,
            status: "queued",
            turn: 0,
          });
        });
        return {
          outcome: "planned",
          plannedCount: command.resultIds.length,
          waitingCount: candidates.length - command.resultIds.length,
        } as const;
      },
    ),
    releaseAutonomousSourcingCycle: vi.fn(async () => {
      state.released += 1;
      return { outcome: "released" } as const;
    }),
    settleAutonomousSourcingFitJudgement: vi.fn(
      async (command: SettleAutonomousSourcingFitJudgementCommand) => {
        state.settled.push(command);
        if (options.settleOutcome !== undefined)
          return { outcome: options.settleOutcome } as const;
        const batch = [...batches.values()].find(
          (entry) => entry.lastRun === command.aiRunId,
        )!;
        const judged = command.row?.status === "judged";
        const verdict = judged
          ? (command.row as { verdict: string }).verdict
          : null;
        const invalid = command.row?.status === "invalid";
        const final =
          batch.attempts >= 2 &&
          (command.kind === "answered" || command.kind === "provider_failed");
        batch.status = judged || final ? "persisted" : "queued";
        return {
          batchStatus: batch.status as "queued" | "persisted",
          hiddenCount: verdict === "no" ? 1 : 0,
          invalidCount: invalid ? 1 : 0,
          judgedCount: judged ? 1 : 0,
          notJudgedCount: !judged && final ? 1 : 0,
          outcome: "settled",
          queuedCount: judged && verdict !== "no" ? 1 : 0,
        } as const;
      },
    ),
  };
  state.deps = {
    ...(options.budgetMilliseconds === undefined
      ? {}
      : { budgetMilliseconds: options.budgetMilliseconds }),
    ...(options.waveSize === undefined ? {} : { waveSize: options.waveSize }),
    clock: { now: () => now },
    doors: doors as never,
    judge: { judge },
    now: () => new Date(state.clockMs.value),
  };
  return state;
}

const candidate = (
  n: number,
  title: string | null,
  titles = ["Payments Engineer"],
): AutonomousSourcingFitJudgeCandidate => ({
  currentTitle: title,
  order: n,
  resultId: id(200 + n),
  titles,
});

describe("the fit profile", () => {
  it("keeps no company id, employer description, link, photo, name, school date or move signal", () => {
    const profile = toAutonomousSourcingFitProfile(profileJson as never);
    const text = JSON.stringify(profile);
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toMatch(
      /companyId|4242|open to work|signal|email|linkedin|photo|startYear|endYear/iu,
    );
    expect(Object.keys(profile as object)).toEqual([
      "currentCompanyName",
      "currentEmployment",
      "currentTitle",
      "headline",
      "location",
      "pastEmployment",
      "profileText",
      "schools",
    ]);
    expect(
      (profile as { currentEmployment: object[] }).currentEmployment[0],
    ).toEqual({
      employerName: "Employer One",
      endDate: null,
      startDate: { precision: "month", value: "2019-01" },
      title: "Senior Payments Engineer",
    });
    expect((profile as { schools: object[] }).schools).toEqual([
      { endDate: null, name: "State University", startDate: null },
    ]);
  });
});

describe("the request", () => {
  const source = (overrides = {}) => ({
    brief,
    examples: [],
    jsonSchema: { type: "object" },
    learnings: [
      "Prefers fintech experience",
      "A young team suits this Role",
      "  ",
      "Call 020 7946 0958 for details",
    ],
    model: "gpt-6-sol",
    persona,
    promptTemplate: "Judge one profile.",
    reasoningEffort: "high",
    row: { profileJson, profileSnapshotId: id(63), resultId: id(200) },
    seniorityBand: band,
    ...overrides,
  });

  it("holds one profile and exactly the six input keys, level by level", () => {
    const { request } = buildAutonomousSourcingFitJudgeRequest(source(), now);
    expect(Object.keys(request.input).sort()).toEqual([
      "brief",
      "examples",
      "learnings",
      "persona",
      "profile",
      "role",
    ]);
    expect(Object.keys(request.input.brief).sort()).toEqual([
      "antiPatterns",
      "company",
      "locationRule",
      "mustHaves",
      "niceToHaves",
      "seniority",
      "targetBackgrounds",
    ]);
    expect(Object.keys(request.input.brief.company).sort()).toEqual([
      "sellsTo",
      "stageAndFunding",
      "whatTheyDo",
    ]);
    expect(Object.keys(request.input.persona!).sort()).toEqual([
      "educationLevel",
      "employment",
      "experienceYears",
      "locations",
      "minTenureMonths",
      "pastEmployers",
      "sourceCompanies",
      "titles",
    ]);
    expect(request.input.role).toEqual({ title: "Payments Engineer" });
    expect(request.input.brief.mustHaves).toEqual([
      { id: "m1", text: "Runs payment systems" },
      { id: "m2", text: "Has owned an on-call rotation" },
    ]);
    expect(request.input.brief.niceToHaves).toEqual([
      { id: "n1", text: "Maintains an open-source library" },
    ]);
    expect(request.input.brief.antiPatterns).toEqual([
      { id: "a1", text: "Only agency work" },
    ]);
    expect(request.input.brief.company).toEqual({
      sellsTo: ["Banks and wallets"],
      stageAndFunding: ["A Series B company"],
      whatTheyDo: ["Card payment processing"],
    });
    expect(request.input.examples).toEqual([]);
    expect(request.repair).toBeNull();
  });

  it("never carries a move, openness, growth, funding, headcount or identity field or value", () => {
    const { request } = buildAutonomousSourcingFitJudgeRequest(source(), now);
    const text = JSON.stringify(request.input);
    expect(text).not.toMatch(
      /signal|openness|willing|likely to move|queue.first|score|layoffs|companyId|growthBasisPoints/iu,
    );
    for (const hidden of [
      ...secrets,
      "Doubled headcount last year",
      'Series B"',
      "12000",
      "50000000",

      "Persona label",
    ]) {
      expect(text).not.toContain(hidden);
    }
    // The persona's own prose is never an input.
    expect(text).not.toContain("rationale");
    expect(text).not.toContain("label");
  });

  it("sends no persona for a result no persona found", () => {
    const { request } = buildAutonomousSourcingFitJudgeRequest(
      source({ persona: null }),
      now,
    );
    expect(request.input.persona).toBeNull();
  });

  it("screens and masks the lessons and drops blank lines", () => {
    const { request } = buildAutonomousSourcingFitJudgeRequest(source(), now);
    expect(request.input.learnings).toHaveLength(2);
    expect(request.input.learnings[0]).toBe("Prefers fintech experience");
    expect(request.input.learnings.join(" ")).not.toContain("020 7946 0958");
    expect(request.input.learnings.join(" ")).not.toMatch(/young/iu);
  });

  it("maps the short ids back to the brief's stable keys and keeps the band out of the request", () => {
    const { context, request } = buildAutonomousSourcingFitJudgeRequest(
      source(),
      now,
    );
    expect(context.keys.get("m2")).toBe("must_have:2");
    expect(context.keys.get("n1")).toBe("nice_to_have:1");
    expect(context.keys.get("a1")).toBe("anti_pattern:1");
    expect(context.brief).toEqual({
      antiPatternIds: ["a1"],
      mustHaveIds: ["m1", "m2"],
      niceToHaveIds: ["n1"],
    });
    expect(context.seniority.fit).toBe("within");
    expect(JSON.stringify(request.input)).not.toContain("levelMin");
  });
});

describe("ranking", () => {
  it("puts the closest title first, keeps the door's order for ties and stops at the limit", () => {
    const ranked = rankAutonomousSourcingFitCandidates(
      [
        candidate(1, "Gardener"),
        candidate(2, "Payments Engineer"),
        candidate(3, "Gardener"),
        candidate(4, "Senior Payments Engineer"),
        candidate(5, null),
      ],
      4,
    );
    expect(ranked.map((entry) => entry.order)).toEqual([2, 4, 1, 3]);
    expect(
      rankAutonomousSourcingFitCandidates([candidate(1, "Gardener")], 0),
    ).toEqual([]);
  });
});

describe("the prompt gate", () => {
  it("answers available for a pin and a replay and passes the refusals through", async () => {
    const pin = (outcome: string) => ({
      pinAutonomousSourcingFitJudgePrompt: vi.fn(async () =>
        outcome === "pinned" || outcome === "replayed"
          ? { outcome, promptVersionId: id(9) }
          : { outcome },
      ) as never,
    });
    expect(
      await pinAutonomousSourcingFitJudgePrompt(pin("pinned"), { cycleId }),
    ).toBe("available");
    expect(
      await pinAutonomousSourcingFitJudgePrompt(pin("replayed"), { cycleId }),
    ).toBe("available");
    expect(
      await pinAutonomousSourcingFitJudgePrompt(pin("unavailable"), {
        cycleId,
      }),
    ).toBe("unavailable");
    expect(
      await pinAutonomousSourcingFitJudgePrompt(pin("stale"), { cycleId }),
    ).toBe("stale");
  });
});

describe("the step", () => {
  const one = [candidate(1, "Payments Engineer")];

  it("plans the best titles up to the limit, judges each profile in its own call and counts what the doors say", async () => {
    const w = world(
      [
        succeeded(goodAnswer),
        succeeded({
          ...goodAnswer,
          mustHaves: [
            { ...goodAnswer.mustHaves[0]!, quotes: [], reading: "cant_tell" },
            goodAnswer.mustHaves[1]!,
          ],
          niceToHaves: [{ id: "n1", quotes: [], reading: "cant_tell" }],
          verdict: "maybe",
        }),
      ],
      {
        candidates: [
          candidate(1, "Gardener"),
          candidate(2, "Payments Engineer"),
          candidate(3, "Senior Payments Engineer"),
        ],
        limit: 2,
      },
    );
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.planned).toEqual([[id(202), id(203)]]);
    expect(result).toMatchObject({
      calls: 2,
      hidden: 0,
      invalid: 0,
      judged: 2,
      notJudged: 0,
      outcome: "fit_done",
      pending: 0,
      planned: 2,
      queued: 2,
      repairTurns: 0,
      stopReason: null,
    });
    expect(w.requests).toHaveLength(2);
    for (const request of w.requests) {
      expect(
        JSON.stringify(request.input).match(/Ran the payment ledger/gu),
      ).toHaveLength(1);
    }
    expect(w.released).toBe(1);
  });

  it("stores what the model said and what code made of it, with the brief's stable keys", async () => {
    const w = world([succeeded(goodAnswer)], { candidates: one });
    await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    const [command] = w.settled;
    expect(command).toMatchObject({
      errorCode: null,
      kind: "answered",
      repairRejections: null,
    });
    expect(command!.row).toMatchObject({
      confidence: "high",
      fitRank: 1,
      modelVerdict: "strong",
      reason: "The profile shows payment systems work.",
      seniorityFit: "within",
      status: "judged",
      stillToCheck: "Confirm the notice period.",
      turns: 1,
      verdict: "strong",
    });
    const row = command!.row as unknown as {
      mustHaves: {
        key: string;
        inference: string | null;
        reading: string;
        modelReading: string;
      }[];
      niceToHaves: { key: string }[];
    };
    expect(row.mustHaves.map((reading) => reading.key)).toEqual([
      "must_have:1",
      "must_have:2",
    ]);
    expect(row.niceToHaves.map((reading) => reading.key)).toEqual([
      "nice_to_have:1",
    ]);
  });

  it("lowers a reading whose quote is not on the profile after the repair turn and keeps the second answer final", async () => {
    const w = world([succeeded(badQuoteAnswer), succeeded(badQuoteAnswer)], {
      candidates: one,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "repair_requested",
      "answered",
    ]);
    expect(w.settled[0]!.repairRejections).toEqual([
      {
        code: "quote_not_on_profile",
        id: "m1",
        quote: 1,
        section: "must_have",
      } satisfies AutonomousSourcingFitRejection,
    ]);
    expect(w.begun.map((command) => command.repairOfAiRunId !== null)).toEqual([
      false,
      true,
    ]);
    expect(w.requests[0]!.repair).toBeNull();
    expect(w.requests[1]!.repair).toEqual({
      previousOutput: badQuoteAnswer,
      rejections: w.settled[0]!.repairRejections,
    });
    expect(JSON.stringify(w.requests[1]!.repair!.rejections)).not.toContain(
      "moon",
    );
    expect(w.settled[1]!.row).toMatchObject({
      status: "judged",
      turns: 2,
      verdict: "maybe",
    });
    expect(
      (
        w.settled[1]!.row as unknown as {
          mustHaves: { reading: string; modelReading: string }[];
        }
      ).mustHaves[0],
    ).toMatchObject({ modelReading: "met", reading: "cant_tell" });
    expect(result).toMatchObject({ calls: 2, repairTurns: 1 });
  });

  it("repairs a missing answer and accepts the second", async () => {
    const missing = { ...goodAnswer, niceToHaves: [] };
    const w = world([succeeded(missing), succeeded(goodAnswer)], {
      candidates: one,
    });
    await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "repair_requested",
      "answered",
    ]);
    expect(w.settled[1]!.row).toMatchObject({
      status: "judged",
      turns: 2,
      verdict: "strong",
    });
  });

  it("stores an invalid row when coverage is still wrong after the repair", async () => {
    const missing = { ...goodAnswer, niceToHaves: [] };
    const w = world(
      [
        succeeded(missing),
        succeeded(missing),
        succeeded(missing),
        succeeded(missing),
      ],
      { candidates: one },
    );
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "repair_requested",
      "answered",
      "repair_requested",
      "answered",
    ]);
    expect(w.settled[1]!.row).toMatchObject({
      invalidReason: "nice_to_have_coverage",
      status: "invalid",
      turns: 2,
    });
    expect(result).toMatchObject({
      calls: 4,
      invalid: 2,
      judged: 0,
      notJudged: 1,
      repairTurns: 2,
    });
  });

  it("throws out a protected answer without a repair turn and retries the profile from scratch once", async () => {
    const w = world([succeeded(protectedAnswer), succeeded(goodAnswer)], {
      candidates: one,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "answered",
      "answered",
    ]);
    expect(w.settled[0]!.row).toMatchObject({
      invalidReason: "protected_attribute",
      status: "invalid",
      turns: 1,
    });
    expect(w.begun.every((command) => command.repairOfAiRunId === null)).toBe(
      true,
    );
    expect(w.settled[1]!.row).toMatchObject({ status: "judged" });
    expect(result).toMatchObject({
      calls: 2,
      invalid: 1,
      judged: 1,
      queued: 1,
      repairTurns: 0,
    });
  });

  it("treats output that is not the schema as invalid and retries from scratch", async () => {
    const w = world(
      [
        succeeded({ nonsense: true }),
        failed("autonomous_sourcing_fit_judge_output_invalid"),
      ],
      { candidates: one },
    );
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.row)).toMatchObject([
      { invalidReason: "output_invalid", status: "invalid", turns: 1 },
      { invalidReason: "output_invalid", status: "invalid", turns: 1 },
    ]);
    expect(result).toMatchObject({ calls: 2, invalid: 2, notJudged: 1 });
  });

  it("marks a profile whose judging fails twice not judged, to be picked up next round", async () => {
    const w = world(
      [failed("provider_timeout"), failed("provider_unavailable")],
      { candidates: one },
    );
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(
      w.settled.map((command) => [command.kind, command.errorCode]),
    ).toEqual([
      ["provider_failed", "provider_timeout"],
      ["provider_failed", "provider_unavailable"],
    ]);
    expect(result).toMatchObject({
      calls: 2,
      judged: 0,
      notJudged: 1,
      outcome: "fit_done",
      pending: 0,
    });
  });

  it("ends an attempt whose repair call fails and starts the next from scratch", async () => {
    const w = world(
      [
        succeeded(badQuoteAnswer),
        failed("provider_timeout"),
        succeeded(goodAnswer),
      ],
      { candidates: one },
    );
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "repair_requested",
      "provider_failed",
      "answered",
    ]);
    expect(w.begun.map((command) => command.repairOfAiRunId !== null)).toEqual([
      false,
      true,
      false,
    ]);
    expect(result).toMatchObject({ calls: 3, judged: 1, repairTurns: 1 });
  });

  it("starts the next attempt when the repair cannot be asked for", async () => {
    const w = world([succeeded(badQuoteAnswer), succeeded(goodAnswer)], {
      candidates: one,
      repairUnavailable: true,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "repair_requested",
      "answered",
    ]);
    expect(result).toMatchObject({ calls: 2, judged: 1, repairTurns: 0 });
  });

  it("stops at a cap the door refuses before the call and leaves the rest waiting", async () => {
    const w = world([succeeded(goodAnswer)], {
      candidates: [
        candidate(1, "Payments Engineer"),
        candidate(2, "Payments Engineer"),
        candidate(3, "Payments Engineer"),
      ],
      refuse: (_command, call) => (call === 1 ? "monthly_cap_reached" : null),
      waveSize: 1,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      calls: 1,
      judged: 1,
      outcome: "fit_done",
      pending: 2,
      stopReason: "monthly_cap_reached",
    });
    expect(w.released).toBe(1);
  });

  it.each([
    ["role_inactive", "role_inactive"],
    ["cycle_cap_reached", "cycle_cap_reached"],
    ["prompt_unavailable", "judge_prompt_unavailable"],
  ] as const)("ends the stage with %s", async (outcome, reason) => {
    const w = world([], { candidates: one, refuse: () => outcome });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      calls: 0,
      outcome: "fit_done",
      stopReason: reason,
    });
  });

  it("keeps the hardest stop when profiles of one wave stop for different reasons", async () => {
    const w = world([], {
      candidates: [
        candidate(1, "Payments Engineer"),
        candidate(2, "Payments Engineer"),
        candidate(3, "Payments Engineer"),
      ],
      refuse: (_command, call) =>
        ["monthly_cap_reached", "role_inactive", "cycle_cap_reached"][call] ??
        null,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(result.stopReason).toBe("role_inactive");
  });

  it("stops on a judge that cannot be asked and uses no attempt on the profile", async () => {
    const w = world([failed("provider_credits_exhausted")], {
      candidates: [
        candidate(1, "Payments Engineer"),
        candidate(2, "Payments Engineer"),
      ],
      waveSize: 1,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.kind)).toEqual([
      "judge_unavailable",
    ]);
    expect(result).toMatchObject({
      calls: 1,
      notJudged: 0,
      outcome: "fit_done",
      pending: 2,
      stopReason: "judge_unavailable",
    });
  });

  it("backs off for a rate limit by the attempt that was limited", async () => {
    const w = world([failed("provider_rate_limited")], { candidates: one });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      outcome: "fit_backoff",
      pending: 1,
      retryAt: new Date(now.getTime() + 30_000).toISOString(),
    });
    expect(w.released).toBe(1);
  });

  it("starts no profile that does not have two calls of budget, and yields", async () => {
    const w = world([succeeded(goodAnswer), succeeded(goodAnswer)], {
      budgetMilliseconds: 450_000,
      callMilliseconds: 200_000,
      candidates: [
        candidate(1, "Payments Engineer"),
        candidate(2, "Payments Engineer"),
      ],
      waveSize: 1,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      calls: 1,
      judged: 1,
      outcome: "fit_yielded",
      pending: 1,
    });
    const none = world([], { budgetMilliseconds: 300_000, candidates: one });
    expect(
      await runAutonomousSourcingFitJudgeStep(none.deps, { cycleId }),
    ).toMatchObject({ calls: 0, outcome: "fit_yielded", pending: 1 });
  });

  it("does not start a second attempt without the budget for it", async () => {
    const w = world([succeeded(protectedAnswer), succeeded(goodAnswer)], {
      budgetMilliseconds: 450_000,
      callMilliseconds: 150_000,
      candidates: one,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      calls: 1,
      invalid: 1,
      outcome: "fit_yielded",
      pending: 1,
    });
  });

  it("continues the queued batches of a planned round and plans nothing", async () => {
    const pending = [
      { attemptCount: 1, batchId: id(1000), batchIndex: 0, resultId: id(201) },
    ];
    const w = world([succeeded(goodAnswer)], { pending, planned: true });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.planned).toEqual([]);
    expect(result).toMatchObject({ calls: 1, judged: 1, planned: 0 });
  });

  it("answers for the claim and the prompt without calling the model", async () => {
    const busy = world([], { claim: "busy" });
    expect(
      await runAutonomousSourcingFitJudgeStep(busy.deps, { cycleId }),
    ).toMatchObject({ outcome: "busy", retryAt: "2026-11-30T10:05:00.000Z" });
    expect(
      await runAutonomousSourcingFitJudgeStep(
        world([], { claim: "stale" }).deps,
        { cycleId },
      ),
    ).toMatchObject({ outcome: "stale" });
    expect(
      await runAutonomousSourcingFitJudgeStep(
        world([], { claim: "not_found" }).deps,
        { cycleId },
      ),
    ).toMatchObject({ outcome: "not_found" });
    const gone = world([], { loadOutcome: "prompt_unavailable" });
    expect(
      await runAutonomousSourcingFitJudgeStep(gone.deps, { cycleId }),
    ).toMatchObject({
      outcome: "fit_done",
      stopReason: "judge_prompt_unavailable",
    });
    expect(gone.released).toBe(1);
    expect(gone.requests).toHaveLength(0);
  });

  it("reads a stale settle as the end of the step", async () => {
    const w = world([succeeded(goodAnswer)], {
      candidates: one,
      settleOutcome: "stale",
    });
    expect(
      await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId }),
    ).toMatchObject({ outcome: "stale" });
  });

  it("throws when the settle door refuses a paid call, after the wave settles, and leaves the claim", async () => {
    const w = world([succeeded(goodAnswer), succeeded(goodAnswer)], {
      candidates: [
        candidate(1, "Payments Engineer"),
        candidate(2, "Payments Engineer"),
      ],
      settleOutcome: "invalid_request",
    });
    await expect(
      runAutonomousSourcingFitJudgeStep(w.deps, { cycleId }),
    ).rejects.toThrow("autonomous_sourcing_fit_judge_settle_refused");
    expect(w.requests).toHaveLength(2);
    expect(w.released).toBe(0);
  });

  it("treats a thrown judge as a failed call", async () => {
    const w = world([], { candidates: one });
    (w.deps.judge as { judge: unknown }).judge = vi.fn(async () => {
      throw new Error("socket closed with the secret Zed Quill");
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.settled.map((command) => command.errorCode)).toEqual([
      "provider_unknown_failure",
      "provider_unknown_failure",
    ]);
    expect(result).toMatchObject({ notJudged: 1 });
  });

  it("carries no seeded name, quote, reason or brief text in its result", async () => {
    const w = world([succeeded(badQuoteAnswer), succeeded(goodAnswer)], {
      candidates: one,
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    const text = JSON.stringify(result);
    for (const seeded of [
      ...secrets,
      "Ran the payment ledger",
      "payment systems work",
      "notice period",
      "Runs payment systems",
      "Aurora Pay",
      "moon",
    ]) {
      expect(text).not.toContain(seeded);
    }
    expect(Object.keys(result).sort()).toEqual([
      "calls",
      "examplesSent",
      "examplesUnavailable",
      "hidden",
      "invalid",
      "judged",
      "notJudged",
      "outcome",
      "pending",
      "planned",
      "queued",
      "repairTurns",
      "retryAt",
      "stopReason",
    ]);
  });

  it("reports the counts the settle door returned, which are what it added to the cycle", async () => {
    const noAnswer = {
      ...goodAnswer,
      mustHaves: [
        {
          ...goodAnswer.mustHaves[0]!,
          quotes: ["Owned the on-call rotation"],
          reading: "not_met",
        },
        goodAnswer.mustHaves[1]!,
      ],
      niceToHaves: [{ id: "n1", quotes: [], reading: "cant_tell" }],
      verdict: "no",
    };
    const w = world(
      [
        succeeded(goodAnswer),
        succeeded(noAnswer),
        succeeded(protectedAnswer),
        succeeded(protectedAnswer),
      ],
      {
        candidates: [
          candidate(1, "Payments Engineer"),
          candidate(2, "Payments Engineer"),
          candidate(3, "Payments Engineer"),
        ],
        waveSize: 1,
      },
    );
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      hidden: 1,
      invalid: 2,
      judged: 2,
      notJudged: 1,
      queued: 1,
    });
  });
});

// A decided profile as the examples door stores it, carrying everything an example must not show.
const exampleRow = (
  outcome: "approved" | "rejected",
  overrides: Record<string, unknown> = {},
  rejectReasons: readonly string[] = [],
) => ({
  outcome,
  profileJson: {
    ...profileJson,
    firstName: "Zed",
    fullName: "Zed Quill",
    lastName: "Quill",
    profileText: "Led a payments team of eight for four years.",
    schools: [{ endYear: 1999, name: "Example College", startYear: 1995 }],
    ...overrides,
  },
  rejectReasons,
});

describe("the examples", () => {
  const one = [candidate(1, "Payments Engineer")];

  it("builds the examples in the blind form of the profile, with the outcome and the reject reasons", () => {
    const { request } = buildAutonomousSourcingFitJudgeRequest(
      {
        brief,
        examples: [
          exampleRow("approved"),
          exampleRow("rejected", {}, ["wrong_level", "wrong_company_type"]),
        ] as never,
        jsonSchema: { type: "object" },
        learnings: [],
        model: "gpt-6-sol",
        persona,
        promptTemplate: "Judge one profile.",
        reasoningEffort: "high",
        row: { profileJson, profileSnapshotId: id(63), resultId: id(200) },
        seniorityBand: band,
      },
      now,
    );
    expect(request.input.examples).toHaveLength(2);
    expect(
      request.input.examples.map((example) => [
        example.outcome,
        example.rejectReasons,
      ]),
    ).toEqual([
      ["approved", []],
      ["rejected", ["wrong_level", "wrong_company_type"]],
    ]);
    expect(request.input.examples[0]!.profile).toEqual(
      toAutonomousSourcingFitProfile(
        exampleRow("approved").profileJson as never,
      ),
    );
    expect(Object.keys(request.input.examples[0]!).sort()).toEqual([
      "outcome",
      "profile",
      "rejectReasons",
    ]);
  });

  it("builds no examples from none, which is what an evaluation or a replay passes", () => {
    const { request } = buildAutonomousSourcingFitJudgeRequest(
      {
        brief,
        examples: [],
        jsonSchema: { type: "object" },
        learnings: [],
        model: "gpt-6-sol",
        persona,
        promptTemplate: "Judge one profile.",
        reasoningEffort: "high",
        row: { profileJson, profileSnapshotId: id(63), resultId: id(200) },
        seniorityBand: band,
      },
      now,
    );
    expect(request.input.examples).toEqual([]);
  });

  it("carries no name, link, photo, school date or email into the judge's input, and drops an example whose text holds an email, a link or a credential", async () => {
    const w = world([succeeded(badQuoteAnswer), succeeded(goodAnswer)], {
      candidates: one,
      examples: () => ({
        examples: [
          exampleRow("approved"),
          exampleRow("rejected", {}, ["wrong_level"]),
          exampleRow("approved", {
            profileText: "Write to canary.person@example.test about payments.",
          }),
          exampleRow("rejected", {
            profileText: "Portfolio at https://canary.example.test/work.",
          }),
          exampleRow("approved", {
            profileText: "Used token sk-canary0123456789abcdef in a demo.",
          }),
        ] as never,
        outcome: "loaded",
      }),
    });
    const result = await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.requests).toHaveLength(2);
    for (const request of w.requests) {
      const sent = JSON.stringify(request.input.examples);
      expect(request.input.examples).toHaveLength(2);
      for (const canary of [
        "Zed",
        "Quill",
        "zed-quill",
        "photo.example.test",
        "zed@example.test",
        "canary.person",
        "canary.example",
        "sk-canary",
        "1995",
        "1999",
        "Employer Description Text",
      ]) {
        expect(sent).not.toContain(canary);
      }
      expect(sent).toContain("Led a payments team of eight");
    }
    // Two calls (the answer and its repair), two examples each.
    expect(result).toMatchObject({
      calls: 2,
      examplesSent: 4,
      examplesUnavailable: 0,
    });
    expect(JSON.stringify(result)).not.toContain("Led a payments team");
  });

  it("asks the examples door once for each admitted call, with that call's claim and AI run, and sends the second turn the examples of its own read", async () => {
    const w = world([succeeded(badQuoteAnswer), succeeded(goodAnswer)], {
      candidates: one,
      examples: (call) => ({
        examples:
          call === 0
            ? ([
                exampleRow("approved"),
                exampleRow("rejected", {}, ["wrong_level"]),
              ] as never)
            : ([exampleRow("approved")] as never),
        outcome: "loaded",
      }),
    });
    await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    expect(w.exampleLoads).toEqual([
      { aiRunId: id(5001), batchClaimToken: id(4001), batchId: id(1000) },
      { aiRunId: id(5002), batchClaimToken: id(4002), batchId: id(1000) },
    ]);
    expect(w.requests.map((request) => request.input.examples.length)).toEqual([
      2, 1,
    ]);
  });

  it("asks the judge with no examples when the door cannot answer for the call, and counts it", async () => {
    for (const outcome of ["stale", "not_found", "invalid_request"] as const) {
      const w = world([succeeded(goodAnswer)], {
        candidates: one,
        examples: () => ({ outcome }),
      });
      const result = await runAutonomousSourcingFitJudgeStep(w.deps, {
        cycleId,
      });
      expect(w.requests).toHaveLength(1);
      expect(w.requests[0]!.input.examples).toEqual([]);
      expect(result).toMatchObject({
        examplesSent: 0,
        examplesUnavailable: 1,
        judged: 1,
      });
    }
  });

  it("leaves the batch claimed when the examples door throws, and never calls the judge", async () => {
    const w = world([succeeded(goodAnswer)], { candidates: one });
    vi.mocked(
      (
        w.deps.doors as unknown as {
          loadAutonomousSourcingFitJudgeExamples: ReturnType<typeof vi.fn>;
        }
      ).loadAutonomousSourcingFitJudgeExamples,
    ).mockRejectedValueOnce(new Error("database"));
    await expect(
      runAutonomousSourcingFitJudgeStep(w.deps, { cycleId }),
    ).rejects.toThrow("database");
    expect(w.requests).toEqual([]);
    expect(w.settled).toEqual([]);
  });

  it("keeps the isolation of the request with examples present: no move, openness, growth or identity field", async () => {
    const w = world([succeeded(goodAnswer)], {
      candidates: one,
      examples: () => ({
        examples: [exampleRow("approved")] as never,
        outcome: "loaded",
      }),
    });
    await runAutonomousSourcingFitJudgeStep(w.deps, { cycleId });
    const sent = JSON.stringify(w.requests[0]!.input);
    expect(sent).not.toMatch(
      /willing|openness|move_?read|growthBasisPoints|headcount|fundingTotal|email|linkedin|photo/iu,
    );
    expect(Object.keys(w.requests[0]!.input).sort()).toEqual([
      "brief",
      "examples",
      "learnings",
      "persona",
      "profile",
      "role",
    ]);
  });
});

describe("closing the stage", () => {
  const doors = (
    closed: unknown,
    claim: unknown = { claimToken, outcome: "claimed" },
  ) => ({
    claimAutonomousSourcingPersonaCycle: vi.fn(async () => claim),
    closeAutonomousSourcingFitJudgeStage: vi.fn(async () => closed),
    releaseAutonomousSourcingCycle: vi.fn(async () => ({
      outcome: "released",
    })),
  });

  it("claims, closes and releases, and reports the count", async () => {
    const d = doors({ notReachedCount: 3, outcome: "closed" });
    expect(
      await closeAutonomousSourcingFitJudgeStageStep(d as never, { cycleId }),
    ).toEqual({ notReachedCount: 3, outcome: "closed" });
    expect(d.releaseAutonomousSourcingCycle).toHaveBeenCalledOnce();
    expect(d.claimAutonomousSourcingPersonaCycle).toHaveBeenCalledWith(
      cycleId,
      { refreshTargets: false },
    );
  });

  it("passes a busy claim, a stale claim and a missing round through", async () => {
    expect(
      await closeAutonomousSourcingFitJudgeStageStep(
        doors(null, {
          outcome: "busy",
          retryAt: "2026-11-30T10:05:00.000Z",
        }) as never,
        { cycleId },
      ),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-30T10:05:00.000Z" });
    expect(
      await closeAutonomousSourcingFitJudgeStageStep(
        doors(null, { outcome: "stale" }) as never,
        { cycleId },
      ),
    ).toEqual({ outcome: "stale" });
    expect(
      await closeAutonomousSourcingFitJudgeStageStep(
        doors({ outcome: "stale" }) as never,
        { cycleId },
      ),
    ).toEqual({ outcome: "stale" });
    expect(
      await closeAutonomousSourcingFitJudgeStageStep(
        doors({ outcome: "not_found" }) as never,
        { cycleId },
      ),
    ).toEqual({ outcome: "not_found" });
  });

  it("throws on a stage the door will not close", async () => {
    await expect(
      closeAutonomousSourcingFitJudgeStageStep(
        doors({ outcome: "invalid_state" }) as never,
        { cycleId },
      ),
    ).rejects.toThrow("autonomous_sourcing_fit_judge_close_refused");
  });
});

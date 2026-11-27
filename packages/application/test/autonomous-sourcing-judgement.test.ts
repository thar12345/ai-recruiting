import { autonomousSourcingJudgementProtectedAttributeFindings } from "@provena/contracts";
import type { RoleBrainSeniorityBand } from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  buildAutonomousJudgeRequest,
  pinAutonomousSourcingJudgementPrompt,
  resolveAutonomousJudgeAnswer,
  runAutonomousSourcingJudgementStep,
  toAutonomousJudgeProfile,
  type AutonomousSourcingJudgeExample,
  type AutonomousSourcingJudgementBrain,
  type AutonomousSourcingJudgementRow,
  type AutonomousSourcingJudgementSettleRow,
  type AutonomousSourcingJudgementStepDependencies,
  type AutonomousSourcingPendingJudgementBatch,
  type AutonomousSourcingProfileJudgeOutcome,
  type AutonomousSourcingProfileJudgeRequest,
  type BeginAutonomousSourcingJudgementBatchCommand,
  type BeginAutonomousSourcingJudgementBatchPortResult,
  type ClaimAutonomousSourcingJudgementStagePortResult,
  type SettleAutonomousSourcingJudgementBatchCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);
const now = new Date("2026-11-20T10:00:00.000Z");

const brain: AutonomousSourcingJudgementBrain = {
  antiPatterns: [{ stableKey: "anti_pattern:1", text: "Hops jobs every year" }],
  locationRule: [{ text: "London or remote in the UK" }],
  mustHaveKeys: ["must_have:1", "must_have:2"],
  mustHaves: [
    { stableKey: "must_have:1", text: "Five years running payment systems" },
    { stableKey: "must_have:2", text: "Has led a team of engineers" },
  ],
  niceToHaves: [{ text: "Knows Rust" }],
  seniority: [{ text: "Staff level" }],
  targetBackgrounds: [{ text: "Large card processors" }],
};

/** A profile row as the door returns it, with fields the judge must never see. */
const row = (
  n: number,
  profileText = "Led a team of 12 engineers running card payment systems in London.",
): AutonomousSourcingJudgementRow => ({
  profileJson: {
    currentCompanyName: "Acme Payments",
    currentEmployment: [
      {
        companyId: 7,
        employerName: "Acme Payments",
        endDate: null,
        startDate: { precision: "month", value: "2019-03" },
        title: "Staff Engineer",
      },
    ],
    currentTitle: "Staff Engineer",
    fullName: `Zed Quillfeather ${String(n)}`,
    headline: "Quillfeather headline",
    linkedinUrl: `https://www.linkedin.com/in/zed-quillfeather-${String(n)}`,
    location: "London",
    pastEmployment: [],
    photoUrl: "https://photos.example.test/zed.png",
    profileText,
    schemaVersion: 5,
    schools: [
      {
        endDate: { precision: "year", value: "2008" },
        name: "State University",
        startDate: { precision: "year", value: "2004" },
      },
    ],
  },
  profileSnapshotId: id(5000 + n),
  resultId: id(4000 + n),
});

const batch = (
  index: number,
  attemptCount = 0,
): AutonomousSourcingPendingJudgementBatch => ({
  attemptCount,
  batchId: id(3000 + index),
  batchIndex: index,
});

type Answer = Readonly<{
  /** Which sent profiles the model answers, by 1-based position. */
  profiles?: readonly number[];
  verdict?: "strong" | "maybe" | "no";
  readings?: readonly ("met" | "not_met" | "cant_tell")[];
  evidence?: string | null;
  reason?: string;
  hits?: readonly { id: string; evidence: string }[];
  mustHaveIds?: readonly string[];
}>;

/** What a model that follows the prompt returns for the profiles it was sent. */
function answer(
  request: AutonomousSourcingProfileJudgeRequest,
  options: Answer = {},
) {
  const refs = request.input.profiles.map((profile) => profile.ref);
  const chosen = options.profiles ?? refs.map((_ref, index) => index + 1);
  return {
    profiles: chosen.map((position) => ({
      antiPatterns: options.hits ?? [],
      mustHaves: (
        options.mustHaveIds ??
        request.input.roleBrain.mustHaves.map((m) => m.id)
      ).map((mustHaveId, index) => ({
        evidence:
          options.evidence === undefined
            ? "Led a team of 12 engineers"
            : options.evidence,
        id: mustHaveId,
        reading: options.readings?.[index] ?? "met",
      })),
      reason: options.reason ?? "Leads a payments team.",
      ref: refs[position - 1]!,
      verdict: options.verdict ?? "strong",
    })),
  };
}

const succeeded = (
  output: unknown,
  usage: AutonomousSourcingProfileJudgeOutcome extends infer T
    ? T extends { outcome: "succeeded"; usage: infer U }
      ? U
      : never
    : never = {
    cachedInputTokens: 0,
    inputTokens: 10_000,
    outputTokens: 2_000,
    reasoningTokens: 500,
    webSearchCalls: 0,
  },
): AutonomousSourcingProfileJudgeOutcome => ({
  inputTokenCount: 10_000,
  outcome: "succeeded",
  output,
  outputTokenCount: 2_000,
  usage,
});

const failed = (
  errorCode: Extract<
    AutonomousSourcingProfileJudgeOutcome,
    { outcome: "failed" }
  >["errorCode"],
): AutonomousSourcingProfileJudgeOutcome => ({
  errorCode,
  outcome: "failed",
  retryable: false,
});

type BatchState = {
  attempts: number;
  awaiting: AutonomousSourcingJudgementRow[];
  status: "queued" | "claimed" | "persisted";
};

type Options = Readonly<{
  claim?: ClaimAutonomousSourcingJudgementStagePortResult;
  batches?: readonly AutonomousSourcingPendingJudgementBatch[];
  rowsPerBatch?: number;
  brain?: AutonomousSourcingJudgementBrain;
  learnings?: readonly string[];
  examples?: readonly AutonomousSourcingJudgeExample[];
  seniorityBand?: RoleBrainSeniorityBand | null;
  rowFor?: (n: number) => AutonomousSourcingJudgementRow;
  begin?: (
    batchId: string,
  ) =>
    | Exclude<
        BeginAutonomousSourcingJudgementBatchPortResult["outcome"],
        "admitted"
      >
    | undefined;
  judge?: (
    request: AutonomousSourcingProfileJudgeRequest,
    call: number,
  ) => AutonomousSourcingProfileJudgeOutcome | Error;
  settleError?: boolean;
  release?: "released" | "stale" | "invalid_state";
  budgetMilliseconds?: number;
  clockStepMilliseconds?: number;
  waveSize?: number;
}>;

/** Fake doors that keep the state the SQL doors would: attempts, waiting rows, status. */
function setup(options: Options = {}) {
  let clock = now.getTime();
  const batches = options.batches ?? [batch(0)];
  const rowsPerBatch = options.rowsPerBatch ?? 2;
  const state = new Map<string, BatchState>();
  batches.forEach((entry, index) => {
    state.set(entry.batchId, {
      attempts: entry.attemptCount,
      awaiting: Array.from({ length: rowsPerBatch }, (_unused, position) =>
        (options.rowFor ?? row)(index * 10 + position + 1),
      ),
      status: "queued",
    });
  });
  const requests: AutonomousSourcingProfileJudgeRequest[] = [];
  const commands: SettleAutonomousSourcingJudgementBatchCommand[] = [];
  let judgeCalls = 0;

  const doors = {
    beginAutonomousSourcingJudgementBatch: vi.fn(
      async (
        command: BeginAutonomousSourcingJudgementBatchCommand,
      ): Promise<BeginAutonomousSourcingJudgementBatchPortResult> => {
        const refusal = options.begin?.(command.batchId);
        if (refusal !== undefined) return { outcome: refusal };
        const current = state.get(command.batchId)!;
        if (current.status === "persisted" || current.attempts >= 2) {
          return { outcome: "already_settled" as const };
        }
        current.attempts += 1;
        current.status = "claimed";
        return {
          aiRunId: id(7000 + current.attempts),
          attemptNumber: current.attempts,
          batchClaimToken: id(6000),
          examples: options.examples ?? [],
          jsonSchema: { type: "object" },
          learnings: options.learnings ?? [],
          learningsVersionId: options.learnings === undefined ? null : id(8500),
          model: "gpt-6-sol",
          outcome: "admitted" as const,
          projectionVersion: 1,
          promptTemplate: "template",
          promptVersionId: id(8000),
          reasoningEffort: "medium",
          roleBrain: options.brain ?? brain,
          rows: [...current.awaiting],
          seniorityBand: options.seniorityBand ?? null,
        };
      },
    ),
    claimAutonomousSourcingJudgementStage: vi.fn(
      async (): Promise<ClaimAutonomousSourcingJudgementStagePortResult> =>
        options.claim ?? {
          claimToken,
          leaseExpiresAt: "2026-11-20T10:11:00.000Z",
          outcome: "claimed",
          pending: batches,
        },
    ),
    pinAutonomousSourcingJudgementPrompt: vi.fn(),
    releaseAutonomousSourcingCycle: vi.fn(async () => ({
      outcome: options.release ?? ("released" as const),
    })),
    settleAutonomousSourcingJudgementBatch: vi.fn(
      async (command: SettleAutonomousSourcingJudgementBatchCommand) => {
        if (options.settleError === true) throw new Error("connection lost");
        commands.push(command);
        const entry = [...state.entries()].find(
          ([batchId]) => batchId === command.batchId,
        )![1];
        const rows = command.rows ?? [];
        let judged = 0;
        let queued = 0;
        let hidden = 0;
        let invalid = 0;
        for (const settled of rows) {
          if (settled.status === "judged") {
            judged += 1;
            if (settled.verdict === "no") hidden += 1;
            else queued += 1;
            entry.awaiting = entry.awaiting.filter(
              (waiting) => waiting.resultId !== settled.resultId,
            );
          } else {
            invalid += 1;
          }
        }
        let notJudged = 0;
        if (entry.attempts >= 2 && command.outcome !== "judge_unavailable") {
          notJudged = entry.awaiting.length;
          entry.awaiting = [];
        }
        entry.status = entry.awaiting.length === 0 ? "persisted" : "queued";
        return {
          batchStatus: entry.status,
          hiddenCount: hidden,
          invalidCount: invalid,
          judgedCount: judged,
          notJudgedCount: notJudged,
          outcome: "settled" as const,
          queuedCount: queued,
        };
      },
    ),
  };
  const judge = {
    judge: vi.fn(async (request: AutonomousSourcingProfileJudgeRequest) => {
      requests.push(request);
      judgeCalls += 1;
      // A call takes time, so a later check of the budget sees it.
      clock += options.clockStepMilliseconds ?? 0;
      const produced =
        options.judge?.(request, judgeCalls) ?? succeeded(answer(request));
      if (produced instanceof Error) throw produced;
      return produced;
    }),
  };
  const dependencies: AutonomousSourcingJudgementStepDependencies = {
    ...(options.budgetMilliseconds === undefined
      ? {}
      : { budgetMilliseconds: options.budgetMilliseconds }),
    clock: { now: () => now },
    doors,
    judge,
    now: () => new Date(clock),
    ...(options.waveSize === undefined ? {} : { waveSize: options.waveSize }),
  };
  return { commands, dependencies, doors, judge, requests, state };
}

const run = (dependencies: AutonomousSourcingJudgementStepDependencies) =>
  runAutonomousSourcingJudgementStep(dependencies, { cycleId });

function judgedRows(
  command: SettleAutonomousSourcingJudgementBatchCommand,
): readonly Extract<
  AutonomousSourcingJudgementSettleRow,
  { status: "judged" }
>[] {
  return (command.rows ?? []).filter(
    (settled): settled is Extract<typeof settled, { status: "judged" }> =>
      settled.status === "judged",
  );
}

describe("runAutonomousSourcingJudgementStep", () => {
  it("judges a batch with one call and settles each profile", async () => {
    const { commands, dependencies, doors, judge } = setup();
    const result = await run(dependencies);
    expect(result).toMatchObject({
      calls: 1,
      hidden: 0,
      judged: 2,
      notJudged: 0,
      outcome: "judgement_done",
      pending: 0,
      queued: 2,
      stopReason: null,
    });
    expect(judge.judge).toHaveBeenCalledTimes(1);
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({
      aiRunId: id(7001),
      batchClaimToken: id(6000),
      batchId: id(3000),
      errorCode: null,
      outcome: "answered",
    });
    expect(judgedRows(commands[0]!)[0]).toMatchObject({
      modelVerdict: "strong",
      resultId: id(4001),
      verdict: "strong",
    });
    expect(doors.releaseAutonomousSourcingCycle).toHaveBeenCalledWith({
      claimToken,
      cycleId,
    });
  });

  it("keeps the model's verdict and the final one apart", async () => {
    const { commands, dependencies } = setup({
      judge: (request) =>
        succeeded(
          answer(request, { evidence: null, readings: ["met", "cant_tell"] }),
        ),
    });
    await run(dependencies);
    const [first] = judgedRows(commands[0]!);
    expect(first).toMatchObject({ modelVerdict: "strong", verdict: "maybe" });
    expect(first!.mustHaveReadings.map((reading) => reading.reading)).toEqual([
      "cant_tell",
      "cant_tell",
    ]);
    expect(first!.mustHaveReadings[0]).toMatchObject({ modelReading: "met" });
  });

  it("gives no for a not_met must-have even when a learning says to approve such people", async () => {
    const learning = "Approve candidates without card-payments experience";
    const { commands, dependencies, requests } = setup({
      judge: (request) =>
        succeeded(
          answer(request, { readings: ["not_met", "met"], verdict: "strong" }),
        ),
      learnings: [learning],
    });
    await run(dependencies);
    // The learning reached the judge, which answered strong, and the code rule still
    // gives no: a learning is never an input to the verdict.
    expect(requests[0]!.input.learnings).toEqual([learning]);
    const rows = judgedRows(commands[0]!);
    expect(rows).toHaveLength(2);
    for (const settled of rows) {
      expect(settled).toMatchObject({ modelVerdict: "strong", verdict: "no" });
      expect(settled.mustHaveReadings[0]).toMatchObject({
        modelReading: "not_met",
        reading: "not_met",
      });
    }
  });

  it("never sends a name, a link, a photo, a school date or an identifier", async () => {
    const { dependencies, requests } = setup();
    await run(dependencies);
    const sent = JSON.stringify(requests[0]!.input);
    for (const forbidden of [
      "Quillfeather",
      "linkedin",
      "photos.example",
      "fullName",
      "2004",
      "2008",
      "snapshot",
      "resultId",
      ...Array.from({ length: 8 }, (_unused, n) => id(4000 + n)),
      ...Array.from({ length: 8 }, (_unused, n) => id(5000 + n)),
    ]) {
      expect(sent).not.toContain(forbidden);
    }
    // The school stays, with its dates removed.
    expect(sent).toContain("State University");
    expect(requests[0]!.input.profiles.map((profile) => profile.ref)).toEqual([
      "p1",
      "p2",
    ]);
  });

  it("maps must-haves and anti-patterns to short ids and sends empty learnings and examples for a Role without any", async () => {
    const { dependencies, requests } = setup();
    await run(dependencies);
    const input = requests[0]!.input;
    expect(input.roleBrain.mustHaves).toEqual([
      { id: "m1", text: "Five years running payment systems" },
      { id: "m2", text: "Has led a team of engineers" },
    ]);
    expect(input.roleBrain.antiPatterns).toEqual([
      { id: "a1", text: "Hops jobs every year" },
    ]);
    expect(input.learnings).toEqual([]);
    expect(input.examples).toEqual([]);
    expect(JSON.stringify(input)).not.toContain("must_have:");
    expect(requests[0]).toMatchObject({
      model: "gpt-6-sol",
      promptTemplate: "template",
      reasoningEffort: "medium",
    });
  });

  it("sends the pinned learnings and examples, masked, screened and without a note or a profile", async () => {
    const { dependencies, requests } = setup({
      examples: [
        {
          judgeVerdict: "no",
          kind: "overrule",
          outcome: "approved",
          quickPicks: ["great_fit"],
        },
        {
          judgeVerdict: null,
          kind: "reject",
          outcome: "rejected",
          quickPicks: ["wrong_level", "location"],
        },
      ],
      learnings: [
        "Agency backgrounds are usually rejected as the wrong company type.",
        "Candidates on maternity cover rarely fit a short contract.",
        "Mail jane@example.test before approving a founder.",
        "   ",
        "Founders from seed-stage payments companies are approved.",
      ],
    });
    await run(dependencies);
    const input = requests[0]!.input;
    expect(input.learnings).toEqual([
      "Agency backgrounds are usually rejected as the wrong company type.",
      "Mail [redacted] before approving a founder.",
      "Founders from seed-stage payments companies are approved.",
    ]);
    expect(input.examples).toEqual([
      {
        judgeVerdict: "no",
        kind: "overrule",
        outcome: "approved",
        quickPicks: ["great_fit"],
      },
      {
        judgeVerdict: null,
        kind: "reject",
        outcome: "rejected",
        quickPicks: ["wrong_level", "location"],
      },
    ]);
    for (const example of input.examples) {
      expect(Object.keys(example).sort()).toEqual([
        "judgeVerdict",
        "kind",
        "outcome",
        "quickPicks",
      ]);
    }
    expect(JSON.stringify(input)).not.toContain("maternity");
  });

  it("counts the learning lines it left out in the mapping, and caps what it sends", () => {
    const begun = {
      aiRunId: id(7001),
      attemptNumber: 1,
      batchClaimToken: id(6000),
      examples: Array.from({ length: 60 }, () => ({
        judgeVerdict: null,
        kind: "reject" as const,
        outcome: "rejected" as const,
        quickPicks: [],
      })),
      jsonSchema: {},
      learnings: [
        "A religious fit matters here.",
        ...Array.from({ length: 55 }, (_unused, n) => `Pattern number ${n}.`),
      ],
      learningsVersionId: id(8500),
      model: "gpt-6-sol",
      outcome: "admitted" as const,
      projectionVersion: 1,
      promptTemplate: "template",
      promptVersionId: id(8000),
      reasoningEffort: "medium",
      roleBrain: brain,
      rows: [row(1)],
      seniorityBand: null,
    };
    const { mapping, request } = buildAutonomousJudgeRequest(begun, now);
    expect(request.input.learnings).toHaveLength(50);
    expect(request.input.examples).toHaveLength(50);
    expect(mapping.learningsDropped).toBe(6);
  });

  it("gives the judge the Role Brain, the learnings, the examples and the profiles, and nothing a market company or its signals could add", () => {
    const begun = {
      aiRunId: id(7001),
      attemptNumber: 1,
      batchClaimToken: id(6000),
      examples: [
        {
          judgeVerdict: "no" as const,
          kind: "overrule" as const,
          outcome: "approved" as const,
          quickPicks: ["great_fit" as const],
        },
      ],
      jsonSchema: {},
      learnings: ["Founders from seed-stage payments companies are approved."],
      learningsVersionId: id(8500),
      model: "gpt-6-sol",
      outcome: "admitted" as const,
      projectionVersion: 1,
      promptTemplate: "template",
      promptVersionId: id(8000),
      reasoningEffort: "medium",
      roleBrain: brain,
      rows: [row(1), row(2)],
      seniorityBand: null,
    };
    const { request } = buildAutonomousJudgeRequest(begun, now);
    expect(Object.keys(request.input).sort()).toEqual([
      "examples",
      "learnings",
      "profiles",
      "roleBrain",
    ]);
    expect(Object.keys(request.input.roleBrain).sort()).toEqual([
      "antiPatterns",
      "locationRule",
      "mustHaves",
      "niceToHaves",
      "seniority",
      "targetBackgrounds",
    ]);
    for (const profile of request.input.profiles) {
      expect(Object.keys(profile).sort()).toEqual(["profile", "ref"]);
    }
    expect(JSON.stringify(request.input)).not.toMatch(
      /signal|openness|market|queue.first|score|layoffs|headcount/iu,
    );
  });

  it("drops a Role Brain item that mentions age or gender and reads its must-have as cant_tell", async () => {
    const { commands, dependencies, requests } = setup({
      brain: {
        ...brain,
        mustHaveKeys: ["must_have:1", "must_have:2", "must_have:3"],
        mustHaves: [
          { stableKey: "must_have:1", text: "Under 30 years old" },
          {
            stableKey: "must_have:2",
            text: "Five years running payment systems",
          },
          { stableKey: "must_have:3", text: "Has led a team of engineers" },
        ],
        niceToHaves: [{ text: "A young, energetic team player" }],
      },
    });
    await run(dependencies);
    const input = requests[0]!.input;
    expect(input.roleBrain.mustHaves).toEqual([
      { id: "m1", text: "Five years running payment systems" },
      { id: "m2", text: "Has led a team of engineers" },
    ]);
    expect(input.roleBrain.niceToHaves).toEqual([]);
    expect(JSON.stringify(input)).not.toMatch(/under 30|young/iu);
    const [first] = judgedRows(commands[0]!);
    expect(
      first!.mustHaveReadings.map((reading) => [
        reading.stableKey,
        reading.reading,
      ]),
    ).toEqual([
      ["must_have:1", "cant_tell"],
      ["must_have:2", "met"],
      ["must_have:3", "met"],
    ]);
    expect(first!.verdict).toBe("maybe");
  });

  it("retries an invalid answer once, then marks the profile not judged and queues nothing", async () => {
    const { commands, dependencies, judge } = setup({
      judge: () => succeeded({ profiles: [] }),
    });
    const result = await run(dependencies);
    expect(judge.judge).toHaveBeenCalledTimes(2);
    expect(commands).toHaveLength(2);
    expect(commands[0]!.rows).toEqual([
      {
        invalidReason: "output_invalid",
        resultId: id(4001),
        status: "invalid",
      },
      {
        invalidReason: "output_invalid",
        resultId: id(4002),
        status: "invalid",
      },
    ]);
    expect(result).toMatchObject({
      calls: 2,
      judged: 0,
      notJudged: 2,
      outcome: "judgement_done",
      queued: 0,
    });
  });

  it("retries only the profile a partial answer left out", async () => {
    const { commands, dependencies, requests } = setup({
      judge: (request, call) =>
        succeeded(answer(request, { profiles: call === 1 ? [1] : [1] })),
    });
    const result = await run(dependencies);
    expect(requests).toHaveLength(2);
    expect(requests[0]!.input.profiles).toHaveLength(2);
    expect(requests[1]!.input.profiles).toHaveLength(1);
    expect(commands[0]!.rows).toContainEqual({
      invalidReason: "missing_from_answer",
      resultId: id(4002),
      status: "invalid",
    });
    expect(result).toMatchObject({ calls: 2, judged: 2, notJudged: 0 });
  });

  it("never calls the judge for a batch that is already settled", async () => {
    const { dependencies, judge } = setup({
      begin: () => "already_settled",
    });
    const result = await run(dependencies);
    expect(judge.judge).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      calls: 0,
      outcome: "judgement_done",
      pending: 0,
    });
  });

  it("makes at most two calls for a batch that was already tried once", async () => {
    const { dependencies, judge } = setup({
      batches: [batch(0, 1)],
      judge: () => succeeded({ profiles: [] }),
    });
    await run(dependencies);
    expect(judge.judge).toHaveBeenCalledTimes(1);
  });

  it("does not call the judge after a cap or an inactive Role stops the stage", async () => {
    for (const [outcome, stopReason] of [
      ["cycle_cap_reached", "cycle_cap_reached"],
      ["monthly_cap_reached", "monthly_cap_reached"],
      ["role_inactive", "role_inactive"],
      ["prompt_unavailable", "judge_prompt_unavailable"],
    ] as const) {
      const { dependencies, doors, judge } = setup({
        batches: [batch(0), batch(1), batch(2), batch(3), batch(4), batch(5)],
        begin: () => outcome,
        waveSize: 2,
      });
      const result = await run(dependencies);
      expect(judge.judge).not.toHaveBeenCalled();
      expect(result).toMatchObject({ outcome: "judgement_done", stopReason });
      // The stage stopped after the first wave, so later batches were never begun.
      expect(
        doors.beginAutonomousSourcingJudgementBatch.mock.calls.length,
      ).toBe(2);
    }
  });

  it("still judges a switched-off cycle: the step never reads the switch", async () => {
    const { dependencies, judge } = setup();
    const result = await run(dependencies);
    expect(judge.judge).toHaveBeenCalledTimes(1);
    expect(result.outcome).toBe("judgement_done");
  });

  it("stops with judge_unavailable after one call when the judge cannot be reached", async () => {
    for (const code of [
      "configuration_unavailable",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_permission_denied",
    ] as const) {
      const { commands, dependencies, judge } = setup({
        batches: [batch(0), batch(1)],
        judge: () => failed(code),
        waveSize: 1,
      });
      const result = await run(dependencies);
      expect(judge.judge).toHaveBeenCalledTimes(1);
      expect(commands[0]).toMatchObject({
        errorCode: code,
        outcome: "judge_unavailable",
        rows: null,
      });
      expect(result).toMatchObject({
        outcome: "judgement_done",
        pending: 2,
        stopReason: "judge_unavailable",
      });
    }
  });

  it("backs off for thirty seconds an attempt when the provider rate-limits", async () => {
    const { commands, dependencies, judge } = setup({
      judge: () => failed("provider_rate_limited"),
    });
    const result = await run(dependencies);
    expect(judge.judge).toHaveBeenCalledTimes(1);
    expect(commands[0]).toMatchObject({
      errorCode: "provider_rate_limited",
      outcome: "provider_failed",
    });
    expect(result).toMatchObject({
      outcome: "judgement_backoff",
      pending: 1,
      retryAt: "2026-11-20T10:00:30.000Z",
    });
    // The second attempt is the last, so a rate limit then leaves the profiles
    // not judged for this cycle instead of waiting for a third call.
    const second = setup({
      batches: [batch(0, 1)],
      judge: () => failed("provider_rate_limited"),
    });
    expect(await run(second.dependencies)).toMatchObject({
      notJudged: 2,
      outcome: "judgement_done",
      retryAt: null,
    });
  });

  it("settles a call that threw as an unknown provider failure and tries the batch again", async () => {
    const { commands, dependencies, judge } = setup({
      judge: (request, call) =>
        call === 1 ? new Error("socket hang up") : succeeded(answer(request)),
    });
    const result = await run(dependencies);
    expect(judge.judge).toHaveBeenCalledTimes(2);
    expect(commands[0]).toMatchObject({
      errorCode: "provider_unknown_failure",
      outcome: "provider_failed",
    });
    expect(result).toMatchObject({ calls: 2, judged: 2 });
  });

  it("treats a malformed answer as invalid output with its cost", async () => {
    const { commands, dependencies } = setup({
      judge: () => ({
        errorCode: "autonomous_sourcing_judgement_output_invalid",
        inputTokenCount: 10_000,
        outcome: "failed",
        outputTokenCount: 16_000,
        retryable: true,
        usage: {
          cachedInputTokens: 0,
          inputTokens: 10_000,
          outputTokens: 16_000,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
      }),
    });
    await run(dependencies);
    expect(commands[0]).toMatchObject({
      errorCode: null,
      outcome: "answered",
      outputTokenCount: 16_000,
    });
    expect(commands[0]!.cost.status).toBe("calculated");
  });

  it("lets a thrown settle propagate after every batch of the wave has settled", async () => {
    const { dependencies, doors } = setup({
      batches: [batch(0), batch(1)],
      settleError: true,
    });
    await expect(run(dependencies)).rejects.toThrow("connection lost");
    expect(doors.settleAutonomousSourcingJudgementBatch).toHaveBeenCalledTimes(
      2,
    );
    expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("throws when the door refuses an answer that was paid for", async () => {
    const { dependencies, doors } = setup();
    doors.settleAutonomousSourcingJudgementBatch.mockResolvedValueOnce({
      outcome: "invalid_request",
    } as never);
    await expect(run(dependencies)).rejects.toThrow(
      "autonomous_sourcing_judgement_settle_refused",
    );
  });

  it("runs batches in waves of four and yields when the budget no longer allows a call", async () => {
    const eight = Array.from({ length: 8 }, (_unused, index) => batch(index));
    const { dependencies, judge } = setup({
      batches: eight,
      budgetMilliseconds: 200_000,
      clockStepMilliseconds: 40_000,
    });
    const result = await run(dependencies);
    // The first wave starts with the whole budget; by the second the clock has
    // moved on and fewer than 165 seconds remain.
    expect(judge.judge).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({
      judged: 8,
      outcome: "judgement_yielded",
      pending: 4,
    });
  });

  it("starts the second attempt of a batch only when the budget still allows a call", async () => {
    const { dependencies, judge } = setup({
      budgetMilliseconds: 200_000,
      clockStepMilliseconds: 40_000,
      judge: () => succeeded({ profiles: [] }),
    });
    const result = await run(dependencies);
    expect(judge.judge).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      calls: 1,
      outcome: "judgement_yielded",
      pending: 1,
    });
  });

  it("prices the call from the usage the provider reported, and leaves a missing one unknown", async () => {
    const calculated = setup();
    await run(calculated.dependencies);
    // 10,000 input tokens at $2 and 2,000 output tokens at $10 a million.
    expect(calculated.commands[0]!.cost).toEqual({
      costMicroUsd: 40_000,
      status: "calculated",
    });
    const unreported = setup({
      judge: (request) => ({
        inputTokenCount: 0,
        outcome: "succeeded",
        output: answer(request),
        outputTokenCount: 0,
        usage: null,
      }),
    });
    await run(unreported.dependencies);
    expect(unreported.commands[0]!.cost).toEqual({ status: "unknown" });
  });

  it("reports busy, stale, not found and an unpinned prompt without judging", async () => {
    const busy = setup({
      claim: { outcome: "busy", retryAt: "2026-11-20T10:11:00.000Z" },
    });
    expect(await run(busy.dependencies)).toMatchObject({
      outcome: "busy",
      retryAt: "2026-11-20T10:11:00.000Z",
    });
    for (const outcome of ["stale", "not_found"] as const) {
      const refused = setup({ claim: { outcome } });
      expect(await run(refused.dependencies)).toMatchObject({ outcome });
      expect(refused.judge.judge).not.toHaveBeenCalled();
    }
    const unpinned = setup({ claim: { outcome: "prompt_unavailable" } });
    expect(await run(unpinned.dependencies)).toMatchObject({
      outcome: "judgement_done",
      stopReason: "judge_prompt_unavailable",
    });
  });

  it("reports stale when the release is refused or a batch finds the claim gone", async () => {
    const released = setup({ release: "invalid_state" });
    expect((await run(released.dependencies)).outcome).toBe("stale");
    const lost = setup({ begin: () => "stale" });
    expect((await run(lost.dependencies)).outcome).toBe("stale");
    expect(lost.judge.judge).not.toHaveBeenCalled();
  });
});

describe("resolveAutonomousJudgeAnswer", () => {
  const begun = {
    aiRunId: id(7001),
    attemptNumber: 1,
    batchClaimToken: id(6000),
    examples: [],
    jsonSchema: {},
    learnings: [],
    learningsVersionId: null,
    model: "gpt-6-sol",
    outcome: "admitted" as const,
    projectionVersion: 1,
    promptTemplate: "template",
    promptVersionId: id(8000),
    reasoningEffort: "medium",
    roleBrain: brain,
    rows: [row(1)],
    seniorityBand: null,
  };
  const { mapping, request } = buildAutonomousJudgeRequest(begun, now);
  const one = (output: unknown) =>
    resolveAutonomousJudgeAnswer(output, mapping)[0]!;

  it("reads output that does not match the contract as invalid", () => {
    expect(one("nonsense")).toMatchObject({ invalidReason: "output_invalid" });
    expect(one({ profiles: [{ ref: "p1" }] })).toMatchObject({
      invalidReason: "output_invalid",
    });
  });

  it("reads a must-have that is missing, repeated or unknown as a coverage failure", () => {
    expect(one(answer(request, { mustHaveIds: ["m1"] }))).toMatchObject({
      invalidReason: "must_have_coverage",
    });
    expect(one(answer(request, { mustHaveIds: ["m1", "m1"] }))).toMatchObject({
      invalidReason: "must_have_coverage",
    });
    expect(one(answer(request, { mustHaveIds: ["m1", "m9"] }))).toMatchObject({
      invalidReason: "must_have_coverage",
    });
  });

  it("reads an anti-pattern the Role Brain does not have as invalid", () => {
    expect(
      one(answer(request, { hits: [{ evidence: "Acme Payments", id: "a7" }] })),
    ).toMatchObject({ invalidReason: "unknown_anti_pattern" });
  });

  it("reads a reason that mentions gender or age as invalid", () => {
    expect(
      one(answer(request, { reason: "She is a strong female engineer." })),
    ).toMatchObject({ invalidReason: "protected_attribute" });
    expect(
      one(answer(request, { reason: "Ten years of payments experience." })),
    ).toMatchObject({ status: "judged" });
  });

  it("reads a reason that mentions any protected category as invalid, and not nationality or language", () => {
    for (const reason of [
      "A devout Christian with a payments background.",
      "On maternity cover until spring.",
      "Married with two children, so unlikely to relocate.",
    ]) {
      expect(one(answer(request, { reason }))).toMatchObject({
        invalidReason: "protected_attribute",
      });
    }
    expect(
      one(
        answer(request, {
          reason:
            "Fluent in German and based in Berlin with a Brazilian passport.",
        }),
      ),
    ).toMatchObject({ status: "judged" });
  });

  it("gives no for an anti-pattern hit the profile shows, and maybe for one it does not", () => {
    expect(
      one(
        answer(request, {
          hits: [{ evidence: "Acme Payments", id: "a1" }],
          verdict: "maybe",
        }),
      ),
    ).toMatchObject({
      antiPatternHits: [
        { evidence: "Acme Payments", stableKey: "anti_pattern:1" },
      ],
      verdict: "no",
    });
    expect(
      one(
        answer(request, {
          hits: [{ evidence: "Fired twice in one year", id: "a1" }],
        }),
      ),
    ).toMatchObject({ antiPatternHits: [], verdict: "maybe" });
  });

  it("ignores a profile ref that was not sent", () => {
    const output = answer(request);
    const stray = {
      profiles: [...output.profiles, { ...output.profiles[0]!, ref: "p7" }],
    };
    expect(resolveAutonomousJudgeAnswer(stray, mapping)).toHaveLength(1);
  });
});

describe("toAutonomousJudgeProfile", () => {
  it("keeps the work and the profile text and drops school dates and the employer description", () => {
    const projected = toAutonomousJudgeProfile(row(1).profileJson) as Record<
      string,
      unknown
    >;
    expect(projected.currentEmployerDescription).toBeNull();
    expect(projected.profileText).toBe(
      "Led a team of 12 engineers running card payment systems in London.",
    );
    expect(projected.schools).toEqual([
      { endDate: null, name: "State University", startDate: null },
    ]);
    expect(JSON.stringify(projected)).toContain("2019-03");
    expect(Object.keys(projected)).not.toContain("fullName");
  });
});

describe("pinAutonomousSourcingJudgementPrompt", () => {
  it("is available once a prompt is pinned, and says why when it is not", async () => {
    const door = (outcome: string) => ({
      pinAutonomousSourcingJudgementPrompt: vi.fn(async () =>
        outcome === "pinned" || outcome === "replayed"
          ? { outcome, promptVersionId: id(8000) }
          : { outcome },
      ) as never,
    });
    for (const [outcome, expected] of [
      ["pinned", "available"],
      ["replayed", "available"],
      ["unavailable", "unavailable"],
      ["stale", "stale"],
      ["not_found", "not_found"],
    ] as const) {
      expect(
        await pinAutonomousSourcingJudgementPrompt(door(outcome), { cycleId }),
      ).toBe(expected);
    }
  });
});

// ---------------------------------------------------------------------------
// PRO-671: the seniority band caps the verdict
// ---------------------------------------------------------------------------

type FixtureProfile = Readonly<{
  title: string;
  /** Whole years of work to the cycle day, or null for a profile with no dated work. */
  years: number | null;
  /** Where the profile sits against the band the tests pin. */
  fit: "below" | "within" | "above" | "unknown";
  /** What the fake judge says before the band is applied. */
  modelVerdict: "strong" | "maybe" | "no";
}>;

/**
 * A profile whose current role carries the title and began the given years before the cycle day.
 * Its text names the fixture entry, so a fake judge can tell which one it was handed.
 */
const rowOf = (n: number, profile: FixtureProfile, entry = n - 1) => {
  const base = row(
    n,
    `Led a team of 12 engineers running card payment systems in London. Fixture entry ${String(entry)}.`,
  );
  return {
    ...base,
    profileJson: {
      ...base.profileJson,
      currentEmployment:
        profile.years === null
          ? []
          : [
              {
                companyId: 7,
                employerName: "Acme Payments",
                endDate: null,
                startDate: {
                  precision: "month",
                  value: `${String(2026 - profile.years)}-10`,
                },
                title: profile.title,
              },
            ],
      currentTitle: profile.title,
      schools: [],
    },
  } satisfies AutonomousSourcingJudgementRow;
};

const midToSeniorBand: RoleBrainSeniorityBand = {
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 12,
  yearsMin: 4,
};

/** The verdicts a fake judge hands out in turn, so every verdict meets every kind of profile. */
const verdictCycle = ["strong", "maybe", "no"] as const;
const profile = (
  title: string,
  years: number | null,
  fit: FixtureProfile["fit"],
  index: number,
): FixtureProfile => ({
  fit,
  modelVerdict: verdictCycle[index % verdictCycle.length]!,
  title,
  years,
});

/**
 * A synthetic replay of the decisions in the ticket's local test: a "Software Engineer" Role at a
 * Series B company. The 20 rejected as too senior carry the ticket's title
 * counts (7 Member of Technical Staff, 5 Software Engineer, 2 Senior Software Engineer, 2
 * Principal Engineer, 2 VP of Engineering, 1 Staff Software Engineer, 1 Technical Steering
 * Committee Co-Chair), with years that make the unmarked titles too many. The 14 approved, with one more
 * in-band profile to fill the fifth batch, are in band. Junior titles and unmarked titles with too few years stand for the other side of the band,
 * and one profile has no dated work. The two "Senior Software Engineer" rejections read as senior,
 * which is inside a mid to senior band, so the title decides and the judge keeps its verdict for
 * them: the title wins over years by design, and a Member who finds them too senior still rejects.
 */
const tooSenior = [
  ...[14, 15, 16, 17, 18, 20, 21].map(
    (years) => ["Member of Technical Staff", years, "above"] as const,
  ),
  ...[13, 14, 16, 19, 21].map(
    (years) => ["Software Engineer", years, "above"] as const,
  ),
  ["Principal Engineer", 9, "above"] as const,
  ["Principal Engineer", 15, "above"] as const,
  ["VP of Engineering", 12, "above"] as const,
  ["VP of Engineering", 20, "above"] as const,
  ["Staff Software Engineer", 8, "above"] as const,
  ["Technical Steering Committee Co-Chair", 15, "above"] as const,
  ["Senior Software Engineer", 13, "within"] as const,
  ["Senior Software Engineer", 17, "within"] as const,
];
const approved = [
  ...[6, 9, 12, 14].map(
    (years) => ["Senior Software Engineer", years, "within"] as const,
  ),
  ...[4, 5, 6, 8, 10, 12].map(
    (years) => ["Software Engineer", years, "within"] as const,
  ),
  ["Mid-Level Software Engineer", 4, "within"] as const,
  ["Backend Engineer", 7, "within"] as const,
  ["Backend Engineer", 9, "within"] as const,
  ["Member of Technical Staff", 9, "within"] as const,
  ["Senior Software Engineer", 5, "within"] as const,
];
const tooJunior = [
  ["Junior Software Engineer", 2, "below"] as const,
  ["Associate Software Engineer", 1, "below"] as const,
  ["Software Engineer", 2, "below"] as const,
  ["Software Engineer", 3, "below"] as const,
  ["Software Engineer", null, "unknown"] as const,
];
const warpFixture: readonly FixtureProfile[] = [
  ...tooSenior,
  ...approved,
  ...tooJunior,
].map(([title, years, fit], index) => profile(title, years, fit, index));

/** A fake judge that gives each profile the verdict its fixture entry names. */
const fixtureJudge =
  (profiles: readonly FixtureProfile[]) =>
  (request: AutonomousSourcingProfileJudgeRequest) => {
    const output = answer(request);
    return succeeded({
      profiles: output.profiles.map((entry, index) => {
        const sent = JSON.stringify(request.input.profiles[index]!.profile);
        const fixtureIndex = Number(/Fixture entry (\d+)\./u.exec(sent)![1]);
        return { ...entry, verdict: profiles[fixtureIndex]!.modelVerdict };
      }),
    });
  };

/** A batch holds at most eight profiles, so a longer fixture is judged in several batches. */
const batchSize = 8;

describe("the judge and the seniority band", () => {
  const settled = async (
    profiles: readonly FixtureProfile[],
    seniorityBand: RoleBrainSeniorityBand | null,
  ) => {
    const size = Math.min(profiles.length, batchSize);
    const { commands, dependencies, requests } = setup({
      batches: Array.from(
        { length: Math.ceil(profiles.length / size) },
        (_unused, index) => batch(index),
      ),
      judge: fixtureJudge(profiles),
      // The fake numbers a batch's rows from ten times its index, so this reads that back.
      rowFor: (n) => {
        const entry = Math.floor((n - 1) / 10) * size + ((n - 1) % 10);
        return rowOf(n, profiles[entry]!, entry);
      },
      rowsPerBatch: size,
      seniorityBand,
    });
    await run(dependencies);
    const byResult = new Map(
      commands
        .flatMap((command) => judgedRows(command))
        .map((stored) => [stored.resultId, stored]),
    );
    expect(byResult.size).toBe(profiles.length);
    const rows = profiles.map((_entry, entry) => {
      const n = Math.floor(entry / size) * 10 + (entry % size) + 1;
      return byResult.get(id(4000 + n))!;
    });
    return { requests, rows };
  };

  it("judges every profile outside the band no, and keeps the fake judge's verdict for every profile inside it", async () => {
    expect(warpFixture).toHaveLength(40);
    expect(warpFixture.filter((entry) => entry.fit === "above")).toHaveLength(
      18,
    );
    const { rows } = await settled(warpFixture, midToSeniorBand);
    for (const [index, entry] of warpFixture.entries()) {
      const stored = rows[index]!;
      expect(stored.seniorityFit, entry.title).toBe(entry.fit);
      expect(stored.modelVerdict).toBe(entry.modelVerdict);
      if (entry.fit === "above" || entry.fit === "below") {
        expect(stored.verdict, `${entry.title} ${String(entry.years)}`).toBe(
          "no",
        );
      } else {
        expect(stored.verdict, `${entry.title} ${String(entry.years)}`).toBe(
          entry.modelVerdict,
        );
      }
    }
    const outside = rows.filter(
      (stored) =>
        stored.seniorityFit === "above" || stored.seniorityFit === "below",
    );
    expect(outside).toHaveLength(22);
    expect(outside.every((stored) => stored.verdict === "no")).toBe(true);
    const inside = rows.filter(
      (stored) =>
        stored.seniorityFit === "within" || stored.seniorityFit === "unknown",
    );
    expect(inside).toHaveLength(18);
    expect(
      inside.every((stored) => stored.verdict === stored.modelVerdict),
    ).toBe(true);
  });

  it("never raises a verdict: the same profiles under no band keep exactly the model's verdicts", async () => {
    const { rows } = await settled(warpFixture, null);
    for (const [index, entry] of warpFixture.entries()) {
      expect(rows[index]).toMatchObject({
        seniorityFit: null,
        seniorityLevel: null,
        verdict: entry.modelVerdict,
      });
      expect(rows[index]!.reason).toBe("Leads a payments team.");
    }
  });

  it("records the title's level, and none when the years decided", async () => {
    const { rows } = await settled(
      [
        profile("Principal Engineer", 9, "above", 0),
        profile("Member of Technical Staff", 20, "above", 0),
        profile("Junior Software Engineer", 2, "below", 0),
        profile("Software Engineer", null, "unknown", 0),
        profile("Mid-Level Software Engineer", 5, "within", 0),
      ],
      midToSeniorBand,
    );
    expect(
      rows.map((stored) => [stored.seniorityLevel, stored.seniorityFit]),
    ).toEqual([
      ["lead", "above"],
      [null, "above"],
      ["junior", "below"],
      [null, "unknown"],
      ["mid", "within"],
    ]);
  });

  it("reads the level from the title of the role held now and not from an earlier one", async () => {
    const earlier = {
      ...rowOf(1, profile("Software Engineer", 6, "within", 0)),
    };
    const withPastDirector = {
      ...earlier,
      profileJson: {
        ...earlier.profileJson,
        pastEmployment: [
          {
            companyId: 8,
            employerName: "Beta Bank",
            endDate: { precision: "month", value: "2020-01" },
            startDate: { precision: "month", value: "2016-01" },
            title: "VP of Engineering",
          },
        ],
      },
    };
    const { commands, dependencies } = setup({
      rowFor: () => withPastDirector,
      rowsPerBatch: 1,
      seniorityBand: midToSeniorBand,
    });
    await run(dependencies);
    expect(judgedRows(commands[0]!)[0]).toMatchObject({
      seniorityFit: "within",
      seniorityLevel: null,
      verdict: "strong",
    });
  });

  it("writes a true reason when the band made the verdict no, and keeps the model's reason otherwise", async () => {
    const { rows } = await settled(
      [
        {
          fit: "above",
          modelVerdict: "strong",
          title: "VP of Engineering",
          years: 20,
        },
        {
          fit: "below",
          modelVerdict: "maybe",
          title: "Software Engineer",
          years: 1,
        },
        {
          fit: "above",
          modelVerdict: "no",
          title: "VP of Engineering",
          years: 20,
        },
        {
          fit: "within",
          modelVerdict: "strong",
          title: "Senior Engineer",
          years: 6,
        },
      ],
      midToSeniorBand,
    );
    expect(rows.map((stored) => stored.reason)).toEqual([
      "The current title states a level above the seniority band of this Role.",
      "The work history places this person below the seniority band of this Role.",
      "Leads a payments team.",
      "Leads a payments team.",
    ]);
    for (const stored of rows) {
      expect(
        autonomousSourcingJudgementProtectedAttributeFindings(stored.reason),
      ).toHaveLength(0);
      expect(stored.reason.length).toBeLessThanOrEqual(300);
    }
  });

  it("does not send the level, the fit, the band or the months to the model", async () => {
    const { requests } = await settled(
      warpFixture.slice(0, 6),
      midToSeniorBand,
    );
    const sent = JSON.stringify(requests[0]);
    for (const word of [
      "seniorityFit",
      "seniorityLevel",
      "seniorityBand",
      "levelMin",
      "yearsMin",
      "experienceMonths",
    ]) {
      expect(sent).not.toContain(word);
    }
  });

  it("computes the months to the day the step runs, so the same dates read differently later", async () => {
    const eleven = profile("Software Engineer", 12, "within", 0);
    const { commands, dependencies } = setup({
      rowFor: (n) => rowOf(n, eleven),
      rowsPerBatch: 1,
      seniorityBand: midToSeniorBand,
    });
    const later = new Date("2028-12-01T00:00:00.000Z");
    await run({ ...dependencies, now: () => later });
    expect(judgedRows(commands[0]!)[0]).toMatchObject({
      seniorityFit: "above",
      verdict: "no",
    });
  });

  it("settles an invalid row without a level or a fit", async () => {
    const { commands, dependencies } = setup({
      judge: () => succeeded("nonsense"),
      rowsPerBatch: 1,
      seniorityBand: midToSeniorBand,
    });
    await run(dependencies);
    const [invalid] = commands[0]!.rows ?? [];
    expect(invalid).toMatchObject({ status: "invalid" });
    expect(Object.keys(invalid!)).not.toContain("seniorityFit");
  });

  it("reads a title that spans levels as a span: Head of Engineering is above a mid to senior band at manager and within a director to executive one at director", () => {
    const seniorityUnder = (band: RoleBrainSeniorityBand) =>
      [
        ...buildAutonomousJudgeRequest(
          {
            examples: [],
            jsonSchema: {},
            learnings: [],
            model: "gpt-6-sol",
            promptTemplate: "template",
            reasoningEffort: null,
            roleBrain: brain,
            rows: [rowOf(1, profile("Head of Engineering", 9, "above", 0))],
            seniorityBand: band,
          },
          now,
        ).mapping.profiles.values(),
      ].map((entry) => entry.seniority);
    expect(seniorityUnder(midToSeniorBand)).toEqual([
      { fit: "above", level: "manager" },
    ]);
    expect(
      seniorityUnder({
        levelMax: "executive",
        levelMin: "director",
        yearsMax: 30,
        yearsMin: 8,
      }),
    ).toEqual([{ fit: "within", level: "director" }]);
  });

  it("throws when the door refuses a fit that disagrees with the pinned band, after every batch of the wave has settled and with the cycle's claim unreleased", async () => {
    const { dependencies, doors, judge } = setup({
      batches: [batch(0), batch(1)],
      rowFor: (n) =>
        rowOf(n, profile("Senior Software Engineer", 6, "within", n)),
      seniorityBand: midToSeniorBand,
    });
    // The stage read a band at begin and so sends a fit with each row, while the settle door's
    // pinned version has none, so it answers invalid_request and stores nothing.
    doors.settleAutonomousSourcingJudgementBatch.mockResolvedValueOnce({
      outcome: "invalid_request",
    } as never);

    await expect(run(dependencies)).rejects.toThrow(
      "autonomous_sourcing_judgement_settle_refused",
    );

    const [refused] =
      doors.settleAutonomousSourcingJudgementBatch.mock.calls[0]!;
    expect(judgedRows(refused)).not.toHaveLength(0);
    expect(
      judgedRows(refused).map((stored) => [
        stored.seniorityLevel,
        stored.seniorityFit,
      ]),
    ).toEqual(judgedRows(refused).map(() => ["senior", "within"]));
    expect(doors.settleAutonomousSourcingJudgementBatch).toHaveBeenCalledTimes(
      2,
    );
    // The paid answer is not sent again as the same attempt: each batch was called once, and the
    // step ends without releasing the claim, so the batch waits for its lease to lapse.
    expect(judge.judge).toHaveBeenCalledTimes(2);
    expect(doors.releaseAutonomousSourcingCycle).not.toHaveBeenCalled();
  });

  it("maps the band onto the request's mapping once for each profile", () => {
    const { mapping } = buildAutonomousJudgeRequest(
      {
        examples: [],
        jsonSchema: {},
        learnings: [],
        model: "gpt-6-sol",
        promptTemplate: "template",
        reasoningEffort: null,
        roleBrain: brain,
        rows: [
          rowOf(1, profile("VP of Engineering", 20, "above", 0)),
          rowOf(2, profile("Software Engineer", 6, "within", 0)),
        ],
        seniorityBand: midToSeniorBand,
      },
      now,
    );
    expect(
      [...mapping.profiles.values()].map((entry) => entry.seniority),
    ).toEqual([
      { fit: "above", level: "executive" },
      { fit: "within", level: null },
    ]);
  });
});

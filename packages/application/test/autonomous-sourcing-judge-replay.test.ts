import { autonomousSourcingLearningAgentJsonSchema } from "@provena/contracts";
import type { RoleBrainSeniorityBand } from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  buildAutonomousJudgeRequest,
  deadLetterAutonomousJudgeReplay,
  finalizeAutonomousJudgeReplay,
  runAutonomousJudgeReplayLearningStep,
  runAutonomousJudgeReplayStep,
  toAutonomousJudgeReplayRows,
  type AutonomousJudgeReplayLearningStepDependencies,
  type AutonomousJudgeReplayPendingBatch,
  type AutonomousJudgeReplayStepDependencies,
  type AutonomousSourcingLearningAgentOutcome,
  type AutonomousSourcingLearningAgentPort,
  type AutonomousSourcingLearningAgentRequest,
  type AutonomousSourcingLearningContext,
  type AutonomousSourcingLearningPrompt,
  type AutonomousSourcingJudgementBrain,
  type AutonomousSourcingJudgementRow,
  type AutonomousSourcingProfileJudgeOutcome,
  type AutonomousSourcingProfileJudgeRequest,
  type BeginAutonomousJudgeReplayBatchCommand,
  type BeginAutonomousJudgeReplayBatchPortResult,
  type BeginAutonomousJudgeReplayLearningPortResult,
  type ClaimAutonomousJudgeReplayPortResult,
  type CompleteAutonomousJudgeReplayLearningCommand,
  type CompleteAutonomousJudgeReplayLearningPortResult,
  type FinalizeAutonomousJudgeReplayPortResult,
  type RecordAutonomousJudgeReplayLearningAttemptCommand,
  type RecordAutonomousJudgeReplayLearningAttemptPortResult,
  type SettleAutonomousJudgeReplayBatchCommand,
  type SettleAutonomousJudgeReplayBatchPortResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const replayId = id(1);
const claimToken = id(2);
const now = new Date("2026-11-25T10:00:00.000Z");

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

const profileText =
  "Led a team of 12 engineers running card payment systems in London.";

const row = (n: number): AutonomousSourcingJudgementRow => ({
  profileJson: {
    currentCompanyName: "Acme Payments",
    currentEmployment: [],
    currentTitle: "Staff Engineer",
    fullName: `Zed Quillfeather ${String(n)}`,
    headline: "Quillfeather headline",
    linkedinUrl: `https://www.linkedin.com/in/zed-quillfeather-${String(n)}`,
    location: "London",
    pastEmployment: [],
    photoUrl: "https://photos.example.test/zed.png",
    profileText,
    schemaVersion: 5,
    schools: [],
  },
  profileSnapshotId: id(5000 + n),
  resultId: id(4000 + n),
});

const batch = (
  index: number,
  attemptCount = 0,
): AutonomousJudgeReplayPendingBatch => ({
  attemptCount,
  batchId: id(3000 + index),
  batchIndex: index,
});

type Answer = Readonly<{
  verdict?: "strong" | "maybe" | "no";
  readings?: readonly ("met" | "not_met" | "cant_tell")[];
  evidence?: string | null;
  reason?: string;
  hits?: readonly { id: string; evidence: string }[];
  profiles?: readonly number[];
}>;

function answer(
  request: AutonomousSourcingProfileJudgeRequest,
  options: Answer = {},
) {
  const refs = request.input.profiles.map((profile) => profile.ref);
  const chosen = options.profiles ?? refs.map((_ref, index) => index + 1);
  return {
    profiles: chosen.map((position) => ({
      antiPatterns: options.hits ?? [],
      mustHaves: request.input.roleBrain.mustHaves.map((m, index) => ({
        evidence:
          options.evidence === undefined
            ? "Led a team of 12 engineers"
            : options.evidence,
        id: m.id,
        reading: options.readings?.[index] ?? "met",
      })),
      reason: options.reason ?? "REASONMARKER Leads a payments team.",
      ref: refs[position - 1]!,
      verdict: options.verdict ?? "strong",
    })),
  };
}

const usage = {
  cachedInputTokens: 0,
  inputTokens: 10_000,
  outputTokens: 2_000,
  reasoningTokens: 500,
  webSearchCalls: 0,
};
const succeeded = (output: unknown): AutonomousSourcingProfileJudgeOutcome => ({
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
  waiting: AutonomousSourcingJudgementRow[];
  status: "pending" | "claimed" | "persisted";
};

type Options = Readonly<{
  claim?: ClaimAutonomousJudgeReplayPortResult;
  batches?: readonly AutonomousJudgeReplayPendingBatch[];
  rowsPerBatch?: number;
  learnings?: readonly string[];
  seniorityBand?: RoleBrainSeniorityBand | null;
  rowFor?: (n: number) => AutonomousSourcingJudgementRow;
  begin?: (
    batchId: string,
  ) =>
    | Exclude<BeginAutonomousJudgeReplayBatchPortResult["outcome"], "admitted">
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
      status: "pending",
      waiting: Array.from({ length: rowsPerBatch }, (_unused, position) =>
        (options.rowFor ?? row)(index * 10 + position + 1),
      ),
    });
  });
  const requests: AutonomousSourcingProfileJudgeRequest[] = [];
  const commands: SettleAutonomousJudgeReplayBatchCommand[] = [];
  let judgeCalls = 0;

  const doors = {
    beginAutonomousJudgeReplayBatch: vi.fn(
      async (
        command: BeginAutonomousJudgeReplayBatchCommand,
      ): Promise<BeginAutonomousJudgeReplayBatchPortResult> => {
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
          examples: [],
          jsonSchema: { type: "object" },
          learnings: options.learnings ?? [],
          learningsVersionId: options.learnings === undefined ? null : id(8500),
          model: "gpt-6-sol",
          outcome: "admitted" as const,
          projectionVersion: 1,
          promptTemplate: "template",
          promptVersionId: id(8000),
          reasoningEffort: "medium",
          roleBrain: brain,
          rows: [...current.waiting],
          seniorityBand: options.seniorityBand ?? null,
        };
      },
    ),
    beginAutonomousJudgeReplayLearning: vi.fn(
      async (): Promise<BeginAutonomousJudgeReplayLearningPortResult> => ({
        outcome: "not_applicable",
      }),
    ),
    claimAutonomousJudgeReplay: vi.fn(
      async (): Promise<ClaimAutonomousJudgeReplayPortResult> =>
        options.claim ?? {
          claimToken,
          leaseExpiresAt: "2026-11-25T10:11:00.000Z",
          outcome: "claimed",
          pending: batches,
        },
    ),
    completeAutonomousJudgeReplayLearning: vi.fn(
      async (): Promise<CompleteAutonomousJudgeReplayLearningPortResult> => ({
        outcome: "stale",
      }),
    ),
    deadLetterAutonomousJudgeReplay: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    finalizeAutonomousJudgeReplay: vi.fn(
      async (): Promise<FinalizeAutonomousJudgeReplayPortResult> => ({
        invalidCount: 1,
        judgedCount: 4,
        notReachedCount: 2,
        outcome: "finalized",
        skippedCount: 3,
      }),
    ),
    recordAutonomousJudgeReplayLearningAttempt: vi.fn(
      async (): Promise<RecordAutonomousJudgeReplayLearningAttemptPortResult> => ({
        outcome: "replayed",
      }),
    ),
    releaseAutonomousJudgeReplay: vi.fn(async () => ({
      outcome: options.release ?? ("released" as const),
    })),
    settleAutonomousJudgeReplayBatch: vi.fn(
      async (
        command: SettleAutonomousJudgeReplayBatchCommand,
      ): Promise<SettleAutonomousJudgeReplayBatchPortResult> => {
        if (options.settleError === true) throw new Error("connection lost");
        commands.push(command);
        const entry = state.get(command.batchId)!;
        let judged = 0;
        let invalid = 0;
        for (const settled of command.rows ?? []) {
          if (settled.status === "judged") {
            judged += 1;
            entry.waiting = entry.waiting.filter(
              (waiting) => waiting.resultId !== settled.resultId,
            );
          } else {
            invalid += 1;
          }
        }
        let notReached = 0;
        if (entry.attempts >= 2) {
          notReached = command.rows === null ? entry.waiting.length : 0;
          entry.waiting = [];
        }
        entry.status = entry.waiting.length === 0 ? "persisted" : "pending";
        return {
          batchStatus: entry.status === "persisted" ? "persisted" : "pending",
          invalidCount: invalid,
          judgedCount: judged,
          notReachedCount: notReached,
          outcome: "settled",
        };
      },
    ),
  };
  const judge = {
    judge: vi.fn(async (request: AutonomousSourcingProfileJudgeRequest) => {
      requests.push(request);
      judgeCalls += 1;
      clock += options.clockStepMilliseconds ?? 0;
      const produced =
        options.judge?.(request, judgeCalls) ?? succeeded(answer(request));
      if (produced instanceof Error) throw produced;
      return produced;
    }),
  };
  const dependencies: AutonomousJudgeReplayStepDependencies = {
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

const run = (dependencies: AutonomousJudgeReplayStepDependencies) =>
  runAutonomousJudgeReplayStep(dependencies, { replayId });

describe("runAutonomousJudgeReplayStep", () => {
  it("judges a batch with one call and settles each profile with the readings only", async () => {
    const { commands, dependencies, doors, judge } = setup();
    const result = await run(dependencies);
    expect(result).toEqual({
      calls: 1,
      invalid: 0,
      judged: 2,
      notReached: 0,
      outcome: "replay_done",
      pending: 0,
      retryAt: null,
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
    expect(commands[0]!.rows).toEqual([
      {
        antiPatternKeys: [],
        modelVerdict: "strong",
        readings: [
          { reading: "met", stableKey: "must_have:1" },
          { reading: "met", stableKey: "must_have:2" },
        ],
        resultId: id(4001),
        status: "judged",
        verdict: "strong",
      },
      {
        antiPatternKeys: [],
        modelVerdict: "strong",
        readings: [
          { reading: "met", stableKey: "must_have:1" },
          { reading: "met", stableKey: "must_have:2" },
        ],
        resultId: id(4002),
        status: "judged",
        verdict: "strong",
      },
    ]);
    expect(doors.releaseAutonomousJudgeReplay).toHaveBeenCalledWith({
      claimToken,
      replayId,
    });
  });

  it("hands the port no evidence, no reason and no profile text", async () => {
    const { commands, dependencies } = setup({
      judge: (request) =>
        succeeded(
          answer(request, {
            hits: [{ evidence: "Led a team of 12 engineers", id: "a1" }],
            verdict: "maybe",
          }),
        ),
    });
    await run(dependencies);
    const sent = JSON.stringify(commands);
    for (const forbidden of [
      "evidence",
      "reason",
      "REASONMARKER",
      "modelReading",
      "Led a team of 12 engineers",
      "Quillfeather",
      "linkedin",
      "payment systems",
    ]) {
      expect(sent).not.toContain(forbidden);
    }
    expect(commands[0]!.rows![0]).toEqual({
      antiPatternKeys: ["anti_pattern:1"],
      modelVerdict: "maybe",
      readings: [
        { reading: "met", stableKey: "must_have:1" },
        { reading: "met", stableKey: "must_have:2" },
      ],
      resultId: id(4001),
      status: "judged",
      verdict: "no",
    });
  });

  it("applies the same code verdict rules as the engine's judge", async () => {
    const { commands, dependencies } = setup({
      judge: (request) =>
        succeeded(
          answer(request, {
            evidence: null,
            readings: ["met", "cant_tell"],
            verdict: "strong",
          }),
        ),
    });
    await run(dependencies);
    const rows = commands[0]!.rows!;
    expect(rows[0]).toMatchObject({ modelVerdict: "strong", verdict: "maybe" });
    expect(
      rows[0]!.status === "judged" &&
        rows[0]!.readings.map((reading) => reading.reading),
    ).toEqual(["cant_tell", "cant_tell"]);
  });

  describe("with the seniority band of the batch's Role Brain version", () => {
    const midToSenior: RoleBrainSeniorityBand = {
      levelMax: "senior",
      levelMin: "mid",
      yearsMax: 12,
      yearsMin: 4,
    };
    /** A profile whose current role carries the title and began eight years before the replay day. */
    const titled =
      (title: string) =>
      (n: number): AutonomousSourcingJudgementRow => {
        const base = row(n);
        return {
          ...base,
          profileJson: {
            ...base.profileJson,
            currentEmployment: [
              {
                companyId: 7,
                employerName: "Acme Payments",
                endDate: null,
                startDate: { precision: "month", value: "2018-10" },
                title,
              },
            ],
          },
        };
      };

    it("caps a verdict at no for a person outside the band, as the engine's judge does, and keeps the model's verdict apart", async () => {
      const { commands, dependencies } = setup({
        rowFor: titled("VP of Engineering"),
        seniorityBand: midToSenior,
      });
      await run(dependencies);
      expect(commands[0]!.rows).toEqual([
        expect.objectContaining({
          modelVerdict: "strong",
          resultId: id(4001),
          verdict: "no",
        }),
        expect.objectContaining({
          modelVerdict: "strong",
          resultId: id(4002),
          verdict: "no",
        }),
      ]);
    });

    it("keeps the verdict of a person inside the band, and of any person when the version has no band", async () => {
      const inside = setup({
        rowFor: titled("Senior Software Engineer"),
        seniorityBand: midToSenior,
      });
      await run(inside.dependencies);
      expect(
        inside.commands[0]!.rows!.map((entry) =>
          entry.status === "judged" ? entry.verdict : null,
        ),
      ).toEqual(["strong", "strong"]);
      const bandless = setup({
        rowFor: titled("VP of Engineering"),
        seniorityBand: null,
      });
      await run(bandless.dependencies);
      expect(
        bandless.commands[0]!.rows!.map((entry) =>
          entry.status === "judged" ? entry.verdict : null,
        ),
      ).toEqual(["strong", "strong"]);
    });

    it("stores no level and no fit: a replay row keeps the same keys as before", async () => {
      const { commands, dependencies } = setup({
        rowFor: titled("VP of Engineering"),
        seniorityBand: midToSenior,
      });
      await run(dependencies);
      for (const entry of commands[0]!.rows!) {
        expect(Object.keys(entry).sort()).toEqual([
          "antiPatternKeys",
          "modelVerdict",
          "readings",
          "resultId",
          "status",
          "verdict",
        ]);
      }
    });
  });

  it("builds the request the engine's judge would build from the same inputs", () => {
    const admitted = {
      aiRunId: id(7001),
      attemptNumber: 1,
      batchClaimToken: id(6000),
      examples: [],
      jsonSchema: { type: "object" },
      learnings: ["Prefer people who have run payments"],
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
    const fromWholeResult = buildAutonomousJudgeRequest(admitted, now);
    const fromPickedFields = buildAutonomousJudgeRequest(
      {
        examples: admitted.examples,
        jsonSchema: admitted.jsonSchema,
        learnings: admitted.learnings,
        model: admitted.model,
        promptTemplate: admitted.promptTemplate,
        reasoningEffort: admitted.reasoningEffort,
        roleBrain: admitted.roleBrain,
        rows: admitted.rows,
        seniorityBand: admitted.seniorityBand,
      },
      now,
    );
    expect(fromPickedFields.request).toEqual(fromWholeResult.request);
    expect(fromPickedFields.request.input.learnings).toEqual([
      "Prefer people who have run payments",
    ]);
    expect(JSON.stringify(fromPickedFields.request.input)).not.toContain(
      "Quillfeather",
    );
  });

  it("asks again once for a profile whose answer was invalid, and keeps it invalid after that", async () => {
    const { commands, dependencies, judge } = setup({
      judge: (request) =>
        succeeded(answer(request, { reason: "Looks young for the role." })),
    });
    const result = await run(dependencies);
    expect(judge.judge).toHaveBeenCalledTimes(2);
    expect(commands).toHaveLength(2);
    expect(commands[1]).toMatchObject({ aiRunId: id(7002) });
    expect(commands[1]!.rows).toEqual([
      {
        invalidReason: "protected_attribute",
        resultId: id(4001),
        status: "invalid",
      },
      {
        invalidReason: "protected_attribute",
        resultId: id(4002),
        status: "invalid",
      },
    ]);
    expect(result).toMatchObject({
      calls: 2,
      invalid: 4,
      judged: 0,
      outcome: "replay_done",
      pending: 0,
    });
  });

  it("stops before a batch that would pass the cap, without a call", async () => {
    const { dependencies, doors, judge } = setup({
      batches: [batch(0), batch(1), batch(2)],
      begin: () => "cost_cap_reached",
    });
    const result = await run(dependencies);
    expect(judge.judge).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      calls: 0,
      outcome: "replay_done",
      stopReason: "cost_cap_reached",
    });
    expect(doors.releaseAutonomousJudgeReplay).toHaveBeenCalledTimes(1);
  });

  it("ends the replay when the prompt was retired, and prefers that over a cap", async () => {
    const { dependencies } = setup({
      batches: [batch(0), batch(1)],
      begin: (batchId) =>
        batchId === id(3000) ? "cost_cap_reached" : "prompt_unavailable",
    });
    expect(await run(dependencies)).toMatchObject({
      outcome: "replay_done",
      stopReason: "prompt_unavailable",
    });
  });

  it("ends the replay when the judge is not configured or not allowed", async () => {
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
        outcome: "replay_done",
        pending: 2,
        stopReason: "judge_unavailable",
      });
    }
  });

  it("backs off after a rate limit with a wait that grows with the attempt", async () => {
    const { dependencies } = setup({
      judge: () => failed("provider_rate_limited"),
    });
    const result = await run(dependencies);
    expect(result).toMatchObject({
      outcome: "replay_backoff",
      pending: 1,
      retryAt: "2026-11-25T10:00:30.000Z",
    });
  });

  it("treats a provider failure as an answerless attempt and a thrown judge as an unknown failure", async () => {
    const { commands, dependencies } = setup({
      judge: () => new Error("socket closed with a secret in it"),
    });
    await run(dependencies);
    expect(commands[0]).toMatchObject({
      errorCode: "provider_unknown_failure",
      outcome: "provider_failed",
      rows: null,
    });
    expect(JSON.stringify(commands)).not.toContain("secret");
  });

  it("sends no second call when the settle door fails after the first, and releases nothing", async () => {
    const { dependencies, doors, judge } = setup({ settleError: true });
    await expect(run(dependencies)).rejects.toThrow("connection lost");
    expect(judge.judge).toHaveBeenCalledTimes(1);
    expect(doors.releaseAutonomousJudgeReplay).not.toHaveBeenCalled();
  });

  it("throws when the door refuses a paid answer, so the batch stays claimed", async () => {
    const { dependencies, doors, judge } = setup();
    doors.settleAutonomousJudgeReplayBatch.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    await expect(run(dependencies)).rejects.toThrow(
      "autonomous_judge_replay_settle_refused",
    );
    expect(judge.judge).toHaveBeenCalledTimes(1);
  });

  it("answers stale when the settle door says the attempt was interrupted", async () => {
    const { dependencies, doors } = setup();
    doors.settleAutonomousJudgeReplayBatch.mockResolvedValueOnce({
      outcome: "stale",
    });
    expect(await run(dependencies)).toMatchObject({ outcome: "stale" });
    expect(doors.releaseAutonomousJudgeReplay).not.toHaveBeenCalled();
  });

  it("answers busy with the lease end, and stale or not found without work", async () => {
    const busy = setup({
      claim: { outcome: "busy", retryAt: "2026-11-25T10:09:00.000Z" },
    });
    expect(await run(busy.dependencies)).toMatchObject({
      outcome: "busy",
      retryAt: "2026-11-25T10:09:00.000Z",
    });
    for (const outcome of ["stale", "not_found"] as const) {
      const other = setup({ claim: { outcome } });
      expect(await run(other.dependencies)).toMatchObject({
        calls: 0,
        outcome,
      });
      expect(other.judge.judge).not.toHaveBeenCalled();
      expect(
        other.doors.beginAutonomousJudgeReplayBatch,
      ).not.toHaveBeenCalled();
    }
  });

  it("answers stale when the claim cannot be released", async () => {
    const { dependencies } = setup({ release: "stale" });
    expect(await run(dependencies)).toMatchObject({ outcome: "stale" });
  });

  it("runs the batches in waves and yields when the next wave would not fit the budget", async () => {
    const { dependencies, judge } = setup({
      batches: [batch(0), batch(1), batch(2), batch(3)],
      budgetMilliseconds: 200_000,
      clockStepMilliseconds: 50_000,
      waveSize: 2,
    });
    const result = await run(dependencies);
    expect(judge.judge).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      calls: 2,
      judged: 4,
      outcome: "replay_yielded",
      pending: 2,
    });
  });

  it("carries only counts and codes in a step result", async () => {
    const { dependencies } = setup();
    const result = await run(dependencies);
    expect(Object.keys(result).sort()).toEqual([
      "calls",
      "invalid",
      "judged",
      "notReached",
      "outcome",
      "pending",
      "retryAt",
      "stopReason",
    ]);
    expect(JSON.stringify(result)).not.toContain("REASONMARKER");
  });
});

describe("toAutonomousJudgeReplayRows", () => {
  it("turns an unreadable answer into one invalid row for each profile sent", () => {
    const { mapping } = buildAutonomousJudgeRequest(
      {
        examples: [],
        jsonSchema: {},
        learnings: [],
        model: "gpt-6-sol",
        promptTemplate: "template",
        reasoningEffort: null,
        roleBrain: brain,
        rows: [row(1), row(2)],
        seniorityBand: null,
      },
      now,
    );
    expect(toAutonomousJudgeReplayRows({ nonsense: true }, mapping)).toEqual([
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
  });
});

describe("finalizeAutonomousJudgeReplay", () => {
  it("claims again and ends the replay with the stop reason", async () => {
    const { doors } = setup();
    const result = await finalizeAutonomousJudgeReplay(doors, {
      replayId,
      stopReason: "cost_cap_reached",
    });
    expect(doors.finalizeAutonomousJudgeReplay).toHaveBeenCalledWith({
      claimToken,
      replayId,
      stopReason: "cost_cap_reached",
    });
    expect(result).toEqual({
      invalid: 1,
      judged: 4,
      notReached: 2,
      outcome: "finalized",
      retryAt: null,
      skipped: 3,
    });
  });

  it("waits out a live lease and reports a replay that is gone", async () => {
    const busy = setup({
      claim: { outcome: "busy", retryAt: "2026-11-25T10:09:00.000Z" },
    });
    expect(
      await finalizeAutonomousJudgeReplay(busy.doors, {
        replayId,
        stopReason: null,
      }),
    ).toMatchObject({ outcome: "busy", retryAt: "2026-11-25T10:09:00.000Z" });
    const gone = setup({ claim: { outcome: "not_found" } });
    expect(await finalizeAndReturn(gone.doors)).toMatchObject({
      outcome: "not_found",
    });
    expect(gone.doors.finalizeAutonomousJudgeReplay).not.toHaveBeenCalled();
  });

  it("throws when the door refuses to finalize a claimed replay", async () => {
    const { doors } = setup();
    doors.finalizeAutonomousJudgeReplay.mockResolvedValueOnce({
      outcome: "stale",
    });
    await expect(
      finalizeAutonomousJudgeReplay(doors, { replayId, stopReason: null }),
    ).rejects.toThrow("autonomous_judge_replay_finalize_refused");
  });
});

function finalizeAndReturn(doors: ReturnType<typeof setup>["doors"]) {
  return finalizeAutonomousJudgeReplay(doors, { replayId, stopReason: null });
}

describe("deadLetterAutonomousJudgeReplay", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId: id(9),
    outboxEventId: id(10),
    recordId: replayId,
    roleId: null,
    schemaVersion: 1,
  };

  it("dead-letters the replay the event names", async () => {
    const { doors } = setup();
    expect(await deadLetterAutonomousJudgeReplay(doors, envelope)).toEqual({
      outcome: "dead_lettered",
    });
    expect(doors.deadLetterAutonomousJudgeReplay).toHaveBeenCalledWith(
      replayId,
    );
  });

  it("never guesses at a replay when the event no longer parses", async () => {
    const { doors } = setup();
    for (const broken of [
      { ...envelope, roleId: id(11) },
      { ...envelope, recordId: "not-a-uuid" },
      null,
    ]) {
      expect(await deadLetterAutonomousJudgeReplay(doors, broken)).toEqual({
        outcome: "not_found",
      });
    }
    expect(doors.deadLetterAutonomousJudgeReplay).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// PRO-663. The learning step
// ---------------------------------------------------------------------------

const canaryLine = "Canary line about founders who left a scale-up early.";
const canaryNote = "Canary note about the wrong stage.";
const humanLine = "Prefer people who ran a payments team.";
const learningRunId = id(7100);

const learningPrompt: AutonomousSourcingLearningPrompt = Object.freeze({
  jsonSchema: autonomousSourcingLearningAgentJsonSchema,
  model: "gpt-6-sol",
  promptTemplate: "Stored learning template.",
  reasoningEffort: "medium",
});

function learningContext(
  overrides: Partial<AutonomousSourcingLearningContext> = {},
): AutonomousSourcingLearningContext {
  const decision = (
    number: number,
    outcome: "approved" | "rejected",
    verdict: "strong" | "maybe" | "no",
    kind: "reject" | "approval" | "overrule",
  ) => ({
    decision: outcome,
    judgeVerdict: verdict,
    kind,
    note: number === 1 ? canaryNote : null,
    number,
    quickPicks: [outcome === "approved" ? "great_fit" : "wrong_level"] as const,
    targetCompany: { group: "mentioned", name: "Quartz Payments" },
  });
  return {
    decisions: [
      decision(1, "rejected", "maybe", "reject"),
      decision(2, "rejected", "maybe", "reject"),
      decision(3, "rejected", "strong", "overrule"),
      decision(4, "approved", "strong", "approval"),
    ],
    dismissedLines: ["Avoid anyone who has worked in finance."],
    limits: { examples: 10, humanLines: 1, lines: 15 },
    lines: [{ number: 1, origin: "human", text: humanLine }],
    roleBrain: {
      antiPatterns: [],
      locationRule: [],
      mustHaves: ["Payments experience"],
      niceToHaves: [],
      seniority: [],
      targetBackgrounds: [],
    },
    ...overrides,
  };
}

const learningAnswer = (
  lines: readonly object[],
  examples: readonly string[],
) => ({
  examples: examples.map((decisionRef) => ({ decisionRef })),
  lines,
});
const learningLine = (overrides: Record<string, unknown> = {}) => ({
  basedOnLineRef: null,
  decisionRefs: ["d1", "d2", "d3"],
  text: canaryLine,
  ...overrides,
});
const goodLearningOutput = learningAnswer([learningLine()], ["d1", "d3", "d4"]);

const learningUsage = Object.freeze({
  cachedInputTokens: 0,
  inputTokens: 1_000,
  outputTokens: 200,
  reasoningTokens: 0,
  webSearchCalls: 0,
});

const learningSucceeded = (
  output: unknown,
): AutonomousSourcingLearningAgentOutcome => ({
  inputTokenCount: 1_000,
  outcome: "succeeded",
  output,
  outputTokenCount: 200,
  usage: learningUsage,
});

type LearningSetup = Readonly<{
  begin?: BeginAutonomousJudgeReplayLearningPortResult;
  claim?: ClaimAutonomousJudgeReplayPortResult;
  complete?: CompleteAutonomousJudgeReplayLearningPortResult;
  context?: AutonomousSourcingLearningContext;
  record?: RecordAutonomousJudgeReplayLearningAttemptPortResult;
  release?: "released" | "stale" | "invalid_state";
}>;

function learningSetup(
  agentOutcome: AutonomousSourcingLearningAgentOutcome | Error,
  options: LearningSetup = {},
) {
  const requests: AutonomousSourcingLearningAgentRequest[] = [];
  const records: RecordAutonomousJudgeReplayLearningAttemptCommand[] = [];
  const completions: CompleteAutonomousJudgeReplayLearningCommand[] = [];
  let claimHeld = true;
  const agent: AutonomousSourcingLearningAgentPort = {
    draftLearnings: vi.fn(async (request) => {
      requests.push(request);
      if (agentOutcome instanceof Error) throw agentOutcome;
      return agentOutcome;
    }),
  };
  const doors = {
    beginAutonomousJudgeReplayLearning: vi.fn(
      async (): Promise<BeginAutonomousJudgeReplayLearningPortResult> =>
        options.begin ?? {
          aiRunId: learningRunId,
          attemptNumber: 1,
          context: options.context ?? learningContext(),
          outcome: "admitted",
          prompt: learningPrompt,
          promptVersionId: id(8100),
        },
    ),
    claimAutonomousJudgeReplay: vi.fn(
      async (): Promise<ClaimAutonomousJudgeReplayPortResult> => {
        claimHeld = true;
        return (
          options.claim ?? {
            claimToken,
            leaseExpiresAt: "2026-11-25T10:11:00.000Z",
            outcome: "claimed",
            pending: [batch(0)],
          }
        );
      },
    ),
    completeAutonomousJudgeReplayLearning: vi.fn(
      async (
        command: CompleteAutonomousJudgeReplayLearningCommand,
      ): Promise<CompleteAutonomousJudgeReplayLearningPortResult> => {
        completions.push(command);
        return (
          options.complete ?? {
            agentLinesWritten: 1,
            examplesWritten: 3,
            humanLinesKept: 1,
            outcome: "completed",
          }
        );
      },
    ),
    recordAutonomousJudgeReplayLearningAttempt: vi.fn(
      async (
        command: RecordAutonomousJudgeReplayLearningAttemptCommand,
      ): Promise<RecordAutonomousJudgeReplayLearningAttemptPortResult> => {
        records.push(command);
        const recorded = options.record ?? { outcome: "retry" as const };
        // The real door returns the job run to pending, with no claim, when it answers retry.
        if (recorded.outcome === "retry") claimHeld = false;
        return recorded;
      },
    ),
    // The real door answers stale for a job run that is no longer processing under the claim.
    releaseAutonomousJudgeReplay: vi.fn(async () => {
      const held = claimHeld;
      claimHeld = false;
      return {
        outcome:
          options.release ??
          (held ? ("released" as const) : ("stale" as const)),
      };
    }),
  };
  const dependencies: AutonomousJudgeReplayLearningStepDependencies = {
    agent,
    clock: { now: () => now },
    doors,
  };
  return { agent, completions, dependencies, doors, records, requests };
}

const runLearning = (
  dependencies: AutonomousJudgeReplayLearningStepDependencies,
) => runAutonomousJudgeReplayLearningStep(dependencies, { replayId });

describe("runAutonomousJudgeReplayLearningStep", () => {
  it.each(["not_applicable", "already_completed"] as const)(
    "calls no agent for %s and releases the claim",
    async (outcome) => {
      const { agent, doors, dependencies } = learningSetup(
        learningSucceeded(goodLearningOutput),
        { begin: { outcome } },
      );
      expect(await runLearning(dependencies)).toEqual({
        agentCalled: false,
        counts: null,
        outcome,
        retryAt: null,
        stopReason: null,
      });
      expect(agent.draftLearnings).not.toHaveBeenCalled();
      expect(doors.releaseAutonomousJudgeReplay).toHaveBeenCalledWith({
        claimToken,
        replayId,
      });
      expect(
        doors.recordAutonomousJudgeReplayLearningAttempt,
      ).not.toHaveBeenCalled();
      expect(
        doors.completeAutonomousJudgeReplayLearning,
      ).not.toHaveBeenCalled();
    },
  );

  it("builds the request from the context and completes with the resolved answer and counts", async () => {
    const { completions, dependencies, requests } = learningSetup(
      learningSucceeded(goodLearningOutput),
    );
    const result = await runLearning(dependencies);
    expect(result).toEqual({
      agentCalled: true,
      counts: {
        agentLinesWritten: 1,
        droppedDismissed: 0,
        droppedDuplicate: 0,
        droppedMixedOutcome: 0,
        droppedOverLimit: 0,
        droppedPersonalData: 0,
        droppedProtected: 0,
        droppedUncited: 0,
        examplesFilled: 0,
        examplesWritten: 3,
        humanLinesKept: 1,
        humanLinesScreenedOut: 0,
      },
      outcome: "completed",
      retryAt: null,
      stopReason: null,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.input.currentLines).toEqual([
      { origin: "human", ref: "l1", text: humanLine },
    ]);
    expect(requests[0]!.input.decisions).toHaveLength(4);
    expect(completions).toHaveLength(1);
    expect(completions[0]).toMatchObject({
      aiRunId: learningRunId,
      answer: {
        examples: [1, 3, 4],
        lines: [{ basedOnLine: null, decisions: [1, 2, 3], text: canaryLine }],
      },
      claimToken,
      counts: { examplesFilled: 0, humanLinesScreenedOut: 0 },
      inputTokenCount: 1_000,
      outputTokenCount: 200,
      replayId,
    });
    expect(completions[0]!.cost.status).toBe("calculated");
  });

  it("counts the human lines the screen kept out of the request, and keeps them for the database", async () => {
    const { completions, dependencies, requests } = learningSetup(
      learningSucceeded(goodLearningOutput),
      {
        context: learningContext({
          limits: { examples: 10, humanLines: 2, lines: 15 },
          lines: [
            { number: 1, origin: "human", text: humanLine },
            { number: 2, origin: "human", text: "Skip anyone who is too old." },
          ],
        }),
      },
    );
    await runLearning(dependencies);
    expect(requests[0]!.input.currentLines.map((line) => line.ref)).toEqual([
      "l1",
    ]);
    expect(completions[0]!.counts.humanLinesScreenedOut).toBe(1);
  });

  it("counts a line that mentions a protected attribute as dropped, and never completes it", async () => {
    const { completions, dependencies } = learningSetup(
      learningSucceeded(
        learningAnswer(
          [learningLine({ text: "Prefer men for this role." }), learningLine()],
          ["d1", "d3", "d4"],
        ),
      ),
    );
    await runLearning(dependencies);
    expect(completions[0]!.answer.lines).toEqual([
      { basedOnLine: null, decisions: [1, 2, 3], text: canaryLine },
    ]);
    expect(completions[0]!.counts.droppedProtected).toBe(1);
  });

  it("settles an invalid answer once more, and asks the same of the next step", async () => {
    const { agent, doors, dependencies, records } = learningSetup(
      learningSucceeded({ nonsense: true }),
    );
    const result = await runLearning(dependencies);
    expect(result).toMatchObject({
      agentCalled: true,
      outcome: "retry",
      stopReason: null,
    });
    expect(agent.draftLearnings).toHaveBeenCalledTimes(1);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      aiRunId: learningRunId,
      errorCode: null,
      outcome: "output_invalid",
      replayId,
    });
    expect(doors.completeAutonomousJudgeReplayLearning).not.toHaveBeenCalled();
    expect(doors.releaseAutonomousJudgeReplay).not.toHaveBeenCalled();
  });

  it("claims again after the record door's retry and completes the second attempt, with one release", async () => {
    const { agent, doors, dependencies, completions, records } = learningSetup(
      learningSucceeded({ nonsense: true }),
    );
    expect(await runLearning(dependencies)).toMatchObject({
      outcome: "retry",
    });
    vi.mocked(agent.draftLearnings).mockResolvedValueOnce(
      learningSucceeded(goodLearningOutput),
    );
    expect(await runLearning(dependencies)).toMatchObject({
      agentCalled: true,
      outcome: "completed",
    });
    expect(doors.claimAutonomousJudgeReplay).toHaveBeenCalledTimes(2);
    expect(agent.draftLearnings).toHaveBeenCalledTimes(2);
    expect(records).toHaveLength(1);
    expect(completions).toHaveLength(1);
    expect(doors.releaseAutonomousJudgeReplay).toHaveBeenCalledTimes(1);
  });

  it("ends the step with the stop reason the record door gives", async () => {
    const { dependencies } = learningSetup(
      learningSucceeded({ nonsense: true }),
      {
        record: { outcome: "stopped", stopReason: "learning_output_invalid" },
      },
    );
    expect(await runLearning(dependencies)).toMatchObject({
      outcome: "stopped",
      stopReason: "learning_output_invalid",
    });
  });

  it.each([
    ["provider_rate_limited", "provider_failed"],
    ["provider_incomplete", "provider_failed"],
    ["configuration_unavailable", "agent_unavailable"],
    ["provider_credits_exhausted", "agent_unavailable"],
  ] as const)("settles the failure %s as %s", async (errorCode, expected) => {
    const { dependencies, records } = learningSetup({
      errorCode,
      inputTokenCount: 500,
      outcome: "failed",
      outputTokenCount: 0,
      retryable: false,
      usage: { ...learningUsage, inputTokens: 500, outputTokens: 0 },
    });
    await runLearning(dependencies);
    expect(records[0]).toMatchObject({
      errorCode,
      inputTokenCount: 500,
      outcome: expected,
    });
    expect(records[0]!.cost.status).toBe("calculated");
  });

  it("settles a call that threw as a failure with no cost, never as a retry of the call", async () => {
    const { agent, dependencies, records } = learningSetup(
      new Error("socket hang up"),
    );
    await runLearning(dependencies);
    expect(agent.draftLearnings).toHaveBeenCalledTimes(1);
    expect(records[0]).toMatchObject({
      errorCode: "provider_unknown_failure",
      outcome: "provider_failed",
    });
    expect(records[0]!.cost.status).not.toBe("calculated");
  });

  it("returns the stop of a begin that refuses before the call, with no agent call", async () => {
    const { agent, dependencies } = learningSetup(
      learningSucceeded(goodLearningOutput),
      { begin: { outcome: "stopped", stopReason: "cost_cap_reached" } },
    );
    expect(await runLearning(dependencies)).toMatchObject({
      agentCalled: false,
      outcome: "stopped",
      stopReason: "cost_cap_reached",
    });
    expect(agent.draftLearnings).not.toHaveBeenCalled();
  });

  it("returns a refused completion as a stop, with the counts", async () => {
    const { dependencies } = learningSetup(
      learningSucceeded(goodLearningOutput),
      {
        complete: { outcome: "completion_refused" },
      },
    );
    expect(await runLearning(dependencies)).toMatchObject({
      agentCalled: true,
      counts: { droppedUncited: 0 },
      outcome: "stopped",
      stopReason: "learning_completion_refused",
    });
  });

  it.each([
    [{ outcome: "busy", retryAt: "2026-11-25T10:09:00.000Z" } as const, "busy"],
    [{ outcome: "stale" } as const, "stale"],
    [{ outcome: "not_found" } as const, "not_found"],
  ])(
    "answers %o of the claim with no begin and no call",
    async (claim, outcome) => {
      const { agent, doors, dependencies } = learningSetup(
        learningSucceeded(goodLearningOutput),
        { claim },
      );
      const result = await runLearning(dependencies);
      expect(result.outcome).toBe(outcome);
      expect(result.retryAt).toBe("retryAt" in claim ? claim.retryAt : null);
      expect(doors.beginAutonomousJudgeReplayLearning).not.toHaveBeenCalled();
      expect(agent.draftLearnings).not.toHaveBeenCalled();
    },
  );

  it.each(["stale", "invalid_request"] as const)(
    "answers stale for a begin that is %s, with no call and no release",
    async (outcome) => {
      const { agent, doors, dependencies } = learningSetup(
        learningSucceeded(goodLearningOutput),
        { begin: { outcome } },
      );
      expect((await runLearning(dependencies)).outcome).toBe("stale");
      expect(agent.draftLearnings).not.toHaveBeenCalled();
      expect(doors.releaseAutonomousJudgeReplay).not.toHaveBeenCalled();
    },
  );

  it("answers stale when the claim cannot be released", async () => {
    const { dependencies } = learningSetup(
      learningSucceeded(goodLearningOutput),
      {
        release: "stale",
      },
    );
    expect((await runLearning(dependencies)).outcome).toBe("stale");
  });

  it("makes no second call after the completion door answers replayed or stale", async () => {
    for (const complete of [
      { outcome: "replayed" },
      { outcome: "stale" },
    ] as const) {
      const { agent, dependencies } = learningSetup(
        learningSucceeded(goodLearningOutput),
        { complete },
      );
      expect(await runLearning(dependencies)).toMatchObject({
        agentCalled: true,
        outcome: "stale",
      });
      expect(agent.draftLearnings).toHaveBeenCalledTimes(1);
    }
  });

  it("throws when a paid call cannot be recorded or completed, so that the lease finds it", async () => {
    await expect(
      runLearning(
        learningSetup(learningSucceeded({ nonsense: true }), {
          record: { outcome: "invalid_request" },
        }).dependencies,
      ),
    ).rejects.toThrow("autonomous_judge_replay_learning_record_refused");
    await expect(
      runLearning(
        learningSetup(learningSucceeded(goodLearningOutput), {
          complete: { outcome: "invalid_request" },
        }).dependencies,
      ),
    ).rejects.toThrow("autonomous_judge_replay_learning_complete_refused");
  });

  it("keeps every line, note and name out of the result", async () => {
    const results = [
      await runLearning(
        learningSetup(learningSucceeded(goodLearningOutput)).dependencies,
      ),
      await runLearning(
        learningSetup(learningSucceeded({ nonsense: true })).dependencies,
      ),
      await runLearning(
        learningSetup(learningSucceeded(goodLearningOutput), {
          complete: { outcome: "completion_refused" },
        }).dependencies,
      ),
    ];
    for (const result of results) {
      const text = JSON.stringify(result);
      expect(text).not.toContain(canaryLine);
      expect(text).not.toContain(canaryNote);
      expect(text).not.toContain(humanLine);
      expect(text).not.toContain("Quartz");
    }
  });
});

describe("the judge step of a learning replay", () => {
  it("is given the replay's lines and examples, re-screened, and no note", () => {
    const { request } = buildAutonomousJudgeRequest(
      {
        examples: [
          {
            judgeVerdict: "maybe",
            kind: "reject",
            outcome: "rejected",
            quickPicks: ["wrong_level"],
          },
        ],
        jsonSchema: { type: "object" },
        learnings: [
          humanLine,
          "Skip anyone who is too old.",
          "Email lead@example.test about it.",
        ],
        model: "gpt-6-sol",
        promptTemplate: "template",
        reasoningEffort: "medium",
        roleBrain: brain,
        rows: [row(1)],
        seniorityBand: null,
      },
      now,
    );
    expect(request.input.learnings).toEqual([
      humanLine,
      "Email [redacted] about it.",
    ]);
    expect(request.input.examples).toEqual([
      {
        judgeVerdict: "maybe",
        kind: "reject",
        outcome: "rejected",
        quickPicks: ["wrong_level"],
      },
    ]);
    expect(JSON.stringify(request.input)).not.toContain("note");
  });

  it("refuses to judge before the learnings are written, so that the failure handler ends the replay", async () => {
    const { dependencies } = setup({ begin: () => "learning_not_ready" });
    await expect(run(dependencies)).rejects.toThrow(
      "autonomous_judge_replay_learning_not_ready",
    );
  });
});

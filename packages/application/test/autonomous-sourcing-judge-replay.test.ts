import { describe, expect, it, vi } from "vitest";

import {
  buildAutonomousJudgeRequest,
  deadLetterAutonomousJudgeReplay,
  finalizeAutonomousJudgeReplay,
  runAutonomousJudgeReplayStep,
  toAutonomousJudgeReplayRows,
  type AutonomousJudgeReplayPendingBatch,
  type AutonomousJudgeReplayStepDependencies,
  type AutonomousSourcingJudgementBrain,
  type AutonomousSourcingJudgementRow,
  type AutonomousSourcingProfileJudgeOutcome,
  type AutonomousSourcingProfileJudgeRequest,
  type BeginAutonomousJudgeReplayBatchCommand,
  type BeginAutonomousJudgeReplayBatchPortResult,
  type ClaimAutonomousJudgeReplayPortResult,
  type FinalizeAutonomousJudgeReplayPortResult,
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
        row(index * 10 + position + 1),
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
        };
      },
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
    };
    const fromWholeResult = buildAutonomousJudgeRequest(admitted);
    const fromPickedFields = buildAutonomousJudgeRequest({
      examples: admitted.examples,
      jsonSchema: admitted.jsonSchema,
      learnings: admitted.learnings,
      model: admitted.model,
      promptTemplate: admitted.promptTemplate,
      reasoningEffort: admitted.reasoningEffort,
      roleBrain: admitted.roleBrain,
      rows: admitted.rows,
    });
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
    const { mapping } = buildAutonomousJudgeRequest({
      examples: [],
      jsonSchema: {},
      learnings: [],
      model: "gpt-6-sol",
      promptTemplate: "template",
      reasoningEffort: null,
      roleBrain: brain,
      rows: [row(1), row(2)],
    });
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

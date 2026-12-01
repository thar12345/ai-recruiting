import {
  buildAutonomousSourcingFitJudgeRequest,
  type AutonomousSourcingFitJudgeOutcome,
  type AutonomousSourcingFitJudgePersona,
  type AutonomousSourcingFitJudgePort,
  type AutonomousSourcingFitJudgeRequest,
  type AutonomousSourcingMoveReadOutcome,
  type AutonomousSourcingMoveReaderPort,
  type AutonomousSourcingMoveReadRequest,
} from "@provena/application";
import {
  resolveAutonomousSourcingFitJudgeOutput,
  resolveAutonomousSourcingMoveReadOutput,
} from "@provena/contracts";
import {
  autonomousSourcingFitJudgeMaximumAttempts,
  autonomousSourcingFitRepairRequest,
  autonomousSourcingMoveFactsHaveSignal,
  buildAutonomousSourcingMoveFacts,
  type AutonomousSourcingBrief,
  type AutonomousSourcingFitBasis,
  type AutonomousSourcingFitJudgeInvalidReason,
  type AutonomousSourcingFitResolution,
  type AutonomousSourcingMoveBand,
  type AutonomousSourcingMoveFactsInput,
  type AutonomousSourcingMoveReadInvalidReason,
  type AutonomousSourcingReading,
  type AutonomousSourcingVerdict,
} from "@provena/domain";

/**
 * The fit judge and the willingness read, driven over one authored case with a scripted model. The
 * harness runs the production code that sits around the model: the fit judge's request builder, the
 * contracts resolver and the repair rule for one profile, and the willingness fact builder and
 * resolver. Only the model is a fake, so a fixture replays the real rules in CI with no key and no
 * network. It reads no clock but the one a caller passes in, and no database or provider.
 *
 * An observation holds codes, counts and the model's raw outputs. The outputs are the recorder's to
 * keep: they are what a live run would replace.
 */

const throwsWhenExhausted = (name: string): never => {
  throw new Error(`${name} was called more often than it was scripted.`);
};

export type RecordedModelUsage = Readonly<{
  inputTokens: number;
  outputTokens: number;
}>;

const noUsage: RecordedModelUsage = Object.freeze({
  inputTokens: 0,
  outputTokens: 0,
});

function usageOf(
  outcome: Readonly<{
    inputTokenCount?: number;
    outputTokenCount?: number;
  }>,
): RecordedModelUsage {
  return Object.freeze({
    inputTokens: outcome.inputTokenCount ?? 0,
    outputTokens: outcome.outputTokenCount ?? 0,
  });
}

function addUsage(
  left: RecordedModelUsage,
  right: RecordedModelUsage,
): RecordedModelUsage {
  return Object.freeze({
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
  });
}

// ---------------------------------------------------------------------------
// The fit judge
// ---------------------------------------------------------------------------

/** A fit judge that returns scripted outcomes in order and records every request it was given. */
export class ScriptedAutonomousSourcingFitJudge implements AutonomousSourcingFitJudgePort {
  readonly requests: AutonomousSourcingFitJudgeRequest[] = [];
  readonly #outcomes: AutonomousSourcingFitJudgeOutcome[];

  constructor(outcomes: readonly AutonomousSourcingFitJudgeOutcome[]) {
    this.#outcomes = [...outcomes];
  }

  /** A scripted answer from a recorded model output. */
  static answer(output: unknown): AutonomousSourcingFitJudgeOutcome {
    return Object.freeze({
      inputTokenCount: 0,
      outcome: "succeeded" as const,
      output,
      outputTokenCount: 0,
      usage: null,
    });
  }

  get remaining(): number {
    return this.#outcomes.length;
  }

  readonly judge = (
    request: AutonomousSourcingFitJudgeRequest,
  ): Promise<AutonomousSourcingFitJudgeOutcome> => {
    this.requests.push(request);
    const next = this.#outcomes.shift();
    return Promise.resolve(
      next ?? throwsWhenExhausted("The scripted fit judge"),
    );
  };
}

/** The prompt row a case is judged under. */
export type AutonomousSourcingJudgeEvalPrompt = Readonly<{
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  reasoningEffort: string | null;
}>;

export type AutonomousSourcingFitEvalCase = Readonly<{
  /** The UTC day the months of experience are counted to. */
  asOf: string;
  brief: AutonomousSourcingBrief;
  id: string;
  learnings: readonly string[];
  persona: AutonomousSourcingFitJudgePersona | null;
  profileJson: Readonly<Record<string, unknown>>;
}>;

export type AutonomousSourcingFitEvalReading = Readonly<{
  basis: AutonomousSourcingFitBasis;
  id: string;
  modelReading: AutonomousSourcingReading;
  reading: AutonomousSourcingReading;
}>;

export type AutonomousSourcingFitEvalObservation = Readonly<{
  /** Attempts made: a fresh attempt follows an answer that stayed invalid. */
  attempts: number;
  /** Model calls made, over every attempt and turn. */
  calls: number;
  /** The model's raw output of each call, in order; null when the call returned none. */
  callOutputs: readonly unknown[];
  durationMs: number;
  /** The provider failure code when a call failed, else null. */
  errorCode: string | null;
  finalVerdict: AutonomousSourcingVerdict | null;
  inferredCount: number;
  invalidReason: AutonomousSourcingFitJudgeInvalidReason | null;
  modelVerdict: AutonomousSourcingVerdict | null;
  outcome: "judged" | "invalid" | "provider_failed";
  readings: readonly AutonomousSourcingFitEvalReading[];
  /** The distinct rejection codes of each call's answer, in call order. */
  rejectionCodes: readonly (readonly string[])[];
  /** What each call was sent, serialized, for the input guards. */
  requests: readonly string[];
  /** Turns of the attempt that ended the case: 1 for the answer, 2 when it was repaired. */
  turns: 1 | 2;
  usage: RecordedModelUsage;
}>;

function distinctCodes(resolution: AutonomousSourcingFitResolution) {
  return Object.freeze([
    ...new Set(resolution.rejections.map((rejection) => rejection.code)),
  ]);
}

/**
 * One case through the fit judge exactly as the engine's step runs one profile: the answer, one
 * repair turn when code rejected part of it, and a fresh attempt when the answer stays invalid, at
 * most two attempts of two calls. A provider failure ends the case with its code. The scripted
 * judge throws when it runs out, so a case that needs a call nobody recorded fails loudly.
 */
export async function runAutonomousSourcingFitEvalCase(
  input: Readonly<{
    evalCase: AutonomousSourcingFitEvalCase;
    judge: AutonomousSourcingFitJudgePort;
    nowMs?: () => number;
    prompt: AutonomousSourcingJudgeEvalPrompt;
  }>,
): Promise<AutonomousSourcingFitEvalObservation> {
  const { evalCase, judge, prompt } = input;
  const nowMs = input.nowMs ?? (() => 0);
  const startedAt = nowMs();
  const built = buildAutonomousSourcingFitJudgeRequest(
    {
      brief: evalCase.brief,
      examples: [],
      jsonSchema: prompt.jsonSchema,
      learnings: evalCase.learnings,
      model: prompt.model,
      persona: evalCase.persona,
      promptTemplate: prompt.promptTemplate,
      reasoningEffort: prompt.reasoningEffort,
      row: {
        profileJson: evalCase.profileJson,
        profileSnapshotId: evalCase.id,
        resultId: evalCase.id,
      },
      seniorityBand: evalCase.brief.seniority.band,
    },
    new Date(`${evalCase.asOf}T00:00:00.000Z`),
  );
  const resolve = (output: unknown) =>
    resolveAutonomousSourcingFitJudgeOutput(output, {
      brief: built.context.brief,
      profileTexts: built.context.profileTexts,
      seniorityFit: built.context.seniority.fit,
    });

  const requests: string[] = [];
  const callOutputs: unknown[] = [];
  const rejectionCodes: (readonly string[])[] = [];
  let usage: RecordedModelUsage = noUsage;
  let calls = 0;

  type Called =
    | Readonly<{ output: unknown; status: "answered" }>
    | Readonly<{ code: string; status: "failed" }>;
  const call = async (
    request: AutonomousSourcingFitJudgeRequest,
  ): Promise<Called> => {
    requests.push(JSON.stringify(request.input));
    const outcome = await judge.judge(request);
    calls += 1;
    usage = addUsage(usage, usageOf(outcome));
    if (outcome.outcome === "failed") {
      if (
        outcome.errorCode === "autonomous_sourcing_fit_judge_output_invalid"
      ) {
        callOutputs.push(null);
        return { output: null, status: "answered" };
      }
      callOutputs.push(null);
      return { code: outcome.errorCode, status: "failed" };
    }
    callOutputs.push(outcome.output);
    return { output: outcome.output, status: "answered" };
  };

  const finish = (
    fields: Pick<
      AutonomousSourcingFitEvalObservation,
      "attempts" | "errorCode" | "outcome" | "turns"
    > &
      Readonly<{ resolution: AutonomousSourcingFitResolution | null }>,
  ): AutonomousSourcingFitEvalObservation => {
    const { resolution, ...rest } = fields;
    const readings =
      resolution?.outcome === "judged"
        ? resolution.mustHaves.map((reading) =>
            Object.freeze({
              basis: reading.basis,
              id: reading.id,
              modelReading: reading.modelReading,
              reading: reading.reading,
            }),
          )
        : [];
    return Object.freeze({
      ...rest,
      callOutputs: Object.freeze(callOutputs),
      calls,
      durationMs: Math.max(0, nowMs() - startedAt),
      finalVerdict:
        resolution?.outcome === "judged" ? resolution.finalVerdict : null,
      inferredCount: readings.filter((reading) => reading.basis === "inferred")
        .length,
      invalidReason:
        resolution?.outcome === "invalid" ? resolution.invalidReason : null,
      modelVerdict:
        resolution?.outcome === "judged" ? resolution.modelVerdict : null,
      readings: Object.freeze(readings),
      rejectionCodes: Object.freeze(rejectionCodes),
      requests: Object.freeze(requests),
      usage,
    });
  };

  let last: AutonomousSourcingFitResolution | null = null;
  let lastTurns: 1 | 2 = 1;
  for (
    let attempt = 1;
    attempt <= autonomousSourcingFitJudgeMaximumAttempts;
    attempt += 1
  ) {
    const first = await call(built.request);
    if (first.status === "failed") {
      return finish({
        attempts: attempt,
        errorCode: first.code,
        outcome: "provider_failed",
        resolution: null,
        turns: 1,
      });
    }
    let resolution = resolve(first.output);
    rejectionCodes.push(distinctCodes(resolution));
    let turns: 1 | 2 = 1;
    const repair = autonomousSourcingFitRepairRequest(resolution);
    if (repair !== null) {
      const second = await call(
        Object.freeze({
          ...built.request,
          repair: Object.freeze({
            previousOutput: first.output,
            rejections: repair.rejections,
          }),
        }),
      );
      if (second.status === "failed") {
        return finish({
          attempts: attempt,
          errorCode: second.code,
          outcome: "provider_failed",
          resolution: null,
          turns: 2,
        });
      }
      resolution = resolve(second.output);
      rejectionCodes.push(distinctCodes(resolution));
      turns = 2;
    }
    last = resolution;
    lastTurns = turns;
    if (resolution.outcome === "judged") {
      return finish({
        attempts: attempt,
        errorCode: null,
        outcome: "judged",
        resolution,
        turns,
      });
    }
  }
  return finish({
    attempts: autonomousSourcingFitJudgeMaximumAttempts,
    errorCode: null,
    outcome: "invalid",
    resolution: last,
    turns: lastTurns,
  });
}

// ---------------------------------------------------------------------------
// The willingness read
// ---------------------------------------------------------------------------

/** A reader that returns scripted outcomes in order and records every request it was given. */
export class ScriptedAutonomousSourcingMoveReader implements AutonomousSourcingMoveReaderPort {
  readonly requests: AutonomousSourcingMoveReadRequest[] = [];
  readonly #outcomes: AutonomousSourcingMoveReadOutcome[];

  constructor(outcomes: readonly AutonomousSourcingMoveReadOutcome[]) {
    this.#outcomes = [...outcomes];
  }

  static answer(output: unknown): AutonomousSourcingMoveReadOutcome {
    return Object.freeze({
      inputTokenCount: 0,
      outcome: "succeeded" as const,
      output,
      outputTokenCount: 0,
      usage: null,
    });
  }

  get remaining(): number {
    return this.#outcomes.length;
  }

  readonly read = (
    request: AutonomousSourcingMoveReadRequest,
  ): Promise<AutonomousSourcingMoveReadOutcome> => {
    this.requests.push(request);
    const next = this.#outcomes.shift();
    return Promise.resolve(
      next ?? throwsWhenExhausted("The scripted willingness reader"),
    );
  };
}

export type AutonomousSourcingMoveEvalCase = Readonly<{
  id: string;
  input: AutonomousSourcingMoveFactsInput;
}>;

export type AutonomousSourcingMoveEvalObservation = Readonly<{
  /** Reads that came back with a band, in run order. */
  bands: readonly (AutonomousSourcingMoveBand | null)[];
  /** True when every scored run gave the same band. */
  bandStable: boolean;
  calls: number;
  /** Factors the check dropped, for each run. */
  droppedFactorCounts: readonly number[];
  errorCode: string | null;
  /** The ids of the factors each run kept. */
  factIds: readonly (readonly string[])[];
  invalidReasons: readonly (AutonomousSourcingMoveReadInvalidReason | null)[];
  outputs: readonly unknown[];
  requests: readonly string[];
  scores: readonly (number | null)[];
  /** `mixed` when some runs scored and others were invalid. */
  status:
    "invalid" | "mixed" | "not_enough_data" | "provider_failed" | "scored";
  usage: RecordedModelUsage;
}>;

/**
 * One case through the willingness step: the facts are built by code, and with no signal beyond the
 * person's own tenure the answer is `not_enough_data` without asking the model at all. Otherwise
 * the reader is called `repeats` times with the facts and nothing else, and each answer is resolved
 * by code. A provider failure ends the case.
 */
export async function runAutonomousSourcingMoveEvalCase(
  input: Readonly<{
    evalCase: AutonomousSourcingMoveEvalCase;
    prompt: AutonomousSourcingJudgeEvalPrompt;
    reader: AutonomousSourcingMoveReaderPort;
    repeats: number;
  }>,
): Promise<AutonomousSourcingMoveEvalObservation> {
  if (!Number.isSafeInteger(input.repeats) || input.repeats < 1) {
    throw new RangeError("A willingness case is read at least once.");
  }
  const facts = buildAutonomousSourcingMoveFacts(input.evalCase.input);
  const empty = {
    bands: [],
    bandStable: true,
    calls: 0,
    droppedFactorCounts: [],
    errorCode: null,
    factIds: [],
    invalidReasons: [],
    outputs: [],
    requests: [],
    scores: [],
    usage: noUsage,
  } as const;
  if (!autonomousSourcingMoveFactsHaveSignal(facts)) {
    return Object.freeze({ ...empty, status: "not_enough_data" as const });
  }

  const bands: (AutonomousSourcingMoveBand | null)[] = [];
  const droppedFactorCounts: number[] = [];
  const factIds: (readonly string[])[] = [];
  const invalidReasons: (AutonomousSourcingMoveReadInvalidReason | null)[] = [];
  const outputs: unknown[] = [];
  const requests: string[] = [];
  const scores: (number | null)[] = [];
  let usage: RecordedModelUsage = noUsage;
  let calls = 0;
  let scored = 0;
  const result = (
    status: AutonomousSourcingMoveEvalObservation["status"],
    errorCode: string | null,
  ): AutonomousSourcingMoveEvalObservation => {
    const kept = bands.filter(
      (band): band is AutonomousSourcingMoveBand => band !== null,
    );
    return Object.freeze({
      bands: Object.freeze(bands),
      bandStable: new Set(kept).size <= 1,
      calls,
      droppedFactorCounts: Object.freeze(droppedFactorCounts),
      errorCode,
      factIds: Object.freeze(factIds),
      invalidReasons: Object.freeze(invalidReasons),
      outputs: Object.freeze(outputs),
      requests: Object.freeze(requests),
      scores: Object.freeze(scores),
      status,
      usage,
    });
  };

  for (let run = 0; run < input.repeats; run += 1) {
    const request: AutonomousSourcingMoveReadRequest = Object.freeze({
      input: Object.freeze({ facts }),
      jsonSchema: input.prompt.jsonSchema,
      model: input.prompt.model,
      promptTemplate: input.prompt.promptTemplate,
      reasoningEffort: input.prompt.reasoningEffort,
    });
    requests.push(JSON.stringify(request.input));
    const outcome = await input.reader.read(request);
    calls += 1;
    usage = addUsage(usage, usageOf(outcome));
    if (
      outcome.outcome === "failed" &&
      outcome.errorCode !== "autonomous_sourcing_move_read_output_invalid"
    ) {
      outputs.push(null);
      return result("provider_failed", outcome.errorCode);
    }
    const output = outcome.outcome === "succeeded" ? outcome.output : null;
    outputs.push(output);
    const resolution = resolveAutonomousSourcingMoveReadOutput(output, facts);
    if (resolution.status === "scored") {
      scored += 1;
      bands.push(resolution.band);
      scores.push(resolution.score);
      droppedFactorCounts.push(resolution.droppedFactorCount);
      factIds.push(resolution.factors.map((factor) => factor.factId));
      invalidReasons.push(null);
    } else {
      bands.push(null);
      scores.push(null);
      droppedFactorCounts.push(0);
      factIds.push([]);
      invalidReasons.push(resolution.invalidReason);
    }
  }
  return result(
    scored === input.repeats ? "scored" : scored === 0 ? "invalid" : "mixed",
    null,
  );
}

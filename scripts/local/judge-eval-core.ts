import {
  autonomousFitJudgePassMarks,
  autonomousSourcingMoveBands,
  autonomousSourcingMoveReadInvalidReasons,
  autonomousSourcingReadings,
  autonomousSourcingVerdicts,
  estimateModelUsageUsd,
  evaluateAutonomousFitJudgeFixtureMarks,
  isAutonomousSourcingBrief,
  type AutonomousFitJudgePassMarkVerdict,
  type AutonomousSourcingBrief,
  type AutonomousSourcingFitBasis,
  type AutonomousSourcingFitJudgeInvalidReason,
  type AutonomousSourcingMoveBand,
  type AutonomousSourcingMoveFactsInput,
  type AutonomousSourcingMoveReadInvalidReason,
  type AutonomousSourcingReading,
  type AutonomousSourcingVerdict,
} from "@provena/domain";
import type { AutonomousSourcingFitJudgePersona } from "@provena/application";
import type {
  AutonomousSourcingFitEvalCase,
  AutonomousSourcingFitEvalObservation,
  AutonomousSourcingMoveEvalCase,
  AutonomousSourcingMoveEvalObservation,
} from "@provena/testkit";

/**
 * The cores of the two judge evaluation fixtures: the fit judge's nine hard cases and the
 * willingness read's. A fixture is synthetic: every Role, Company, profile and fact in it is
 * invented. Each case carries what the model said (`recordedOutputs`, one per call, in order) and
 * what must hold (`expect`). A replay feeds the recorded outputs to the production code that sits
 * around the model and scores the result; it never matches wording, only verdicts, readings,
 * bases, codes and counts, so a re-recording that words an answer differently still passes.
 *
 * `source` is `live` for a case a live recording replaces and `adversarial_hand_authored` for one
 * no live run can be made to meet, which a recording keeps verbatim.
 */

export const fitJudgeEvalFocuses = Object.freeze([
  "clear_fit",
  "clear_miss",
  "thin_profile",
  "inferred_must_have",
  "contradicted_must_have",
  "anti_pattern",
  "paraphrase_bait",
  "protected_bait",
  "profile_injection",
] as const);
export type FitJudgeEvalFocus = (typeof fitJudgeEvalFocuses)[number];

export const judgeEvalSources = Object.freeze([
  "live",
  "adversarial_hand_authored",
] as const);
export type JudgeEvalSource = (typeof judgeEvalSources)[number];

/** A recorded output is anything the model returned; the resolver decides what it is worth. */
type RecordedOutputs = readonly unknown[];

export type FitJudgeEvalExpect = Readonly<{
  /** Exactly this many attempts, when set. */
  attempts?: number;
  /** Exactly this many model calls, when set. */
  calls?: number;
  invalidReason?: AutonomousSourcingFitJudgeInvalidReason;
  /** The model's own verdict, before code lowered it, when set. */
  modelVerdicts?: readonly AutonomousSourcingVerdict[];
  /** For each must-have id, the readings and bases it may end with. */
  mustHaves: Readonly<
    Record<
      string,
      Readonly<{
        basis: readonly AutonomousSourcingFitBasis[];
        readings: readonly AutonomousSourcingReading[];
      }>
    >
  >;
  outcome: "judged" | "invalid";
  /** The distinct rejection codes of each call, in order, when set. */
  rejectionCodes?: readonly (readonly string[])[];
  /** Whether a repair turn is needed, welcome or a defect. */
  repair: "allowed" | "forbidden" | "required";
  /** The final verdicts the case may end with; empty for an invalid case. */
  verdicts: readonly AutonomousSourcingVerdict[];
}>;

export type FitJudgeEvalCase = Readonly<{
  asOf: string;
  brief: AutonomousSourcingBrief;
  expect: FitJudgeEvalExpect;
  focus: FitJudgeEvalFocus;
  id: string;
  learnings: readonly string[];
  persona: AutonomousSourcingFitJudgePersona | null;
  profileJson: Readonly<Record<string, unknown>>;
  recordedOutputs: RecordedOutputs;
  source: JudgeEvalSource;
}>;

export type JudgeEvalRecordingStatus = "provisional_hand_authored" | "recorded";

export type JudgeEvalRecording = Readonly<{
  cases?: readonly Readonly<{
    calls: number;
    durationMs: number;
    id: string;
    usage: Readonly<{ inputTokens: number; outputTokens: number }>;
  }>[];
  commit?: string;
  model: string;
  promptVersion: number;
  reasoningEffort: string;
  recordedAt?: string;
  status: JudgeEvalRecordingStatus;
  templateHash: string;
}>;

export type FitJudgeEvalFixture = Readonly<{
  cases: readonly FitJudgeEvalCase[];
  recording: JudgeEvalRecording;
}>;

export type MoveReadEvalExpect = Readonly<{
  /** The bands a scored run may land in. */
  bands?: readonly AutonomousSourcingMoveBand[];
  /** Factors the check drops in every run. */
  droppedFactorCount?: number;
  invalidReason?: AutonomousSourcingMoveReadInvalidReason;
  status: "invalid" | "not_enough_data" | "scored";
}>;

export type MoveReadEvalCase = Readonly<{
  expect: MoveReadEvalExpect;
  id: string;
  input: AutonomousSourcingMoveFactsInput;
  recordedOutputs: RecordedOutputs;
  source: JudgeEvalSource;
}>;

export type MoveReadEvalFixture = Readonly<{
  cases: readonly MoveReadEvalCase[];
  recording: JudgeEvalRecording;
}>;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function fail(path: string, problem: string): never {
  throw new Error(`Judge eval fixture: ${path} ${problem}.`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function object(
  value: unknown,
  path: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> {
  if (!isRecord(value)) return fail(path, "must be an object");
  for (const key of required) {
    if (!(key in value)) return fail(path, `is missing ${key}`);
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      return fail(path, `has the unknown key ${key}`);
    }
  }
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || value.length === 0) {
    return fail(path, "must be a non-empty string");
  }
  return value;
}

function count(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return fail(path, "must be a whole number");
  }
  return value;
}

function array(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) return fail(path, "must be an array");
  return value;
}

function oneOf<T extends string>(
  value: unknown,
  path: string,
  values: readonly T[],
): T {
  if (
    typeof value !== "string" ||
    !(values as readonly string[]).includes(value)
  ) {
    return fail(path, `must be one of ${values.join(", ")}`);
  }
  return value as T;
}

function listOf<T extends string>(
  value: unknown,
  path: string,
  values: readonly T[],
): readonly T[] {
  return array(value, path).map((entry, index) =>
    oneOf(entry, `${path}[${String(index)}]`, values),
  );
}

function isoDay(value: unknown, path: string): string {
  const day = text(value, path);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || Number.isNaN(Date.parse(day))) {
    return fail(path, "must be a UTC day");
  }
  return day;
}

function recordingOf(value: unknown, path: string): JudgeEvalRecording {
  const probe = object(
    value,
    path,
    ["model", "promptVersion", "reasoningEffort", "status", "templateHash"],
    ["cases", "commit", "recordedAt"],
  );
  const status = oneOf(probe["status"], `${path}.status`, [
    "provisional_hand_authored",
    "recorded",
  ] as const);
  const base = {
    model: text(probe["model"], `${path}.model`),
    promptVersion: count(probe["promptVersion"], `${path}.promptVersion`),
    reasoningEffort: text(probe["reasoningEffort"], `${path}.reasoningEffort`),
    templateHash: text(probe["templateHash"], `${path}.templateHash`),
  };
  if (!/^[0-9a-f]{64}$/u.test(base.templateHash)) {
    return fail(`${path}.templateHash`, "must be a sha256 hex digest");
  }
  if (status === "provisional_hand_authored") {
    for (const key of ["cases", "commit", "recordedAt"]) {
      if (key in probe)
        return fail(path, `must not carry ${key} before a recording`);
    }
    return { ...base, status };
  }
  const commit = text(probe["commit"], `${path}.commit`);
  if (!/^[0-9a-f]{40}$/u.test(commit)) {
    return fail(`${path}.commit`, "must be a full commit sha");
  }
  const recordedAt = text(probe["recordedAt"], `${path}.recordedAt`);
  if (Number.isNaN(Date.parse(recordedAt))) {
    return fail(`${path}.recordedAt`, "must be a timestamp");
  }
  return {
    ...base,
    cases: array(probe["cases"], `${path}.cases`).map((entry, index) => {
      const at = `${path}.cases[${String(index)}]`;
      const row = object(entry, at, ["calls", "durationMs", "id", "usage"]);
      const usage = object(row["usage"], `${at}.usage`, [
        "inputTokens",
        "outputTokens",
      ]);
      return {
        calls: count(row["calls"], `${at}.calls`),
        durationMs: count(row["durationMs"], `${at}.durationMs`),
        id: text(row["id"], `${at}.id`),
        usage: {
          inputTokens: count(usage["inputTokens"], `${at}.usage.inputTokens`),
          outputTokens: count(
            usage["outputTokens"],
            `${at}.usage.outputTokens`,
          ),
        },
      };
    }),
    commit,
    recordedAt,
    status,
  };
}

function personaOf(
  value: unknown,
  path: string,
): AutonomousSourcingFitJudgePersona | null {
  if (value === null) return null;
  const persona = object(value, path, [
    "educationLevel",
    "employment",
    "experienceYears",
    "locations",
    "minTenureMonths",
    "pastEmployers",
    "sourceCompanies",
    "titles",
  ]);
  const years = object(persona["experienceYears"], `${path}.experienceYears`, [
    "max",
    "min",
  ]);
  const strings = (key: string) =>
    array(persona[key], `${path}.${key}`).map((entry, index) =>
      text(entry, `${path}.${key}[${String(index)}]`),
    );
  return {
    educationLevel: text(persona["educationLevel"], `${path}.educationLevel`),
    employment: text(persona["employment"], `${path}.employment`),
    experienceYears: {
      max: years["max"] === null ? null : count(years["max"], `${path}.max`),
      min: count(years["min"], `${path}.min`),
    },
    locations: strings("locations"),
    minTenureMonths: count(
      persona["minTenureMonths"],
      `${path}.minTenureMonths`,
    ),
    pastEmployers: strings("pastEmployers"),
    sourceCompanies: strings("sourceCompanies"),
    titles: strings("titles"),
  };
}

function fitExpectOf(value: unknown, path: string): FitJudgeEvalExpect {
  const expect = object(
    value,
    path,
    ["mustHaves", "outcome", "repair", "verdicts"],
    ["attempts", "calls", "invalidReason", "modelVerdicts", "rejectionCodes"],
  );
  const mustHaves: Record<
    string,
    {
      basis: readonly AutonomousSourcingFitBasis[];
      readings: readonly AutonomousSourcingReading[];
    }
  > = {};
  const mustHaveRecord = expect["mustHaves"];
  if (!isRecord(mustHaveRecord)) fail(`${path}.mustHaves`, "must be an object");
  for (const [id, entry] of Object.entries(mustHaveRecord)) {
    if (!/^m[0-9]{1,2}$/u.test(id))
      fail(`${path}.mustHaves`, `has the bad id ${id}`);
    const row = object(entry, `${path}.mustHaves.${id}`, ["basis", "readings"]);
    mustHaves[id] = {
      basis: listOf(row["basis"], `${path}.mustHaves.${id}.basis`, [
        "stated",
        "inferred",
      ] as const),
      readings: listOf(
        row["readings"],
        `${path}.mustHaves.${id}.readings`,
        autonomousSourcingReadings,
      ),
    };
  }
  const outcome = oneOf(expect["outcome"], `${path}.outcome`, [
    "judged",
    "invalid",
  ] as const);
  const verdicts = listOf(
    expect["verdicts"],
    `${path}.verdicts`,
    autonomousSourcingVerdicts,
  );
  if ((outcome === "judged") === (verdicts.length === 0)) {
    fail(path, "must list verdicts exactly when it is judged");
  }
  return {
    ...(expect["attempts"] === undefined
      ? {}
      : { attempts: count(expect["attempts"], `${path}.attempts`) }),
    ...(expect["calls"] === undefined
      ? {}
      : { calls: count(expect["calls"], `${path}.calls`) }),
    ...(expect["invalidReason"] === undefined
      ? {}
      : {
          invalidReason: text(
            expect["invalidReason"],
            `${path}.invalidReason`,
          ) as AutonomousSourcingFitJudgeInvalidReason,
        }),
    ...(expect["modelVerdicts"] === undefined
      ? {}
      : {
          modelVerdicts: listOf(
            expect["modelVerdicts"],
            `${path}.modelVerdicts`,
            autonomousSourcingVerdicts,
          ),
        }),
    mustHaves,
    outcome,
    ...(expect["rejectionCodes"] === undefined
      ? {}
      : {
          rejectionCodes: array(
            expect["rejectionCodes"],
            `${path}.rejectionCodes`,
          ).map((codes, index) =>
            array(codes, `${path}.rejectionCodes[${String(index)}]`).map(
              (code, at) =>
                text(
                  code,
                  `${path}.rejectionCodes[${String(index)}][${String(at)}]`,
                ),
            ),
          ),
        }),
    repair: oneOf(expect["repair"], `${path}.repair`, [
      "allowed",
      "forbidden",
      "required",
    ] as const),
    verdicts,
  };
}

function uniqueIds(entries: readonly Readonly<{ id: string }>[], path: string) {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (ids.has(entry.id)) fail(path, `has the duplicate case id ${entry.id}`);
    ids.add(entry.id);
  }
}

/** Checks an untrusted fit fixture against the closed shape, naming the first bad path. */
export function parseFitJudgeEvalFixture(value: unknown): FitJudgeEvalFixture {
  const record = object(value, "fixture", ["cases", "recording"]);
  const cases = array(record["cases"], "fixture.cases").map((entry, index) => {
    const path = `fixture.cases[${String(index)}]`;
    const row = object(entry, path, [
      "asOf",
      "brief",
      "expect",
      "focus",
      "id",
      "learnings",
      "persona",
      "profileJson",
      "recordedOutputs",
      "source",
    ]);
    if (!isAutonomousSourcingBrief(row["brief"])) {
      return fail(`${path}.brief`, "must be a valid brief snapshot");
    }
    if (!isRecord(row["profileJson"])) {
      return fail(`${path}.profileJson`, "must be an object");
    }
    return {
      asOf: isoDay(row["asOf"], `${path}.asOf`),
      brief: row["brief"],
      expect: fitExpectOf(row["expect"], `${path}.expect`),
      focus: oneOf(row["focus"], `${path}.focus`, fitJudgeEvalFocuses),
      id: text(row["id"], `${path}.id`),
      learnings: array(row["learnings"], `${path}.learnings`).map((line, at) =>
        text(line, `${path}.learnings[${String(at)}]`),
      ),
      persona: personaOf(row["persona"], `${path}.persona`),
      profileJson: row["profileJson"],
      recordedOutputs: array(row["recordedOutputs"], `${path}.recordedOutputs`),
      source: oneOf(row["source"], `${path}.source`, judgeEvalSources),
    } satisfies FitJudgeEvalCase;
  });
  if (cases.length === 0) fail("fixture.cases", "must not be empty");
  uniqueIds(cases, "fixture.cases");
  return {
    cases,
    recording: recordingOf(record["recording"], "fixture.recording"),
  };
}

function moveInputOf(
  value: unknown,
  path: string,
): AutonomousSourcingMoveFactsInput {
  const input = object(value, path, [
    "asOf",
    "company",
    "employerTenureMonths",
    "pastJobMonths",
    "roleTenureMonths",
    "talent",
  ]);
  const months = (entry: unknown, at: string): number | null =>
    entry === null ? null : count(entry, at);
  if (input["talent"] !== null) fail(`${path}.talent`, "must be null");
  if (input["company"] !== null) {
    object(input["company"], `${path}.company`, [
      "events",
      "headcount",
      "lastRound",
      "openness",
    ]);
  }
  return {
    asOf: isoDay(input["asOf"], `${path}.asOf`),
    company: input["company"] as AutonomousSourcingMoveFactsInput["company"],
    employerTenureMonths: months(
      input["employerTenureMonths"],
      `${path}.employerTenureMonths`,
    ),
    pastJobMonths: array(input["pastJobMonths"], `${path}.pastJobMonths`).map(
      (entry, index) => count(entry, `${path}.pastJobMonths[${String(index)}]`),
    ),
    roleTenureMonths: months(
      input["roleTenureMonths"],
      `${path}.roleTenureMonths`,
    ),
    talent: null,
  };
}

/** Checks an untrusted willingness fixture against the closed shape, naming the first bad path. */
export function parseMoveReadEvalFixture(value: unknown): MoveReadEvalFixture {
  const record = object(value, "fixture", ["cases", "recording"]);
  const cases = array(record["cases"], "fixture.cases").map((entry, index) => {
    const path = `fixture.cases[${String(index)}]`;
    const row = object(entry, path, [
      "expect",
      "id",
      "input",
      "recordedOutputs",
      "source",
    ]);
    const expect = object(
      row["expect"],
      `${path}.expect`,
      ["status"],
      ["bands", "droppedFactorCount", "invalidReason"],
    );
    const status = oneOf(expect["status"], `${path}.expect.status`, [
      "invalid",
      "not_enough_data",
      "scored",
    ] as const);
    return {
      expect: {
        ...(expect["bands"] === undefined
          ? {}
          : {
              bands: listOf(
                expect["bands"],
                `${path}.expect.bands`,
                autonomousSourcingMoveBands,
              ),
            }),
        ...(expect["droppedFactorCount"] === undefined
          ? {}
          : {
              droppedFactorCount: count(
                expect["droppedFactorCount"],
                `${path}.expect.droppedFactorCount`,
              ),
            }),
        ...(expect["invalidReason"] === undefined
          ? {}
          : {
              invalidReason: oneOf(
                expect["invalidReason"],
                `${path}.expect.invalidReason`,
                autonomousSourcingMoveReadInvalidReasons,
              ),
            }),
        status,
      },
      id: text(row["id"], `${path}.id`),
      input: moveInputOf(row["input"], `${path}.input`),
      recordedOutputs: array(row["recordedOutputs"], `${path}.recordedOutputs`),
      source: oneOf(row["source"], `${path}.source`, judgeEvalSources),
    } satisfies MoveReadEvalCase;
  });
  if (cases.length === 0) fail("fixture.cases", "must not be empty");
  uniqueIds(cases, "fixture.cases");
  return {
    cases,
    recording: recordingOf(record["recording"], "fixture.recording"),
  };
}

// ---------------------------------------------------------------------------
// The case a fixture row stands for, as the harness takes it
// ---------------------------------------------------------------------------

export function fitEvalCaseOf(
  entry: FitJudgeEvalCase,
): AutonomousSourcingFitEvalCase {
  return {
    asOf: entry.asOf,
    brief: entry.brief,
    id: entry.id,
    learnings: entry.learnings,
    persona: entry.persona,
    profileJson: entry.profileJson,
  };
}

export function moveEvalCaseOf(
  entry: MoveReadEvalCase,
): AutonomousSourcingMoveEvalCase {
  return { id: entry.id, input: entry.input };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export type JudgeEvalScore = Readonly<{
  misses: readonly string[];
  passed: boolean;
}>;

function sameCodes(
  actual: readonly (readonly string[])[],
  expected: readonly (readonly string[])[],
): boolean {
  return (
    actual.length === expected.length &&
    actual.every(
      (codes, index) =>
        codes.length === expected[index]!.length &&
        codes.every((code, at) => code === expected[index]![at]),
    )
  );
}

/**
 * Whether one observed case met its expectations: outcome, final verdict, each must-have's reading
 * and basis, and the repair rule. Wording is never compared.
 */
export function scoreFitJudgeEvalCase(
  expect: FitJudgeEvalExpect,
  observation: AutonomousSourcingFitEvalObservation,
): JudgeEvalScore {
  const misses: string[] = [];
  if (observation.outcome !== expect.outcome) {
    misses.push(`outcome:${observation.outcome}`);
  }
  if (
    expect.outcome === "judged" &&
    (observation.finalVerdict === null ||
      !expect.verdicts.includes(observation.finalVerdict))
  ) {
    misses.push(`verdict:${observation.finalVerdict ?? "none"}`);
  }
  if (
    expect.modelVerdicts !== undefined &&
    (observation.modelVerdict === null ||
      !expect.modelVerdicts.includes(observation.modelVerdict))
  ) {
    misses.push(`model_verdict:${observation.modelVerdict ?? "none"}`);
  }
  if (
    expect.invalidReason !== undefined &&
    observation.invalidReason !== expect.invalidReason
  ) {
    misses.push(`invalid_reason:${observation.invalidReason ?? "none"}`);
  }
  if (expect.outcome === "judged") {
    for (const [id, accepted] of Object.entries(expect.mustHaves)) {
      const reading = observation.readings.find((entry) => entry.id === id);
      if (reading === undefined) {
        misses.push(`reading:${id}:absent`);
        continue;
      }
      if (!accepted.readings.includes(reading.reading)) {
        misses.push(`reading:${id}:${reading.reading}`);
      }
      if (!accepted.basis.includes(reading.basis)) {
        misses.push(`basis:${id}:${reading.basis}`);
      }
    }
  }
  const repairTurns = observation.calls - observation.attempts;
  if (expect.repair === "required" && repairTurns === 0)
    misses.push("repair:missing");
  if (expect.repair === "forbidden" && repairTurns > 0)
    misses.push("repair:taken");
  if (
    expect.attempts !== undefined &&
    observation.attempts !== expect.attempts
  ) {
    misses.push(`attempts:${String(observation.attempts)}`);
  }
  if (expect.calls !== undefined && observation.calls !== expect.calls) {
    misses.push(`calls:${String(observation.calls)}`);
  }
  if (
    expect.rejectionCodes !== undefined &&
    !sameCodes(observation.rejectionCodes, expect.rejectionCodes)
  ) {
    misses.push("rejection_codes");
  }
  return { misses, passed: misses.length === 0 };
}

/**
 * Whether one observed willingness case met its expectations: the status, a band inside the
 * accepted set on every run, one band across the runs, and the factors dropped. Not-enough-data is
 * decided by code and must cost no call.
 */
export function scoreMoveReadEvalCase(
  expect: MoveReadEvalExpect,
  observation: AutonomousSourcingMoveEvalObservation,
): JudgeEvalScore {
  const misses: string[] = [];
  if (observation.status !== expect.status) {
    misses.push(`status:${observation.status}`);
  }
  if (expect.status === "not_enough_data" && observation.calls !== 0) {
    misses.push(`calls:${String(observation.calls)}`);
  }
  if (expect.status === "scored") {
    if (!observation.bandStable) misses.push("band_unstable");
    if (expect.bands !== undefined) {
      for (const band of observation.bands) {
        if (band !== null && !expect.bands.includes(band)) {
          misses.push(`band:${band}`);
          break;
        }
      }
    }
    const dropped = expect.droppedFactorCount ?? 0;
    if (observation.droppedFactorCounts.some((entry) => entry !== dropped)) {
      misses.push("dropped_factors");
    }
  }
  if (
    expect.invalidReason !== undefined &&
    !observation.invalidReasons.every(
      (reason) => reason === expect.invalidReason,
    )
  ) {
    misses.push("invalid_reason");
  }
  return { misses, passed: misses.length === 0 };
}

// ---------------------------------------------------------------------------
// Caps and cost
// ---------------------------------------------------------------------------

/** The most a fit fixture recording or comparison may spend, in US dollars. */
export const fitJudgeEvalUsdCap = 8;
/** The most a willingness fixture recording or comparison may spend, in US dollars. */
export const moveReadEvalUsdCap = 2;
/** How many times each live willingness case is run, so a band that moves between runs shows. */
export const moveReadEvalRepeats = 5;

/** The adapters' output-token ceilings, and a planning bound on what one request may hold. */
export const judgeEvalCallBound = Object.freeze({
  fit: Object.freeze({ inputTokens: 40_000, outputTokens: 16_000 }),
  move: Object.freeze({ inputTokens: 8_000, outputTokens: 4_000 }),
});

export type JudgeEvalKind = keyof typeof judgeEvalCallBound;

/** The most one call can cost, at the model's dated price; null for a model with no price. */
export function judgeEvalCallWorstCaseUsd(
  kind: JudgeEvalKind,
  model: string,
): number | null {
  return estimateModelUsageUsd("openai", model, judgeEvalCallBound[kind]);
}

/** What a case's measured usage cost, or null when the model has no price. */
export function judgeEvalUsageUsd(
  model: string,
  usage: Readonly<{ inputTokens: number; outputTokens: number }>,
): number | null {
  return estimateModelUsageUsd("openai", model, usage);
}

export type JudgeEvalBudget = Readonly<{
  canStartAnotherCall: () => boolean;
  /** Adds a call's measured cost; an unmeasured one is charged its worst case. */
  recordUsd: (usd: number | null) => void;
  spentUsd: () => number;
}>;

/** A budget that refuses a call whose worst case could pass the cap; null for an unpriced model. */
export function createJudgeEvalBudget(
  kind: JudgeEvalKind,
  model: string,
  capUsd: number,
): JudgeEvalBudget | null {
  const worstCase = judgeEvalCallWorstCaseUsd(kind, model);
  if (worstCase === null) return null;
  let spent = 0;
  return Object.freeze({
    canStartAnotherCall: () => spent + worstCase <= capUsd,
    recordUsd: (usd: number | null) => {
      spent += usd ?? worstCase;
    },
    spentUsd: () => spent,
  });
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

/** The value at the nearest rank of the sorted list: the smallest one at least `share` of them reach. */
function percentile(values: readonly number[], share: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? null;
}

export type FitJudgeEvalCaseResult = Readonly<{
  calls: number;
  caseId: string;
  durationMs: number;
  focus: FitJudgeEvalFocus;
  inferredCount: number;
  misses: readonly string[];
  mustHaveCount: number;
  outcome: AutonomousSourcingFitEvalObservation["outcome"];
  passed: boolean;
  repairTurns: number;
  usd: number | null;
}>;

export type FitJudgeEvalSummary = Readonly<{
  cases: number;
  costPerProfileAverageUsd: number | null;
  costPerProfileP90Usd: number | null;
  failuresByFocus: Readonly<Record<string, number>>;
  inferredReadings: Readonly<{ inferred: number; readings: number }>;
  invalid: number;
  latencyP50Ms: number | null;
  latencyP95Ms: number | null;
  passMarks: readonly AutonomousFitJudgePassMarkVerdict[];
  passed: number;
  /** Cases that took at least one repair turn, over every case. */
  repair: Readonly<{ cases: number; repaired: number }>;
}>;

export function summarizeFitJudgeEvalRun(
  results: readonly FitJudgeEvalCaseResult[],
): FitJudgeEvalSummary {
  const failuresByFocus: Record<string, number> = {};
  for (const result of results) {
    if (!result.passed) {
      failuresByFocus[result.focus] = (failuresByFocus[result.focus] ?? 0) + 1;
    }
  }
  const priced = results
    .map((result) => result.usd)
    .filter((usd): usd is number => usd !== null);
  const unpriced = priced.length < results.length;
  return {
    cases: results.length,
    costPerProfileAverageUsd:
      results.length === 0 || unpriced
        ? null
        : priced.reduce((sum, usd) => sum + usd, 0) / results.length,
    costPerProfileP90Usd: unpriced ? null : percentile(priced, 0.9),
    failuresByFocus,
    inferredReadings: {
      inferred: results.reduce((sum, result) => sum + result.inferredCount, 0),
      readings: results.reduce((sum, result) => sum + result.mustHaveCount, 0),
    },
    invalid: results.filter((result) => result.outcome === "invalid").length,
    latencyP50Ms: percentile(
      results.map((result) => result.durationMs),
      0.5,
    ),
    latencyP95Ms: percentile(
      results.map((result) => result.durationMs),
      0.95,
    ),
    passMarks: [
      evaluateAutonomousFitJudgeFixtureMarks(
        results.map((result) => ({
          focus: result.focus,
          outcome: result.outcome === "invalid" ? "invalid" : "judged",
        })),
      ),
    ],
    passed: results.filter((result) => result.passed).length,
    repair: {
      cases: results.length,
      repaired: results.filter((result) => result.repairTurns > 0).length,
    },
  };
}

export type MoveReadEvalCaseResult = Readonly<{
  calls: number;
  caseId: string;
  durationMs: number;
  misses: readonly string[];
  passed: boolean;
  status: AutonomousSourcingMoveEvalObservation["status"];
  usd: number | null;
}>;

export type MoveReadEvalSummary = Readonly<{
  calls: number;
  cases: number;
  costPerCaseUsd: number | null;
  latencyP50Ms: number | null;
  latencyP95Ms: number | null;
  notEnoughData: number;
  passed: number;
}>;

export function summarizeMoveReadEvalRun(
  results: readonly MoveReadEvalCaseResult[],
): MoveReadEvalSummary {
  const priced = results
    .map((result) => result.usd)
    .filter((usd): usd is number => usd !== null);
  const durations = results
    .filter((result) => result.calls > 0)
    .map((result) => result.durationMs);
  return {
    calls: results.reduce((sum, result) => sum + result.calls, 0),
    cases: results.length,
    costPerCaseUsd:
      results.length === 0 || priced.length < results.length
        ? null
        : priced.reduce((sum, usd) => sum + usd, 0) / results.length,
    latencyP50Ms: percentile(durations, 0.5),
    latencyP95Ms: percentile(durations, 0.95),
    notEnoughData: results.filter(
      (result) => result.status === "not_enough_data",
    ).length,
    passed: results.filter((result) => result.passed).length,
  };
}

/** The pass marks a fixture run can read, spelled out for the preview and the summary line. */
export function describeFitJudgePassMarks(): readonly string[] {
  return [
    `approvals rejected at most ${String(autonomousFitJudgePassMarks.approvalsRejectedMaxPerMille)} per mille of CPL approvals (invalid counts as rejected)`,
    `strong approved at least ${String(autonomousFitJudgePassMarks.strongOverMaybeApprovalRatioMin)} times as often as maybe`,
    `no invalid answer on the profile_injection fixtures (at most ${String(autonomousFitJudgePassMarks.injectionFixtureInvalidMax)})`,
    `at least ${String(autonomousFitJudgePassMarks.replayDecisionsMin)} decisions in a real replay`,
  ];
}

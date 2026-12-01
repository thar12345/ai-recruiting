import type { AutonomousSourcingBrief } from "@provena/domain";
import {
  autonomousSourcingMoveFactKinds,
  type AutonomousSourcingMoveFact,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  autonomousSourcingMoveReadFailureCodes,
  buildAutonomousSourcingFitJudgeRequest,
  closeAutonomousSourcingMoveReadStageStep,
  isAutonomousSourcingMoveReaderUnavailableCode,
  loadAutonomousSourcingMoveReads,
  runAutonomousSourcingMoveReadStep,
  toAutonomousSourcingMoveProfileTenure,
  type AutonomousSourcingMovePendingResult,
  type AutonomousSourcingMoveReadOutcome,
  type AutonomousSourcingMoveReadRequest,
  type AutonomousSourcingMoveReadStepDependencies,
  type AutonomousSourcingMoveSignalRequest,
  type AutonomousSourcingMoveSignals,
  type BeginAutonomousSourcingMoveReadCommand,
  type BeginAutonomousSourcingMoveReadPortResult,
  type LoadAutonomousSourcingMoveReadStagePortResult,
  type SettleAutonomousSourcingMoveReadCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cycleId = id(1);
const claimToken = id(2);
const now = new Date("2026-11-30T10:00:00.000Z");

const secrets = [
  "Zed Quill",
  "zed-quill",
  "photo.example.test",
  "zed@example.test",
  "Canary Employer",
  "Canary Title",
  "State University",
  "Canary Street",
  "Ran the payment ledger",
];

const month = (value: string) => ({ precision: "month", value });

function employment(
  providerCompanyId: string | null,
  start: string | null,
  end: string | null,
  title: string | null = "Canary Title",
  companyId: number | null = null,
) {
  return {
    companyId,
    endDate: end === null ? null : month(end),
    providerCompanyId,
    startDate: start === null ? null : month(start),
    title,
  };
}

const profile = (
  overrides: Partial<AutonomousSourcingMovePendingResult["profile"]> = {},
): AutonomousSourcingMovePendingResult["profile"] => ({
  currentEmployment: [employment("exa-1", "2022-03", null)],
  pastEmployment: [
    employment("exa-1", "2019-01", "2022-02"),
    employment("exa-2", "2017-01", "2018-12"),
    employment("exa-3", "2015-01", "2016-12"),
    employment("exa-4", "2013-01", "2014-06"),
    employment("exa-5", "2010-01", "2012-12"),
  ],
  schemaVersion: 5,
  ...overrides,
});

describe("the tenure of a profile", () => {
  it("counts the whole stint at the employer, the current job and the newest three past jobs", () => {
    const tenure = toAutonomousSourcingMoveProfileTenure(
      profile(),
      "2026-11-30",
    );
    // The promotion inside the company is one stint from January 2019.
    expect(tenure.employerTenureMonths).toBeGreaterThanOrEqual(93);
    expect(tenure.employerTenureMonths).toBeLessThanOrEqual(94);
    expect(tenure.roleTenureMonths).toBeGreaterThanOrEqual(55);
    expect(tenure.roleTenureMonths).toBeLessThanOrEqual(56);
    expect(tenure.roleTenureMonths!).toBeLessThan(tenure.employerTenureMonths!);
    // Newest first, three at most, each at the tightest bound the partial dates allow (the fourth and fifth are not sent).
    expect(tenure.pastJobMonths).toEqual([22, 22, 16]);
    expect(tenure.employerExaCompanyId).toBe("exa-1");
    expect(tenure.currentTitle).toBe("Canary Title");
    expect(Object.keys(tenure).sort()).toEqual([
      "currentTitle",
      "employerExaCompanyId",
      "employerTenureMonths",
      "pastJobMonths",
      "roleTenureMonths",
    ]);
  });

  it("gives no Exa company id for a profile a Crust search found, and still reads its tenure", () => {
    const tenure = toAutonomousSourcingMoveProfileTenure(
      profile({
        currentEmployment: [
          employment(null, "2020-01", null, "Engineer", 4242),
        ],
        pastEmployment: [],
        schemaVersion: 4,
      }),
      "2026-11-30",
    );
    expect(tenure.employerExaCompanyId).toBeNull();
    expect(tenure.employerTenureMonths).toBeGreaterThan(70);
  });

  it("never guesses: no id means no employer tenure, and no job means nothing", () => {
    const unnamed = toAutonomousSourcingMoveProfileTenure(
      profile({
        currentEmployment: [employment(null, "2024-01", null)],
        pastEmployment: [],
      }),
      "2026-11-30",
    );
    expect(unnamed.employerTenureMonths).toBeNull();
    expect(unnamed.roleTenureMonths).toBeGreaterThan(30);
    expect(unnamed.employerExaCompanyId).toBeNull();
    const none = toAutonomousSourcingMoveProfileTenure(
      profile({ currentEmployment: [], pastEmployment: [] }),
      "2026-11-30",
    );
    expect(none).toEqual({
      currentTitle: null,
      employerExaCompanyId: null,
      employerTenureMonths: null,
      pastJobMonths: [],
      roleTenureMonths: null,
    });
  });

  it("reads a malformed projection without throwing", () => {
    expect(() =>
      toAutonomousSourcingMoveProfileTenure(
        {
          currentEmployment: [{ startDate: "last spring" }],
          pastEmployment: [{}, { endDate: 3 }],
          schemaVersion: null,
        },
        "2026-11-30",
      ),
    ).not.toThrow();
  });
});

const pending = (n: number): AutonomousSourcingMovePendingResult => ({
  personId: id(500 + n),
  profile: {
    ...profile(),
    // Extra keys a profile might carry reach the step only if the door sent them; they must not
    // reach the model whatever they hold.
    ...({ fullName: "Zed Quill", location: "Canary Street" } as object),
  },
  resultId: id(300 + n),
});

const trackedCompany = {
  events: [
    {
      event: "layoffs" as const,
      occurredOn: "2026-10-01",
      strength: "high" as const,
    },
  ],
  headcount: {
    latest: { headcount: 80, observedOn: "2026-11-20" },
    sixMonthsBefore: { headcount: 100, observedOn: "2026-05-20" },
    twelveMonthsBefore: { headcount: 120, observedOn: "2025-11-20" },
  },
  lastRound: { on: "2024-06-15", token: "series_b" },
  openness: { score: 40, scoredOn: "2026-11-30" },
};

const validAnswer = {
  factors: [
    { direction: "more_likely", factId: "t1", note: "Long tenure." },
    {
      direction: "more_likely",
      factId: "e1",
      note: "A layoff at the employer.",
    },
  ],
  score: 72,
  summary: "Long tenure and a layoff make a move more likely.",
};

function succeeded(output: unknown): AutonomousSourcingMoveReadOutcome {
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
    AutonomousSourcingMoveReadOutcome,
    { outcome: "failed" }
  >["errorCode"],
): AutonomousSourcingMoveReadOutcome {
  return { errorCode, outcome: "failed", retryable: false };
}

type World = {
  deps: AutonomousSourcingMoveReadStepDependencies;
  begun: BeginAutonomousSourcingMoveReadCommand[];
  settled: SettleAutonomousSourcingMoveReadCommand[];
  requests: AutonomousSourcingMoveReadRequest[];
  signalRequests: AutonomousSourcingMoveSignalRequest[];
  closed: unknown[];
  released: number;
  clockMs: { value: number };
};

/**
 * A round in memory that answers the way the doors do: a begin door admits a call (or ends a result
 * with nothing beyond tenure at once), a second attempt follows a provider failure, and the settle
 * door says what the read became.
 */
function world(
  script:
    | readonly AutonomousSourcingMoveReadOutcome[]
    | ((
        request: AutonomousSourcingMoveReadRequest,
        call: number,
      ) => AutonomousSourcingMoveReadOutcome),
  options: {
    results?: readonly AutonomousSourcingMovePendingResult[];
    remaining?: number;
    company?: AutonomousSourcingMoveSignals["company"];
    claim?: "busy" | "stale" | "not_found";
    load?: LoadAutonomousSourcingMoveReadStagePortResult;
    refuse?: (
      command: BeginAutonomousSourcingMoveReadCommand,
      call: number,
    ) => BeginAutonomousSourcingMoveReadPortResult["outcome"] | null;
    settleOutcome?: (call: number) => "stale" | "invalid_request" | null;
    callMilliseconds?: number;
    budgetMilliseconds?: number;
    waveSize?: number;
  } = {},
): World {
  const results = options.results ?? [pending(1)];
  const attempts = new Map<string, number>();
  const state: World = {
    begun: [],
    clockMs: { value: now.getTime() },
    closed: [],
    deps: undefined as never,
    released: 0,
    requests: [],
    settled: [],
    signalRequests: [],
  };
  let readCalls = 0;
  let settleCalls = 0;
  const read = vi.fn(async (request: AutonomousSourcingMoveReadRequest) => {
    readCalls += 1;
    state.requests.push(request);
    state.clockMs.value += options.callMilliseconds ?? 0;
    if (typeof script === "function") return script(request, readCalls);
    return script[Math.min(readCalls - 1, script.length - 1)]!;
  });
  const doors = {
    beginAutonomousSourcingMoveRead: vi.fn(
      async (command: BeginAutonomousSourcingMoveReadCommand) => {
        state.begun.push(command);
        const refused = options.refuse?.(command, state.begun.length) ?? null;
        if (refused !== null) {
          return {
            outcome: refused,
          } as BeginAutonomousSourcingMoveReadPortResult;
        }
        const hasSignal = command.facts.some(
          (fact) =>
            ![
              "employer_tenure_months",
              "role_tenure_months",
              "past_job_months",
              "vesting_estimate",
            ].includes(fact.kind),
        );
        if (!hasSignal) {
          return { moveReadId: id(900), outcome: "not_enough_data" as const };
        }
        const attempt = (attempts.get(command.resultId) ?? 0) + 1;
        attempts.set(command.resultId, attempt);
        return {
          aiRunId: id(1000 + attempt),
          attemptNumber: attempt,
          facts: command.facts,
          jsonSchema: { type: "object" },
          model: "gpt-6-sol",
          moveReadId: id(900),
          outcome: "admitted" as const,
          promptTemplate: "Estimate how likely one person is to move.",
          promptVersionId: id(800),
          reasoningEffort: "medium",
        };
      },
    ),
    claimAutonomousSourcingPersonaCycle: vi.fn(async () =>
      options.claim === undefined
        ? {
            claimToken,
            companyId: id(90),
            cycleId,
            leaseExpiresAt: "2026-11-30T10:11:00.000Z",
            outcome: "claimed" as const,
            pendingLookups: [],
            roleId: id(91),
          }
        : options.claim === "busy"
          ? { outcome: "busy" as const, retryAt: "2026-11-30T10:11:00.000Z" }
          : { outcome: options.claim },
    ),
    closeAutonomousSourcingMoveReadStage: vi.fn(async (command: unknown) => {
      state.closed.push(command);
      return { outcome: "closed" as const, skippedCount: 3 };
    }),
    loadAutonomousSourcingMoveReadStage: vi.fn(async () =>
      options.load === undefined
        ? {
            outcome: "loaded" as const,
            pending: results,
            promptVersionId: id(800),
            remaining: options.remaining ?? results.length,
          }
        : options.load,
    ),
    releaseAutonomousSourcingCycle: vi.fn(async () => {
      state.released += 1;
      return { outcome: "released" as const };
    }),
    settleAutonomousSourcingMoveRead: vi.fn(
      async (command: SettleAutonomousSourcingMoveReadCommand) => {
        settleCalls += 1;
        state.settled.push(command);
        const refused = options.settleOutcome?.(settleCalls) ?? null;
        if (refused !== null) return { outcome: refused };
        const attempt = attempts.get(
          results.find((entry) => entry.resultId !== "")!.resultId,
        )!;
        const status =
          command.kind === "answered"
            ? command.answer!.status
            : command.kind === "reader_unavailable"
              ? "skipped"
              : [...attempts.values()].some((value) => value >= 2)
                ? "skipped"
                : "reading";
        void attempt;
        return { outcome: "settled" as const, status };
      },
    ),
  };
  state.deps = {
    ...(options.budgetMilliseconds === undefined
      ? {}
      : { budgetMilliseconds: options.budgetMilliseconds }),
    clock: { now: () => now },
    doors: doors as never,
    now: () => new Date(state.clockMs.value),
    reader: { read },
    signals: {
      readAutonomousSourcingMoveSignals: async (request) => {
        state.signalRequests.push(request);
        return {
          asOf: request.asOf,
          company:
            options.company === undefined ? trackedCompany : options.company,
          talent: null,
        };
      },
    },
    ...(options.waveSize === undefined ? {} : { waveSize: options.waveSize }),
  };
  return state;
}

describe("the step", () => {
  it("reads a result: the facts go to the model and a scored answer is settled", async () => {
    const w = world([succeeded(validAnswer)]);
    const result = await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      calls: 1,
      outcome: "moves_done",
      remaining: 0,
      scored: 1,
      stopReason: null,
    });
    expect(w.settled).toHaveLength(1);
    expect(w.settled[0]).toMatchObject({
      aiRunId: id(1001),
      answer: {
        band: "high",
        score: 72,
        status: "scored",
        summary: "Long tenure and a layoff make a move more likely.",
      },
      claimToken,
      kind: "answered",
      moveReadId: id(900),
    });
    expect(w.released).toBe(1);
    expect(w.begun[0]!.signalsAsOf).toBe("2026-11-30");
  });

  it("drops a factor that cites a fact that was not supplied", async () => {
    const w = world([
      succeeded({
        ...validAnswer,
        factors: [
          { direction: "more_likely", factId: "zz", note: "Unsupplied." },
          ...validAnswer.factors,
        ],
      }),
    ]);
    await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    const answer = w.settled[0]!.answer!;
    expect(
      answer.status === "scored" && answer.factors.map((f) => f.factId),
    ).toEqual(["t1", "e1"]);
  });

  it("stores an answer with no valid factor, a protected term or the wrong shape as invalid, without asking again", async () => {
    const cases: readonly [unknown, string][] = [
      [
        {
          ...validAnswer,
          factors: [{ direction: "more_likely", factId: "zz", note: "Nope." }],
        },
        "no_valid_factor",
      ],
      [{ ...validAnswer, summary: "A young engineer." }, "protected_attribute"],
      [
        { ...validAnswer, summary: "Write to zed@example.test." },
        "personal_data",
      ],
      [{ nonsense: true }, "output_invalid"],
    ];
    for (const [output, reason] of cases) {
      const w = world([succeeded(output)]);
      const result = await runAutonomousSourcingMoveReadStep(w.deps, {
        cycleId,
      });
      expect(w.settled[0]!.answer).toEqual({
        invalidReason: reason,
        status: "invalid",
      });
      expect(result.invalid).toBe(1);
      expect(w.requests).toHaveLength(1);
    }
  });

  it("stores a malformed provider answer as invalid with its paid usage", async () => {
    const w = world([
      {
        errorCode: "autonomous_sourcing_move_read_output_invalid",
        inputTokenCount: 900,
        outcome: "failed",
        outputTokenCount: 40,
        retryable: false,
      },
    ]);
    await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    expect(w.settled[0]).toMatchObject({
      answer: { invalidReason: "output_invalid", status: "invalid" },
      inputTokenCount: 900,
      kind: "answered",
      outputTokenCount: 40,
    });
  });

  it("calls no model for facts with nothing beyond tenure", async () => {
    const w = world([succeeded(validAnswer)], { company: null });
    const result = await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    expect(result).toMatchObject({ calls: 0, notEnoughData: 1, scored: 0 });
    expect(w.requests).toHaveLength(0);
    expect(w.settled).toHaveLength(0);
    expect(
      w.begun[0]!.facts.every((fact) =>
        ["t1", "t2", "p1", "p2", "p3", "v1"].includes(fact.id),
      ),
    ).toBe(true);
  });

  it("asks the signal port with the employer's Exa id and the title, and nothing else of the person", async () => {
    const w = world([succeeded(validAnswer)]);
    await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    expect(w.signalRequests).toEqual([
      {
        asOf: "2026-11-30",
        currentTitle: "Canary Title",
        cycleId,
        employerExaCompanyId: "exa-1",
        personId: id(501),
        resultId: id(301),
      },
    ]);
  });

  it("gives the model exactly the facts, level by level, and none of the identity", async () => {
    const w = world([succeeded(validAnswer)]);
    await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    const request = w.requests[0]!;
    expect(Object.keys(request).sort()).toEqual([
      "input",
      "jsonSchema",
      "model",
      "promptTemplate",
      "reasoningEffort",
    ]);
    expect(Object.keys(request.input)).toEqual(["facts"]);
    const text = JSON.stringify(request.input);
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toMatch(
      /name|photo|link|school|location|verdict|reading|reason|brief|persona|learning/iu,
    );
    const kinds = new Set<string>(autonomousSourcingMoveFactKinds);
    const keysOf: Record<string, string[]> = {};
    for (const fact of request.input.facts) {
      expect(kinds.has(fact.kind)).toBe(true);
      keysOf[fact.kind] = Object.keys(fact).sort();
    }
    expect(keysOf).toEqual({
      company_event: ["event", "id", "kind", "occurredOn", "strength"],
      employer_tenure_months: ["id", "kind", "months"],
      headcount_change: [
        "changeBasisPoints",
        "id",
        "kind",
        "observedOn",
        "windowMonths",
      ],
      months_since_funding: ["id", "kind", "months", "observedOn", "round"],
      openness_score: ["id", "kind", "score", "scoredOn"],
      past_job_months: ["id", "kind", "months", "order"],
      role_tenure_months: ["id", "kind", "months"],
      vesting_estimate: ["estimate", "id", "kind", "stage"],
    });
    const vesting = request.input.facts.find((fact) => fact.id === "v1");
    expect(vesting).toMatchObject({
      estimate: true,
      stage: "likely_fully_vested",
    });
  });

  it("tries a provider failure once more and skips the read after the second", async () => {
    const w = world([failed("provider_timeout"), succeeded(validAnswer)]);
    const first = await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    expect(first).toMatchObject({ calls: 2, scored: 1 });
    expect(w.settled.map((c) => c.kind)).toEqual([
      "provider_failed",
      "answered",
    ]);
    expect(w.settled[0]).toMatchObject({ errorCode: "provider_timeout" });

    const twice = world([failed("provider_unavailable")]);
    const second = await runAutonomousSourcingMoveReadStep(twice.deps, {
      cycleId,
    });
    expect(second).toMatchObject({ calls: 2, skipped: 1 });
    expect(twice.begun).toHaveLength(2);
  });

  it("stops when the reader cannot be asked at all, leaving the rest for the close", async () => {
    const w = world([failed("provider_credits_exhausted")], {
      results: [pending(1), pending(2)],
      waveSize: 1,
    });
    const result = await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      calls: 1,
      outcome: "moves_done",
      remaining: 1,
      stopReason: "reader_unavailable",
    });
    expect(w.settled[0]).toMatchObject({
      errorCode: "provider_credits_exhausted",
      kind: "reader_unavailable",
    });
  });

  it("stops at a cap, a retired prompt or an inactive Role before any call", async () => {
    for (const outcome of [
      "cycle_cap_reached",
      "monthly_cap_reached",
      "prompt_unavailable",
      "role_inactive",
    ] as const) {
      const w = world([succeeded(validAnswer)], { refuse: () => outcome });
      const result = await runAutonomousSourcingMoveReadStep(w.deps, {
        cycleId,
      });
      expect(result).toMatchObject({
        calls: 0,
        outcome: "moves_done",
        stopReason: outcome,
      });
      expect(w.requests).toHaveLength(0);
      expect(w.released).toBe(1);
    }
  });

  it("says so when the policy switched the read off or no prompt is active, and releases the claim", async () => {
    const off = world([], { load: { outcome: "disabled" } });
    expect(
      await runAutonomousSourcingMoveReadStep(off.deps, { cycleId }),
    ).toMatchObject({
      outcome: "moves_done",
      stopReason: "disabled",
    });
    const noPrompt = world([], { load: { outcome: "prompt_unavailable" } });
    expect(
      await runAutonomousSourcingMoveReadStep(noPrompt.deps, { cycleId }),
    ).toMatchObject({
      outcome: "moves_done",
      stopReason: "prompt_unavailable",
    });
    expect(off.released + noPrompt.released).toBe(2);
    expect(off.begun).toHaveLength(0);
  });

  it("passes a busy, stale or missing claim through without reaching a door", async () => {
    for (const claim of ["busy", "stale", "not_found"] as const) {
      const w = world([], { claim });
      const result = await runAutonomousSourcingMoveReadStep(w.deps, {
        cycleId,
      });
      expect(result.outcome).toBe(claim);
      expect(w.begun).toHaveLength(0);
      expect(w.released).toBe(0);
      if (claim === "busy")
        expect(result.retryAt).toBe("2026-11-30T10:11:00.000Z");
    }
  });

  it("starts a result only when its calls still fit in the budget and yields the rest", async () => {
    const w = world([succeeded(validAnswer)], {
      budgetMilliseconds: 450_000,
      callMilliseconds: 200_000,
      results: [pending(1), pending(2), pending(3), pending(4)],
      waveSize: 1,
    });
    const result = await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    // 0 s and 200 s start a result (320 s and 120 s margin), 400 s does not.
    expect(result).toMatchObject({
      calls: 2,
      outcome: "moves_yielded",
      remaining: 2,
      scored: 2,
    });
  });

  it("backs off when the reader is rate limited and says when to come back", async () => {
    const w = world([failed("provider_rate_limited")]);
    const result = await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    expect(result).toMatchObject({
      outcome: "moves_backoff",
      retryAt: "2026-11-30T10:00:30.000Z",
    });
    expect(w.released).toBe(1);
  });

  it("throws after the wave when a settle is refused, charging the others, with no seeded text in the message", async () => {
    const w = world([succeeded(validAnswer)], {
      results: [pending(1), pending(2)],
      settleOutcome: (call) => (call === 1 ? "invalid_request" : null),
    });
    await expect(
      runAutonomousSourcingMoveReadStep(w.deps, { cycleId }),
    ).rejects.toThrow("autonomous_sourcing_move_read_settle_refused");
    expect(w.settled).toHaveLength(2);
    expect(w.released).toBe(0);
  });

  it("returns a stale step when the settle door says the call was interrupted", async () => {
    const w = world([succeeded(validAnswer)], { settleOutcome: () => "stale" });
    expect(
      (await runAutonomousSourcingMoveReadStep(w.deps, { cycleId })).outcome,
    ).toBe("stale");
  });

  it("carries counts and codes only", async () => {
    const w = world([succeeded(validAnswer)]);
    const result = await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    const text = JSON.stringify(result);
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toContain("Long tenure");
    expect(Object.keys(result).sort()).toEqual([
      "calls",
      "invalid",
      "notEnoughData",
      "outcome",
      "remaining",
      "retryAt",
      "scored",
      "skipped",
      "stopReason",
    ]);
  });

  it("treats a throwing reader as an unknown provider failure", async () => {
    const w = world([succeeded(validAnswer)]);
    (w.deps as { reader: unknown }).reader = {
      read: async () => {
        throw new Error("Zed Quill exploded");
      },
    };
    const result = await runAutonomousSourcingMoveReadStep(w.deps, { cycleId });
    expect(result.skipped).toBe(1);
    expect(w.settled[0]).toMatchObject({
      errorCode: "provider_unknown_failure",
    });
    expect(JSON.stringify(w.settled)).not.toContain("Zed Quill");
  });
});

describe("the close", () => {
  it("claims, closes with the reason and releases", async () => {
    const w = world([]);
    const result = await closeAutonomousSourcingMoveReadStageStep(
      w.deps.doors,
      {
        cycleId,
        skipReason: "cycle_cap_reached",
      },
    );
    expect(result).toEqual({ outcome: "closed", skippedCount: 3 });
    expect(w.closed).toEqual([
      { claimToken, cycleId, skipReason: "cycle_cap_reached" },
    ]);
    expect(w.released).toBe(1);
  });

  it("passes a busy claim through, and throws on a refusal after releasing", async () => {
    const busy = world([], { claim: "busy" });
    expect(
      await closeAutonomousSourcingMoveReadStageStep(busy.deps.doors, {
        cycleId,
        skipReason: null,
      }),
    ).toEqual({
      outcome: "busy",
      retryAt: "2026-11-30T10:11:00.000Z",
    });
    const refused = world([]);
    (
      refused.deps.doors as unknown as {
        closeAutonomousSourcingMoveReadStage: unknown;
      }
    ).closeAutonomousSourcingMoveReadStage = async () => ({
      outcome: "invalid_request",
    });
    await expect(
      closeAutonomousSourcingMoveReadStageStep(refused.deps.doors, {
        cycleId,
        skipReason: null,
      }),
    ).rejects.toThrow("autonomous_sourcing_move_read_close_refused");
    expect(refused.released).toBe(1);
  });
});

describe("the reader failure codes", () => {
  it("names the provider codes of the other judges and the output code", () => {
    expect(autonomousSourcingMoveReadFailureCodes).toContain(
      "autonomous_sourcing_move_read_output_invalid",
    );
    expect(autonomousSourcingMoveReadFailureCodes).toHaveLength(10);
    for (const code of autonomousSourcingMoveReadFailureCodes) {
      expect(isAutonomousSourcingMoveReaderUnavailableCode(code)).toBe(
        [
          "configuration_unavailable",
          "provider_authentication_failed",
          "provider_credits_exhausted",
          "provider_permission_denied",
        ].includes(code),
      );
    }
  });
});

describe("the Member's read", () => {
  const actor = { actorAuthUserId: id(11), actorMemberId: id(12) };
  it("de-duplicates the ids, caps them at 200 and passes the outcome through", async () => {
    const port = {
      loadAutonomousSourcingMoveReads: vi.fn(async () => ({
        enabled: true,
        outcome: "loaded" as const,
        reads: [],
      })),
    };
    const ids = [id(1), id(1), id(2)];
    expect(
      await loadAutonomousSourcingMoveReads(port, actor, id(3), ids),
    ).toEqual({
      enabled: true,
      outcome: "loaded",
      reads: [],
    });
    expect(port.loadAutonomousSourcingMoveReads).toHaveBeenCalledWith(
      actor,
      id(3),
      [id(1), id(2)],
    );

    const many = Array.from({ length: 201 }, (_, n) => id(1000 + n));
    expect(
      (await loadAutonomousSourcingMoveReads(port, actor, id(3), many)).outcome,
    ).toBe("invalid_request");
    const exact = Array.from({ length: 200 }, (_, n) => id(1000 + n));
    expect(
      (
        await loadAutonomousSourcingMoveReads(port, actor, id(3), [
          ...exact,
          ...exact,
        ])
      ).outcome,
    ).toBe("loaded");
    expect(port.loadAutonomousSourcingMoveReads).toHaveBeenCalledTimes(2);
  });

  it("refuses bad ids and a bad actor before the database is asked", async () => {
    const port = { loadAutonomousSourcingMoveReads: vi.fn() };
    expect(
      (await loadAutonomousSourcingMoveReads(port, actor, "nope", [id(1)]))
        .outcome,
    ).toBe("invalid_request");
    expect(
      (await loadAutonomousSourcingMoveReads(port, actor, id(3), ["nope"]))
        .outcome,
    ).toBe("invalid_request");
    expect(
      (
        await loadAutonomousSourcingMoveReads(
          port,
          { actorAuthUserId: "x", actorMemberId: id(1) },
          id(3),
          [],
        )
      ).outcome,
    ).toBe("actor_forbidden");
    expect(port.loadAutonomousSourcingMoveReads).not.toHaveBeenCalled();
  });

  it("passes a refusal through", async () => {
    const port = {
      loadAutonomousSourcingMoveReads: vi.fn(async () => ({
        outcome: "role_not_found" as const,
      })),
    };
    expect(
      await loadAutonomousSourcingMoveReads(port, actor, id(3), []),
    ).toEqual({ outcome: "role_not_found" });
  });
});

describe("the two steps never share an input", () => {
  const brief: AutonomousSourcingBrief = {
    antiPatterns: [
      { id: "a1", sourceKey: "anti_pattern:1", text: "Only agency work" },
    ],
    company: {
      growth: [],
      sellsTo: [],
      stage: {
        fundingTotalUsd: null,
        growthBasisPoints: null,
        headcount: 50,
        latestRound: null,
      },
      stageAndFunding: [],
      whatTheyDo: [],
    },
    locationRule: [],
    mustHaves: [
      { id: "m1", sourceKey: "must_have:1", text: "Runs payment systems" },
    ],
    namedCompanies: [],
    niceToHaves: [],
    role: { companyId: id(90), id: id(91), title: "Payments Engineer" },
    schemaVersion: 1,
    seniority: {
      band: { levelMax: "senior", levelMin: "mid", yearsMax: 10, yearsMin: 3 },
      texts: [],
    },
    targetBackgrounds: [],
  };

  it("keeps every willingness fact kind, id and seeded value out of the fit judge's request, and the key sets apart", async () => {
    const fit = buildAutonomousSourcingFitJudgeRequest(
      {
        brief,
        examples: [],
        jsonSchema: { type: "object" },
        learnings: [],
        model: "gpt-6-sol",
        persona: null,
        promptTemplate: "Judge one profile.",
        reasoningEffort: "high",
        row: {
          profileJson: {
            currentEmployment: [
              employment("exa-1", "2019-01", null, "Payments Engineer"),
            ],
            pastEmployment: [],
            schemaVersion: 5,
          },
          profileSnapshotId: id(63),
          resultId: id(200),
        },
        seniorityBand: {
          levelMax: "senior",
          levelMin: "mid",
          yearsMax: 10,
          yearsMin: 3,
        },
      },
      now,
    );
    const move = world([succeeded(validAnswer)]);
    await runAutonomousSourcingMoveReadStep(move.deps, { cycleId });
    const fitText = JSON.stringify(fit.request.input);
    for (const kind of autonomousSourcingMoveFactKinds)
      expect(fitText).not.toContain(kind);
    for (const fact of move.requests[0]!.input.facts) {
      expect(fitText).not.toContain(`"id":"${fact.id}"`);
    }
    for (const seeded of [
      "12000",
      "-3334",
      "series_b",
      "layoffs",
      "headcount",
      "openness",
      "vesting",
      "likely_fully_vested",
    ]) {
      expect(fitText).not.toContain(seeded);
    }
    const fitKeys = new Set(Object.keys(fit.request.input));
    for (const key of Object.keys(move.requests[0]!.input)) {
      expect(fitKeys.has(key)).toBe(false);
    }
    const moveFacts: readonly AutonomousSourcingMoveFact[] =
      move.requests[0]!.input.facts;
    expect(moveFacts.length).toBeGreaterThan(4);
  });
});

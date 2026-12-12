import {
  marketNewsResearchOutputSchema,
  type MarketNewsResearchInput,
} from "@provena/contracts";
import {
  defaultMarketSignalRules,
  groundMarketNewsEvents,
  marketNewsEventDropReasons,
  marketNewsFunctionKeys,
  marketNewsResearchDetails,
  marketNewsSignalKinds,
  priceModelUsage,
  type MarketNewsDropCounts,
} from "@provena/domain";

/**
 * PRO-756. The owner's check of the market news research prompt on a fixed set of real, recent public
 * news before a release: at most five companies, each with the events the owner already knows the news
 * reports. It runs the research once for each company, grounds the answer exactly as the daily task does
 * and prints what was kept, what was dropped, which known events were found, the usage and the cost. It
 * writes nothing to any database and prints no text the model wrote beyond codes and the addresses its
 * search returned.
 *
 * Preview is the default: nothing is called and nothing is spent. `--execute` calls the provider. The
 * spend limit is a gate before each call and not a cap on a call: a call starts only while what is spent
 * plus a $0.50 allowance for it is within the limit, and nothing bounds what one call then costs, so the
 * total can pass the limit by the excess of one call over the allowance, and no more than one call.
 */

export const marketNewsCheckLimits = Object.freeze({
  /** The default spend limit of one run, in US dollars. */
  defaultMaximumUsd: 2.5,
  subjects: 5,
  /** The longest research window, in days: the daily task's own lookback. */
  windowDays: 90,
  /**
   * The worker's per-call reservation under the daily cap. A call starts only while the amount spent
   * plus this stays within the limit; the call's real cost is not bounded by it.
   */
  callReserveUsd: 0.5,
});

/** The refusals of the subjects file, each a code and no text from the file. */
export const marketNewsCheckInputCodes = Object.freeze([
  "file_unreadable",
  "file_shape_invalid",
  "too_many_subjects",
  "scope_not_company",
  "window_invalid",
  "window_too_long",
  "expected_event_invalid",
] as const);
export type MarketNewsCheckInputCode =
  (typeof marketNewsCheckInputCodes)[number];

export class MarketNewsCheckInputError extends Error {
  readonly code: MarketNewsCheckInputCode;
  constructor(code: MarketNewsCheckInputCode) {
    super(code);
    this.name = "MarketNewsCheckInputError";
    this.code = code;
  }
}

export type MarketNewsCheckExpectedEvent = Readonly<{
  detail: string;
  function: string | null;
  kind: string;
  occurredOn: string;
}>;

export type MarketNewsCheckSubject = Readonly<{
  domain: string | null;
  expected: readonly MarketNewsCheckExpectedEvent[];
  from: string;
  name: string;
  to: string;
}>;

const dayPattern = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;
const millisecondsPerDay = 86_400_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDay(value: unknown): number | null {
  if (typeof value !== "string" || !dayPattern.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
  ) {
    return null;
  }
  return time / millisecondsPerDay;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => key in value);
}

function readExpected(value: unknown): MarketNewsCheckExpectedEvent {
  if (
    !isRecord(value) ||
    !exactKeys(value, ["kind", "detail", "function", "occurredOn"])
  ) {
    throw new MarketNewsCheckInputError("expected_event_invalid");
  }
  const { detail, kind, occurredOn } = value;
  const named = value.function;
  if (
    typeof kind !== "string" ||
    !(marketNewsSignalKinds as readonly string[]).includes(kind) ||
    typeof detail !== "string" ||
    !marketNewsResearchDetails.includes(detail) ||
    parseDay(occurredOn) === null ||
    !(
      named === null ||
      (typeof named === "string" &&
        (marketNewsFunctionKeys as readonly string[]).includes(named))
    )
  ) {
    throw new MarketNewsCheckInputError("expected_event_invalid");
  }
  return Object.freeze({
    detail,
    function: named,
    kind,
    occurredOn: occurredOn as string,
  });
}

/**
 * Reads the subjects file: `{subjects: [{scope: "company", name, domain, from, to, expected: [...]}]}`.
 * Every refusal is a code. A file that names more than five companies, an industry, a window that is
 * not a real range inside 90 days, or an expected event outside the closed vocabulary is refused whole.
 */
export function parseMarketNewsCheckSubjects(
  text: string,
): readonly MarketNewsCheckSubject[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new MarketNewsCheckInputError("file_unreadable");
  }
  if (
    !isRecord(parsed) ||
    !exactKeys(parsed, ["subjects"]) ||
    !Array.isArray(parsed.subjects) ||
    parsed.subjects.length === 0
  ) {
    throw new MarketNewsCheckInputError("file_shape_invalid");
  }
  if (parsed.subjects.length > marketNewsCheckLimits.subjects) {
    throw new MarketNewsCheckInputError("too_many_subjects");
  }
  return Object.freeze(
    (parsed.subjects as unknown[]).map((entry) => {
      if (!isRecord(entry)) {
        throw new MarketNewsCheckInputError("file_shape_invalid");
      }
      if (entry.scope !== "company") {
        throw new MarketNewsCheckInputError("scope_not_company");
      }
      if (
        !exactKeys(entry, [
          "scope",
          "name",
          "domain",
          "from",
          "to",
          "expected",
        ]) ||
        typeof entry.name !== "string" ||
        entry.name.trim() === "" ||
        [...entry.name].length > 200 ||
        !(entry.domain === null || typeof entry.domain === "string") ||
        !Array.isArray(entry.expected)
      ) {
        throw new MarketNewsCheckInputError("file_shape_invalid");
      }
      const from = parseDay(entry.from);
      const to = parseDay(entry.to);
      if (from === null || to === null || from > to) {
        throw new MarketNewsCheckInputError("window_invalid");
      }
      if (to - from > marketNewsCheckLimits.windowDays) {
        throw new MarketNewsCheckInputError("window_too_long");
      }
      return Object.freeze({
        domain: entry.domain as string | null,
        expected: Object.freeze(
          (entry.expected as unknown[]).map(readExpected),
        ),
        from: entry.from as string,
        name: entry.name,
        to: entry.to as string,
      });
    }),
  );
}

/** The prompt row the check runs against: the stored row, never a constant. */
export type MarketNewsCheckPrompt = Readonly<{
  id: string;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  reasoningEffort: string | null;
  version: number;
}>;

export type MarketNewsCheckResearchOutcome =
  | Readonly<{
      outcome: "succeeded";
      output: unknown;
      returnedSourceUrls: readonly string[];
      usage: Parameters<typeof priceModelUsage>[2];
    }>
  | Readonly<{ errorCode: string; outcome: "failed" }>;

/** The one call the check makes for a subject. A sender that calls nothing makes a preview. */
export type MarketNewsCheckSender = (
  request: Readonly<{
    input: MarketNewsResearchInput;
    jsonSchema: unknown;
    model: string;
    promptTemplate: string;
    reasoningEffort: string | null;
  }>,
) => Promise<MarketNewsCheckResearchOutcome>;

export type MarketNewsCheckKeptEvent = Readonly<{
  day: string;
  detail: string;
  function: string | null;
  kind: string;
  publisher: string;
  url: string;
}>;

export type MarketNewsCheckSubjectResult =
  | Readonly<{
      costMicroUsd: number | null;
      costStatus: "calculated" | "unknown" | "unpriced";
      drops: MarketNewsDropCounts;
      eventsReturned: number;
      kept: readonly MarketNewsCheckKeptEvent[];
      missed: readonly MarketNewsCheckExpectedEvent[];
      outcome: "checked";
      found: readonly MarketNewsCheckExpectedEvent[];
      unexpected: readonly MarketNewsCheckKeptEvent[];
    }>
  | Readonly<{
      code: string;
      costMicroUsd: number | null;
      outcome: "failed";
    }>
  | Readonly<{ outcome: "not_run"; reason: "spend_limit" }>;

export type MarketNewsCheckReport = Readonly<{
  maximumMicroUsd: number;
  promptVersion: number;
  results: readonly MarketNewsCheckSubjectResult[];
  spentMicroUsd: number;
}>;

const syntheticCompanyId = "00000000-0000-4000-8000-000000000001";
const microUsdPerUsd = 1_000_000;

function sameExpectation(
  kept: MarketNewsCheckKeptEvent,
  expected: MarketNewsCheckExpectedEvent,
): boolean {
  return (
    kept.kind === expected.kind &&
    kept.detail === expected.detail &&
    kept.function === expected.function &&
    kept.day === expected.occurredOn
  );
}

function windowDays(subject: MarketNewsCheckSubject): number {
  return (parseDay(subject.to)! - parseDay(subject.from)!) | 0;
}

/**
 * Runs the check. Each subject is researched once, in order. Before a call, the run stops if what is
 * spent plus the reserve of one call would pass the limit, and every later subject is `not_run`. That is
 * a gate and not a cap: a call that costs more than the reserve takes the total past the limit by the
 * excess, and the gate then stops every later call. A call that returns no usable usage counts at its
 * reserve. The answer is read against the contract and grounded with the daily task's own rules and
 * company scope.
 */
export async function runMarketNewsCheck(
  options: Readonly<{
    maximumUsd: number;
    now: () => Date;
    prompt: MarketNewsCheckPrompt;
    send: MarketNewsCheckSender;
    subjects: readonly MarketNewsCheckSubject[];
  }>,
): Promise<MarketNewsCheckReport> {
  const reserve = Math.round(
    marketNewsCheckLimits.callReserveUsd * microUsdPerUsd,
  );
  const maximum = Math.round(options.maximumUsd * microUsdPerUsd);
  let spent = 0;
  const results: MarketNewsCheckSubjectResult[] = [];

  for (const subject of options.subjects) {
    if (spent + reserve > maximum) {
      results.push(
        Object.freeze({ outcome: "not_run", reason: "spend_limit" }),
      );
      continue;
    }
    const outcome = await options.send({
      input: {
        researchWindow: { from: subject.from, to: subject.to },
        subject: {
          company: { domain: subject.domain, name: subject.name },
          scope: "company",
        },
      },
      jsonSchema: options.prompt.jsonSchema,
      model: options.prompt.model,
      promptTemplate: options.prompt.promptTemplate,
      reasoningEffort: options.prompt.reasoningEffort,
    });
    if (outcome.outcome === "failed") {
      spent += reserve;
      results.push(
        Object.freeze({
          code: outcome.errorCode,
          costMicroUsd: null,
          outcome: "failed",
        }),
      );
      continue;
    }
    const cost = priceModelUsage(
      "openai",
      options.prompt.model,
      outcome.usage,
      options.now(),
    );
    spent += cost.status === "calculated" ? cost.costMicroUsd : reserve;
    const costMicroUsd =
      cost.status === "calculated" ? cost.costMicroUsd : null;

    const answer = marketNewsResearchOutputSchema.safeParse(outcome.output);
    if (!answer.success) {
      results.push(
        Object.freeze({
          code: "market_news_output_invalid",
          costMicroUsd,
          outcome: "failed",
        }),
      );
      continue;
    }
    const grounded = groundMarketNewsEvents({
      asOf: subject.to,
      confirmationsPerTask: 0,
      dedupeDays: 14,
      events: answer.data.events,
      lookbackDays: windowDays(subject),
      returnedSourceUrls: outcome.returnedSourceUrls,
      rules: defaultMarketSignalRules,
      scope: {
        company: {
          domain: subject.domain,
          id: syntheticCompanyId,
          name: subject.name,
        },
        kind: "company",
      },
    });
    const kept = grounded.events.map((event) =>
      Object.freeze({
        day: event.occurredOn,
        detail: event.detail,
        function: event.functionKey,
        kind: event.kind,
        publisher: event.publisher,
        url: event.sourceUrl,
      }),
    );
    const found = subject.expected.filter((expected) =>
      kept.some((event) => sameExpectation(event, expected)),
    );
    results.push(
      Object.freeze({
        costMicroUsd,
        costStatus: cost.status,
        drops: grounded.drops,
        eventsReturned: grounded.eventsReturned,
        found: Object.freeze(found),
        kept: Object.freeze(kept),
        missed: Object.freeze(
          subject.expected.filter((expected) => !found.includes(expected)),
        ),
        outcome: "checked" as const,
        unexpected: Object.freeze(
          kept.filter(
            (event) =>
              !subject.expected.some((expected) =>
                sameExpectation(event, expected),
              ),
          ),
        ),
      }),
    );
  }

  return Object.freeze({
    maximumMicroUsd: maximum,
    promptVersion: options.prompt.version,
    results: Object.freeze(results),
    spentMicroUsd: spent,
  });
}

const usd = (micro: number) => `$${(micro / microUsdPerUsd).toFixed(4)}`;

/** The report as lines: codes, days, kinds, details and the addresses the search returned, nothing else. */
export function formatMarketNewsCheckReport(
  report: MarketNewsCheckReport,
  subjects: readonly MarketNewsCheckSubject[],
): readonly string[] {
  const lines = [
    `Prompt version ${report.promptVersion}. Spent ${usd(report.spentMicroUsd)} of ${usd(report.maximumMicroUsd)}.`,
  ];
  report.results.forEach((result, index) => {
    const subject = subjects[index]!;
    lines.push(
      `Subject ${index + 1} (${subject.from} to ${subject.to}, ${subject.expected.length} expected)`,
    );
    if (result.outcome === "not_run") {
      lines.push("  not run: the spend limit would have been passed");
      return;
    }
    if (result.outcome === "failed") {
      lines.push(
        `  failed: ${result.code}${result.costMicroUsd === null ? "" : `, ${usd(result.costMicroUsd)}`}`,
      );
      return;
    }
    lines.push(
      `  events returned ${result.eventsReturned}, kept ${result.kept.length}, cost ${result.costMicroUsd === null ? result.costStatus : usd(result.costMicroUsd)}`,
    );
    for (const event of result.kept) {
      lines.push(
        `  kept ${event.kind} ${event.detail} ${event.function ?? "-"} ${event.day} ${event.publisher} ${event.url}`,
      );
    }
    const dropped = marketNewsEventDropReasons
      .filter((reason) => result.drops[reason] > 0)
      .map((reason) => `${reason}=${result.drops[reason]}`);
    lines.push(
      `  dropped ${dropped.length === 0 ? "none" : dropped.join(" ")}`,
    );
    lines.push(
      `  found ${result.found.length} of ${subject.expected.length} expected; missed ${result.missed.length}; kept events nobody expected ${result.unexpected.length}`,
    );
    for (const event of result.missed) {
      lines.push(
        `  missed ${event.kind} ${event.detail} ${event.function ?? "-"} ${event.occurredOn}`,
      );
    }
  });
  return Object.freeze(lines);
}

/** What a preview says: the plan and the worst case, with no call made and nothing spent. */
export function formatMarketNewsCheckPreview(
  subjects: readonly MarketNewsCheckSubject[],
  maximumUsd: number,
): readonly string[] {
  const reserve = marketNewsCheckLimits.callReserveUsd;
  return Object.freeze([
    "Preview. No call is made and nothing is spent. Add --execute to run the check.",
    `${subjects.length} ${subjects.length === 1 ? "company" : "companies"}, one research call each, at most ${marketNewsCheckLimits.windowDays} days a window.`,
    `A call starts only while what is spent plus $${reserve.toFixed(2)} stays within the limit of $${maximumUsd.toFixed(2)}. The limit gates each call and does not cap one: a call dearer than $${reserve.toFixed(2)} can take the total past it by the excess, and then no further call starts.`,
    ...subjects.map(
      (subject, index) =>
        `Subject ${index + 1}: ${subject.from} to ${subject.to}, ${subject.expected.length} expected event${subject.expected.length === 1 ? "" : "s"}.`,
    ),
    "The check reads the active prompt from the local database, refuses unless it is version 2, writes nothing and prints no model text beyond codes and returned addresses.",
  ]);
}

/** The row the local database holds as the active prompt, as the check reads it. */
export type MarketNewsCheckPromptRow = Readonly<{
  id: string;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  reasoningEffort: string | null;
  schemaHash: string;
  templateHash: string;
  version: number;
}>;

export type MarketNewsCheckPromptPin = Readonly<{
  id: string;
  model: string;
  schemaHash: string;
  templateHash: string;
  version: number;
}>;

/**
 * The active prompt, when it is exactly the reviewed version 2 and not a lookalike: its id, version,
 * model and the digests of its template and its schema must be the pin's. Anything else is null, and
 * the check refuses to spend on a prompt nobody reviewed.
 */
export function reviewedMarketNewsCheckPrompt(
  row: MarketNewsCheckPromptRow | null,
  pin: MarketNewsCheckPromptPin,
): MarketNewsCheckPrompt | null {
  if (
    row === null ||
    pin.version !== 2 ||
    row.version !== pin.version ||
    row.id !== pin.id ||
    row.model !== pin.model ||
    row.templateHash !== pin.templateHash ||
    row.schemaHash !== pin.schemaHash
  ) {
    return null;
  }
  return Object.freeze({
    id: row.id,
    jsonSchema: row.jsonSchema,
    model: row.model,
    promptTemplate: row.promptTemplate,
    reasoningEffort: row.reasoningEffort,
    version: row.version,
  });
}

export type MarketNewsCheckArguments = Readonly<{
  execute: boolean;
  file: string;
  maximumUsd: number;
}>;

/**
 * `<file> [--execute] [--max-usd N]`, with a leading `--` tolerated. The limit is a positive number of
 * dollars up to 50, two decimals at most; anything else is refused.
 */
export function parseMarketNewsCheckArguments(
  arguments_: readonly string[],
): MarketNewsCheckArguments | null {
  const supplied = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  let file: string | null = null;
  let execute = false;
  let maximumUsd: number = marketNewsCheckLimits.defaultMaximumUsd;
  let limitSeen = false;
  for (let index = 0; index < supplied.length; index += 1) {
    const argument = supplied[index]!;
    if (argument === "--execute") {
      if (execute) return null;
      execute = true;
    } else if (argument === "--max-usd") {
      const value = supplied[index + 1];
      index += 1;
      if (
        limitSeen ||
        value === undefined ||
        !/^[0-9]+(\.[0-9]{1,2})?$/u.test(value)
      ) {
        return null;
      }
      limitSeen = true;
      maximumUsd = Number(value);
      if (!(maximumUsd > 0 && maximumUsd <= 50)) return null;
    } else if (argument.startsWith("--") || file !== null) {
      return null;
    } else {
      file = argument;
    }
  }
  return file === null ? null : Object.freeze({ execute, file, maximumUsd });
}

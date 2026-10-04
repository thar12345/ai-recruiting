import type { SourcingChatWireExchange } from "./sourcing-turn-harness.js";

/**
 * S7 (PRO-306). Turns a live sourcing chat turn back into the
 * `recordedToolRounds` a fixture case replays: the tool calls the model made
 * and what each tool answered, in the exact shapes
 * `sourcing-chat-evaluation.test.ts`'s replay sender and fake ports read.
 *
 * The source is the wire, not the ports. Each exchange's response carries the
 * round's `function_call` and hosted `web_search_call` items; the request of
 * the exchange after it carries every `function_call_output` the executor
 * answered, cumulatively. That is the one place the model's own calls and the
 * executor's own answers meet, so nothing here re-implements a tool.
 *
 * Pure: no clock, no network, no filesystem. What a provider profile row may
 * carry into a committed fixture is decided here too (`anonymizeProviderProfile`):
 * a recording is repository content, and the repository forbids personal data.
 */

export type CapturedToolName =
  | "estimate_checklist"
  | "explore_values"
  | "find_companies"
  | "preview_people"
  | "resolve"
  | "web_search";

export interface CapturedToolRound {
  readonly calls: readonly unknown[];
  /** The zero-based index of the wire exchange whose response carried these
   * calls. Rounds that share it were one model response (parallel calls, or a
   * hosted search beside function calls), which the replay must send as one
   * response: the adapter allows only four tool rounds before it forces the
   * final answer, so splitting them would replay a turn the live run never
   * had. */
  readonly exchange: number;
  readonly results: readonly unknown[];
  readonly tool: CapturedToolName;
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function outputItems(exchange: SourcingChatWireExchange): readonly Json[] {
  const response = exchange.response;
  if (!isRecord(response) || !Array.isArray(response["output"])) return [];
  return response["output"].filter(isRecord);
}

function inputItems(exchange: SourcingChatWireExchange): readonly Json[] {
  const request = exchange.request;
  if (!isRecord(request) || !Array.isArray(request["input"])) return [];
  return request["input"].filter(isRecord);
}

/** Every answer the executor gave, by call id, across the whole turn: the
 * last exchange's request replays them all. */
function answersByCallId(
  exchanges: readonly SourcingChatWireExchange[],
): ReadonlyMap<string, string> {
  const answers = new Map<string, string>();
  for (const exchange of exchanges) {
    for (const item of inputItems(exchange)) {
      if (
        item["type"] === "function_call_output" &&
        typeof item["call_id"] === "string" &&
        typeof item["output"] === "string"
      ) {
        answers.set(item["call_id"], item["output"]);
      }
    }
  }
  return answers;
}

/** The executor's `{ untrustedToolResult: ... }` body, or undefined. */
function toolResultOf(output: string | undefined): Json | undefined {
  const parsed = parseJson(output);
  if (!isRecord(parsed)) return undefined;
  const body = parsed["untrustedToolResult"];
  return isRecord(body) ? body : undefined;
}

function statusOf(body: Json | undefined): string | undefined {
  return typeof body?.["status"] === "string" ? body["status"] : undefined;
}

interface FunctionCall {
  readonly args: unknown;
  readonly callId: string;
  readonly name: string;
}

function functionCallsOf(
  exchange: SourcingChatWireExchange,
): readonly FunctionCall[] {
  return outputItems(exchange).flatMap((item) => {
    if (
      item["type"] !== "function_call" ||
      typeof item["name"] !== "string" ||
      typeof item["call_id"] !== "string"
    ) {
      return [];
    }
    return [
      {
        args: parseJson(item["arguments"]),
        callId: item["call_id"],
        name: item["name"],
      },
    ];
  });
}

/** One `{ query, urls }` per completed search of the exchange, read exactly
 * as the adapter's `consultedWebSearchSources` reads it. */
function webSearchesOf(
  exchange: SourcingChatWireExchange,
): readonly Readonly<{ query: string; urls: readonly string[] }>[] {
  return outputItems(exchange).flatMap((item) => {
    if (item["type"] !== "web_search_call" || item["status"] !== "completed") {
      return [];
    }
    const action = item["action"];
    if (!isRecord(action) || action["type"] !== "search") return [];
    const queries = Array.isArray(action["queries"]) ? action["queries"] : [];
    const query = queries.find(
      (entry): entry is string => typeof entry === "string" && entry !== "",
    );
    if (query === undefined) return [];
    const sources = Array.isArray(action["sources"]) ? action["sources"] : [];
    const urls = sources.flatMap((source) =>
      isRecord(source) && typeof source["url"] === "string"
        ? [source["url"]]
        : [],
    );
    return [{ query, urls }];
  });
}

const closedToken = /^[a-z][a-z0-9_]{0,31}$/u;
const maximumWebSearchCallStatuses = 20;

/** Every hosted `web_search_call` item a turn's responses carried, in wire
 * order, as `<exchange index>:<action type>:<status>`. `webSearchesOf` keeps
 * only completed searches, which is what the fixture holds; this keeps what
 * the adapter's own completed-only check reads, so a run file shows a
 * search the provider did not finish, whether the turn failed or went on. Closed
 * tokens only: anything that is not lowercase snake_case reads `unknown`. */
export function webSearchCallStatuses(
  exchanges: readonly SourcingChatWireExchange[],
): readonly string[] {
  const token = (value: unknown): string =>
    typeof value === "string" && closedToken.test(value) ? value : "unknown";
  return exchanges
    .flatMap((exchange, index) =>
      outputItems(exchange)
        .filter((item) => item["type"] === "web_search_call")
        .map((item) => {
          const action = item["action"];
          return `${index}:${token(isRecord(action) ? action["type"] : undefined)}:${token(item["status"])}`;
        }),
    )
    .slice(0, maximumWebSearchCallStatuses);
}

const toolNames: ReadonlySet<string> = new Set([
  "estimate_checklist",
  "explore_values",
  "find_companies",
  "preview_people",
  "resolve",
]);

// ---------------------------------------------------------------------------
// One tool's calls and answers, in the fixture's shape
// ---------------------------------------------------------------------------

type UnplacedRound = Omit<CapturedToolRound, "exchange">;

function resolveRound(
  calls: readonly (FunctionCall & { answer: Json | undefined })[],
): UnplacedRound {
  const recorded: unknown[] = [];
  const results: unknown[] = [];
  for (const call of calls) {
    if (
      !isRecord(call.args) ||
      typeof call.args["kind"] !== "string" ||
      !Array.isArray(call.args["queries"])
    ) {
      continue;
    }
    const queries = call.args["queries"].filter(
      (query): query is string => typeof query === "string" && query !== "",
    );
    recorded.push({ kind: call.args["kind"], queries });
    const answered = call.answer?.["results"];
    if (!Array.isArray(answered)) continue;
    for (const entry of answered) {
      if (!isRecord(entry) || typeof entry["query"] !== "string") continue;
      // A company lookup answers with grounded matches. Any other kind
      // answers with dataset vocabulary, which the fixture's resolve shape has
      // no place for: the query is recorded with no match, and the model's own
      // final answer already carries whatever it chose from the suggestions.
      const matches =
        call.args["kind"] === "company" && Array.isArray(entry["matches"])
          ? entry["matches"].flatMap((match) =>
              isRecord(match) &&
              typeof match["companyId"] === "number" &&
              typeof match["confidence"] === "number" &&
              typeof match["name"] === "string"
                ? [
                    {
                      companyId: match["companyId"],
                      confidence: match["confidence"],
                      domain:
                        typeof match["domain"] === "string"
                          ? match["domain"]
                          : null,
                      name: match["name"],
                    },
                  ]
                : [],
            )
          : [];
      results.push({ matches, query: entry["query"] });
    }
  }
  return { calls: recorded, results, tool: "resolve" };
}

function previewRound(
  calls: readonly (FunctionCall & { answer: Json | undefined })[],
  profilesForAcceptedCall: () => readonly unknown[],
): UnplacedRound {
  const recorded: unknown[] = [];
  const results: unknown[] = [];
  for (const call of calls) {
    if (
      !isRecord(call.args) ||
      typeof call.args["sample"] !== "number" ||
      !("spec" in call.args)
    ) {
      continue;
    }
    recorded.push({ sample: call.args["sample"], spec: call.args["spec"] });
    // Only a call the provider actually answered has a result: the fixture's
    // preview port replays one result per port call, never per refused call.
    if (call.answer === undefined || !("matchCount" in call.answer)) continue;
    const remarks = Array.isArray(call.answer["remarks"])
      ? call.answer["remarks"].flatMap((remark) =>
          isRecord(remark) &&
          typeof remark["code"] === "string" &&
          typeof remark["message"] === "string"
            ? [
                {
                  code: remark["code"],
                  hint:
                    typeof remark["hint"] === "string" ? remark["hint"] : null,
                  matchesWithout:
                    typeof remark["matchesWithout"] === "number"
                      ? remark["matchesWithout"]
                      : null,
                  message: remark["message"],
                  path:
                    typeof remark["path"] === "string" ? remark["path"] : null,
                },
              ]
            : [],
        )
      : [];
    results.push({
      matchCount:
        typeof call.answer["matchCount"] === "number"
          ? call.answer["matchCount"]
          : null,
      matchCountRelation:
        typeof call.answer["matchCountRelation"] === "string"
          ? call.answer["matchCountRelation"]
          : null,
      profiles: profilesForAcceptedCall(),
      remarks,
    });
  }
  return { calls: recorded, results, tool: "preview_people" };
}

function exploreRound(
  calls: readonly (FunctionCall & { answer: Json | undefined })[],
): UnplacedRound {
  const recorded: unknown[] = [];
  const results: unknown[] = [];
  for (const call of calls) {
    if (!isRecord(call.args) || typeof call.args["field"] !== "string") {
      continue;
    }
    const query =
      typeof call.args["query"] === "string" && call.args["query"] !== ""
        ? call.args["query"]
        : null;
    recorded.push({ field: call.args["field"], query });
    // Results are read positionally against calls, so every call gets one.
    if (Array.isArray(call.answer?.["values"])) {
      results.push({
        values: call.answer["values"].filter(
          (value): value is string => typeof value === "string" && value !== "",
        ),
      });
      continue;
    }
    const status = statusOf(call.answer) ?? "unavailable";
    results.push(
      status === "unsupported_field"
        ? {
            status,
            supportedFields: Array.isArray(call.answer?.["supportedFields"])
              ? call.answer["supportedFields"].filter(
                  (field): field is string => typeof field === "string",
                )
              : [],
          }
        : { status: status === "provider_rejected" ? "rejected" : status },
    );
  }
  return { calls: recorded, results, tool: "explore_values" };
}

function findCompaniesRound(
  calls: readonly (FunctionCall & { answer: Json | undefined })[],
): UnplacedRound {
  const recorded: unknown[] = [];
  const results: unknown[] = [];
  for (const call of calls) {
    if (
      !isRecord(call.args) ||
      !Array.isArray(call.args["filters"]) ||
      typeof call.args["limit"] !== "number"
    ) {
      continue;
    }
    recorded.push({
      filters: call.args["filters"],
      limit: call.args["limit"],
    });
    if (!Array.isArray(call.answer?.["companies"])) continue;
    results.push({
      companies: call.answer["companies"],
      totalCount:
        typeof call.answer["totalCount"] === "number"
          ? call.answer["totalCount"]
          : null,
    });
  }
  return { calls: recorded, results, tool: "find_companies" };
}

function estimateRound(
  calls: readonly (FunctionCall & { answer: Json | undefined })[],
  measured: readonly Readonly<{
    companyCreditsMilli: number;
    peopleCreditsMilli: number;
    scannedCount: number;
  }>[],
): UnplacedRound {
  const recorded: unknown[] = [];
  const results: unknown[] = [];
  let estimateIndex = 0;
  for (const call of calls) {
    if (!isRecord(call.args) || !("spec" in call.args)) continue;
    recorded.push({ spec: call.args["spec"] });
    if (call.answer === undefined || !("matchCount" in call.answer)) continue;
    const numbers = measured[estimateIndex];
    estimateIndex += 1;
    results.push({
      ...call.answer,
      ...(numbers === undefined
        ? {}
        : {
            companyCreditsMilli: numbers.companyCreditsMilli,
            peopleCreditsMilli: numbers.peopleCreditsMilli,
            scannedCount: numbers.scannedCount,
          }),
    });
  }
  return { calls: recorded, results, tool: "estimate_checklist" };
}

// ---------------------------------------------------------------------------
// The whole turn
// ---------------------------------------------------------------------------

export interface CaptureInputs {
  /** What the estimate's own people page and company snapshots cost, in the
   * order the turn made them; the tool's answer does not carry them. */
  readonly estimates?: readonly Readonly<{
    companyCreditsMilli: number;
    peopleCreditsMilli: number;
    scannedCount: number;
  }>[];
  /** The provider rows each answered `preview_people` call returned, already
   * anonymised, in call order. */
  readonly previewProfiles: readonly (readonly unknown[])[];
}

/**
 * The `recordedToolRounds` of one turn, in the order the tools ran: within an
 * exchange the hosted web searches come first, then each function tool's
 * calls together. Every round carries the index of its exchange, which is how
 * the replay sender merges rounds of one response back into one wire round. A
 * call whose arguments do not parse into its tool's fixture shape is left out
 * rather than recorded wrong.
 */
export function recordedToolRoundsFromWire(
  exchanges: readonly SourcingChatWireExchange[],
  inputs: CaptureInputs,
): readonly CapturedToolRound[] {
  const answers = answersByCallId(exchanges);
  let previewIndex = 0;
  const rounds: CapturedToolRound[] = [];

  for (const [exchangeIndex, exchange] of exchanges.entries()) {
    const placed = (round: UnplacedRound): CapturedToolRound => ({
      ...round,
      exchange: exchangeIndex,
    });
    const searches = webSearchesOf(exchange);
    if (searches.length > 0) {
      rounds.push(
        placed({
          calls: searches.map((search) => ({ query: search.query })),
          results: searches.map((search) => ({ urls: [...search.urls] })),
          tool: "web_search",
        }),
      );
    }

    const calls = functionCallsOf(exchange)
      .filter((call) => toolNames.has(call.name))
      .map((call) => ({
        ...call,
        answer: toolResultOf(answers.get(call.callId)),
      }));
    const order: string[] = [];
    for (const call of calls) {
      if (!order.includes(call.name)) order.push(call.name);
    }
    for (const name of order) {
      const group = calls.filter((call) => call.name === name);
      if (name === "resolve") rounds.push(placed(resolveRound(group)));
      if (name === "preview_people") {
        rounds.push(
          placed(
            previewRound(group, () => {
              const profiles = inputs.previewProfiles[previewIndex] ?? [];
              previewIndex += 1;
              return profiles;
            }),
          ),
        );
      }
      if (name === "explore_values") rounds.push(placed(exploreRound(group)));
      if (name === "find_companies") {
        rounds.push(placed(findCompaniesRound(group)));
      }
      if (name === "estimate_checklist") {
        rounds.push(placed(estimateRound(group, inputs.estimates ?? [])));
      }
    }
  }
  return rounds.filter((round) => round.calls.length > 0);
}

/** The distinct tools a set of rounds used, in first-use order. */
export function toolsUsedByRounds(
  rounds: readonly CapturedToolRound[],
): readonly CapturedToolName[] {
  return [...new Set(rounds.map((round) => round.tool))];
}

// ---------------------------------------------------------------------------
// What may enter a committed fixture
// ---------------------------------------------------------------------------

/**
 * A provider person row with everything that could identify the person
 * replaced by a synthetic stand-in, keeping what a judge of "does this sample
 * fit the request" reads: the title, the dated shape of the career and the
 * coarse location. The name, the provider person id, the LinkedIn URL, the
 * photo and the headline are replaced; every employer becomes a numbered
 * synthetic company (a real employer chain is a fingerprint) and every school
 * likewise. Follows the convention the hand-authored rows already use
 * (`Synthetic ... Sample`, `crust-synthetic-eval-...`, ids in the 9xxxxx
 * range), so a recorded fixture reads like the provisional one it replaces.
 */
export function anonymizeProviderProfile(
  row: unknown,
  caseId: string,
  sampleIndex: number,
): unknown {
  if (!isRecord(row)) return {};
  const sample = sampleIndex + 1;
  const companyIds = new Map<unknown, number>();
  const companyStandIn = (id: unknown, index: number): number => {
    const key = typeof id === "number" ? id : `entry-${index}`;
    const existing = companyIds.get(key);
    if (existing !== undefined) return existing;
    const synthetic = 900_000 + sample * 100 + companyIds.size + 1;
    companyIds.set(key, synthetic);
    return synthetic;
  };

  const basic = isRecord(row["basic_profile"]) ? row["basic_profile"] : {};
  const title =
    typeof basic["current_title"] === "string" ? basic["current_title"] : null;
  const experience = isRecord(row["experience"]) ? row["experience"] : {};
  const details = isRecord(experience["employment_details"])
    ? experience["employment_details"]
    : {};

  let entryCounter = 0;
  const anonymiseEntries = (entries: unknown): unknown[] =>
    Array.isArray(entries)
      ? entries.filter(isRecord).map((entry) => {
          const index = entryCounter;
          entryCounter += 1;
          const syntheticId = companyStandIn(
            entry["crustdata_company_id"],
            index,
          );
          return {
            ...(typeof entry["start_date"] === "string" ||
            entry["start_date"] === null
              ? { start_date: entry["start_date"] }
              : {}),
            ...(typeof entry["end_date"] === "string" ||
            entry["end_date"] === null
              ? { end_date: entry["end_date"] }
              : {}),
            crustdata_company_id: syntheticId,
            name: `Synthetic Company ${syntheticId}`,
            title: typeof entry["title"] === "string" ? entry["title"] : null,
          };
        })
      : [];

  const education = isRecord(row["education"]) ? row["education"] : {};
  const schools = Array.isArray(education["schools"])
    ? education["schools"].filter(isRecord).map((school, index) => ({
        ...(typeof school["degree"] === "string"
          ? { degree: school["degree"] }
          : {}),
        ...(typeof school["start_year"] === "number"
          ? { start_year: school["start_year"] }
          : {}),
        ...(typeof school["end_year"] === "number"
          ? { end_year: school["end_year"] }
          : {}),
        name: `Synthetic School ${index + 1}`,
      }))
    : [];

  return {
    basic_profile: {
      current_title: title,
      headline: title === null ? null : `${title} @ Synthetic Company`,
      ...(typeof basic["location"] === "string"
        ? { location: basic["location"] }
        : {}),
      name: `Synthetic Recorded Sample ${sample}`,
    },
    crustdata_person_id: `crust-synthetic-eval-${caseId}-${sample}`,
    education: { schools },
    experience: {
      employment_details: {
        current: anonymiseEntries(details["current"]),
        past: anonymiseEntries(details["past"]),
      },
    },
    professional_network: { profile_picture_permalink: null },
    social_handles: {
      professional_network_identifier: {
        profile_url: `https://www.linkedin.com/in/synthetic-recorded-${caseId}-${sample}`,
      },
    },
  };
}

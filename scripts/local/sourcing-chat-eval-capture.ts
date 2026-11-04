import type { SourcingChatWireExchange } from "./sourcing-turn-harness.js";

/**
 * S7 (PRO-306), retargeted to the search-provider chat by PRO-490. Turns a live
 * sourcing chat turn back into the `recordedToolRounds` a fixture case replays:
 * the `company_lookup` calls the model made and what each answered, in the
 * exact shapes `sourcing-chat-evaluation.test.ts`'s replay sender and fake lookup
 * port read.
 *
 * The source is the wire, not the ports. Each exchange's response carries the
 * round's `function_call` and hosted `web_search_call` items; the request of
 * the exchange after it carries every `function_call_output` the executor
 * answered, cumulatively. That is the one place the model's own calls and the
 * executor's own answers meet, so nothing here re-implements a tool. What a
 * lookup cost is not on the wire; the recorder hears it from the lookup port
 * and hands it in.
 *
 * Pure: no clock, no network, no filesystem. What a provider company row may
 * carry into a committed fixture is decided here too
 * (`sanitizeCompanyLookupResult`): a recording is repository content, and the
 * repository forbids personal data.
 *
 * A hosted `web_search` round is captured for the scratch run file and for
 * `toolsUsed`, but never reaches the fixture: its strict schema admits
 * `company_lookup` rounds only, and a hosted search cannot be replayed.
 */

export type CapturedToolName = "company_lookup" | "web_search";

export interface CapturedToolRound {
  readonly calls: readonly unknown[];
  /** The zero-based index of the wire exchange whose response carried these
   * calls. Rounds that share it were one model response (parallel calls, or a
   * hosted search beside function calls), which the replay must send as one
   * response: the adapter allows only a few tool rounds before it forces the
   * final answer, so splitting them would replay a turn the live run never
   * had. The fixture does not hold it. */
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

// ---------------------------------------------------------------------------
// What may enter a committed fixture
// ---------------------------------------------------------------------------

/** A company as the fixture's replayed lookup port answers it
 * (`SourcingCompanyLookupCompany`). */
export interface FixtureLookupCompany {
  readonly foundedYear: number | null;
  readonly fundingTotalUsd: number | null;
  readonly headcount: number | null;
  readonly headquarters: Readonly<{
    address: string | null;
    city: string | null;
    country: string | null;
    postalCode: string | null;
  }> | null;
  readonly latestRound: Readonly<{
    amountUsd: number | null;
    date: string | null;
    name: string | null;
  }> | null;
  readonly name: string;
  readonly providerCompanyId: string;
}

/** The only keys a company the executor showed the model carries. */
const allowedCompanyKeys: ReadonlySet<string> = new Set([
  "foundedYear",
  "fundingTotalUsd",
  "headcount",
  "headquarters",
  "latestRound",
  "name",
  "providerCompanyId",
]);

/** Keys that would put a person in a company row. The allow-list already
 * refuses them; this names them so the refusal says why. */
const personShapedKey =
  /person|people|founder|employee|member|owner|ceo|linkedin|email|phone|contact|profile|avatar|photo/iu;

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * One company the executor showed the model, in the fixture's shape. Company
 * ids and names are kept as the provider gave them; everything else is the
 * allow-listed company facts. A row carrying any other key throws, naming the
 * key and never its value, and a key that looks like a person throws as one:
 * a recording that reached for a person is a defect to see, not data to drop
 * silently. The executor's projection holds the city and country only, so the
 * street address and postal code the replayed port could carry are null.
 */
export function sanitizeCompanyLookupResult(
  company: unknown,
): FixtureLookupCompany {
  if (!isRecord(company)) {
    throw new Error("A company lookup result was not an object.");
  }
  for (const key of Object.keys(company)) {
    if (personShapedKey.test(key)) {
      throw new Error(
        `A company lookup result carried a person-shaped field: ${key}.`,
      );
    }
    if (!allowedCompanyKeys.has(key)) {
      throw new Error(
        `A company lookup result carried a field the fixture does not hold: ${key}.`,
      );
    }
  }
  const id = company["providerCompanyId"];
  const name = company["name"];
  if (typeof id !== "string" || id === "" || typeof name !== "string") {
    throw new Error("A company lookup result had no company id or name.");
  }
  const headquarters = company["headquarters"];
  const round = company["latestRound"];
  return {
    foundedYear: nullableNumber(company["foundedYear"]),
    fundingTotalUsd: nullableNumber(company["fundingTotalUsd"]),
    headcount: nullableNumber(company["headcount"]),
    headquarters: isRecord(headquarters)
      ? {
          address: null,
          city: nullableString(headquarters["city"]),
          country: nullableString(headquarters["country"]),
          postalCode: null,
        }
      : null,
    latestRound: isRecord(round)
      ? {
          amountUsd: nullableNumber(round["amountUsd"]),
          date: nullableString(round["date"]),
          name: nullableString(round["name"]),
        }
      : null,
    name,
    providerCompanyId: id,
  };
}

// ---------------------------------------------------------------------------
// One tool's calls and answers, in the fixture's shape
// ---------------------------------------------------------------------------

type UnplacedRound = Omit<CapturedToolRound, "exchange">;

function companyLookupRound(
  calls: readonly (FunctionCall & { answer: Json | undefined })[],
  costs: () => number | null,
): UnplacedRound {
  const recorded: unknown[] = [];
  const results: unknown[] = [];
  for (const call of calls) {
    if (
      !isRecord(call.args) ||
      typeof call.args["query"] !== "string" ||
      call.args["query"] === "" ||
      typeof call.args["numResults"] !== "number"
    ) {
      continue;
    }
    // Only a lookup the provider actually answered has a result: the fixture's
    // lookup port replays one answer per port call, so a call the gate, the
    // cap or the ledger turned away is left out of the round altogether.
    const companies = call.answer?.["companies"];
    if (!Array.isArray(companies)) continue;
    recorded.push({
      numResults: call.args["numResults"],
      query: call.args["query"],
    });
    results.push({
      companies: companies.map(sanitizeCompanyLookupResult),
      costMicroUsd: costs(),
    });
  }
  return { calls: recorded, results, tool: "company_lookup" };
}

// ---------------------------------------------------------------------------
// The whole turn
// ---------------------------------------------------------------------------

export interface CaptureInputs {
  /** What each lookup the provider answered cost, in micro-dollars, in the
   * order the turn made them; null when the provider reported none. A lookup
   * that failed has no entry, as it has no answer on the wire. The wire does not
   * carry the cost. */
  readonly lookupCosts: readonly (number | null)[];
}

/**
 * The tool rounds of one turn, in the order the tools ran: within an exchange
 * the hosted web searches come first, then the lookups together. Every round
 * carries the index of its exchange, which is how the replay sender merges
 * rounds of one response back into one wire round. A call whose arguments do
 * not parse into the fixture shape is left out rather than recorded wrong.
 */
export function recordedToolRoundsFromWire(
  exchanges: readonly SourcingChatWireExchange[],
  inputs: CaptureInputs,
): readonly CapturedToolRound[] {
  const answers = answersByCallId(exchanges);
  let lookupIndex = 0;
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

    const lookups = functionCallsOf(exchange)
      .filter((call) => call.name === "company_lookup")
      .map((call) => ({
        ...call,
        answer: toolResultOf(answers.get(call.callId)),
      }));
    if (lookups.length > 0) {
      rounds.push(
        placed(
          companyLookupRound(lookups, () => {
            const cost = inputs.lookupCosts[lookupIndex] ?? null;
            lookupIndex += 1;
            return cost;
          }),
        ),
      );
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

/** The rounds a fixture holds: the lookups, without the wire index. */
export function fixtureRoundsOf(
  rounds: readonly CapturedToolRound[],
): readonly Readonly<{
  calls: readonly unknown[];
  results: readonly unknown[];
  tool: "company_lookup";
}>[] {
  return rounds.flatMap((round) =>
    round.tool === "company_lookup"
      ? [{ calls: round.calls, results: round.results, tool: round.tool }]
      : [],
  );
}

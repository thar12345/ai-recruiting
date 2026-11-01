import type {
  ExaCallMetadata,
  ExaCallOutcome,
  ExaPersonEntity,
  ExaSourcingRunSearchPort,
  ExaSourcingRunSearchRequest,
  ExaSourcingRunSearchRow,
  SourcingCompanyLookupCompany,
  SourcingCompanyLookupPort,
  SourcingCompanyLookupRequest,
  SourcingRunSearchCallContext,
  SourcingRunSearchErrorCode,
} from "@provena/application";
import {
  unavailableExaSourcingRunSearch,
  unavailableSourcingCompanyLookup,
} from "@provena/application";
import {
  exaOutcomeFromInterpreted,
  exaOutcomeFromStatus,
  interpretExaCompanySearchResponse,
  interpretExaPeopleSearchResponse,
  type ExaInterpretedResponse,
} from "@provena/integrations/exa/contract";

export type ExaFakeScenario<Row> =
  /** The built-in synthetic rows. */
  | "ok"
  | Readonly<{ kind: "ok"; rows: readonly Row[] }>
  /** 429 with `Retry-After: 7`, exactly as the adapter reports it. */
  | "rate_limited"
  /** A lost response after dispatch. */
  | "ambiguous"
  /** What the worker holds when `EXA_API_KEY` is unset. */
  | "unavailable"
  | Readonly<{
      kind: "failure";
      errorCode: SourcingRunSearchErrorCode;
      retryable: boolean;
    }>
  /** A wire answer interpreted through the adapter's own parser. */
  | Readonly<{
      kind: "response";
      status: number;
      body: unknown;
      headers?: Record<string, string>;
    }>;

const fakeMetadata: ExaCallMetadata = Object.freeze({
  costMicroUsd: 7000,
  requestId: "synthetic-fake-exa-request",
  retryAfterMs: null,
});

const unknownMetadata: ExaCallMetadata = Object.freeze({
  costMicroUsd: null,
  requestId: null,
  retryAfterMs: null,
});

export const exaFakePersonEntity: ExaPersonEntity = Object.freeze({
  id: "synthetic-person-1",
  name: "Avery Quillfeather",
  firstName: "Avery",
  lastName: "Quillfeather",
  location: "Synthetic City, Nowhere",
  workHistory: Object.freeze([
    Object.freeze({
      title: "Staff Synthetic Engineer",
      location: "Synthetic City, Nowhere",
      dates: Object.freeze({ from: "2025-01-01", to: null }),
      company: Object.freeze({
        id: "synthetic-company-1",
        name: "Northwind Synthetic",
      }),
    }),
  ]),
  educationHistory: Object.freeze([]),
});

const fakePeopleRows: readonly ExaSourcingRunSearchRow[] = Object.freeze([
  Object.freeze({
    url: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
    title: "Avery Quillfeather",
    publishedDate: "2026-03-14T00:00:00.000Z",
    image: null,
    entity: exaFakePersonEntity,
    text: "# Avery Quillfeather\n\n## About\nBuilds synthetic outbound teams.\n\n## Experience\nLed synthetic outreach.\n",
  }),
  Object.freeze({
    url: "https://linkedin.com/in/synthetic-casey-mossgrove",
    title: "Casey Mossgrove",
    publishedDate: null,
    image: null,
    entity: null,
    text: null,
  }),
]);

const fakeCompanies: readonly SourcingCompanyLookupCompany[] = Object.freeze([
  Object.freeze({
    providerCompanyId: "synthetic-company-1",
    name: "Northwind Synthetic",
    description: "A synthetic company used only in tests.",
    foundedYear: 2018,
    headcount: 120,
    fundingTotalUsd: 12_000_000,
    latestRound: Object.freeze({
      name: "Series A",
      date: "2024-05-01",
      amountUsd: 9_000_000,
    }),
    headquarters: null,
  }),
]);

function scripted<Row>(
  scenario: Exclude<ExaFakeScenario<Row>, "unavailable">,
  rows: readonly Row[],
  interpret: (body: unknown) => ExaInterpretedResponse<readonly Row[]>,
): ExaCallOutcome<readonly Row[]> {
  if (scenario === "ok")
    return {
      outcome: "accepted",
      value: rows,
      metadata: fakeMetadata,
      dispatched: true,
    };
  if (scenario === "rate_limited")
    return {
      outcome: "failed",
      errorCode: "provider_rate_limited",
      retryable: true,
      dispatched: true,
      metadata: { ...unknownMetadata, retryAfterMs: 7000 },
    };
  if (scenario === "ambiguous")
    return {
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      dispatched: true,
      metadata: unknownMetadata,
    };
  if (scenario.kind === "ok")
    return {
      outcome: "accepted",
      value: scenario.rows,
      metadata: fakeMetadata,
      dispatched: true,
    };
  if (scenario.kind === "failure")
    return {
      outcome: "failed",
      errorCode: scenario.errorCode,
      retryable: scenario.retryable,
      dispatched: true,
      metadata: unknownMetadata,
    };
  return (
    exaOutcomeFromStatus(scenario.status, new Headers(scenario.headers)) ??
    exaOutcomeFromInterpreted(interpret(scenario.body))
  );
}

/** Deterministic Exa people search fake sharing the adapter's parser. */
export class FakeExaPeopleSearch implements ExaSourcingRunSearchPort {
  readonly provider = "exa";
  readonly requests: {
    request: ExaSourcingRunSearchRequest;
    context: SourcingRunSearchCallContext;
  }[] = [];
  #scenario: ExaFakeScenario<ExaSourcingRunSearchRow>;

  constructor(scenario: ExaFakeScenario<ExaSourcingRunSearchRow> = "ok") {
    this.#scenario = scenario;
  }

  setScenario(scenario: ExaFakeScenario<ExaSourcingRunSearchRow>): void {
    this.#scenario = scenario;
  }

  search: ExaSourcingRunSearchPort["search"] = async (request, context) => {
    this.requests.push({ request, context });
    const scenario = this.#scenario;
    if (scenario === "unavailable")
      return unavailableExaSourcingRunSearch.search(request, context);
    return scripted(scenario, fakePeopleRows, interpretExaPeopleSearchResponse);
  };
}

/** Deterministic Exa company lookup fake sharing the adapter's parser. */
export class FakeExaCompanySearch implements SourcingCompanyLookupPort {
  readonly provider = "exa";
  readonly requests: {
    request: SourcingCompanyLookupRequest;
    context: SourcingRunSearchCallContext;
  }[] = [];
  #scenario: ExaFakeScenario<SourcingCompanyLookupCompany>;

  constructor(scenario: ExaFakeScenario<SourcingCompanyLookupCompany> = "ok") {
    this.#scenario = scenario;
  }

  setScenario(scenario: ExaFakeScenario<SourcingCompanyLookupCompany>): void {
    this.#scenario = scenario;
  }

  lookup: SourcingCompanyLookupPort["lookup"] = async (request, context) => {
    this.requests.push({ request, context });
    const scenario = this.#scenario;
    if (scenario === "unavailable")
      return unavailableSourcingCompanyLookup.lookup(request, context);
    return scripted(scenario, fakeCompanies, interpretExaCompanySearchResponse);
  };
}

import type {
  MarketNewsResearchFailureCode,
  MarketNewsResearchMeasured,
  MarketNewsResearchOutcome,
  MarketNewsResearchPort,
  MarketNewsResearchRequest,
} from "@provena/application";

import { syntheticModelUsage } from "./model-usage.ts";

/**
 * PRO-656. The measurements of a response that reached the fake: three searches and the usage of
 * a call that read them, so the cost of a run is never lost whatever the answer was.
 */
const measured: MarketNewsResearchMeasured = Object.freeze({
  inputTokenCount: 12_000,
  outputTokenCount: 3_000,
  providerResponseId: "resp_synthetic_market_news",
  toolCallCount: 3,
  usage: syntheticModelUsage(12_000, 3_000, 3),
});

const withoutSearch: MarketNewsResearchMeasured = Object.freeze({
  ...measured,
  toolCallCount: 0,
  usage: syntheticModelUsage(12_000, 3_000, 0),
});

/** What a scripted answer holds: the events as the model wrote them and the pages the search returned. */
export type MarketNewsResearchFakeAnswer = Readonly<{
  events: readonly unknown[];
  kind: "answer";
  returnedSourceUrls: readonly string[];
}>;

/**
 * The answer scenario: `events` are returned as the model's output, schema-valid or not, and
 * `returnedSourceUrls` are the only pages an event may cite.
 */
export function fakeMarketNewsAnswer(
  events: readonly unknown[],
  returnedSourceUrls: readonly string[],
): MarketNewsResearchFakeAnswer {
  return Object.freeze({
    events: Object.freeze([...events]),
    kind: "answer" as const,
    returnedSourceUrls: Object.freeze([...returnedSourceUrls]),
  });
}

export type MarketNewsResearchFakeScenario =
  | MarketNewsResearchFakeAnswer
  /** The provider refuses every call. */
  | "refused"
  /** The answer is not JSON. */
  | "unreadable"
  /** The search results cannot be read. */
  | "sources_invalid"
  /** The provider answers without a completed web search. */
  | "search_missing"
  /** The provider cuts the response off. */
  | "incomplete"
  /** The provider rate-limits every call. */
  | "rate_limited"
  /** The research is not configured. */
  | "unavailable"
  /** The adapter throws instead of returning an outcome. */
  | "throws";

function failed(
  errorCode: MarketNewsResearchFailureCode,
  retryable: boolean,
  measurements?: MarketNewsResearchMeasured,
): MarketNewsResearchOutcome {
  return Object.freeze({
    ...(measurements ?? {}),
    errorCode,
    outcome: "failed" as const,
    retryable,
  });
}

/**
 * Deterministic fake used only through explicit test composition. It records every request it
 * saw, so a test can prove that a refused reservation made no call, and it reaches every failure
 * the real adapter can return, by the same code and retryability.
 */
export class FakeMarketNewsResearch implements MarketNewsResearchPort {
  readonly requests: MarketNewsResearchRequest[] = [];
  #scenario: MarketNewsResearchFakeScenario;

  constructor(scenario: MarketNewsResearchFakeScenario) {
    this.#scenario = scenario;
  }

  get callCount(): number {
    return this.requests.length;
  }

  setScenario(scenario: MarketNewsResearchFakeScenario): void {
    this.#scenario = scenario;
  }

  research: MarketNewsResearchPort["research"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    if (typeof scenario === "object") {
      return Object.freeze({
        ...measured,
        outcome: "succeeded" as const,
        output: Object.freeze({ events: scenario.events }),
        returnedSourceUrls: scenario.returnedSourceUrls,
      });
    }
    switch (scenario) {
      case "refused":
        return failed("provider_refused", false, measured);
      case "unreadable":
        return failed("market_news_output_invalid", false, measured);
      case "sources_invalid":
        return failed("market_news_sources_invalid", false, measured);
      case "search_missing":
        return failed("market_news_search_missing", false, withoutSearch);
      case "incomplete":
        return failed("provider_incomplete", false, measured);
      case "rate_limited":
        return failed("provider_rate_limited", true);
      case "unavailable":
        return failed("configuration_unavailable", false);
      case "throws":
        throw new Error("synthetic market news research failure");
    }
  };
}

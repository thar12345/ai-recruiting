import type {
  SourcingChatAgentOutcome,
  SourcingChatAgentPort,
  SourcingChatAgentRequest,
  SourcingChatTurnFailureCode,
} from "@provena/application";

/**
 * What the fake sourcing chat agent returns, named by what it decided rather
 * than by which field carries it, following `campaign-copy-fakes.ts`.
 */
export type SourcingChatFakeScenario =
  /** A fixed valid spec and reply, as the real canned agent would answer. */
  | "canned"
  /** A first-turn clarifying question: `spec` is null, nothing changes. */
  | "question"
  /** Well-formed JSON that `sourcingSearchSpecSchema` rejects. */
  | "schema_violation"
  | Readonly<{
      errorCode: SourcingChatTurnFailureCode;
      kind: "failure";
      retryable: boolean;
    }>;

const cannedSpec = Object.freeze({
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: Object.freeze([
        "Founding Account Executive",
        "Account Executive",
      ]),
    }),
  ]),
  ranking: Object.freeze([
    Object.freeze({
      kind: "signal",
      signal: "title_match",
      text: null,
      weight: "high",
    }),
  ]),
  sort: "stable",
});

function output(
  scenario: Exclude<SourcingChatFakeScenario, { kind: "failure" }>,
): unknown {
  switch (scenario) {
    case "canned":
      return cannedSpec;
    case "question":
      return null;
    case "schema_violation":
      // `sort` is outside the closed vocabulary the schema accepts.
      return Object.freeze({
        filters: Object.freeze([]),
        ranking: Object.freeze([]),
        sort: "not_a_real_sort",
      });
  }
}

/** Deterministic fake used only through explicit test composition. */
export class FakeSourcingChatAgent implements SourcingChatAgentPort {
  readonly requests: SourcingChatAgentRequest[] = [];
  #scenario: SourcingChatFakeScenario;

  constructor(scenario: SourcingChatFakeScenario = "canned") {
    this.#scenario = scenario;
  }

  setScenario(scenario: SourcingChatFakeScenario): void {
    this.#scenario = scenario;
  }

  respond: SourcingChatAgentPort["respond"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    if (typeof scenario === "object") {
      return Object.freeze({
        errorCode: scenario.errorCode,
        outcome: "failed" as const,
        retryable: scenario.retryable,
      });
    }

    return Object.freeze({
      assumptions:
        scenario === "question"
          ? Object.freeze(["The request did not say full-time or contract."])
          : Object.freeze([]),
      costMinor: 0,
      inputTokenCount: 0,
      outcome: "drafted" as const,
      outputTokenCount: 0,
      reply:
        scenario === "question"
          ? "Should this include contractors, or full-time only?"
          : "A fake agent answered this turn.",
      spec: output(scenario),
    }) satisfies SourcingChatAgentOutcome;
  };
}

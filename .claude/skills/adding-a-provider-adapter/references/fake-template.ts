/**
 * Template lifted and trimmed from FakeReplyClassifier in
 * packages/testkit/src/triage-fakes.ts.
 *
 * Replace every `Example` name. Real file location:
 * packages/testkit/src/<area>-fakes.ts, then export the class and its scenario
 * type from packages/testkit/src/index.ts. A fake is deterministic, records the
 * requests it saw, and reaches every failure the real adapter can return by
 * name, with the same code and retryability the adapter assigns.
 */
import type {
  ExampleFailureCode,
  ExampleOutcome,
  ExamplePort,
} from "@provena/application";

type AgentFailureScenario =
  "credits_exhausted" | "rate_limited" | "refusal" | "timeout";

const namedFailures = Object.freeze({
  credits_exhausted: Object.freeze({
    errorCode: "provider_credits_exhausted",
    retryable: false,
  }),
  rate_limited: Object.freeze({
    errorCode: "provider_rate_limited",
    retryable: true,
  }),
  refusal: Object.freeze({ errorCode: "provider_refused", retryable: false }),
  timeout: Object.freeze({ errorCode: "provider_timeout", retryable: true }),
} as const);

export type ExampleFakeScenario =
  /** A schema-valid output. */
  | "success"
  /** Well-formed JSON the contracts schema rejects. */
  | "invalid_output"
  | AgentFailureScenario
  | Readonly<{
      errorCode: ExampleFailureCode;
      kind: "failure";
      retryable: boolean;
    }>;

function failure(
  scenario:
    | AgentFailureScenario
    | Readonly<{
        errorCode: ExampleFailureCode;
        kind: "failure";
        retryable: boolean;
      }>,
) {
  const named =
    typeof scenario === "object" ? scenario : namedFailures[scenario];
  return Object.freeze({
    errorCode: named.errorCode,
    outcome: "failed" as const,
    retryable: named.retryable,
  });
}

const usage = Object.freeze({
  costMinor: 1,
  inputTokenCount: 18,
  outputTokenCount: 12,
});

/** Deterministic fake used only through explicit test composition. */
export class FakeExample implements ExamplePort {
  readonly requests: Parameters<ExamplePort["run"]>[0][] = [];
  #scenario: ExampleFakeScenario;

  constructor(scenario: ExampleFakeScenario = "success") {
    this.#scenario = scenario;
  }

  setScenario(scenario: ExampleFakeScenario): void {
    this.#scenario = scenario;
  }

  run: ExamplePort["run"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    if (scenario === "success") {
      return Object.freeze({
        ...usage,
        outcome: "succeeded" as const,
        // Synthetic values only. Never a real name, address or key.
        output: Object.freeze({ label: "interested", rationale: "Synthetic." }),
      }) satisfies ExampleOutcome;
    }
    if (scenario === "invalid_output") {
      return Object.freeze({
        ...usage,
        outcome: "succeeded" as const,
        output: Object.freeze({ label: "maybe", rationale: "" }),
      }) satisfies ExampleOutcome;
    }
    return failure(scenario) satisfies ExampleOutcome;
  };
}

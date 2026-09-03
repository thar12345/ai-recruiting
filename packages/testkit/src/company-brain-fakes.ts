import type {
  CompanyBrainGenerationErrorCode,
  CompanyBrainResearchOutcome,
  CompanyBrainResearchPort,
} from "@provena/application";

export type CompanyBrainFakeScenario =
  | "empty"
  | "full"
  | "invalid_source"
  | "partial"
  | Readonly<{
      errorCode: CompanyBrainGenerationErrorCode;
      kind: "failure";
      retryable: boolean;
    }>;

const source = Object.freeze({
  title: "Synthetic company research",
  url: "https://research.example/company",
});

function section(texts: readonly string[]) {
  return texts.length === 0
    ? Object.freeze({ coverage: "unknown" as const, items: Object.freeze([]) })
    : Object.freeze({
        coverage: "supported" as const,
        items: Object.freeze(
          texts.map((text) =>
            Object.freeze({
              source_urls: Object.freeze([source.url]),
              text,
            }),
          ),
        ),
      });
}

function output(scenario: "empty" | "full" | "invalid_source" | "partial") {
  const full = scenario === "full";
  return Object.freeze({
    competitors: section(full ? ["Synthetic Rival"] : []),
    selling_points: section(full ? ["Mission-led product"] : []),
    stage_and_funding: section(full ? ["Synthetic growth stage"] : []),
    talent_sources: section(full ? ["Workflow software teams"] : []),
    what_they_do: section(
      scenario === "empty" ? [] : ["Builds synthetic recruiting software."],
    ),
    ...(scenario === "invalid_source"
      ? {
          what_they_do: Object.freeze({
            coverage: "supported" as const,
            items: Object.freeze([
              Object.freeze({
                source_urls: Object.freeze([
                  "https://unconsulted.example/company",
                ]),
                text: "Builds unsupported software.",
              }),
            ]),
          }),
        }
      : {}),
  });
}

/** Deterministic fake used only through explicit test composition. */
export class FakeCompanyBrainResearch implements CompanyBrainResearchPort {
  readonly requests: Parameters<CompanyBrainResearchPort["research"]>[0][] = [];
  #scenario: CompanyBrainFakeScenario;

  constructor(scenario: CompanyBrainFakeScenario = "partial") {
    this.#scenario = scenario;
  }

  setScenario(scenario: CompanyBrainFakeScenario): void {
    this.#scenario = scenario;
  }

  research: CompanyBrainResearchPort["research"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    if (typeof scenario === "object") {
      return Object.freeze({
        errorCode: scenario.errorCode,
        inputTokenCount: 0,
        outcome: "failed" as const,
        outputTokenCount: 0,
        providerResponseId: null,
        retryable: scenario.retryable,
        toolCallCount: 0,
        usageMeasurementStatus: "unknown" as const,
      });
    }

    return Object.freeze({
      consultedSources: Object.freeze([source]),
      inputTokenCount: 12,
      outcome: "succeeded" as const,
      output: output(scenario),
      outputTokenCount: 18,
      providerResponseId: "response_synthetic",
      toolCallCount: 1,
      usageMeasurementStatus: "reported" as const,
    }) satisfies CompanyBrainResearchOutcome;
  };
}

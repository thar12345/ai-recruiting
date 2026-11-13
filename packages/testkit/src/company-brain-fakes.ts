import type {
  CompanyBrainGenerationErrorCode,
  CompanyBrainResearchOutcome,
  CompanyBrainResearchPort,
} from "@provena/application";
import { syntheticModelUsage } from "./model-usage.ts";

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

function output(
  scenario: "empty" | "full" | "invalid_source" | "partial",
  schemaVersion: number,
  requestedSections: Parameters<
    CompanyBrainResearchPort["research"]
  >[0]["requestedSections"],
) {
  const full = scenario === "full";
  const requested = new Set(requestedSections);
  const scopedSection = (
    name: (typeof requestedSections)[number],
    texts: readonly string[],
  ) => section(requested.has(name) ? texts : []);
  return Object.freeze({
    competitors: scopedSection("competitor", full ? ["Synthetic Rival"] : []),
    selling_points: scopedSection(
      "selling_point",
      full ? ["Mission-led product"] : [],
    ),
    stage_and_funding: scopedSection(
      "stage_and_funding",
      full ? ["Synthetic growth stage"] : [],
    ),
    talent_sources: scopedSection(
      "talent_source",
      schemaVersion === 3 ? [] : full ? ["Workflow software teams"] : [],
    ),
    ...(schemaVersion === 3
      ? {
          customers_and_business_model: scopedSection(
            "customers_and_business_model",
            full ? ["Sells subscriptions to synthetic recruiting teams."] : [],
          ),
          technology_and_engineering: scopedSection(
            "technology_and_engineering",
            full ? ["Builds synthetic workflow integrations."] : [],
          ),
          growth_and_momentum: scopedSection(
            "growth_and_momentum",
            full ? ["Launched a synthetic product milestone."] : [],
          ),
          founders_and_team: scopedSection(
            "founders_and_team",
            full
              ? ["The synthetic founders previously built workflow products."]
              : [],
          ),
        }
      : {}),
    what_they_do: scopedSection(
      "what_they_do",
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
        usage: null,
        usageMeasurementStatus: "unknown" as const,
      });
    }

    return Object.freeze({
      consultedSources: Object.freeze([source]),
      inputTokenCount: 12,
      outcome: "succeeded" as const,
      output: output(
        scenario,
        request.schemaVersion,
        request.requestedSections,
      ),
      outputTokenCount: 18,
      providerResponseId: "response_synthetic",
      toolCallCount: 1,
      usage: syntheticModelUsage(12, 18, 1),
      usageMeasurementStatus: "reported" as const,
    }) satisfies CompanyBrainResearchOutcome;
  };
}

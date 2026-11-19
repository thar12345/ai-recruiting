import type {
  AutonomousSourcingPersonaAgentOutcome,
  AutonomousSourcingPersonaAgentPort,
  AutonomousSourcingPersonaRequest,
} from "@provena/application";

import { syntheticModelUsage } from "./model-usage.ts";

/**
 * A persona the schema accepts, written for a synthetic company. It carries the
 * defaults as null, the way the prompt asks, so the code that fills them in has
 * something to fill.
 */
export const syntheticPersonaAgentOutput = Object.freeze({
  education: null,
  employment: null,
  experienceYears: Object.freeze({ max: 12, min: 5 }),
  locations: Object.freeze(["London"]),
  minTenureMonths: null,
  rationale: "Senior engineers who run payment systems at scale.",
  titles: Object.freeze(["Staff Engineer", "Engineering Manager"]),
});

const usage = Object.freeze({
  inputTokenCount: 420,
  outputTokenCount: 160,
  usage: syntheticModelUsage(420, 160),
});

export type AutonomousSourcingPersonaAgentFakeScenario =
  /** A valid persona on every call. */
  | "success"
  /** Well-formed JSON the persona schema rejects, on every call. */
  | "invalid"
  /** A valid persona whose rationale asks for a protected attribute, on every call. */
  | "protected"
  /** One invalid output, then a valid persona. */
  | "invalid_then_success"
  /** The agent is not configured. */
  | "unavailable"
  /** The provider rate-limits every call. */
  | "rate_limited"
  /** The adapter throws instead of returning an outcome. */
  | "throws";

/** Deterministic fake used only through explicit test composition. */
export class FakeAutonomousSourcingPersonaAgent implements AutonomousSourcingPersonaAgentPort {
  readonly requests: AutonomousSourcingPersonaRequest[] = [];
  #scenario: AutonomousSourcingPersonaAgentFakeScenario;

  constructor(
    scenario: AutonomousSourcingPersonaAgentFakeScenario = "success",
  ) {
    this.#scenario = scenario;
  }

  setScenario(scenario: AutonomousSourcingPersonaAgentFakeScenario): void {
    this.#scenario = scenario;
  }

  draftPersona: AutonomousSourcingPersonaAgentPort["draftPersona"] = async (
    request,
  ) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    const succeeded = (
      output: unknown,
    ): AutonomousSourcingPersonaAgentOutcome =>
      Object.freeze({ ...usage, outcome: "succeeded" as const, output });
    switch (scenario) {
      case "success":
        return succeeded(syntheticPersonaAgentOutput);
      case "invalid":
        return succeeded({ ...syntheticPersonaAgentOutput, titles: [] });
      case "protected":
        return succeeded({
          ...syntheticPersonaAgentOutput,
          rationale: "Young graduates who want to run payment systems.",
        });
      case "invalid_then_success":
        return this.requests.length === 1
          ? succeeded({ ...syntheticPersonaAgentOutput, titles: [] })
          : succeeded(syntheticPersonaAgentOutput);
      case "unavailable":
        return Object.freeze({
          errorCode: "configuration_unavailable" as const,
          outcome: "failed" as const,
          retryable: false,
        });
      case "rate_limited":
        return Object.freeze({
          errorCode: "provider_rate_limited" as const,
          outcome: "failed" as const,
          retryable: true,
        });
      case "throws":
        throw new Error("synthetic persona agent failure");
    }
  };
}

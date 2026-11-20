import type {
  AutonomousSourcingPersonaAgentOutcome,
  AutonomousSourcingPersonaAgentPort,
  AutonomousSourcingPersonaRequest,
  AutonomousSourcingProfileJudgeOutcome,
  AutonomousSourcingProfileJudgePort,
  AutonomousSourcingProfileJudgeRequest,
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

const judgeUsage = Object.freeze({
  inputTokenCount: 9_000,
  outputTokenCount: 1_500,
  usage: syntheticModelUsage(9_000, 1_500),
});

export type AutonomousSourcingProfileJudgeFakeScenario =
  /** Every must-have met on an excerpt of the profile, for every profile. */
  | "success"
  /** Well-formed JSON the judge schema rejects, on every call. */
  | "invalid"
  /** One invalid output, then a valid answer. */
  | "invalid_then_success"
  /** An answer for the first profile only, on every call. */
  | "partial"
  /** Every must-have met and strong, on text the profile does not contain. */
  | "unevidenced"
  /** The judge is not configured. */
  | "unavailable"
  /** The provider rate-limits every call. */
  | "rate_limited"
  /** The adapter throws instead of returning an outcome. */
  | "throws";

/** Every string a synthetic profile holds, at any depth. */
function profileStrings(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) {
    for (const entry of value) profileStrings(entry, found);
  } else if (typeof value === "object" && value !== null) {
    for (const entry of Object.values(value)) profileStrings(entry, found);
  }
  return found;
}

/**
 * Deterministic fake judge used only through explicit test composition. Like the
 * real adapter it sees the request alone: it answers the refs and ids it was
 * given, and quotes an excerpt from the start of the profile it was shown.
 */
export class FakeAutonomousSourcingProfileJudge implements AutonomousSourcingProfileJudgePort {
  readonly requests: AutonomousSourcingProfileJudgeRequest[] = [];
  #scenario: AutonomousSourcingProfileJudgeFakeScenario;

  constructor(
    scenario: AutonomousSourcingProfileJudgeFakeScenario = "success",
  ) {
    this.#scenario = scenario;
  }

  setScenario(scenario: AutonomousSourcingProfileJudgeFakeScenario): void {
    this.#scenario = scenario;
  }

  judge: AutonomousSourcingProfileJudgePort["judge"] = async (request) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    const succeeded = (
      output: unknown,
    ): AutonomousSourcingProfileJudgeOutcome =>
      Object.freeze({ ...judgeUsage, outcome: "succeeded" as const, output });
    const answerFor = (evidenced: boolean, refs: readonly string[]) => ({
      profiles: refs.map((ref) => {
        const shown = request.input.profiles.find(
          (profile) => profile.ref === ref,
        )!;
        const excerpt =
          profileStrings(shown.profile)
            .find((text) => text.length >= 3)
            ?.slice(0, 100) ?? "Staff Engineer";
        return {
          antiPatterns: [],
          mustHaves: request.input.roleBrain.mustHaves.map((item) => ({
            evidence: evidenced
              ? excerpt
              : "An excerpt that is not in the profile at all",
            id: item.id,
            reading: "met" as const,
          })),
          reason: "Meets the must-haves for this Role.",
          ref,
          verdict: "strong" as const,
        };
      }),
    });
    const refs = request.input.profiles.map((profile) => profile.ref);
    switch (scenario) {
      case "success":
        return succeeded(answerFor(true, refs));
      case "invalid":
        return succeeded({ profiles: [] });
      case "invalid_then_success":
        return this.requests.length === 1
          ? succeeded({ profiles: [] })
          : succeeded(answerFor(true, refs));
      case "partial":
        return succeeded(answerFor(true, refs.slice(0, 1)));
      case "unevidenced":
        return succeeded(answerFor(false, refs));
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
        throw new Error("synthetic judge failure");
    }
  };
}

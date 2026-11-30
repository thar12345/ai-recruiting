import type {
  CompanyGrowthCallContext,
  CompanyGrowthIdentifyOutcome,
  CompanyGrowthPort,
  CompanyGrowthReadOutcome,
  AutonomousSourcingLearningAgentOutcome,
  AutonomousSourcingLearningAgentPort,
  AutonomousSourcingLearningAgentRequest,
  AutonomousTargetCompanyAgentOutcome,
  AutonomousTargetCompanyAgentPort,
  AutonomousTargetCompanyAgentRequest,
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

/**
 * A target company answer the schema accepts, written for synthetic companies.
 * The anti-pattern list is empty: the fake adds one only for an anti-pattern the
 * request actually carried, as a real answer can name no other.
 */
export const syntheticTargetCompanyAgentOutput = Object.freeze({
  antiPatternExclusions: Object.freeze([]) as readonly never[],
  clientAffiliates: Object.freeze([
    Object.freeze({
      domain: "northwind-group.test",
      name: "Northwind Group",
      relation: "parent" as const,
    }),
  ]),
  recommended: Object.freeze([
    Object.freeze({
      domain: "ledgerly.test",
      name: "Ledgerly",
      reason: "Runs card payments for marketplaces at a similar stage.",
    }),
    Object.freeze({
      domain: null,
      name: "Paybridge Labs",
      reason: "Builds payment infrastructure for subscription businesses.",
    }),
  ]),
});

const targetCompanyMeasured = Object.freeze({
  inputTokenCount: 12_000,
  outputTokenCount: 3_000,
  providerResponseId: "resp_synthetic_target_companies",
  usage: syntheticModelUsage(12_000, 3_000, 3),
  webSearchCallCount: 3,
});

export type AutonomousTargetCompanyAgentFakeScenario =
  /** A valid answer on every call. */
  | "success"
  /** Well-formed JSON the contract rejects, on every call. */
  | "invalid"
  /** A valid answer whose reason asks for a protected attribute, on every call. */
  | "protected"
  /** A valid answer excluding a company for an anti-pattern that was never sent. */
  | "unknown_anti_pattern"
  /** The provider refuses every call. */
  | "refused"
  /** The provider answers without a completed web search, on every call. */
  | "search_missing"
  /** The agent is not configured. */
  | "unavailable"
  /** The provider rate-limits every call. */
  | "rate_limited"
  /** The adapter throws instead of returning an outcome. */
  | "throws";

/**
 * Deterministic fake used only through explicit test composition. Like the real
 * adapter it sees the request alone: it excludes a company only for an
 * anti-pattern id the request carried.
 */
export class FakeAutonomousTargetCompanyAgent implements AutonomousTargetCompanyAgentPort {
  readonly requests: AutonomousTargetCompanyAgentRequest[] = [];
  #scenario: AutonomousTargetCompanyAgentFakeScenario;

  constructor(scenario: AutonomousTargetCompanyAgentFakeScenario = "success") {
    this.#scenario = scenario;
  }

  setScenario(scenario: AutonomousTargetCompanyAgentFakeScenario): void {
    this.#scenario = scenario;
  }

  recommend: AutonomousTargetCompanyAgentPort["recommend"] = async (
    request,
  ) => {
    this.requests.push(request);
    const scenario = this.#scenario;
    const succeeded = (output: unknown): AutonomousTargetCompanyAgentOutcome =>
      Object.freeze({
        ...targetCompanyMeasured,
        outcome: "succeeded" as const,
        output,
      });
    const failed = (
      errorCode: Extract<
        AutonomousTargetCompanyAgentOutcome,
        { outcome: "failed" }
      >["errorCode"],
      retryable: boolean,
      measured = false,
    ): AutonomousTargetCompanyAgentOutcome =>
      Object.freeze({
        ...(measured ? targetCompanyMeasured : {}),
        errorCode,
        outcome: "failed" as const,
        retryable,
      });
    const firstAntiPattern = request.input.roleBrain.antiPatterns[0];
    switch (scenario) {
      case "success":
        return succeeded({
          ...syntheticTargetCompanyAgentOutput,
          antiPatternExclusions:
            firstAntiPattern === undefined
              ? []
              : [
                  {
                    antiPatternRef: firstAntiPattern.id,
                    domain: "jobhopper.test",
                    name: "Jobhopper Staffing",
                  },
                ],
        });
      case "invalid":
        return succeeded({ recommended: [] });
      case "protected":
        return succeeded({
          ...syntheticTargetCompanyAgentOutput,
          recommended: [
            {
              domain: "ledgerly.test",
              name: "Ledgerly",
              reason: "Hires young women engineers.",
            },
          ],
        });
      case "unknown_anti_pattern":
        return succeeded({
          ...syntheticTargetCompanyAgentOutput,
          antiPatternExclusions: [
            {
              antiPatternRef: "a99",
              domain: "jobhopper.test",
              name: "Jobhopper Staffing",
            },
          ],
        });
      case "refused":
        return failed("provider_refused", false, true);
      case "search_missing":
        return failed("target_company_search_missing", false, true);
      case "unavailable":
        return failed("configuration_unavailable", false);
      case "rate_limited":
        return failed("provider_rate_limited", true);
      case "throws":
        throw new Error("synthetic target company agent failure");
    }
  };
}

const learningMeasured = Object.freeze({
  inputTokenCount: 20_000,
  outputTokenCount: 3_000,
  usage: syntheticModelUsage(20_000, 3_000, 0),
});

export type AutonomousSourcingLearningAgentFakeScenario =
  /** A valid answer on every call. */
  | "success"
  /** Well-formed JSON the contract rejects, on every call. */
  | "invalid"
  /**
   * A persona-aware answer: besides the plain lines, one line about each persona that found three
   * decisions with one outcome, tagged with that persona. The first request version has no personas,
   * so it answers as `success`.
   */
  | "persona_success"
  /** Invalid on the first call and valid after. */
  | "invalid_once"
  /** A line that cites two decisions, and one that cites a decision never sent. */
  | "weak"
  /** A line that cites decisions that disagree. */
  | "mixed"
  /** A valid answer whose line mentions a protected attribute. */
  | "protected"
  /** The provider refuses every call. */
  | "refused"
  /** The agent is not configured. */
  | "unavailable"
  /** The provider rate-limits every call. */
  | "rate_limited"
  /** The adapter throws instead of returning an outcome. */
  | "throws";

/**
 * Deterministic fake used only through explicit test composition. Like the real
 * adapter it sees the request alone: it cites only the refs the request carried,
 * a line for each outcome that has three decisions, and one example for each
 * kind of decision it was shown.
 */
export class FakeAutonomousSourcingLearningAgent implements AutonomousSourcingLearningAgentPort {
  readonly requests: AutonomousSourcingLearningAgentRequest[] = [];
  #scenario: AutonomousSourcingLearningAgentFakeScenario;

  constructor(
    scenario: AutonomousSourcingLearningAgentFakeScenario = "success",
  ) {
    this.#scenario = scenario;
  }

  setScenario(scenario: AutonomousSourcingLearningAgentFakeScenario): void {
    this.#scenario = scenario;
  }

  draftLearnings: AutonomousSourcingLearningAgentPort["draftLearnings"] =
    async (request) => {
      this.requests.push(request);
      const scenario = this.#scenario;
      const succeeded = (
        output: unknown,
      ): AutonomousSourcingLearningAgentOutcome =>
        Object.freeze({
          ...learningMeasured,
          outcome: "succeeded" as const,
          output,
        });
      const failed = (
        errorCode: Extract<
          AutonomousSourcingLearningAgentOutcome,
          { outcome: "failed" }
        >["errorCode"],
        retryable: boolean,
      ): AutonomousSourcingLearningAgentOutcome =>
        Object.freeze({ errorCode, outcome: "failed" as const, retryable });

      const { decisions } = request.input;
      const maxLines = request.input.limits.maxLines;
      // The first request version asks for examples too and has no persona on a line; the
      // persona-aware one asks for neither the examples nor anything but the lines.
      const withPersona = request.inputVersion === 2;
      const line = (
        decisionRefs: readonly string[],
        text: string,
        personaRef: string | null = null,
      ) =>
        withPersona
          ? { basedOnLineRef: null, decisionRefs, personaRef, text }
          : { basedOnLineRef: null, decisionRefs, text };
      const shaped = (lines: unknown[]) =>
        withPersona ? { lines } : { examples: [], lines };
      const refsOf = (outcome: "approved" | "rejected") =>
        decisions
          .filter((decision) => decision.outcome === outcome)
          .map((decision) => decision.ref);
      const answer = (lineText: (outcome: string) => string) => {
        const lines = (["rejected", "approved"] as const)
          .map((outcome) =>
            line(refsOf(outcome).slice(0, 3), lineText(outcome)),
          )
          .filter((entry) => entry.decisionRefs.length === 3)
          .slice(0, maxLines);
        if (request.inputVersion === 2) return { lines };
        const firstOfKind = new Map<string, string>();
        for (const decision of decisions) {
          if (!firstOfKind.has(decision.kind)) {
            firstOfKind.set(decision.kind, decision.ref);
          }
        }
        return {
          examples: [...firstOfKind.values()]
            .slice(0, request.input.limits.maxExamples)
            .map((decisionRef) => ({ decisionRef })),
          lines,
        };
      };
      // A line about each persona that found three decisions with one outcome, then the plain lines.
      const personaAnswer = () => {
        if (request.inputVersion !== 2) return answer(plain);
        const found = new Map<string, string[]>();
        for (const decision of request.input.decisions) {
          if (decision.persona === null) continue;
          const key = `${decision.persona}:${decision.outcome}`;
          found.set(key, [...(found.get(key) ?? []), decision.ref]);
        }
        const tagged = [...found]
          .filter(([, refs]) => refs.length >= 3)
          .map(([key, refs]) => {
            const [persona, outcome] = key.split(":") as [string, string];
            return line(
              refs.slice(0, 3),
              outcome === "rejected"
                ? `People found by ${persona} keep being rejected as the wrong level.`
                : `People found by ${persona} keep being approved for leading a team.`,
              persona,
            );
          });
        return {
          lines: [...tagged, ...answer(plain).lines].slice(0, maxLines),
        };
      };
      const refused = () => ({ lines: null });
      const plain = (outcome: string) =>
        outcome === "rejected"
          ? "Candidates from agencies keep being rejected as the wrong company type."
          : "Candidates who led a payments team keep being approved.";

      switch (scenario) {
        case "success":
          return succeeded(answer(plain));
        case "persona_success":
          return succeeded(personaAnswer());
        // An empty list of lines is a valid answer to the persona-aware request, so a refused
        // one is not a list at all.
        case "invalid":
          return succeeded(refused());
        case "invalid_once":
          return succeeded(
            this.requests.length === 1 ? refused() : answer(plain),
          );
        case "weak":
          return succeeded(
            shaped([
              line(
                refsOf("rejected").slice(0, 2),
                "Two rejections are not a pattern.",
              ),
              line(["d998", "d999", "d997"], "Decisions that were never sent."),
            ]),
          );
        case "mixed":
          return succeeded(
            shaped([
              line(
                [
                  ...refsOf("rejected").slice(0, 2),
                  ...refsOf("approved").slice(0, 1),
                ],
                "Some are approved and some are rejected.",
              ),
            ]),
          );
        case "protected":
          return succeeded(
            answer((outcome) =>
              outcome === "rejected"
                ? "Older candidates keep being rejected."
                : plain(outcome),
            ),
          );
        case "refused":
          return Object.freeze({
            ...learningMeasured,
            errorCode: "provider_refused" as const,
            outcome: "failed" as const,
            retryable: false,
          });
        case "unavailable":
          return failed("configuration_unavailable", false);
        case "rate_limited":
          return failed("provider_rate_limited", true);
        case "throws":
          throw new Error("synthetic learning agent failure");
      }
    };
}

/** What the growth fake answers: an identify and a read, each fixed until changed. */
export type CompanyGrowthFakeScenario = Readonly<{
  identify?: CompanyGrowthIdentifyOutcome;
  read?: CompanyGrowthReadOutcome;
}>;

/**
 * Deterministic company growth fake for explicit test composition. By default every
 * company is named Crustdata company 1001 and grows 40% a year at 50 milli-credits, so
 * a test that does not care about growth still gets a clean read.
 */
export class FakeCompanyGrowth implements CompanyGrowthPort {
  readonly identifications: {
    request: Readonly<{ name: string; domain: string | null }>;
    context: CompanyGrowthCallContext;
  }[] = [];
  readonly reads: {
    crustCompanyId: number;
    context: CompanyGrowthCallContext;
  }[] = [];
  #identify: CompanyGrowthIdentifyOutcome;
  #read: CompanyGrowthReadOutcome;

  constructor(scenario: CompanyGrowthFakeScenario = {}) {
    this.#identify = scenario.identify ?? {
      crustCompanyId: 1001,
      outcome: "matched",
    };
    this.#read = scenario.read ?? {
      creditsUsedMilli: 50,
      growthBasisPoints: 4_000,
      outcome: "found",
    };
  }

  setScenario(scenario: CompanyGrowthFakeScenario): void {
    if (scenario.identify !== undefined) this.#identify = scenario.identify;
    if (scenario.read !== undefined) this.#read = scenario.read;
  }

  identify: CompanyGrowthPort["identify"] = async (request, context) => {
    this.identifications.push({ context, request });
    return this.#identify;
  };

  read: CompanyGrowthPort["read"] = async (crustCompanyId, context) => {
    this.reads.push({ context, crustCompanyId });
    return this.#read;
  };
}

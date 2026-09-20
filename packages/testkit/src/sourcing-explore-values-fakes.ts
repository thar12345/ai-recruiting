import type {
  SourcingExploreValuesOutcome,
  SourcingExploreValuesPort,
  SourcingExploreValuesRequest,
} from "@provena/application";

/**
 * F10 (PRO-260). Deterministic fake `SourcingExploreValuesPort`, used only
 * through explicit test composition, following `sourcing-resolve-fakes.ts`
 * and `sourcing-people-preview-fakes.ts`. Named by what it decided rather
 * than by which field carries it.
 */
export type SourcingExploreValuesFakeScenario =
  /** Answers with a fixed, non-empty list of values. */
  | "answered"
  /** The provider explicitly refused this field or query. */
  | "rejected"
  /** A transient or environmental failure -- auth, credits, timeout, and so
   * on all collapse to this one outcome from the tool executor's own point
   * of view. */
  | "unavailable";

/** Public job-title vocabulary an owner-authorized, bounded probe observed
 * (2026-09-19); not personal data. See `docs/plans/sourcing-chat.md`'s F10
 * row and `packages/integrations/test/fixtures/crust/explore-values.ts`. */
export const sourcingExploreValuesFakeFoundingTitles = Object.freeze([
  "Founding Account Executive",
  "Founding Engineer",
  "Founding Designer",
]);

export class FakeSourcingExploreValues implements SourcingExploreValuesPort {
  readonly requests: SourcingExploreValuesRequest[] = [];
  #scenario: SourcingExploreValuesFakeScenario;

  constructor(scenario: SourcingExploreValuesFakeScenario = "answered") {
    this.#scenario = scenario;
  }

  setScenario(scenario: SourcingExploreValuesFakeScenario): void {
    this.#scenario = scenario;
  }

  exploreValues: SourcingExploreValuesPort["exploreValues"] = async (
    request,
  ) => {
    this.requests.push(request);
    const scenario = this.#scenario;

    if (scenario === "rejected") {
      return Object.freeze({
        outcome: "rejected",
      }) satisfies SourcingExploreValuesOutcome;
    }
    if (scenario === "unavailable") {
      return Object.freeze({
        outcome: "unavailable",
      }) satisfies SourcingExploreValuesOutcome;
    }
    return Object.freeze({
      outcome: "answered",
      values: sourcingExploreValuesFakeFoundingTitles,
    }) satisfies SourcingExploreValuesOutcome;
  };
}

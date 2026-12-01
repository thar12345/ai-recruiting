import type {
  PersonProfileRefreshCallContext,
  PersonProfileRefreshFetchOutcome,
  PersonProfileRefreshProviderPort,
} from "@provena/application";

/**
 * PRO-765. A deterministic `PersonProfileRefreshProviderPort`. A LinkedIn URL answers what the scenario
 * scripts for it, and anything unscripted answers as a person Crustdata does not return and charges
 * nothing for, so a test that forgets a person fails on what it counts and not on a surprise. It records
 * every URL it was asked for, which is how a test proves that a request the database refused never
 * reached the paid call.
 */
export type PersonProfileRefreshFakeScenario = Readonly<{
  /** By the canonical URL the adapter would send. */
  refresh?: Readonly<Record<string, PersonProfileRefreshFetchOutcome>>;
}>;

export const unscriptedPersonProfileRefresh: PersonProfileRefreshFetchOutcome =
  Object.freeze({ creditsUsedMilli: 0, outcome: "not_found" });

export class FakePersonProfileRefresh implements PersonProfileRefreshProviderPort {
  readonly calls: string[] = [];

  constructor(
    private readonly scenario: PersonProfileRefreshFakeScenario = {},
  ) {}

  refresh = async (
    linkedinUrl: string,
    _context: PersonProfileRefreshCallContext,
  ): Promise<PersonProfileRefreshFetchOutcome> => {
    void _context;
    this.calls.push(linkedinUrl);
    return (
      this.scenario.refresh?.[linkedinUrl] ?? unscriptedPersonProfileRefresh
    );
  };
}

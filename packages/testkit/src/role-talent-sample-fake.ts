import type {
  RoleTalentSampleCallContext,
  RoleTalentSampleOutcome,
  RoleTalentSampleProviderPort,
  RoleTalentSampleRequest,
} from "@provena/application";

/**
 * PRO-760. A deterministic `RoleTalentSampleProviderPort`. Each call answers the next scripted outcome in
 * order, and a call beyond the script answers an empty sample that cost nothing, so a test that forgets
 * to script a study fails on what it counts and not on a surprise. It records every request and its
 * context, which is how a test proves that a study the database refused never reached the paid call.
 */
export type RoleTalentSampleFakeScenario = Readonly<{
  outcomes?: readonly RoleTalentSampleOutcome[];
}>;

export const unscriptedRoleTalentSample: RoleTalentSampleOutcome =
  Object.freeze({
    creditsUsedMilli: 0,
    droppedRows: 0,
    outcome: "accepted",
    poolEstimate: null,
    profiles: Object.freeze([]),
  });

export class FakeRoleTalentSample implements RoleTalentSampleProviderPort {
  readonly calls: {
    readonly context: RoleTalentSampleCallContext;
    readonly request: RoleTalentSampleRequest;
  }[] = [];

  private position = 0;

  constructor(private readonly scenario: RoleTalentSampleFakeScenario = {}) {}

  sample = async (
    request: RoleTalentSampleRequest,
    context: RoleTalentSampleCallContext,
  ): Promise<RoleTalentSampleOutcome> => {
    this.calls.push({ context, request });
    const next = this.scenario.outcomes?.[this.position];
    this.position += 1;
    return next ?? unscriptedRoleTalentSample;
  };
}

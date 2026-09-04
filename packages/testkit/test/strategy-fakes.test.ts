import {
  strategyAgentOutcomeV1Schema,
  strategyContentV1Schema,
  strategyGenerationOutputV1Schema,
  strategyGroundingManifestV1Schema,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  syntheticStrategyAgentOutcomes,
  syntheticStrategyContent,
  syntheticStrategyGenerationOutput,
  syntheticStrategyGrounding,
} from "../src/index.js";

describe("Strategy synthetic fixtures", () => {
  it("exports one complete grounded generation result", () => {
    expect(strategyContentV1Schema.parse(syntheticStrategyContent)).toEqual(
      syntheticStrategyContent,
    );
    expect(
      strategyGroundingManifestV1Schema.parse(syntheticStrategyGrounding),
    ).toEqual(syntheticStrategyGrounding);
    expect(
      strategyGenerationOutputV1Schema.parse(syntheticStrategyGenerationOutput),
    ).toEqual(syntheticStrategyGenerationOutput);
  });

  it("exports each mutually exclusive agent outcome", () => {
    expect(
      Object.values(syntheticStrategyAgentOutcomes).map(
        (outcome) => strategyAgentOutcomeV1Schema.parse(outcome).kind,
      ),
    ).toEqual([
      "grounded_explanation",
      "out_of_scope_refusal",
      "proposed_change",
      "pushback_warning",
    ]);
  });
});

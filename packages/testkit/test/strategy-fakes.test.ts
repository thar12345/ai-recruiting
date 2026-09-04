import {
  strategyAgentOutcomeV1Schema,
  strategyContentV1Schema,
  strategyGenerationOutputV1Schema,
  strategyGroundingManifestV1Schema,
  type StrategyGenerationOutputV1,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  createStrategyGeneratorFake,
  syntheticStrategyAgentOutcomes,
  syntheticStrategyContent,
  syntheticStrategyGenerationOutput,
  syntheticStrategyGrounding,
} from "../src/index.js";

const exactInput = Object.freeze({
  companyBrain: Object.freeze({
    items: Object.freeze([
      Object.freeze({
        contentChecksum: "d".repeat(64),
        coordinates: null,
        ordinal: 0,
        section: "talent_source",
        sourceKey: "company_source_001",
      }),
    ]),
  }),
  roleBrain: Object.freeze({
    items: Object.freeze([
      Object.freeze({
        contentChecksum: "e".repeat(64),
        coordinates: null,
        ordinal: 0,
        section: "must_have",
        sourceKey: "role_source_001",
      }),
      Object.freeze({
        contentChecksum: "f".repeat(64),
        coordinates: null,
        ordinal: 0,
        section: "anti_pattern",
        sourceKey: "role_source_002",
      }),
    ]),
  }),
});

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

  it("grounds the deterministic generation fake to opaque input aliases", async () => {
    const fake = createStrategyGeneratorFake();
    const result = await fake.generate(exactInput as never);
    expect(result.outcome).toBe("succeeded");
    if (result.outcome !== "succeeded") throw new Error("invalid fixture");
    const output = result.output as StrategyGenerationOutputV1;
    expect(
      output.grounding.entries.find(
        (entry) => entry.itemKey === "target_titles",
      )?.sources,
    ).toEqual([expect.objectContaining({ sourceKey: "role_source_001" })]);
    expect(
      output.grounding.entries.find(
        (entry) => entry.itemKey === "exclude_current_ae",
      )?.sources,
    ).toEqual([expect.objectContaining({ sourceKey: "role_source_002" })]);
    expect(fake.invocationCount()).toBe(1);
    expect(JSON.stringify(result)).not.toContain("private input");
  });

  it("returns a deterministic controlled failure", async () => {
    const fake = createStrategyGeneratorFake({
      failure: { errorCode: "provider_timeout" },
    });
    await expect(fake.generate(exactInput as never)).resolves.toMatchObject({
      errorCode: "provider_timeout",
      outcome: "failed",
    });
  });

  it("fails rather than substituting a different source category", async () => {
    const fake = createStrategyGeneratorFake();
    await expect(
      fake.generate({
        ...exactInput,
        roleBrain: {
          items: exactInput.roleBrain.items.filter(
            (item) => item.section !== "anti_pattern",
          ),
        },
      } as never),
    ).resolves.toMatchObject({
      errorCode: "strategy_sources_invalid",
      outcome: "failed",
    });
  });
});

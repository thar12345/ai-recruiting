import {
  strategyAgentOutcomeV1Schema,
  strategyContentV1Schema,
  strategyGenerationOutputV1Schema,
  strategyGroundingManifestV1Schema,
  type StrategyGenerationOutputV1,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";
import { normalizeStrategyGenerationProviderOutput } from "@provena/application";

import {
  createStrategyGeneratorFake,
  createStrategyAgentFake,
  createSyntheticStrategyAgentInput,
  strategyAgentFakeScenarios,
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

  it("produces canonical integer-only sourcing acceptance copy", async () => {
    const generator = createStrategyGeneratorFake({
      scenario: "sourcing_acceptance",
    });
    const output = await generator.generate(exactInput as never);
    expect(output.outcome).toBe("succeeded");
    if (output.outcome !== "succeeded")
      throw new Error("Expected synthetic success");
    expect(
      strategyGenerationOutputV1Schema.safeParse(output.output).success,
    ).toBe(true);
    expect(
      normalizeStrategyGenerationProviderOutput(output.output),
    ).toMatchObject({ ok: true });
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

  it("executes every agent scenario from the exact input aliases", async () => {
    const input = await createSyntheticStrategyAgentInput();
    const kinds = [];
    for (const scenario of strategyAgentFakeScenarios) {
      const fake = createStrategyAgentFake({ scenario });
      const response = await fake.respond(input);
      expect(response.outcome).toBe("succeeded");
      if (response.outcome !== "succeeded") continue;
      const outcome = strategyAgentOutcomeV1Schema.parse(response.output);
      kinds.push(outcome.kind);
      if (outcome.kind !== "out_of_scope_refusal") {
        expect(outcome.sources[0]).toMatchObject({
          sourceKey: input.roleBrain.items[0]!.sourceKey,
        });
      }
      expect(fake.invocationCount()).toBe(1);
    }
    expect(kinds).toEqual(strategyAgentFakeScenarios);
  });

  it("emits a schema-valid proposal whose normalized Criteria are unchanged", async () => {
    const input = await createSyntheticStrategyAgentInput();
    const fake = createStrategyAgentFake({ scenario: "normalized_no_change" });
    const response = await fake.respond(input);
    expect(response.outcome).toBe("succeeded");
    if (response.outcome !== "succeeded") throw new Error("invalid fixture");
    const output = strategyAgentOutcomeV1Schema.parse(response.output);
    expect(output.kind).toBe("proposed_change");
    if (output.kind !== "proposed_change") throw new Error("invalid fixture");
    expect(output.proposal?.criteria).toEqual(input.strategy.content.criteria);
    expect(fake.invocationCount()).toBe(1);
  });

  it("returns an exact bounded synthetic agent input without retaining it", async () => {
    const input = await createSyntheticStrategyAgentInput();
    expect(input.history.canonicalUtf8ByteCount).toBeGreaterThan(0);
    expect(input.history.canonicalCodePointCount).toBeGreaterThan(0);
    const fake = createStrategyAgentFake();
    await fake.respond(input);
    expect(Object.keys(fake)).toEqual(["invocationCount", "respond"]);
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

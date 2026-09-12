import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { parseStrategyCrustCapabilityContextV1 } from "@provena/application";
import {
  strategyAgentOutcomeV2Schema,
  strategyGenerationOutputV2Schema,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  strategyAgentOpenAIJsonSchemaV1,
  strategyAgentOpenAIJsonSchemaV2,
  strategyGenerationOpenAIJsonSchemaV1,
  strategyGenerationOpenAIJsonSchemaV2,
} from "../../src/strategy/openai-strategy-schemas.js";
import {
  exactStrategyCapabilityContext,
  structuralReadiness,
} from "./openai-support.js";

const promptMigration = readFileSync(
  new URL(
    "../../../../supabase/migrations/20260908094853_seed_strategy_filters_v2_prompts.sql",
    import.meta.url,
  ),
  "utf8",
);

function compareJsonbKeys(left: string, right: string): number {
  return (
    Buffer.byteLength(left) - Buffer.byteLength(right) ||
    Buffer.compare(Buffer.from(left), Buffer.from(right))
  );
}

function postgresJsonbText(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value))
    return `[${value.map(postgresJsonbText).join(", ")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort(compareJsonbKeys)
      .map((key) => `${JSON.stringify(key)}: ${postgresJsonbText(record[key])}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
}

function schemaHash(value: unknown): string {
  return createHash("sha256").update(postgresJsonbText(value)).digest("hex");
}

function deriveFiltersV2Schema(
  legacy: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const derived = structuredClone(legacy);
  const definitions = derived.$defs as Record<string, Record<string, unknown>>;
  const employmentLeaf = definitions.employment_leaf as {
    anyOf: Array<{
      properties: { field: { enum: string[] } };
    }>;
  };
  employmentLeaf.anyOf[0]!.properties.field.enum = [
    "current_title",
    "past_title",
    "any_title",
    "current_role_description",
  ];
  const filters = definitions.filters as {
    properties: { schemaVersion: { $ref: string } };
  };
  filters.properties.schemaVersion = {
    $ref: "#/$defs/filters_schema_version_v2",
  };
  definitions.filters_schema_version_v2 = {
    enum: [2],
    type: "integer",
  };
  return derived;
}

type CurrentEmployment = Readonly<{
  company: string;
  description: string | null;
  title: string;
}>;

function correlatedCurrentRoute(
  employments: readonly CurrentEmployment[],
  title: string,
  company: string,
  description: string,
): boolean {
  return employments.some(
    (employment) =>
      employment.title === title &&
      employment.company === company &&
      employment.description?.includes(description) === true,
  );
}

describe("Strategy Filters V2 prompt recall and correlation", () => {
  it("derives exact V2 generation and agent schemas while preserving V1", () => {
    expect(deriveFiltersV2Schema(strategyGenerationOpenAIJsonSchemaV1)).toEqual(
      strategyGenerationOpenAIJsonSchemaV2,
    );
    expect(deriveFiltersV2Schema(strategyAgentOpenAIJsonSchemaV1)).toEqual(
      strategyAgentOpenAIJsonSchemaV2,
    );
    expect(schemaHash(strategyGenerationOpenAIJsonSchemaV1)).toBe(
      "a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf",
    );
    expect(schemaHash(strategyAgentOpenAIJsonSchemaV1)).toBe(
      "a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395",
    );
    expect(schemaHash(strategyGenerationOpenAIJsonSchemaV2)).toBe(
      "6d50489d07f315ec39d1ca933dc4828ca8e454d2b89d8bfac12fc2f77dca3df2",
    );
    expect(schemaHash(strategyAgentOpenAIJsonSchemaV2)).toBe(
      "08c27672ae3edb980b29990ce3c49e1010d4c037638e13e4eb46e297b0030d20",
    );

    const generation = structuredClone(structuralReadiness.generation);
    generation.content.filters.schemaVersion = 2;
    expect(strategyGenerationOutputV2Schema.safeParse(generation).success).toBe(
      true,
    );
    const legacyProposedChange = structuralReadiness.agentOutcomes[3]!;
    const proposedChange = {
      ...legacyProposedChange,
      proposal: {
        ...legacyProposedChange.proposal!,
        changedBlocks: ["filters"],
        criteria: null,
        filters: generation.content.filters,
      },
    };
    expect(strategyAgentOutcomeV2Schema.safeParse(proposedChange).success).toBe(
      true,
    );
  });

  it("requires one concurrent current job to satisfy title, company and description", () => {
    const splitAcrossJobs: readonly CurrentEmployment[] = [
      {
        company: "Synthetic Platform Labs",
        description: "Builds an enterprise workflow platform",
        title: "Software Engineer",
      },
      {
        company: "Synthetic Commerce",
        description: "Leads retail partnerships",
        title: "Product Director",
      },
    ];
    const leakyDocumentConjunction =
      splitAcrossJobs.some(({ title }) => title === "Product Director") &&
      splitAcrossJobs.some(
        ({ company }) => company === "Synthetic Platform Labs",
      ) &&
      splitAcrossJobs.some(({ description }) =>
        description?.includes("workflow platform"),
      );
    expect(leakyDocumentConjunction).toBe(true);
    expect(
      correlatedCurrentRoute(
        splitAcrossJobs,
        "Product Director",
        "Synthetic Platform Labs",
        "workflow platform",
      ),
    ).toBe(false);
    expect(promptMigration).toContain(
      "Never allow the title from one concurrent current job",
    );
    expect(promptMigration).toContain(
      "Do not let a title from one current role combine with a description or company from another",
    );
  });

  it("keeps broad and firm routes intact for a thin Search response", () => {
    const thinCandidate: Readonly<{
      country: string;
      currentTitle: string;
      description: string | null;
      profileSummary: string | null;
      skills: string | null;
    }> = {
      country: "Canada",
      currentTitle: "Senior Software Developer",
      description: null,
      profileSummary: null,
      skills: null,
    };
    const occupationalRoutes = [
      thinCandidate.currentTitle.includes("Software Developer"),
      thinCandidate.description?.includes("product engineering") ?? false,
      thinCandidate.profileSummary?.includes("product engineering") ?? false,
      thinCandidate.skills?.includes("TypeScript") ?? false,
    ];
    expect(occupationalRoutes.some(Boolean)).toBe(true);
    expect(
      thinCandidate.country === "Canada" && occupationalRoutes.some(Boolean),
    ).toBe(true);
    expect(promptMigration).toContain("Preserve the V6 recall policy");
    expect(promptMigration).toContain(
      "every firm constraint stays outside the occupational alternatives",
    );
    expect(promptMigration).toContain(
      "preferred technologies and flexible company size remain ranking considerations",
    );
  });

  it("treats denied description, summary and skills as unknown without deleting routes", () => {
    const base = exactStrategyCapabilityContext();
    const denied = parseStrategyCrustCapabilityContextV1({
      ...base,
      responseEvidence: base.responseEvidence.map((entry) =>
        [
          "basic_profile.summary",
          "experience.employment_details.current.description",
          "skills.professional_network_skills",
        ].includes(entry.field)
          ? { ...entry, availability: "disabled" }
          : entry,
      ),
    });
    expect(denied).not.toBeNull();
    expect(
      denied?.responseEvidence.filter(
        ({ availability }) => availability === "disabled",
      ),
    ).toHaveLength(1);
    expect(
      denied?.responseEvidence.find(
        ({ field }) =>
          field === "experience.employment_details.current.description",
      ),
    ).toMatchObject({ availability: "disabled" });
    expect(denied?.search.selectedResponseFields).not.toContain(
      "basic_profile.summary",
    );
    expect(denied?.search.selectedResponseFields).not.toContain("skills");
    // New contexts pin the current V3 execution target; V2 prompt rows stay readable.
    expect(denied?.target).toMatchObject({
      filtersSchemaVersion: 3,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
    });
    expect(promptMigration).toContain(
      "must not delete a valid title, current-role-description, profile-summary or skill route",
    );
    expect(promptMigration).toContain(
      "must not cause you to delete a valid route",
    );
    expect(promptMigration).toContain(
      "positive requirements and every anti-pattern remain covered",
    );
  });
});

import { describe, expect, it } from "vitest";

import {
  strategyCrustdataApiVersion,
  strategyCrustdataConformanceInputSchema,
  strategyCrustdataConformanceInputV2Schema,
  strategyCrustdataContractVerifiedAtV2,
  strategyCrustdataFilterCapabilityMatrix,
  strategyCrustdataFilterCapabilityMatrixV2,
  strategyCrustdataGeneratedConformanceInputSchema,
  strategyCrustdataGoldenVectorSchema,
  strategyCrustdataGoldenVectors,
  strategyCrustdataGoldenVectorV2Schema,
  strategyCrustdataGoldenVectorsV2,
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingManifest,
  strategyCrustdataMappingManifestV2,
  strategyCrustdataPreflightPolicyVersion,
  strategyCrustdataRejectedVectorSchema,
  strategyCrustdataRejectedVectors,
  strategyCrustdataWireFilterSchema,
  type StrategyBooleanGroupV1,
  type StrategyEmploymentPredicateGroupV1,
  type StrategyFilterLeafV1,
  type StrategyFiltersV1,
} from "../src/index.js";

function leafVariantKey(leaf: StrategyFilterLeafV1): string {
  switch (leaf.kind) {
    case "text":
      return `text:${leaf.field}:${leaf.polarity}:${leaf.match}`;
    case "set":
      return `set:${leaf.field}:${leaf.polarity}`;
    case "integer_bound":
      return `headcount:${leaf.comparison}`;
    case "tenure_months":
      return `tenure:${leaf.comparison}`;
    case "radius":
      return `radius:${leaf.center.kind}:${leaf.relation}`;
    case "boolean":
      return "boolean:current_role_is_primary";
  }
}

function collectPredicateVariants(
  group: StrategyEmploymentPredicateGroupV1,
  variants: Set<string>,
): void {
  group.children.forEach((child) => {
    if ("children" in child) collectPredicateVariants(child, variants);
    else variants.add(leafVariantKey(child));
  });
}

function collectDocumentVariants(
  group: StrategyBooleanGroupV1,
  variants: Set<string>,
): void {
  group.children.forEach((child) => {
    if ("children" in child) collectDocumentVariants(child, variants);
    else if (child.kind === "same_employment") {
      collectPredicateVariants(child.predicate, variants);
    } else variants.add(leafVariantKey(child));
  });
}

function collectFilterVariants(
  filters: StrategyFiltersV1,
): ReadonlySet<string> {
  const variants = new Set<string>();
  collectDocumentVariants(filters.root, variants);
  filters.hardConstraints.forEach((constraint) => {
    if (constraint.kind === "same_employment_hard") {
      collectPredicateVariants(constraint.predicate, variants);
    } else variants.add(leafVariantKey(constraint));
  });
  return variants;
}

function expectedLeafVariantInventory(): ReadonlySet<string> {
  const variants = new Set<string>();
  Object.keys(strategyCrustdataMappingManifest.text.fields).forEach((field) => {
    if (
      field === "current_role_description" &&
      strategyCrustdataFilterCapabilityMatrix.text.current_role_description
        .execution === "strategy_requires_compatibility_review"
    ) {
      return;
    }
    variants.add(`text:${field}:include:all_words`);
    variants.add(`text:${field}:include:phrase`);
    variants.add(`text:${field}:exclude:phrase`);
  });
  Object.keys(strategyCrustdataMappingManifest.set.fields).forEach((field) => {
    variants.add(`set:${field}:include`);
    variants.add(`set:${field}:exclude`);
  });
  Object.keys(strategyCrustdataMappingManifest.headcount.operators).forEach(
    (comparison) => variants.add(`headcount:${comparison}`),
  );
  Object.keys(strategyCrustdataMappingManifest.tenureMonths.operators).forEach(
    (comparison) => variants.add(`tenure:${comparison}`),
  );
  (["label", "coordinates"] as const).forEach((center) => {
    Object.keys(strategyCrustdataMappingManifest.radius.operators).forEach(
      (relation) => variants.add(`radius:${center}:${relation}`),
    );
  });
  variants.add("boolean:current_role_is_primary");
  return variants;
}

function hasOnlyScalarRootChildren(group: StrategyBooleanGroupV1): boolean {
  return group.children.every(
    (child) => !("children" in child) && child.kind !== "same_employment",
  );
}

describe("Strategy Crustdata data-only mapping", () => {
  it("adds an immutable V2 mapping without changing the historical V1 contract", () => {
    expect(strategyCrustdataMappingContractId).toBe(
      "crust-person-search-2025-11-01.strategy-filters-v1",
    );
    expect(strategyCrustdataMappingContractIdV2).toBe(
      "crust-person-search-2025-11-01.strategy-filters-v2",
    );
    expect(strategyCrustdataMappingManifestV2).toMatchObject({
      contractId: strategyCrustdataMappingContractIdV2,
      valuePolicy: {
        selectedAccountPreflight: { filtersSchemaVersion: 2 },
      },
      verifiedAt: strategyCrustdataContractVerifiedAtV2,
    });
    expect(
      strategyCrustdataMappingManifest.valuePolicy.selectedAccountPreflight,
    ).toMatchObject({ filtersSchemaVersion: 1 });
    expect(
      strategyCrustdataFilterCapabilityMatrix.text.current_role_description
        .execution,
    ).toBe("strategy_requires_compatibility_review");
    expect(
      strategyCrustdataFilterCapabilityMatrixV2.text.current_role_description
        .execution,
    ).toBe("supported_by_published_registry");
    expect(Object.isFrozen(strategyCrustdataMappingManifestV2)).toBe(true);
    expect(
      Object.isFrozen(strategyCrustdataMappingManifestV2.valuePolicy),
    ).toBe(true);
  });

  it("validates the V2-only correlation goldens independently of V1", () => {
    expect(strategyCrustdataGoldenVectorsV2).toHaveLength(2);
    strategyCrustdataGoldenVectorsV2.forEach((fixture) => {
      expect(
        strategyCrustdataGoldenVectorV2Schema.safeParse(fixture).success,
      ).toBe(true);
      expect(
        strategyCrustdataConformanceInputV2Schema.safeParse(fixture.input)
          .success,
      ).toBe(true);
      expect(
        strategyCrustdataConformanceInputSchema.safeParse(fixture.input)
          .success,
      ).toBe(false);
    });
  });

  it("pins the reviewed API and one immutable mapping identity", () => {
    expect(strategyCrustdataApiVersion).toBe("2025-11-01");
    expect(strategyCrustdataMappingContractId).toBe(
      "crust-person-search-2025-11-01.strategy-filters-v1",
    );
    expect(strategyCrustdataMappingManifest).toMatchObject({
      apiVersion: strategyCrustdataApiVersion,
      contractId: strategyCrustdataMappingContractId,
      headcount: {
        operators: { gt: ">", gte: "=>", lt: "<", lte: "=<" },
      },
      tenureMonths: {
        operators: { gt: "<", gte: "=<", lt: ">", lte: "=>" },
      },
      text: {
        operators: {
          exclude: { phrase: "(!)" },
          include: { all_words: "(.)", phrase: "[.]" },
        },
      },
      valuePolicy: {
        autocomplete: {
          coverage: "allowlisted_and_incomplete",
          currentPastAnyVocabularyEquivalence: "unverified",
          differingSuggestionOutcome: "fail_before_call",
          equality: "exact_utf8_bytes",
          substitution: "forbidden",
        },
        canonicalLiteral: "trim_nfc_preserve_case",
        companyDomain: "lowercase_bare_domain",
        companyName: "exact_approved_literal_never_provider_id",
        locationValues: "full_human_labels",
        selectedAccountPreflight: {
          accountEvidenceEndpoint: "/account/endpoints",
          apiVersion: "required_exact_match",
          endpointEvidenceScope: "endpoint_response_fields_and_rpm_only",
          endpointPermission: "required",
          filterPermissionEvidence: "reviewed_published_registry",
          filtersSchemaVersion: 1,
          freeTextAutocomplete: "not_required",
          indexedLiteral:
            "required_only_for_reviewed_autocomplete_backed_categorical_fields",
          keyPermission: "required",
          mappingContractId: "required_exact_match",
          preflightPolicyVersion: strategyCrustdataPreflightPolicyVersion,
          rateLimit: "required",
          responseFieldDenialEffect: "evidence_unknown_never_filter_removal",
          suggestionMismatch: "member_confirmed_repair_required",
          unknownOutcome: "fail_before_call",
        },
        setDuplicates: "reject_exact_post_normalization",
        setOrder: "utf8_bytes_ascending",
      },
    });
    expect(Object.isFrozen(strategyCrustdataMappingManifest)).toBe(true);
    expect(Object.isFrozen(strategyCrustdataMappingManifest.valuePolicy)).toBe(
      true,
    );
    expect(
      Object.isFrozen(
        strategyCrustdataMappingManifest.valuePolicy.autocomplete,
      ),
    ).toBe(true);
    expect(
      Object.isFrozen(
        strategyCrustdataMappingManifest.valuePolicy.selectedAccountPreflight,
      ),
    ).toBe(true);
  });

  it("separates published filter support from account response grants", () => {
    expect(strategyCrustdataPreflightPolicyVersion).toBe(2);
    expect(
      Object.keys(strategyCrustdataFilterCapabilityMatrix.text).sort(),
    ).toEqual(Object.keys(strategyCrustdataMappingManifest.text.fields).sort());
    expect(
      Object.keys(strategyCrustdataFilterCapabilityMatrix.set).sort(),
    ).toEqual(Object.keys(strategyCrustdataMappingManifest.set.fields).sort());
    expect(
      Object.values(strategyCrustdataFilterCapabilityMatrix.text).every(
        ({ accountFilterGrant }) =>
          accountFilterGrant === "not_reported_by_permissions_endpoint",
      ),
    ).toBe(true);
    expect(
      strategyCrustdataFilterCapabilityMatrix.text.current_role_description,
    ).toMatchObject({
      execution: "strategy_requires_compatibility_review",
      responseEvidence: "observed_not_entitled",
      scope: "current_employment",
    });
    expect(
      strategyCrustdataFilterCapabilityMatrix.text.profile_summary,
    ).toMatchObject({ responseEvidence: "published_not_returned" });
    expect(strategyCrustdataFilterCapabilityMatrix.text.skill).toMatchObject({
      responseEvidence: "published_not_returned",
    });
  });

  it("contains every provider-neutral text and set field exactly once", () => {
    expect(
      Object.keys(strategyCrustdataMappingManifest.text.fields).sort(),
    ).toEqual([
      "any_title",
      "current_role_description",
      "current_title",
      "headline",
      "past_title",
      "profile_summary",
      "skill",
    ]);
    expect(
      Object.keys(strategyCrustdataMappingManifest.set.fields).sort(),
    ).toEqual([
      "any_company_domain",
      "any_company_industry",
      "any_company_name",
      "any_title",
      "current_company_domain",
      "current_company_industry",
      "current_company_name",
      "current_company_type",
      "current_title",
      "past_company_domain",
      "past_company_industry",
      "past_company_name",
      "past_title",
      "person_city",
      "person_country",
      "person_region",
    ]);
  });

  it("publishes strict accepted full-wire vectors", () => {
    expect(strategyCrustdataGoldenVectors.length).toBeGreaterThanOrEqual(6);
    for (const vector of strategyCrustdataGoldenVectors) {
      expect(strategyCrustdataGoldenVectorSchema.parse(vector)).toEqual(vector);
      expect(
        strategyCrustdataConformanceInputSchema.safeParse(vector.input).success,
      ).toBe(true);
      expect(
        strategyCrustdataWireFilterSchema.safeParse(vector.expected).success,
      ).toBe(true);
    }
  });

  it("mechanically covers every accepted scalar leaf/operator variant", () => {
    const actual = new Set<string>();
    strategyCrustdataGoldenVectors.forEach((vector) => {
      collectFilterVariants(vector.input.filters).forEach((variant) =>
        actual.add(variant),
      );
    });
    const expected = expectedLeafVariantInventory();

    expect(expected.size).toBe(63);
    expect(actual).toEqual(expected);
  });

  it("mechanically covers every required group and hard-constraint shape", () => {
    const filters = strategyCrustdataGoldenVectors.map(
      (vector) => vector.input.filters,
    );
    const sameEmploymentScopes = new Set<string>();
    const visit = (group: StrategyBooleanGroupV1) => {
      group.children.forEach((child) => {
        if ("children" in child) visit(child);
        else if (child.kind === "same_employment") {
          sameEmploymentScopes.add(child.scope);
        }
      });
    };
    filters.forEach(({ root }) => visit(root));

    expect(
      filters.some(
        ({ hardConstraints, root }) =>
          root.kind === "all" &&
          hardConstraints.length === 0 &&
          hasOnlyScalarRootChildren(root),
      ),
    ).toBe(true);
    expect(
      filters.some(
        ({ hardConstraints, root }) =>
          root.kind === "any" &&
          hardConstraints.length === 0 &&
          hasOnlyScalarRootChildren(root),
      ),
    ).toBe(true);
    expect(
      filters.some(({ hardConstraints }) => hardConstraints.length === 1),
    ).toBe(true);
    expect(
      filters.some(({ hardConstraints }) => hardConstraints.length > 1),
    ).toBe(true);
    expect(sameEmploymentScopes).toEqual(new Set(["current", "past", "any"]));
    expect(
      filters.some(({ hardConstraints }) =>
        hardConstraints.some(
          (constraint) => constraint.kind === "same_employment_hard",
        ),
      ),
    ).toBe(true);
    expect(
      filters.some(
        ({ hardConstraints, root }) =>
          root.kind === "any" && hardConstraints.length > 0,
      ),
    ).toBe(true);
  });

  it("covers current/past/any, hard correlation, strict bounds, dates, case, and radii", () => {
    const serialized = JSON.stringify(strategyCrustdataGoldenVectors);
    for (const required of [
      "current_employment",
      "past_employment",
      "any_employment",
      "same_employment_hard",
      '"VP","vp"',
      '"type":"<","value":500',
      "2024-02-29",
      "2023-02-28",
      "geo_distance",
      "geo_exclude",
      "lat_lng",
      "hardLeafIds",
    ] as const) {
      expect(serialized).toContain(required);
    }
  });

  it("publishes strict rejection vectors for unsupported or ambiguous input", () => {
    const rejectedIds = new Set(
      strategyCrustdataRejectedVectors.map(({ id }) => id),
    );
    for (const requiredId of [
      "provider_path_is_not_a_field",
      "unsupported_remote_field",
      "pipe_syntax_rejected",
      "negative_leaf_inside_any",
      "positive_flat_employment_hard_leaf",
      "hard_id_below_any",
      "split_current_scope",
      "cross_history_conjunction",
      "same_scope_split_between_root_and_hard",
      "description_all_words_requires_compatibility_review",
      "description_phrase_requires_compatibility_review",
      "description_exclusion_requires_compatibility_review",
      "invalid_calendar_date",
      "generated_coordinate_needs_source_context",
    ] as const) {
      expect(rejectedIds.has(requiredId)).toBe(true);
    }
    for (const vector of strategyCrustdataRejectedVectors) {
      expect(strategyCrustdataRejectedVectorSchema.parse(vector)).toEqual(
        vector,
      );
      if (vector.expectedReason === "strategy_requires_compatibility_review") {
        expect(
          strategyCrustdataConformanceInputSchema.safeParse(vector.input)
            .success,
        ).toBe(true);
      } else {
        const parsed =
          vector.expectedReason === "ungrounded_generated_coordinates"
            ? strategyCrustdataGeneratedConformanceInputSchema.safeParse(
                vector.input,
              )
            : strategyCrustdataConformanceInputSchema.safeParse(vector.input);
        expect(parsed.success).toBe(false);
      }
    }
  });

  it("requires exact Brain evidence only for generated coordinates", () => {
    const rejected = strategyCrustdataRejectedVectors.find(
      ({ id }) => id === "generated_coordinate_needs_source_context",
    );
    expect(rejected).toBeDefined();
    if (rejected === undefined) return;
    const directInput = {
      asOfDate: rejected.input.asOfDate,
      filters: rejected.input.filters,
    };

    expect(
      strategyCrustdataConformanceInputSchema.safeParse(directInput).success,
    ).toBe(true);
    expect(
      strategyCrustdataGeneratedConformanceInputSchema.safeParse({
        ...directInput,
        generationContext: {
          brainCoordinateEvidence: [
            {
              contentChecksum: "a".repeat(64),
              latitude: 43.6532,
              longitude: -79.3832,
              sourceKey: "location_rule_1",
              sourceKind: "role_brain_item",
            },
          ],
          kind: "brain_generation",
        },
      }).success,
    ).toBe(true);
    expect(
      strategyCrustdataGeneratedConformanceInputSchema.safeParse({
        ...directInput,
        generationContext: {
          brainCoordinateEvidence: [
            {
              contentChecksum: "a".repeat(64),
              latitude: 43.6533,
              longitude: -79.3832,
              sourceKey: "location_rule_1",
              sourceKind: "role_brain_item",
            },
          ],
          kind: "brain_generation",
        },
      }).success,
    ).toBe(false);
  });

  it("rejects attacker-deep wire groups without throwing", () => {
    let nested: unknown = {
      field: "basic_profile.headline",
      type: "(.)",
      value: "seller",
    };
    for (let depth = 0; depth < 2_500; depth += 1) {
      nested = { conditions: [nested], op: "and" };
    }
    const input = { conditions: [nested], op: "and" };

    expect(() =>
      strategyCrustdataWireFilterSchema.safeParse(input),
    ).not.toThrow();
    expect(strategyCrustdataWireFilterSchema.safeParse(input).success).toBe(
      false,
    );
  });

  it("rejects unknown keys in input, vectors, and full wire JSON", () => {
    const vector = strategyCrustdataGoldenVectors[0];
    expect(
      strategyCrustdataConformanceInputSchema.safeParse({
        ...vector.input,
        limit: 100,
      }).success,
    ).toBe(false);
    expect(
      strategyCrustdataGoldenVectorSchema.safeParse({ ...vector, cursor: "x" })
        .success,
    ).toBe(false);
    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        field: "basic_profile.headline",
        type: "(.)",
        value: "seller",
        ignored: true,
      }).success,
    ).toBe(false);
    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        conditions: [
          {
            field: "basic_profile.headline",
            type: "(.)",
            value: "seller",
          },
        ],
        op: "and",
      }).success,
    ).toBe(false);
    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        field: "totally.unsupported",
        type: "not_in",
        value: ["anything"],
      }).success,
    ).toBe(false);
    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        field: "basic_profile.headline",
        type: "not_in",
        value: ["anything"],
      }).success,
    ).toBe(false);
    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        field: "basic_profile.headline",
        type: "(.)",
        value: "seller",
      }).success,
    ).toBe(false);
    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        conditions: [
          {
            field:
              "experience.employment_details.current.company_headcount_latest",
            type: ">",
            value: -1,
          },
        ],
        op: "and",
      }).success,
    ).toBe(false);
    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        conditions: [
          {
            field: "professional_network.location.raw",
            type: "geo_distance",
            value: { distance: 501, location: "Toronto", unit: "km" },
          },
        ],
        op: "and",
      }).success,
    ).toBe(false);
  });

  it("accepts four semantic wire group levels and rejects a fifth", () => {
    const leaf = {
      field: "basic_profile.headline",
      type: "(.)",
      value: "seller",
    } as const;
    const wrap = (condition: unknown) => ({
      conditions: [condition],
      op: "and",
    });
    const depthOne = wrap(leaf);
    const depthTwo = wrap(depthOne);
    const depthThree = wrap(depthTwo);
    const depthFour = wrap(depthThree);

    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        conditions: [depthFour],
        op: "and",
      }).success,
    ).toBe(true);
    expect(
      strategyCrustdataWireFilterSchema.safeParse({
        conditions: [wrap(depthFour)],
        op: "and",
      }).success,
    ).toBe(false);
  });

  it("rejects non-canonical wire literals, set order, domains, dates, and radii", () => {
    const asFullWire = (condition: unknown) => ({
      conditions: [{ conditions: [condition], op: "and" }],
      op: "and",
    });
    for (const condition of [
      {
        field: "basic_profile.headline",
        type: "(.)",
        value: " seller ",
      },
      {
        field: "basic_profile.headline",
        type: "(.)",
        value: "VP|Director",
      },
      {
        field: "basic_profile.location.country",
        type: "in",
        value: ["United States", "Canada"],
      },
      {
        field: "basic_profile.location.country",
        type: "in",
        value: ["Canada", "Canada"],
      },
      {
        field: "experience.employment_details.current.company_website_domain",
        type: "in",
        value: ["Example.test"],
      },
      {
        field: "experience.employment_details.current.start_date",
        type: "=<",
        value: "2024-02-30",
      },
      {
        field: "professional_network.location.raw",
        type: "geo_distance",
        value: {
          distance: 0,
          location: "Toronto, Ontario, Canada",
          unit: "km",
        },
      },
      {
        field: "professional_network.location.raw",
        type: "geo_distance",
        value: { distance: 25, lat_lng: [91, 0], unit: "km" },
      },
    ]) {
      expect(
        strategyCrustdataWireFilterSchema.safeParse(asFullWire(condition))
          .success,
      ).toBe(false);
    }
  });
});

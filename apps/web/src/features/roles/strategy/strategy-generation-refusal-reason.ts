const namedValidationCodes = [
  "strategy_anti_pattern_coverage_invalid",
  "strategy_source_manifest_invalid",
  "strategy_route_query_ungrounded",
  "strategy_company_cohort_ungrounded",
  "strategy_coordinate_evidence_invalid",
  "strategy_mapping_invalid",
  "strategy_generation_envelope_invalid",
  "strategy_generation_scope_invalid",
] as const;

export type NamedStrategyGenerationRefusalCode =
  (typeof namedValidationCodes)[number];

/**
 * The validation codes a refused generation attempt is named by; any other
 * closed code is shown as its identifier.
 */
export function namedStrategyGenerationRefusalCode(
  code: string,
): NamedStrategyGenerationRefusalCode | null {
  return namedValidationCodes.find((known) => known === code) ?? null;
}

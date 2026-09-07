export const roleBrainSections = [
  "must_have",
  "nice_to_have",
  "anti_pattern",
  "target_company",
  "target_background",
  "salary_band",
  "location_rule",
  "seniority",
  "selling_point",
] as const;

export type RoleBrainSection = (typeof roleBrainSections)[number];
export type RoleBrainCoverage = "covered" | "not_covered";

export type RoleBrainGeneratedOutput = Readonly<
  Record<
    RoleBrainSection,
    Readonly<{
      coverage: RoleBrainCoverage;
      items: readonly Readonly<{
        displayText: string;
        evidenceLineNumbers: readonly number[];
      }>[];
    }>
  >
>;

export type GroundedRoleBrainItem = Readonly<{
  displayText: string;
  evidence: readonly Readonly<{
    excerpt: string;
    lineId: string;
    lineNumber: number;
  }>[];
  ordinal: number;
  section: RoleBrainSection;
  stableKey: string;
}>;

export type GroundedRoleBrainDraft = Readonly<{
  coverage: Readonly<Record<RoleBrainSection, RoleBrainCoverage>>;
  items: readonly GroundedRoleBrainItem[];
}>;

export type GroundRoleBrainResult =
  | Readonly<{ ok: true; value: GroundedRoleBrainDraft }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_brain_duplicate_evidence"
          | "role_brain_evidence_out_of_range"
          | "role_brain_missing_evidence"
          | "role_brain_invalid_evidence_line";
        kind: "validation";
      }>;
      ok: false;
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function invalid(
  code: Exclude<GroundRoleBrainResult, { ok: true }>["error"]["code"],
): GroundRoleBrainResult {
  return Object.freeze({
    error: Object.freeze({ code, kind: "validation" as const }),
    ok: false as const,
  });
}

/** Resolve provider line numbers to immutable same-transcript evidence IDs. */
export function groundRoleBrainGeneration(
  output: RoleBrainGeneratedOutput,
  lines: readonly Readonly<{
    id: string;
    lineNumber: number;
    text: string;
  }>[],
): GroundRoleBrainResult {
  const byNumber = new Map<number, (typeof lines)[number]>();
  const lineIds = new Set<string>();
  for (const line of lines) {
    if (
      !canonicalUuidPattern.test(line.id) ||
      lineIds.has(line.id) ||
      !Number.isSafeInteger(line.lineNumber) ||
      line.lineNumber < 1 ||
      line.text.trim() === "" ||
      byNumber.has(line.lineNumber)
    ) {
      return invalid("role_brain_invalid_evidence_line");
    }
    lineIds.add(line.id);
    byNumber.set(line.lineNumber, line);
  }

  const coverage = {} as Record<RoleBrainSection, RoleBrainCoverage>;
  const grounded: GroundedRoleBrainItem[] = [];
  for (const section of roleBrainSections) {
    const sectionOutput = output[section];
    coverage[section] = sectionOutput.coverage;
    for (const [ordinal, item] of sectionOutput.items.entries()) {
      if (item.evidenceLineNumbers.length === 0) {
        return invalid("role_brain_missing_evidence");
      }
      const seen = new Set<number>();
      const evidence: GroundedRoleBrainItem["evidence"][number][] = [];
      for (const lineNumber of item.evidenceLineNumbers) {
        if (seen.has(lineNumber)) {
          return invalid("role_brain_duplicate_evidence");
        }
        seen.add(lineNumber);
        const line = byNumber.get(lineNumber);
        if (line !== undefined) {
          evidence.push(
            Object.freeze({
              excerpt: line.text,
              lineId: line.id,
              lineNumber,
            }),
          );
        }
      }
      grounded.push(
        Object.freeze({
          displayText: item.displayText,
          evidence: Object.freeze(evidence),
          ordinal,
          section,
          stableKey: `${section}:${ordinal + 1}`,
        }),
      );
    }
  }

  for (const item of grounded) {
    const expected = output[item.section].items[item.ordinal]!;
    if (item.evidence.length !== expected.evidenceLineNumbers.length) {
      return invalid("role_brain_evidence_out_of_range");
    }
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      coverage: Object.freeze(coverage),
      items: Object.freeze(grounded),
    }),
  });
}

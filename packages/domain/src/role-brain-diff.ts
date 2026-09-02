import {
  roleBrainSections,
  type RoleBrainSection,
} from "./role-brain-generation.ts";

export type RoleBrainDiffOperation = "add" | "change" | "remove";

export type RoleBrainDiffProviderOutput = Readonly<{
  proposals: readonly Readonly<{
    evidenceLineNumbers: readonly number[];
    operation: RoleBrainDiffOperation;
    proposedDisplayText: string | null;
    section: RoleBrainSection;
    targetOrdinal: number | null;
  }>[];
}>;

export type RoleBrainDiffBaseItem = Readonly<{
  displayText: string;
  ordinal: number;
  section: RoleBrainSection;
  stableKey: string;
}>;

export type GroundedRoleBrainDiffProposal = Readonly<{
  beforeDisplayText: string | null;
  evidence: readonly Readonly<{
    excerpt: string;
    lineId: string;
    lineNumber: number;
  }>[];
  operation: RoleBrainDiffOperation;
  ordinal: number;
  proposedDisplayText: string | null;
  resultStableKey: string;
  section: RoleBrainSection;
  targetStableKey: string | null;
}>;

export type GroundRoleBrainDiffResult =
  | Readonly<{
      ok: true;
      value: readonly GroundedRoleBrainDiffProposal[];
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_brain_diff_duplicate_addition"
          | "role_brain_diff_duplicate_evidence"
          | "role_brain_diff_duplicate_target"
          | "role_brain_diff_evidence_out_of_range"
          | "role_brain_diff_invalid_base"
          | "role_brain_diff_invalid_evidence_line"
          | "role_brain_diff_invalid_operation"
          | "role_brain_diff_noop_change"
          | "role_brain_diff_unknown_target";
        kind: "validation";
      }>;
      ok: false;
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function invalid(
  code: Exclude<GroundRoleBrainDiffResult, { ok: true }>["error"]["code"],
): GroundRoleBrainDiffResult {
  return Object.freeze({
    error: Object.freeze({ code, kind: "validation" as const }),
    ok: false as const,
  });
}

function normalized(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase();
}

/** Resolve provider positions and line numbers to canonical A2 identities. */
export function groundRoleBrainDiff(
  changeSetId: string,
  output: RoleBrainDiffProviderOutput,
  baseItems: readonly RoleBrainDiffBaseItem[],
  lines: readonly Readonly<{
    id: string;
    lineNumber: number;
    text: string;
  }>[],
): GroundRoleBrainDiffResult {
  if (!canonicalUuidPattern.test(changeSetId)) {
    return invalid("role_brain_diff_invalid_base");
  }

  const itemsBySection = new Map<
    RoleBrainSection,
    readonly RoleBrainDiffBaseItem[]
  >();
  const stableKeys = new Set<string>();
  for (const section of roleBrainSections) {
    const items = baseItems
      .filter((item) => item.section === section)
      .sort((left, right) => left.ordinal - right.ordinal);
    const ordinals = new Set<number>();
    for (const item of items) {
      if (
        !Number.isSafeInteger(item.ordinal) ||
        item.ordinal < 0 ||
        item.displayText.trim() === "" ||
        item.stableKey.trim() === "" ||
        ordinals.has(item.ordinal) ||
        stableKeys.has(item.stableKey)
      ) {
        return invalid("role_brain_diff_invalid_base");
      }
      ordinals.add(item.ordinal);
      stableKeys.add(item.stableKey);
    }
    if (items.length > 50) return invalid("role_brain_diff_invalid_base");
    itemsBySection.set(section, Object.freeze(items));
  }
  if (baseItems.length !== stableKeys.size) {
    return invalid("role_brain_diff_invalid_base");
  }

  const linesByNumber = new Map<number, (typeof lines)[number]>();
  for (const line of lines) {
    if (
      !canonicalUuidPattern.test(line.id) ||
      !Number.isSafeInteger(line.lineNumber) ||
      line.lineNumber < 1 ||
      line.text.trim() === "" ||
      linesByNumber.has(line.lineNumber)
    ) {
      return invalid("role_brain_diff_invalid_evidence_line");
    }
    linesByNumber.set(line.lineNumber, line);
  }

  const targets = new Set<string>();
  const additions = new Set<string>();
  const grounded: GroundedRoleBrainDiffProposal[] = [];
  for (const [index, proposal] of output.proposals.entries()) {
    const sectionItems = itemsBySection.get(proposal.section);
    if (sectionItems === undefined) {
      return invalid("role_brain_diff_invalid_operation");
    }
    const target =
      proposal.targetOrdinal === null
        ? null
        : (sectionItems[proposal.targetOrdinal - 1] ?? null);
    if (proposal.operation === "add") {
      if (
        proposal.targetOrdinal !== null ||
        proposal.proposedDisplayText === null
      ) {
        return invalid("role_brain_diff_invalid_operation");
      }
      const addition = `${proposal.section}:${normalized(
        proposal.proposedDisplayText,
      )}`;
      if (
        additions.has(addition) ||
        sectionItems.some(
          (item) =>
            normalized(item.displayText) ===
            normalized(proposal.proposedDisplayText!),
        )
      ) {
        return invalid("role_brain_diff_duplicate_addition");
      }
      additions.add(addition);
    } else {
      if (proposal.targetOrdinal === null || target === null) {
        return invalid("role_brain_diff_unknown_target");
      }
      if (targets.has(target.stableKey)) {
        return invalid("role_brain_diff_duplicate_target");
      }
      targets.add(target.stableKey);
      if (
        proposal.operation === "change" &&
        (proposal.proposedDisplayText === null ||
          normalized(proposal.proposedDisplayText) ===
            normalized(target.displayText))
      ) {
        return invalid("role_brain_diff_noop_change");
      }
      if (
        proposal.operation === "remove" &&
        proposal.proposedDisplayText !== null
      ) {
        return invalid("role_brain_diff_invalid_operation");
      }
    }

    const evidence: GroundedRoleBrainDiffProposal["evidence"][number][] = [];
    const evidenceNumbers = new Set<number>();
    for (const lineNumber of proposal.evidenceLineNumbers) {
      if (evidenceNumbers.has(lineNumber)) {
        return invalid("role_brain_diff_duplicate_evidence");
      }
      evidenceNumbers.add(lineNumber);
      const line = linesByNumber.get(lineNumber);
      if (line === undefined) {
        return invalid("role_brain_diff_evidence_out_of_range");
      }
      evidence.push(
        Object.freeze({
          excerpt: line.text,
          lineId: line.id,
          lineNumber,
        }),
      );
    }
    if (evidence.length === 0) {
      return invalid("role_brain_diff_evidence_out_of_range");
    }
    grounded.push(
      Object.freeze({
        beforeDisplayText: target?.displayText ?? null,
        evidence: Object.freeze(evidence),
        operation: proposal.operation,
        ordinal: index,
        proposedDisplayText: proposal.proposedDisplayText,
        resultStableKey:
          target?.stableKey ??
          `${proposal.section}:weekly:${changeSetId}:${index + 1}`,
        section: proposal.section,
        targetStableKey: target?.stableKey ?? null,
      }),
    );
  }
  return Object.freeze({ ok: true, value: Object.freeze(grounded) });
}

export type RoleBrainDiffDecision = "accepted" | "pending" | "rejected";

/** Pure decision transition used before the protected optimistic command. */
export function decideRoleBrainDiffProposal(
  current: RoleBrainDiffDecision,
  requested: Exclude<RoleBrainDiffDecision, "pending">,
): "applied" | "conflict" | "replayed" {
  if (current === "pending") return "applied";
  return current === requested ? "replayed" : "conflict";
}

/** Project accepted operations for deterministic tests and apply previews. */
export function applyAcceptedRoleBrainDiff(
  baseItems: readonly RoleBrainDiffBaseItem[],
  proposals: readonly Readonly<
    GroundedRoleBrainDiffProposal & {
      decision: RoleBrainDiffDecision;
    }
  >[],
): readonly RoleBrainDiffBaseItem[] {
  const accepted = proposals.filter(
    (proposal) => proposal.decision === "accepted",
  );
  const byTarget = new Map(
    accepted
      .filter((proposal) => proposal.targetStableKey !== null)
      .map((proposal) => [proposal.targetStableKey!, proposal]),
  );
  const projected = baseItems.flatMap((item) => {
    const proposal = byTarget.get(item.stableKey);
    if (proposal?.operation === "remove") return [];
    return [
      Object.freeze({
        ...item,
        displayText: proposal?.proposedDisplayText ?? item.displayText,
      }),
    ];
  });
  for (const proposal of accepted) {
    if (proposal.operation === "add") {
      projected.push(
        Object.freeze({
          displayText: proposal.proposedDisplayText!,
          ordinal: projected.filter((item) => item.section === proposal.section)
            .length,
          section: proposal.section,
          stableKey: proposal.resultStableKey,
        }),
      );
    }
  }
  return Object.freeze(
    roleBrainSections.flatMap((section) =>
      projected
        .filter((item) => item.section === section)
        .map((item, ordinal) => Object.freeze({ ...item, ordinal })),
    ),
  );
}

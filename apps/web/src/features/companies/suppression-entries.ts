import {
  evaluateManualSuppressionIntent,
  isSuppressionReason,
  normalizeSuppressionIdentifier,
  reconcileSuppressionAdd,
  suppressionIdentifierKinds,
  type CompanySuppressionRecord,
  type ManualSuppressionError,
  type NormalizedSuppressionIdentifier,
  type SuppressionIdentifierKind,
  type SuppressionReason,
} from "@provena/domain";
import { z } from "zod";

/**
 * The Company page's suppression list (screens `2k` bottom and `2y`).
 *
 * The form is an untrusted boundary, so it is parsed with a runtime schema
 * before anything looks at it, and the values are then handed to the domain,
 * which owns what "the same person" means. This module holds only the
 * projection the card renders and the search over it.
 */

const maximumFieldLength = 2_048;

const suppressionFormSchema = z
  .object({
    displayName: z.string().max(maximumFieldLength),
    email: z.string().max(maximumFieldLength),
    linkedInUrl: z.string().max(maximumFieldLength),
    reasonNote: z.string().max(maximumFieldLength),
  })
  .strict();

export type SuppressionFormFields = keyof z.infer<typeof suppressionFormSchema>;

export type SuppressionEntry = Readonly<{
  displayName: string;
  identifiers: readonly NormalizedSuppressionIdentifier[];
  reason: SuppressionReason;
  suppressionId: string;
}>;

export type SuppressionSubmission =
  | Readonly<{
      entries: readonly SuppressionEntry[];
      ok: true;
      outcome:
        "already_suppressed" | "created" | "identifiers_added" | "reactivated";
    }>
  | Readonly<{ error: ManualSuppressionError; ok: false }>;

/**
 * Which field an error belongs to, so the dialog can mark the input the CPL
 * has to fix instead of only showing a message at the bottom.
 */
export function suppressionErrorField(
  error: ManualSuppressionError,
): SuppressionFormFields {
  switch (error.code) {
    case "invalid_suppression_email":
      return "email";
    case "invalid_suppression_linkedin_url":
      return "linkedInUrl";
    case "invalid_suppression_name":
      return "displayName";
    case "invalid_suppression_note":
      return "reasonNote";
    case "suppression_identifier_required":
    case "suppression_subject_required":
      return "email";
  }
}

function toRecord(
  companyId: string,
  entry: SuppressionEntry,
): CompanySuppressionRecord {
  return Object.freeze({
    companyId,
    identifiers: entry.identifiers.map((identifier) =>
      Object.freeze({
        kind: identifier.kind,
        normalizedValue: identifier.normalizedValue,
      }),
    ),
    isActive: true,
    personId: null,
    suppressionId: entry.suppressionId,
  });
}

/**
 * Add one person to a Company's list (V1-OUT-25). The reconciliation is the
 * domain's, so a repeat add resolves against the same unique key the database
 * enforces and never surfaces as an error to the CPL.
 */
export function submitSuppressionEntry(
  companyId: string,
  entries: readonly SuppressionEntry[],
  form: unknown,
  nextSuppressionId: () => string,
): SuppressionSubmission {
  const parsed = suppressionFormSchema.safeParse(form);
  if (!parsed.success) {
    return Object.freeze({
      error: Object.freeze({
        code: "invalid_suppression_name",
        kind: "validation",
      } as const satisfies ManualSuppressionError),
      ok: false,
    });
  }

  const evaluated = evaluateManualSuppressionIntent(parsed.data);
  if (!evaluated.ok) {
    return Object.freeze({ error: evaluated.error, ok: false });
  }

  const plan = reconcileSuppressionAdd(
    companyId,
    entries.map((entry) => toRecord(companyId, entry)),
    evaluated.value.identifiers,
  );

  if (plan.targetSuppressionId === null) {
    return Object.freeze({
      entries: Object.freeze([
        Object.freeze({
          displayName: evaluated.value.displayName,
          identifiers: plan.attachIdentifiers,
          reason: "manual" as const,
          suppressionId: nextSuppressionId(),
        }),
        ...entries,
      ]),
      ok: true,
      outcome: plan.outcome,
    });
  }

  const targetId = plan.targetSuppressionId;
  return Object.freeze({
    entries: Object.freeze(
      entries.map((entry) =>
        entry.suppressionId === targetId
          ? Object.freeze({
              ...entry,
              identifiers: Object.freeze([
                ...entry.identifiers,
                ...plan.attachIdentifiers,
              ]),
            })
          : entry,
      ),
    ),
    ok: true,
    outcome: plan.outcome,
  });
}

/**
 * Build one list entry from declared values. Returns null when an identifier
 * does not normalize, so a bad fixture is caught by its test rather than
 * rendering an entry that would never match anything. Every value passed here
 * must be synthetic.
 */
export function buildSuppressionEntry(
  entry: Readonly<{
    displayName: string;
    identifiers: readonly Readonly<{
      kind: SuppressionIdentifierKind;
      value: string;
    }>[];
    reason: SuppressionReason;
    suppressionId: string;
  }>,
): SuppressionEntry | null {
  const identifiers: NormalizedSuppressionIdentifier[] = [];
  for (const identifier of entry.identifiers) {
    const normalized = normalizeSuppressionIdentifier(
      identifier.kind,
      identifier.value,
    );
    if (!normalized.ok) return null;
    identifiers.push(normalized.value);
  }
  if (identifiers.length === 0) return null;

  return Object.freeze({
    displayName: entry.displayName,
    identifiers: Object.freeze(identifiers),
    reason: entry.reason,
    suppressionId: entry.suppressionId,
  });
}

/**
 * Search the list (screen `2k`). Matching runs over the normalized value too,
 * so searching for an address in any of the forms it is written in finds the
 * entry that blocks it.
 */
export function searchSuppressionEntries(
  entries: readonly SuppressionEntry[],
  query: string,
): readonly SuppressionEntry[] {
  const needle = query.normalize("NFKC").trim().toLowerCase();
  if (needle === "") return entries;

  return entries.filter((entry) =>
    [
      entry.displayName,
      ...entry.identifiers.flatMap((identifier) => [
        identifier.rawValue,
        identifier.normalizedValue,
      ]),
    ].some((value) => value.normalize("NFKC").toLowerCase().includes(needle)),
  );
}

/**
 * Project the stored list onto what the card renders.
 *
 * The stored row carries the normalized value only, which is also the value the
 * checks compare, so it stands in for the raw one here: showing a CPL what the
 * list actually matches on is more useful than showing what somebody typed.
 */
export function toSuppressionEntries(
  stored: readonly Readonly<{
    displayName: string | null;
    identifiers: readonly Readonly<{ kind: string; normalizedValue: string }>[];
    reason: string;
    suppressionId: string;
  }>[],
): readonly SuppressionEntry[] {
  return Object.freeze(
    stored.flatMap((entry) => {
      if (!isSuppressionReason(entry.reason)) return [];
      const identifiers = entry.identifiers.flatMap((identifier) =>
        suppressionIdentifierKinds.includes(
          identifier.kind as SuppressionIdentifierKind,
        )
          ? [
              Object.freeze({
                kind: identifier.kind as SuppressionIdentifierKind,
                normalizedValue: identifier.normalizedValue,
                rawValue: identifier.normalizedValue,
              }),
            ]
          : [],
      );
      if (identifiers.length === 0) return [];

      return [
        Object.freeze({
          displayName: entry.displayName ?? identifiers[0]!.normalizedValue,
          identifiers: Object.freeze(identifiers),
          reason: entry.reason,
          suppressionId: entry.suppressionId,
        }),
      ];
    }),
  );
}

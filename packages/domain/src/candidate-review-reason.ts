export const candidateReviewStandardReasonCodes = Object.freeze([
  "too_senior",
  "too_junior",
  "wrong_industry",
  "tenure_too_long",
  "already_done_exact_role",
] as const);

export type CandidateReviewStandardReasonCode =
  (typeof candidateReviewStandardReasonCodes)[number];

export const candidateReviewReasonTextMaxLength = 2_000;
export const candidateReviewReasonCatalogVersion = 1 as const;

export type CandidateReviewRejectionReasonInput =
  | Readonly<{
      kind: "standard";
      code: string;
      catalogVersion: number;
      note: string | null;
    }>
  | Readonly<{
      kind: "brain";
      itemId: string;
      versionId: string;
      note: string | null;
    }>
  | Readonly<{
      kind: "custom";
      text: string;
    }>;

export type CandidateReviewRejectionReason =
  | Readonly<{
      kind: "standard";
      code: CandidateReviewStandardReasonCode;
      catalogVersion: typeof candidateReviewReasonCatalogVersion;
      note: string | null;
    }>
  | Readonly<{
      kind: "brain";
      itemId: string;
      versionId: string;
      note: string | null;
    }>
  | Readonly<{
      kind: "custom";
      text: string;
    }>;

export type CandidateReviewRejectionReasonResult =
  | Readonly<{ ok: true; value: CandidateReviewRejectionReason }>
  | Readonly<{
      ok: false;
      code:
        | "reason_required"
        | "unknown_standard"
        | "invalid_brain_source"
        | "text_too_long";
    }>;

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const blank = (value: string) => value.replace(/\p{White_Space}/gu, "") === "";
const normalizeText = (value: string | null) => {
  if (value === null) return null;
  const normalized = value.trim();
  return blank(normalized) ? null : normalized;
};

export function validateCandidateReviewRejectionReason(
  input: CandidateReviewRejectionReasonInput,
): CandidateReviewRejectionReasonResult {
  if (input.kind === "custom") {
    if (typeof input.text !== "string")
      return Object.freeze({ ok: false, code: "reason_required" });
    const text = normalizeText(input.text);
    if (text === null)
      return Object.freeze({ ok: false, code: "reason_required" });
    if (Array.from(text).length > candidateReviewReasonTextMaxLength)
      return Object.freeze({ ok: false, code: "text_too_long" });
    return Object.freeze({
      ok: true,
      value: Object.freeze({ kind: "custom", text }),
    });
  }

  if (input.kind !== "standard" && input.kind !== "brain")
    return Object.freeze({ ok: false, code: "invalid_brain_source" });
  if (input.note !== null && typeof input.note !== "string")
    return Object.freeze({ ok: false, code: "reason_required" });

  const note = normalizeText(input.note);
  if (
    note !== null &&
    Array.from(note).length > candidateReviewReasonTextMaxLength
  )
    return Object.freeze({ ok: false, code: "text_too_long" });

  if (input.kind === "standard") {
    if (
      typeof input.code !== "string" ||
      typeof input.catalogVersion !== "number" ||
      input.catalogVersion !== candidateReviewReasonCatalogVersion ||
      !new Set<string>(candidateReviewStandardReasonCodes).has(input.code)
    )
      return Object.freeze({ ok: false, code: "unknown_standard" });
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        kind: "standard",
        code: input.code as CandidateReviewStandardReasonCode,
        catalogVersion: candidateReviewReasonCatalogVersion,
        note,
      }),
    });
  }

  if (
    typeof input.itemId !== "string" ||
    typeof input.versionId !== "string" ||
    !uuid.test(input.itemId) ||
    !uuid.test(input.versionId)
  )
    return Object.freeze({ ok: false, code: "invalid_brain_source" });
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      kind: "brain",
      itemId: input.itemId,
      versionId: input.versionId,
      note,
    }),
  });
}

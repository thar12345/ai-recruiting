export const candidateReviewStandardReasonCodes = Object.freeze([
  "too_senior",
  "too_junior",
  "wrong_industry",
  "tenure_too_long",
  "already_done_exact_role",
] as const);

export type CandidateReviewStandardReasonCode =
  (typeof candidateReviewStandardReasonCodes)[number];

/** The English the rejection door snapshots as `sourceText` for each standard
 * code; see `candidateReviewApprovalReasonLabels` for the approval side. */
export const candidateReviewStandardReasonLabels = Object.freeze({
  too_senior: "Too senior",
  too_junior: "Too junior",
  wrong_industry: "Wrong industry",
  tenure_too_long: "Tenure too long",
  already_done_exact_role: "Already done this exact role",
} as const satisfies Record<CandidateReviewStandardReasonCode, string>);

export const candidateReviewApprovalReasonCodes = Object.freeze([
  "strong_trajectory",
  "target_company_match",
  "exact_skill_match",
  "brain_must_have_met",
  "near_miss_worth_a_look",
  "other",
] as const);

export type CandidateReviewApprovalReasonCode =
  (typeof candidateReviewApprovalReasonCodes)[number];

/** The English the approval door snapshots as `sourceText` for each code.
 * `private.approve_reviewed_candidate_unchecked` holds the same literals; the
 * catalogue test in `test/` fails when either side drifts. */
export const candidateReviewApprovalReasonLabels = Object.freeze({
  strong_trajectory: "Strong trajectory",
  target_company_match: "Target company match",
  exact_skill_match: "Exact skill match",
  brain_must_have_met: "Role Brain must-have met",
  near_miss_worth_a_look: "Near miss worth a look",
  other: "Other",
} as const satisfies Record<CandidateReviewApprovalReasonCode, string>);

export const candidateReviewApprovalMaximumCodes = 3;

/** Codes whose meaning is only in the note, so the note is mandatory. */
export const candidateReviewApprovalNoteRequiredCodes = Object.freeze([
  "other",
] as const satisfies readonly CandidateReviewApprovalReasonCode[]);

export const candidateReviewReasonTextMaxLength = 2_000;

/** Version 2 of the reason catalogue adds the approval codes above and keeps
 * the rejection standards. An approval records this version. */
export const candidateReviewReasonCatalogVersion = 2 as const;

/** The version the rejection door and the review facets still speak for the
 * standard rejection codes. Their list did not change in catalogue version 2,
 * and a web build from before it validates exactly this number. */
export const candidateReviewRejectionStandardsVersion = 1 as const;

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
      catalogVersion: typeof candidateReviewRejectionStandardsVersion;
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

export type CandidateReviewApprovalReasonInput = Readonly<{
  /** In the order the Member picked them. */
  codes: readonly string[];
  catalogVersion: number;
  note: string | null;
}>;

export type CandidateReviewApprovalReason = Readonly<{
  codes: readonly [
    CandidateReviewApprovalReasonCode,
    ...CandidateReviewApprovalReasonCode[],
  ];
  catalogVersion: typeof candidateReviewReasonCatalogVersion;
  note: string | null;
}>;

export type CandidateReviewApprovalReasonResult =
  | Readonly<{ ok: true; value: CandidateReviewApprovalReason }>
  | Readonly<{
      ok: false;
      code:
        | "reason_required"
        | "unknown_code"
        | "duplicate_code"
        | "too_many_codes"
        | "note_required"
        | "text_too_long";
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

/** What joins the labels of a rejection's picks into the snapshot's
 * `sourceText` and the state event's reason. `private.reject_reviewed_candidate`
 * holds the same literal; the catalogue test in `test/` fails when either side
 * drifts. */
export const candidateReviewRejectionReasonSeparator = "; " as const;

/** One reason a Member picked when rejecting: a review standard or an
 * anti-pattern of the current approved Role Brain. */
export type CandidateReviewRejectionPickInput =
  | Readonly<{ kind: "standard"; code: string; catalogVersion: number }>
  | Readonly<{ kind: "brain"; itemId: string; versionId: string }>;

export type CandidateReviewRejectionPick =
  | Readonly<{
      kind: "standard";
      code: CandidateReviewStandardReasonCode;
      catalogVersion: typeof candidateReviewRejectionStandardsVersion;
    }>
  | Readonly<{ kind: "brain"; itemId: string; versionId: string }>;

export type CandidateReviewRejectionReasonsInput = Readonly<{
  /** In the order the Member picked them, from either source. */
  reasons: readonly CandidateReviewRejectionPickInput[];
  /** The note on the picks, or the custom reason when nothing is picked. */
  text: string | null;
}>;

/** A rejection is a custom reason, or one or more distinct picks in pick order
 * with an optional note. The first pick is the one stored as the feedback
 * event's `reason_code`. */
export type CandidateReviewRejectionReasons =
  | Readonly<{ kind: "custom"; text: string }>
  | Readonly<{
      kind: "picked";
      reasons: readonly [
        CandidateReviewRejectionPick,
        ...CandidateReviewRejectionPick[],
      ];
      note: string | null;
    }>;

export type CandidateReviewRejectionReasonsResult =
  | Readonly<{ ok: true; value: CandidateReviewRejectionReasons }>
  | Readonly<{
      ok: false;
      code:
        | "reason_required"
        | "unknown_standard"
        | "invalid_brain_source"
        | "duplicate_reason"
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
      input.catalogVersion !== candidateReviewRejectionStandardsVersion ||
      !new Set<string>(candidateReviewStandardReasonCodes).has(input.code)
    )
      return Object.freeze({ ok: false, code: "unknown_standard" });
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        kind: "standard",
        code: input.code as CandidateReviewStandardReasonCode,
        catalogVersion: candidateReviewRejectionStandardsVersion,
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

/**
 * A rejection names any number of reasons, each a catalogue version 1 standard
 * or an anti-pattern of the current Role Brain, in any mix, each once, in the
 * Member's pick order, with an optional note. With no pick, non-blank text is a
 * custom reason. There is no count limit: the picks are distinct, so they are
 * bounded by the options there are. The Role Brain items must all be pinned to
 * one version, the current one. Whether the version is current, and whether
 * each item is one of its anti-patterns, is the database's check. The same
 * rules are in `private.reject_reviewed_candidate`.
 */
export function validateCandidateReviewRejectionReasons(
  input: CandidateReviewRejectionReasonsInput,
): CandidateReviewRejectionReasonsResult {
  if (
    !Array.isArray(input.reasons) ||
    (input.text !== null && typeof input.text !== "string")
  )
    return Object.freeze({ ok: false, code: "reason_required" });
  const text = normalizeText(input.text);
  if (
    text !== null &&
    Array.from(text).length > candidateReviewReasonTextMaxLength
  )
    return Object.freeze({ ok: false, code: "text_too_long" });
  if (input.reasons.length === 0) {
    if (text === null)
      return Object.freeze({ ok: false, code: "reason_required" });
    return Object.freeze({
      ok: true,
      value: Object.freeze({ kind: "custom", text }),
    });
  }

  const standards = new Set<string>(candidateReviewStandardReasonCodes);
  const seenCodes = new Set<string>();
  const seenItems = new Set<string>();
  let brainVersionId: string | null = null;
  const picks: CandidateReviewRejectionPick[] = [];
  for (const pick of input.reasons) {
    if (pick.kind === "standard") {
      if (
        typeof pick.code !== "string" ||
        typeof pick.catalogVersion !== "number" ||
        pick.catalogVersion !== candidateReviewRejectionStandardsVersion ||
        !standards.has(pick.code)
      )
        return Object.freeze({ ok: false, code: "unknown_standard" });
      if (seenCodes.has(pick.code))
        return Object.freeze({ ok: false, code: "duplicate_reason" });
      seenCodes.add(pick.code);
      picks.push(
        Object.freeze({
          kind: "standard",
          code: pick.code as CandidateReviewStandardReasonCode,
          catalogVersion: candidateReviewRejectionStandardsVersion,
        }),
      );
      continue;
    }
    if (
      pick.kind !== "brain" ||
      typeof pick.itemId !== "string" ||
      typeof pick.versionId !== "string" ||
      !uuid.test(pick.itemId) ||
      !uuid.test(pick.versionId)
    )
      return Object.freeze({ ok: false, code: "invalid_brain_source" });
    const versionId = pick.versionId.toLowerCase();
    if (brainVersionId !== null && brainVersionId !== versionId)
      return Object.freeze({ ok: false, code: "invalid_brain_source" });
    brainVersionId = versionId;
    const itemId = pick.itemId.toLowerCase();
    if (seenItems.has(itemId))
      return Object.freeze({ ok: false, code: "duplicate_reason" });
    seenItems.add(itemId);
    picks.push(
      Object.freeze({
        kind: "brain",
        itemId: pick.itemId,
        versionId: pick.versionId,
      }),
    );
  }
  const [first, ...rest] = picks;
  if (first === undefined)
    return Object.freeze({ ok: false, code: "reason_required" });
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      kind: "picked",
      reasons: Object.freeze([first, ...rest]) as readonly [
        CandidateReviewRejectionPick,
        ...CandidateReviewRejectionPick[],
      ],
      note: text,
    }),
  });
}

/**
 * An approval needs at least one tag from the current catalogue, at most
 * `candidateReviewApprovalMaximumCodes`, each once; "Other" needs a note. The
 * order is the Member's pick order and the first code is the one stored as the
 * feedback event's `reason_code`. The same rules, in the same order, are in
 * `private.approve_reviewed_candidate_unchecked`.
 */
export function validateCandidateReviewApprovalReason(
  input: CandidateReviewApprovalReasonInput,
): CandidateReviewApprovalReasonResult {
  if (input.note !== null && typeof input.note !== "string")
    return Object.freeze({ ok: false, code: "reason_required" });
  const note = normalizeText(input.note);
  if (
    note !== null &&
    Array.from(note).length > candidateReviewReasonTextMaxLength
  )
    return Object.freeze({ ok: false, code: "text_too_long" });
  if (!Array.isArray(input.codes) || input.codes.length === 0)
    return Object.freeze({ ok: false, code: "reason_required" });
  if (
    typeof input.catalogVersion !== "number" ||
    input.catalogVersion !== candidateReviewReasonCatalogVersion
  )
    return Object.freeze({ ok: false, code: "unknown_code" });
  const known = new Set<string>(candidateReviewApprovalReasonCodes);
  const picked = input.codes.filter(
    (code): code is CandidateReviewApprovalReasonCode => known.has(code),
  );
  const [first, ...rest] = picked;
  if (first === undefined || picked.length !== input.codes.length)
    return Object.freeze({ ok: false, code: "unknown_code" });
  if (new Set(input.codes).size !== input.codes.length)
    return Object.freeze({ ok: false, code: "duplicate_code" });
  if (input.codes.length > candidateReviewApprovalMaximumCodes)
    return Object.freeze({ ok: false, code: "too_many_codes" });
  const codes: CandidateReviewApprovalReason["codes"] = Object.freeze([
    first,
    ...rest,
  ]);
  if (
    note === null &&
    codes.some((code) =>
      (candidateReviewApprovalNoteRequiredCodes as readonly string[]).includes(
        code,
      ),
    )
  )
    return Object.freeze({ ok: false, code: "note_required" });
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      codes,
      catalogVersion: candidateReviewReasonCatalogVersion,
      note,
    }),
  });
}

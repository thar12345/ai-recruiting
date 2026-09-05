/**
 * What a CPL says was wrong with the copy, before an agent rewrites it.
 *
 * PRD V1-OUT-39 and `screens.md` SC24. The chip vocabulary is closed and lives
 * here because three places have to agree about it and cannot be allowed to
 * drift: the form that offers the chips, the command that stores one, and the
 * database's own allow-list inside `request_campaign_copy_draft`.
 *
 * The normaliser is the whole rule. Blank is absent — a complaint box holding
 * nothing but spaces is not a reason — and a redraft with neither a chip nor
 * free text is refused before any provider is reached. What the CPL wants
 * instead is welcome and is deliberately not a reason on its own: "make it
 * shorter" says nothing about what was wrong with what is there, and the
 * stored feedback is meant to be readable later by somebody who cannot see the
 * copy it was written about.
 */

export const campaignRedraftComplaints = [
  "inaccurate",
  "too_generic",
  "too_long",
  "weak_subject",
  "wrong_emphasis",
  "wrong_tone",
] as const;

export type CampaignRedraftComplaint =
  (typeof campaignRedraftComplaints)[number];

/** The same bound the command's input guard applies, stated once. */
export const campaignRedraftTextMaximumCharacters = 2_000;

export type CampaignRedraftFeedback = Readonly<{
  complaints: readonly CampaignRedraftComplaint[];
  /** What was wrong, in the CPL's words. Null when only chips were picked. */
  note: string | null;
  /** What they want instead. Never a reason on its own. */
  wanted: string | null;
}>;

export type CampaignRedraftFeedbackRefusal =
  /** Neither a chip nor free text: nothing says what was wrong. */
  | Readonly<{ code: "reason_missing" }>
  | Readonly<{ code: "complaint_unknown"; complaint: string }>
  | Readonly<{ code: "complaint_repeated"; complaint: string }>
  | Readonly<{
      characterCount: number;
      code: "text_too_long";
      field: "note" | "wanted";
      maximumCharacters: number;
    }>;

export type CampaignRedraftFeedbackResult =
  | Readonly<{ feedback: CampaignRedraftFeedback; ok: true }>
  | Readonly<{ ok: false; refusal: CampaignRedraftFeedbackRefusal }>;

export type CampaignRedraftFeedbackInput = Readonly<{
  complaints: readonly string[];
  note: string | null;
  wanted: string | null;
}>;

function blankIsAbsent(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function isComplaint(value: string): value is CampaignRedraftComplaint {
  return (campaignRedraftComplaints as readonly string[]).includes(value);
}

export function normalizeCampaignRedraftFeedback(
  input: CampaignRedraftFeedbackInput,
): CampaignRedraftFeedbackResult {
  const complaints: CampaignRedraftComplaint[] = [];
  for (const complaint of input.complaints) {
    if (!isComplaint(complaint)) {
      return Object.freeze({
        ok: false,
        refusal: Object.freeze({
          code: "complaint_unknown" as const,
          complaint,
        }),
      });
    }
    if (complaints.includes(complaint)) {
      return Object.freeze({
        ok: false,
        refusal: Object.freeze({
          code: "complaint_repeated" as const,
          complaint,
        }),
      });
    }
    complaints.push(complaint);
  }

  const note = blankIsAbsent(input.note);
  const wanted = blankIsAbsent(input.wanted);
  for (const [field, value] of [
    ["note", note],
    ["wanted", wanted],
  ] as const) {
    if (value !== null && value.length > campaignRedraftTextMaximumCharacters) {
      return Object.freeze({
        ok: false,
        refusal: Object.freeze({
          characterCount: value.length,
          code: "text_too_long" as const,
          field,
          maximumCharacters: campaignRedraftTextMaximumCharacters,
        }),
      });
    }
  }

  if (complaints.length === 0 && note === null) {
    return Object.freeze({
      ok: false,
      refusal: Object.freeze({ code: "reason_missing" as const }),
    });
  }

  return Object.freeze({
    feedback: Object.freeze({
      complaints: Object.freeze(complaints),
      note,
      wanted,
    }),
    ok: true,
  });
}

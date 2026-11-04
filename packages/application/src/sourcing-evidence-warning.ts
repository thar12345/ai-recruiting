/**
 * A content-free warning from the part of a run that is allowed to fail
 * quietly: the judge's evidence. A company description is a convenience for the
 * judge, so a scan page or a judgement batch that cannot read or fetch one goes
 * on without it. That must still leave a trace an operator can count, and the
 * trace holds a closed code and identifiers only: never a message, a company
 * name, a profile or anything a provider sent.
 */
export type SourcingEvidenceWarning = Readonly<{
  code: "exa_description_pass_failed" | "judge_description_cache_unreadable";
  /** The scan or evaluation job the warning belongs to. */
  jobId: string;
  /** How many paid lookups the failed pass had already made, when it fetches
   * any; null for a pass that only reads the cache. */
  lookupsMade: number | null;
}>;

export type SourcingEvidenceWarningSink = (
  warning: SourcingEvidenceWarning,
) => void;

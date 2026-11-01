import type {
  CandidateReviewProfile,
  SourcingLabelQueueOutcome,
} from "@provena/application";

/**
 * PRO-351. What the Calibration card on the Sourcing tab draws. A sample is the
 * saved profile and the criteria to judge it against, and nothing else: the
 * band, the rank, the checklist evidence and the judge's verdicts never reach
 * this view, so a label cannot be biased by what the pipeline decided.
 */

export type SourcingCalibrationCriterionView = Readonly<{
  strategyCriterionId: string;
  text: string;
}>;

export type SourcingCalibrationSampleView = Readonly<{
  sampleId: string;
  strategyVersionId: string;
  runNumber: number;
  fullName: string;
  headline: string | null;
  linkedinUrl: string | null;
  /** Null when the saved profile cannot be read. The sample is then shown
   * without a way to label it. */
  profile: CandidateReviewProfile | null;
  criteria: readonly SourcingCalibrationCriterionView[];
}>;

export type SourcingCalibrationView = Readonly<{
  labellable: boolean;
  roleActive: boolean;
  roleBrainApproved: boolean;
  sampleCount: number;
  labelledByYouCount: number;
  remainingCount: number;
  expiredCount: number;
  samples: readonly SourcingCalibrationSampleView[];
}>;

/**
 * The cards the Calibration region shows in place of a sample list. `none`
 * means the list is drawn. Suppressed people and redacted profiles fall under
 * `unavailable`: the card never says why a person is withheld.
 */
export type SourcingCalibrationEmptyState =
  "none" | "not_labellable" | "no_samples" | "all_labelled" | "unavailable";

export function toSourcingCalibrationView(
  outcome: Extract<SourcingLabelQueueOutcome, { outcome: "loaded" }>,
): SourcingCalibrationView {
  return Object.freeze({
    expiredCount: outcome.queue.expiredCount,
    labellable: outcome.queue.labellable,
    labelledByYouCount: outcome.queue.labelledByYouCount,
    remainingCount: outcome.queue.remainingCount,
    roleActive: outcome.queue.roleActive,
    roleBrainApproved: outcome.queue.roleBrainApproved,
    sampleCount: outcome.queue.sampleCount,
    samples: Object.freeze(
      outcome.samples.map((sample) =>
        Object.freeze({
          criteria: Object.freeze(
            sample.criteria.map((criterion) =>
              Object.freeze({
                strategyCriterionId: criterion.strategyCriterionId,
                text: criterion.text,
              }),
            ),
          ),
          fullName: sample.fullName,
          headline: sample.headline,
          linkedinUrl: sample.linkedinUrl,
          profile:
            sample.profile.status === "loaded" ? sample.profile.profile : null,
          runNumber: sample.runNumber,
          sampleId: sample.sampleId,
          strategyVersionId: sample.strategyVersionId,
        }),
      ),
    ),
  });
}

export function sourcingCalibrationEmptyState(
  view: SourcingCalibrationView,
): SourcingCalibrationEmptyState {
  if (!view.labellable) return "not_labellable";
  if (view.samples.length > 0) return "none";
  if (view.sampleCount === 0) return "no_samples";
  if (view.labelledByYouCount > 0 && view.remainingCount === 0) {
    return "all_labelled";
  }
  return "unavailable";
}

/**
 * How many of the Member's labels given since the page was read still count
 * against it. The door's `remainingCount` and `labelledByYouCount` already
 * include every label stored before the read, so a label given since counts
 * only while its sample is still in `samples`: a refreshed page no longer lists
 * it and has already counted it.
 */
export function calibrationGivenSinceRead(
  view: Pick<SourcingCalibrationView, "samples">,
  labelled: readonly string[],
): number {
  const listed = new Set(view.samples.map((sample) => sample.sampleId));
  return labelled.filter((sampleId) => listed.has(sampleId)).length;
}

/** How many samples are left to label, never below zero. */
export function calibrationRemaining(
  view: Pick<SourcingCalibrationView, "remainingCount" | "samples">,
  labelled: readonly string[],
): number {
  return Math.max(
    0,
    view.remainingCount - calibrationGivenSinceRead(view, labelled),
  );
}

/**
 * The legal sign-off a production training dataset export requires (PRO-353
 * design §5.2). While it is null every production export refuses before it
 * connects; dry runs never read it. Setting it is a reviewed commit naming the
 * legal document that approved the export.
 */
export type TrainingDatasetExportSignOff = Readonly<{
  reference: string;
  signedOffOn: string;
}>;

export const trainingDatasetExportSignOff: TrainingDatasetExportSignOff | null =
  null;

const signedOffOnPattern = /^\d{4}-\d{2}-\d{2}$/u;

/** The sign-off, or a refusal naming the missing gate. */
export function requireTrainingDatasetExportSignOff(
  signOff: TrainingDatasetExportSignOff | null,
): TrainingDatasetExportSignOff {
  if (
    signOff === null ||
    signOff.reference.trim() === "" ||
    !signedOffOnPattern.test(signOff.signedOffOn) ||
    Number.isNaN(Date.parse(`${signOff.signedOffOn}T00:00:00Z`))
  ) {
    throw new Error("training_dataset_export_not_signed_off");
  }
  return signOff;
}

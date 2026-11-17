"use client";

import { useId } from "react";

import {
  sourcingProfileJudgementVerdicts,
  sourcingSampleLabelNoteMaxLength,
  type SourcingProfileJudgementVerdict,
} from "@provena/contracts";
import { useTranslations } from "next-intl";

import { FieldDescription } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { SourcingCalibrationCriterionView } from "@/features/roles/sourcing-calibration-view-model";

const verdictKey = {
  met: "verdict.met",
  not: "verdict.not",
  not_enough_evidence: "verdict.notEnoughEvidence",
  partly: "verdict.partly",
} as const satisfies Record<SourcingProfileJudgementVerdict, string>;

export type CalibrationAnswers = Readonly<{
  /** The picked verdict for each criterion id; absent until picked. */
  verdicts: Readonly<Record<string, SourcingProfileJudgementVerdict>>;
  /** Null until the Member answers the overall question. */
  wouldApprove: boolean | null;
  note: string;
}>;

export const emptyCalibrationAnswers: CalibrationAnswers = Object.freeze({
  note: "",
  verdicts: Object.freeze({}),
  wouldApprove: null,
});

export function calibrationAnswersComplete(
  criteria: readonly SourcingCalibrationCriterionView[],
  answers: CalibrationAnswers,
): boolean {
  return (
    answers.wouldApprove !== null &&
    criteria.every(
      (criterion) => answers.verdicts[criterion.strategyCriterionId] != null,
    )
  );
}

const radioClassName = "size-4 accent-primary";
const optionClassName = "flex items-center gap-2 type-control";

/**
 * PRO-351. The calibration questions for one sampled profile: a verdict for
 * every criterion, then the overall question, then an optional note. Every group
 * is a fieldset of native radios, so Tab enters a group, the arrow keys move
 * within it and nothing needs a pointer. The judge's own verdict is never an
 * input here, and no radio starts picked.
 */
export function CalibrationVerdictPicker({
  answers,
  criteria,
  disabled,
  onChange,
}: Readonly<{
  answers: CalibrationAnswers;
  criteria: readonly SourcingCalibrationCriterionView[];
  disabled: boolean;
  onChange: (answers: CalibrationAnswers) => void;
}>) {
  const t = useTranslations("Product.Role.sourcing.calibration");
  const tw = useTranslations("Product.Role.sourcing.results.why");
  const groupPrefix = useId();
  const overallName = `${groupPrefix}-overall`;
  const noteId = useId();
  const hintId = useId();

  return (
    <div className="flex flex-col gap-4">
      {criteria.length === 0 ? null : (
        <div className="flex flex-col gap-3">
          <h4 className="type-section-title">{t("criteria.title")}</h4>
          {criteria.map((criterion) => (
            <fieldset
              className="flex min-w-0 flex-col gap-1.5"
              disabled={disabled}
              key={criterion.strategyCriterionId}
            >
              <legend className="mb-1 type-label break-words">
                {criterion.text}
              </legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {sourcingProfileJudgementVerdicts.map((verdict) => (
                  <label className={optionClassName} key={verdict}>
                    <input
                      checked={
                        answers.verdicts[criterion.strategyCriterionId] ===
                        verdict
                      }
                      className={radioClassName}
                      name={`${groupPrefix}-${criterion.strategyCriterionId}`}
                      onChange={() =>
                        onChange({
                          ...answers,
                          verdicts: {
                            ...answers.verdicts,
                            [criterion.strategyCriterionId]: verdict,
                          },
                        })
                      }
                      type="radio"
                      value={verdict}
                    />
                    {tw(verdictKey[verdict])}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      )}
      <fieldset className="flex min-w-0 flex-col gap-1.5" disabled={disabled}>
        <legend className="mb-1 type-section-title">
          {t("overall.legend")}
        </legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          <label className={optionClassName}>
            <input
              checked={answers.wouldApprove === true}
              className={radioClassName}
              name={overallName}
              onChange={() => onChange({ ...answers, wouldApprove: true })}
              type="radio"
              value="true"
            />
            {t("overall.yes")}
          </label>
          <label className={optionClassName}>
            <input
              checked={answers.wouldApprove === false}
              className={radioClassName}
              name={overallName}
              onChange={() => onChange({ ...answers, wouldApprove: false })}
              type="radio"
              value="false"
            />
            {t("overall.no")}
          </label>
        </div>
      </fieldset>
      <div className="flex flex-col gap-1">
        <Label className="type-label" htmlFor={noteId}>
          {t("note.label")}
        </Label>
        <Textarea
          aria-describedby={hintId}
          disabled={disabled}
          id={noteId}
          maxLength={sourcingSampleLabelNoteMaxLength}
          onChange={(event) =>
            onChange({ ...answers, note: event.target.value })
          }
          placeholder={t("note.placeholder")}
          value={answers.note}
        />
        <FieldDescription id={hintId}>
          {t("note.hint", {
            count: Array.from(answers.note).length,
            maximum: sourcingSampleLabelNoteMaxLength,
          })}
        </FieldDescription>
      </div>
    </div>
  );
}

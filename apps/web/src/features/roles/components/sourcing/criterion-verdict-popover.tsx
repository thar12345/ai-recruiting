"use client";

import { useId, useRef, useState } from "react";

import {
  criterionVerdictCorrectionNoteMaxLength,
  type SourcingProfileJudgementVerdict,
} from "@provena/contracts";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import {
  normalizeCorrectionNote,
  otherVerdicts,
  type CriterionCorrectionDraft,
} from "@/features/roles/criterion-verdict-corrections";

const verdictKey = {
  met: "verdict.met",
  not: "verdict.not",
  not_enough_evidence: "verdict.notEnoughEvidence",
  partly: "verdict.partly",
} as const satisfies Record<SourcingProfileJudgementVerdict, string>;

export type CriterionVerdictPopoverProps = Readonly<{
  criterionEvaluationId: string;
  /** The requirement the verdict chip is for, as the chip names it. */
  label: string;
  judgeVerdict: SourcingProfileJudgementVerdict;
  draft: CriterionCorrectionDraft | null;
  onChange: (draft: CriterionCorrectionDraft | null) => void;
}>;

/**
 * PRO-347. "Disagree" beside a verdict chip. It opens a small labelled form:
 * the three verdicts other than the judge's as native radios, an optional note,
 * Clear and Done. A pick is held on the screen and sent with Approve or Reject;
 * nothing is saved here. Escape closes it and keeps the pick, and focus returns
 * to the button that opened it.
 */
export function CriterionVerdictPopover({
  criterionEvaluationId,
  label,
  judgeVerdict,
  draft,
  onChange,
}: CriterionVerdictPopoverProps) {
  const t = useTranslations("Product.Role.sourcing.results.why");
  const [open, setOpen] = useState(false);
  const [noteText, setNoteText] = useState(draft?.note ?? "");
  const groupName = useId();
  const radios = useRef(new Map<string, HTMLInputElement>());
  const choices = otherVerdicts(judgeVerdict);
  const noteId = useId();
  const hintId = useId();
  const changing = draft !== null;

  const pick = (humanVerdict: SourcingProfileJudgementVerdict) =>
    onChange({
      criterionEvaluationId,
      humanVerdict,
      note: normalizeCorrectionNote(noteText),
    });
  const writeNote = (text: string) => {
    setNoteText(text);
    if (draft !== null)
      onChange({ ...draft, note: normalizeCorrectionNote(text) });
  };
  const clear = () => {
    setNoteText("");
    onChange(null);
    setOpen(false);
  };

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        render={
          <Button
            aria-label={
              changing
                ? t("correction.changeFor", { label })
                : t("correction.disagreeFor", { label })
            }
            size="xs"
            type="button"
            variant="ghost"
          />
        }
      >
        {changing ? t("correction.change") : t("correction.disagree")}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        initialFocus={() =>
          radios.current.get(draft?.humanVerdict ?? choices[0] ?? "") ?? true
        }
      >
        <PopoverHeader>
          <PopoverTitle className="type-overlay-title">
            {t("correction.title", { label })}
          </PopoverTitle>
          <PopoverDescription>
            {t("correction.description", {
              verdict: t(verdictKey[judgeVerdict]),
            })}
          </PopoverDescription>
        </PopoverHeader>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 type-label">{t("correction.legend")}</legend>
          {choices.map((verdict) => (
            <label
              className="flex items-center gap-2 type-control"
              key={verdict}
            >
              <input
                checked={draft?.humanVerdict === verdict}
                className="size-4 accent-primary"
                name={groupName}
                onChange={() => pick(verdict)}
                ref={(element) => {
                  if (element === null) radios.current.delete(verdict);
                  else radios.current.set(verdict, element);
                }}
                type="radio"
                value={verdict}
              />
              {t(verdictKey[verdict])}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-col gap-1">
          <Label className="type-label" htmlFor={noteId}>
            {t("correction.noteLabel")}
          </Label>
          <Textarea
            aria-describedby={hintId}
            disabled={!changing}
            id={noteId}
            maxLength={criterionVerdictCorrectionNoteMaxLength}
            onChange={(event) => writeNote(event.target.value)}
            placeholder={t("correction.notePlaceholder")}
            value={noteText}
          />
          <FieldDescription id={hintId}>
            {changing
              ? t("correction.noteHint", {
                  count: Array.from(noteText).length,
                  maximum: criterionVerdictCorrectionNoteMaxLength,
                })
              : t("correction.pickFirst")}
          </FieldDescription>
        </div>
        <div className="flex justify-end gap-2">
          <Button
            disabled={!changing}
            onClick={clear}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("correction.clear")}
          </Button>
          <Button onClick={() => setOpen(false)} size="sm" type="button">
            {t("correction.done")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

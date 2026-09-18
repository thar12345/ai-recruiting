"use client";

import { useEffect, useId, useRef, useState } from "react";

import {
  triageReplyDraftComplaints,
  triageSubmissionNoteComplaints,
  type TriageMessageDraftKind,
} from "@provena/domain";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";

export type SubmitRegenerateComplaint = Readonly<{
  chips: readonly string[];
  text: string;
  wanted: string;
}>;

const complaintSets = {
  candidate_reply: triageReplyDraftComplaints,
  submission_note: triageSubmissionNoteComplaints,
} as const satisfies Record<TriageMessageDraftKind, readonly string[]>;

/**
 * §I's inline Regenerate panel, not a second dialog, which §J's Reply composer
 * shares with its own chips. What was wrong is
 * required, as a chip or in Anything else; What you want instead is kept
 * beside it and is never a reason on its own. It keeps what was typed until
 * the parent unmounts it, so a refusal loses nothing.
 */
export function SubmitRegeneratePanel({
  disabled,
  draftKind = "submission_note",
  error,
  onCancel,
  onConfirm,
}: {
  disabled: boolean;
  /** Which complaint chips to offer. */
  draftKind?: TriageMessageDraftKind;
  error: string | null;
  onCancel: () => void;
  onConfirm: (complaint: SubmitRegenerateComplaint) => void;
}) {
  const t = useTranslations("Product.Triage.submit.regeneratePanel");
  const idPrefix = useId();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [text, setText] = useState("");
  const [wanted, setWanted] = useState("");
  const offered: readonly (typeof complaintSets)[TriageMessageDraftKind][number][] =
    complaintSets[draftKind];
  const chips = offered.filter((code) => selected.has(code));
  const hasReason = chips.length > 0 || text.trim() !== "";
  const container = useRef<HTMLDivElement>(null);

  // Opening moves focus to the first complaint, where the panel starts.
  useEffect(() => {
    container.current?.querySelector<HTMLElement>('[role="checkbox"]')?.focus();
  }, []);

  return (
    <div
      className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
      ref={container}
    >
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 type-label">{t("complaintsLabel")}</legend>
        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {offered.map((code) => (
            <div className="flex min-w-0 items-center gap-2" key={code}>
              <Checkbox
                checked={selected.has(code)}
                disabled={disabled}
                id={`${idPrefix}-${code}`}
                onCheckedChange={(checked) =>
                  setSelected((current) => {
                    const next = new Set(current);
                    if (checked) next.add(code);
                    else next.delete(code);
                    return next;
                  })
                }
              />
              <label
                className="min-w-0 type-control break-words"
                htmlFor={`${idPrefix}-${code}`}
              >
                {t(`complaints.${code}`)}
              </label>
            </div>
          ))}
        </div>
      </fieldset>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label className="type-label" htmlFor={`${idPrefix}-text`}>
          {t("textLabel")}
        </label>
        <Textarea
          disabled={disabled}
          id={`${idPrefix}-text`}
          onChange={(event) => setText(event.target.value)}
          rows={2}
          value={text}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label className="type-label" htmlFor={`${idPrefix}-wanted`}>
          {t("wantedLabel")}
        </label>
        <Textarea
          disabled={disabled}
          id={`${idPrefix}-wanted`}
          onChange={(event) => setWanted(event.target.value)}
          rows={2}
          value={wanted}
        />
      </div>
      {error === null ? null : (
        <p className="type-caption text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          disabled={disabled}
          onClick={onCancel}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("cancel")}
        </Button>
        <Button
          disabled={disabled || !hasReason}
          onClick={() => onConfirm({ chips, text, wanted })}
          size="sm"
          type="button"
        >
          {t("confirm")}
        </Button>
      </div>
    </div>
  );
}

"use client";

import { useId, useState, useTransition } from "react";

import { isReplyLabel, replyLabels, type ReplyLabel } from "@provena/domain";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type { AnnotateReplyLabelEventActionState } from "../triage-action-state";
import type { TriageLabelControl } from "../view-model";
import {
  triageDirtyAttribute,
  triageMutationAttribute,
} from "./triage-page-props";

const noteMaxLength = 500;

export type TriageRelabelConfirmation = Readonly<{
  label: ReplyLabel;
  labelEventId: string;
}>;

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

export function annotateErrorMessage(
  state: AnnotateReplyLabelEventActionState,
  t: Translate,
): string | null {
  if (state.status === "annotated") return null;
  switch (state.code) {
    case "already_annotated":
      return t("errors.alreadyAnnotated");
    case "not_your_correction":
      return t("errors.noteNotYours");
    case "invalid":
      return t("errors.invalid");
    case "not_enabled":
      return t("errors.notEnabled");
    case "not_found":
      return t("errors.notFound");
    default:
      return t("errors.unavailable");
  }
}

/** TS13: the optional note that follows a relabel, saved separately. */
function RelabelNote({
  annotate,
  confirmation,
}: {
  annotate: (
    labelEventId: string,
    note: string,
  ) => Promise<AnnotateReplyLabelEventActionState>;
  confirmation: TriageRelabelConfirmation;
}) {
  const t = useTranslations("Product.Triage");
  const inputId = useId();
  const messageId = useId();
  const [note, setNote] = useState("");
  const [focused, setFocused] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startSaving] = useTransition();
  const trimmed = note.trim();
  const tooLong = trimmed.length > noteMaxLength;

  function save() {
    if (trimmed.length === 0 || pending) return;
    if (tooLong) {
      setError(t("thread.note.tooLong", { max: noteMaxLength }));
      return;
    }
    startSaving(async () => {
      const state = await annotate(confirmation.labelEventId, trimmed);
      const message = annotateErrorMessage(state, t);
      setError(message);
      setSaved(message === null);
    });
  }

  if (saved) {
    return (
      <p className="type-caption text-muted-foreground" role="status">
        {t("thread.note.saved")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <Label className="type-label" htmlFor={inputId}>
        {t("thread.note.label")}
      </Label>
      <div className="flex items-center gap-2">
        <Input
          aria-describedby={error === null ? undefined : messageId}
          aria-invalid={error === null ? undefined : true}
          id={inputId}
          onBlur={() => setFocused(false)}
          onChange={(event) => setNote(event.target.value)}
          onFocus={() => setFocused(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              save();
            }
          }}
          value={note}
          {...{
            [triageDirtyAttribute]:
              focused && note.length > 0 ? "true" : undefined,
          }}
        />
        <Button
          aria-busy={pending ? true : undefined}
          disabled={trimmed.length === 0 || pending}
          onClick={save}
          size="sm"
          type="button"
          variant="link"
          {...{ [triageMutationAttribute]: "" }}
        >
          {pending ? t("thread.note.saving") : t("thread.note.save")}
        </Button>
      </div>
      {error === null ? null : (
        <p
          className="type-caption text-destructive"
          id={messageId}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * §C's label select. A disabled label stays focusable (read-only) so its
 * reason, the description beneath it, is reachable by keyboard (TS14).
 */
export function LabelControl({
  annotate,
  confirmation,
  control,
  error,
  onRelabel,
  pendingLabel,
}: {
  annotate: (
    labelEventId: string,
    note: string,
  ) => Promise<AnnotateReplyLabelEventActionState>;
  confirmation: TriageRelabelConfirmation | null;
  control: Exclude<TriageLabelControl, { kind: "absent" }>;
  error: string | null;
  onRelabel: (label: ReplyLabel) => void;
  /** The label being saved, drawn at once while the command runs. */
  pendingLabel: ReplyLabel | null;
}) {
  const t = useTranslations("Product.Triage");
  const format = useFormatter();
  const triggerId = useId();
  const descriptionId = useId();
  const errorId = useId();
  const disabled = control.kind === "disabled";
  const value = pendingLabel ?? control.current;

  let description: string;
  if (pendingLabel !== null) {
    description = t("thread.label.saving");
  } else if (control.kind === "disabled") {
    const { reason } = control;
    description =
      reason.kind === "conflict"
        ? reason.changedByDisplayName === null
          ? t("thread.label.disabled.conflictUnnamed")
          : t("thread.label.disabled.conflict", {
              name: reason.changedByDisplayName,
            })
        : t(`thread.label.disabled.${reason.kind}`);
  } else if (control.source === "ai") {
    description = t("thread.label.setByAssistant");
  } else if (control.source === "member") {
    const name = control.setByMemberDisplayName ?? t("people.someMember");
    description =
      control.setAt === null
        ? t("thread.label.setByMemberNoDate", { name })
        : t("thread.label.setByMember", {
            date: format.dateTime(new Date(control.setAt), "dayMonth"),
            name,
          });
  } else {
    description = t("thread.label.notSet");
  }

  return (
    <div className="flex max-w-xs flex-col gap-1">
      <Label className="type-label" htmlFor={triggerId}>
        {t("thread.label.label")}
      </Label>
      <Select
        items={replyLabels.map((label) => ({
          label: t(`labels.${label}`),
          value: label,
        }))}
        onValueChange={(next) => {
          if (disabled || pendingLabel !== null) return;
          if (isReplyLabel(next) && next !== control.current) onRelabel(next);
        }}
        readOnly={disabled || pendingLabel !== null}
        value={value}
      >
        <SelectTrigger
          aria-busy={pendingLabel !== null || undefined}
          aria-describedby={
            error === null ? descriptionId : `${descriptionId} ${errorId}`
          }
          aria-disabled={disabled ? true : undefined}
          className="aria-disabled:opacity-50"
          id={triggerId}
          {...{ [triageMutationAttribute]: "" }}
        >
          <SelectValue placeholder={t("thread.label.placeholder")} />
        </SelectTrigger>
        <SelectContent align="end" alignItemWithTrigger={false}>
          <SelectGroup>
            {replyLabels.map((label) => (
              <SelectItem key={label} value={label}>
                {t(`labels.${label}`)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <p className="type-caption text-muted-foreground" id={descriptionId}>
        {description}
      </p>
      {error === null ? null : (
        <p className="type-caption text-destructive" id={errorId} role="alert">
          {error}
        </p>
      )}
      {confirmation === null ? null : (
        <div className="flex flex-col gap-1">
          <p className="type-caption" role="status">
            {t("thread.label.moved", {
              label: t(`labels.${confirmation.label}`),
            })}
          </p>
          <RelabelNote
            annotate={annotate}
            confirmation={confirmation}
            key={confirmation.labelEventId}
          />
        </div>
      )}
    </div>
  );
}

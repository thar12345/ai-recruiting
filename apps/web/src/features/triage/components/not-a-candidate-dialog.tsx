"use client";

import { useId, useRef, useState } from "react";

import { useTranslations } from "next-intl";
import { LoaderCircleIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import type {
  DismissUnmatchedReplyActionState,
  DismissUnmatchedReplyInput,
} from "../triage-action-state";
import { dismissUnmatchedReplyAction } from "../triage-unmatched-actions";
import type { TriageDecisionDialogProps } from "./decision-dialog-props";
import {
  triageDirtyAttribute,
  triageMutationAttribute,
} from "./triage-page-props";

/** The dismissal command's bound on the trimmed note. */
export const unmatchedDismissNoteMaxLength = 2_000;

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

type InlineError =
  | Readonly<{ kind: "conflict"; name: string | null }>
  | Readonly<{ kind: "message"; text: string }>;

function refusalText(
  code: Extract<DismissUnmatchedReplyActionState, { status: "error" }>["code"],
  t: Translate,
): string {
  switch (code) {
    case "note_too_long":
      return t("decisions.textTooLong", { max: unmatchedDismissNoteMaxLength });
    case "linkedin_control_incomplete":
      return t("errors.linkedinControlIncomplete");
    case "not_enabled":
      return t("errors.notEnabled");
    case "not_found":
      return t("errors.notFound");
    case "idempotency_conflict":
    case "invalid":
    case "unavailable":
      return t("errors.unavailable");
  }
}

type HistoricalDismissal = Readonly<{
  replyMessageId: string;
  expectedLockVersion: number;
  submit: (
    input: DismissUnmatchedReplyInput,
  ) => Promise<DismissUnmatchedReplyActionState>;
}>;
type DismissDialogProps = TriageDecisionDialogProps &
  Readonly<{ historical?: HistoricalDismissal }>;

function DismissForm({
  model,
  onConflict,
  onOpenChange,
  onPendingChange,
  onReload,
  onSettled,
  pending,
  historical,
}: Omit<DismissDialogProps, "open" | "returnFocusRef"> & {
  onPendingChange: (pending: boolean) => void;
  pending: boolean;
}) {
  const t = useTranslations("Product.Triage");
  const noteId = useId();
  const countId = useId();
  const tooLongId = useId();
  const { thread } = model;
  const lockVersion =
    historical?.expectedLockVersion ?? thread.triageLockVersion;
  const [note, setNote] = useState("");
  const [error, setError] = useState<InlineError | null>(null);
  // The version a refused press held: after Reload the confirm waits for the
  // read to carry a newer one, or it would conflict again.
  const [conflictedVersion, setConflictedVersion] = useState<number | null>(
    null,
  );
  const intent = useRef<{ discriminator: string; key: string } | null>(null);

  const trimmedLength = [...note.trim()].length;
  const tooLong = trimmedLength > unmatchedDismissNoteMaxLength;
  const conflicted =
    error?.kind === "conflict" || conflictedVersion === lockVersion;

  /**
   * One key per intent: retrying `unavailable` reuses it; another note, a
   * newer version, a success, a conflict or `idempotency_conflict` takes a
   * fresh one.
   */
  function intentKey(): string {
    const discriminator = JSON.stringify([
      historical?.replyMessageId ?? thread.latestReplyMessageId,
      note.trim(),
      lockVersion,
    ]);
    if (intent.current?.discriminator !== discriminator) {
      intent.current = { discriminator, key: crypto.randomUUID() };
    }
    return intent.current.key;
  }

  async function confirm() {
    if (pending || tooLong || conflicted) return;
    setError(null);
    onPendingChange(true);
    let state: DismissUnmatchedReplyActionState;
    try {
      state = await (historical?.submit ?? dismissUnmatchedReplyAction)({
        conversationId: thread.conversationId,
        expectedLockVersion: lockVersion,
        idempotencyKey: intentKey(),
        note,
      });
    } catch {
      state = { code: "unavailable", status: "error" };
    }
    onPendingChange(false);
    switch (state.status) {
      case "dismissed":
        intent.current = null;
        onSettled("done");
        return;
      case "conflict":
        intent.current = null;
        setConflictedVersion(lockVersion);
        setError({ kind: "conflict", name: state.lastActorDisplayName });
        onConflict({ changedByDisplayName: state.lastActorDisplayName });
        return;
      case "stale":
        onSettled("stale");
        return;
      default:
        break;
    }
    if (state.code === "idempotency_conflict") intent.current = null;
    if (state.code === "not_found") {
      onSettled("stale");
      return;
    }
    setError({ kind: "message", text: refusalText(state.code, t) });
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void confirm();
      }}
      {...{ [triageDirtyAttribute]: note === "" ? undefined : "true" }}
    >
      <DialogHeader className="min-w-0">
        <DialogTitle className="type-overlay-title break-words">
          {t("unmatched.dismiss.title")}
        </DialogTitle>
      </DialogHeader>

      <div className="flex min-w-0 flex-col gap-1.5">
        <label className="type-label" htmlFor={noteId}>
          {t("unmatched.dismiss.noteLabel")}
        </label>
        <Textarea
          aria-describedby={tooLong ? `${countId} ${tooLongId}` : countId}
          aria-invalid={tooLong ? true : undefined}
          disabled={pending}
          id={noteId}
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          value={note}
        />
        <p
          className={cn(
            "self-end type-caption text-muted-foreground",
            tooLong && "text-destructive",
          )}
          id={countId}
        >
          {t("decisions.characterCount", {
            count: trimmedLength,
            max: unmatchedDismissNoteMaxLength,
          })}
        </p>
        {tooLong ? (
          <p className="type-caption text-destructive" id={tooLongId}>
            {t("decisions.textTooLong", {
              max: unmatchedDismissNoteMaxLength,
            })}
          </p>
        ) : null}
      </div>

      {error === null ? null : (
        <p
          className="flex flex-wrap items-center gap-x-2 type-caption text-destructive"
          role="alert"
        >
          <span>
            {error.kind === "message"
              ? error.text
              : error.name === null
                ? t("decisions.conflictUnnamed")
                : t("decisions.conflict", { name: error.name })}
          </span>
          {error.kind === "conflict" ? (
            <Button
              className="h-auto px-0"
              onClick={() => {
                setError(null);
                onReload();
              }}
              size="sm"
              type="button"
              variant="underlined-link"
            >
              {t("actions.reload")}
            </Button>
          ) : null}
        </p>
      )}

      <DialogFooter>
        <Button
          disabled={pending}
          onClick={() => onOpenChange(false)}
          type="button"
          variant="outline"
        >
          {t("decisions.cancel")}
        </Button>
        <Button
          aria-busy={pending ? true : undefined}
          disabled={pending || tooLong || conflicted}
          type="submit"
          {...{ [triageMutationAttribute]: "" }}
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : null}
          {pending
            ? t("unmatched.dismiss.pending")
            : t("unmatched.dismiss.confirm")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * §K's Not a candidate (TS47): a small dialog with no description, an
 * optional note and Dismiss. The press resolves inside the dialog: it closes
 * only when the server answers, and a refusal keeps the note.
 */
export function NotACandidateDialog({
  open,
  returnFocusRef,
  ...props
}: DismissDialogProps) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      disablePointerDismissal={pending}
      onOpenChange={(next, event) => {
        if (pending) event.cancel();
        else props.onOpenChange(next);
      }}
      open={open}
    >
      <DialogContent
        aria-busy={pending ? true : undefined}
        className="min-w-0 sm:max-w-md"
        finalFocus={returnFocusRef}
        showCloseButton={false}
      >
        {open ? (
          <DismissForm
            key={
              props.historical?.replyMessageId ??
              props.model.thread.latestReplyMessageId
            }
            {...props}
            onPendingChange={setPending}
            pending={pending}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

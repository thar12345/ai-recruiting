"use client";

import { useId, useRef, useState } from "react";

import {
  triageDecisionReasonTextMaxLength,
  triageDeclineChips,
  triageNotInterestedChips,
} from "@provena/domain";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import type {
  CloseTriageThreadNotInterestedActionState,
  DeclineTriageThreadActionState,
  TriageClosingDecisionInput,
} from "../triage-action-state";
import {
  closeTriageThreadNotInterestedAction,
  declineTriageThreadAction,
} from "../triage-decision-actions";
import { triageCandidateFirstName } from "../view-model";
import type { TriageDecisionDialogProps } from "./decision-dialog-props";
import {
  triageDirtyAttribute,
  triageMutationAttribute,
} from "./triage-page-props";

export type ClosingDecisionKind = "decline" | "not_interested";

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

type ClosingDecisionState =
  DeclineTriageThreadActionState | CloseTriageThreadNotInterestedActionState;

type InlineError =
  | Readonly<{ kind: "conflict"; name: string | null }>
  | Readonly<{ kind: "message"; text: string }>;

type Choice = Readonly<{ code: string; label: string }>;

async function runDecision(
  kind: ClosingDecisionKind,
  input: TriageClosingDecisionInput,
): Promise<ClosingDecisionState> {
  try {
    return kind === "decline"
      ? await declineTriageThreadAction(input)
      : await closeTriageThreadNotInterestedAction(input);
  } catch {
    return { code: "unavailable", status: "error" };
  }
}

function ChoiceGroup({
  choices,
  disabled,
  legend,
  legendClassName,
  onToggle,
  selected,
}: {
  choices: readonly Choice[];
  disabled: boolean;
  legend: string;
  legendClassName: string;
  onToggle: (code: string, checked: boolean) => void;
  selected: ReadonlySet<string>;
}) {
  const idPrefix = useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className={cn("mb-2", legendClassName)}>{legend}</legend>
      <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {choices.map((choice, index) => (
          <div className="flex min-w-0 items-center gap-2" key={choice.code}>
            <Checkbox
              checked={selected.has(choice.code)}
              disabled={disabled}
              id={`${idPrefix}-${index}`}
              onCheckedChange={(checked) => onToggle(choice.code, checked)}
            />
            <label
              className="min-w-0 type-control break-words"
              htmlFor={`${idPrefix}-${index}`}
            >
              {choice.label}
            </label>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

function refusalText(
  code: Extract<ClosingDecisionState, { status: "error" }>["code"],
  candidateName: string,
  t: Translate,
): string {
  switch (code) {
    case "reason_required":
      return t("decisions.reasonRequired");
    case "text_too_long":
      return t("decisions.textTooLong", {
        max: triageDecisionReasonTextMaxLength,
      });
    case "stale_reason":
      return t("decisions.staleReason");
    case "no_suppression_identifier":
      return t("decisions.noSuppressionIdentifier", {
        candidate: candidateName,
      });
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

function DecisionForm({
  kind,
  model,
  onConflict,
  onOpenChange,
  onPendingChange,
  onReload,
  onSettled,
  pending,
}: Omit<TriageDecisionDialogProps, "open" | "returnFocusRef"> & {
  kind: ClosingDecisionKind;
  onPendingChange: (pending: boolean) => void;
  pending: boolean;
}) {
  const t = useTranslations("Product.Triage");
  const textId = useId();
  const countId = useId();
  const hintId = useId();
  const tooLongId = useId();
  const { thread } = model;
  const candidateName = thread.candidate?.name ?? t("people.theCandidate");
  const first =
    triageCandidateFirstName(thread.candidate?.name ?? null) ??
    t("people.theCandidate");
  const company = thread.companyName ?? t("people.thisCompany");
  const role = thread.roleTitle ?? t("people.thisRole");

  const standard: readonly Choice[] = (
    kind === "decline" ? triageDeclineChips : triageNotInterestedChips
  ).map((code) => ({ code, label: t(`decisions.chips.${code}`) }));
  const antiPatterns: readonly Choice[] =
    kind === "decline"
      ? (thread.declineAntiPatterns ?? []).map((item) => ({
          code: item.itemId,
          label: item.text,
        }))
      : [];

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [text, setText] = useState("");
  const [error, setError] = useState<InlineError | null>(null);
  // The version a refused press held. Reload clears the line at once, but the
  // confirm waits for the read to carry a newer version, or it would conflict
  // again against the same one.
  const [conflictedVersion, setConflictedVersion] = useState<number | null>(
    null,
  );
  const intent = useRef<{ discriminator: string; key: string } | null>(null);

  // The order the dialog lists them, so the first chip is the one the closed
  // footer summarises.
  const chips = [...standard, ...antiPatterns]
    .map((choice) => choice.code)
    .filter((code) => selected.has(code));
  const trimmedLength = text.trim().length;
  const tooLong = trimmedLength > triageDecisionReasonTextMaxLength;
  const hasReason = chips.length > 0 || trimmedLength > 0;
  const conflicted =
    error?.kind === "conflict" ||
    conflictedVersion === thread.triageLockVersion;
  const confirmOff = pending || !hasReason || tooLong || conflicted;
  const dirty = selected.size > 0 || text !== "";

  function toggle(code: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(code);
      else next.delete(code);
      return next;
    });
  }

  /**
   * One idempotency key per intent: retrying `unavailable` reuses it; a
   * different reason, a newer version, a success, a conflict or
   * `idempotency_conflict` takes a fresh one.
   */
  function intentKey(): string {
    const discriminator = JSON.stringify([
      kind,
      chips,
      text.trim(),
      thread.triageLockVersion,
    ]);
    if (intent.current?.discriminator !== discriminator) {
      intent.current = { discriminator, key: crypto.randomUUID() };
    }
    return intent.current.key;
  }

  async function confirm() {
    if (confirmOff) return;
    setError(null);
    onPendingChange(true);
    const state = await runDecision(kind, {
      chips,
      conversationId: thread.conversationId,
      expectedLockVersion: thread.triageLockVersion,
      idempotencyKey: intentKey(),
      text,
    });
    onPendingChange(false);
    switch (state.status) {
      case "declined":
      case "closed_not_interested":
        intent.current = null;
        onSettled("done");
        return;
      case "conflict":
        intent.current = null;
        setConflictedVersion(thread.triageLockVersion);
        setError({ kind: "conflict", name: state.lastActorDisplayName });
        onConflict({ changedByDisplayName: state.lastActorDisplayName });
        return;
      case "stale":
        onSettled("stale");
        return;
      default:
        break;
    }
    if (
      state.code === "idempotency_conflict" ||
      state.code === "stale_reason"
    ) {
      intent.current = null;
    }
    if (state.code === "not_found") {
      onSettled("stale");
      return;
    }
    setError({
      kind: "message",
      text: refusalText(state.code, candidateName, t),
    });
  }

  const destructive = kind === "not_interested";
  const copy = destructive ? "decisions.notInterested" : "decisions.decline";

  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void confirm();
      }}
      {...{ [triageDirtyAttribute]: dirty ? "true" : undefined }}
    >
      <DialogHeader className="min-w-0">
        <DialogTitle
          className={cn(
            "type-overlay-title break-words",
            destructive && "text-destructive",
          )}
        >
          {destructive
            ? t("decisions.notInterested.title")
            : t("decisions.decline.title", { candidate: candidateName, role })}
        </DialogTitle>
        <DialogDescription
          className={cn("break-words", destructive && "text-warning")}
        >
          {destructive
            ? t("decisions.notInterested.description", { company, first })
            : t("decisions.decline.description", { company, first })}
        </DialogDescription>
      </DialogHeader>

      <ChoiceGroup
        choices={standard}
        disabled={pending}
        legend={t(`${copy}.reasonLegend`)}
        legendClassName="type-label"
        onToggle={toggle}
        selected={selected}
      />
      {antiPatterns.length === 0 ? null : (
        <ChoiceGroup
          choices={antiPatterns}
          disabled={pending}
          legend={t("decisions.decline.fromRoleBrain")}
          legendClassName="type-caption text-muted-foreground"
          onToggle={toggle}
          selected={selected}
        />
      )}

      <div className="flex min-w-0 flex-col gap-1.5">
        <label className="type-label" htmlFor={textId}>
          {t(`${copy}.textLabel`)}
        </label>
        <Textarea
          aria-describedby={tooLong ? `${countId} ${tooLongId}` : countId}
          aria-invalid={tooLong ? true : undefined}
          disabled={pending}
          id={textId}
          onChange={(event) => setText(event.target.value)}
          placeholder={t(`${copy}.textPlaceholder`)}
          rows={3}
          value={text}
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
            max: triageDecisionReasonTextMaxLength,
          })}
        </p>
        {tooLong ? (
          <p className="type-caption text-destructive" id={tooLongId}>
            {t("decisions.textTooLong", {
              max: triageDecisionReasonTextMaxLength,
            })}
          </p>
        ) : null}
      </div>

      {destructive ? (
        <p className="type-body text-muted-foreground">
          {t("decisions.notInterested.stopLine", { company, first })}
        </p>
      ) : null}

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
        {hasReason ? null : (
          <p
            className="type-caption text-muted-foreground sm:mr-auto sm:self-center"
            id={hintId}
          >
            {t("decisions.reasonRequired")}
          </p>
        )}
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
          aria-describedby={hasReason ? undefined : hintId}
          disabled={confirmOff}
          type="submit"
          variant={destructive ? "destructive" : "default"}
          {...{ [triageMutationAttribute]: "" }}
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : null}
          {pending ? t(`${copy}.pending`) : t(`${copy}.confirm`)}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * §G and §H share a skeleton and differ on purpose everywhere a Member could
 * mistake one for the other: the title and its tone, the reasons offered, the
 * suppression sentence and a destructive confirm. The press resolves inside
 * the dialog (TS34): it closes only when the server answers, Cancel is off
 * meanwhile, and a refusal keeps every chip and word typed.
 */
export function ClosingDecisionDialog({
  kind,
  open,
  returnFocusRef,
  ...props
}: TriageDecisionDialogProps & { kind: ClosingDecisionKind }) {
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
        className="min-w-0 sm:max-w-lg"
        finalFocus={returnFocusRef}
        showCloseButton={false}
      >
        {open ? (
          <DecisionForm
            {...props}
            kind={kind}
            onPendingChange={setPending}
            pending={pending}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

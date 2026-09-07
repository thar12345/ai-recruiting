"use client";

import type { ReactNode, RefObject } from "react";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  diffCampaignSequenceVersions,
  type CampaignSequenceDiffStep,
  type CampaignSequenceLineChange,
  type CampaignSequenceStepDiff,
} from "@provena/domain";

/**
 * `screens.md` SC19. What changed since the version the client last saw.
 *
 * The diff is computed here from the typed step model rather than read from
 * anywhere: versions are immutable and never deleted, so the answer is always
 * derivable and a stored copy of it could only drift.
 *
 * It deliberately does not say whether a change is trivial or significant. A
 * classifier would either be wrong about a claim that moved or would need a
 * model call to be right, and the reason a CPL is shown the diff at all is so
 * that a person decides whether the client needs another call. The guidance
 * line is copy, not logic.
 */

/**
 * One line, marked by a word and a glyph as well as by weight, because a diff
 * that is only legible in colour is not a diff for everybody.
 */
function LineRow({ change }: Readonly<{ change: CampaignSequenceLineChange }>) {
  const t = useTranslations("Product.Outreach.sequence.retick");
  const marker =
    change.kind === "added" ? "+" : change.kind === "removed" ? "−" : " ";

  return (
    <li
      className={
        change.kind === "removed"
          ? "flex gap-2 text-xs text-muted-foreground line-through"
          : change.kind === "added"
            ? "flex gap-2 text-xs font-medium text-foreground"
            : "flex gap-2 text-xs text-muted-foreground"
      }
    >
      <span aria-hidden="true" className="w-3 shrink-0 text-center">
        {marker}
      </span>
      <span className="sr-only">
        {change.kind === "added"
          ? t("lineAdded")
          : change.kind === "removed"
            ? t("lineRemoved")
            : t("lineUnchanged")}
      </span>
      {/*
        A bulleted line keeps its bullet, drawn by the list marker rather than
        written into the text: the diff has to show that a paragraph became a
        bullet, and a typed character would be copy in the wrong place.
      */}
      <span
        className={
          change.line.bullet
            ? "ms-4 block list-item min-w-0 list-disc break-words"
            : "block min-w-0 break-words"
        }
      >
        {change.line.text}
        {change.line.links.map((href) => (
          <span className="ml-1 break-all text-muted-foreground" key={href}>
            {href}
          </span>
        ))}
      </span>
    </li>
  );
}

function StepDiff({ step }: Readonly<{ step: CampaignSequenceStepDiff }>) {
  const t = useTranslations("Product.Outreach.sequence.retick");

  return (
    <section
      aria-label={t("stepHeading", { step: step.position })}
      className="flex flex-col gap-2 rounded-md border p-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-sm font-medium">
          {step.kind === "added"
            ? t("stepAdded", { step: step.position })
            : step.kind === "removed"
              ? t("stepRemoved", { step: step.position })
              : t("stepHeading", { step: step.position })}
        </span>
        <span className="text-xs text-muted-foreground">
          {step.dayOffset.changed
            ? t("dayChanged", {
                day: step.dayOffset.value,
                previous: step.dayOffset.previous,
              })
            : t("day", { day: step.dayOffset.value })}
        </span>
      </div>

      {step.subject.changed ? (
        <p className="text-xs text-muted-foreground">
          {t("subjectChanged", {
            previous: step.subject.previous ?? "",
            subject: step.subject.value ?? "",
          })}
        </p>
      ) : null}

      <ul className="flex list-none flex-col gap-1 p-0">
        {step.lines.map((change, index) => (
          <LineRow change={change} key={`${change.kind}-${index}`} />
        ))}
      </ul>
    </section>
  );
}

export function RetickReviewDialog({
  action,
  currentSteps,
  formFields,
  onOpenChange,
  open,
  pending,
  reviewedSteps,
  mode = "retick",
  returnFocus,
}: Readonly<{
  action: (formData: FormData) => void;
  currentSteps: readonly CampaignSequenceDiffStep[] | null;
  /** The same hidden inputs the card's own form posts. */
  formFields: ReactNode;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  pending: boolean;
  /** Null when the version the client saw could not be read. */
  reviewedSteps: readonly CampaignSequenceDiffStep[] | null;
  mode?: "retick" | "resume";
  returnFocus?: RefObject<HTMLButtonElement | null>;
}>) {
  const t = useTranslations("Product.Outreach.sequence.retick");
  const diff =
    reviewedSteps === null || currentSteps === null
      ? null
      : diffCampaignSequenceVersions(reviewedSteps, currentSteps);
  const changedSteps =
    diff === null ? [] : diff.steps.filter((step) => step.kind !== "unchanged");

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        className="grid-cols-1 sm:max-w-xl"
        closeDisabled={pending}
        closeLabel={t("close")}
        finalFocus={returnFocus}
      >
        <DialogHeader>
          <DialogTitle className="pr-8">{t("title")}</DialogTitle>
          <DialogDescription>
            {mode === "resume" ? t("resumeDescription") : t("description")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-80 flex-col gap-3 overflow-y-auto">
          {currentSteps === null ? (
            <p className="text-sm text-muted-foreground">
              {t("proposedUnavailable")}
            </p>
          ) : diff === null ? (
            <p className="text-sm text-muted-foreground">{t("unavailable")}</p>
          ) : changedSteps.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noChanges")}</p>
          ) : (
            changedSteps.map((step) => (
              <StepDiff key={step.position} step={step} />
            ))
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          {t("guidance")}
          {mode === "resume" ? <> {t("resumeGuidance")}</> : null}
        </p>

        <DialogFooter>
          <DialogClose
            render={
              <Button disabled={pending} type="button" variant="outline" />
            }
          >
            {t("cancel")}
          </DialogClose>
          {/*
            The confirmation posts its own copy of the card's hidden fields
            rather than reaching across the portal into the card's form: a
            dialog rendered outside the form element cannot submit it by
            containment, and associating the two by id would make the tick
            depend on a generated id surviving hydration.
          */}
          <form action={action} className="contents">
            {formFields}
            <Button
              className="h-auto min-h-8 min-w-0 shrink py-1.5 whitespace-normal"
              disabled={pending}
              type="submit"
            >
              {pending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                  data-icon="inline-start"
                />
              ) : null}
              {pending
                ? mode === "resume"
                  ? t("resumePending")
                  : t("confirmPending")
                : mode === "resume"
                  ? t("resumeConfirm")
                  : t("confirm")}
            </Button>
          </form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

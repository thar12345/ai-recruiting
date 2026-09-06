"use client";

import { useActionState, useId, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CheckCircle2Icon, CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import {
  idleCampaignReviewState,
  type CampaignReviewMutationState,
} from "@/features/outreach/campaign-review-action-state";
import { setCampaignClientReviewAction } from "@/features/outreach/campaign-review-actions";
import { RetickReviewDialog } from "@/features/outreach/components/retick-review-dialog";
import type { CampaignSequenceView } from "@/features/outreach/sequence-view-model";

/**
 * `screens.md` SC17-SC19. The tick that says a named person walked the client
 * through this exact copy.
 *
 * Nothing here clears it. The attestation is a pointer at a version, so a save
 * appends a new one and the pointer stops matching; this component reads the
 * `stale` the view model derived from those two pointers rather than reacting
 * to an edit.
 *
 * A first tick submits directly, because there is no earlier version to
 * compare against. A re-tick opens the diff first, which is the one thing
 * SC19 exists to make unavoidable.
 */

export function ClientReviewSection({
  view,
}: Readonly<{ view: CampaignSequenceView }>) {
  const t = useTranslations("Product.Outreach.sequence.review");
  const format = useFormatter();
  const checkboxId = useId();
  const feedbackId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [state, action, pending] = useActionState<
    CampaignReviewMutationState,
    FormData
  >(async (previous, formData) => {
    const result = await setCampaignClientReviewAction(previous, formData);
    if (result.status === "success") setDialogOpen(false);
    return result;
  }, idleCampaignReviewState);

  const review = view.clientReview;
  if (review.kind === "unavailable") return null;

  const ticked = review.kind === "current";
  const fields = (
    <>
      <input name="roleId" type="hidden" value={view.roleId} />
      <input
        name="lockVersion"
        type="hidden"
        value={view.campaignLockVersion ?? ""}
      />
      <input
        name="versionId"
        type="hidden"
        value={view.currentVersionId ?? ""}
      />
      <input name="reviewed" type="hidden" value={ticked ? "false" : "true"} />
    </>
  );

  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      {/*
        A named form is a landmark, so the tick is one thing to jump to rather
        than a checkbox loose in the card -- and it is what tells it apart from
        the Launch card's gate row, which carries the same label.
      */}
      <form
        action={action}
        aria-describedby={feedbackId}
        aria-label={t("formLabel")}
        ref={formRef}
      >
        {fields}
        <Field orientation="horizontal">
          <Checkbox
            aria-describedby={`${checkboxId}-description`}
            checked={ticked}
            disabled={pending}
            id={checkboxId}
            nativeButton
            onCheckedChange={(next) => {
              // A re-tick is shown the diff first; a first tick has nothing to
              // compare against and a withdrawal is not an attestation.
              if (next && review.kind === "stale") {
                setDialogOpen(true);
                return;
              }
              formRef.current?.requestSubmit();
            }}
            render={<button type="button" />}
          />
          <FieldContent>
            <FieldLabel htmlFor={checkboxId}>
              <FieldTitle>{t("checkboxLabel")}</FieldTitle>
            </FieldLabel>
            <FieldDescription id={`${checkboxId}-description`}>
              {review.kind === "current"
                ? review.reviewedBy === null
                  ? t("reviewedLineUnattributed", {
                      date: format.dateTime(
                        new Date(review.reviewedAt),
                        "shortDateTime",
                      ),
                      version: review.versionNumber,
                    })
                  : t("reviewedLine", {
                      date: format.dateTime(
                        new Date(review.reviewedAt),
                        "shortDateTime",
                      ),
                      reviewer: review.reviewedBy,
                      version: review.versionNumber,
                    })
                : review.kind === "stale"
                  ? review.reviewedVersion === null
                    ? t("staleUnknownVersion")
                    : t("stale", {
                        version: review.reviewedVersion.versionNumber,
                      })
                  : t("notReviewed")}
            </FieldDescription>
          </FieldContent>
        </Field>
      </form>

      <ClientReviewFeedback id={feedbackId} state={state} />

      {review.kind === "stale" ? (
        <RetickReviewDialog
          action={action}
          currentSteps={view.currentVersion?.steps ?? []}
          formFields={fields}
          onOpenChange={setDialogOpen}
          open={dialogOpen}
          pending={pending}
          reviewedSteps={review.reviewedVersion?.steps ?? null}
        />
      ) : null}
    </div>
  );
}

/**
 * The outcomes of every review command, in one place, because the tick, the
 * pause and the resume can all fail for reasons the CPL has to act on rather
 * than reasons a spinner covers.
 */
export function ClientReviewFeedback({
  id,
  state,
}: Readonly<{ id: string; state: CampaignReviewMutationState }>) {
  const t = useTranslations("Product.Outreach.sequence.review.feedback");

  if (state.status === "idle") return null;
  if (state.status === "success") {
    return (
      <Alert aria-live="polite" id={id} role="status" variant="success">
        <CheckCircle2Icon aria-hidden="true" />
        <AlertDescription>{t(state.code)}</AlertDescription>
      </Alert>
    );
  }

  return (
    <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("refusedTitle")}</AlertTitle>
      <AlertDescription>{t(state.code)}</AlertDescription>
    </Alert>
  );
}

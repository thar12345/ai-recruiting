"use client";

import { startTransition, useActionState, useId } from "react";

import { useTranslations } from "next-intl";

import {
  idleAutonomousSourcingReviewActionState,
  type AutonomousSourcingReviewActionState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-review-action-state";
import {
  approveAutonomousSourcingResultAction,
  rejectAutonomousSourcingResultAction,
} from "@/features/autonomous-sourcing/autonomous-sourcing-review-actions";
import type { AutonomousSourcingReviewView } from "@/features/autonomous-sourcing/autonomous-sourcing-review-state";

import { AutonomousSourcingDecidedList } from "./autonomous-sourcing-decided-list";
import { AutonomousSourcingReviewCard } from "./autonomous-sourcing-review-card";
import type { AutonomousSourcingReviewSubmission } from "./autonomous-sourcing-review-decision";

type Settled = Readonly<{
  fullName: string;
  state: AutonomousSourcingReviewActionState;
}>;

/**
 * One Role's review screen: the person at the front of the queue, how many wait
 * and who was left out, and the Role's last decisions. A decision posts through
 * the approve or reject action, and the page then shows the queue as it stands,
 * so the next person takes the front. What a decision did is said in the status
 * region, a refusal in the alert region.
 */
export function AutonomousSourcingReviewScreen({
  view,
}: Readonly<{ view: AutonomousSourcingReviewView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.review");
  const [settled, submit, pending] = useActionState(
    async (
      _previous: Settled,
      submission: AutonomousSourcingReviewSubmission,
    ): Promise<Settled> => {
      const action =
        submission.decision === "approved"
          ? approveAutonomousSourcingResultAction
          : rejectAutonomousSourcingResultAction;
      return {
        fullName: submission.fullName,
        state: await action(
          idleAutonomousSourcingReviewActionState,
          submission.formData,
        ),
      };
    },
    { fullName: "", state: idleAutonomousSourcingReviewActionState },
  );
  const headingId = useId();

  function decide(submission: AutonomousSourcingReviewSubmission) {
    startTransition(() => submit(submission));
  }

  const { state } = settled;
  const current = view.cards[0];

  return (
    <section
      aria-labelledby={headingId}
      className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4"
    >
      <div className="flex flex-col gap-1">
        <h2
          className="font-heading type-section-title font-semibold"
          id={headingId}
        >
          {t("title")}
        </h2>
        <p className="type-body text-muted-foreground">{t("description")}</p>
      </div>

      <div className="flex flex-col gap-1">
        <p className="type-reading">
          {t("waiting", { count: view.waitingCount })}
        </p>
        {view.waitingCount === 0 ? null : (
          <p className="type-body text-muted-foreground">
            {t("mix", { maybe: view.maybeCount, strong: view.strongCount })}
          </p>
        )}
        {view.rejectSampleCount === 0 ? null : (
          <p className="type-body text-muted-foreground">
            {t("rejectSamples", { count: view.rejectSampleCount })}
          </p>
        )}
        {view.truncated ? (
          <p className="type-body text-muted-foreground">
            {t("truncated", { count: view.cards.length })}
          </p>
        ) : null}
        {view.suppressedCount === 0 ? null : (
          <p className="type-body text-muted-foreground">
            {t("suppressed", { count: view.suppressedCount })}
          </p>
        )}
        {view.inPipelineCount === 0 ? null : (
          <p className="type-body text-muted-foreground">
            {t("inPipeline", { count: view.inPipelineCount })}
          </p>
        )}
      </div>

      <div aria-live="polite" role="status">
        {state.status === "success" ? (
          <p className="type-body">
            {t(`success.${state.decision}`, { name: settled.fullName })}
          </p>
        ) : null}
      </div>
      <div role="alert">
        {state.status === "error" ? (
          <p className="type-body text-destructive">
            {t(`errors.${state.code}`)}
          </p>
        ) : null}
      </div>

      {current === undefined ? (
        <div className="flex flex-col gap-1 rounded-lg border bg-card p-4">
          <h3 className="type-card-title">{t("empty.title")}</h3>
          <p className="type-body text-muted-foreground">
            {t("empty.description")}
          </p>
        </div>
      ) : (
        <AutonomousSourcingReviewCard
          asOfUtc={view.asOfUtc}
          card={current}
          key={current.resultId}
          onSubmit={decide}
          pending={pending}
          roleId={view.roleId}
        />
      )}

      <AutonomousSourcingDecidedList
        decided={view.decided}
        onSubmit={decide}
        pending={pending}
        roleId={view.roleId}
      />
    </section>
  );
}

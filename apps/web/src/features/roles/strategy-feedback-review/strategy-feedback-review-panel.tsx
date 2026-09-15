"use client";

import { useActionState, useState } from "react";

import { CheckCircle2Icon, CircleAlertIcon, Clock3Icon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

import {
  acceptStrategyFeedbackReviewAction,
  rejectStrategyFeedbackReviewAction,
  requestStrategyFeedbackReviewAction,
} from "./strategy-feedback-review-actions";
import type {
  StrategyFeedbackReviewInputView,
  StrategyFeedbackReviewView,
  StrategyFeedbackReviewWorkspace,
} from "./strategy-feedback-review-contract";
import { idleStrategyFeedbackReviewActionState } from "./strategy-feedback-review-state";

const feedbackSourceMessageKeys = Object.freeze({
  client_pass: "clientPass",
  cpl_rejection: "cplRejection",
  strategy_edit: "strategyEdit",
} as const);

const diffKindMessageKeys = Object.freeze({
  added: "added",
  changed: "changed",
  removed: "removed",
  unchanged: "unchanged",
} as const);

function safeSourceHref(value: string | null) {
  if (value === null) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

function ActionResult({
  state,
}: Readonly<{ state: typeof idleStrategyFeedbackReviewActionState }>) {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  if (state.status === "idle") return null;
  return (
    <p
      aria-live="polite"
      className={
        state.status === "error"
          ? "text-sm text-destructive"
          : "text-sm text-success"
      }
    >
      {state.status === "error" ? t("actionError") : t("actionSuccess")}
    </p>
  );
}

function InputSource({
  input,
  reviewId,
}: Readonly<{ input: StrategyFeedbackReviewInputView; reviewId: string }>) {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  const href = safeSourceHref(input.sourceHref);
  return (
    <li
      className="rounded-md border p-3 text-sm"
      id={`feedback-${reviewId}-${input.feedbackEventId}`}
    >
      <p className="font-medium">{input.label}</p>
      <p className="mt-1 text-muted-foreground">{input.reason}</p>
      <p className="mt-1 type-caption text-muted-foreground">
        {t("sourceKind", {
          kind: t(`sourceKinds.${feedbackSourceMessageKeys[input.kind]}`),
        })}
      </p>
      {href === null ? null : (
        <a
          className="mt-2 inline-flex text-sm underline"
          href={href}
          rel="noreferrer"
        >
          {t("openSource")}
        </a>
      )}
    </li>
  );
}

function ReviewInputs({
  review,
}: Readonly<{ review: StrategyFeedbackReviewView }>) {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  return (
    <section aria-labelledby={`feedback-review-${review.reviewId}-inputs`}>
      <h3
        className="font-medium"
        id={`feedback-review-${review.reviewId}-inputs`}
      >
        {t("inputsTitle")}
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("inputsSummary", {
          count: review.inputCount,
          cutoff: review.inputCutoff,
        })}
      </p>
      {review.sourceInputs.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("emptyInputs")}</p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {review.sourceInputs.map((input) => (
            <InputSource
              input={input}
              reviewId={review.reviewId}
              key={input.feedbackEventId}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Diff({ review }: Readonly<{ review: StrategyFeedbackReviewView }>) {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  if (review.outcome === "no_change") {
    return <p className="text-sm text-muted-foreground">{t("noChange")}</p>;
  }
  return (
    <section aria-labelledby={`feedback-review-${review.reviewId}-diff`}>
      <h3
        className="font-medium"
        id={`feedback-review-${review.reviewId}-diff`}
      >
        {t("diffTitle")}
      </h3>
      <ul className="mt-2 divide-y rounded-md border">
        {review.diffLines.map((line, index) => (
          <li className="p-3 text-sm" key={`${line.path}:${index}`}>
            <p className="font-medium">
              {t("diffItem", { number: index + 1 })}
            </p>
            <p className="mt-1 text-muted-foreground">
              {t("diffLine", {
                after: line.after ?? t("emptyValue"),
                before: line.before ?? t("emptyValue"),
                kind: t(`diffKinds.${diffKindMessageKeys[line.kind]}`),
              })}
            </p>
            <p className="mt-1 type-caption text-muted-foreground">
              {t("supportedBy", { count: line.sourceFeedbackEventIds.length })}
            </p>
            <ul className="mt-1 flex flex-wrap gap-2">
              {line.sourceFeedbackEventIds.map((id) => {
                const ordinal = review.sourceInputs.findIndex(
                  (input) => input.feedbackEventId === id,
                );
                return ordinal < 0 ? null : (
                  <li key={id}>
                    <a
                      className="underline"
                      href={`#feedback-${review.reviewId}-${id}`}
                    >
                      {t("feedbackReference", { number: ordinal + 1 })}
                    </a>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReviewWarnings({
  review,
}: Readonly<{ review: StrategyFeedbackReviewView }>) {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  if (review.warnings.length === 0) return null;
  return (
    <Alert variant="warning">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("warningsTitle")}</AlertTitle>
      <AlertDescription>
        <ul className="list-disc space-y-1 pl-4">
          {review.warnings.map((warning, index) => (
            <li key={`${warning.code}:${index}`}>{warning.message}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function ReviewActions({
  actionKeys,
  review,
  roleId,
  strategyRootLockVersion,
}: Readonly<{
  actionKeys: Readonly<{ accept: string; reject: string }>;
  review: StrategyFeedbackReviewView;
  roleId: string;
  strategyRootLockVersion: number | null;
}>) {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  const [dialog, setDialog] = useState<"accept" | "reject" | null>(null);
  const [acceptState, acceptAction, acceptPending] = useActionState(
    acceptStrategyFeedbackReviewAction,
    idleStrategyFeedbackReviewActionState,
  );
  const [rejectState, rejectAction, rejectPending] = useActionState(
    rejectStrategyFeedbackReviewAction,
    idleStrategyFeedbackReviewActionState,
  );
  const pending = acceptPending || rejectPending;
  const requiresWarningAcknowledgement = review.warnings.some(
    (warning) => warning.requiresAcknowledgement,
  );
  if (review.status !== "pending" || strategyRootLockVersion === null)
    return null;
  const common = (
    <>
      <input
        name="baseStrategyVersionId"
        type="hidden"
        value={review.baseStrategyVersionId}
      />
      <input
        name="completionRevisionId"
        type="hidden"
        value={review.completionRevisionId}
      />
      <input name="confirmed" type="hidden" value="true" />
      <input
        name="countsChecksum"
        type="hidden"
        value={review.countsChecksum}
      />
      <input
        name="reviewChecksum"
        type="hidden"
        value={review.reviewChecksum}
      />
      <input name="reviewId" type="hidden" value={review.reviewId} />
      <input name="roleId" type="hidden" value={roleId} />
      <input
        name="strategyRootLockVersion"
        type="hidden"
        value={strategyRootLockVersion}
      />
    </>
  );
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setDialog("accept")} type="button">
          {t("acceptOpen")}
        </Button>
        <Button
          onClick={() => setDialog("reject")}
          type="button"
          variant="outline"
        >
          {t("rejectOpen")}
        </Button>
      </div>
      <Dialog
        onOpenChange={(open) => !pending && setDialog(open ? dialog : null)}
        open={dialog !== null}
      >
        <DialogContent closeDisabled={pending}>
          <DialogHeader>
            <DialogTitle>
              {dialog === "accept" ? t("acceptTitle") : t("rejectTitle")}
            </DialogTitle>
            <DialogDescription>
              {dialog === "accept"
                ? t("acceptDescription", { outcome: review.outcome })
                : t("rejectDescription")}
            </DialogDescription>
          </DialogHeader>
          {dialog === "accept" ? (
            <form action={acceptAction} className="space-y-3">
              {common}
              <input
                name="idempotencyKey"
                type="hidden"
                value={actionKeys.accept}
              />
              {requiresWarningAcknowledgement ? (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    className="mt-1"
                    name="warningAcknowledged"
                    required
                    type="checkbox"
                    value="true"
                  />
                  <span>{t("warningAcknowledgement")}</span>
                </label>
              ) : (
                <input name="warningAcknowledged" type="hidden" value="false" />
              )}
              <label className="space-y-1 text-sm font-medium">
                {t("reasonLabel")}
                <Input maxLength={500} name="memberReason" required />
              </label>
              <ActionResult state={acceptState} />
              <DialogFooter>
                <DialogClose
                  render={<Button type="button" variant="outline" />}
                >
                  {t("cancel")}
                </DialogClose>
                <Button disabled={acceptPending} type="submit">
                  {acceptPending ? t("accepting") : t("accept")}
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <form action={rejectAction} className="space-y-3">
              {common}
              <input
                name="idempotencyKey"
                type="hidden"
                value={actionKeys.reject}
              />
              <input name="warningAcknowledged" type="hidden" value="false" />
              <label className="space-y-1 text-sm font-medium">
                {t("reasonLabel")}
                <Input maxLength={500} name="memberReason" required />
              </label>
              <ActionResult state={rejectState} />
              <DialogFooter>
                <DialogClose
                  render={<Button type="button" variant="outline" />}
                >
                  {t("cancel")}
                </DialogClose>
                <Button
                  disabled={rejectPending}
                  type="submit"
                  variant="destructive"
                >
                  {rejectPending ? t("rejecting") : t("reject")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ReviewCard({
  actionKeys,
  review,
  roleId,
  strategyRootLockVersion,
}: Readonly<{
  actionKeys: Readonly<{ accept: string; reject: string }> | undefined;
  review: StrategyFeedbackReviewView;
  roleId: string;
  strategyRootLockVersion: number | null;
}>) {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  const failure = review.status === "failed";
  return (
    <article className="space-y-4 rounded-md border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">{t("reviewTitle")}</p>
          <p className="type-caption text-muted-foreground">
            {review.createdAt}
          </p>
        </div>
        <Badge
          variant={
            failure || review.status === "stale" ? "warning" : "secondary"
          }
        >
          {t(`statuses.${review.status}`)}
        </Badge>
      </div>
      {failure ? (
        <Alert variant="warning">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("failedTitle")}</AlertTitle>
          <AlertDescription>{t("failure")}</AlertDescription>
        </Alert>
      ) : null}
      {review.status === "generating" ? (
        <Alert>
          <Clock3Icon aria-hidden="true" />
          <AlertTitle>{t("pendingTitle")}</AlertTitle>
          <AlertDescription>{t("pendingDescription")}</AlertDescription>
        </Alert>
      ) : null}
      {review.status === "stale" ? (
        <p className="text-sm text-muted-foreground">{t("stale")}</p>
      ) : null}
      <ReviewInputs review={review} />
      {review.status === "pending" || review.status === "accepted" ? (
        <>
          <ReviewWarnings review={review} />
          <Diff review={review} />
        </>
      ) : null}
      {review.status === "accepted" && review.outcome === "changed" ? (
        <Alert>
          <CheckCircle2Icon aria-hidden="true" />
          <AlertTitle>{t("acceptedTitle")}</AlertTitle>
          <AlertDescription>{t("approvalRequired")}</AlertDescription>
        </Alert>
      ) : null}
      {actionKeys === undefined ? null : (
        <ReviewActions
          actionKeys={actionKeys}
          review={review}
          roleId={roleId}
          strategyRootLockVersion={strategyRootLockVersion}
        />
      )}
    </article>
  );
}

export function StrategyFeedbackReviewPanel({
  actionIdempotencyKeys,
  requestIdempotencyKey,
  roleId,
  workspace,
}: Readonly<{
  actionIdempotencyKeys: Readonly<
    Record<string, Readonly<{ accept: string; reject: string }>>
  >;
  requestIdempotencyKey: string;
  roleId: string;
  workspace: StrategyFeedbackReviewWorkspace;
}>) {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  const [state, action, pending] = useActionState(
    requestStrategyFeedbackReviewAction,
    idleStrategyFeedbackReviewActionState,
  );
  const completion = workspace.latestCompletion;
  const canRequest =
    (workspace.reason === "ready" || workspace.reason === "stale") &&
    completion !== null &&
    workspace.currentStrategyVersionId !== null &&
    workspace.strategyRootLockVersion !== null;
  const isRetry = workspace.reviews.some(
    (review) =>
      review.status === "failed" ||
      review.status === "rejected" ||
      review.status === "stale",
  );
  return (
    <Card aria-labelledby="strategy-feedback-review-title">
      <CardHeader>
        <CardTitle>
          <h2 id="strategy-feedback-review-title">{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <Alert variant={canRequest ? "default" : "warning"}>
          <AlertTitle>{t("readinessTitle")}</AlertTitle>
          <AlertDescription>
            {t(`readiness.${workspace.reason}`)}
          </AlertDescription>
        </Alert>
        {canRequest && completion !== null ? (
          <form action={action} className="space-y-3">
            <input
              name="baseStrategyVersionId"
              type="hidden"
              value={workspace.currentStrategyVersionId ?? ""}
            />
            <input
              name="completionRevisionId"
              type="hidden"
              value={completion.completionRevisionId}
            />
            <input
              name="countsChecksum"
              type="hidden"
              value={completion.countsChecksum}
            />
            <input
              name="idempotencyKey"
              type="hidden"
              value={requestIdempotencyKey}
            />
            <input name="roleId" type="hidden" value={roleId} />
            <input
              name="sourcingRunId"
              type="hidden"
              value={completion.sourcingRunId}
            />
            <input
              name="strategyRootLockVersion"
              type="hidden"
              value={workspace.strategyRootLockVersion ?? ""}
            />
            <Button disabled={pending} type="submit">
              {pending ? t("requesting") : isRetry ? t("retry") : t("request")}
            </Button>
            <ActionResult state={state} />
          </form>
        ) : null}
        <div className="space-y-3">
          <h3 className="font-medium">{t("historyTitle")}</h3>
          {workspace.reviews.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("empty")}</p>
          ) : (
            workspace.reviews.map((review) => (
              <ReviewCard
                actionKeys={actionIdempotencyKeys[review.reviewId]}
                key={review.reviewId}
                review={review}
                roleId={roleId}
                strategyRootLockVersion={workspace.strategyRootLockVersion}
              />
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function StrategyFeedbackReviewPanelSkeleton() {
  const t = useTranslations("Product.Role.sourcing.feedbackReview");
  return (
    <Card aria-busy="true">
      <CardHeader>
        <CardTitle>{t("loading")}</CardTitle>
      </CardHeader>
    </Card>
  );
}

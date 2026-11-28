"use client";

import { linkedInReplyQuarantineNoteMaxLength } from "@provena/application";
import type { Route } from "next";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
} from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";

import type {
  LinkedInReviewErrorCode,
  ResolveLinkedInReviewActionState,
  ResolveLinkedInReviewInput,
} from "../linkedin-review-action-state";
import type { LinkedInReviewDetailView } from "../linkedin-review-view-model";
import { resolveLinkedInReviewAction } from "../triage-linkedin-review-actions";
import { triageHref } from "../triage-search-params";
import type { TriageRegionData } from "../view-model";
import { linkedInReviewRowSelector } from "./linkedin-review-list";
import { ThreadBackLink } from "./thread-header";
import { ThreadLoading } from "./thread-states";
import { useTriageRefresher } from "./triage-refresher";

async function resolve(
  input: ResolveLinkedInReviewInput,
): Promise<ResolveLinkedInReviewActionState> {
  try {
    return await resolveLinkedInReviewAction(input);
  } catch {
    return { code: "unavailable", status: "error" };
  }
}

/** Codes a fresh read answers: the panel offers Reload beside them. */
const reloadCodes: readonly LinkedInReviewErrorCode[] = [
  "already_resolved",
  "choice_not_offered",
  "conflict",
  "idempotency_conflict",
  "not_found",
];

/**
 * The Member's own resolution. It is held above the panel because the refresh
 * that follows reads the review as no longer pending; the outcome stays drawn
 * for that review instead of a not-found state.
 */
export type LinkedInReviewSettled =
  | Readonly<{ conversationHref: Route | null; kind: "linked" }>
  | Readonly<{ kind: "dismissed" }>;

/**
 * The thread pane's place for a selected LinkedIn review: its own region,
 * never a Triage thread. A failed read is not drawn as a missing review.
 */
export function LinkedInReviewPane({
  data,
  listHref,
  reviewId,
}: Readonly<{
  data: TriageRegionData<LinkedInReviewDetailView> | null;
  listHref: Route;
  /** The review the address names. */
  reviewId: string;
}>) {
  const t = useTranslations("Product.Triage.linkedinReview.panel");
  const headingId = useId();
  const [settled, setSettled] = useState<
    (LinkedInReviewSettled & { observationId: string }) | null
  >(null);
  if (settled !== null && settled.observationId !== reviewId) setSettled(null);
  const settledHere = settled !== null && settled.observationId === reviewId;
  let content;
  if (settledHere)
    content = (
      <LinkedInReviewOutcome
        headingId={headingId}
        listHref={listHref}
        settled={settled}
      />
    );
  else if (data === null) content = <ThreadLoading />;
  else if (data.status === "unavailable")
    content = <LinkedInReviewUnavailable />;
  else if (data.status === "not_found")
    content = <LinkedInReviewNotFound backHref={listHref} />;
  else
    content = (
      <LinkedInReviewPanel
        headingId={headingId}
        key={`${data.view.observationId}:${data.view.version}`}
        listHref={listHref}
        onSettled={(outcome) =>
          setSettled({ ...outcome, observationId: data.view.observationId })
        }
        review={data.view}
      />
    );
  const named = settledHere || data?.status === "ready";
  return (
    <section
      aria-label={named ? undefined : t("region")}
      aria-labelledby={named ? headingId : undefined}
      className="flex h-full min-h-0 flex-col"
    >
      {content}
    </section>
  );
}

/** The Member's resolution, drawn whatever the refreshed read now says. */
function LinkedInReviewOutcome({
  headingId,
  listHref,
  settled,
}: Readonly<{
  headingId: string;
  listHref: Route;
  settled: LinkedInReviewSettled;
}>) {
  const t = useTranslations("Product.Triage.linkedinReview.panel");
  const statusRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // The decision controls are gone; keep focus in the pane.
    statusRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <ThreadBackLink href={listHref} />
      <h2 className="type-section-title break-words" id={headingId}>
        {t("resolvedTitle")}
      </h2>
      <p
        className="type-body outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        ref={statusRef}
        role="status"
        tabIndex={-1}
      >
        {settled.kind === "linked" ? t("linked") : t("dismissed")}
      </p>
      {settled.kind === "linked" && settled.conversationHref === null ? (
        <p className="type-body text-muted-foreground">
          {t("conversationPending")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {settled.kind === "linked" && settled.conversationHref !== null ? (
          <Link
            className={buttonVariants({ variant: "outline" })}
            href={settled.conversationHref}
          >
            {t("openConversation")}
          </Link>
        ) : null}
        <Link className={buttonVariants({ variant: "ghost" })} href={listHref}>
          {t("backToUnmatched")}
        </Link>
      </div>
    </div>
  );
}

function LinkedInReviewUnavailable() {
  const t = useTranslations("Product.Triage");
  const { refreshNow } = useTriageRefresher();
  return (
    <div className="p-4">
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>
          {t("linkedinReview.panel.unavailableState")}
        </AlertDescription>
        <AlertAction>
          <Button
            onClick={refreshNow}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("states.tryAgain")}
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}

function LinkedInReviewNotFound({ backHref }: { backHref: Route }) {
  const t = useTranslations("Product.Triage");
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyDescription>
          {t("linkedinReview.panel.notFound")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          href={backHref}
        >
          {t("states.backToTriage")}
        </Link>
      </EmptyContent>
    </Empty>
  );
}

/** Exported for tests; the pane is the only caller. */
export type LinkedInReviewPanelResolver = (
  input: ResolveLinkedInReviewInput,
) => Promise<ResolveLinkedInReviewActionState>;

export function LinkedInReviewPanel({
  headingId,
  listHref,
  onSettled,
  resolver = resolve,
  review,
}: Readonly<{
  headingId: string;
  listHref: Route;
  onSettled: (outcome: LinkedInReviewSettled) => void;
  resolver?: LinkedInReviewPanelResolver;
  review: LinkedInReviewDetailView;
}>) {
  const t = useTranslations("Product.Triage.linkedinReview.panel");
  const format = useFormatter();
  const { refreshNow } = useTriageRefresher();
  const fieldId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [enrollmentId, setEnrollmentId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<"dismiss" | "link" | null>(null);
  const [error, setError] = useState<LinkedInReviewErrorCode | null>(null);
  const [chooseFirst, setChooseFirst] = useState(false);
  // One key per intent, so a retried press replays rather than doubles.
  const intentKey = useRef<{ key: string; signature: string } | null>(null);

  useEffect(() => {
    // Only a pressed row moves focus here; a deep link or refresh leaves it.
    if (document.activeElement?.closest(linkedInReviewRowSelector)) {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const noteTooLong =
    [...note.trim()].length > linkedInReplyQuarantineNoteMaxLength;

  async function submit(kind: "dismiss" | "link") {
    if (pending !== null) return;
    setError(null);
    if (kind === "link" && enrollmentId === null) {
      setChooseFirst(true);
      return;
    }
    if (kind === "dismiss" && noteTooLong) {
      setError("note_too_long");
      return;
    }
    const signature =
      kind === "link" ? `link:${enrollmentId}` : `dismiss:${note.trim()}`;
    if (intentKey.current?.signature !== signature) {
      intentKey.current = { key: crypto.randomUUID(), signature };
    }
    setPending(kind);
    const state = await resolver({
      enrollmentId: kind === "link" ? enrollmentId : null,
      expectedVersion: review.version,
      idempotencyKey: intentKey.current.key,
      kind,
      note: kind === "dismiss" ? note : "",
      observationId: review.observationId,
    });
    setPending(null);
    if (state.status === "linked") {
      onSettled({
        conversationHref: state.conversationReadable
          ? triageHref({ threadId: state.conversationId })
          : null,
        kind: "linked",
      });
    } else if (state.status === "dismissed") {
      onSettled({ kind: "dismissed" });
    } else {
      setError(state.code);
    }
  }

  const occurredAt = new Date(review.occurredAt);
  const chooseId = `${fieldId}-choose`;
  const errorId = `${fieldId}-error`;
  const noteId = `${fieldId}-note`;
  const noteInvalid = error === "note_too_long";
  const busy = pending !== null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <ThreadBackLink href={listHref} />
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            className="type-section-title break-words outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
          >
            {t("title")}
          </h2>
          <Badge variant="outline">{t("linkedin")}</Badge>
          <Badge variant="warning">{t("needsReview")}</Badge>
        </div>
        <p className="type-body text-muted-foreground">
          {t("received", {
            company: review.companyName,
            date: Number.isNaN(occurredAt.getTime())
              ? review.occurredAt
              : format.dateTime(occurredAt, "dayMonthTime"),
            role: review.roleTitle,
          })}
        </p>
      </header>

      <Alert role="note" variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription className="flex flex-col gap-1">
          <p className="font-medium">
            {t("status", { count: Math.max(review.choices.length, 1) })}
          </p>
          <p>{t("notAReply")}</p>
          <p>{t(`reasons.${review.reasonCode}`)}</p>
        </AlertDescription>
      </Alert>

      <div className="flex flex-col gap-2">
        <h3 className="type-label font-medium">{t("messageHeading")}</h3>
        {review.body === null ? (
          <p className="type-body text-muted-foreground">
            {t("bodyUnavailable")}
          </p>
        ) : (
          <p className="rounded-lg border bg-muted/50 p-3 type-body break-words whitespace-pre-wrap">
            {review.body}
          </p>
        )}
      </div>

      <>
        <div className="flex flex-col gap-3">
          <h3 className="type-label font-medium">{t("link.heading")}</h3>
          <p className="type-body text-muted-foreground">
            {t("link.description")}
          </p>
          {review.choices.length === 0 ? (
            <p className="type-body">{t("link.noChoices")}</p>
          ) : (
            <>
              <FieldSet className="min-w-0">
                <FieldLegend variant="label">{t("link.legend")}</FieldLegend>
                <RadioGroup
                  aria-describedby={chooseFirst ? chooseId : undefined}
                  aria-invalid={chooseFirst || undefined}
                  disabled={busy}
                  onValueChange={(value) => {
                    setChooseFirst(false);
                    setEnrollmentId(
                      review.choices.find(
                        (choice) => choice.enrollmentId === value,
                      )?.enrollmentId ?? null,
                    );
                  }}
                  value={enrollmentId}
                >
                  {review.choices.map((choice) => (
                    <Field key={choice.enrollmentId} orientation="horizontal">
                      <RadioGroupItem
                        aria-labelledby={`${fieldId}-${choice.enrollmentId}-label`}
                        id={`${fieldId}-${choice.enrollmentId}`}
                        value={choice.enrollmentId}
                      />
                      <FieldContent className="min-w-0">
                        <FieldLabel
                          className="break-words"
                          htmlFor={`${fieldId}-${choice.enrollmentId}`}
                          id={`${fieldId}-${choice.enrollmentId}-label`}
                        >
                          {t("link.choice", {
                            company: choice.companyName,
                            name: choice.candidateName,
                            role: choice.roleTitle,
                          })}
                        </FieldLabel>
                      </FieldContent>
                    </Field>
                  ))}
                </RadioGroup>
              </FieldSet>
              {chooseFirst ? (
                <p
                  className="type-body text-destructive"
                  id={chooseId}
                  role="alert"
                >
                  {t("link.chooseFirst")}
                </p>
              ) : null}
              <Button
                aria-busy={pending === "link" || undefined}
                className="self-start"
                disabled={busy}
                onClick={() => void submit("link")}
                type="button"
              >
                {pending === "link" ? t("link.pending") : t("link.confirm")}
              </Button>
            </>
          )}
        </div>

        <div className="flex flex-col gap-3">
          <h3 className="type-label font-medium">{t("dismiss.heading")}</h3>
          <p className="type-body text-muted-foreground">
            {t("dismiss.description")}
          </p>
          <Field>
            <FieldLabel htmlFor={noteId}>{t("dismiss.noteLabel")}</FieldLabel>
            <Textarea
              aria-describedby={noteInvalid ? errorId : undefined}
              aria-invalid={noteInvalid || undefined}
              disabled={busy}
              id={noteId}
              onChange={(event) => setNote(event.target.value)}
              value={note}
            />
          </Field>
          <Button
            aria-busy={pending === "dismiss" || undefined}
            className="self-start"
            disabled={busy}
            onClick={() => void submit("dismiss")}
            type="button"
            variant="outline"
          >
            {pending === "dismiss"
              ? t("dismiss.pending")
              : t("dismiss.confirm")}
          </Button>
        </div>

        {error === null ? null : (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription id={errorId}>
              {error === "note_too_long"
                ? t("errors.note_too_long", {
                    max: linkedInReplyQuarantineNoteMaxLength,
                  })
                : t(`errors.${error}`)}
            </AlertDescription>
            {reloadCodes.includes(error) ? (
              <AlertAction>
                <Button
                  onClick={refreshNow}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t("reload")}
                </Button>
              </AlertAction>
            ) : null}
          </Alert>
        )}
      </>
    </div>
  );
}

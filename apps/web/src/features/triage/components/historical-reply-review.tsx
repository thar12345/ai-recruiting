"use client";

import { useRef, useState, type RefObject } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  HistoricalReplyReview,
  HistoricalReplyReviewCandidate,
  LinkUnmatchedReplyActionState,
  DismissUnmatchedReplyActionState,
  ReviewHistoricalReplyActionState,
  ReviewHistoricalReplyInput,
} from "../triage-action-state";
import { reviewHistoricalReplyAction } from "../triage-unmatched-actions";
import type {
  TriageThreadConflict,
  TriageThreadViewModel,
} from "../view-model";
import {
  LinkConfirmDialog,
  type UnmatchedLinkOutcome,
} from "./unmatched-link-card";
import { NotACandidateDialog } from "./not-a-candidate-dialog";

async function review(
  input: ReviewHistoricalReplyInput,
): Promise<ReviewHistoricalReplyActionState> {
  try {
    return await reviewHistoricalReplyAction(input);
  } catch {
    return { status: "error", code: "unavailable" };
  }
}

function linkState(
  state: ReviewHistoricalReplyActionState,
): LinkUnmatchedReplyActionState {
  if (state.status === "reviewed")
    return { status: "linked", conversationId: state.conversationId };
  if (state.status === "error") {
    if (
      state.code === "candidate_not_eligible" ||
      state.code === "owner_inactive"
    )
      return { status: "stale" };
    return { status: "error", code: state.code };
  }
  return state;
}

function dismissState(
  state: ReviewHistoricalReplyActionState,
): DismissUnmatchedReplyActionState {
  if (state.status === "reviewed")
    return { status: "dismissed", triageLockVersion: state.triageLockVersion };
  if (state.status === "error") {
    if (
      state.code === "candidate_not_eligible" ||
      state.code === "owner_inactive"
    )
      return { status: "stale" };
    return { status: "error", code: state.code };
  }
  return state;
}

export function HistoricalReplyReviewControls({
  review: pendingReview,
  expectedLockVersion,
  model,
  onConflict,
  onLinked,
  onReload,
  settledFocusRef,
}: {
  review: HistoricalReplyReview;
  expectedLockVersion: number;
  model: TriageThreadViewModel;
  onConflict: (conflict: TriageThreadConflict) => void;
  onLinked: (outcome: UnmatchedLinkOutcome) => void;
  onReload: () => void;
  settledFocusRef: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("Product.Triage");
  const format = useFormatter();
  const [expanded, setExpanded] = useState(false);
  const [chosen, setChosen] = useState<HistoricalReplyReviewCandidate | null>(
    null,
  );
  const [dismissOpen, setDismissOpen] = useState(false);
  const [settled, setSettled] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const messageId = pendingReview.replyMessageId;
  function finish() {
    setChosen(null);
    setDismissOpen(false);
    setSettled(true);
    returnFocus.current = settledFocusRef.current;
    settledFocusRef.current?.focus({ preventScroll: true });
    onReload();
  }
  if (settled)
    return (
      <p
        className="type-caption text-muted-foreground"
        role="status"
        tabIndex={-1}
      >
        {t("historicalReview.reviewed")}
      </p>
    );
  return (
    <div className="flex min-w-0 flex-col gap-2 pb-3">
      <Button
        ref={reviewButton}
        aria-expanded={expanded}
        className="self-start"
        variant="outline"
        size="sm"
        type="button"
        onClick={() => setExpanded((value) => !value)}
      >
        {t("historicalReview.open")}
      </Button>
      {expanded ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>{t("historicalReview.title")}</CardTitle>
            <CardDescription>
              {t("historicalReview.description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-3">
            {pendingReview.candidates.length === 0 ? (
              <p className="type-caption text-muted-foreground">
                {t("historicalReview.empty")}
              </p>
            ) : (
              <ul
                aria-label={t("historicalReview.candidates")}
                className="flex min-w-0 flex-col divide-y divide-border"
              >
                {pendingReview.candidates.map((candidate) => (
                  <li
                    key={candidate.enrollmentId}
                    className="flex min-w-0 flex-wrap items-center gap-2 py-2"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <p className="type-body break-words">
                        {t("historicalReview.candidate", {
                          name: candidate.candidateName,
                          role: candidate.roleTitle,
                          company: candidate.companyName,
                        })}
                      </p>
                      <p className="type-caption break-words text-muted-foreground">
                        {candidate.enrolledAt === null
                          ? t("historicalReview.unknownEnrollment")
                          : t("historicalReview.enrolled", {
                              date: format.dateTime(
                                new Date(candidate.enrolledAt),
                                "dayMonthTime",
                              ),
                            })}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={t("historicalReview.link", {
                        name: candidate.candidateName,
                        role: candidate.roleTitle,
                      })}
                      onClick={(event) => {
                        returnFocus.current = event.currentTarget;
                        setChosen(candidate);
                      }}
                    >
                      {t("unmatched.link.confirm")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={(event) => {
                returnFocus.current = event.currentTarget;
                setDismissOpen(true);
              }}
            >
              {t("unmatched.notACandidate")}
            </Button>
          </CardContent>
        </Card>
      ) : null}
      <LinkConfirmDialog
        candidate={
          chosen === null
            ? null
            : {
                replyMessageId: messageId,
                candidate: {
                  candidacyId: chosen.candidacyId,
                  name: chosen.candidateName,
                  address: pendingReview.senderAddress,
                  currentTitle: null,
                  sameAddress: true,
                },
              }
        }
        model={model}
        onClose={() => setChosen(null)}
        onConflict={onConflict}
        onLinked={(outcome) => {
          setChosen(null);
          returnFocus.current = null;
          onLinked(outcome);
        }}
        onReload={() => {
          setChosen(null);
          onReload();
        }}
        returnFocusRef={returnFocus}
        {...(chosen === null
          ? {}
          : {
              historical: {
                enrollmentId: chosen.enrollmentId,
                expectedLockVersion,
                description: t("historicalReview.confirm", {
                  name: chosen.candidateName,
                  role: chosen.roleTitle,
                  company: chosen.companyName,
                }),
                submit: async (input) =>
                  linkState(
                    await review({
                      conversationId: model.thread.conversationId,
                      replyMessageId: messageId,
                      expectedLockVersion: input.expectedLockVersion,
                      idempotencyKey: input.idempotencyKey,
                      decision: {
                        kind: "link",
                        enrollmentId: chosen.enrollmentId,
                      },
                    }),
                  ),
              },
            })}
      />
      <NotACandidateDialog
        model={model}
        open={dismissOpen}
        onOpenChange={setDismissOpen}
        onConflict={onConflict}
        onReload={onReload}
        onSettled={(outcome) => {
          if (outcome === "done") finish();
          else {
            setDismissOpen(false);
            onReload();
          }
        }}
        returnFocusRef={returnFocus}
        historical={{
          replyMessageId: messageId,
          expectedLockVersion,
          submit: async (input) =>
            dismissState(
              await review({
                conversationId: model.thread.conversationId,
                replyMessageId: messageId,
                expectedLockVersion: input.expectedLockVersion,
                idempotencyKey: input.idempotencyKey,
                decision: { kind: "dismiss", note: input.note.trim() || null },
              }),
            ),
        }}
      />
    </div>
  );
}

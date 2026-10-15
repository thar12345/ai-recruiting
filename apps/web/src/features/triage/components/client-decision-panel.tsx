"use client";

import { useRef, useState, useTransition } from "react";
import type { SubmissionClientState } from "@provena/application";
import type { Route } from "next";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  MessagesSquareIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

import { recordSubmissionDecisionCorrectionAction } from "../submission-correction-actions";
import { triageMutationAttribute } from "./triage-page-props";
import { useTriageRefresher } from "./triage-refresher";

export function ClientDecisionPanel({
  introSentAt = null,
  roleId = null,
  schedulingUrl = null,
  state,
}: {
  introSentAt?: string | null;
  roleId?: string | null;
  schedulingUrl?: string | null;
  state: SubmissionClientState | null | undefined;
}) {
  const t = useTranslations("Product.Triage.client");
  const introT = useTranslations("Product.Triage.intro");
  const format = useFormatter();
  const { refreshNow } = useTriageRefresher();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [correctionDecision, setCorrectionDecision] = useState<
    "approve" | "pass"
  >("approve");
  const requestIntent = useRef<{
    submissionId: string;
    decision: "approve" | "pass";
    noteText: string;
    expectedLockVersion: number;
    idempotencyKey: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (state === null || state === undefined) return null;
  const currentState = state;
  const date = (at: string) => format.dateTime(new Date(at), "dayMonth");
  const decision = state.decision;
  const correction = state.correction;
  const actor = decision?.actorName ?? t("unknownClientPerson");
  const known = decision?.reasonCodes.includes("already_known") ?? false;
  const reasons = decision?.reasonLabels.join(", ") ?? "";
  const tone = decision?.decision === "pass" ? "warning" : "success";
  const effectiveDecision = correction?.decision ?? decision?.decision ?? null;

  function setDialogOpen(next: boolean) {
    if (!next) {
      requestIntent.current = null;
      setNote("");
      setCorrectionDecision("approve");
      setError(null);
    }
    setOpen(next);
  }

  function record() {
    if (note.trim() === "") {
      setError(t("correction.noteRequired"));
      return;
    }
    if (requestIntent.current?.submissionId !== currentState.submissionId) {
      requestIntent.current = null;
    }
    const request = requestIntent.current ?? {
      submissionId: currentState.submissionId,
      decision: correctionDecision,
      noteText: note,
      expectedLockVersion: currentState.lockVersion,
      idempotencyKey: crypto.randomUUID(),
    };
    requestIntent.current = request;
    start(async () => {
      const result = await recordSubmissionDecisionCorrectionAction(
        request,
      ).catch(() => ({
        status: "error" as const,
        code: "unavailable" as const,
      }));
      if (result.status === "success") {
        setDialogOpen(false);
        refreshNow();
      } else {
        if (
          result.status === "conflict" ||
          (result.status === "error" && result.code !== "unavailable")
        ) {
          requestIntent.current = null;
        }
        setError(
          t(
            result.status === "conflict"
              ? "correction.conflict"
              : result.code === "correction_not_supported" &&
                  correctionDecision === "pass"
                ? "correction.passAfterIntro"
                : "correction.failed",
          ),
        );
      }
    });
  }

  return (
    <div className="space-y-3">
      {decision === null ? null : (
        <Alert variant={tone} role="status">
          {decision.decision === "pass" ? (
            <CircleAlertIcon aria-hidden="true" />
          ) : (
            <CircleCheckIcon aria-hidden="true" />
          )}
          <AlertDescription className="space-y-2">
            <p>
              {decision.decision === "approve"
                ? t("approved", { actor, date: date(decision.occurredAt) })
                : reasons === ""
                  ? t("passedNoReasons", {
                      actor,
                      date: date(decision.occurredAt),
                    })
                  : t("passed", {
                      actor,
                      date: date(decision.occurredAt),
                      reasons,
                    })}
            </p>
            {decision.note === null ? null : (
              <p className="break-words whitespace-pre-wrap">
                {t("clientNote", { note: decision.note })}
              </p>
            )}
            {known ? (
              <p>
                {t("alreadyKnown", {
                  candidate: state.candidateName,
                  company: state.companyName,
                })}
              </p>
            ) : null}
            <Button
              size="sm"
              type="button"
              variant="link"
              onClick={() => setDialogOpen(true)}
              {...{ [triageMutationAttribute]: "" }}
            >
              {t("correction.open")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {correction === null ? null : (
        <Alert variant="info" role="status">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>
            {t("correction.recorded", {
              member: correction.memberName ?? t("unknownMember"),
              date: date(correction.occurredAt),
              company: state.companyName,
              decision:
                correction.decision === "approve"
                  ? t("correction.approveLower")
                  : t("correction.passLower"),
            })}
          </AlertDescription>
        </Alert>
      )}
      {effectiveDecision === "approve" &&
      introSentAt === null &&
      schedulingUrl === null ? (
        <Alert variant="warning" role="status">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>
            {introT("noSchedulingLink")}{" "}
            {roleId === null ? null : (
              <Link
                className="underline underline-offset-2"
                href={`/roles/${roleId}` as Route}
              >
                {introT("addSchedulingLink")}
              </Link>
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {introSentAt === null ? null : (
        <Alert variant="success" role="status">
          <CircleCheckIcon aria-hidden="true" />
          <AlertDescription>
            {introT("sent", { date: date(introSentAt) })}
          </AlertDescription>
        </Alert>
      )}
      <Dialog open={open} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("correction.title", { company: state.companyName })}
            </DialogTitle>
            <DialogDescription>{t("correction.description")}</DialogDescription>
          </DialogHeader>
          <fieldset className="space-y-2">
            <legend className="type-label">{t("correction.decision")}</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={correctionDecision === "approve"}
                onChange={() => {
                  setCorrectionDecision("approve");
                  requestIntent.current = null;
                }}
                name="correction-decision"
              />
              {t("correction.approve")}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={correctionDecision === "pass"}
                onChange={() => {
                  setCorrectionDecision("pass");
                  requestIntent.current = null;
                }}
                name="correction-decision"
              />
              {t("correction.pass")}
            </label>
          </fieldset>
          <label
            className="space-y-2 type-label"
            htmlFor="client-correction-note"
          >
            {t("correction.noteLabel", { company: state.companyName })}
            <Textarea
              id="client-correction-note"
              value={note}
              maxLength={4000}
              onChange={(event) => {
                setNote(event.target.value);
                requestIntent.current = null;
              }}
            />
          </label>
          {error === null ? null : (
            <p role="alert" className="type-caption text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogOpen(false)}
            >
              {t("correction.cancel")}
            </Button>
            <Button
              type="button"
              disabled={pending}
              aria-busy={pending || undefined}
              onClick={record}
              {...{ [triageMutationAttribute]: "" }}
            >
              {t("correction.record")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function ClientSlackThread({
  state,
}: {
  state: SubmissionClientState | null | undefined;
}) {
  const t = useTranslations("Product.Triage.client");
  const format = useFormatter();
  const common = useTranslations("Product.Common");
  if (!state || state.messages.length === 0) return null;
  return (
    <Sheet key={state.submissionId}>
      <SheetTrigger
        render={<Button type="button" size="sm" variant="outline" />}
      >
        <MessagesSquareIcon aria-hidden="true" data-icon="inline-start" />
        {t("thread.open")}
      </SheetTrigger>
      <SheetContent
        className="data-[side=right]:w-full motion-reduce:transition-none data-[side=right]:sm:max-w-xl"
        closeLabel={common("close")}
      >
        <SheetHeader className="border-b pr-12">
          <SheetTitle>{t("thread.title")}</SheetTitle>
          <SheetDescription>
            {t("thread.description", {
              candidate: state.candidateName,
              company: state.companyName,
            })}
          </SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-3 px-4 pb-4">
            <ol className="space-y-3">
              {state.messages.map((message) => (
                <li key={message.id} className="rounded-md border p-3">
                  <p className="type-caption text-muted-foreground">
                    {t("thread.by", {
                      actor: message.isBot
                        ? t("thread.bot")
                        : (message.actorName ?? t("unknownClientPerson")),
                      date: format.dateTime(
                        new Date(message.occurredAt),
                        "dayMonthTime",
                      ),
                    })}
                  </p>
                  <p className="type-body break-words whitespace-pre-wrap">
                    {message.bodyText}
                  </p>
                  {message.editedAt === null ? null : (
                    <p className="type-caption text-muted-foreground">
                      {t("thread.edited")}
                    </p>
                  )}
                  {message.deletedAt === null ? null : (
                    <p className="type-caption text-muted-foreground">
                      {t("thread.deleted")}
                    </p>
                  )}
                  {message.attachments.map((file) => (
                    <a
                      key={file.url}
                      className="block break-words underline underline-offset-2"
                      href={file.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {file.name}
                    </a>
                  ))}
                </li>
              ))}
            </ol>
            {state.messagesTruncated ? (
              <p className="type-caption text-muted-foreground">
                {t("thread.truncated")}
              </p>
            ) : null}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}

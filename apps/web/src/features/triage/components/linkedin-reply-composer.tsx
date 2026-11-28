"use client";

import { useEffect, useId, useRef, useState } from "react";

import { LoaderCircleIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import type { SendLinkedInTriageReplyActionState } from "../linkedin-reply-action-state";
import {
  linkedInReplyBodyLength,
  linkedInReplyBodyMaxLength,
  linkedInReplyBodyProblem,
  type LinkedInReplyBlockReason,
  type LinkedInReplyBodyProblem,
  type LinkedInReplyPanel,
} from "../linkedin-reply-view-model";
import { sendLinkedInTriageReplyAction } from "../triage-linkedin-reply-actions";
import type {
  TriageActionDisabledReason,
  TriageThreadViewModel,
} from "../view-model";
import { ActionReasonLine, linkedInReplyBlockText } from "./action-row";
import {
  triageDirtyAttribute,
  triageMutationAttribute,
} from "./triage-page-props";

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

export type LinkedInReplyComposerClose = "cancelled" | "queued" | "stale";

type ReadyPanel = Extract<LinkedInReplyPanel, { status: "ready" }>;

type InlineError =
  | Readonly<{ kind: "blocked"; reason: LinkedInReplyBlockReason }>
  | Readonly<{ kind: "changed" }>
  | Readonly<{ kind: "message"; text: string }>;

const unavailable = Object.freeze({
  code: "unavailable",
  status: "error",
} as const);

function errorText(
  code: Extract<
    SendLinkedInTriageReplyActionState,
    { status: "error" }
  >["code"],
  t: Translate,
): string {
  switch (code) {
    case "invalid":
    case "idempotency_conflict":
    case "not_found":
    case "not_enabled":
    case "unavailable":
      return t(`linkedinReply.errors.${code}`);
    case "body_empty":
      return t("linkedinReply.bodyEmpty");
    case "body_too_long":
      return t("linkedinReply.bodyTooLong", {
        max: linkedInReplyBodyMaxLength,
      });
    case "body_control":
      return t("linkedinReply.bodyControl");
  }
}

function bodyProblemText(
  problem: Exclude<LinkedInReplyBodyProblem, "empty">,
  t: Translate,
): string {
  return problem === "too_long"
    ? t("linkedinReply.bodyTooLong", { max: linkedInReplyBodyMaxLength })
    : t("linkedinReply.bodyControl");
}

export function toLinkedInBlockedReason(
  reason: LinkedInReplyBlockReason,
  model: TriageThreadViewModel,
): Extract<TriageActionDisabledReason, { kind: "linkedin_reply_blocked" }> {
  return Object.freeze({
    candidateName: model.thread.candidate?.name ?? null,
    companyName: model.thread.companyName,
    kind: "linkedin_reply_blocked",
    reason,
    senderName:
      model.linkedInReply?.status === "ready"
        ? model.linkedInReply.originalSenderDisplayName
        : null,
  });
}

/**
 * PRO-619's composer: plain text in the existing LinkedIn conversation, from
 * the original hiring manager's account. No subject, signature, intro or
 * assistant draft. Send queues durable intent only; the history's bubble says
 * what happened next, so nothing here ever reads as sent.
 */
export function LinkedInReplyComposer({
  model,
  onClose,
  onRefresh,
  panel,
  sendOff,
}: {
  model: TriageThreadViewModel;
  onClose: (result: LinkedInReplyComposerClose) => void;
  onRefresh: () => void;
  panel: ReadyPanel;
  /** Why Send is off right now, from the latest read; null while it is on. */
  sendOff: TriageActionDisabledReason | null;
}) {
  const t = useTranslations("Product.Triage");
  const headingId = useId();
  const bodyId = useId();
  const counterId = useId();
  const hintId = useId();
  const bodyErrorId = useId();
  const reasonId = useId();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const intent = useRef<{ key: string; text: string } | null>(null);
  const mounted = useRef(true);
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [emptyRefused, setEmptyRefused] = useState(false);
  const [error, setError] = useState<InlineError | null>(null);
  const { thread } = model;

  useEffect(() => {
    mounted.current = true;
    bodyRef.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, []);

  const length = linkedInReplyBodyLength(text);
  const problem = linkedInReplyBodyProblem(text);
  const shownProblem =
    problem === "empty" ? (emptyRefused ? "empty" : null) : problem;
  const sendDisabled = pending || sendOff !== null;

  /** One key per mount and text: a retry after `unavailable` replays it. */
  function idempotencyKey(): string {
    if (intent.current?.text !== text) {
      intent.current = { key: crypto.randomUUID(), text };
    }
    return intent.current.key;
  }

  async function send() {
    if (pending || sendOff !== null) return;
    setError(null);
    if (problem !== null) {
      if (problem === "empty") setEmptyRefused(true);
      bodyRef.current?.focus();
      return;
    }
    setPending(true);
    let state: SendLinkedInTriageReplyActionState;
    try {
      state = await sendLinkedInTriageReplyAction({
        bodyText: text,
        conversationId: thread.conversationId,
        expectedLatestMessageId: panel.latestMessageId,
        expectedLockVersion: panel.lockVersion,
        idempotencyKey: idempotencyKey(),
      });
    } catch {
      state = unavailable;
    }
    if (!mounted.current) return;
    setPending(false);
    switch (state.status) {
      case "queued":
        onClose("queued");
        return;
      case "stale":
        onClose("stale");
        return;
      case "changed":
        // The text stays; the next press carries the refreshed version.
        intent.current = null;
        setError({ kind: "changed" });
        onRefresh();
        return;
      case "blocked":
        setError({ kind: "blocked", reason: state.reason });
        onRefresh();
        return;
      case "error":
        if (state.code === "idempotency_conflict") intent.current = null;
        if (state.code === "not_found") onRefresh();
        if (state.code === "body_empty") setEmptyRefused(true);
        else setError({ kind: "message", text: errorText(state.code, t) });
    }
  }

  const inlineError =
    error === null
      ? null
      : error.kind === "changed"
        ? t("linkedinReply.changed")
        : error.kind === "blocked"
          ? linkedInReplyBlockText(
              toLinkedInBlockedReason(error.reason, model),
              t,
            )
          : error.text;
  const describedBy = [
    counterId,
    hintId,
    shownProblem === null ? null : bodyErrorId,
  ]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3"
      data-slot="triage-linkedin-reply-composer"
    >
      <form
        className="flex min-w-0 flex-col gap-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        {...{ [triageDirtyAttribute]: "true" }}
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="type-section-title" id={headingId}>
            {t("linkedinReply.heading")}
          </h3>
          <p className="type-caption break-words text-muted-foreground">
            {panel.originalSenderDisplayName === null
              ? t("linkedinReply.replyAsUnnamed")
              : t("linkedinReply.replyAs", {
                  sender: panel.originalSenderDisplayName,
                })}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <label className="type-label" htmlFor={bodyId}>
            {t("linkedinReply.bodyLabel")}
          </label>
          <Textarea
            aria-describedby={describedBy}
            aria-invalid={shownProblem === null ? undefined : true}
            disabled={pending}
            id={bodyId}
            onChange={(event) => {
              setEmptyRefused(false);
              setText(event.target.value);
            }}
            ref={bodyRef}
            rows={6}
            value={text}
          />
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <p className="type-caption text-muted-foreground" id={hintId}>
              {t("linkedinReply.plainText")}
            </p>
            <p
              className={
                problem === "too_long"
                  ? "type-caption text-destructive tabular-nums"
                  : "type-caption text-muted-foreground tabular-nums"
              }
              id={counterId}
            >
              {t("linkedinReply.counter", {
                count: length,
                max: linkedInReplyBodyMaxLength,
              })}
            </p>
          </div>
          {shownProblem === null ? null : (
            <p className="type-caption text-destructive" id={bodyErrorId}>
              {shownProblem === "empty"
                ? t("linkedinReply.bodyEmpty")
                : bodyProblemText(shownProblem, t)}
            </p>
          )}
        </div>

        {inlineError === null ? null : (
          <p className="type-caption text-destructive" role="alert">
            {inlineError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="type-caption text-muted-foreground sm:mr-auto">
            {t("linkedinReply.anyHour")}
          </p>
          <Button
            disabled={pending}
            onClick={() => onClose("cancelled")}
            type="button"
            variant="outline"
          >
            {t("linkedinReply.cancel")}
          </Button>
          <Button
            aria-busy={pending ? true : undefined}
            aria-describedby={sendOff === null ? undefined : reasonId}
            disabled={sendDisabled}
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
            {pending ? t("linkedinReply.pending") : t("linkedinReply.send")}
          </Button>
        </div>
        {sendOff === null ? null : (
          <ActionReasonLine
            id={reasonId}
            onReload={onRefresh}
            reason={sendOff}
          />
        )}
      </form>
    </section>
  );
}

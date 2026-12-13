"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";

import {
  sanitizeTriageReplyBody,
  triageDraftComplaintTextMaxLength,
  triageReplyBodyMaxLength,
  type TriageReplyBodyRefusalCode,
} from "@provena/domain";
import { LoaderCircleIcon, SparklesIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import type {
  ReplyDraft,
  ReplyDraftFailureReason,
  ReplyDraftView,
  RequestReplyDraftActionState,
  SendTriageReplyActionState,
  TriageReplyBlockReason,
} from "../triage-action-state";
import {
  discardReplyDraftAction,
  loadReplyDraftStateAction,
  requestReplyDraftAction,
  sendTriageReplyAction,
} from "../triage-reply-actions";
import {
  isTriageOwnerInactive,
  triageCandidateFirstName,
  type TriageActionDisabledReason,
  type TriageThreadViewModel,
} from "../view-model";
import { ActionReasonLine, actionReasonText } from "./action-row";
import {
  SubmitRegeneratePanel,
  type SubmitRegenerateComplaint,
} from "./submit-regenerate-panel";
import {
  triageDirtyAttribute,
  triageMutationAttribute,
} from "./triage-page-props";

/** The reply draft is polled this often while a job is live, as the note's is. */
export const replyDraftPollIntervalMs = 3_000;

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;

type Intent = { discriminator: string; key: string };

/**
 * The reply and where it came from, as the Submit note's composer: `base` is
 * the draft the text started from, a later draft replaces only unedited text,
 * and `hand` is Write it myself, or a refused send's kept text.
 */
type Composer = Readonly<{
  base: ReplyDraft | null;
  mode: "draft" | "hand" | "intro";
  text: string;
}>;

type InlineError =
  | Readonly<{ kind: "blocked"; reason: TriageActionDisabledReason }>
  | Readonly<{ kind: "changed" }>
  | Readonly<{ kind: "message"; text: string }>;

export type ReplyComposerClose = "discarded" | "queued" | "stale";

const unavailable = Object.freeze({
  code: "unavailable",
  status: "error",
} as const);

function intentKey(
  intent: RefObject<Intent | null>,
  discriminator: string,
): string {
  if (intent.current?.discriminator !== discriminator) {
    intent.current = { discriminator, key: crypto.randomUUID() };
  }
  return intent.current.key;
}

async function safely<State>(
  call: () => Promise<State>,
  onThrow: State,
): Promise<State> {
  try {
    return await call();
  } catch {
    return onThrow;
  }
}

function isEdited(composer: Composer): boolean {
  return composer.text !== (composer.base?.text ?? "");
}

function inboundCount(model: TriageThreadViewModel): number {
  return model.thread.messages.filter(
    (message) => message.direction === "inbound",
  ).length;
}

function failureText(reason: ReplyDraftFailureReason, t: Translate): string {
  switch (reason) {
    case "grounding_refused":
      return t("reply.groundingRefused");
    // The catch-all reason is the one member of the set that reads as a
    // tautology in the lead-in's slot, so it gets a sentence of its own.
    case "could_not_finish":
      return t("reply.failedNoReason");
    default:
      return t("reply.failed", { reason: t(`banners.failedReason.${reason}`) });
  }
}

function bodyProblemText(
  code: TriageReplyBodyRefusalCode,
  t: Translate,
): string {
  switch (code) {
    case "empty":
      return t("reply.empty");
    case "too_long":
      return t("reply.tooLong", { max: triageReplyBodyMaxLength });
    case "markup":
      return t("reply.markup");
    case "variable":
      return t("reply.variable");
  }
}

function blockedReason(
  reason: TriageReplyBlockReason,
  model: TriageThreadViewModel,
): TriageActionDisabledReason {
  switch (reason) {
    case "person_suppressed":
      return { companyName: model.thread.companyName, kind: reason };
    case "send_in_flight":
      return { kind: "reply_in_flight" };
    case "reply_send_disabled":
      return {
        kind: reason,
        mailboxAddress:
          model.thread.actionRow?.replyComposer?.sender?.address ?? null,
      };
    default:
      return { kind: reason };
  }
}

/** `body_empty` is reported in the body's own slot, so it is not here. */
function sendRefusalText(
  code: Exclude<
    Extract<SendTriageReplyActionState, { status: "error" }>["code"],
    "body_empty"
  >,
  t: Translate,
): string {
  switch (code) {
    case "not_enabled":
      return t("errors.notEnabled");
    case "not_found":
      return t("errors.notFound");
    case "invalid":
      return t("errors.invalid");
    case "body_markup":
      return t("reply.markup");
    case "body_too_long":
      return t("reply.tooLong", { max: triageReplyBodyMaxLength });
    case "body_variable":
      return t("reply.variable");
    case "idempotency_conflict":
    case "unavailable":
      // Nothing was being saved and nothing went out, so the Member's question
      // is whether the candidate received it: §J's TS58 voice, without a
      // reason the server did not give and without "below", because the kept
      // text is in the composer this line sits in.
      return t("reply.notSent");
  }
}

function regenerateRefusalText(
  code: Extract<RequestReplyDraftActionState, { status: "error" }>["code"],
  t: Translate,
): string {
  switch (code) {
    case "reason_required":
      return t("decisions.reasonRequired");
    case "text_too_long":
      return t("decisions.textTooLong", {
        max: triageDraftComplaintTextMaxLength,
      });
    case "invalid":
      return t("errors.invalid");
    case "not_enabled":
      return t("errors.notEnabled");
    case "not_found":
      return t("errors.notFound");
    case "idempotency_conflict":
    case "unavailable":
      return t("errors.unavailable");
  }
}

/**
 * §J: inline below the history, above the action row, which stays visible.
 * The reply is drafted while the composer is open and the draft read is polled
 * only while a job is live; unmounting stops it. Send only queues (TS34's
 * Sending… lasts until the server accepts the intent), and the pane collapses
 * the composer into TS57. A kept text (TS58) opens it by hand, with no draft.
 */
export function ReplyComposer({
  introTemplate,
  keptText,
  model,
  onClose,
  onRefresh,
  sendOff,
}: {
  /** A fixed, editable client-approved introduction; no AI draft is requested. */
  introTemplate?: string | null;
  /** A refused or failed send's text, opened by Edit and resend (TS58). */
  keptText: string | null;
  model: TriageThreadViewModel;
  onClose: (result: ReplyComposerClose) => void;
  /** Reads the thread again after the server said it moved. */
  onRefresh: () => void;
  /** Reply's reason while the read says it is off; Send stays off with it. */
  sendOff: TriageActionDisabledReason | null;
}) {
  const t = useTranslations("Product.Triage");
  const bodyId = useId();
  const bodyErrorId = useId();
  const linkHintId = useId();
  const footnoteId = useId();
  const sendReasonId = useId();
  const { thread } = model;
  const { conversationId } = thread;
  const composerFacts = thread.actionRow?.replyComposer ?? null;
  const sender = composerFacts?.sender ?? null;
  const senderName =
    sender === null ? null : `${sender.firstName} ${sender.lastName}`;
  const first =
    triageCandidateFirstName(thread.candidate?.name ?? null) ??
    t("people.theCandidate");

  const [draftView, setDraftView] = useState<ReplyDraftView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadCount, setLoadCount] = useState(0);
  const [requestFailure, setRequestFailure] =
    useState<ReplyDraftFailureReason | null>(null);
  const [requesting, setRequesting] = useState(false);
  // An archived Role's thread is answered by hand: the reply prompt does not
  // know the Role is closed, so the server drafts nothing for it.
  const [composer, setComposer] = useState<Composer>(
    introTemplate !== null && introTemplate !== undefined
      ? { base: null, mode: "intro", text: introTemplate }
      : keptText !== null
        ? { base: null, mode: "hand", text: keptText }
        : isTriageOwnerInactive(thread)
          ? { base: null, mode: "hand", text: "" }
          : { base: null, mode: "draft", text: "" },
  );
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const [regenerateError, setRegenerateError] = useState<string | null>(null);
  const [error, setError] = useState<InlineError | null>(null);
  // A server that read the body as empty is answering the field, not the send,
  // so it is reported where the body's other problems are.
  const [emptyRefused, setEmptyRefused] = useState(false);
  const [pending, setPending] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const regenerateRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"body" | "regenerate" | null>(null);
  const loadSequence = useRef(0);
  const loadInFlight = useRef(false);
  const firstDraftRequested = useRef(false);
  // The draft read is per candidacy, so its draft or job may answer another
  // thread or an older reply. Only those that answer the reply a send would
  // answer now are offered; a new draft is asked for only when none does.
  const answerableReplyMessageId =
    thread.actionRow?.replyComposer?.answerableReplyMessageId ?? null;
  const answerableRef = useRef(answerableReplyMessageId);
  const discardIntent = useRef<Intent | null>(null);
  const requestIntent = useRef<Intent | null>(null);
  const sendIntent = useRef<Intent | null>(null);
  const [openedInbound] = useState(() => inboundCount(model));
  const mounted = useRef(false);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    answerableRef.current = answerableReplyMessageId;
  }, [answerableReplyMessageId]);

  useEffect(() => {
    mounted.current = true;
    // It opens only on a press: Reply, or TS58's Edit and resend.
    bodyRef.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, []);

  // A read or request that answers after the composer closed settles nothing.
  const close = useCallback((result: ReplyComposerClose) => {
    if (mounted.current) onCloseRef.current(result);
  }, []);

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    const element =
      target === "regenerate"
        ? (regenerateRef.current ?? bodyRef.current)
        : bodyRef.current;
    element?.focus();
  });

  const requestDraft = useCallback(
    async (
      complaint: SubmitRegenerateComplaint | null,
      previousDraftId: string | null,
    ): Promise<RequestReplyDraftActionState> => {
      setRequesting(true);
      setRequestFailure(null);
      const idempotencyKey = intentKey(
        requestIntent,
        JSON.stringify([previousDraftId, complaint]),
      );
      const state = await safely(
        () =>
          requestReplyDraftAction({
            complaint,
            conversationId,
            idempotencyKey,
            previousDraftId,
          }),
        unavailable,
      );
      if (!mounted.current) return state;
      setRequesting(false);
      if (!(state.status === "error" && state.code === "unavailable")) {
        requestIntent.current = null;
      }
      loadSequence.current += 1;
      switch (state.status) {
        case "drafting":
          setDraftView((current) => ({
            draft: current?.draft ?? null,
            jobSourceReplyMessageId: answerableRef.current,
            kind: "drafting",
          }));
          break;
        case "failed":
          setRequestFailure(state.reason);
          break;
        case "stale":
          close("stale");
          break;
        case "error":
          // A regeneration's draft can be retired meanwhile; the regenerate
          // panel says so. Only a first draft's not_found means the thread.
          if (state.code === "not_found" && previousDraftId === null) {
            close("stale");
          }
          break;
      }
      return state;
    },
    [close, conversationId],
  );

  const requestFirstDraft = useCallback(async () => {
    const state = await requestDraft(null, null);
    if (state.status === "error" && state.code !== "not_found") {
      setRequestFailure("could_not_finish");
    }
  }, [requestDraft]);

  const load = useCallback(async () => {
    if (loadInFlight.current) return;
    loadInFlight.current = true;
    const sequence = ++loadSequence.current;
    const state = await safely(
      () => loadReplyDraftStateAction(conversationId),
      unavailable,
    );
    loadInFlight.current = false;
    if (!mounted.current) return;
    setLoadCount((count) => count + 1);
    if (sequence !== loadSequence.current) return;
    if (state.status === "stale") {
      close("stale");
      return;
    }
    if (state.status === "error") {
      if (state.code === "not_found") close("stale");
      else setLoadFailed(true);
      return;
    }
    setLoadFailed(false);
    const answerable = answerableRef.current;
    const seen = state.draft;
    const incoming =
      answerable !== null && seen.draft?.sourceReplyMessageId === answerable
        ? seen.draft
        : null;
    const jobAnswersThis =
      answerable !== null && seen.jobSourceReplyMessageId === answerable;
    // A live job anywhere on the candidacy is waited out: only one runs at a
    // time. A failure is shown only for a job on this reply.
    const view: ReplyDraftView =
      seen.kind === "drafting" || (seen.kind === "failed" && jobAnswersThis)
        ? { ...seen, draft: incoming }
        : {
            draft: incoming,
            jobSourceReplyMessageId: seen.jobSourceReplyMessageId,
            kind: "idle",
          };
    setDraftView(view);
    if (
      view.kind === "idle" &&
      incoming === null &&
      !firstDraftRequested.current
    ) {
      firstDraftRequested.current = true;
      void requestFirstDraft();
      return;
    }
    if (incoming === null || view.kind === "drafting") return;
    setComposer((current) => {
      if (
        current.mode !== "draft" ||
        incoming.draftId === current.base?.draftId
      ) {
        return current;
      }
      // Never replace text the Member changed.
      if (!isEdited(current) || current.text === incoming.text) {
        return { ...current, base: incoming, text: incoming.text };
      }
      return current.base === null ? current : { ...current, base: null };
    });
  }, [close, conversationId, requestFirstDraft]);

  const live = draftView?.kind === "drafting";
  const drafts = composer.mode === "draft";

  // Write it myself and a kept text are the Member's own, so nothing is read
  // or drafted for them. Otherwise the first read runs at once, later ones
  // only while a job is live.
  useEffect(() => {
    if (!drafts) return;
    if (loadCount > 0 && !live) return;
    const timer = setTimeout(
      () => void load(),
      loadCount === 0 ? 0 : replyDraftPollIntervalMs,
    );
    return () => clearTimeout(timer);
  }, [drafts, live, load, loadCount]);

  const failure: ReplyDraftFailureReason | null =
    composer.mode !== "draft"
      ? null
      : loadFailed
        ? "could_not_finish"
        : (requestFailure ??
          (draftView?.kind === "failed" ? draftView.reason : null));
  const drafting =
    composer.mode === "draft" &&
    (draftView === null
      ? !loadFailed
      : requesting || draftView.kind === "drafting");
  const edited = isEdited(composer);
  const waiting = drafting && !edited;
  const assistantDraft = composer.base !== null && !edited && !drafting;
  const latestDraftId =
    draftView?.draft?.draftId ?? composer.base?.draftId ?? null;
  const regenerateOffered =
    composer.mode === "draft" &&
    latestDraftId !== null &&
    !drafting &&
    !regenerateOpen &&
    failure === null;
  const writeItMyselfOffered = composer.mode === "draft";

  const sanitized = sanitizeTriageReplyBody(composer.text);
  const typedProblem =
    !sanitized.ok && sanitized.code !== "empty" ? sanitized.code : null;
  // Send is off while the browser reads the body as empty, so an empty body is
  // named only once the server has refused one; that reading wins over the
  // browser's, because it is the one that refused the send.
  const bodyProblem: TriageReplyBodyRefusalCode | null = emptyRefused
    ? "empty"
    : typedProblem;
  const wroteAgain = inboundCount(model) > openedInbound;
  const sendDisabled = pending || waiting || !sanitized.ok || sendOff !== null;

  function writeItMyself() {
    // An outstanding read must not start a draft after the Member opts out.
    loadSequence.current += 1;
    setComposer({ base: null, mode: "hand", text: "" });
    setRegenerateOpen(false);
    setRequestFailure(null);
    setEmptyRefused(false);
    pendingFocus.current = "body";
  }

  function tryAgain() {
    pendingFocus.current = "body";
    if (draftView === null) void load();
    else void requestFirstDraft();
  }

  async function regenerate(complaint: SubmitRegenerateComplaint) {
    if (latestDraftId === null) return;
    setRegenerateError(null);
    const state = await requestDraft(complaint, latestDraftId);
    if (!mounted.current) return;
    if (state.status !== "error") {
      setRegenerateOpen(false);
      pendingFocus.current = "body";
    } else {
      setRegenerateError(
        state.code === "not_found"
          ? t("reply.draftReplaced")
          : regenerateRefusalText(state.code, t),
      );
      if (state.code === "not_found") onRefresh();
    }
  }

  function discard() {
    // The composer goes at once; marking the draft discarded is best effort,
    // so a refusal (already sent or frozen on a send) changes nothing here.
    const draftId =
      composer.base?.draftId ??
      (composer.mode === "draft" ? (draftView?.draft?.draftId ?? null) : null);
    if (draftId !== null) {
      const idempotencyKey = intentKey(discardIntent, draftId);
      void safely(
        () => discardReplyDraftAction({ draftId, idempotencyKey }),
        unavailable,
      );
    }
    onClose("discarded");
  }

  async function request(
    draftId: string | null,
  ): Promise<SendTriageReplyActionState> {
    if (!sanitized.ok) return unavailable;
    const idempotencyKey = intentKey(
      sendIntent,
      JSON.stringify([
        sanitized.text,
        draftId,
        thread.triageLockVersion,
        composer.mode,
      ]),
    );
    const state = await safely(
      () =>
        sendTriageReplyAction({
          bodyText: composer.text,
          conversationId,
          draftId,
          expectedLockVersion: thread.triageLockVersion,
          idempotencyKey,
          intro: composer.mode === "intro",
        }),
      unavailable,
    );
    if (!(state.status === "error" && state.code === "unavailable")) {
      sendIntent.current = null;
    }
    return state;
  }

  async function send() {
    if (sendDisabled || !sanitized.ok) return;
    setError(null);
    setEmptyRefused(false);
    setPending(true);
    const draftId = composer.base?.draftId ?? null;
    let state = await request(draftId);
    if (
      mounted.current &&
      draftId !== null &&
      state.status === "error" &&
      state.code === "not_found"
    ) {
      // A regeneration can retire the draft the text started from. Nothing
      // was written, so the same text goes once more without that lineage,
      // under a fresh key because the request differs.
      setComposer((current) => ({ ...current, base: null }));
      state = await request(null);
    }
    if (!mounted.current) return;
    setPending(false);
    switch (state.status) {
      case "queued":
        close("queued");
        return;
      case "stale":
        close("stale");
        return;
      case "changed":
        // The candidate wrote again, or another Member moved the thread: the
        // text stays and the next press carries the refreshed version.
        setError({ kind: "changed" });
        onRefresh();
        return;
      case "blocked":
        setError({
          kind: "blocked",
          reason: blockedReason(state.reason, model),
        });
        return;
      case "error":
        // Never put the text away: a thread that is gone is drawn by the read.
        if (state.code === "not_found") onRefresh();
        if (state.code === "body_empty") setEmptyRefused(true);
        else
          setError({ kind: "message", text: sendRefusalText(state.code, t) });
    }
  }

  const errorText =
    error === null
      ? null
      : error.kind === "changed"
        ? wroteAgain
          ? null
          : t("reply.changed")
        : error.kind === "blocked"
          ? actionReasonText(error.reason, t)
          : error.text;

  return (
    <div
      aria-label={t("reply.region", {
        candidate: thread.candidate?.name ?? t("people.theCandidate"),
      })}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3"
      data-slot="triage-reply-composer"
      role="group"
    >
      <form
        className="flex min-w-0 flex-col gap-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        // §M: the list and counts pause while the composer is open, and the
        // open thread keeps polling so a new message is seen mid-typing.
        {...{ [triageDirtyAttribute]: "true" }}
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          {sender === null || senderName === null ? null : (
            <p className="type-label break-words">
              {t("reply.replyAs", {
                address: sender.address,
                name: senderName,
              })}{" "}
              <span className="type-caption text-muted-foreground">
                {t("reply.senderFixed")}
              </span>
            </p>
          )}
          {composerFacts?.subject == null ? null : (
            <p className="type-caption break-words text-muted-foreground">
              {composerFacts.subject}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="type-label" htmlFor={bodyId}>
              {t("reply.bodyLabel")}
            </label>
            {assistantDraft ? (
              <Badge variant="info">{t("reply.assistantDraft")}</Badge>
            ) : null}
            {composer.mode === "intro" ? (
              <>
                <Badge variant="info">{t("intro.templatePill")}</Badge>
                <span className="type-caption text-muted-foreground">
                  {t("intro.editFreely")}
                </span>
              </>
            ) : null}
          </div>
          {wroteAgain ? (
            <p className="type-caption text-warning" role="status">
              {t("reply.wroteAgain", { first })}
            </p>
          ) : null}
          <Textarea
            aria-busy={waiting ? true : undefined}
            aria-describedby={
              bodyProblem === null ? linkHintId : `${linkHintId} ${bodyErrorId}`
            }
            aria-invalid={bodyProblem === null ? undefined : true}
            disabled={pending}
            id={bodyId}
            onChange={(event) => {
              const text = event.target.value;
              setEmptyRefused(false);
              setComposer((current) => ({ ...current, text }));
            }}
            placeholder={waiting ? t("reply.drafting") : undefined}
            readOnly={waiting}
            ref={bodyRef}
            rows={6}
            value={composer.text}
          />
          <p className="type-caption text-muted-foreground" id={linkHintId}>
            {t("reply.linkHint")}
          </p>
          {bodyProblem === null ? null : (
            <p className="type-caption text-destructive" id={bodyErrorId}>
              {bodyProblemText(bodyProblem, t)}
            </p>
          )}
          {sender === null || composer.mode === "intro" ? null : (
            <p className="type-caption text-muted-foreground">
              {t("reply.closing", {
                company: thread.companyName ?? t("people.thisCompany"),
                name: senderName ?? "",
                title: sender.title,
              })}
            </p>
          )}

          {failure === null ? null : (
            <Alert variant="warning">
              <AlertDescription className="flex flex-col gap-2">
                <span>{failureText(failure, t)}</span>
                <span className="flex flex-wrap gap-2">
                  <Button
                    disabled={pending}
                    onClick={writeItMyself}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t("reply.writeItMyself")}
                  </Button>
                  <Button
                    disabled={pending || requesting}
                    onClick={tryAgain}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t("reply.tryAgain")}
                  </Button>
                </span>
              </AlertDescription>
            </Alert>
          )}

          {failure !== null ||
          (!regenerateOffered && !writeItMyselfOffered) ? null : (
            <div className="flex flex-wrap gap-2">
              {regenerateOffered ? (
                <Button
                  disabled={pending}
                  onClick={() => {
                    setRegenerateError(null);
                    setRegenerateOpen(true);
                  }}
                  ref={regenerateRef}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <SparklesIcon aria-hidden="true" data-icon="inline-start" />
                  {t("reply.regenerate")}
                </Button>
              ) : null}
              {writeItMyselfOffered ? (
                <Button
                  disabled={pending}
                  onClick={writeItMyself}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t("reply.writeItMyself")}
                </Button>
              ) : null}
            </div>
          )}
        </div>

        {regenerateOpen ? (
          <SubmitRegeneratePanel
            disabled={pending || requesting}
            draftKind="candidate_reply"
            error={regenerateError}
            onCancel={() => {
              setRegenerateOpen(false);
              pendingFocus.current = "regenerate";
            }}
            onConfirm={(complaint) => void regenerate(complaint)}
          />
        ) : null}

        {errorText === null ? null : (
          <p className="type-caption text-destructive" role="alert">
            {errorText}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* Both sentences describe what pressing Send does, so they sit in
              Send's own description rather than at the end of the caption
              about the composed signature. */}
          <p
            className="type-caption text-muted-foreground sm:mr-auto"
            id={footnoteId}
          >
            {t("reply.doesNotRestartSequence")} {t("reply.suppressionChecked")}
          </p>
          {composer.mode === "intro" ? null : (
            <Button
              disabled={pending}
              onClick={discard}
              type="button"
              variant="outline"
            >
              {t("reply.discard")}
            </Button>
          )}
          <Button
            aria-busy={pending ? true : undefined}
            aria-describedby={
              sendOff === null ? footnoteId : `${footnoteId} ${sendReasonId}`
            }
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
            {pending ? t("reply.pending") : t("reply.send")}
          </Button>
        </div>
        {sendOff === null ? null : (
          <ActionReasonLine
            id={sendReasonId}
            onReload={onRefresh}
            reason={sendOff}
          />
        )}
      </form>
    </div>
  );
}

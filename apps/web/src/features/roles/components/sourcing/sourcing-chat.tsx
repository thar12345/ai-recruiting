"use client";

import {
  useActionState,
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";
import { useTranslations } from "next-intl";
import {
  AlertCircleIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  SparklesIcon,
  SquareIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";

import {
  answerSourcingChatQuestionsAction,
  sendSourcingMessageAction,
  stopSourcingMessageAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingChatActionState,
  idleSourcingChatAnswerActionState,
  idleSourcingChatStopActionState,
  type SourcingChatActionErrorCode,
  type SourcingChatActionState,
  type SourcingChatAnswerActionErrorCode,
  type SourcingChatAnswerActionState,
  type SourcingChatStopActionErrorCode,
  type SourcingChatStopActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingChatAnswerView,
  SourcingChatEstimateView,
  SourcingChatPreviewView,
  SourcingChatQuestionView,
  SourcingChatTurnView,
  SourcingChatWebSourceView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import { cn } from "@/lib/utils";

import { currentRoleText } from "./sourcing-current-role-text";
import { useSourcingPollHold } from "./sourcing-status-poller";

// A bare JSX string literal is refused by `react/jsx-no-literals`
// (`noStrings: true`); referencing this constant keeps the separator an
// identifier expression rather than a literal child.
const middot = " · ";

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree, following `sourcing-strategy.tsx`.
type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

/**
 * Six named failure states plus one generic fallback for everything else,
 * including `sourcing_chat_base_stale`: the card names what it knows and
 * reads an unrecognised or reconciliation-only code the same honest way.
 */
function errorText(t: Translate, errorCode: string): string {
  switch (errorCode) {
    case "configuration_unavailable":
      return t("chat.errors.configurationUnavailable");
    case "provider_credits_exhausted":
      return t("chat.errors.providerCreditsExhausted");
    case "provider_refused":
      return t("chat.errors.providerRefused");
    case "provider_timeout":
      return t("chat.errors.providerTimeout");
    case "sourcing_chat_output_invalid":
      return t("chat.errors.outputInvalid");
    case "workflow_retries_exhausted":
      return t("chat.errors.workflowRetriesExhausted");
    default:
      return t("chat.errors.unknown");
  }
}

const sendErrorKeys = {
  "invalid-request": "chat.sendError.invalidRequest",
  "not-found": "chat.sendError.notFound",
  "role-brain-not-approved": "chat.sendError.roleBrainNotApproved",
  "role-locked": "chat.sendError.roleLocked",
  "turn-in-flight": "chat.sendError.turnInFlight",
  unavailable: "chat.sendError.unavailable",
} as const satisfies Record<SourcingChatActionErrorCode, string>;

const stopErrorKeys = {
  "already-finished": "chat.stopError.alreadyFinished",
  "invalid-request": "chat.stopError.invalidRequest",
  "not-found": "chat.stopError.notFound",
  "role-locked": "chat.stopError.roleLocked",
  unavailable: "chat.stopError.unavailable",
} as const satisfies Record<SourcingChatStopActionErrorCode, string>;

function MemberBubble({ message, t }: { message: string; t: Translate }) {
  return (
    <li className="flex flex-col items-end gap-1">
      <span className="sr-only">{t("chat.memberLabel")}</span>
      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 type-body text-primary-foreground">
        {message}
      </div>
    </li>
  );
}

function AgentBubble({
  children,
  t,
  variant = "default",
}: {
  children: React.ReactNode;
  t: Translate;
  variant?: "default" | "error";
}) {
  return (
    <li className="flex flex-col items-start gap-1">
      <span className="sr-only">{t("chat.agentLabel")}</span>
      <div
        className={cn(
          "max-w-[85%] rounded-2xl rounded-bl-sm border px-3 py-2 type-body",
          variant === "error"
            ? "border-destructive/30 bg-destructive/5 text-destructive"
            : "bg-muted text-foreground",
        )}
      >
        {children}
      </div>
    </li>
  );
}

/**
 * The agent's stated assumptions, at most eight, folded behind an "N
 * assumptions" toggle beside its reply. Collapsed by default every time: the
 * state is local, and the turn's key keeps it across a refresh.
 */
function AssumptionsList({
  assumptions,
  t,
}: {
  assumptions: readonly string[];
  t: Translate;
}) {
  const [open, setOpen] = useState(false);
  if (assumptions.length === 0) return null;
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="mt-2 border-t border-border/60 pt-2"
    >
      <CollapsibleTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            className="-ml-2 type-caption font-semibold text-muted-foreground"
          />
        }
      >
        {t("chat.assumptionsToggle", { count: assumptions.length })}
        <ChevronDownIcon
          aria-hidden="true"
          className={open ? "rotate-180" : undefined}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul
          aria-label={t("chat.assumptionsLabel")}
          className="mt-1 list-disc space-y-0.5 pl-4 type-caption text-muted-foreground"
        >
          {assumptions.map((assumption, index) => (
            <li key={index}>{assumption}</li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * F12 (PRO-262). Every page this turn's hosted `web_search` rounds
 * consulted, hidden entirely when empty. A source is an external link only
 * -- its title when the provider named one, its hostname otherwise -- never
 * rendered as though it were part of the agent's own reply.
 */
function WebSourcesList({
  sources,
  t,
}: {
  sources: readonly SourcingChatWebSourceView[];
  t: Translate;
}) {
  if (sources.length === 0) return null;
  return (
    <div className="mt-2 border-t border-border/60 pt-2">
      <span className="type-caption font-semibold text-muted-foreground">
        {t("chat.webSources.label")}
      </span>
      <ul
        aria-label={t("chat.webSources.label")}
        className="mt-1 space-y-0.5 type-caption text-muted-foreground"
      >
        {sources.map((source, index) => {
          const label =
            source.title ??
            (() => {
              try {
                return new URL(source.url).hostname;
              } catch {
                return source.url;
              }
            })();
          return (
            <li key={index}>
              <a
                aria-label={t("chat.webSources.linkLabel", { title: label })}
                className="inline-flex items-center gap-1 underline underline-offset-2"
                href={source.url}
                rel="noopener noreferrer"
                target="_blank"
              >
                {label}
                <ExternalLinkIcon aria-hidden="true" className="size-3" />
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * F9 (PRO-259). "About {count} people match" plus a compact labelled list of
 * real sample profiles for the preview_people call this turn kept -- its
 * compiled filters equal the final saved spec's own, so this is display
 * evidence about the spec that was actually saved, not a stale draft.
 */
function PreviewSampleList({
  preview,
  t,
}: {
  preview: SourcingChatPreviewView;
  t: Translate;
}) {
  if (preview.matchCount === null && preview.samples.length === 0) return null;
  return (
    <div className="mt-2 border-t border-border/60 pt-2">
      {preview.matchCount === null ? null : (
        <p className="type-caption font-semibold text-muted-foreground">
          {preview.matchCountRelation === null
            ? t("chat.preview.matchCount", {
                count: String(preview.matchCount),
              })
            : t("chat.preview.matchCountAtLeast", {
                count: String(preview.matchCount),
              })}
        </p>
      )}
      {preview.samples.length === 0 ? null : (
        <ul
          aria-label={t("chat.preview.label")}
          className="mt-1 space-y-1 type-caption text-muted-foreground"
        >
          {preview.samples.map((sample, index) => (
            <li key={index}>
              <span className="font-medium text-foreground">
                {sample.fullName}
              </span>
              {middot}
              {currentRoleText(sample) ?? t("chat.preview.noCurrentRole")}
              {sample.linkedinUrl === null ? null : (
                <>
                  {middot}
                  <a
                    className="underline underline-offset-2"
                    href={sample.linkedinUrl}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {t("chat.preview.linkedinLink", {
                      name: sample.fullName,
                    })}
                  </a>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Null exactly when the sample's pool size is unknown. */
function estimatePoolText(
  t: Translate,
  estimate: SourcingChatEstimateView,
): string | null {
  if (estimate.totalCount === null) return null;
  if (estimate.totalCountRelation === null) {
    return t("chat.estimate.pool", { count: estimate.totalCount });
  }
  return t("chat.estimate.poolAtLeast", { count: estimate.totalCount });
}

/**
 * S4 (PRO-304). "~18,500 in pool · 24% of a 100-person sample pass · about 13
 * credits for 50 matches", from one `estimate_checklist` sample this turn
 * kept. `matchCount === 0` reads as an honest "no matches" line instead of a
 * misleading "0%", since `projectSourcingChecklistScan` also has nothing to
 * project from a zero rate.
 */
function EstimateSummary({
  estimate,
  t,
}: {
  estimate: SourcingChatEstimateView;
  t: Translate;
}) {
  const poolText = estimatePoolText(t, estimate);
  const pct =
    estimate.sampleSize > 0
      ? Math.round((estimate.matchCount / estimate.sampleSize) * 100)
      : 0;
  const matchRateText =
    estimate.matchCount === 0
      ? t("chat.estimate.noMatches", { sampleSize: estimate.sampleSize })
      : t("chat.estimate.matchRate", { pct, sampleSize: estimate.sampleSize });
  const projectionText =
    estimate.projection === null
      ? null
      : t("chat.estimate.projection", {
          credits: Math.round(estimate.projection.creditsMilli / 1000),
          matches: estimate.projection.requestedMatchCount,
        });
  const coveredCompanyCount =
    estimate.companyFacts.cached + estimate.companyFacts.fetched;

  return (
    <div className="mt-2 border-t border-border/60 pt-2">
      <p className="type-caption font-semibold text-muted-foreground">
        {poolText === null ? null : poolText}
        {poolText === null ? null : middot}
        {matchRateText}
        {projectionText === null ? null : middot}
        {projectionText}
      </p>
      {estimate.companyFacts.needed > 0 &&
      estimate.companyFacts.unfetched > 0 ? (
        <p className="type-caption text-muted-foreground">
          {t("chat.estimate.companyCoveragePartial", {
            fetched: coveredCompanyCount,
            needed: estimate.companyFacts.needed,
          })}
        </p>
      ) : null}
    </div>
  );
}

const answerErrorKeys = {
  "answers-invalid": "answersInvalid",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "question-turn-stale": "questionTurnStale",
  "role-brain-not-approved": "roleBrainNotApproved",
  "role-locked": "roleLocked",
  "turn-in-flight": "turnInFlight",
  unavailable: "unavailable",
} as const satisfies Record<SourcingChatAnswerActionErrorCode, string>;

/**
 * S4 (PRO-304). Once answered, the chosen labels read-only -- the answers
 * come from the next turn's own resolved `answers`, never re-derived from
 * this turn's own bundle.
 */
function AnsweredQuestions({
  answers,
  t,
}: {
  answers: readonly SourcingChatAnswerView[];
  t: Translate;
}) {
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-border/60 pt-2">
      {answers.map((answer) => (
        <div key={answer.questionId} className="type-body">
          <p className="font-medium">{answer.prompt}</p>
          <p className="type-caption text-muted-foreground">
            {t("chat.questions.yourAnswer", { label: answer.label })}
          </p>
        </div>
      ))}
    </div>
  );
}

/**
 * S4 (PRO-304). One bundled clarifying question the agent asks instead of
 * guessing: one fieldset/legend radio group per question, with the default
 * preselected, and a single Submit posting `answerSourcingChatQuestionsAction`.
 * `canAnswer` (the door the parent already computes: this is the Role's
 * newest turn, no turn is active, and the Role and Brain allow sending) is
 * the one business gate; `superseded` only changes the caption shown beneath
 * a bundle nobody answered before the Member sent a later message.
 */
function QuestionBundle({
  canAnswer,
  questions,
  questionTurnId,
  roleId,
  superseded,
  t,
  threadId,
}: {
  canAnswer: boolean;
  questions: readonly SourcingChatQuestionView[];
  questionTurnId: string;
  roleId: string;
  superseded: boolean;
  t: Translate;
  threadId: string;
}) {
  const [selections, setSelections] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      questions.map((question) => [question.id, question.defaultOptionId]),
    ),
  );
  const [state, formAction, isPending] = useActionState(
    (previousState: SourcingChatAnswerActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return answerSourcingChatQuestionsAction(previousState, formData);
    },
    idleSourcingChatAnswerActionState,
  );
  useSourcingPollHold(isPending);
  const interactive = canAnswer && !isPending;
  const feedback =
    state.status === "error"
      ? t(`chat.answerError.${answerErrorKeys[state.code]}`)
      : null;

  return (
    <div className="mt-2 flex flex-col gap-3 border-t border-border/60 pt-2">
      <form
        aria-label={t("chat.questions.formLabel")}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const formData = new FormData();
          formData.set("roleId", roleId);
          formData.set("threadId", threadId);
          formData.set("questionTurnId", questionTurnId);
          formData.set(
            "answers",
            JSON.stringify(
              questions.map((question) =>
                Object.freeze({
                  optionId: selections[question.id] ?? question.defaultOptionId,
                  questionId: question.id,
                }),
              ),
            ),
          );
          formAction(formData);
        }}
      >
        {questions.map((question) => (
          <FieldSet key={question.id}>
            <FieldLegend variant="label">{question.prompt}</FieldLegend>
            <RadioGroup
              disabled={!interactive}
              onValueChange={(value) =>
                setSelections((previous) =>
                  Object.freeze({ ...previous, [question.id]: value }),
                )
              }
              value={selections[question.id] ?? question.defaultOptionId}
            >
              {question.options.map((option) => (
                <label
                  key={option.id}
                  className="flex items-center gap-2 type-body"
                >
                  <RadioGroupItem value={option.id} />
                  {option.label}
                </label>
              ))}
            </RadioGroup>
          </FieldSet>
        ))}
        <Button disabled={!interactive} size="sm" type="submit">
          {isPending
            ? t("chat.questions.submitting")
            : t("chat.questions.submit")}
        </Button>
      </form>
      {superseded ? (
        <p className="type-caption text-muted-foreground">
          {t("chat.questions.superseded")}
        </p>
      ) : null}
      {feedback === null ? null : (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{feedback}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function ThinkingBubble({ label, t }: { label: string; t: Translate }) {
  return (
    <li className="flex flex-col items-start gap-1">
      <span className="sr-only">{t("chat.agentLabel")}</span>
      <div className="flex max-w-[85%] items-center gap-2 rounded-2xl rounded-bl-sm border bg-muted px-3 py-2 type-body text-muted-foreground">
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-3.5 animate-spin motion-reduce:animate-none"
        />
        {label}
      </div>
    </li>
  );
}

function TurnBubbles({
  // S4 (PRO-304). Non-null exactly when the very next turn in the transcript
  // already resolved this turn's own bundle -- `answers` never points back at
  // the question turn it answered, so the parent hands the pairing down
  // rather than re-deriving it here.
  answeringAnswers,
  canAnswerQuestions,
  onResend,
  questionsSuperseded,
  resendDisabled,
  resendPending,
  roleId,
  t,
  threadId,
  turn,
}: {
  answeringAnswers: readonly SourcingChatAnswerView[] | null;
  canAnswerQuestions: boolean;
  onResend: (message: string) => void;
  /** True once a later turn exists on the Role: this bundle is no longer the
   * newest and can never be answered, whether or not it ever was. */
  questionsSuperseded: boolean;
  resendDisabled: boolean;
  resendPending: boolean;
  roleId: string;
  t: Translate;
  threadId: string;
  turn: SourcingChatTurnView;
}) {
  return (
    <>
      <MemberBubble message={turn.memberMessage} t={t} />
      {turn.status === "succeeded" && turn.agentReply !== null ? (
        <AgentBubble t={t}>
          <p>{turn.agentReply}</p>
          <AssumptionsList assumptions={turn.assumptions} t={t} />
          <WebSourcesList sources={turn.webSources} t={t} />
          {turn.preview === null ? null : (
            <PreviewSampleList preview={turn.preview} t={t} />
          )}
          {turn.estimate === null ? null : (
            <EstimateSummary estimate={turn.estimate} t={t} />
          )}
          {turn.questions === null ? null : answeringAnswers !== null ? (
            <AnsweredQuestions answers={answeringAnswers} t={t} />
          ) : (
            <QuestionBundle
              canAnswer={canAnswerQuestions}
              questions={turn.questions}
              questionTurnId={turn.id}
              roleId={roleId}
              superseded={questionsSuperseded}
              t={t}
              threadId={threadId}
            />
          )}
        </AgentBubble>
      ) : null}
      {turn.status === "failed" || turn.status === "dead_lettered" ? (
        <AgentBubble t={t} variant="error">
          <div className="flex items-start gap-2">
            <AlertCircleIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
            />
            <div className="flex flex-col items-start gap-2">
              <span>{errorText(t, turn.errorCode ?? "")}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={resendDisabled || resendPending}
                onClick={() => onResend(turn.memberMessage)}
              >
                {resendPending ? t("chat.resending") : t("chat.resend")}
              </Button>
            </div>
          </div>
        </AgentBubble>
      ) : null}
    </>
  );
}

/**
 * The Sourcing tab's chat: send a message, watch a thinking bubble, and see
 * the agent's reply and new chips appear once the worker answers it. F3's
 * agent is a canned, provider-free stand-in; F4 replaces only what answers,
 * never this plumbing.
 */
export function SourcingChat({
  archived: roleArchived,
  view,
}: {
  archived: boolean;
  view: SourcingWorkspaceView;
}) {
  // PRO-327: an archived chat is as read-only as an archived Role, with its
  // own reason (Restore, not "this Role is archived").
  const archived = roleArchived || view.threadArchived;
  const t = useTranslations("Product.Role.sourcing");
  const [message, setMessage] = useState("");
  // The Member's own message is painted on the current frame through
  // `useOptimistic`: a plain `useState` setter called in the same event as
  // the action dispatch below is deferred until that action's transition
  // settles. The transition ends only after the request door has answered
  // and the route's revalidated tree has been applied, so by the time the
  // optimistic value is dropped `view.turns` already carries the persisted
  // turn and the bubble never flashes back to the empty state.
  const [optimisticMessage, setOptimisticMessage] = useOptimistic<
    string | null
  >(null);
  // `useOptimistic`'s setter only paints ahead of a transition when it is
  // called inside one; `startTransition` here is what gives it that scope
  // around dispatching `formAction`, not a source of `isPending` itself
  // (`useActionState` already tracks that from the same dispatch).
  const [, startMessageTransition] = useTransition();
  const [state, formAction, isPending] = useActionState(
    (previousState: SourcingChatActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return sendSourcingMessageAction(previousState, formData);
    },
    idleSourcingChatActionState,
  );

  const pendingMessage = optimisticMessage;
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const restoreFocusRef = useRef(false);
  // A stop refusal belongs to the press that caused it, so the next send
  // clears it rather than leaving it beside an unrelated turn.
  const [stopFeedbackDismissed, setStopFeedbackDismissed] = useState(false);
  const [stopState, stopAction, isStopPending] = useActionState(
    async (previousState: SourcingChatStopActionState, formData: FormData) => {
      setStopFeedbackDismissed(false);
      const result = await stopSourcingMessageAction(previousState, formData);
      if (result.status === "stopped") {
        // A stopped message is as if it was never sent: its words go back to
        // the composer, unless the Member has already started something new.
        if (result.memberMessage !== null) {
          const restored = result.memberMessage;
          setMessage((current) => (current.trim() === "" ? restored : current));
        }
        restoreFocusRef.current = true;
      }
      return result;
    },
    idleSourcingChatStopActionState,
  );

  const canSend =
    !archived &&
    view.brainApproved &&
    !view.hasActiveTurn &&
    !isPending &&
    pendingMessage === null;

  // The composer is disabled while a turn runs, so focus can only return to it
  // once the stopped turn has left the page.
  useEffect(() => {
    if (canSend && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      composerRef.current?.focus();
    }
  }, [canSend]);

  // The request action refreshes the route when it queues the work, but the
  // workflow answers it later: the tab's status poller watches the turn, and
  // waits while this send or stop is pending.
  useSourcingPollHold(isPending || pendingMessage !== null || isStopPending);

  const resend = (previousMessage: string) => {
    const formData = new FormData();
    formData.set("roleId", view.roleId);
    formData.set("threadId", view.threadId ?? "");
    formData.set("message", previousMessage);
    formData.set("idempotencyKey", crypto.randomUUID());
    startMessageTransition(() => {
      setOptimisticMessage(previousMessage);
      formAction(formData);
    });
  };

  // Send, Enter and Resend all dispatch the action directly rather than
  // through a native form submission, so the three share one path and one
  // optimistic bubble; the chat needs JavaScript for its poll regardless.
  const sendMessage = () => {
    const trimmed = message.trim();
    if (trimmed.length === 0) return;
    const formData = new FormData();
    formData.set("roleId", view.roleId);
    formData.set("threadId", view.threadId ?? "");
    formData.set("message", trimmed);
    formData.set("idempotencyKey", crypto.randomUUID());
    setMessage("");
    setStopFeedbackDismissed(true);
    startMessageTransition(() => {
      setOptimisticMessage(trimmed);
      formAction(formData);
    });
  };

  const stopMessage = (turnId: string) => {
    const formData = new FormData();
    formData.set("roleId", view.roleId);
    formData.set("threadId", view.threadId ?? "");
    formData.set("turnId", turnId);
    startMessageTransition(() => {
      stopAction(formData);
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (canSend && message.trim().length > 0) {
        sendMessage();
      }
    }
  };

  // PRO-467. An analysis is not conversation: it never appears in the
  // transcript, and while it runs the composer is closed instead of showing a
  // thinking bubble for a reply that will never be written here.
  const messageTurns = view.turns.filter((turn) => turn.kind === "message");
  const analysisRunning = view.turns.some(
    (turn) => turn.isActive && turn.kind === "analysis",
  );
  const activeTurn = messageTurns.find((turn) => turn.isActive) ?? null;
  const sendFeedback =
    state.status === "error" ? t(sendErrorKeys[state.code]) : null;
  const stopFeedback =
    stopState.status === "error" && !stopFeedbackDismissed
      ? { code: stopState.code, text: t(stopErrorKeys[stopState.code]) }
      : null;
  // Only a message turn that has been persisted can be stopped; before that
  // the send is still on its way and keeps its spinner.
  const stoppableTurn =
    !archived && pendingMessage === null ? activeTurn : null;
  const disabledReason = roleArchived
    ? t("chat.notEditableArchived")
    : view.threadArchived
      ? t("chat.notEditableThreadArchived")
      : !view.brainApproved
        ? t("chat.notEditableBrainNotApproved")
        : analysisRunning
          ? t("chat.notEditableAnalysisRunning")
          : null;

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle className="flex items-center gap-2 type-section-title">
          <SparklesIcon aria-hidden="true" className="size-4 text-info" />
          <h2>{t("chat.title")}</h2>
        </CardTitle>
        <CardDescription className="pt-1 type-caption">
          {t("chat.contextCaption")}
        </CardDescription>
      </CardHeader>

      <div
        role="log"
        aria-label={t("chat.transcriptLabel")}
        aria-live="polite"
        className="flex min-h-64 flex-1 flex-col gap-3 overflow-y-auto p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset lg:max-h-[70vh]"
        tabIndex={0}
      >
        {messageTurns.length === 0 && pendingMessage === null ? (
          <p className="m-auto max-w-sm text-center type-body text-muted-foreground">
            {t("chat.emptyState")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {messageTurns.map((turn, index) => {
              const nextTurn = messageTurns[index + 1] ?? null;
              const isNewestTurn = index === messageTurns.length - 1;
              return (
                <TurnBubbles
                  key={turn.id}
                  // A bundle is answered only by the very next turn's own
                  // resolved `answers` -- one active turn per Role and
                  // answering only ever targeting the Role's newest turn
                  // together guarantee nothing else could land between them.
                  answeringAnswers={nextTurn?.answers ?? null}
                  canAnswerQuestions={
                    isNewestTurn &&
                    !archived &&
                    view.brainApproved &&
                    !view.hasActiveTurn
                  }
                  onResend={resend}
                  questionsSuperseded={!isNewestTurn}
                  // One active turn per Role: while one is queued or being
                  // answered, the request door would refuse a resend anyway.
                  resendDisabled={view.hasActiveTurn}
                  resendPending={pendingMessage !== null}
                  roleId={view.roleId}
                  t={t}
                  threadId={view.threadId ?? ""}
                  turn={turn}
                />
              );
            })}
            {pendingMessage !== null ? (
              <MemberBubble message={pendingMessage} t={t} />
            ) : null}
            {pendingMessage !== null || activeTurn !== null ? (
              <ThinkingBubble
                label={
                  activeTurn?.progressLabel === "looking_up"
                    ? activeTurn.progressDetail !== null
                      ? t("chat.thinking.lookingUp", {
                          names: activeTurn.progressDetail,
                        })
                      : t("chat.thinking.lookingUpGeneric")
                    : activeTurn?.progressLabel === "exploring_values"
                      ? t("chat.thinking.exploringValues")
                      : activeTurn?.progressLabel === "finding_companies"
                        ? t("chat.thinking.findingCompanies")
                        : activeTurn?.progressLabel === "estimating"
                          ? t("chat.thinking.estimating")
                          : activeTurn?.progressLabel === "previewing_people"
                            ? t("chat.thinking.previewingPeople")
                            : activeTurn?.progressLabel === "drafting_filters"
                              ? t("chat.thinking.draftingFilters")
                              : t("chat.thinking.queued")
                }
                t={t}
              />
            ) : null}
          </ul>
        )}
      </div>

      {sendFeedback === null ? null : (
        <div className="px-3 pb-2">
          <Alert variant="destructive" role="alert">
            <AlertDescription>{sendFeedback}</AlertDescription>
          </Alert>
        </div>
      )}

      {stopFeedback === null ? null : (
        <div className="px-3 pb-2">
          {stopFeedback.code === "already-finished" ? (
            <Alert role="status">
              <AlertDescription>{stopFeedback.text}</AlertDescription>
            </Alert>
          ) : (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{stopFeedback.text}</AlertDescription>
            </Alert>
          )}
        </div>
      )}

      <form
        onSubmit={(event) => event.preventDefault()}
        className="border-t bg-muted/30 p-3"
      >
        <label htmlFor="sourcing-chat-input" className="sr-only">
          {t("chat.inputLabel")}
        </label>
        <div className="flex flex-col gap-2 rounded-xl border border-input bg-background p-2">
          <Textarea
            id="sourcing-chat-input"
            name="message"
            ref={composerRef}
            disabled={!canSend}
            rows={2}
            placeholder={t("chat.inputPlaceholder")}
            className="max-h-40 min-h-12 resize-none border-0 p-1 shadow-none dark:bg-transparent"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="type-caption text-muted-foreground">
              {disabledReason ?? t("chat.inputHint")}
            </span>
            {stoppableTurn !== null ? (
              <Button
                type="button"
                size="icon-sm"
                aria-busy={isStopPending}
                onClick={() => stopMessage(stoppableTurn.id)}
                disabled={isStopPending}
              >
                {isStopPending ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none"
                  />
                ) : (
                  <SquareIcon aria-hidden="true" />
                )}
                <span className="sr-only">
                  {isStopPending ? t("chat.stopping") : t("chat.stop")}
                </span>
              </Button>
            ) : (
              <Button
                type="button"
                size="icon-sm"
                onClick={sendMessage}
                disabled={!canSend || message.trim().length === 0}
              >
                {pendingMessage !== null ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none"
                  />
                ) : (
                  <ArrowUpIcon aria-hidden="true" />
                )}
                <span className="sr-only">{t("chat.send")}</span>
              </Button>
            )}
          </div>
        </div>
      </form>
    </Card>
  );
}

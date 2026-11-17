"use client";

import {
  useActionState,
  useEffect,
  useLayoutEffect,
  useId,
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
  SquareIcon,
  UserPlusIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Textarea } from "@/components/ui/textarea";

import { composerImportIntent } from "@/features/roles/composer-import-intent";
import {
  idleLinkedInImportActionState,
  type LinkedInImportActionState,
} from "@/features/roles/linkedin-import-action-state";
import { importLinkedInProfilesAction } from "@/features/roles/linkedin-import-actions";
import {
  sendSourcingMessageAction,
  stopSourcingMessageAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingChatActionState,
  idleSourcingChatStopActionState,
  type SourcingChatActionErrorCode,
  type SourcingChatActionState,
  type SourcingChatStopActionErrorCode,
  type SourcingChatStopActionState,
} from "@/features/roles/sourcing-action-state";
import {
  interleaveSourcingImports,
  type SourcingEarlierCardsRunView,
  type SourcingChatAnswerView,
  type SourcingChatEstimateView,
  type SourcingChatPreviewView,
  type SourcingChatQuestionView,
  type SourcingChatTurnView,
  type SourcingChatWebSourceView,
  type SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import type {
  SourcingChatTurnComponent,
  SourcingChatTurnProgressLabel,
} from "@provena/application";

import { CitedText } from "@/features/chat/components/display/cited-text";
import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";

import type { CandidateDecisionActor } from "@/features/roles/components/candidate-review/candidate-decision-saves";
import {
  actionsAttachedTo,
  ChatComponent,
  isAttachedActions,
  type ChatComponentCards,
} from "./chat-component";
import { EarlierRunCards } from "./candidate-cards-component";
import { RunStatus } from "./components/run-status";
import {
  ImportEntry,
  ImportRefusal,
  type ImportRetryBlockedReason,
} from "./import-entry";
import { currentRoleText } from "./sourcing-current-role-text";
import { composerFocus, composerInputId } from "./sourcing-composer-focus";
import {
  useSourcingConnectionLost,
  useSourcingLiveTurnProgress,
  useSourcingPollHold,
  useSourcingPollingStalled,
} from "./sourcing-status-poller";

// A bare JSX string literal is refused by `react/jsx-no-literals`
// (`noStrings: true`); referencing this constant keeps the separator an
// identifier expression rather than a literal child.
const middot = " · ";

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree.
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

/** The shown prompts that start an empty chat; the words are in `en.json`. */
const suggestedPromptKeys = [
  "chat.suggestedPrompts.competitors",
  "chat.suggestedPrompts.candidates",
  "chat.suggestedPrompts.example",
] as const;

/** The notice a locked chat ends with when its own transcript carries none. */
const lockedNotice = {
  kind: "locked_notice",
  reason: "crust_era",
} as const satisfies SourcingChatTurnComponent;

function MemberBubble({ message, t }: { message: string; t: Translate }) {
  return (
    <div className="flex flex-col items-end gap-1">
      <span className="sr-only">{t("chat.memberLabel")}</span>
      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-muted px-3 py-2 type-body break-words whitespace-pre-line text-foreground">
        {message}
      </div>
    </div>
  );
}

/** The agent's reply as paragraphs: a blank line starts a new one, a citation
 * is a link and nothing else is read as markup. */
function ReplyText({ reply }: { reply: string }) {
  const paragraphs = reply
    .split(/\n{2,}/u)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
  return (
    <div className="flex flex-col gap-2">
      {paragraphs.map((paragraph, index) => (
        <p className="type-body break-words whitespace-pre-line" key={index}>
          <CitedText text={paragraph} />
        </p>
      ))}
    </div>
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
 * An older turn's bundled question, kept for reference. A Crust-era chat's
 * questions can no longer be answered, so each prompt and its options are
 * listed and nothing is a control.
 */
function ReadOnlyQuestions({
  questions,
  t,
}: {
  questions: readonly SourcingChatQuestionView[];
  t: Translate;
}) {
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-border/60 pt-2">
      {questions.map((question) => (
        <div key={question.id} className="type-body">
          <p className="font-medium">{question.prompt}</p>
          <ul className="list-disc pl-4 type-caption text-muted-foreground">
            {question.options.map((option) => (
              <li key={option.id}>{option.label}</li>
            ))}
          </ul>
        </div>
      ))}
      <p className="type-caption text-muted-foreground">
        {t("chat.questions.readOnly")}
      </p>
    </div>
  );
}

function StatusRow({ label }: { label: string }) {
  return (
    <li className="flex items-center gap-2 type-body text-muted-foreground">
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
      />
      {label}
    </li>
  );
}

/** The words for each progress label a turn in flight can carry. `looking_up`
 * has a second form, with the names being looked up, chosen below. Typed
 * against the label union, so a label added to the worker fails to compile
 * here until it has words. */
const thinkingKeys = {
  answering: "chat.thinking.answering",
  drafting_filters: "chat.thinking.draftingFilters",
  drafting_proposal: "chat.thinking.draftingProposal",
  estimating: "chat.thinking.estimating",
  exploring_values: "chat.thinking.exploringValues",
  finding_companies: "chat.thinking.findingCompanies",
  looking_up: "chat.thinking.lookingUpGeneric",
  looking_up_companies: "chat.thinking.lookingUpCompanies",
  previewing_people: "chat.thinking.previewingPeople",
  queued: "chat.thinking.queued",
  reading_context: "chat.thinking.readingContext",
  searching_web: "chat.thinking.searchingWeb",
} as const satisfies Record<SourcingChatTurnProgressLabel, string>;

function isProgressLabel(
  label: string,
): label is SourcingChatTurnProgressLabel {
  return Object.hasOwn(thinkingKeys, label);
}

function thinkingLabel(
  t: Translate,
  turn: Readonly<{
    progressDetail: string | null;
    progressLabel: string;
  }> | null,
): string {
  if (turn === null || !isProgressLabel(turn.progressLabel)) {
    return t(thinkingKeys.queued);
  }
  if (turn.progressLabel === "looking_up" && turn.progressDetail !== null) {
    return t("chat.thinking.lookingUp", { names: turn.progressDetail });
  }
  return t(thinkingKeys[turn.progressLabel]);
}

/**
 * Whether the turn's own reply text is shown. A system turn stores a fixed
 * line only to satisfy the column, and a locked turn's acknowledgement stores
 * audit text beside the notice that is what the Member reads; for both the
 * components are the visible content.
 */
function showsAgentReply(turn: SourcingChatTurnView): boolean {
  if (turn.isSystem) return false;
  return !(
    turn.intent === "acknowledge" &&
    turn.components.some((component) => component.kind === "locked_notice")
  );
}

/**
 * One entry of the transcript: the Member's message, then what the agent made
 * of it. A turn from before the Exa chat (an envelope of five or less) shows
 * its assumptions, sources, preview, estimate and question bundle read-only; a
 * newer turn's richer parts are its components. A system turn has no Member
 * message and only components.
 */
function TurnEntry({
  answeringAnswers,
  cards,
  earlier,
  isNewestTurn,
  onResend,
  onSend,
  readOnly,
  resendDisabled,
  resendPending,
  sendDisabled,
  t,
  turn,
  turnInFlight,
  view,
}: {
  /** Non-null exactly when the next turn already resolved this turn's own
   * bundle -- `answers` never points back at the question turn it answered. */
  answeringAnswers: readonly SourcingChatAnswerView[] | null;
  /** The candidate cards the page read, for a `candidate_cards` component. */
  cards: ChatComponentCards | undefined;
  /** Earlier searches whose group follows this turn's own cards. */
  earlier: readonly SourcingEarlierCardsRunView[];
  /** Whether this is the newest turn of the conversation: the only one whose
   * questions and suggested replies can still be used. */
  isNewestTurn: boolean;
  onResend: (message: string) => void;
  onSend: (message: string) => void;
  /** An archived or locked chat accepts no approval or search. */
  readOnly: boolean;
  resendDisabled: boolean;
  resendPending: boolean;
  sendDisabled: boolean;
  t: Translate;
  turn: SourcingChatTurnView;
  /** The Member's message is on its way: any proposal shown is about to be
   * replaced, so it cannot be approved. */
  turnInFlight: boolean;
  view: SourcingWorkspaceView;
}) {
  const legacy = turn.envelopeVersion === null || turn.envelopeVersion <= 5;
  const answered =
    turn.status === "succeeded" ||
    (turn.isSystem &&
      turn.status !== "failed" &&
      turn.status !== "dead_lettered");
  const failed = turn.status === "failed" || turn.status === "dead_lettered";

  return (
    <li className="flex flex-col gap-3" data-turn-id={turn.id}>
      {/* An answering turn stores the Member's words as one composed line
          ("Prompt: answer"), which is audit text: the Member sees each answer
          as a bubble of its own. */}
      {turn.answers === null
        ? null
        : turn.answers.map((answer) => (
            <MemberBubble
              key={answer.questionId}
              message={answer.label}
              t={t}
            />
          ))}
      {turn.answers !== null ||
      turn.memberMessage === null ||
      turn.memberMessage.trim() === "" ? null : (
        <MemberBubble message={turn.memberMessage} t={t} />
      )}
      {answered ? (
        <div className="flex flex-col gap-2">
          {turn.isSystem ? null : (
            <span className="sr-only">{t("chat.agentLabel")}</span>
          )}
          {turn.agentReply === null || !showsAgentReply(turn) ? null : (
            <ReplyText reply={turn.agentReply} />
          )}
          {turn.components.map((component, index) =>
            isAttachedActions(turn.components, index) ? null : (
              <ChatComponent
                attachedActions={actionsAttachedTo(turn.components, index)}
                cards={cards}
                component={component}
                isNewestTurn={isNewestTurn}
                key={index}
                onSend={onSend}
                readOnly={readOnly}
                sendDisabled={sendDisabled}
                turn={turn}
                turnInFlight={turnInFlight}
                view={view}
              />
            ),
          )}
          {earlier.map((run) => (
            <EarlierRunCards
              env={cards?.env}
              key={run.runId}
              run={run}
              turnId={turn.id}
            />
          ))}
          {legacy ? (
            <>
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
                <ReadOnlyQuestions questions={turn.questions} t={t} />
              )}
            </>
          ) : null}
        </div>
      ) : null}
      {failed ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 type-body text-destructive">
          <AlertCircleIcon
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0"
          />
          <div className="flex flex-col items-start gap-2">
            <span>{errorText(t, turn.errorCode ?? "")}</span>
            {turn.memberMessage === null ? null : (
              <Button
                className="min-h-11 lg:min-h-0"
                disabled={resendDisabled || resendPending}
                onClick={() => onResend(turn.memberMessage ?? "")}
                size="sm"
                type="button"
                variant="outline"
              >
                {resendPending ? t("chat.resending") : t("chat.resend")}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** The page reads the newest import's cards; an older import's are read when
 * its group is opened. */
function importCardsMode(
  importId: string,
  eagerImportId: string | undefined,
): "eager" | "lazy" {
  return importId === eagerImportId ? "eager" : "lazy";
}

/**
 * The Sourcing tab's chat: the transcript, the status of a turn in flight and
 * the composer. Everything the Member does here is a message, so a suggested
 * prompt, a suggested action and the composer all send through one path.
 */
export function SourcingChat({
  actor,
  archived: roleArchived,
  asOfUtc,
  cards,
  importInFlight = false,
  view,
}: {
  /** The signed-in Member, whom a decision on a card is shown as made by. */
  actor?: CandidateDecisionActor | undefined;
  archived: boolean;
  /** PRO-489. Today's UTC day, which measures a stint that has no end. */
  asOfUtc?: string | undefined;
  /** PRO-489. The candidate cards the page read, by run id. */
  cards?: Readonly<Record<string, SourcingChatCardsData>> | undefined;
  /** PRO-491. An import is running on the Role, in this chat or another: a
   * second one is refused until it finishes. */
  importInFlight?: boolean;
  view: SourcingWorkspaceView;
}) {
  // PRO-327: an archived chat is as read-only as an archived Role, with its
  // own reason (Restore, not "this Role is archived").
  const archived = roleArchived || view.threadArchived;
  const t = useTranslations("Product.Role.sourcing");
  // This chat's place in the order of chats that have rendered, which says
  // which focus requests are its to honour.
  const [focusTicket] = useState(() => composerFocus.enter());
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

  // PRO-491. A draft that is nothing but LinkedIn profile URLs is offered as an
  // import. One key per attempt: a repeated press replays the same request,
  // and any edit to the draft starts a new one. The draft is kept on a refusal.
  const importKey = useRef<string | null>(null);
  const [importRefusalShown, setImportRefusalShown] = useState(true);
  const [importState, importAction, importPending] = useActionState(
    async (
      previous: LinkedInImportActionState,
      formData: FormData,
    ): Promise<LinkedInImportActionState> => {
      importKey.current ??= crypto.randomUUID();
      formData.set("idempotencyKey", importKey.current);
      const result = await importLinkedInProfilesAction(previous, formData);
      if (result.status === "queued") {
        importKey.current = null;
        setMessage("");
      }
      return result;
    },
    idleLinkedInImportActionState,
  );

  const pendingMessage = optimisticMessage;
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const composerHintId = useId();
  const logRef = useRef<HTMLDivElement>(null);
  const connectionLost = useSourcingConnectionLost();
  const pollingStalled = useSourcingPollingStalled();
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
        composerFocus.request(focusTicket);
      }
      return result;
    },
    idleSourcingChatStopActionState,
  );

  // Another open chat's turn is in flight: the Role answers one at a time.
  const otherChatBusy = view.threads.some(
    (thread) =>
      thread.archivedAt === null &&
      thread.hasActiveTurn &&
      thread.id !== view.threadId,
  );
  const canSend =
    !archived &&
    !view.locked &&
    view.brainApproved &&
    !view.hasActiveTurn &&
    !otherChatBusy &&
    !isPending &&
    !importPending &&
    pendingMessage === null;

  // A request for the composer is honoured once it can take focus. A new
  // persona asks for it, and so does a message sent or stopped: the composer
  // is disabled while a turn runs, so focus can only return to it once the
  // stopped or answered turn has left the page. The request is kept in the
  // module because the first message of a Role with no chat yet starts a chat,
  // and the screen remounts for it.
  useEffect(() => {
    if (canSend && composerFocus.consume(focusTicket)) {
      composerRef.current?.focus();
    }
  }, [canSend, focusTicket]);

  // The request action refreshes the route when it queues the work, but the
  // workflow answers it later: the tab's status poller watches the turn, and
  // waits while this send or stop is pending.
  useSourcingPollHold(
    isPending || pendingMessage !== null || isStopPending || importPending,
  );

  const dispatchSend = (text: string) => {
    const formData = new FormData();
    formData.set("roleId", view.roleId);
    formData.set("threadId", view.threadId ?? "");
    formData.set("message", text);
    formData.set("idempotencyKey", crypto.randomUUID());
    setStopFeedbackDismissed(true);
    // Whatever sent the words (the composer, a suggested prompt or action, or
    // Resend), focus comes back to the composer once it opens again, so a
    // keyboard user is never left on a control that has just gone.
    composerFocus.request(focusTicket);
    startMessageTransition(() => {
      setOptimisticMessage(text);
      formAction(formData);
    });
  };

  // Send, Enter, a suggested prompt or action and Resend all dispatch the
  // action directly rather than through a native form submission, so they
  // share one path and one optimistic bubble; the chat needs JavaScript for its
  // poll regardless.
  const sendComposerMessage = () => {
    const trimmed = message.trim();
    if (trimmed.length === 0 || !canSend) return;
    // An import refusal belongs to the press that caused it, not to this send.
    setImportRefusalShown(false);
    setMessage("");
    dispatchSend(trimmed);
  };
  // A prompt or an action sends its own words and leaves a draft alone.
  const sendWords = (words: string) => {
    const trimmed = words.trim();
    if (trimmed.length === 0 || !canSend) return;
    dispatchSend(trimmed);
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

  // Import runs only against the proposal the Role has approved: the database
  // door pins the import to that version and refuses any other. A draft of
  // profile URLs is still offered as an import before then, disabled with the
  // reason, so the Member sees the action instead of Enter handing the URLs to
  // the agent.
  const importIntent = composerImportIntent(message);
  const approvedIsCurrent =
    view.latestApprovedVersionId !== null &&
    view.latestApprovedVersionId === view.currentVersionId;
  const canImport =
    canSend &&
    approvedIsCurrent &&
    importIntent.kind === "import" &&
    view.threadId !== null;
  const importOffered =
    !archived && !view.locked && importIntent.kind !== "none";

  // Send steps back to a secondary action while Import is the offer.
  const sendVariant: "default" | "outline" = importOffered
    ? "outline"
    : "default";

  const importProfiles = () => {
    if (!canImport) return;
    const formData = new FormData();
    formData.set("roleId", view.roleId);
    formData.set("threadId", view.threadId ?? "");
    formData.set("urls", message);
    setImportRefusalShown(true);
    composerFocus.request(focusTicket);
    startMessageTransition(() => {
      importAction(formData);
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      // The primary action is the one Enter takes. Words beside no URL go to
      // the agent; URLs alone import, and too many, or URLs before the
      // proposal is approved, import nothing.
      if (importOffered) importProfiles();
      else sendComposerMessage();
    }
  };

  const turns = view.turns;
  const transcript = interleaveSourcingImports(turns, view.imports);
  // The page reads only the newest import's cards; older imports' are read
  // when their group is opened.
  const eagerImportId = view.imports.findLast(
    (entry) => entry.showsCards,
  )?.importId;
  const retryBlockedReason: ImportRetryBlockedReason | null =
    archived || view.locked
      ? "readOnly"
      : importInFlight
        ? "importActive"
        : !approvedIsCurrent
          ? "notApproved"
          : !canSend
            ? "busy"
            : null;
  const activeTurn = view.activeTurn;
  const inFlight = pendingMessage !== null || activeTurn !== null;
  // The poller's progress is newer than the render's while the turn runs.
  const thinking =
    useSourcingLiveTurnProgress(activeTurn?.id ?? null) ?? activeTurn;
  const newestCompletedId =
    turns.findLast((turn) => !turn.isActive)?.id ?? null;
  const newestConversationTurnId =
    turns.findLast((turn) => !turn.isSystem)?.id ?? null;
  const endsWithLockedNotice = turns.some((turn) =>
    turn.components.some((component) => component.kind === "locked_notice"),
  );
  const isEmpty =
    turns.length === 0 &&
    pendingMessage === null &&
    !view.locked &&
    view.cardsRun === null &&
    view.earlierCards.length === 0 &&
    view.imports.length === 0;
  // A run with no status turn has no entry of its own to hang its cards on, so
  // they follow the last turn: a chat made with the previous search, or one
  // whose completion stored no status.
  // An earlier search whose status turn is outside the window has no entry of
  // its own and is older than everything the transcript shows, so it opens it.
  const leadingEarlier = view.earlierCards.filter((run) => run.turnId === null);
  const trailingCards =
    view.cardsRun !== null && view.cardsRun.turnId === null
      ? view.cardsRun
      : null;
  const cardsProps: ChatComponentCards | undefined =
    cards === undefined || actor === undefined || asOfUtc === undefined
      ? undefined
      : {
          data: cards,
          env: {
            actor,
            asOfUtc,
            locked: view.locked,
            roleId: view.roleId,
            threadId: view.threadId,
          },
        };

  // A turn in flight keeps the end of the transcript in view; a settled
  // transcript opens on its newest completed entry, so a refresh neither
  // leaves the reader at the top of a long chat nor jumps past a long reply.
  // An import asked after the last turn is that newest entry: without it the
  // Member who pressed Import would see nothing happen below the fold.
  const lastItem = transcript.at(-1);
  const scrollTargetId =
    lastItem?.kind === "import"
      ? `import-${lastItem.entry.importId}`
      : newestCompletedId;
  useLayoutEffect(() => {
    const log = logRef.current;
    if (log === null) return;
    if (inFlight) {
      log.scrollTop = log.scrollHeight;
      return;
    }
    if (scrollTargetId === null) return;
    const entry = log.querySelector<HTMLElement>(
      `[data-turn-id="${scrollTargetId}"]`,
    );
    if (entry !== null) log.scrollTop = Math.max(0, entry.offsetTop - 16);
  }, [inFlight, scrollTargetId]);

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
  const importHint =
    importIntent.kind === "over_limit"
      ? t("components.import.overLimitHint", {
          line: importIntent.line,
          max: importIntent.max,
        })
      : importIntent.kind === "import"
        ? approvedIsCurrent
          ? t("components.import.hint", { count: importIntent.count })
          : t("components.import.approveFirst")
        : null;
  const disabledReason = roleArchived
    ? t("chat.notEditableArchived")
    : view.threadArchived
      ? t("chat.notEditableThreadArchived")
      : view.locked
        ? t("chat.notEditableLocked")
        : !view.brainApproved
          ? t("chat.notEditableBrainNotApproved")
          : otherChatBusy
            ? t("chat.notEditableOtherChatBusy")
            : null;

  return (
    <div
      className={
        isEmpty
          ? "mx-auto flex min-h-112 w-full max-w-5xl flex-col justify-center gap-4 lg:min-h-0 lg:flex-1"
          : "mx-auto flex w-full max-w-5xl flex-col gap-3 lg:min-h-0 lg:flex-1"
      }
      data-slot="sourcing-chat"
    >
      {isEmpty ? (
        <h2 className="text-center type-page-title">{t("chat.emptyTitle")}</h2>
      ) : null}

      <div
        aria-label={t("chat.transcriptLabel")}
        aria-live="polite"
        className={
          isEmpty
            ? "sr-only"
            : "relative flex max-h-[65dvh] min-h-64 flex-col overflow-y-auto p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset lg:max-h-none lg:min-h-0 lg:flex-1"
        }
        ref={logRef}
        role="log"
        // The empty state hides the log from sight, so it must not hold a
        // tab stop either; a scrollable transcript does, to be read by key.
        tabIndex={isEmpty ? undefined : 0}
      >
        <ul className="flex flex-col gap-5">
          {leadingEarlier.map((run) => (
            <li data-turn-id={`earlier-${run.runId}`} key={run.runId}>
              <EarlierRunCards env={cardsProps?.env} run={run} turnId={null} />
            </li>
          ))}
          {transcript.map((item) => {
            if (item.kind === "import") {
              return (
                <li
                  data-turn-id={`import-${item.entry.importId}`}
                  key={item.entry.importId}
                >
                  <ImportEntry
                    cards={cardsProps}
                    cardsMode={importCardsMode(
                      item.entry.importId,
                      eagerImportId,
                    )}
                    entry={item.entry}
                    retryBlockedReason={retryBlockedReason}
                    roleId={view.roleId}
                  />
                </li>
              );
            }
            const { turn } = item;
            const index = turns.indexOf(turn);
            // The next turn that is a conversation, not a line the code wrote,
            // is the only one that can have resolved this turn's bundle.
            const nextTurn =
              turns.slice(index + 1).find((entry) => !entry.isSystem) ?? null;
            return (
              <TurnEntry
                answeringAnswers={nextTurn?.answers ?? null}
                cards={cardsProps}
                earlier={view.earlierCards.filter(
                  (run) => run.turnId === turn.id,
                )}
                isNewestTurn={turn.id === newestConversationTurnId}
                key={turn.id}
                onResend={sendWords}
                onSend={sendWords}
                readOnly={archived || view.locked}
                // One active turn per Role: while one is queued or being
                // answered, the request door would refuse a resend anyway.
                resendDisabled={!canSend}
                resendPending={pendingMessage !== null}
                sendDisabled={!canSend}
                t={t}
                turn={turn}
                turnInFlight={pendingMessage !== null || isPending}
                view={view}
              />
            );
          })}
          {view.pendingRunStatus === null || view.threadId === null ? null : (
            <li>
              <RunStatus
                readOnly={archived || view.locked}
                roleId={view.roleId}
                status={view.pendingRunStatus}
                threadId={view.threadId}
              />
            </li>
          )}
          {pendingMessage === null ? null : (
            <li>
              <MemberBubble message={pendingMessage} t={t} />
            </li>
          )}
          {inFlight ? <StatusRow label={thinkingLabel(t, thinking)} /> : null}
          {trailingCards === null ? null : (
            <li data-turn-id={`cards-${trailingCards.runId}`}>
              <ChatComponent
                cards={cardsProps}
                component={{
                  kind: "candidate_cards",
                  runId: trailingCards.runId,
                  strategyVersionId: trailingCards.strategyVersionId,
                }}
                isNewestTurn={false}
                onSend={sendWords}
                readOnly={archived || view.locked}
                sendDisabled={!canSend}
                turn={null}
                view={view}
              />
            </li>
          )}
          {view.locked && !endsWithLockedNotice ? (
            <li>
              <ChatComponent
                component={lockedNotice}
                isNewestTurn={false}
                onSend={sendWords}
                readOnly
                sendDisabled
                turn={null}
                view={view}
              />
            </li>
          ) : null}
        </ul>
      </div>

      <p
        className="type-caption text-muted-foreground empty:hidden"
        role="status"
      >
        {connectionLost
          ? t("chat.connectionLost")
          : pollingStalled
            ? t("chat.pollingStopped")
            : ""}
      </p>

      {sendFeedback === null ? null : (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{sendFeedback}</AlertDescription>
        </Alert>
      )}

      {importRefusalShown ? <ImportRefusal state={importState} /> : null}

      {stopFeedback === null ? null : stopFeedback.code ===
        "already-finished" ? (
        <Alert role="status">
          <AlertDescription>{stopFeedback.text}</AlertDescription>
        </Alert>
      ) : (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{stopFeedback.text}</AlertDescription>
        </Alert>
      )}

      <form
        className="rounded-xl border border-input bg-background p-2"
        onSubmit={(event) => event.preventDefault()}
      >
        <label htmlFor={composerInputId} className="sr-only">
          {t("chat.inputLabel")}
        </label>
        <div className="flex flex-col gap-2">
          <Textarea
            className="max-h-40 min-h-12 resize-none border-0 p-1 shadow-none dark:bg-transparent"
            disabled={!canSend}
            aria-describedby={composerHintId}
            id={composerInputId}
            name="message"
            onChange={(event) => {
              importKey.current = null;
              setImportRefusalShown(false);
              setMessage(event.target.value);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t("chat.inputPlaceholder")}
            ref={composerRef}
            rows={2}
            value={message}
          />
          <div className="flex items-center justify-between gap-2">
            {/* A polite status, so a screen reader hears that Enter now fetches
                profiles when the paste turns the draft into an import. */}
            <span
              className="type-caption text-muted-foreground"
              id={composerHintId}
              role="status"
            >
              {disabledReason ?? importHint ?? t("chat.inputHint")}
            </span>
            {stoppableTurn !== null ? (
              <Button
                aria-busy={isStopPending}
                className="size-11 lg:size-7"
                disabled={isStopPending}
                onClick={() => stopMessage(stoppableTurn.id)}
                size="icon-sm"
                type="button"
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
              <div className="flex items-center gap-2">
                {importOffered ? (
                  <Button
                    aria-busy={importPending}
                    className="min-h-11 lg:min-h-8"
                    disabled={!canImport}
                    onClick={importProfiles}
                    size="sm"
                    type="button"
                  >
                    {importPending ? (
                      <LoaderCircleIcon
                        aria-hidden="true"
                        className="animate-spin motion-reduce:animate-none"
                        data-icon="inline-start"
                      />
                    ) : (
                      <UserPlusIcon
                        aria-hidden="true"
                        data-icon="inline-start"
                      />
                    )}
                    {importPending
                      ? t("components.import.importing")
                      : importIntent.kind === "import"
                        ? t("components.import.action", {
                            count: importIntent.count,
                          })
                        : t("components.import.actionDisabled")}
                  </Button>
                ) : null}
                <Button
                  className="size-11 lg:size-7"
                  disabled={!canSend || message.trim().length === 0}
                  onClick={sendComposerMessage}
                  size="icon-sm"
                  type="button"
                  variant={sendVariant}
                >
                  {pendingMessage !== null ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin motion-reduce:animate-none"
                    />
                  ) : (
                    <ArrowUpIcon aria-hidden="true" />
                  )}
                  <span className="sr-only">
                    {importOffered
                      ? t("components.import.sendInstead")
                      : t("chat.send")}
                  </span>
                </Button>
              </div>
            )}
          </div>
        </div>
      </form>

      {isEmpty ? (
        <ul
          aria-label={t("chat.suggestedPrompts.label")}
          className="flex flex-col gap-1"
        >
          {suggestedPromptKeys.map((key) => (
            <li key={key}>
              <Button
                className="h-auto min-h-11 w-full justify-start py-2 text-left font-normal whitespace-normal text-muted-foreground lg:min-h-0"
                disabled={!canSend}
                onClick={() => sendWords(t(key))}
                type="button"
                variant="ghost"
              >
                {t(key)}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

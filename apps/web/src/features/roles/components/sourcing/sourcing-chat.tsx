"use client";

import {
  useActionState,
  useEffect,
  useOptimistic,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  AlertCircleIcon,
  ArrowUpIcon,
  ExternalLinkIcon,
  FileTextIcon,
  LoaderCircleIcon,
  SparklesIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

import { sendSourcingMessageAction } from "@/features/roles/sourcing-actions";
import {
  idleSourcingChatActionState,
  type SourcingChatActionErrorCode,
  type SourcingChatActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingChatPreviewView,
  SourcingChatTurnView,
  SourcingChatWebSourceView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import { cn } from "@/lib/utils";

import { currentRoleText } from "./sourcing-current-role-text";

const pollIntervalMilliseconds = 2_000;
const maximumPollTicks = 90;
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

function ContextChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 type-caption font-semibold text-foreground">
      <FileTextIcon
        aria-hidden="true"
        className="size-3 text-muted-foreground"
      />
      {label}
    </span>
  );
}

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

/** The agent's stated assumptions, at most eight, as a labelled list beside its reply. */
function AssumptionsList({
  assumptions,
  t,
}: {
  assumptions: readonly string[];
  t: Translate;
}) {
  if (assumptions.length === 0) return null;
  return (
    <div className="mt-2 border-t border-border/60 pt-2">
      <span className="type-caption font-semibold text-muted-foreground">
        {t("chat.assumptionsLabel")}
      </span>
      <ul
        aria-label={t("chat.assumptionsLabel")}
        className="mt-1 list-disc space-y-0.5 pl-4 type-caption text-muted-foreground"
      >
        {assumptions.map((assumption, index) => (
          <li key={index}>{assumption}</li>
        ))}
      </ul>
    </div>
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
  onResend,
  resendDisabled,
  resendPending,
  t,
  turn,
}: {
  onResend: (message: string) => void;
  resendDisabled: boolean;
  resendPending: boolean;
  t: Translate;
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
  archived,
  view,
}: {
  archived: boolean;
  view: SourcingWorkspaceView;
}) {
  const t = useTranslations("Product.Role.sourcing");
  const router = useRouter();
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

  const canSend =
    !archived &&
    view.brainApproved &&
    !view.hasActiveTurn &&
    !isPending &&
    pendingMessage === null;

  // The request action refreshes the route when it queues the work, but the
  // workflow answers it later. Keep polling while a turn is in flight and the
  // tab is visible, following `sequence-card.tsx`; a bounded tick count stops
  // a forgotten tab from polling forever.
  useEffect(() => {
    if (!view.hasActiveTurn) return;

    let ticks = 0;
    const refreshIfVisible = () => {
      ticks += 1;
      if (ticks > maximumPollTicks) return;
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(refreshIfVisible, pollIntervalMilliseconds);
    document.addEventListener("visibilitychange", refreshIfVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [view.hasActiveTurn, router]);

  const resend = (previousMessage: string) => {
    const formData = new FormData();
    formData.set("roleId", view.roleId);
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
    formData.set("message", trimmed);
    formData.set("idempotencyKey", crypto.randomUUID());
    setMessage("");
    startMessageTransition(() => {
      setOptimisticMessage(trimmed);
      formAction(formData);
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

  const activeTurn = view.turns.find((turn) => turn.isActive) ?? null;
  const sendFeedback =
    state.status === "error" ? t(sendErrorKeys[state.code]) : null;
  const disabledReason = archived
    ? t("chat.notEditableArchived")
    : !view.brainApproved
      ? t("chat.notEditableBrainNotApproved")
      : null;

  return (
    <Card className="min-h-0 gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle className="flex items-center gap-2 type-section-title">
          <SparklesIcon aria-hidden="true" className="size-4 text-info" />
          <h2>{t("chat.title")}</h2>
        </CardTitle>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="type-caption text-muted-foreground">
            {t("chat.contextLabel")}
          </span>
          <ContextChip label={t("chat.roleBrain")} />
          <ContextChip label={t("chat.companyBrain")} />
        </div>
      </CardHeader>

      <div
        role="log"
        aria-label={t("chat.transcriptLabel")}
        aria-live="polite"
        className="flex min-h-64 flex-1 flex-col gap-3 overflow-y-auto p-4 lg:min-h-0"
      >
        {view.turns.length === 0 && pendingMessage === null ? (
          <p className="m-auto max-w-sm text-center type-body text-muted-foreground">
            {t("chat.emptyState")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {view.turns.map((turn) => (
              <TurnBubbles
                key={turn.id}
                onResend={resend}
                // One active turn per Role: while one is queued or being
                // answered, the request door would refuse a resend anyway.
                resendDisabled={view.hasActiveTurn}
                resendPending={pendingMessage !== null}
                t={t}
                turn={turn}
              />
            ))}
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
          </div>
        </div>
      </form>
    </Card>
  );
}

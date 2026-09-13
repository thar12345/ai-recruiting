"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
} from "react";
import {
  normalizeStrategyAgentMemberMessage,
  strategyAgentMemberMessageMaximumCodePoints,
} from "@provena/domain";
import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  AlertCircleIcon,
  ArrowDownIcon,
  CheckCircle2Icon,
  Clock3Icon,
  Link2Icon,
  LoaderCircleIcon,
  MessagesSquareIcon,
  RefreshCwIcon,
  SendIcon,
  ShieldAlertIcon,
  SparklesIcon,
  XCircleIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import type {
  StrategyAgentActionKeys,
  StrategyAgentActionState,
  StrategyAgentConversationView,
  StrategyAgentMessageView,
  StrategyAgentOlderPageState,
  StrategyAgentProposalActionKeys,
  StrategyAgentProposalView,
  StrategyAgentSourceView,
} from "@/features/roles/strategy/strategy-agent-action-state";
import { cn } from "@/lib/utils";
import {
  idleStrategyAgentActionState,
  idleStrategyAgentOlderPageState,
} from "@/features/roles/strategy/strategy-agent-action-state";

// Every mutation below revalidates this route, so its own Server Action
// response commits the refreshed page. Next runs router work one action at a
// time, so a further router.refresh() on success would render the whole page
// again and hold the Member's next mutation behind it; only polling refreshes.
const pollingIntervalMs = 2_000;
const maximumVisiblePolls = 60;
const agentHeadingId = "strategy-agent-title";
const strategyHeadingId = "sourcing-strategy-title";

export type StrategyAgentMutationAction = (
  previousState: StrategyAgentActionState,
  formData: FormData,
) => Promise<StrategyAgentActionState>;

export type StrategyAgentOlderPageAction = (
  formData: FormData,
) => Promise<StrategyAgentOlderPageState>;

type StrategyAgentPanelProps = Readonly<{
  actionKeys: StrategyAgentActionKeys;
  confirmAction: StrategyAgentMutationAction;
  conversation: StrategyAgentConversationView;
  loadOlderAction: StrategyAgentOlderPageAction;
  rejectAction: StrategyAgentMutationAction;
  retryAction: StrategyAgentMutationAction;
  submitAction: StrategyAgentMutationAction;
}>;

const actionErrorMessageKeys = Object.freeze({
  active: "active",
  brain_schema_unavailable: "brainSchemaUnavailable",
  company_brain_unavailable: "companyBrainUnavailable",
  conflict: "conflict",
  inactive: "inactive",
  input_too_large: "inputTooLarge",
  invalid: "invalid",
  invalid_content: "invalidContent",
  not_found: "notFound",
  not_retryable: "notRetryable",
  prompt_unavailable: "promptUnavailable",
  retry_required: "retryRequired",
  proposal_not_pending: "proposalNotPending",
  rate_limited: "rateLimited",
  retry_exhausted: "retryExhausted",
  stale: "stale",
  strategy_missing: "strategyMissing",
  unavailable: "unavailable",
  unsupported_strategy: "unsupportedStrategy",
  upstream_stale: "upstreamStale",
  warning_acknowledgement_required: "warningAcknowledgementRequired",
} as const);

const unavailableMessageKeys = Object.freeze({
  active_work: "activeWork",
  inactive: "inactive",
  no_current_strategy: "noCurrentStrategy",
  prompt_unavailable: "promptUnavailable",
  retry_required: "retryRequired",
  stale: "stale",
  unsupported_strategy: "unsupportedStrategy",
} as const);

const turnStatusMessageKeys = Object.freeze({
  cancelled: "cancelled",
  dead_lettered: "deadLettered",
  failed: "failed",
  pending: "pending",
  processing: "processing",
  succeeded: "succeeded",
} as const);

const proposalStatusMessageKeys = Object.freeze({
  confirmed: "confirmed",
  no_change: "noChange",
  pending: "pending",
  rejected: "rejected",
  stale: "stale",
} as const);

const assistantKindMessageKeys = Object.freeze({
  grounded_explanation: "groundedExplanation",
  out_of_scope_refusal: "outOfScopeRefusal",
  proposed_change: "proposedChange",
  pushback_warning: "pushbackWarning",
} as const);

const refusalTopicMessageKeys = Object.freeze({
  candidate_or_sourcing_execution: "candidateOrSourcingExecution",
  feedback_corpus_analysis: "feedbackCorpusAnalysis",
  outreach_or_messaging: "outreachOrMessaging",
  pipeline_performance: "pipelinePerformance",
  rejection_diagnosis: "rejectionDiagnosis",
  unrelated: "unrelated",
} as const);

const sourceKindMessageKeys = Object.freeze({
  company_brain_item: "companyBrain",
  member_message: "memberMessage",
  role_brain_item: "roleBrain",
  strategy_item: "strategy",
} as const);

function proposalBadgeVariant(status: StrategyAgentProposalView["status"]) {
  if (status === "confirmed") return "success" as const;
  if (status === "pending") return "warning" as const;
  if (status === "stale") return "destructive" as const;
  return "secondary" as const;
}

function assistantBadgeVariant(
  kind: NonNullable<StrategyAgentMessageView["assistantKind"]>,
) {
  if (kind === "pushback_warning") return "warning" as const;
  if (kind === "out_of_scope_refusal") return "secondary" as const;
  return "info" as const;
}

function mergePages(
  older: readonly StrategyAgentMessageView[],
  current: readonly StrategyAgentMessageView[],
): readonly StrategyAgentMessageView[] {
  const byId = new Map<string, StrategyAgentMessageView>();
  for (const message of [...older, ...current]) byId.set(message.id, message);
  return Object.freeze(
    [...byId.values()].sort(
      (left, right) =>
        left.sequenceNumber - right.sequenceNumber ||
        left.id.localeCompare(right.id),
    ),
  );
}

function ActionFailure({
  state,
}: Readonly<{
  state: Extract<StrategyAgentActionState, { status: "error" }>;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  return (
    <>
      <span>
        {t(`actions.errors.${actionErrorMessageKeys[state.code]}` as const)}
      </span>
      <span className="font-mono type-caption break-all">
        {t("actions.correlation", { id: state.correlationId })}
      </span>
    </>
  );
}

function SourceButton({
  source,
}: Readonly<{ source: StrategyAgentSourceView }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  const label = t(
    `sources.kinds.${sourceKindMessageKeys[source.sourceKind]}` as const,
  );
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            aria-label={t("sources.open", { source: label })}
            size="xs"
            type="button"
            variant="outline"
          />
        }
      >
        <Link2Icon aria-hidden="true" data-icon="inline-start" />
        {t("sources.citation", {
          number: source.sourceOrdinal + 1,
          source: label,
        })}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
        <PopoverHeader>
          <PopoverTitle>{label}</PopoverTitle>
          <PopoverDescription>{source.claimKey}</PopoverDescription>
        </PopoverHeader>
        <dl className="flex flex-col gap-2 text-muted-foreground">
          <div className="flex flex-col gap-1">
            <dt className="type-label">{t("sources.sourceKey")}</dt>
            <dd className="font-mono type-caption break-all">
              {source.sourceKey}
            </dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="type-label">{t("sources.contentChecksum")}</dt>
            <dd className="font-mono type-caption break-all">
              {source.contentChecksum}
            </dd>
          </div>
        </dl>
      </PopoverContent>
    </Popover>
  );
}

function ProposalDiff({
  proposal,
}: Readonly<{ proposal: StrategyAgentProposalView }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {proposal.diffs.map((diff) => (
        <div
          className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
          key={diff.block}
        >
          <h4 className="font-heading type-card-title font-semibold">
            {t(`proposal.blocks.${diff.block}`)}
          </h4>
          <div className="grid min-w-0 gap-3 md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="type-label text-muted-foreground">
                {t("proposal.before")}
              </span>
              <p className="break-words whitespace-pre-wrap">{diff.before}</p>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="type-label text-muted-foreground">
                {t("proposal.after")}
              </span>
              <p className="break-words whitespace-pre-wrap">{diff.after}</p>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ProposalActions({
  actionKeys,
  confirmAction,
  conversation,
  onResolved,
  proposal,
  rejectAction,
}: Readonly<{
  actionKeys: Readonly<{ confirm: string; reject: string }>;
  confirmAction: StrategyAgentMutationAction;
  conversation: StrategyAgentConversationView;
  onResolved: (proposalId: string) => void;
  proposal: StrategyAgentProposalView;
  rejectAction: StrategyAgentMutationAction;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  const [warningAcknowledged, setWarningAcknowledged] = useState(false);
  const confirmFeedbackRef = useRef<HTMLDivElement>(null);
  const rejectFeedbackRef = useRef<HTMLDivElement>(null);
  const [confirmState, confirmFormAction, confirmPending] = useActionState(
    confirmAction,
    idleStrategyAgentActionState,
  );
  const [rejectState, rejectFormAction, rejectPending] = useActionState(
    rejectAction,
    idleStrategyAgentActionState,
  );
  const exactBaseAvailable =
    conversation.currentStrategyVersionId !== null &&
    conversation.currentStrategyContentChecksum !== null &&
    conversation.currentStrategyLockVersion !== null;

  useEffect(() => {
    if (confirmState.status === "error") confirmFeedbackRef.current?.focus();
    if (confirmState.status === "success") {
      onResolved(proposal.id);
      document
        .getElementById(
          confirmState.kind === "confirmed"
            ? strategyHeadingId
            : agentHeadingId,
        )
        ?.focus();
    }
  }, [confirmState, onResolved, proposal.id]);

  useEffect(() => {
    if (rejectState.status === "error") rejectFeedbackRef.current?.focus();
    if (rejectState.status === "success") {
      onResolved(proposal.id);
      document.getElementById(agentHeadingId)?.focus();
    }
  }, [onResolved, proposal.id, rejectState]);

  if (!exactBaseAvailable) {
    return (
      <p className="type-caption text-muted-foreground">
        {t("proposal.currentBaseUnavailable")}
      </p>
    );
  }

  const controlsPending = confirmPending || rejectPending;
  return (
    <div className="flex flex-col gap-3">
      {proposal.requiresWarningAcknowledgement ? (
        <Alert role="note" variant="warning">
          <ShieldAlertIcon aria-hidden="true" />
          <AlertTitle>{t("proposal.warning.title")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <span>{t("proposal.warning.description")}</span>
            <Field
              data-disabled={controlsPending || undefined}
              orientation="horizontal"
            >
              <Checkbox
                checked={warningAcknowledged}
                disabled={controlsPending}
                id={`strategy-proposal-${proposal.id}-warning`}
                onCheckedChange={(checked) =>
                  setWarningAcknowledged(checked === true)
                }
              />
              <FieldLabel htmlFor={`strategy-proposal-${proposal.id}-warning`}>
                {t("proposal.warning.acknowledge")}
              </FieldLabel>
            </Field>
          </AlertDescription>
        </Alert>
      ) : null}

      {confirmState.status === "error" ? (
        <Alert ref={confirmFeedbackRef} tabIndex={-1} variant="destructive">
          <AlertTitle>{t("actions.confirmError")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-1">
            <ActionFailure state={confirmState} />
          </AlertDescription>
        </Alert>
      ) : null}
      {rejectState.status === "error" ? (
        <Alert ref={rejectFeedbackRef} tabIndex={-1} variant="destructive">
          <AlertTitle>{t("actions.rejectError")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-1">
            <ActionFailure state={rejectState} />
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <form action={confirmFormAction}>
          <input name="roleId" type="hidden" value={conversation.roleId} />
          <input name="proposalId" type="hidden" value={proposal.id} />
          <input
            name="proposalChecksum"
            type="hidden"
            value={proposal.checksum}
          />
          <input
            name="expectedCurrentVersionId"
            type="hidden"
            value={conversation.currentStrategyVersionId ?? ""}
          />
          <input
            name="expectedContentChecksum"
            type="hidden"
            value={conversation.currentStrategyContentChecksum ?? ""}
          />
          <input
            name="expectedRootLockVersion"
            type="hidden"
            value={conversation.currentStrategyLockVersion ?? ""}
          />
          <input
            name="warningAcknowledged"
            type="hidden"
            value={warningAcknowledged ? "true" : "false"}
          />
          <input
            name="idempotencyKey"
            type="hidden"
            value={actionKeys.confirm}
          />
          <Button
            disabled={
              controlsPending ||
              confirmState.status === "success" ||
              (proposal.requiresWarningAcknowledgement && !warningAcknowledged)
            }
            size="sm"
            type="submit"
          >
            {confirmPending ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
                data-icon="inline-start"
              />
            ) : (
              <CheckCircle2Icon aria-hidden="true" data-icon="inline-start" />
            )}
            {confirmPending
              ? t("proposal.applying")
              : proposal.requiresWarningAcknowledgement
                ? t("proposal.applyDespiteWarning")
                : t("proposal.confirm")}
          </Button>
        </form>
        <form action={rejectFormAction}>
          <input name="roleId" type="hidden" value={conversation.roleId} />
          <input name="proposalId" type="hidden" value={proposal.id} />
          <input
            name="proposalChecksum"
            type="hidden"
            value={proposal.checksum}
          />
          <input
            name="idempotencyKey"
            type="hidden"
            value={actionKeys.reject}
          />
          <Button
            disabled={controlsPending || rejectState.status === "success"}
            size="sm"
            type="submit"
            variant="outline"
          >
            {rejectPending ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
                data-icon="inline-start"
              />
            ) : (
              <XCircleIcon aria-hidden="true" data-icon="inline-start" />
            )}
            {rejectPending ? t("proposal.rejecting") : t("proposal.reject")}
          </Button>
        </form>
      </div>
    </div>
  );
}

function ProposalCard({
  actionKeys,
  confirmAction,
  conversation,
  onResolved,
  proposal,
  rejectAction,
}: Readonly<{
  actionKeys: Readonly<{ confirm: string; reject: string }> | undefined;
  confirmAction: StrategyAgentMutationAction;
  conversation: StrategyAgentConversationView;
  onResolved: (proposalId: string) => void;
  proposal: StrategyAgentProposalView;
  rejectAction: StrategyAgentMutationAction;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  const statusKey = proposalStatusMessageKeys[proposal.status];
  return (
    <Card aria-labelledby={`strategy-proposal-${proposal.id}-title`} size="sm">
      <CardHeader>
        <CardTitle>
          <h3 id={`strategy-proposal-${proposal.id}-title`}>
            {t("proposal.title", {
              version: proposal.baseStrategyVersionNumber,
            })}
          </h3>
        </CardTitle>
        <CardDescription>
          {t("proposal.changedBlocks", {
            blocks: proposal.changedBlocks
              .map((block) => t(`proposal.blocks.${block}`))
              .join(", "),
          })}
        </CardDescription>
        <CardAction>
          <Badge variant={proposalBadgeVariant(proposal.status)}>
            {t(`proposal.status.${statusKey}` as const)}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {proposal.diffs.length > 0 ? (
          <ProposalDiff proposal={proposal} />
        ) : (
          <p className="type-caption text-muted-foreground">
            {t("proposal.noDiff")}
          </p>
        )}
        <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-muted p-3">
          <span className="type-label text-muted-foreground">
            {t("proposal.savedReason")}
          </span>
          <p className="break-words whitespace-pre-wrap">
            {proposal.originatingMemberMessage}
          </p>
        </div>
        {proposal.status === "pending" &&
        conversation.unavailableReason === "inactive" ? (
          <p className="type-caption text-muted-foreground">
            {t("proposal.inactiveReadOnly")}
          </p>
        ) : proposal.status === "pending" && actionKeys !== undefined ? (
          <ProposalActions
            actionKeys={actionKeys}
            confirmAction={confirmAction}
            conversation={conversation}
            onResolved={onResolved}
            proposal={proposal}
            rejectAction={rejectAction}
          />
        ) : (
          <p className="type-caption text-muted-foreground">
            {proposal.status === "confirmed" &&
            proposal.appliedStrategyVersionNumber !== null
              ? t("proposal.outcomes.confirmed", {
                  version: proposal.appliedStrategyVersionNumber,
                })
              : proposal.status === "rejected"
                ? t("proposal.outcomes.rejected")
                : proposal.status === "stale"
                  ? proposal.derivedStale &&
                    proposal.persistedStatus === "pending"
                    ? t("proposal.outcomes.derivedStale")
                    : t("proposal.outcomes.stale")
                  : proposal.status === "no_change"
                    ? t("proposal.outcomes.noChange")
                    : t("proposal.outcomes.pending")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function RefusalHelp({
  message,
}: Readonly<{ message: StrategyAgentMessageView }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  if (message.refusalTopic === null) return null;
  const key = refusalTopicMessageKeys[message.refusalTopic];
  const href = message.refusalHelp?.href;
  return (
    <Alert role="note">
      <AlertTitle>{t(`refusal.${key}.title` as const)}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-2">
        <span>{t(`refusal.${key}.description` as const)}</span>
        {href === null || href === undefined ? null : (
          <Link
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href={href as Route}
          >
            {t(`refusal.${key}.link` as const)}
          </Link>
        )}
      </AlertDescription>
    </Alert>
  );
}

function ConversationMessage({
  confirmAction,
  conversation,
  message,
  onProposalResolved,
  proposalActionKeys,
  rejectAction,
}: Readonly<{
  proposalActionKeys: StrategyAgentProposalActionKeys;
  confirmAction: StrategyAgentMutationAction;
  conversation: StrategyAgentConversationView;
  message: StrategyAgentMessageView;
  onProposalResolved: (proposalId: string) => void;
  rejectAction: StrategyAgentMutationAction;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  const format = useFormatter();
  const assistantKey =
    message.assistantKind === null
      ? null
      : assistantKindMessageKeys[message.assistantKind];
  return (
    <li
      className={cn(
        "flex w-full flex-col gap-2",
        message.role === "member"
          ? "ml-auto max-w-[85%] items-end sm:max-w-[72%]"
          : "mr-auto max-w-[92%] items-start sm:max-w-[82%]",
      )}
      id={`strategy-message-${message.id}`}
    >
      <article
        aria-label={
          message.role === "member"
            ? t("message.memberLabel")
            : t("message.assistantLabel")
        }
        className={cn(
          "flex w-full flex-col gap-2 rounded-xl p-3",
          message.role === "member"
            ? "rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm border bg-card",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="type-label font-semibold">
            {message.role === "member"
              ? t("message.member")
              : t("message.agent")}
          </span>
          <time
            className={cn(
              "type-caption",
              message.role === "member"
                ? "text-primary-foreground"
                : "text-muted-foreground",
            )}
            dateTime={message.createdAt.toISOString()}
          >
            {format.dateTime(message.createdAt, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </time>
        </div>
        {assistantKey === null ? null : (
          <Badge
            className="self-start"
            variant={assistantBadgeVariant(message.assistantKind!)}
          >
            {t(`message.kinds.${assistantKey}` as const)}
          </Badge>
        )}
        <p className="break-words whitespace-pre-wrap">{message.content}</p>
        {message.sources.length === 0 ? null : (
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={t("sources.label")}
          >
            {message.sources.map((source) => (
              <SourceButton
                key={`${source.claimKey}:${source.sourceOrdinal}`}
                source={source}
              />
            ))}
          </div>
        )}
      </article>
      <RefusalHelp message={message} />
      {message.proposal === null ? null : (
        <ProposalCard
          actionKeys={proposalActionKeys[message.proposal.id]}
          confirmAction={confirmAction}
          conversation={conversation}
          onResolved={onProposalResolved}
          proposal={message.proposal}
          rejectAction={rejectAction}
        />
      )}
    </li>
  );
}

function RetryTurn({
  actionKey,
  conversation,
  retryAction,
}: Readonly<{
  actionKey: string;
  conversation: StrategyAgentConversationView;
  retryAction: StrategyAgentMutationAction;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  const feedbackRef = useRef<HTMLDivElement>(null);
  const [state, formAction, pending] = useActionState(
    retryAction,
    idleStrategyAgentActionState,
  );
  const turn = conversation.latestTurn;

  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
  }, [state]);

  if (turn === null) return null;

  if (
    (turn.status !== "failed" &&
      turn.status !== "dead_lettered" &&
      turn.status !== "cancelled") ||
    !turn.retryEligible ||
    conversation.unavailableReason !== "retry_required"
  ) {
    return null;
  }
  const exactBaseAvailable =
    conversation.currentStrategyVersionId !== null &&
    conversation.currentStrategyContentChecksum !== null &&
    conversation.currentStrategyLockVersion !== null &&
    conversation.roleBrainVersionId !== null &&
    conversation.companyBrainVersionId !== null;

  return (
    <form action={formAction} className="flex flex-col items-start gap-3">
      <input name="roleId" type="hidden" value={conversation.roleId} />
      <input name="terminalJobId" type="hidden" value={turn.jobId} />
      <input
        name="expectedCurrentVersionId"
        type="hidden"
        value={conversation.currentStrategyVersionId ?? ""}
      />
      <input
        name="expectedContentChecksum"
        type="hidden"
        value={conversation.currentStrategyContentChecksum ?? ""}
      />
      <input
        name="expectedRootLockVersion"
        type="hidden"
        value={conversation.currentStrategyLockVersion ?? ""}
      />
      <input
        name="expectedRoleBrainVersionId"
        type="hidden"
        value={conversation.roleBrainVersionId ?? ""}
      />
      <input
        name="expectedCompanyBrainVersionId"
        type="hidden"
        value={conversation.companyBrainVersionId ?? ""}
      />
      <input name="idempotencyKey" type="hidden" value={actionKey} />
      {state.status === "error" ? (
        <Alert ref={feedbackRef} tabIndex={-1} variant="destructive">
          <AlertTitle>{t("actions.retryError")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-1">
            <ActionFailure state={state} />
          </AlertDescription>
        </Alert>
      ) : null}
      <Button
        disabled={
          !exactBaseAvailable ||
          pending ||
          (state.status === "success" && state.actionKey === actionKey)
        }
        type="submit"
        variant="outline"
      >
        {pending ? (
          <LoaderCircleIcon
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
            data-icon="inline-start"
          />
        ) : (
          <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
        )}
        {pending ? t("actions.retrying") : t("actions.retry")}
      </Button>
    </form>
  );
}

function Composer({
  actionKey,
  conversation,
  submitAction,
}: Readonly<{
  actionKey: string;
  conversation: StrategyAgentConversationView;
  submitAction: StrategyAgentMutationAction;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  const feedbackId = useId();
  const feedbackRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<
    Readonly<{ actionKey: string; value: string }>
  >(() => Object.freeze({ actionKey, value: "" }));
  const [state, formAction, pending] = useActionState(
    submitAction,
    idleStrategyAgentActionState,
  );
  const draftValue =
    draft.actionKey === actionKey
      ? draft.value
      : state.status === "success"
        ? ""
        : draft.value;
  const normalized = normalizeStrategyAgentMemberMessage(draftValue);
  const invalid = draftValue.length > 0 && normalized === null;
  const describedBy = `${feedbackId}-help${state.status === "error" ? ` ${feedbackId}` : ""}`;

  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
    if (state.status === "success") textareaRef.current?.focus();
  }, [state]);

  const requestSubmit = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || (!event.ctrlKey && !event.metaKey)) return;
    event.preventDefault();
    if (normalized !== null && conversation.submitEligible && !pending) {
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <form action={formAction} className="w-full">
      <input name="roleId" type="hidden" value={conversation.roleId} />
      <input
        name="conversationId"
        type="hidden"
        value={conversation.conversationId ?? ""}
      />
      <input
        name="expectedCurrentVersionId"
        type="hidden"
        value={conversation.currentStrategyVersionId ?? ""}
      />
      <input
        name="expectedContentChecksum"
        type="hidden"
        value={conversation.currentStrategyContentChecksum ?? ""}
      />
      <input
        name="expectedRootLockVersion"
        type="hidden"
        value={conversation.currentStrategyLockVersion ?? ""}
      />
      <input
        name="expectedRoleBrainVersionId"
        type="hidden"
        value={conversation.roleBrainVersionId ?? ""}
      />
      <input
        name="expectedCompanyBrainVersionId"
        type="hidden"
        value={conversation.companyBrainVersionId ?? ""}
      />
      <input name="idempotencyKey" type="hidden" value={actionKey} />
      <FieldGroup>
        <Field
          data-disabled={!conversation.submitEligible || pending || undefined}
          data-invalid={invalid || undefined}
        >
          <FieldLabel htmlFor="strategy-agent-message">
            {t("composer.label")}
          </FieldLabel>
          <Textarea
            aria-describedby={describedBy}
            aria-disabled={!conversation.submitEligible || pending || undefined}
            aria-invalid={invalid || undefined}
            id="strategy-agent-message"
            name="message"
            onChange={(event) =>
              setDraft(Object.freeze({ actionKey, value: event.target.value }))
            }
            onKeyDown={requestSubmit}
            placeholder={t("composer.placeholder")}
            readOnly={!conversation.submitEligible || pending}
            ref={textareaRef}
            rows={3}
            value={draftValue}
          />
          <FieldDescription id={`${feedbackId}-help`}>
            {conversation.submitEligible
              ? t("composer.help", {
                  count: strategyAgentMemberMessageMaximumCodePoints,
                })
              : conversation.unavailableReason === null
                ? t("composer.unavailable")
                : t(
                    `unavailable.${unavailableMessageKeys[conversation.unavailableReason]}` as const,
                  )}
          </FieldDescription>
          {invalid ? (
            <FieldError>
              {t("composer.error", {
                count: strategyAgentMemberMessageMaximumCodePoints,
              })}
            </FieldError>
          ) : null}
        </Field>
        {state.status === "error" ? (
          <Alert
            id={feedbackId}
            ref={feedbackRef}
            tabIndex={-1}
            variant="destructive"
          >
            <AlertTitle>{t("actions.submitError")}</AlertTitle>
            <AlertDescription className="flex flex-col gap-1">
              <ActionFailure state={state} />
            </AlertDescription>
          </Alert>
        ) : null}
        <Button
          className="self-start"
          disabled={
            !conversation.submitEligible ||
            normalized === null ||
            pending ||
            (state.status === "success" && state.actionKey === actionKey)
          }
          type="submit"
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : (
            <SendIcon aria-hidden="true" data-icon="inline-start" />
          )}
          {pending ? t("actions.sending") : t("actions.send")}
        </Button>
      </FieldGroup>
    </form>
  );
}

function TurnStatus({
  conversation,
}: Readonly<{ conversation: StrategyAgentConversationView }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  const turn = conversation.latestTurn;
  if (turn === null || turn.status === "succeeded") return null;
  const statusKey = turnStatusMessageKeys[turn.status];
  const active = turn.status === "pending" || turn.status === "processing";
  return (
    <Alert
      aria-atomic="true"
      aria-live={active ? "polite" : undefined}
      role={active ? "status" : "alert"}
      variant={
        turn.status === "failed" || turn.status === "dead_lettered"
          ? "destructive"
          : turn.status === "cancelled"
            ? "warning"
            : "info"
      }
    >
      {active ? (
        turn.status === "pending" ? (
          <Clock3Icon aria-hidden="true" />
        ) : (
          <LoaderCircleIcon
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
        )
      ) : (
        <AlertCircleIcon aria-hidden="true" />
      )}
      <AlertTitle>{t(`turn.status.${statusKey}.title` as const)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-1">
        <span>{t(`turn.status.${statusKey}.description` as const)}</span>
        <span className="type-caption text-muted-foreground">
          {t("turn.attempts", {
            business: turn.attemptNumber,
            executions: turn.executionAttemptCount,
          })}
        </span>
        {turn.errorCode === null ? null : (
          <span className="font-mono type-caption break-all">
            {t("turn.errorCode", { code: turn.errorCode })}
          </span>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function StrategyAgentPanel({
  actionKeys,
  confirmAction,
  conversation,
  loadOlderAction,
  rejectAction,
  retryAction,
  submitAction,
}: StrategyAgentPanelProps) {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  const router = useRouter();
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const loadFeedbackRef = useRef<HTMLDivElement>(null);
  const [history, setHistory] = useState(() =>
    Object.freeze({
      conversationId: conversation.conversationId,
      cursor: conversation.olderCursor,
      loaded: false as boolean,
      messages: Object.freeze([]) as readonly StrategyAgentMessageView[],
      proposalActionKeys: Object.freeze({}) as StrategyAgentProposalActionKeys,
      state: idleStrategyAgentOlderPageState as StrategyAgentOlderPageState,
    }),
  );
  const [showJump, setShowJump] = useState(false);
  const [polling, setPolling] = useState<
    Readonly<{ count: number; jobId: string | null }>
  >(() => Object.freeze({ jobId: null as string | null, count: 0 }));
  const [loadingOlder, startLoadingOlder] = useTransition();
  const [refreshing, startRefresh] = useTransition();
  const wasNearLatestRef = useRef(true);
  const lastMessageIdRef = useRef<string | null>(null);
  const historyIsCurrent =
    history.conversationId === conversation.conversationId;
  const olderCursor =
    historyIsCurrent && history.loaded
      ? history.cursor
      : conversation.olderCursor;
  const olderState = historyIsCurrent
    ? history.state
    : idleStrategyAgentOlderPageState;
  const messages = useMemo(
    () =>
      mergePages(
        historyIsCurrent ? history.messages : [],
        conversation.messages,
      ),
    [conversation.messages, history.messages, historyIsCurrent],
  );
  const proposalActionKeys = useMemo<StrategyAgentProposalActionKeys>(
    () =>
      Object.freeze({
        ...(historyIsCurrent ? history.proposalActionKeys : {}),
        ...actionKeys.proposal,
      }),
    [actionKeys.proposal, history.proposalActionKeys, historyIsCurrent],
  );
  const turnActive =
    conversation.latestTurn?.status === "pending" ||
    conversation.latestTurn?.status === "processing";
  const activeJobId = turnActive
    ? (conversation.latestTurn?.jobId ?? null)
    : null;
  const pollCount = polling.jobId === activeJobId ? polling.count : 0;
  const pollingPaused = turnActive && pollCount >= maximumVisiblePolls;

  useEffect(() => {
    if (!turnActive || pollingPaused || refreshing) return;
    const timeout = setTimeout(() => {
      setPolling((current) =>
        Object.freeze({
          count: current.jobId === activeJobId ? current.count + 1 : 1,
          jobId: activeJobId,
        }),
      );
      startRefresh(() => router.refresh());
    }, pollingIntervalMs);
    return () => clearTimeout(timeout);
  }, [
    activeJobId,
    pollCount,
    pollingPaused,
    refreshing,
    router,
    startRefresh,
    turnActive,
  ]);

  const viewport = useCallback(
    () =>
      scrollAreaRef.current?.querySelector<HTMLElement>(
        '[data-slot="scroll-area-viewport"]',
      ) ?? null,
    [],
  );

  useEffect(() => {
    const node = viewport();
    if (node === null) return;
    const update = () => {
      const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
      const nearLatest = distance <= 32;
      wasNearLatestRef.current = nearLatest;
      setShowJump(!nearLatest);
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    return () => node.removeEventListener("scroll", update);
  }, [messages.length, viewport]);

  useEffect(() => {
    const latestId = messages.at(-1)?.id ?? null;
    const previousId = lastMessageIdRef.current;
    lastMessageIdRef.current = latestId;
    const node = viewport();
    if (node === null || latestId === null || latestId === previousId) return;
    if (previousId === null || wasNearLatestRef.current) {
      node.scrollTop = node.scrollHeight;
      wasNearLatestRef.current = true;
      setShowJump(false);
    } else {
      setShowJump(true);
    }
  }, [messages, viewport]);

  const loadOlder = () => {
    if (olderCursor === null || loadingOlder) return;
    const currentViewport = viewport();
    const previousHeight = currentViewport?.scrollHeight ?? 0;
    const formData = new FormData();
    formData.set("roleId", conversation.roleId);
    formData.set("beforeSequenceNumber", String(olderCursor.sequenceNumber));
    formData.set("beforeMessageId", olderCursor.id);
    startLoadingOlder(async () => {
      const result = await loadOlderAction(formData);
      setHistory((current) =>
        Object.freeze({
          conversationId: conversation.conversationId,
          cursor:
            result.status === "success"
              ? result.page.olderCursor
              : historyIsCurrent
                ? current.cursor
                : conversation.olderCursor,
          loaded:
            result.status === "success"
              ? true
              : historyIsCurrent
                ? current.loaded
                : false,
          messages:
            result.status === "success"
              ? mergePages(
                  result.page.messages,
                  historyIsCurrent ? current.messages : [],
                )
              : historyIsCurrent
                ? current.messages
                : Object.freeze([]),
          proposalActionKeys:
            result.status === "success"
              ? Object.freeze({
                  ...(historyIsCurrent ? current.proposalActionKeys : {}),
                  ...result.proposalActionKeys,
                })
              : historyIsCurrent
                ? current.proposalActionKeys
                : Object.freeze({}),
          state: result,
        }),
      );
      if (result.status !== "success") {
        if (result.status === "error") loadFeedbackRef.current?.focus();
        return;
      }
      requestAnimationFrame(() => {
        const nextViewport = viewport();
        if (nextViewport !== null) {
          nextViewport.scrollTop += nextViewport.scrollHeight - previousHeight;
        }
      });
    });
  };

  const reloadResolvedHistoricalProposal = useCallback(
    (proposalId: string) => {
      if (
        !historyIsCurrent ||
        history.proposalActionKeys[proposalId] === undefined
      ) {
        return;
      }
      const cursor = conversation.olderCursor;
      setHistory(
        Object.freeze({
          conversationId: conversation.conversationId,
          cursor,
          loaded: false,
          messages: Object.freeze([]),
          proposalActionKeys: Object.freeze({}),
          state: idleStrategyAgentOlderPageState,
        }),
      );
      if (cursor === null) return;

      const formData = new FormData();
      formData.set("roleId", conversation.roleId);
      formData.set("beforeSequenceNumber", String(cursor.sequenceNumber));
      formData.set("beforeMessageId", cursor.id);
      startLoadingOlder(async () => {
        const result = await loadOlderAction(formData);
        setHistory(
          Object.freeze({
            conversationId: conversation.conversationId,
            cursor:
              result.status === "success"
                ? result.page.olderCursor
                : conversation.olderCursor,
            loaded: result.status === "success",
            messages:
              result.status === "success"
                ? result.page.messages
                : Object.freeze([]),
            proposalActionKeys:
              result.status === "success"
                ? result.proposalActionKeys
                : Object.freeze({}),
            state: result,
          }),
        );
        if (result.status === "error") loadFeedbackRef.current?.focus();
      });
    },
    [
      conversation.conversationId,
      conversation.olderCursor,
      conversation.roleId,
      history.proposalActionKeys,
      historyIsCurrent,
      loadOlderAction,
    ],
  );

  const badgeVariant = turnActive
    ? ("info" as const)
    : conversation.submitEligible
      ? ("success" as const)
      : ("secondary" as const);

  return (
    <Card aria-labelledby={agentHeadingId} data-slot="strategy-agent">
      <CardHeader>
        <CardTitle>
          <h2 id={agentHeadingId} tabIndex={-1}>
            {t("title")}
          </h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
        <CardAction>
          <Badge variant={badgeVariant}>
            {turnActive
              ? t("badges.working")
              : conversation.submitEligible
                ? t("badges.ready")
                : t("badges.unavailable")}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <TurnStatus conversation={conversation} />
        {pollingPaused ? (
          <Alert role="status">
            <Clock3Icon aria-hidden="true" />
            <AlertTitle>{t("polling.pausedTitle")}</AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-2">
              <span>{t("polling.pausedDescription")}</span>
              <Button
                disabled={refreshing}
                onClick={() => {
                  setPolling(Object.freeze({ count: 0, jobId: activeJobId }));
                  startRefresh(() => router.refresh());
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
                {t("polling.refresh")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {olderState.status === "error" ? (
          <Alert ref={loadFeedbackRef} tabIndex={-1} variant="destructive">
            <AlertTitle>{t("history.errorTitle")}</AlertTitle>
            <AlertDescription className="flex flex-col gap-1">
              <span>{t("history.errorDescription")}</span>
              <span className="font-mono type-caption break-all">
                {t("actions.correlation", {
                  id: olderState.correlationId,
                })}
              </span>
            </AlertDescription>
          </Alert>
        ) : null}
        {messages.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessagesSquareIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("empty.title")}</EmptyTitle>
              <EmptyDescription>{t("empty.description")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="relative min-w-0">
            <ScrollArea className="h-[28rem] min-w-0 pr-3" ref={scrollAreaRef}>
              <div className="flex min-w-0 flex-col gap-3">
                {olderCursor === null ? null : (
                  <Button
                    className="self-center"
                    disabled={loadingOlder}
                    onClick={loadOlder}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {loadingOlder ? (
                      <LoaderCircleIcon
                        aria-hidden="true"
                        className="animate-spin motion-reduce:animate-none"
                        data-icon="inline-start"
                      />
                    ) : (
                      <RefreshCwIcon
                        aria-hidden="true"
                        data-icon="inline-start"
                      />
                    )}
                    {loadingOlder
                      ? t("history.loading")
                      : t("history.loadOlder")}
                  </Button>
                )}
                <div
                  aria-label={t("log.label")}
                  aria-live="polite"
                  aria-relevant="additions"
                  role="log"
                >
                  <ol className="flex min-w-0 flex-col gap-4">
                    {messages.map((message) => (
                      <ConversationMessage
                        confirmAction={confirmAction}
                        conversation={conversation}
                        key={message.id}
                        message={message}
                        onProposalResolved={reloadResolvedHistoricalProposal}
                        proposalActionKeys={proposalActionKeys}
                        rejectAction={rejectAction}
                      />
                    ))}
                  </ol>
                </div>
              </div>
            </ScrollArea>
            {showJump ? (
              <Button
                className="absolute right-3 bottom-3"
                onClick={() => {
                  const node = viewport();
                  if (node !== null) node.scrollTop = node.scrollHeight;
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                <ArrowDownIcon aria-hidden="true" data-icon="inline-start" />
                {t("log.jumpToLatest")}
              </Button>
            ) : null}
          </div>
        )}
        <RetryTurn
          actionKey={actionKeys.retry}
          conversation={conversation}
          retryAction={retryAction}
        />
      </CardContent>
      <CardFooter>
        <Composer
          actionKey={actionKeys.submit}
          conversation={conversation}
          submitAction={submitAction}
        />
      </CardFooter>
    </Card>
  );
}

export function StrategyAgentPanelSkeleton() {
  const t = useTranslations("Product.Role.sourcing.strategy.agent");
  return (
    <Card
      aria-busy="true"
      aria-label={t("loading")}
      aria-live="polite"
      role="status"
    >
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SparklesIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("loading")}</EmptyTitle>
            <EmptyDescription>{t("loadingDescription")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CardContent>
    </Card>
  );
}

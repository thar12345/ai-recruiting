import type { ReactNode } from "react";

import {
  CircleAlertIcon,
  CircleCheckIcon,
  ClockIcon,
  InfoIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import type { CandidateDecisionBatchOutcome } from "@provena/contracts";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ChatLink } from "@/features/chat/components/chat-link";
import { ProposalCardShell } from "@/features/chat/components/proposal-card-shell";
import { SearchApprovalActions } from "@/features/chat/components/search-approval-actions";
import {
  candidateDecisionBatchResultOf,
  candidateDecisionOutcomesOf,
  companyCreationResultOf,
} from "@/features/chat/tool-result-view-model";
import type {
  ConfirmProposedActionCode,
  DismissProposedActionCode,
  ProposedActionView,
} from "@/features/chat/proposal-action-state";

/** What the card tells the Member about a click that did not go through. */
export type ProposedActionNotice =
  ConfirmProposedActionCode | DismissProposedActionCode;

export type ProposedActionCardLoad =
  | Readonly<{ kind: "failed" }>
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "loaded"; view: ProposedActionView }>;

/**
 * Whose words say how a proposal ended. The search's are the default; a batch
 * of candidate decisions counts people, not searches, and says what became of
 * each; a Role's activation or archiving says what became of the Role; a
 * Company proposal says whether the Company exists.
 */
export type ProposedActionOutcomeKind =
  | "candidate_decisions"
  | "company"
  | "role_activation"
  | "role_archive"
  | "search";

/**
 * What a search proposal asks of its card beyond the generic proposal: it is
 * approved rather than confirmed, the Member can ask for changes, and a newer
 * proposal for the same Role can replace it.
 */
export type SearchApproval = Readonly<{
  /** Where the Member's change request goes; null when there is no composer to send it through. */
  requestChanges: Readonly<{
    maxLength: number;
    onSubmit: (text: string) => void;
  }> | null;
  /** A newer proposal for the same Role is drawn after this one. */
  superseded: boolean;
}>;

/** What a kind's body can draw around: whether it was replaced, and the time left. */
export type ProposedActionBodyState = Readonly<{
  /** The time left to approve, as a line to draw with the facts; null when it is not counting. */
  expires: ReactNode;
  replaced: boolean;
}>;

export type ProposedActionCardViewProps = Readonly<{
  /** The proposed change, drawn by the kind that proposed it. */
  children: ReactNode | ((state: ProposedActionBodyState) => ReactNode);
  /** Item keys the Member has left out while the proposal is pending. */
  excludedItemKeys: readonly string[];
  /** Names for batch items; an item without one is named by its key. */
  itemLabels?: Readonly<Record<string, string>> | undefined;
  load: ProposedActionCardLoad;
  notice: ProposedActionNotice | null;
  /** How the proposal's end is worded; the search's words when left out. */
  outcomeKind?: ProposedActionOutcomeKind | undefined;
  onConfirm: () => void;
  onDismiss: () => void;
  onProposeAgain: () => void;
  onRetry: () => void;
  onToggleItem: (key: string) => void;
  /** Milliseconds left, counted down by the caller from the database clock. */
  remainingMs: number;
  /** Set for a search proposal, which is approved and can be changed. */
  searchApproval?: SearchApproval | undefined;
  sendDisabled: boolean;
  submitting: "confirm" | "dismiss" | null;
}>;

const knownFailures = [
  "actor_forbidden",
  "company_inactive",
  "continuation_unavailable",
  "other_thread_run_active",
  "plan_exhausted",
  "plan_missing",
  "pool_changed",
  "role_brain_not_approved",
  "role_locked",
  "run_active",
  "thread_archived",
  "turn_in_flight",
] as const;
type KnownFailure = (typeof knownFailures)[number];

const roleActivationFailures = [
  "actor_forbidden",
  "company_inactive",
  "invalid_request",
  "role_brain_not_approved",
  "role_not_draft",
  "role_not_found",
  "time_zone_missing",
] as const;
type RoleActivationFailure = (typeof roleActivationFailures)[number];

const roleArchiveFailures = [
  "actor_forbidden",
  "intro_send_in_flight",
  "invalid_request",
  "outreach_in_flight",
  "role_not_found",
] as const;
type RoleArchiveFailure = (typeof roleArchiveFailures)[number];

/** A removed item is struck through and also says "Removed", never colour alone. */
const removedItemStyle = "text-muted-foreground line-through";

function isKnownFailure(code: string | null): code is KnownFailure {
  return knownFailures.some((known) => known === code);
}

function isRoleActivationFailure(
  code: string | null,
): code is RoleActivationFailure {
  return roleActivationFailures.some((known) => known === code);
}

function isRoleArchiveFailure(code: string | null): code is RoleArchiveFailure {
  return roleArchiveFailures.some((known) => known === code);
}

/** "24:31". The minutes are not capped: a proposal lives for thirty. */
export function formatRemaining(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The same time left as a machine-readable duration, "PT24M31S". */
function isoDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `PT${String(Math.floor(seconds / 60))}M${String(seconds % 60)}S`;
}

/** The words for one person's end in a confirmed batch, never colour alone. */
function outcomeKey(
  outcome: CandidateDecisionBatchOutcome,
  decision: "approve" | "reject",
):
  | "outcome.blocked"
  | "outcome.changed"
  | "outcome.decidedApprove"
  | "outcome.decidedReject"
  | "outcome.failed"
  | "outcome.suppressed"
  | "outcome.superseded" {
  return outcome === "decided"
    ? decision === "approve"
      ? "outcome.decidedApprove"
      : "outcome.decidedReject"
    : (`outcome.${outcome}` as const);
}

function Items({
  decision,
  excludedItemKeys,
  itemLabels,
  items,
  onToggleItem,
  outcomes,
  submitting,
  toggleable,
}: Readonly<{
  decision: "approve" | "reject";
  excludedItemKeys: readonly string[];
  itemLabels: Readonly<Record<string, string>> | undefined;
  items: ProposedActionView["items"];
  onToggleItem: (key: string) => void;
  outcomes: Readonly<Record<string, CandidateDecisionBatchOutcome>>;
  submitting: boolean;
  toggleable: boolean;
}>) {
  const t = useTranslations("Product.Chat.proposal.items");
  if (items.length === 0) return null;
  const included = items.length - excludedItemKeys.length;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="type-body text-muted-foreground">
        {t("included", { included, total: items.length })}
      </p>
      <ul aria-label={t("label")} className="flex flex-col gap-1">
        {items.map((item) => {
          const removed = excludedItemKeys.includes(item.key);
          const name = itemLabels?.[item.key] ?? item.key;
          const outcome = outcomes[item.key];
          return (
            <li
              className="flex min-w-0 items-center gap-2 type-reading"
              key={item.key}
            >
              <span
                className={cn(
                  "min-w-0 break-words",
                  removed && removedItemStyle,
                )}
              >
                {name}
              </span>
              {removed ? (
                <span className="type-body text-muted-foreground">
                  {t("removed")}
                </span>
              ) : outcome === undefined ? null : (
                <span className="type-body font-medium">
                  {t(outcomeKey(outcome, decision))}
                </span>
              )}
              {toggleable ? (
                <Button
                  className="ml-auto shrink-0"
                  disabled={submitting}
                  onClick={() => {
                    onToggleItem(item.key);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {removed
                    ? t("restore", { item: name })
                    : t("remove", { item: name })}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {toggleable && included === 0 ? (
        <p className="type-body text-muted-foreground" role="status">
          {t("keepOne")}
        </p>
      ) : null}
    </div>
  );
}

function NoticeAlert({ notice }: Readonly<{ notice: ProposedActionNotice }>) {
  const t = useTranslations("Product.Chat.proposal.error");
  return (
    <Alert role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>{t(notice)}</AlertDescription>
    </Alert>
  );
}

function Outcome({ view }: Readonly<{ view: ProposedActionView }>) {
  const t = useTranslations("Product.Chat.proposal.state");
  const failure = useTranslations("Product.Chat.proposal.failure");
  switch (view.status) {
    case "confirming":
      return (
        <p
          aria-busy="true"
          className="flex items-center gap-1.5 type-body text-muted-foreground"
          role="status"
        >
          <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {t("confirming")}
        </p>
      );
    case "executed": {
      const number = view.result?.runNumber;
      return (
        <Alert role="status" variant="success">
          <CircleCheckIcon aria-hidden="true" />
          <AlertDescription>
            {typeof number === "number"
              ? t("executed", { number })
              : t("executedUnnumbered")}
          </AlertDescription>
        </Alert>
      );
    }
    case "partially_executed":
      return (
        <Alert role="status" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{t("partiallyExecuted")}</AlertDescription>
        </Alert>
      );
    case "failed":
      return (
        <Alert role="status" variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>
            {isKnownFailure(view.outcomeCode)
              ? failure(view.outcomeCode)
              : t("failed")}
          </AlertDescription>
        </Alert>
      );
    case "stale":
    case "expired":
      return (
        <Alert role="status" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{t(view.status)}</AlertDescription>
        </Alert>
      );
    case "dismissed":
    case "cancelled":
      return (
        <Alert role="status" variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>{t(view.status)}</AlertDescription>
        </Alert>
      );
    case "pending":
      return null;
  }
}

/**
 * How a batch of candidate decisions ended, in people and not in searches. The
 * counts come from the result the executor wrote, read strictly: a result that
 * is not exactly that shape is not counted, and the summary then says only what
 * the status alone proves.
 */
function DecisionOutcome({ view }: Readonly<{ view: ProposedActionView }>) {
  const t = useTranslations("Product.Chat.proposal.candidateDecisions.state");
  const batch = candidateDecisionBatchResultOf(view.result);
  switch (view.status) {
    case "confirming":
      return (
        <p
          aria-busy="true"
          className="flex items-center gap-1.5 type-body text-muted-foreground"
          role="status"
        >
          <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {t("confirming")}
        </p>
      );
    case "executed": {
      const count = batch?.counts.decided ?? view.items.length;
      return (
        <Alert role="status" variant="success">
          <CircleCheckIcon aria-hidden="true" />
          <AlertDescription>
            {batch?.decision === "approve"
              ? t("executedApprove", { count })
              : t("executedReject", { count })}
          </AlertDescription>
        </Alert>
      );
    }
    case "partially_executed": {
      const decided = batch?.counts.decided ?? 0;
      return (
        <Alert role="status" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>
            {t("partiallyExecuted", {
              decided,
              others: (batch?.items.length ?? view.items.length) - decided,
            })}
          </AlertDescription>
        </Alert>
      );
    }
    case "failed":
      return (
        <Alert role="status" variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>{t("failed")}</AlertDescription>
        </Alert>
      );
    case "stale":
    case "expired":
      return (
        <Alert role="status" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{t(view.status)}</AlertDescription>
        </Alert>
      );
    case "dismissed":
    case "cancelled":
      return (
        <Alert role="status" variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>{t(view.status)}</AlertDescription>
        </Alert>
      );
    case "pending":
      return null;
  }
}

type RoleStatusMessages = Readonly<{
  cancelled: string;
  confirming: string;
  dismissed: string;
  executed: string;
  expired: string;
  failed: string;
  stale: string;
}>;

/**
 * How a Role status proposal ended, in words about the Role. A Role proposal is
 * one change that happens whole or not at all, so a partly done proposal reads
 * as one that did not go through.
 */
function RoleStatusOutcome({
  messages,
  status,
}: Readonly<{
  messages: RoleStatusMessages;
  status: ProposedActionView["status"];
}>) {
  switch (status) {
    case "confirming":
      return (
        <p
          aria-busy="true"
          className="flex items-center gap-1.5 type-body text-muted-foreground"
          role="status"
        >
          <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {messages.confirming}
        </p>
      );
    case "executed":
      return (
        <Alert role="status" variant="success">
          <CircleCheckIcon aria-hidden="true" />
          <AlertDescription>{messages.executed}</AlertDescription>
        </Alert>
      );
    case "partially_executed":
    case "failed":
      return (
        <Alert role="status" variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>{messages.failed}</AlertDescription>
        </Alert>
      );
    case "stale":
    case "expired":
      return (
        <Alert role="status" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{messages[status]}</AlertDescription>
        </Alert>
      );
    case "dismissed":
    case "cancelled":
      return (
        <Alert role="status" variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>{messages[status]}</AlertDescription>
        </Alert>
      );
    case "pending":
      return null;
  }
}

function RoleActivationOutcome({
  view,
}: Readonly<{ view: ProposedActionView }>) {
  const t = useTranslations("Product.Chat.proposal.roleActivation.state");
  const why = useTranslations("Product.Chat.proposal.roleActivation.failure");
  return (
    <RoleStatusOutcome
      messages={{
        cancelled: t("cancelled"),
        confirming: t("confirming"),
        dismissed: t("dismissed"),
        executed: t("executed"),
        expired: t("expired"),
        failed: isRoleActivationFailure(view.outcomeCode)
          ? why(view.outcomeCode)
          : t("failed"),
        stale: t("stale"),
      }}
      status={view.status}
    />
  );
}

function RoleArchiveOutcome({ view }: Readonly<{ view: ProposedActionView }>) {
  const t = useTranslations("Product.Chat.proposal.roleArchive.state");
  const failure = useTranslations("Product.Chat.proposal.roleArchive.failure");
  return (
    <RoleStatusOutcome
      messages={{
        cancelled: t("cancelled"),
        confirming: t("confirming"),
        dismissed: t("dismissed"),
        executed:
          view.outcomeCode === "role_already_archived"
            ? t("executedAlready")
            : t("executed"),
        expired: t("expired"),
        failed: isRoleArchiveFailure(view.outcomeCode)
          ? failure(view.outcomeCode)
          : t("failed"),
        stale: t("stale"),
      }}
      status={view.status}
    />
  );
}

const knownCompanyFailures = [
  "actor_forbidden",
  "company_already_exists",
  "company_inactive",
] as const;
type KnownCompanyFailure = (typeof knownCompanyFailures)[number];

function isKnownCompanyFailure(
  code: string | null,
): code is KnownCompanyFailure {
  return knownCompanyFailures.some((known) => known === code);
}

/**
 * How a Company proposal ended, in words about the Company and never a search.
 * An executed proposal links to the Company only when its result names a path
 * the executor could have written.
 */
function CompanyOutcome({ view }: Readonly<{ view: ProposedActionView }>) {
  const t = useTranslations("Product.Chat.proposal.company");
  const generic = useTranslations("Product.Chat.proposal.state");
  const created = companyCreationResultOf(view.result);
  switch (view.status) {
    case "confirming":
      return (
        <p
          aria-busy="true"
          className="flex items-center gap-1.5 type-body text-muted-foreground"
          role="status"
        >
          <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {t("state.confirming")}
        </p>
      );
    case "executed":
      return (
        <Alert role="status" variant="success">
          <CircleCheckIcon aria-hidden="true" />
          <AlertDescription>
            {t("state.executed")}
            {created === null ? null : (
              <ChatLink
                className="mt-1 block w-fit font-medium break-words text-primary"
                href={created.companyHref}
              >
                {t("state.open")}
              </ChatLink>
            )}
          </AlertDescription>
        </Alert>
      );
    case "partially_executed":
      return (
        <Alert role="status" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{generic("partiallyExecuted")}</AlertDescription>
        </Alert>
      );
    case "failed":
      return (
        <Alert role="status" variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>
            {isKnownCompanyFailure(view.outcomeCode)
              ? t(`failure.${view.outcomeCode}`)
              : t("state.failed")}
          </AlertDescription>
        </Alert>
      );
    case "stale":
    case "expired":
      return (
        <Alert role="status" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{t(`state.${view.status}`)}</AlertDescription>
        </Alert>
      );
    case "dismissed":
    case "cancelled":
      return (
        <Alert role="status" variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription>{t(`state.${view.status}`)}</AlertDescription>
        </Alert>
      );
    case "pending":
      return null;
  }
}

function EndedOutcome({
  kind,
  view,
}: Readonly<{
  kind: ProposedActionOutcomeKind;
  view: ProposedActionView;
}>) {
  switch (kind) {
    case "candidate_decisions":
      return <DecisionOutcome view={view} />;
    case "company":
      return <CompanyOutcome view={view} />;
    case "role_activation":
      return <RoleActivationOutcome view={view} />;
    case "role_archive":
      return <RoleArchiveOutcome view={view} />;
    case "search":
      return <Outcome view={view} />;
  }
}

/** A proposal a newer one can replace is one that was never decided and can no longer be. */
function canBeReplaced(status: ProposedActionView["status"]): boolean {
  return (
    status === "pending" ||
    status === "stale" ||
    status === "expired" ||
    status === "cancelled"
  );
}

/** Where a search proposal stands, as the words beside its heading. */
function SearchBadge({
  replaced,
  status,
}: Readonly<{
  replaced: boolean;
  status: ProposedActionView["status"];
}>) {
  const t = useTranslations("Product.Chat.proposal.sourcingSearch.badge");
  if (replaced)
    return (
      <Badge size="lg" variant="outline">
        {t("replaced")}
      </Badge>
    );
  switch (status) {
    case "pending":
      return (
        <Badge size="lg" variant="secondary">
          {t("waiting")}
        </Badge>
      );
    case "confirming":
      return (
        <Badge size="lg" variant="secondary">
          {t("approving")}
        </Badge>
      );
    case "executed":
      return (
        <Badge size="lg" variant="success">
          {t("approved")}
        </Badge>
      );
    default:
      return null;
  }
}

/** Ended in a way another proposal can answer: the content moved on or time ran out. */
function offersProposeAgain(status: ProposedActionView["status"]): boolean {
  return status === "stale" || status === "expired" || status === "cancelled";
}

/**
 * The proposal card as the Member sees it, drawn from what the database said
 * last. It owns no state and calls no action: the container passes both in, so
 * the same view draws every state on the specimen page.
 */
export function ProposedActionCardView({
  children,
  excludedItemKeys,
  itemLabels,
  load,
  notice,
  onConfirm,
  onDismiss,
  onProposeAgain,
  onRetry,
  onToggleItem,
  outcomeKind = "search",
  remainingMs,
  searchApproval,
  sendDisabled,
  submitting,
}: ProposedActionCardViewProps) {
  const t = useTranslations("Product.Chat.proposal");
  const searchCopy = useTranslations("Product.Chat.proposal.sourcingSearch");
  const heading =
    searchApproval === undefined ? undefined : searchCopy("heading");

  if (load.kind === "loading") {
    return <ProposalCardShell heading={heading} state="loading" />;
  }
  if (load.kind === "failed") {
    return (
      <ProposalCardShell
        heading={heading}
        actions={
          <Button onClick={onRetry} size="sm" type="button" variant="outline">
            {t("retry")}
          </Button>
        }
        state="error"
      />
    );
  }

  const { view } = load;
  const busy = submitting !== null;
  const pending = view.status === "pending";
  const allRemoved =
    view.items.length > 0 && excludedItemKeys.length >= view.items.length;
  const canAct = view.canConfirm && (pending || view.status === "confirming");
  const replaced =
    searchApproval?.superseded === true && canBeReplaced(view.status);
  const expires = pending ? (
    <time dateTime={isoDuration(remainingMs)}>
      {t("expiresIn", { time: formatRemaining(remainingMs) })}
    </time>
  ) : null;

  const actions = replaced ? undefined : canAct && searchApproval ? (
    <SearchApprovalActions
      approving={submitting === "confirm"}
      busy={busy}
      onApprove={onConfirm}
      requestChanges={
        pending && searchApproval.requestChanges !== null
          ? { ...searchApproval.requestChanges, sendDisabled }
          : null
      }
    />
  ) : canAct ? (
    <>
      <Button
        aria-busy={submitting === "confirm"}
        disabled={busy || allRemoved}
        onClick={onConfirm}
        size="sm"
        type="button"
      >
        {submitting === "confirm" ? t("confirming") : t("confirm")}
      </Button>
      {pending ? (
        <Button
          aria-busy={submitting === "dismiss"}
          disabled={busy}
          onClick={onDismiss}
          size="sm"
          type="button"
          variant="outline"
        >
          {submitting === "dismiss" ? t("dismissing") : t("dismiss")}
        </Button>
      ) : null}
    </>
  ) : offersProposeAgain(view.status) ? (
    <Button
      disabled={sendDisabled}
      onClick={onProposeAgain}
      size="sm"
      type="button"
      variant="outline"
    >
      {t("proposeAgain")}
    </Button>
  ) : undefined;

  const body =
    typeof children === "function"
      ? children({ expires: replaced ? null : expires, replaced })
      : children;

  return (
    <ProposalCardShell
      actions={actions}
      badge={
        searchApproval === undefined ? undefined : (
          <SearchBadge replaced={replaced} status={view.status} />
        )
      }
      heading={heading}
      hideWaitingLine={searchApproval !== undefined}
      state={pending ? "pending" : "ended"}
    >
      {body}
      <Items
        decision={
          candidateDecisionBatchResultOf(view.result)?.decision ?? "reject"
        }
        excludedItemKeys={pending ? excludedItemKeys : view.excludedItemKeys}
        itemLabels={itemLabels}
        items={view.items}
        onToggleItem={onToggleItem}
        outcomes={candidateDecisionOutcomesOf(view.result)}
        submitting={busy}
        toggleable={pending && view.canConfirm}
      />
      {searchApproval === undefined && pending ? (
        <p className="type-body text-muted-foreground">{expires}</p>
      ) : null}
      {pending || replaced ? null : (
        <EndedOutcome kind={outcomeKind} view={view} />
      )}
      {pending && !view.canConfirm && !replaced ? (
        <p className="type-body text-muted-foreground">{t("viewerOnly")}</p>
      ) : null}
      {notice === null ? null : <NoticeAlert notice={notice} />}
    </ProposalCardShell>
  );
}

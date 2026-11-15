"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArchiveIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleHelpIcon,
  Clock3Icon,
  LoaderCircleIcon,
  MailIcon,
  PauseIcon,
  RefreshCwIcon,
  SendIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ConnectedInboxRow } from "./connected-inbox-row";
import { RoleAddMailboxDialog } from "./client-mailbox-dialogs";
import type { ClientMailboxesData } from "../client-mailbox-view";
import { EditMailboxDialog } from "@/features/outreach/components/edit-mailbox-dialog";
import type { MailboxDraft } from "@/features/outreach/components/mailbox-fields";
import { outreachRefreshIsBlocked } from "@/features/outreach/components/members-refresher";
import { SetupSendingDialog } from "@/features/outreach/components/setup-sending-dialog";
import { retireRoleSendingAction } from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type SendingMutationState,
  type SendingOrderNote,
} from "@/features/outreach/sending-action-state";
import type {
  OutreachAttentionReason,
  OutreachDomainFailure,
  OutreachInboxView,
  OutreachSendingView,
  OutreachSummaryLine,
} from "@/features/outreach/sending-view-model";
import { maximumRoleInboxes } from "@provena/application";
import type { OutreachSetupState, SendingDomainStatus } from "@provena/domain";

/**
 * PRD V1-OUT-26: every inbox shows its warm-up status, both readiness operands,
 * and its safe-to-send date. The date is displayed as what the gate projects,
 * never as the thing the gate consulted, so an inbox past its date but below
 * the health threshold reads as still blocked rather than as contradictory.
 */

/**
 * The catalogue key for each failure reason. Spelled out rather than derived
 * from the code so a code the catalogue does not carry is a type error here
 * instead of a missing-message error on the CPL's screen.
 */
const attentionReasonKeys = Object.freeze({
  domain_invalid: "domainInvalid",
  domain_restricted: "domainRestricted",
  domain_unavailable: "domainUnavailable",
  mailbox_invalid: "mailboxInvalid",
  no_inbox: "noInbox",
  payment_failed: "paymentFailed",
  provider_not_configured: "providerNotConfigured",
  provider_unavailable: "providerUnavailable",
  unknown: "unknown",
} as const satisfies Readonly<Record<OutreachAttentionReason, string>>);

function InboxRow({
  domainName,
  generatedAt,
  inbox,
  minimumHealthScore,
  minimumWarmupHours,
  roleArchived,
  roleId,
}: Readonly<{
  domainName: string;
  generatedAt: string;
  inbox: OutreachInboxView;
  minimumHealthScore: number;
  minimumWarmupHours: number;
  roleArchived: boolean;
  roleId: string;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const format = useFormatter();
  const progressPercent =
    inbox.timeProgress === null ? 0 : Math.round(inbox.timeProgress * 100);

  function statusLabel(): string {
    if (inbox.sendable) return t("inbox.statuses.ready");
    switch (inbox.unusableReason) {
      case "retired":
        return t("inbox.statuses.retired");
      case "warmup_failed":
        return t("inbox.statuses.failed");
      case "warmup_paused":
        return t("inbox.statuses.paused");
      case "warmup_disabled":
        return t("inbox.statuses.warmupOff");
      default:
        if (inbox.unmet.length === 0 && inbox.identityStatus !== "verified") {
          return inbox.identityStatus === "mismatch"
            ? t("inbox.statuses.identityMismatch")
            : t("inbox.statuses.identityPending");
        }
        return inbox.warmupStatus === "not_started"
          ? t("inbox.statuses.notStarted")
          : t("inbox.statuses.warming");
    }
  }

  function gateLine(): string {
    if (inbox.sendable) {
      return inbox.safeToSendAt === null
        ? t("inbox.readyLine")
        : t("inbox.readySinceLine", {
            date: format.dateTime(new Date(inbox.safeToSendAt), "shortDate"),
          });
    }
    const parts: string[] = [];
    for (const code of inbox.unmet) {
      switch (code) {
        case "not_started":
          parts.push(t("inbox.gates.notStarted"));
          break;
        case "time_floor":
          parts.push(
            t("inbox.gates.timeFloor", {
              date:
                inbox.safeToSendAt === null
                  ? t("inbox.unknownDate")
                  : format.dateTime(new Date(inbox.safeToSendAt), "shortDate"),
              elapsed: inbox.elapsedHours ?? 0,
              required: minimumWarmupHours,
            }),
          );
          break;
        case "health_unknown":
          parts.push(
            t("inbox.gates.healthUnknown", { needs: minimumHealthScore }),
          );
          break;
        case "health_below_threshold":
          parts.push(
            t("inbox.gates.health", {
              needs: minimumHealthScore,
              score: inbox.healthScore ?? 0,
            }),
          );
          break;
      }
    }
    if (inbox.unusableReason !== null) {
      parts.push(t("inbox.gates.unusable"));
    }
    if (inbox.identityStatus !== "verified") {
      parts.push(
        inbox.identityStatus === "mismatch"
          ? t("inbox.gates.identityMismatch")
          : t("inbox.gates.identityPending"),
      );
    }
    return parts.join(t("inbox.gateSeparator"));
  }

  // A score is only as good as the report behind it. Once that report is older
  // than the sync's cadence allows, its age is said beside the number rather
  // than letting a stale figure pass for a current one.
  function healthLine(): string {
    const value =
      inbox.healthScore === null
        ? t("inbox.healthUnknownValue", { needs: minimumHealthScore })
        : t("inbox.healthValue", {
            needs: minimumHealthScore,
            score: inbox.healthScore,
          });
    if (!inbox.healthSyncStale || inbox.lastHealthSyncAt === null) {
      return value;
    }
    return [
      value,
      t("inbox.lastChecked", {
        ago: format.relativeTime(
          new Date(inbox.lastHealthSyncAt),
          new Date(generatedAt),
        ),
      }),
    ].join(t("inbox.gateSeparator"));
  }

  // Provena's figure leads; the provider's is shown only when it disagrees, so
  // a discrepancy is visible rather than silently resolved either way.
  function capLine(): string {
    const value = inbox.slowRampEnabled
      ? t("inbox.capRamping", { to: inbox.effectiveDailyCap })
      : t("inbox.capValue", { count: inbox.effectiveDailyCap });
    if (
      inbox.providerReportedDailyCap === null ||
      inbox.providerReportedDailyCap === inbox.effectiveDailyCap
    ) {
      return value;
    }
    return [
      value,
      t("inbox.providerCap", { count: inbox.providerReportedDailyCap }),
    ].join(t("inbox.gateSeparator"));
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="flex min-w-0 flex-1 flex-col">
          {/*
            The title sits with the name because the two are what the composed
            closing puts in front of a candidate; on a narrow row it truncates
            rather than pushing the address off.
          */}
          <span className="truncate font-medium">
            {t("inbox.sendsAs", { name: inbox.sendsAs, title: inbox.title })}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {inbox.email}
          </span>
        </span>
        {inbox.isCampaignInbox ? (
          <Badge variant="outline">{t("inbox.campaignInbox")}</Badge>
        ) : null}
        <Badge variant={inbox.sendable ? "success" : "warning"}>
          {inbox.sendable ? (
            <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
          ) : (
            <Clock3Icon data-icon="inline-start" aria-hidden="true" />
          )}
          {statusLabel()}
        </Badge>
        {/*
          The correction is offered while the mailbox has never sent, and the
          reason it disappears is said in its place: sent mail is attributed to
          the mailbox, so the person it went out as is a matter of record.
          `private.update_sending_inbox_identity` refuses the same edit, and the
          freeze trigger refuses it again behind that.
        */}
        {!roleArchived && canEditIdentity(inbox) ? (
          <EditMailboxDialog
            domainName={domainName}
            inbox={inbox}
            roleId={roleId}
          />
        ) : null}
      </div>

      {inbox.hasSent ? (
        <p className="text-xs text-muted-foreground">
          {t("editMailbox.frozenExplanation")}
        </p>
      ) : null}

      <Progress value={progressPercent} aria-label={inbox.email}>
        <ProgressLabel>{gateLine()}</ProgressLabel>
        <ProgressValue>
          {() =>
            t("inbox.progressValue", {
              percent: progressPercent,
            })
          }
        </ProgressValue>
      </Progress>

      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <dt className="font-medium">{t("inbox.healthLabel")}</dt>
          <dd className="text-muted-foreground">{healthLine()}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="font-medium">{t("inbox.safeToSendLabel")}</dt>
          <dd className="text-muted-foreground">
            {inbox.safeToSendAt === null
              ? t("inbox.unknownDate")
              : format.dateTime(new Date(inbox.safeToSendAt), "shortDate")}
          </dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="font-medium">{t("inbox.rampLabel")}</dt>
          <dd className="text-muted-foreground">{capLine()}</dd>
        </div>
      </dl>
    </li>
  );
}

export function SendingSetupSkeleton() {
  const t = useTranslations("Product.Outreach.sending");

  return (
    <Card size="sm" aria-busy="true">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("loadingDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-16 w-full" />
      </CardContent>
    </Card>
  );
}

export function SendingSetupUnavailableCard() {
  const t = useTranslations("Product.Outreach.sending");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("unavailableTitle")}</AlertTitle>
          <AlertDescription>{t("unavailableDescription")}</AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}

export function SendingSetupMissingRoleCard() {
  const t = useTranslations("Product.Outreach.sending");

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <Empty className="min-h-36 border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MailIcon />
            </EmptyMedia>
            <EmptyTitle>{t("missingRoleTitle")}</EmptyTitle>
            <EmptyDescription>{t("missingRoleDescription")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </CardContent>
    </Card>
  );
}

/**
 * The domain badge reads the derived state, which puts the stored domain
 * status ahead of the mailboxes: until the provider has accepted the order no
 * mailbox carries a clock, and a progress-shaped label there would invite a
 * CPL to wait for a date that will never arrive. Every badge pairs its colour
 * with an icon and a word, so no state is told apart by colour alone.
 */
function DomainStateBadge({ state }: Readonly<{ state: OutreachSetupState }>) {
  const t = useTranslations("Product.Outreach.sending");

  switch (state) {
    case "no_domain":
      return null;
    case "ordering":
      return (
        <Badge variant="secondary">
          <Clock3Icon data-icon="inline-start" aria-hidden="true" />
          {t("domain.states.ordering")}
        </Badge>
      );
    case "provisioning":
      return (
        <Badge variant="info">
          <LoaderCircleIcon
            data-icon="inline-start"
            aria-hidden="true"
            className="animate-spin motion-reduce:animate-none"
          />
          {t("domain.states.provisioning")}
        </Badge>
      );
    case "order_failed":
      return (
        <Badge variant="destructive">
          <CircleAlertIcon data-icon="inline-start" aria-hidden="true" />
          {t("domain.states.orderFailed")}
        </Badge>
      );
    case "no_inbox":
      return (
        <Badge variant="warning">
          <CircleAlertIcon data-icon="inline-start" aria-hidden="true" />
          {t("domain.states.noInbox")}
        </Badge>
      );
    case "warming":
      return (
        <Badge variant="warning">
          <Clock3Icon data-icon="inline-start" aria-hidden="true" />
          {t("domain.states.warming")}
        </Badge>
      );
    case "ready":
    case "published":
      return (
        <Badge variant="success">
          <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
          {t("domain.states.ready")}
        </Badge>
      );
    case "live":
      return (
        <Badge variant="success">
          <SendIcon data-icon="inline-start" aria-hidden="true" />
          {t("domain.states.live")}
        </Badge>
      );
    case "paused":
      return (
        <Badge variant="warning">
          <PauseIcon data-icon="inline-start" aria-hidden="true" />
          {t("domain.states.paused")}
        </Badge>
      );
    case "stopped":
      return (
        <Badge variant="secondary">
          <ArchiveIcon data-icon="inline-start" aria-hidden="true" />
          {t("domain.states.stopped")}
        </Badge>
      );
  }
}

function RetireButton() {
  const t = useTranslations("Product.Outreach.sending");
  const { pending } = useFormStatus();

  return (
    <Button type="submit" size="sm" variant="outline" disabled={pending}>
      {pending ? (
        <LoaderCircleIcon
          data-icon="inline-start"
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
        />
      ) : null}
      {pending ? t("retire.confirmPending") : t("retire.trigger")}
    </Button>
  );
}

/**
 * The failure is split by who can act. A CPL-fixable refusal names the fix and
 * offers it: retiring the refused domain is what makes room for a different
 * one, and the mailboxes come back so the setup dialog reopens with the same
 * people. A Provena-ops failure says Provena has been notified and offers
 * nothing to press, because the dead-letter path has already raised the
 * operator task.
 */
function DomainFailureAlert({
  domainName,
  failure,
  onRetired,
  roleArchived,
  roleId,
}: Readonly<{
  domainName: string;
  failure: OutreachDomainFailure;
  onRetired: (mailboxes: readonly MailboxDraft[]) => void;
  roleArchived: boolean;
  roleId: string;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const key = attentionReasonKeys[failure.code];
  const [state, action] = useActionState(
    async (previous: SendingMutationState, formData: FormData) => {
      const result = await retireRoleSendingAction(previous, formData);
      if (result.status === "success" && result.code === "sending-retired") {
        onRetired(result.mailboxes.map((mailbox) => ({ ...mailbox })));
      }
      return result;
    },
    idleSendingMutationState,
  );

  function refusal(): string | null {
    if (state.status !== "error") return null;
    switch (state.code) {
      case "sending-has-sent":
        return t("retire.feedback.hasSent");
      // Unreachable through this card: it renders only on a refused order, and
      // a refused order never passed the launch gate. The database refuses it
      // anyway, so the refusal has somewhere to be said.
      case "sending-campaign-live":
        return t("retire.feedback.campaignLive");
      case "nothing-to-retire":
        return t("retire.feedback.nothingToRetire");
      case "not-found":
        return t("order.feedback.roleMissing");
      case "unavailable":
        return t("feedback.unavailable");
      default:
        return t("retire.feedback.invalid");
    }
  }

  const refusalMessage = refusal();

  return (
    <Alert variant="destructive" role="alert">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>
        {failure.kind === "cpl_fixable"
          ? t("domain.failures.cplFixableTitle")
          : t("domain.failures.provenaOpsTitle")}
      </AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        <span>
          {t(`domain.failures.descriptions.${key}`, { domain: domainName })}
        </span>
        {failure.kind === "cpl_fixable" && !roleArchived ? (
          <form action={action}>
            <input type="hidden" name="roleId" value={roleId} />
            <RetireButton />
          </form>
        ) : null}
        {/* The alert around this is already a live region, so the refusal is
            announced without a nested one that would announce it twice. */}
        {refusalMessage === null ? null : <span>{refusalMessage}</span>}
      </AlertDescription>
    </Alert>
  );
}

function useSummaryText(): (line: OutreachSummaryLine) => string {
  const t = useTranslations("Product.Outreach.sending");
  const format = useFormatter();

  return (line) => {
    switch (line.kind) {
      case "ordering":
        return t("summary.ordering");
      case "provisioning":
        return t("summary.provisioning");
      case "warming":
        return line.firstReadyAt === null
          ? t("summary.warmingUnscheduled")
          : t("summary.warming", {
              date: format.dateTime(new Date(line.firstReadyAt), "shortDate"),
            });
      case "ready":
        return t("summary.ready", {
          capacity: line.capacity,
          count: line.mailboxCount,
        });
      case "paused":
        return t("summary.paused");
      case "stopped":
        return t("summary.stopped");
      case "needs_attention":
        return t("summary.needsAttention", {
          reason: t(
            `domain.failures.reasons.${attentionReasonKeys[line.reason]}`,
          ),
        });
    }
  };
}

const collapsedStates: ReadonlySet<OutreachSetupState> = new Set([
  "ready",
  "published",
  "live",
  "paused",
  "stopped",
]);

const automaticallyRefreshingStates: ReadonlySet<OutreachSetupState> = new Set([
  "ordering",
  "provisioning",
  "warming",
]);
const steadilyRefreshingStates: ReadonlySet<OutreachSetupState> = new Set([
  "ready",
  "published",
  "live",
  "paused",
]);
const sendingRefreshIntervalMs = 10_000;
const steadySendingRefreshIntervalMs = 60_000;
const maximumAutomaticSendingRefreshes = 30;

/**
 * Provider work completes after the page action returns. Follow that persisted
 * state while the tab is useful, then leave an explicit refresh rather than
 * polling forever through a warm-up that can last days.
 */
function SendingSetupRefresher({
  state,
  hasConnectedInbox = false,
}: {
  state: OutreachSetupState;
  hasConnectedInbox?: boolean;
}) {
  const t = useTranslations("Product.Outreach.sending");
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [pausedState, setPausedState] = useState<OutreachSetupState | null>(
    null,
  );
  const refreshCount = useRef(0);
  useEffect(() => {
    refreshCount.current = 0;
  }, [state]);
  const rapidlyRefreshing =
    automaticallyRefreshingStates.has(state) ||
    (hasConnectedInbox &&
      (state === "no_domain" ||
        state === "no_inbox" ||
        state === "order_failed"));
  const steadilyRefreshing = steadilyRefreshingStates.has(state);
  const refreshInterval = rapidlyRefreshing
    ? sendingRefreshIntervalMs
    : steadilyRefreshing
      ? steadySendingRefreshIntervalMs
      : null;
  const automaticPaused = rapidlyRefreshing && pausedState === state;
  const refresh = useCallback(() => {
    if (!refreshing) startRefresh(() => router.refresh());
  }, [refreshing, router]);

  useEffect(() => {
    if (refreshInterval === null || automaticPaused) return;

    const refreshIfVisible = () => {
      if (outreachRefreshIsBlocked()) return;
      if (
        rapidlyRefreshing &&
        refreshCount.current >= maximumAutomaticSendingRefreshes
      ) {
        setPausedState(state);
        return;
      }
      refreshCount.current += 1;
      refresh();
    };
    const timer = setInterval(refreshIfVisible, refreshInterval);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [automaticPaused, rapidlyRefreshing, refresh, refreshInterval, state]);

  if (!rapidlyRefreshing || !automaticPaused) return null;
  return (
    <CardContent>
      <div className="flex flex-wrap items-center gap-2" role="status">
        <span className="text-xs text-muted-foreground">
          {t("automaticRefreshPaused")}
        </span>
        <Button
          disabled={refreshing}
          onClick={() => {
            refreshCount.current = 0;
            setPausedState(null);
            refresh();
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
          {refreshing ? t("refreshing") : t("refresh")}
        </Button>
      </div>
    </CardContent>
  );
}

/**
 * The domain states an extra mailbox can be ordered onto. A domain still
 * `requested` has no provider-side object to attach an account to, and a
 * `failed` or `retired` one is not going to get one, so the control is absent
 * rather than disabled: there is nothing the CPL could do to make it work.
 * `private.add_role_sending_mailbox` refuses the same three, and that refusal
 * is the authority.
 */
const mailboxAddableStates: ReadonlySet<SendingDomainStatus> = new Set([
  "provisioning",
  "warming",
  "ready",
]);

/**
 * The order ceiling counts non-retired provisioned mailboxes on the domain;
 * connected business inboxes do not consume those slots.
 */
function liveMailboxCount(inboxes: readonly OutreachInboxView[]): number {
  return inboxes.filter(
    (inbox) =>
      inbox.origin === "provisioned" && inbox.unusableReason !== "retired",
  ).length;
}

/**
 * A retired mailbox is not one anything will send from again, so there is no
 * identity left to correct; a mailbox that has sent has one that can no longer
 * move. `private.update_sending_inbox_identity` refuses both.
 */
function canEditIdentity(inbox: OutreachInboxView): boolean {
  return !inbox.hasSent && inbox.unusableReason !== "retired";
}

export function canAddMailbox(view: OutreachSendingView): boolean {
  return (
    view.domain !== null &&
    mailboxAddableStates.has(view.domain.status) &&
    liveMailboxCount(view.inboxes) < maximumRoleInboxes
  );
}

/**
 * Archiving frees an archived Role's mailboxes for another Role, and nothing
 * may be ordered or changed while it is archived. The controls are absent
 * rather than disabled, and the card says why: a disabled Setup Sending button
 * on an archived Role reads as a temporary wait.
 */
function ArchivedRoleNotice() {
  const t = useTranslations("Product.Outreach.sending");

  return (
    <Alert variant="warning" role="status">
      <ArchiveIcon aria-hidden="true" />
      <AlertTitle>{t("archivedTitle")}</AlertTitle>
      <AlertDescription>{t("archivedDescription")}</AlertDescription>
    </Alert>
  );
}

export function SendingSetupCard({
  clientMailboxes = { status: "unavailable" },
  companySlug,
  openOrderDialog = false,
  roleArchived = false,
  view,
}: Readonly<{
  clientMailboxes?: ClientMailboxesData;
  companySlug?: string;
  openOrderDialog?: boolean;
  roleArchived?: boolean;
  view: OutreachSendingView;
}>) {
  const t = useTranslations("Product.Outreach.sending");
  const format = useFormatter();
  // The dialog unmounts the moment the order is recorded, so what the CPL
  // still needs to know about that order lives here for the rest of the visit.
  const [orderNote, setOrderNote] = useState<SendingOrderNote | null>(null);
  // A third mailbox closes the control that added it, so the confirmation
  // belongs to the card for the same reason the order note does.
  const [mailboxAdded, setMailboxAdded] = useState(false);
  // Retiring a refused domain re-renders this card into its no-domain state,
  // and the mailboxes the retirement returned are what the setup dialog then
  // reopens with, so they live here rather than in either dialog.
  const [retiredMailboxes, setRetiredMailboxes] = useState<
    readonly MailboxDraft[] | null
  >(null);
  const summaryText = useSummaryText();
  const connectedInboxes = view.inboxes.filter(
    (inbox) => inbox.origin === "client_connected",
  );
  const addMailbox = (
    <RoleAddMailboxDialog
      data={clientMailboxes}
      roleId={view.roleId}
      {...(companySlug === undefined ? {} : { companySlug })}
      domainName={canAddMailbox(view) ? (view.domain?.name ?? null) : null}
      onAdded={() => setMailboxAdded(true)}
    />
  );

  if (view.domain === null || view.summaryLine === null) {
    // Held in a name rather than written inline: the copy lint reads a literal
    // inside a JSX conditional as user-facing text, and the dialog's remount
    // key is neither.
    const setupAction = (
      <CardAction className="col-start-1 row-span-1 row-start-3 mt-2 flex flex-wrap gap-2 justify-self-start sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:justify-self-end">
        {addMailbox}
        <SetupSendingDialog
          key={retiredMailboxes === null ? "first" : "after-retire"}
          defaultOpen={openOrderDialog || retiredMailboxes !== null}
          onOrdered={setOrderNote}
          {...(retiredMailboxes === null
            ? {}
            : { prefilledMailboxes: retiredMailboxes })}
          view={view}
        />
      </CardAction>
    );

    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>
            {connectedInboxes.length > 0
              ? t("connectedInbox.description")
              : t("noDomainDescription", { company: view.companyName })}
          </CardDescription>
          {roleArchived ? null : setupAction}
        </CardHeader>
        {!roleArchived && connectedInboxes.length > 0 ? (
          <SendingSetupRefresher state={view.state} hasConnectedInbox />
        ) : null}
        <CardContent>
          {roleArchived ? (
            <ArchivedRoleNotice />
          ) : connectedInboxes.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {connectedInboxes.map((inbox) => (
                <ConnectedInboxRow
                  key={inbox.id}
                  inbox={inbox}
                  generatedAt={view.generatedAt}
                />
              ))}
            </ul>
          ) : (
            <Alert variant="warning" role="status">
              <Clock3Icon aria-hidden="true" />
              <AlertTitle>{t("leadTimeTitle")}</AlertTitle>
              <AlertDescription>
                {t("leadTimeDescription", {
                  days: Math.ceil(view.minimumWarmupHours / 24),
                })}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    );
  }

  const domain = view.domain;

  // The wireframe collapses the card once a mailbox can send and keeps it open
  // while the CPL is waiting on one, which includes waiting on the provider.
  return (
    <Collapsible
      className="group/setup"
      defaultOpen={!collapsedStates.has(view.state)}
    >
      <Card size="sm">
        <CardHeader className="has-data-[slot=card-action]:grid-cols-1 sm:has-data-[slot=card-action]:grid-cols-[1fr_auto]">
          <CardTitle>{t("domainTitle", { domain: domain.name })}</CardTitle>
          {/*
            The collapsed line is the next actionable fact rather than the
            order date: what a CPL checks most often is whether anything is
            waiting on them, and on a warmed domain, how much it can send.
          */}
          <CardDescription>{summaryText(view.summaryLine)}</CardDescription>
          <CardAction className="col-start-1 row-span-1 row-start-3 mt-2 flex flex-wrap items-center gap-2 justify-self-start sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:justify-self-end">
            {!roleArchived ? addMailbox : null}
            <DomainStateBadge state={view.state} />
            <CollapsibleTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("toggle")}
                />
              }
            >
              <ChevronDownIcon
                data-icon="inline-start"
                aria-hidden="true"
                className="transition-transform group-data-open/setup:rotate-180 motion-reduce:transition-none"
              />
            </CollapsibleTrigger>
          </CardAction>
        </CardHeader>

        <SendingSetupRefresher
          state={view.state}
          hasConnectedInbox={connectedInboxes.length > 0}
        />

        {roleArchived ? (
          <CardContent>
            <ArchivedRoleNotice />
          </CardContent>
        ) : null}

        {domain.failure === null ? null : (
          <CardContent>
            <DomainFailureAlert
              domainName={domain.name}
              failure={domain.failure}
              onRetired={setRetiredMailboxes}
              roleArchived={roleArchived}
              roleId={view.roleId}
            />
          </CardContent>
        )}

        {/*
          Outside the collapsible: adding the Role's third mailbox closes the
          control that added it, and on a warmed domain the card is collapsed,
          so a confirmation inside the detail would never be read.
        */}
        {mailboxAdded ? (
          <CardContent>
            <Alert variant="success" role="status" aria-live="polite">
              <CheckCircle2Icon aria-hidden="true" />
              <AlertDescription>
                {t("addMailbox.feedback.added")}
              </AlertDescription>
            </Alert>
          </CardContent>
        ) : null}

        <CollapsibleContent>
          <CardContent className="flex flex-col gap-4">
            {orderNote === "confirmed_at_order" ? (
              <Alert variant="info" role="status">
                <CircleHelpIcon aria-hidden="true" />
                <AlertDescription>
                  {t("order.availability.confirmedAtOrder")}
                </AlertDescription>
              </Alert>
            ) : null}
            {domain.forwardingDomain === null ? null : (
              <p className="text-sm wrap-anywhere">
                {t("forwardingDescription", {
                  domain: domain.forwardingDomain,
                })}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {domain.orderedAt === null
                ? t("orderedUnknown")
                : t("orderedDescription", {
                    date: format.dateTime(
                      new Date(domain.orderedAt),
                      "shortDate",
                    ),
                  })}
              {domain.provisioningStartedAt === null ? null : (
                <>
                  {t("inbox.gateSeparator")}
                  {t("provisioningSince", {
                    date: format.dateTime(
                      new Date(domain.provisioningStartedAt),
                      "shortDate",
                    ),
                  })}
                </>
              )}
            </p>
            {view.inboxes.length === 0 ? (
              <Empty className="min-h-28 border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MailIcon />
                  </EmptyMedia>
                  <EmptyTitle>{t("noInboxTitle")}</EmptyTitle>
                  <EmptyDescription>
                    {t("noInboxDescription", { domain: domain.name })}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="flex flex-col gap-3">
                {view.inboxes.map((inbox) =>
                  inbox.origin === "client_connected" ? (
                    <ConnectedInboxRow
                      key={inbox.id}
                      inbox={inbox}
                      generatedAt={view.generatedAt}
                    />
                  ) : (
                    <InboxRow
                      key={inbox.id}
                      domainName={domain.name}
                      generatedAt={view.generatedAt}
                      inbox={inbox}
                      minimumHealthScore={view.minimumHealthScore}
                      minimumWarmupHours={view.minimumWarmupHours}
                      roleArchived={roleArchived}
                      roleId={view.roleId}
                    />
                  ),
                )}
              </ul>
            )}
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

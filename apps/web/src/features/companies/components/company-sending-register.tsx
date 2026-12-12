"use client";

import { useFormatter, useTranslations } from "next-intl";
import {
  ArchiveIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CirclePauseIcon,
  CircleXIcon,
  Clock3Icon,
  LoaderCircleIcon,
} from "lucide-react";

import type {
  CompanySendingDomainSnapshot,
  CompanySendingInboxSnapshot,
} from "@provena/application";
import {
  classifySendingFailure,
  deriveSendingDomainState,
  isSendingFailureCode,
  type SendingFailureCode,
} from "@provena/domain";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";

/**
 * The Company's sending register (screen `2k`).
 *
 * Read-only by design. Setup belongs to a Role, and a Company page has no Role
 * in context, so a Role sets up from its Outreach tab and this card records
 * what exists.
 *
 * Naming the Role and the person is the point: a domain belongs to exactly one
 * Role and every mailbox on it sends as a different person, so this is the one
 * place a CPL sees the whole client's sending footprint at once.
 *
 * The states are the Outreach tab's, derived by the same rule from the same
 * rows. The register has no readiness policy to evaluate the warm-up gate, so
 * "sendable" here is the stored warm-up status the sync writes; the tab's
 * gate is the authority when the two ever disagree.
 *
 * A mailbox its Role released on archive stays listed: its row survives the
 * archive, and one whose order was placed still exists and costs money with the
 * provider. It reads as released rather than by its warm-up status, which a
 * released mailbox keeps but no longer sends on.
 */

const failureReasonKeys = Object.freeze({
  domain_invalid: "domainInvalid",
  domain_restricted: "domainRestricted",
  domain_unavailable: "domainUnavailable",
  mailbox_invalid: "mailboxInvalid",
  payment_failed: "paymentFailed",
  provider_not_configured: "providerNotConfigured",
  provider_unavailable: "providerUnavailable",
  unknown: "unknown",
} as const satisfies Readonly<Record<SendingFailureCode | "unknown", string>>);

function isReleased(inbox: CompanySendingInboxSnapshot): boolean {
  return inbox.releasedAt !== null;
}

// Archiving a Role releases every live mailbox on its domain at once, so a
// domain is released when it has mailboxes and none is still held.
function isDomainReleased(domain: CompanySendingDomainSnapshot): boolean {
  return domain.inboxes.length > 0 && domain.inboxes.every(isReleased);
}

function ReleasedBadge({ label }: Readonly<{ label: string }>) {
  return (
    <Badge variant="secondary">
      <ArchiveIcon data-icon="inline-start" aria-hidden="true" />
      {label}
    </Badge>
  );
}

function DomainStateBadge({
  domain,
}: Readonly<{ domain: CompanySendingDomainSnapshot }>) {
  const t = useTranslations("Product.Company.infrastructure");
  if (isDomainReleased(domain)) {
    return <ReleasedBadge label={t("states.released")} />;
  }

  const held = domain.inboxes.filter((inbox) => !isReleased(inbox));
  const state = deriveSendingDomainState({
    anySendable: held.some((inbox) => inbox.warmupStatus === "ready"),
    domainStatus: domain.status,
    inboxCount: held.length,
  });

  switch (state) {
    case "ordering":
      return (
        <Badge variant="secondary">
          <Clock3Icon data-icon="inline-start" aria-hidden="true" />
          {t("states.ordering")}
        </Badge>
      );
    case "provisioning":
      return (
        <Badge variant="info">
          <LoaderCircleIcon data-icon="inline-start" aria-hidden="true" />
          {t("states.provisioning")}
        </Badge>
      );
    case "order_failed":
      return (
        <Badge variant="destructive">
          <CircleAlertIcon data-icon="inline-start" aria-hidden="true" />
          {t("states.orderFailed")}
        </Badge>
      );
    case "no_inbox":
      return (
        <Badge variant="warning">
          <CircleAlertIcon data-icon="inline-start" aria-hidden="true" />
          {t("states.noInbox")}
        </Badge>
      );
    case "warming":
      return (
        <Badge variant="warning">
          <Clock3Icon data-icon="inline-start" aria-hidden="true" />
          {t("states.warming")}
        </Badge>
      );
    case "ready":
      return (
        <Badge variant="success">
          <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
          {t("states.ready")}
        </Badge>
      );
    // The loader excludes retired domains, so this is unreachable from stored
    // rows; it is still named rather than folded into another state.
    case "no_domain":
      return (
        <Badge variant="outline">
          <CircleXIcon data-icon="inline-start" aria-hidden="true" />
          {t("states.retired")}
        </Badge>
      );
  }
}

function DomainFailureAlert({
  failureCode,
}: Readonly<{ failureCode: string | null }>) {
  const t = useTranslations("Product.Company.infrastructure");
  const code = isSendingFailureCode(failureCode) ? failureCode : "unknown";
  const reason = t(`failures.reasons.${failureReasonKeys[code]}`);

  return (
    <Alert variant="destructive" role="alert">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>
        {classifySendingFailure(failureCode) === "cpl_fixable"
          ? t("failures.cplFixable", { reason })
          : t("failures.provenaOps", { reason })}
      </AlertDescription>
    </Alert>
  );
}

function MailboxStatusBadge({ status }: Readonly<{ status: string }>) {
  const t = useTranslations("Product.Company.infrastructure");

  switch (status) {
    case "ready":
      return (
        <Badge variant="success">
          <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
          {t("mailboxStatuses.ready")}
        </Badge>
      );
    case "warming":
      return (
        <Badge variant="warning">
          <Clock3Icon data-icon="inline-start" aria-hidden="true" />
          {t("mailboxStatuses.warming")}
        </Badge>
      );
    case "paused":
      return (
        <Badge variant="warning">
          <CirclePauseIcon data-icon="inline-start" aria-hidden="true" />
          {t("mailboxStatuses.paused")}
        </Badge>
      );
    case "failed":
      return (
        <Badge variant="destructive">
          <CircleAlertIcon data-icon="inline-start" aria-hidden="true" />
          {t("mailboxStatuses.failed")}
        </Badge>
      );
    case "retired":
      return (
        <Badge variant="outline">
          <CircleXIcon data-icon="inline-start" aria-hidden="true" />
          {t("mailboxStatuses.retired")}
        </Badge>
      );
    // `not_started`, and any status the enum gains before this switch does:
    // a mailbox with no clock running is the honest reading of both.
    default:
      return (
        <Badge variant="secondary">
          <Clock3Icon data-icon="inline-start" aria-hidden="true" />
          {t("mailboxStatuses.notStarted")}
        </Badge>
      );
  }
}

export function CompanySendingRegister({
  domains,
}: Readonly<{ domains: readonly CompanySendingDomainSnapshot[] }>) {
  const t = useTranslations("Product.Company.infrastructure");
  const format = useFormatter();

  if (domains.length === 0) {
    return (
      <Empty className="min-h-28 border">
        <EmptyHeader>
          <EmptyTitle>{t("emptyTitle")}</EmptyTitle>
          <EmptyDescription>{t("emptyDescription")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {domains.map((domain) => (
        <div key={domain.domainId} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
              <span className="font-medium">{domain.domainName}</span>
              {domain.orderedAt === null ? null : (
                <span className="text-xs text-muted-foreground">
                  {t("ordered", {
                    date: format.dateTime(domain.orderedAt, "shortDate"),
                  })}
                </span>
              )}
            </div>
            <DomainStateBadge domain={domain} />
          </div>
          {/*
            A released domain's Role is archived and orders nothing more, so a
            failed order on it is no longer anyone's to fix.
          */}
          {domain.status === "failed" && !isDomainReleased(domain) ? (
            <DomainFailureAlert failureCode={domain.failureCode} />
          ) : null}
          {domain.inboxes.length === 0 ? null : <Separator />}
          <div className="flex flex-col gap-3">
            {domain.inboxes.map((inbox) => (
              <div
                key={inbox.inboxId}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                  <span className="font-medium">{inbox.email}</span>
                  <span className="text-xs text-muted-foreground">
                    {isReleased(inbox)
                      ? t("releasedFrom", { role: inbox.holdingRoleTitle })
                      : t("heldBy", { role: inbox.holdingRoleTitle })}
                  </span>
                  {inbox.safeToSendAt === null || isReleased(inbox) ? null : (
                    <span className="text-xs text-muted-foreground">
                      {t("safeDate", {
                        date: format.dateTime(inbox.safeToSendAt, "shortDate"),
                      })}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/*
                    The person, not a cap. Every mailbox sends the same number a
                    day under Provena's policy, so a per-mailbox cap badge here
                    carried no information and could disagree with the Outreach
                    tab; who a mailbox sends as is what differs between them. A
                    released mailbox sends for no Role, so it names no sender.
                  */}
                  {isReleased(inbox) ? (
                    <ReleasedBadge label={t("mailboxStatuses.released")} />
                  ) : (
                    <>
                      <MailboxStatusBadge status={inbox.warmupStatus} />
                      <Badge variant="outline">
                        {t("sendsAs", {
                          person: `${inbox.firstName} ${inbox.lastName}`,
                        })}
                      </Badge>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

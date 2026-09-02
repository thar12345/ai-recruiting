"use client";

import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleAlertIcon,
  Clock3Icon,
  MailIcon,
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
import { SetupSendingDialog } from "@/features/outreach/components/setup-sending-dialog";
import type {
  OutreachInboxView,
  OutreachSendingView,
} from "@/features/outreach/sending-view-model";

/**
 * PRD V1-OUT-26: every inbox shows its warm-up status, both readiness operands,
 * and its safe-to-send date. The date is displayed as what the gate projects,
 * never as the thing the gate consulted, so an inbox past its date but below
 * the health threshold reads as still blocked rather than as contradictory.
 */

function InboxRow({
  inbox,
  minimumHealthScore,
  minimumWarmupHours,
}: Readonly<{
  inbox: OutreachInboxView;
  minimumHealthScore: number;
  minimumWarmupHours: number;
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
    return parts.join(t("inbox.gateSeparator"));
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">
            {inbox.senderDisplayName}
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
      </div>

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
          <dd className="text-muted-foreground">
            {inbox.healthScore === null
              ? t("inbox.healthUnknownValue", { needs: minimumHealthScore })
              : t("inbox.healthValue", {
                  needs: minimumHealthScore,
                  score: inbox.healthScore,
                })}
          </dd>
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
          <dd className="text-muted-foreground">
            {inbox.effectiveDailyCap === null
              ? t("inbox.capUnknown")
              : inbox.slowRampEnabled && !inbox.sendable
                ? t("inbox.capRamping", { to: inbox.effectiveDailyCap })
                : t("inbox.capValue", { count: inbox.effectiveDailyCap })}
          </dd>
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
 * The domain summary badge. "Warming up" may only appear once at least one
 * inbox actually carries a warm-up clock, because nothing starts one until the
 * provider has been handed the order - and until then a progress-shaped label
 * invites a CPL to wait for a date that will never arrive.
 */
function domainStatusKey(
  anySendable: boolean,
  anyWarmupStarted: boolean,
): "statusOrdered" | "statusWarmed" | "statusWarming" {
  if (anySendable) return "statusWarmed";
  return anyWarmupStarted ? "statusWarming" : "statusOrdered";
}

function domainStatusVariant(
  anySendable: boolean,
  anyWarmupStarted: boolean,
): "secondary" | "success" | "warning" {
  if (anySendable) return "success";
  return anyWarmupStarted ? "warning" : "secondary";
}

export function SendingSetupCard({
  openOrderDialog = false,
  view,
}: Readonly<{ openOrderDialog?: boolean; view: OutreachSendingView }>) {
  const t = useTranslations("Product.Outreach.sending");
  const format = useFormatter();

  if (view.domain === null) {
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>
            {t("noDomainDescription", { company: view.companyName })}
          </CardDescription>
          <CardAction>
            <SetupSendingDialog defaultOpen={openOrderDialog} view={view} />
          </CardAction>
        </CardHeader>
        <CardContent>
          <Alert variant="warning" role="status">
            <Clock3Icon aria-hidden="true" />
            <AlertTitle>{t("leadTimeTitle")}</AlertTitle>
            <AlertDescription>
              {t("leadTimeDescription", {
                days: Math.ceil(view.minimumWarmupHours / 24),
              })}
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  const anySendable = view.inboxes.some((inbox) => inbox.sendable);
  // A domain whose inboxes have no warm-up clock is not warming: nothing has
  // been handed to the provider yet, so the badge must not imply elapsed
  // progress a CPL would wait on. The inbox rows already draw this line
  // between "not started" and "warming"; the summary badge follows it.
  const anyWarmupStarted = view.inboxes.some(
    (inbox) => inbox.warmupStatus !== "not_started",
  );

  return (
    <Collapsible className="group/setup" defaultOpen={!anySendable}>
      <Card size="sm">
        <CardHeader className="has-data-[slot=card-action]:grid-cols-1 sm:has-data-[slot=card-action]:grid-cols-[1fr_auto]">
          <CardTitle>
            {t("domainTitle", { domain: view.domain.name })}
          </CardTitle>
          <CardDescription>
            {view.domain.orderedAt === null
              ? t("orderedUnknown")
              : t("orderedDescription", {
                  date: format.dateTime(
                    new Date(view.domain.orderedAt),
                    "shortDate",
                  ),
                })}
            {view.inboxes.length > 0 ? (
              <>
                {t("inbox.gateSeparator")}
                {/*
                  PRD V1-OUT-5: the cap belongs to the mailbox, so a Role's
                  throughput is the sum of the inboxes it holds. This sits in
                  the summary rather than the detail because the card collapses
                  once an inbox is warmed, and capacity is the number a CPL
                  checks most often.
                */}
                {view.sendingCapacity === null
                  ? t("capacityNone")
                  : t("capacityValue", { total: view.sendingCapacity })}
              </>
            ) : null}
          </CardDescription>
          <CardAction className="col-start-1 row-span-1 row-start-3 mt-2 flex flex-wrap items-center gap-2 justify-self-start sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:justify-self-end">
            <Badge variant={domainStatusVariant(anySendable, anyWarmupStarted)}>
              {t(domainStatusKey(anySendable, anyWarmupStarted))}
            </Badge>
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

        <CollapsibleContent>
          <CardContent className="flex flex-col gap-4">
            {view.inboxes.length === 0 ? (
              <Empty className="min-h-28 border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MailIcon />
                  </EmptyMedia>
                  <EmptyTitle>{t("noInboxTitle")}</EmptyTitle>
                  <EmptyDescription>
                    {t("noInboxDescription", {
                      domain: view.domain?.name ?? "",
                    })}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="flex flex-col gap-3">
                {view.inboxes.map((inbox) => (
                  <InboxRow
                    key={inbox.id}
                    inbox={inbox}
                    minimumHealthScore={view.minimumHealthScore}
                    minimumWarmupHours={view.minimumWarmupHours}
                  />
                ))}
              </ul>
            )}
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

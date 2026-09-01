"use client";

import { useActionState, useId } from "react";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleAlertIcon,
  Clock3Icon,
  LoaderCircleIcon,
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderDomainDialog } from "@/features/outreach/components/order-domain-dialog";
import {
  claimSendingInboxAction,
  configureInboxDailyCapAction,
} from "@/features/outreach/sending-actions";
import {
  idleSendingMutationState,
  type SendingMutationState,
} from "@/features/outreach/sending-action-state";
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

function CapButton() {
  const t = useTranslations("Product.Outreach.sending");
  const { pending } = useFormStatus();

  return (
    <Button type="submit" variant="outline" size="sm" disabled={pending}>
      {pending ? (
        <LoaderCircleIcon
          data-icon="inline-start"
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
        />
      ) : null}
      {pending ? t("cap.applyPending") : t("cap.apply")}
    </Button>
  );
}

function CapFeedback({
  id,
  state,
}: Readonly<{ id: string; state: SendingMutationState }>) {
  const t = useTranslations("Product.Outreach.sending");
  if (state.status === "idle" || state.status === "blocked") return null;

  const success = state.status === "success";
  let message: string;
  if (success) {
    message = t("cap.feedback.lowered");
  } else {
    switch (state.code) {
      case "cap-above-ceiling":
        message = t("cap.feedback.aboveCeiling");
        break;
      case "cap-raise-forbidden":
        message = t("cap.feedback.raiseForbidden");
        break;
      case "no-account-type":
        message = t("cap.feedback.noAccountType");
        break;
      case "unavailable":
        message = t("feedback.unavailable");
        break;
      default:
        message = t("cap.feedback.invalid");
        break;
    }
  }

  return (
    <Alert
      id={id}
      variant={success ? "success" : "destructive"}
      role={success ? "status" : "alert"}
      aria-live={success ? "polite" : "assertive"}
    >
      {success ? (
        <CheckCircle2Icon aria-hidden="true" />
      ) : (
        <CircleAlertIcon aria-hidden="true" />
      )}
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function DailyCapForm({
  inbox,
  roleId,
}: Readonly<{ inbox: OutreachInboxView; roleId: string }>) {
  const t = useTranslations("Product.Outreach.sending");
  const [state, action] = useActionState(
    configureInboxDailyCapAction,
    idleSendingMutationState,
  );
  const fieldId = useId();
  const feedbackId = useId();

  if (inbox.dailyCapCeiling === null || inbox.effectiveDailyCap === null) {
    return (
      <Alert variant="warning" role="status">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("cap.unknownTitle")}</AlertTitle>
        <AlertDescription>{t("cap.unknownDescription")}</AlertDescription>
      </Alert>
    );
  }

  return (
    <form
      action={action}
      className="flex flex-col gap-2"
      aria-describedby={feedbackId}
    >
      <input type="hidden" name="roleId" value={roleId} />
      <input type="hidden" name="sendingInboxId" value={inbox.id} />
      <input
        type="hidden"
        name="ceiling"
        value={String(inbox.dailyCapCeiling)}
      />
      <input
        type="hidden"
        name="configured"
        value={
          inbox.configuredDailyCap === null
            ? ""
            : String(inbox.configuredDailyCap)
        }
      />
      <FieldGroup className="gap-2">
        <Field orientation="responsive">
          <FieldLabel htmlFor={`${fieldId}-cap`}>
            {t("cap.label", { email: inbox.email })}
          </FieldLabel>
          <Input
            id={`${fieldId}-cap`}
            name="dailyCap"
            type="number"
            inputMode="numeric"
            min={1}
            max={inbox.effectiveDailyCap}
            defaultValue={inbox.effectiveDailyCap}
            className="@md/field-group:w-24"
          />
          <CapButton />
        </Field>
      </FieldGroup>
      <p className="text-xs text-muted-foreground">
        {t("cap.hint", {
          ceiling: inbox.dailyCapCeiling,
          current: inbox.effectiveDailyCap,
        })}
      </p>
      <CapFeedback id={feedbackId} state={state} />
    </form>
  );
}

function InboxRow({
  inbox,
  minimumHealthScore,
  minimumWarmupHours,
  roleId,
}: Readonly<{
  inbox: OutreachInboxView;
  minimumHealthScore: number;
  minimumWarmupHours: number;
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
      case "account_type_unknown":
        return t("inbox.statuses.accountUnknown");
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
    if (
      inbox.unusableReason !== null &&
      inbox.unusableReason !== "account_type_unknown"
    ) {
      parts.push(t("inbox.gates.unusable"));
    }
    if (inbox.unusableReason === "account_type_unknown") {
      parts.push(t("inbox.gates.accountUnknown"));
    }
    return parts.join(t("inbox.gateSeparator"));
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">
          {inbox.email}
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

      <DailyCapForm inbox={inbox} roleId={roleId} />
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
            <OrderDomainDialog defaultOpen={openOrderDialog} view={view} />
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
                  count: view.inboxes.length,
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
                  : t("capacityValue", {
                      count: view.inboxes.filter(
                        (candidate) => candidate.sendable,
                      ).length,
                      total: view.sendingCapacity,
                    })}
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
                  <EmptyTitle>
                    {view.spareInboxes.length === 0
                      ? t("noSpareTitle")
                      : t("noInboxTitle")}
                  </EmptyTitle>
                  <EmptyDescription>
                    {view.spareInboxes.length === 0
                      ? t("noSpareDescription", {
                          days: Math.ceil(view.minimumWarmupHours / 24),
                          domain: view.domain?.name ?? "",
                        })
                      : t("noInboxDescription", {
                          company: view.companyName,
                          domain: view.domain?.name ?? "",
                        })}
                  </EmptyDescription>
                </EmptyHeader>
                {/*
                  A spare is a warmed mailbox no Role holds. Claiming one is
                  what lets this Role send today rather than ordering another
                  mailbox and waiting out its warm-up, which is the whole
                  reason a spare is kept.
                */}
                {view.spareInboxes.length === 0 ? null : (
                  <div className="flex flex-col gap-2">
                    {view.spareInboxes.map((spare) => (
                      <ClaimSpareForm
                        key={spare.id}
                        email={spare.email}
                        inboxId={spare.id}
                        roleId={view.roleId}
                      />
                    ))}
                  </div>
                )}
              </Empty>
            ) : (
              <ul className="flex flex-col gap-3">
                {view.inboxes.map((inbox) => (
                  <InboxRow
                    key={inbox.id}
                    inbox={inbox}
                    minimumHealthScore={view.minimumHealthScore}
                    minimumWarmupHours={view.minimumWarmupHours}
                    roleId={view.roleId}
                  />
                ))}
              </ul>
            )}

            {/*
              A Role's throughput is the sum of the caps of the inboxes it
              holds, so a Role that already sends can still need more. Claiming
              a warmed spare adds that capacity immediately; ordering a mailbox
              costs money and waits out a warm-up, so the spare is offered first.
            */}
            {view.inboxes.length === 0 ||
            view.spareInboxes.length === 0 ? null : (
              <div className="flex flex-col gap-2 border-t pt-4">
                <p className="text-sm font-medium">{t("spareTitle")}</p>
                <p className="text-sm text-muted-foreground">
                  {t("spareDescription", { count: view.spareInboxes.length })}
                </p>
                <div className="flex flex-col gap-2">
                  {view.spareInboxes.map((spare) => (
                    <ClaimSpareForm
                      key={spare.id}
                      email={spare.email}
                      inboxId={spare.id}
                      roleId={view.roleId}
                    />
                  ))}
                </div>
              </div>
            )}

            <dl className="grid gap-3 text-sm md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <dt className="font-medium">{t("senderLabel")}</dt>
                <dd className="text-muted-foreground">
                  {view.senderDisplayName === null ||
                  view.campaignInboxId === null
                    ? t("senderUnset")
                    : t("senderAddress", {
                        email:
                          view.inboxes.find(
                            (inbox) => inbox.id === view.campaignInboxId,
                          )?.email ?? "",
                        sender: view.senderDisplayName,
                      })}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-medium">{t("signatureLabel")}</dt>
                <dd className="text-muted-foreground">
                  {view.signatureText ?? t("senderUnset")}
                </dd>
              </div>
            </dl>
          </CardContent>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

/**
 * Claim a warm spare for this Role.
 *
 * The daily cap belongs to the mailbox, so an inbox another Role holds is
 * refused rather than moved: taking it would halve two Roles at once with
 * nothing saying so.
 */
function ClaimSpareForm({
  email,
  inboxId,
  roleId,
}: Readonly<{ email: string; inboxId: string; roleId: string }>) {
  const t = useTranslations("Product.Outreach.sending");
  const [state, action] = useActionState(
    claimSendingInboxAction,
    idleSendingMutationState,
  );

  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="roleId" value={roleId} readOnly />
      <input type="hidden" name="sendingInboxId" value={inboxId} readOnly />
      <ClaimSpareButton email={email} />
      {state.status === "error" ? (
        <span role="alert" className="type-caption text-destructive">
          {state.code === "conflict"
            ? t("claimFeedback.held")
            : t("claimFeedback.unavailable")}
        </span>
      ) : null}
    </form>
  );
}

function ClaimSpareButton({ email }: Readonly<{ email: string }>) {
  const t = useTranslations("Product.Outreach.sending");
  const { pending } = useFormStatus();

  return (
    <Button type="submit" size="sm" disabled={pending}>
      {pending ? t("claimPending") : t("claimSpare", { email })}
    </Button>
  );
}

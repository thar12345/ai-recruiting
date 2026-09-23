"use client";

import { useActionState, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  CircleAlertIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  HashIcon,
  RefreshCwIcon,
  SendIcon,
} from "lucide-react";

import { slackInvitationResendTooSoon } from "@provena/application";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type {
  CompanySlackChannelCardChannel,
  CompanySlackChannelCardView,
} from "@/features/companies/company-slack-channel-data";
import { SlackAddPersonDialog } from "@/features/companies/components/slack-add-person-dialog";
import { SlackChannelRequestDialog } from "@/features/companies/components/slack-channel-request-dialog";
import {
  SlackStateRefresher,
  slackHealthRefreshIntervalMs,
  slackPendingRefreshIntervalMs,
} from "@/features/companies/components/slack-state-refresher";
import {
  idleSlackChannelActionState,
  type SlackChannelActionState,
} from "@/features/companies/slack-channel-action-state";
import {
  requestSlackChannelCheckAction,
  resendSlackInvitationAction,
} from "@/features/companies/slack-channel-actions";

/**
 * The screen the card is on, derived from the stored channel and request. A
 * live channel wins over any request, because a request that produced one is
 * settled and a request that replaces one retired it first.
 */
export type SlackChannelCardState =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "creating"; requestedName: string }>
  | Readonly<{ kind: "failed"; failureCode: string; requestedName: string }>
  | Readonly<{ kind: "pending"; channel: CompanySlackChannelCardChannel }>
  | Readonly<{
      kind: "declined";
      channel: CompanySlackChannelCardChannel;
      declinedAt: string;
    }>
  | Readonly<{ kind: "connected"; channel: CompanySlackChannelCardChannel }>
  | Readonly<{
      kind: "unhealthy";
      channel: CompanySlackChannelCardChannel;
      reason: NonNullable<CompanySlackChannelCardChannel["healthReason"]>;
    }>;

export function resolveSlackChannelCardState(
  view: Pick<CompanySlackChannelCardView, "channel" | "request">,
): SlackChannelCardState {
  const { channel, request } = view;
  if (channel !== null) {
    if (channel.status === "disconnected" && channel.healthReason !== null) {
      return { kind: "unhealthy", channel, reason: channel.healthReason };
    }
    if (channel.status === "connected") return { kind: "connected", channel };
    // A decline is recorded by the event that carries its time, so a declined
    // invitation always dates; the guard only narrows the type.
    if (
      channel.inviteState === "declined" &&
      channel.inviteStateChangedAt !== null
    ) {
      return {
        kind: "declined",
        channel,
        declinedAt: channel.inviteStateChangedAt,
      };
    }
    return { kind: "pending", channel };
  }
  if (request?.status === "requested") {
    return { kind: "creating", requestedName: request.requestedName };
  }
  if (request?.status === "failed" && request.failureCode !== null) {
    return {
      kind: "failed",
      failureCode: request.failureCode,
      requestedName: request.requestedName,
    };
  }
  return { kind: "none" };
}

/** Slack's own `name_taken`, and the request command's `name_claimed`, both mean the name is spent. */
const nameTakenCodes: ReadonlySet<string> = new Set([
  "name_taken",
  "name_claimed",
]);

type PillKind = "pending" | "declined" | "connected" | "unhealthy";

function pillVariant(kind: PillKind): "destructive" | "success" | "warning" {
  switch (kind) {
    case "connected":
      return "success";
    case "pending":
      return "warning";
    default:
      return "destructive";
  }
}

function ChannelHeader({
  companyName,
  name,
  pill,
}: Readonly<{ companyName: string; name: string; pill: PillKind | null }>) {
  const t = useTranslations("Product.Company.slack");
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-2 font-medium wrap-anywhere">
      <HashIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span>{t("channelName", { name })}</span>
      {pill === null ? null : (
        <Badge
          variant={pillVariant(pill)}
          data-slack-channel-state={pill}
          className="h-auto min-h-5 max-w-full min-w-0 wrap-anywhere whitespace-normal"
        >
          {t(`pills.${pill}`, { company: companyName })}
        </Badge>
      )}
    </p>
  );
}

function Feedback({ state }: Readonly<{ state: SlackChannelActionState }>) {
  const t = useTranslations("Product.Company.slack");
  if (state.status === "idle") return null;
  if (state.status === "error") {
    return (
      <Alert variant="destructive" role="alert">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>{t(`errors.${state.code}`)}</AlertDescription>
      </Alert>
    );
  }
  const message =
    state.action === "resend"
      ? t("pending.resent")
      : state.action === "check"
        ? t("unhealthy.checkRequested")
        : state.action === "member"
          ? t("connected.personRequested")
          : null;
  if (message === null) return null;
  return (
    <p className="text-sm text-muted-foreground" role="status">
      {message}
    </p>
  );
}

function ResendInvitationForm({
  channel,
  companySlug,
  generatedAt,
  onSettled,
}: Readonly<{
  channel: CompanySlackChannelCardChannel;
  companySlug: string;
  generatedAt: string;
  onSettled: (state: SlackChannelActionState) => void;
}>) {
  const t = useTranslations("Product.Company.slack");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [, submit, pending] = useActionState(
    async (previous: SlackChannelActionState, formData: FormData) => {
      const result = await resendSlackInvitationAction(previous, formData);
      if (result.status === "success") setIdempotencyKey(crypto.randomUUID());
      onSettled(result);
      return result;
    },
    idleSlackChannelActionState,
  );
  // The command refuses a resend inside an hour; the card says so up front
  // rather than letting the press find out.
  const tooSoon = slackInvitationResendTooSoon(
    channel.inviteLastSentAt === null
      ? null
      : new Date(channel.inviteLastSentAt),
    new Date(generatedAt),
  );
  return (
    <form
      action={submit}
      aria-busy={pending}
      data-slack-mutation=""
      className="flex flex-wrap items-center gap-2"
    >
      <input type="hidden" name="channelId" value={channel.id} />
      <input type="hidden" name="companySlug" value={companySlug} />
      <input
        type="hidden"
        name="idempotencyKey"
        value={idempotencyKey}
        readOnly
      />
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={pending || tooSoon}
        aria-describedby={tooSoon ? `${channel.id}-resend-reason` : undefined}
      >
        <SendIcon data-icon="inline-start" aria-hidden="true" />
        {t("pending.resend")}
      </Button>
      {tooSoon ? (
        <span
          id={`${channel.id}-resend-reason`}
          className="text-sm text-muted-foreground"
        >
          {t("pending.resendTooSoon")}
        </span>
      ) : null}
    </form>
  );
}

function CheckAgainForm({
  channel,
  companySlug,
  onSettled,
}: Readonly<{
  channel: CompanySlackChannelCardChannel;
  companySlug: string;
  onSettled: (state: SlackChannelActionState) => void;
}>) {
  const t = useTranslations("Product.Company.slack");
  const [, submit, pending] = useActionState(
    async (previous: SlackChannelActionState, formData: FormData) => {
      const result = await requestSlackChannelCheckAction(previous, formData);
      onSettled(result);
      return result;
    },
    idleSlackChannelActionState,
  );
  return (
    <form action={submit} aria-busy={pending} data-slack-mutation="">
      <input type="hidden" name="channelId" value={channel.id} />
      <input type="hidden" name="companySlug" value={companySlug} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
        {t("unhealthy.checkAgain")}
      </Button>
    </form>
  );
}

/** A replacement's default name: the suggestion unless the live channel already spent it. */
function replacementName(view: CompanySlackChannelCardView): string {
  const suggested = view.suggestedName ?? "";
  if (view.channel === null || view.channel.channelName !== suggested) {
    return suggested;
  }
  return `${suggested}-2`.slice(0, 80);
}

export function CompanySlackChannelCard({
  view,
}: Readonly<{ view: CompanySlackChannelCardView }>) {
  const t = useTranslations("Product.Company.slack");
  const format = useFormatter();
  const [feedback, setFeedback] = useState<SlackChannelActionState>(
    idleSlackChannelActionState,
  );
  const [replaceOpen, setReplaceOpen] = useState(false);
  const state = resolveSlackChannelCardState(view);
  const now = new Date(view.generatedAt);

  function dayMonth(value: string): string {
    return format.dateTime(new Date(value), "dayMonth");
  }

  function replaceDialog(
    channel: CompanySlackChannelCardChannel,
    trigger?: React.ReactElement,
  ) {
    return (
      <SlackChannelRequestDialog
        channelId={channel.id}
        companyId={view.companyId}
        companyName={view.companyName}
        companySlug={view.companySlug}
        defaultEmail={channel.invitedEmail ?? view.suggestedInviteEmail ?? ""}
        defaultName={replacementName(view)}
        mode="replace"
        onRequested={setFeedback}
        {...(trigger === undefined
          ? { onOpenChange: setReplaceOpen, open: replaceOpen }
          : { trigger, triggerLabel: t("connected.replace") })}
      />
    );
  }

  function body() {
    switch (state.kind) {
      case "none":
        return (
          <>
            <p className="font-medium">{t("none.title")}</p>
            <p className="text-sm text-muted-foreground">
              {t("none.description", { company: view.companyName })}
            </p>
            <div>
              <SlackChannelRequestDialog
                channelId={null}
                companyId={view.companyId}
                companyName={view.companyName}
                companySlug={view.companySlug}
                defaultEmail={view.suggestedInviteEmail ?? ""}
                defaultName={view.suggestedName ?? ""}
                mode="connect"
                onRequested={setFeedback}
                trigger={<Button size="sm" />}
                triggerLabel={t("none.connect")}
              />
            </div>
          </>
        );
      case "creating":
        return (
          <>
            <ChannelHeader
              companyName={view.companyName}
              name={state.requestedName}
              pill={null}
            />
            <p className="text-sm text-muted-foreground" role="status">
              {t("creating.line")}
            </p>
          </>
        );
      case "failed":
        return (
          <>
            <ChannelHeader
              companyName={view.companyName}
              name={state.requestedName}
              pill={null}
            />
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>
                {nameTakenCodes.has(state.failureCode)
                  ? t("failed.nameTaken")
                  : t("failed.other")}
              </AlertDescription>
            </Alert>
            <div>
              <SlackChannelRequestDialog
                channelId={null}
                companyId={view.companyId}
                companyName={view.companyName}
                companySlug={view.companySlug}
                defaultEmail={view.suggestedInviteEmail ?? ""}
                defaultName={state.requestedName}
                mode="connect"
                onRequested={setFeedback}
                trigger={<Button size="sm" />}
                triggerLabel={t("failed.tryAgain")}
              />
            </div>
          </>
        );
      case "pending": {
        const { channel } = state;
        return (
          <>
            <ChannelHeader
              companyName={view.companyName}
              name={channel.channelName}
              pill="pending"
            />
            <p className="text-sm text-muted-foreground">
              {channel.inviteLastSentAt === null
                ? t("none.description", { company: view.companyName })
                : channel.invitedEmail === null
                  ? t("pending.lineNoEmail", {
                      company: view.companyName,
                      date: dayMonth(channel.inviteLastSentAt),
                    })
                  : t("pending.line", {
                      company: view.companyName,
                      date: dayMonth(channel.inviteLastSentAt),
                      email: channel.invitedEmail,
                    })}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("pending.adminNote", { company: view.companyName })}
            </p>
            <ResendInvitationForm
              channel={channel}
              companySlug={view.companySlug}
              generatedAt={view.generatedAt}
              onSettled={setFeedback}
            />
          </>
        );
      }
      case "declined": {
        const { channel, declinedAt } = state;
        const tooSoon = slackInvitationResendTooSoon(
          channel.inviteLastSentAt === null
            ? null
            : new Date(channel.inviteLastSentAt),
          now,
        );
        return (
          <>
            <ChannelHeader
              companyName={view.companyName}
              name={channel.channelName}
              pill="declined"
            />
            <p className="text-sm text-muted-foreground">
              {t("declined.line", {
                company: view.companyName,
                date: dayMonth(declinedAt),
              })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <SlackChannelRequestDialog
                channelId={channel.id}
                companyId={view.companyId}
                companyName={view.companyName}
                companySlug={view.companySlug}
                defaultEmail={channel.invitedEmail ?? ""}
                defaultName={channel.channelName}
                mode="resend"
                onRequested={setFeedback}
                trigger={<Button size="sm" disabled={tooSoon} />}
                triggerLabel={t("declined.sendNew")}
              />
              {tooSoon ? (
                <span className="text-sm text-muted-foreground">
                  {t("pending.resendTooSoon")}
                </span>
              ) : null}
            </div>
          </>
        );
      }
      case "connected": {
        const { channel } = state;
        const segments = [
          channel.clientJoinedAt === null
            ? t("connected.joinedNoDate", { company: view.companyName })
            : t("connected.joined", {
                company: view.companyName,
                date: dayMonth(channel.clientJoinedAt),
              }),
          ...(channel.remoteTeamCount > 0
            ? [
                t("connected.people", {
                  company: view.companyName,
                  count: channel.remoteTeamCount,
                }),
              ]
            : []),
          ...(channel.lastCheckedAt === null
            ? []
            : [
                t("connected.checked", {
                  ago: format.relativeTime(
                    new Date(channel.lastCheckedAt),
                    now,
                  ),
                }),
              ]),
        ];
        return (
          <>
            <ChannelHeader
              companyName={view.companyName}
              name={channel.channelName}
              pill="connected"
            />
            <p className="text-sm text-muted-foreground">
              {segments.join(t("connected.separator"))}
              {t("connected.end")}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <SlackAddPersonDialog
                channelId={channel.id}
                companyId={view.companyId}
                companyName={view.companyName}
                companySlug={view.companySlug}
                directorySearchable={channel.directorySearchable}
                onRequested={setFeedback}
              />
              {channel.openInSlackHref === null ? null : (
                <Button
                  render={
                    <a
                      href={channel.openInSlackHref}
                      target="_blank"
                      rel="noreferrer noopener"
                    />
                  }
                  size="sm"
                  variant="link"
                >
                  {t("connected.openInSlack")}
                  <ExternalLinkIcon data-icon="inline-end" aria-hidden="true" />
                </Button>
              )}
            </div>
          </>
        );
      }
      case "unhealthy": {
        const { channel, reason } = state;
        return (
          <>
            <ChannelHeader
              companyName={view.companyName}
              name={channel.channelName}
              pill="unhealthy"
            />
            <p className="text-sm">
              {reason === "client_disconnected"
                ? t("unhealthy.reasons.client_disconnected", {
                    company: view.companyName,
                  })
                : reason === "token_invalid"
                  ? channel.tokenErrorCode === null
                    ? t("unhealthy.reasons.token_invalid_no_code")
                    : t("unhealthy.reasons.token_invalid", {
                        code: channel.tokenErrorCode,
                      })
                  : t(`unhealthy.reasons.${reason}`)}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("unhealthy.held", { company: view.companyName })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <CheckAgainForm
                channel={channel}
                companySlug={view.companySlug}
                onSettled={setFeedback}
              />
              {replaceDialog(channel, <Button size="sm" variant="outline" />)}
            </div>
          </>
        );
      }
    }
  }

  return (
    <Card id="slack-channel" data-slack-channel-card={state.kind}>
      <SlackStateRefresher
        intervalMs={
          state.kind === "none" || state.kind === "failed"
            ? null
            : state.kind === "connected" || state.kind === "declined"
              ? slackHealthRefreshIntervalMs
              : slackPendingRefreshIntervalMs
        }
      />
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>
          {t("description", { company: view.companyName })}
        </CardDescription>
        {state.kind === "connected" ? (
          <CardAction>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label={t("connected.overflow")}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                <EllipsisIcon aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setReplaceOpen(true)}>
                  {t("connected.replace")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {replaceDialog(state.channel)}
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3 wrap-anywhere">
        {body()}
        <Feedback state={feedback} />
      </CardContent>
    </Card>
  );
}

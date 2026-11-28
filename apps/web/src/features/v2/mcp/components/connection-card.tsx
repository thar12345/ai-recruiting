"use client";

import { PlugIcon, RefreshCwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2Tag } from "@/features/v2/kit/v2-tag";
import { cn } from "@/lib/utils";

import { sampleMcpToday, type McpCompanyRecord } from "../../sample-data/mcp";
import type { McpFormat } from "../use-mcp-format";
import { ConnectorStatusTag } from "./connector-status-tag";

/** What the pull status line says, and how loudly. */
export type McpPullStatus = Readonly<{
  text: string;
  tone: "info" | "error" | "hidden";
}>;

const busyClassName =
  "data-[disabled]:cursor-progress data-[disabled]:opacity-75";

function Fact({
  label,
  children,
}: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="type-v2-small text-v2-muted-foreground">{label}</dt>
      <dd className="font-medium wrap-anywhere">{children}</dd>
    </div>
  );
}

/**
 * One company's connector: its status, who connected it and when, what it can
 * reach, and the one action that fits its state. Every action only changes
 * client state; nothing here calls the client's assistant.
 */
export function ConnectionCard({
  assistantName,
  busy,
  companyName,
  format,
  inviteResent,
  onCopyUrl,
  onPull,
  onReconnect,
  onResend,
  pullDisabled,
  pulling,
  pullStatus,
  reconnectAsked,
  record,
}: Readonly<{
  assistantName: string | null;
  /** The reconnect or resend request is running. */
  busy: boolean;
  companyName: string;
  format: McpFormat;
  inviteResent: boolean;
  onCopyUrl: () => void;
  onPull: () => void;
  onReconnect: () => void;
  onResend: () => void;
  /** A pull is running, for this or another company. */
  pullDisabled: boolean;
  /** The pull running is this company's. */
  pulling: boolean;
  pullStatus: McpPullStatus;
  reconnectAsked: boolean;
  record: McpCompanyRecord;
}>) {
  const t = useTranslations("V2.Mcp");
  const headingId = useId();
  const sourcesId = useId();
  const { connector } = record;
  const live = connector.status === "notConnected" ? null : connector;
  const spinClassName = cn(pulling && "motion-safe:animate-spin");

  return (
    <V2Card
      role="region"
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4 p-5"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-v2-border bg-v2-subtle"
        >
          <PlugIcon className="size-5" />
        </span>
        <div className="min-w-0 grow">
          <h2 id={headingId} className="type-v2-section-title wrap-anywhere">
            {t("connection.title", { name: companyName })}
          </h2>
          <p className="text-v2-muted-foreground">
            {assistantName === null
              ? t("connection.waiting", { name: companyName })
              : t("connection.subtitle", {
                  name: companyName,
                  assistant: assistantName,
                })}
          </p>
        </div>
        <ConnectorStatusTag status={connector.status} />
      </div>
      {connector.status === "inactive" && assistantName !== null ? (
        <p className="rounded-lg bg-v2-warning-tint px-4 py-3 text-v2-warning-foreground">
          {t("connection.removedWarning", {
            assistant: assistantName,
            date: format.dayMonth(connector.removedOn ?? sampleMcpToday),
          })}
        </p>
      ) : null}
      {live === null ? (
        <dl>
          <Fact label={t("connection.invite")}>
            {connector.status === "notConnected"
              ? inviteResent
                ? t("connection.inviteResent", {
                    date: format.dayMonth(sampleMcpToday),
                    email: connector.invite.email,
                  })
                : t("connection.inviteSent", {
                    date: format.dayMonth(connector.invite.sentOn),
                    email: connector.invite.email,
                  })
              : null}
          </Fact>
        </dl>
      ) : (
        <>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Fact label={t("connection.connectedBy")}>
              {t("connection.person", {
                name: live.connectedBy.name,
                title: live.connectedBy.title,
              })}
            </Fact>
            <Fact label={t("connection.connectedOn")}>
              {format.date(live.connectedOn)}
            </Fact>
            <Fact label={t("connection.lastPull")}>
              {format.lastPull(live.lastPullAt)}
            </Fact>
            <Fact label={t("connection.requests")}>
              {connector.status === "inactive"
                ? t("connection.requestsNoneSince", {
                    date: format.dayMonth(
                      connector.removedOn ?? sampleMcpToday,
                    ),
                  })
                : t("connection.requestsThisWeek", {
                    count: live.requestsThisWeek,
                  })}
            </Fact>
          </dl>
          <div className="flex flex-wrap items-center gap-2">
            <span
              id={sourcesId}
              className="type-v2-small text-v2-muted-foreground"
            >
              {t("connection.sources")}
            </span>
            <ul
              aria-labelledby={sourcesId}
              className="m-0 flex list-none flex-wrap gap-2 p-0"
            >
              {live.reachableSources.map((source) => (
                <li key={source}>
                  <V2Tag tone="outline">{source}</V2Tag>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-v2-border pt-4">
        {connector.status === "active" ? (
          <V2PillButton
            disabled={pullDisabled}
            focusableWhenDisabled
            onClick={onPull}
            className={busyClassName}
          >
            <RefreshCwIcon aria-hidden="true" className={spinClassName} />
            {pulling ? t("actions.pulling") : t("actions.pull")}
          </V2PillButton>
        ) : (
          <V2PillButton
            disabled={busy}
            focusableWhenDisabled
            onClick={connector.status === "inactive" ? onReconnect : onResend}
            className={busyClassName}
          >
            {busy
              ? t("actions.sending")
              : connector.status === "inactive"
                ? t("actions.reconnect", { name: companyName })
                : t("actions.resend")}
          </V2PillButton>
        )}
        <V2PillButton variant="secondary" onClick={onCopyUrl}>
          {t("actions.copyUrl")}
        </V2PillButton>
        <span className="type-v2-small break-all text-v2-muted-foreground">
          {record.connectorUrl}
        </span>
      </div>
      {reconnectAsked ? (
        <p className="type-v2-small text-v2-muted-foreground">
          {t("connection.reconnectAsked")}
        </p>
      ) : null}
      <p
        role="status"
        className={cn(
          pullStatus.tone === "hidden" && "sr-only",
          pullStatus.tone === "info" &&
            "rounded-lg bg-v2-accent-tint px-4 py-3 text-v2-accent",
          pullStatus.tone === "error" &&
            "rounded-lg bg-v2-subtle px-4 py-3 text-v2-error",
        )}
      >
        {pullStatus.text}
      </p>
    </V2Card>
  );
}

import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleDashedIcon,
  TriangleAlertIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { PageHeader } from "@/components/product/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  MemberAllowlist,
  type SettingsMember,
} from "@/features/settings/components/member-allowlist";
import { SendingHealth } from "@/features/settings/components/sending-health";
import { SlackRetryButton } from "@/features/settings/components/slack-retry-button";
import {
  SlackStateRefresher,
  slackHealthRefreshIntervalMs,
} from "@/features/companies/components/slack-state-refresher";
import type { SettingsConnectionView } from "@/features/settings/settings-connection-data";
import type {
  SettingsCrustCapabilityStatus,
  SettingsCrustCapabilityView,
} from "@/features/settings/settings-crust-capability-data";
import type { SettingsEnrichmentView } from "@/features/settings/settings-enrichment-data";
import type { SettingsSendingHealthView } from "@/features/settings/settings-sending-health-data";
import type {
  SettingsSlackChannelPill,
  SettingsSlackView,
} from "@/features/settings/settings-slack-data";
import { EnrichmentFigures } from "./enrichment-figures";

/**
 * The tile state a connection with no slice renders. HeyReach has no stored
 * connection to read, so it says so rather than borrowing the Instantly row's
 * status.
 */
const placeholderStatus = "pending" as const;

/** The Slack card with nothing loaded: the gate is off, so nothing was read. */
const slackNotConfigured: SettingsSlackView = Object.freeze({
  status: "not_configured",
});

type ConnectionTileStatus = SettingsConnectionView["status"] | "unavailable";

type MailboxCountKey = keyof SettingsConnectionView["mailboxes"];

/**
 * Ready first, then the positions a mailbox passes through, then the two that
 * need attention: the order a CPL reads the estate in.
 */
const mailboxOrder = [
  "ready",
  "warming",
  "notStarted",
  "paused",
  "failed",
] as const satisfies readonly MailboxCountKey[];

/**
 * The codes a probe records that Settings can explain. Anything else — a
 * classification the adapter did not label, a code a later provider adds — is
 * reported as an unnamed problem rather than shown raw to a CPL.
 */
type ReasonKey =
  | "reasons.notConfigured"
  | "reasons.rateLimited"
  | "reasons.transient"
  | "reasons.unauthorized"
  | "reasons.unknown"
  | "reasons.notEntitled"
  | "reasons.creditsExhausted"
  | "reasons.discoveryBilled";

const reasonKeys: Readonly<Record<string, ReasonKey>> = Object.freeze({
  provider_not_configured: "reasons.notConfigured",
  rate_limited: "reasons.rateLimited",
  transient: "reasons.transient",
  unauthorized: "reasons.unauthorized",
  provider_authentication_failed: "reasons.unauthorized",
  provider_not_entitled: "reasons.notEntitled",
  provider_credits_exhausted: "reasons.creditsExhausted",
  provider_rate_limited: "reasons.rateLimited",
  provider_unavailable: "reasons.transient",
  provider_timeout: "reasons.transient",
  provider_discovery_billed: "reasons.discoveryBilled",
});

function statusIcon(status: ConnectionTileStatus): ReactNode {
  switch (status) {
    case "connected":
      return <CheckCircle2Icon />;
    case "degraded":
      return <TriangleAlertIcon />;
    case "disconnected":
    case "unavailable":
      return <CircleAlertIcon />;
    default:
      return <CircleDashedIcon />;
  }
}

function badgeVariant(
  status: ConnectionTileStatus,
): "destructive" | "info" | "secondary" | "success" | "warning" {
  switch (status) {
    case "connected":
      return "success";
    case "degraded":
      return "warning";
    case "disconnected":
      return "destructive";
    case "unavailable":
      return "secondary";
    default:
      return "info";
  }
}

function iconTone(status: ConnectionTileStatus): string {
  switch (status) {
    case "connected":
      return "bg-success/10 text-success";
    case "degraded":
      return "bg-warning/10 text-warning";
    case "disconnected":
      return "bg-destructive/10 text-destructive";
    case "unavailable":
      return "bg-muted text-muted-foreground";
    default:
      return "bg-info/10 text-info";
  }
}

type ConnectionCardProps = Readonly<{
  children?: ReactNode;
  description: string;
  name: string;
  status: ConnectionTileStatus;
}>;

function ConnectionCard({
  children,
  description,
  name,
  status,
}: ConnectionCardProps) {
  const t = useTranslations("Product.Settings.connections");

  return (
    <Card size="sm" className="@container/connection min-w-0">
      <CardHeader className="flex min-w-0 flex-col gap-3 @lg/connection:flex-row @lg/connection:justify-between">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 @sm/connection:flex-row">
          <div
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg",
              iconTone(status),
            )}
          >
            {statusIcon(status)}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 wrap-anywhere">
            <CardTitle>{name}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
        </div>
        <CardAction className="max-w-full min-w-0">
          <Badge
            variant={badgeVariant(status)}
            data-connection-status={status}
            className="h-auto min-h-5 max-w-full min-w-0 wrap-anywhere whitespace-normal"
          >
            {t(`statuses.${status}`)}
          </Badge>
        </CardAction>
      </CardHeader>
      {children === undefined ? null : <CardContent>{children}</CardContent>}
    </Card>
  );
}

function ConnectionHealth({
  connection,
}: Readonly<{
  connection: SettingsConnectionView;
}>) {
  const t = useTranslations("Product.Settings.connections");
  const format = useFormatter();
  const counted = mailboxOrder.filter((key) => connection.mailboxes[key] > 0);

  function reason(): string {
    const key =
      connection.lastErrorCode === null
        ? undefined
        : reasonKeys[connection.lastErrorCode];
    return t(key ?? "reasons.unknown");
  }

  return (
    <div className="flex flex-col gap-3">
      {connection.status === "pending" ? (
        <p className="text-sm text-muted-foreground">{t("notConfigured")}</p>
      ) : null}
      {connection.status === "degraded" ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertDescription>{reason()}</AlertDescription>
        </Alert>
      ) : null}
      {connection.status === "disconnected" ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertDescription>
            {reason()} {t("notified")}
          </AlertDescription>
        </Alert>
      ) : null}
      <p className="text-sm text-muted-foreground">
        {connection.lastCheckedAt === null
          ? t("neverChecked")
          : t("lastChecked", {
              date: format.dateTime(
                new Date(connection.lastCheckedAt),
                "shortDateTime",
              ),
            })}
      </p>
      <div className="flex flex-col gap-2">
        <h2 className="font-heading type-section-title font-semibold">
          {t("mailboxes.title")}
        </h2>
        {counted.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("mailboxes.none")}</p>
        ) : (
          <dl className="flex flex-wrap gap-2">
            {counted.map((key) => (
              <div
                key={key}
                className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-1"
              >
                <dt className="text-sm text-muted-foreground">
                  {t(`mailboxes.${key}`)}
                </dt>
                <dd className="font-medium">
                  {format.number(connection.mailboxes[key], "integer")}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}

function EnrichmentConnectionCard({
  capabilities,
  view,
}: Readonly<{
  capabilities: SettingsCrustCapabilityView | undefined;
  view: SettingsEnrichmentView;
}>) {
  const t = useTranslations("Product.Settings.connections");
  const format = useFormatter();
  const health = view.health;
  const reason = t(
    health?.lastErrorCode === null || health?.lastErrorCode === undefined
      ? "reasons.unknown"
      : (reasonKeys[health.lastErrorCode] ?? "reasons.unknown"),
  );
  return (
    <ConnectionCard
      name={t("crust.name")}
      description={t("crust.description")}
      status={health?.status ?? "unavailable"}
    >
      <div
        className="flex min-w-0 flex-col gap-3 wrap-anywhere"
        aria-live="polite"
        aria-atomic="true"
      >
        {health === null ? (
          <Alert
            variant="destructive"
            className="@max-sm/connection:flex @max-sm/connection:flex-col @max-sm/connection:gap-2"
          >
            <CircleAlertIcon />
            <AlertDescription>{t("unavailable")}</AlertDescription>
          </Alert>
        ) : (
          <>
            {health.status === "pending" ? (
              <p className="text-sm text-muted-foreground">
                {t("notConfigured")}
              </p>
            ) : null}
            {health.status === "degraded" ? (
              <Alert
                variant="warning"
                className="@max-sm/connection:flex @max-sm/connection:flex-col @max-sm/connection:gap-2"
              >
                <TriangleAlertIcon />
                <AlertDescription>
                  {reason} {t("crust.retryBatch")}
                </AlertDescription>
              </Alert>
            ) : null}
            {health.status === "disconnected" ? (
              <Alert
                variant="destructive"
                className="@max-sm/connection:flex @max-sm/connection:flex-col @max-sm/connection:gap-2"
              >
                <CircleAlertIcon />
                <AlertDescription>
                  {reason} {t("crust.retryConnection")}
                </AlertDescription>
              </Alert>
            ) : null}
            <p className="text-sm text-muted-foreground">
              {health.lastHealthCheckAt === null
                ? t("neverChecked")
                : t("lastChecked", {
                    date: format.dateTime(
                      new Date(health.lastHealthCheckAt),
                      "shortDateTime",
                    ),
                  })}
            </p>
          </>
        )}
        {health?.status !== "pending" ? (
          <div className="flex flex-col gap-2">
            <h2 className="font-heading type-section-title font-semibold">
              {t("crust.figuresTitle")}
            </h2>
            <EnrichmentFigures figures={view.figures} />
            <p className="text-sm text-muted-foreground">
              {view.credits.outcome === "unavailable"
                ? t("crust.creditsUnavailable")
                : view.credits.remaining === null
                  ? t("crust.creditsNotReported")
                  : t("crust.creditsRemaining", {
                      count: view.credits.remaining,
                    })}
            </p>
          </div>
        ) : null}
        {capabilities === undefined ? null : (
          <CrustCapabilities view={capabilities} />
        )}
      </div>
    </ConnectionCard>
  );
}

const crustCapabilityKeys = [
  "search",
  "profileEnrich",
  "contactEnrichment",
] as const;

function capabilityBadgeVariant(
  status: SettingsCrustCapabilityStatus,
): "destructive" | "secondary" | "success" | "warning" {
  switch (status) {
    case "available":
      return "success";
    case "denied":
      return "destructive";
    case "stale":
      return "warning";
    default:
      return "secondary";
  }
}

function CrustCapabilities({
  view,
}: Readonly<{ view: SettingsCrustCapabilityView }>) {
  const t = useTranslations("Product.Settings.connections.crust.capabilities");
  const format = useFormatter();
  const account = view.global;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h2 className="font-heading type-section-title font-semibold">
        {t("title")}
      </h2>
      {account.status === "unavailable" ? (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertDescription>{t("unavailable")}</AlertDescription>
        </Alert>
      ) : account.status === "stale" ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertDescription>{t("stale")}</AlertDescription>
        </Alert>
      ) : account.status === "not_configured" ? (
        <p className="text-sm text-muted-foreground">{t("notConfigured")}</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          {account.observedAt === null
            ? t("checkedUnknown")
            : t("checkedAt", {
                date: format.dateTime(
                  new Date(account.observedAt),
                  "shortDateTime",
                ),
              })}
        </p>
      )}
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border">
        {crustCapabilityKeys.map((key) => {
          const capability = view.capabilities[key];
          return (
            <li
              key={key}
              className="flex min-w-0 flex-col gap-2 px-3 py-2 @sm/connection:flex-row @sm/connection:items-center @sm/connection:justify-between"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium wrap-anywhere">
                  {t(`rows.${key}.name`)}
                </p>
                <p className="text-sm wrap-anywhere text-muted-foreground">
                  {capability.status === "available" &&
                  capability.effectiveRateLimitRpm !== null
                    ? t("rate", {
                        count: capability.effectiveRateLimitRpm,
                      })
                    : t(`details.${capability.status}`)}
                </p>
              </div>
              <Badge
                variant={capabilityBadgeVariant(capability.status)}
                className="h-auto min-h-5 max-w-full min-w-0 self-start wrap-anywhere whitespace-normal @sm/connection:self-center"
              >
                {t(`statuses.${capability.status}`)}
              </Badge>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function slackPillVariant(
  pill: SettingsSlackChannelPill,
): "destructive" | "success" | "warning" {
  switch (pill) {
    case "connected":
      return "success";
    case "pending":
      return "warning";
    default:
      return "destructive";
  }
}

function slackTileStatus(view: SettingsSlackView): ConnectionTileStatus {
  switch (view.status) {
    case "connected":
      return "connected";
    case "degraded":
      return "degraded";
    case "disconnected":
      return "disconnected";
    case "unavailable":
      return "unavailable";
    default:
      return "pending";
  }
}

/**
 * OS35–OS38. The card is stored truth: the global `slack` connection row the
 * five-minute check writes, and every live channel with the state its own
 * Company page shows. Each row links to that page, which owns every control.
 */
function SlackConnectionCard({ view }: Readonly<{ view: SettingsSlackView }>) {
  const t = useTranslations("Product.Settings.connections");
  const format = useFormatter();

  function connectedLine(
    connected: Extract<SettingsSlackView, { status: "connected" | "degraded" }>,
  ): string {
    const ago =
      connected.lastCheckedAt === null
        ? null
        : format.relativeTime(
            new Date(connected.lastCheckedAt),
            new Date(connected.generatedAt),
          );
    if (connected.teamName === null) {
      return ago === null
        ? t("slack.connectedNoTeamUnchecked")
        : t("slack.connectedNoTeam", { ago });
    }
    return ago === null
      ? t("slack.connectedUnchecked", { team: connected.teamName })
      : t("slack.connected", { ago, team: connected.teamName });
  }

  return (
    <ConnectionCard
      name={t("slack.name")}
      description={t("slack.description")}
      status={slackTileStatus(view)}
    >
      <div
        className="flex min-w-0 flex-col gap-3 wrap-anywhere"
        data-slack-connection={view.status}
      >
        {view.status === "not_configured" ? null : (
          <SlackStateRefresher intervalMs={slackHealthRefreshIntervalMs} />
        )}
        {view.status === "unavailable" ? (
          <>
            <Alert variant="destructive">
              <CircleAlertIcon />
              <AlertDescription>{t("slack.unavailable")}</AlertDescription>
            </Alert>
            <div>
              <SlackRetryButton label={t("slack.tryAgain")} />
            </div>
          </>
        ) : view.status === "not_configured" ? (
          <p className="text-sm text-muted-foreground">
            {t("slack.notConfigured")}
          </p>
        ) : (
          <>
            {view.status === "disconnected" ? (
              <Alert variant="destructive">
                <CircleAlertIcon />
                <AlertDescription>
                  {t("slack.disconnected", { code: view.code })}
                </AlertDescription>
              </Alert>
            ) : (
              <p className="text-sm text-muted-foreground">
                {connectedLine(view)}
              </p>
            )}
            <div className="flex flex-col gap-2">
              <h2 className="font-heading type-section-title font-semibold">
                {t("slack.channels")}
              </h2>
              {view.channels.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("slack.noChannels")}
                </p>
              ) : (
                <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border">
                  {view.channels.map((channel) => (
                    <li
                      key={channel.id}
                      className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <Link
                        href={`/companies/${channel.companySlug}`}
                        className="min-w-0 text-sm font-medium wrap-anywhere text-primary underline-offset-4 hover:underline"
                      >
                        {t("slack.row", {
                          channel: `#${channel.channelName}`,
                          company: channel.companyName,
                        })}
                      </Link>
                      <Badge
                        variant={slackPillVariant(channel.pill)}
                        data-slack-channel-state={channel.pill}
                        className="h-auto min-h-5 max-w-full min-w-0 wrap-anywhere whitespace-normal"
                      >
                        {t(`slack.pills.${channel.pill}`, {
                          company: channel.companyName,
                        })}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </ConnectionCard>
  );
}

export function SettingsScreen({
  connection,
  crustCapabilities,
  enrichment,
  currentMemberId,
  members,
  sendingHealth,
  slack = slackNotConfigured,
  triageInboxEnabled = false,
}: Readonly<{
  connection: SettingsConnectionView | null;
  crustCapabilities?: SettingsCrustCapabilityView;
  enrichment?: SettingsEnrichmentView;
  currentMemberId: string;
  members: readonly SettingsMember[] | null;
  sendingHealth?: SettingsSendingHealthView;
  slack?: SettingsSlackView;
  triageInboxEnabled?: boolean;
}>) {
  const t = useTranslations("Product.Settings");

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader title={t("title")} />
      <div className="grid min-w-0 grid-cols-1 gap-4 p-4 sm:p-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("members.title")}</CardTitle>
            <CardDescription>{t("members.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            {members === null ? (
              <Alert variant="destructive">
                <CircleAlertIcon />
                <AlertDescription>
                  {t("members.feedback.unavailable")}
                </AlertDescription>
              </Alert>
            ) : (
              <MemberAllowlist
                currentMemberId={currentMemberId}
                members={members}
              />
            )}
          </CardContent>
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <ConnectionCard
            name={t("connections.instantly.name")}
            description={t("connections.instantly.description")}
            status={connection?.status ?? "unavailable"}
          >
            {connection === null ? (
              <Alert variant="destructive">
                <CircleAlertIcon />
                <AlertDescription>
                  {t("connections.unavailable")}
                </AlertDescription>
              </Alert>
            ) : (
              <ConnectionHealth connection={connection} />
            )}
            {sendingHealth === undefined ? null : (
              <>
                <Separator />
                <SendingHealth
                  connection={connection}
                  health={sendingHealth}
                  triageInboxEnabled={triageInboxEnabled}
                />
              </>
            )}
          </ConnectionCard>
          {enrichment === undefined ? null : (
            <EnrichmentConnectionCard
              capabilities={crustCapabilities}
              view={enrichment}
            />
          )}
          <ConnectionCard
            name={t("connections.heyReach.name")}
            description={t("connections.heyReach.description")}
            status={placeholderStatus}
          />
          <SlackConnectionCard view={slack} />
        </div>
      </div>
    </div>
  );
}

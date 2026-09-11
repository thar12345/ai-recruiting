import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleDashedIcon,
  ClipboardIcon,
  TriangleAlertIcon,
  UnplugIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { PageHeader } from "@/components/product/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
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
import type { SettingsConnectionView } from "@/features/settings/settings-connection-data";
import type {
  SettingsCrustCapabilityStatus,
  SettingsCrustCapabilityView,
} from "@/features/settings/settings-crust-capability-data";
import type { SettingsEnrichmentView } from "@/features/settings/settings-enrichment-data";
import type { SettingsSendingHealthView } from "@/features/settings/settings-sending-health-data";
import { EnrichmentFigures } from "./enrichment-figures";

const connectChannels = ["#warp-provena", "#nimbus-provena"] as const;

/**
 * The tile state a connection with no slice renders. HeyReach and Slack have
 * no stored connection to read, so they say so rather than borrowing the
 * Instantly row's status.
 */
const placeholderStatus = "pending" as const;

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

export function SettingsScreen({
  connection,
  crustCapabilities,
  enrichment,
  currentMemberId,
  members,
  sendingHealth,
}: Readonly<{
  connection: SettingsConnectionView | null;
  crustCapabilities?: SettingsCrustCapabilityView;
  enrichment?: SettingsEnrichmentView;
  currentMemberId: string;
  members: readonly SettingsMember[] | null;
  sendingHealth?: SettingsSendingHealthView;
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
                <SendingHealth connection={connection} health={sendingHealth} />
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
          <ConnectionCard
            name={t("connections.slack.name")}
            description={t("connections.slack.description")}
            status={placeholderStatus}
          >
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <h2 className="font-heading type-section-title font-semibold">
                  {t("connections.slack.channels")}
                </h2>
                {connectChannels.map((channel) => (
                  <div
                    key={channel}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2"
                  >
                    <span className="min-w-0 font-medium wrap-anywhere">
                      {channel}
                    </span>
                    <Badge
                      variant="outline"
                      className="h-auto min-h-5 max-w-full min-w-0 wrap-anywhere whitespace-normal"
                    >
                      {t("connections.slack.connect")}
                    </Badge>
                  </div>
                ))}
              </div>
              <Separator />
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <UnplugIcon />
                  <h2 className="font-heading type-section-title font-semibold">
                    {t("connections.slack.invite.title")}
                  </h2>
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("connections.slack.invite.description")}
                </p>
                <Button
                  variant="outline"
                  className="h-auto min-h-8 min-w-0 whitespace-normal"
                >
                  <ClipboardIcon data-icon="inline-start" />
                  <span className="min-w-0 wrap-anywhere">
                    {t("connections.slack.invite.copy")}
                  </span>
                </Button>
              </div>
            </div>
          </ConnectionCard>
          <Card size="sm" className="@container/company-events min-w-0">
            <CardHeader>
              <CardTitle>{t("companyEvents.link.title")}</CardTitle>
              <CardDescription>
                {t("companyEvents.link.description")}
              </CardDescription>
              <CardAction className="max-w-full min-w-0">
                <Link
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                  href="/settings/company-events"
                >
                  {t("companyEvents.link.open")}
                </Link>
              </CardAction>
            </CardHeader>
          </Card>
        </div>
      </div>
    </div>
  );
}

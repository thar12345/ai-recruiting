"use client";

import { useActionState, useId, useState, useSyncExternalStore } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { TriangleAlertIcon } from "lucide-react";

import type {
  AmbiguousMeetingBooking,
  BookingConnectionList,
  BookingHiringManager,
} from "@provena/application";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import {
  disconnectBookingAction,
  inviteBookingAction,
} from "../booking-sync-actions";
import {
  bookingFailureReason,
  bookingLinkToolLabelKeys,
  bookingProviderLabelKeys,
  calendlyLinkNotOwned,
  idleBookingDisconnectState,
  idleBookingInviteState,
  linkToolFitsConnection,
  liveBookingConnection,
} from "../booking-sync-view";
import { AmbiguousMeetingBookings } from "./ambiguous-meeting-bookings";

type Loaded = Extract<BookingConnectionList, { outcome: "loaded" }>;
type StatusKey =
  | "none"
  | "invited"
  | "connecting"
  | "connected"
  | "failed"
  | "expired"
  | "disconnected"
  | "revoked"
  | "attention";

/**
 * One status per hiring manager. A live connection wins over its link; a
 * disconnected one gives way to any link still in use, because disconnecting
 * revokes the connection's own links, so a link left standing was made later.
 */
export function bookingStatus(manager: BookingHiringManager): StatusKey {
  const connection = manager.connection;
  const invitation = manager.invitation?.status;
  if (connection !== null) {
    if (connection.status === "connected") return "connected";
    if (connection.status === "revoked") return "revoked";
    if (connection.status === "degraded") return "attention";
    if (connection.workOperation === "setup") return "connecting";
    if (
      connection.status === "disconnected" &&
      (invitation === undefined || invitation === "connected")
    )
      return "disconnected";
  }
  switch (invitation) {
    case "pending":
      return "invited";
    case "connecting":
      return "connecting";
    case "failed":
      return "failed";
    case "expired":
      return "expired";
    default:
      return "none";
  }
}

const badgeVariant: Record<
  StatusKey,
  "success" | "warning" | "destructive" | "secondary" | "info"
> = {
  none: "secondary",
  invited: "info",
  connecting: "info",
  connected: "success",
  failed: "warning",
  expired: "warning",
  disconnected: "secondary",
  revoked: "destructive",
  attention: "warning",
};

const subscribeToOrigin = () => () => undefined;
const readOrigin = () => location.origin;
const serverOrigin = () => "";

function CopyLink({ path, email }: Readonly<{ path: string; email: string }>) {
  const t = useTranslations("Product.Company.bookingSync");
  const id = useId();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  // The browser's origin is where the Member is; a forwarded Host header
  // must never choose where a bearer link points.
  const origin = useSyncExternalStore(
    subscribeToOrigin,
    readOrigin,
    serverOrigin,
  );
  const value = origin === "" ? path : new URL(path, origin).href;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{t("linkLabel", { email })}</Label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Input id={id} readOnly value={value} className="min-w-0 flex-1" />
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopy("copied");
            } catch {
              setCopy("failed");
            }
          }}
        >
          {copy === "copied" ? t("copied") : t("copy")}
        </Button>
      </div>
      <p className="type-caption text-muted-foreground" role="status">
        {copy === "failed" ? t("copyFailed") : t("linkHelp")}
      </p>
    </div>
  );
}

/**
 * Each of the hiring manager's Roles with the tool its booking link is on. A
 * link on another tool than the live connection's provider, or a Calendly link
 * that is not the connected user's own page, books meetings Provena never
 * hears about, so it is called out in words, not colour.
 */
function RoleLinks({ manager }: Readonly<{ manager: BookingHiringManager }>) {
  const t = useTranslations("Product.Company.bookingSync");
  const providers = useTranslations("Product.BookingSync.providers");
  const tools = useTranslations("Product.BookingSync.linkTools");
  const connection = liveBookingConnection(manager);
  if (manager.roles.length === 0) return null;
  return (
    <ul className="flex min-w-0 flex-col gap-1.5" aria-label={t("rolesLabel")}>
      {manager.roles.map((role) => {
        const fits =
          connection === null ||
          linkToolFitsConnection(role.linkTool, connection.provider);
        const notOwned = calendlyLinkNotOwned(role, connection);
        return (
          <li
            key={role.roleId}
            className="flex min-w-0 flex-col gap-1"
            data-booking-role={role.roleId}
          >
            <span className="type-caption text-muted-foreground">
              {role.linkTool === null
                ? t("roleNoLink", { title: role.title })
                : t("roleLink", {
                    title: role.title,
                    tool: tools(bookingLinkToolLabelKeys[role.linkTool]),
                  })}
            </span>
            {!fits && connection !== null && role.linkTool !== null ? (
              <p
                className="flex items-start gap-1.5 text-sm"
                data-booking-link-mismatch=""
              >
                <TriangleAlertIcon
                  className="mt-0.5 size-4 shrink-0 text-warning"
                  aria-hidden="true"
                />
                <span>
                  {t("linkToolMismatch", {
                    title: role.title,
                    tool: tools(bookingLinkToolLabelKeys[role.linkTool]),
                    provider: providers(
                      bookingProviderLabelKeys[connection.provider],
                    ),
                  })}
                </span>
              </p>
            ) : null}
            {notOwned ? (
              <p
                className="flex items-start gap-1.5 text-sm"
                data-booking-link-not-owned=""
              >
                <TriangleAlertIcon
                  className="mt-0.5 size-4 shrink-0 text-warning"
                  aria-hidden="true"
                />
                <span>{t("calendlyLinkNotOwned", { title: role.title })}</span>
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function HiringManagerRow({
  companyId,
  manager,
}: Readonly<{ companyId: string; manager: BookingHiringManager }>) {
  const t = useTranslations("Product.Company.bookingSync");
  const providers = useTranslations("Product.BookingSync.providers");
  const format = useFormatter();
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [invite, inviteAction, inviting] = useActionState(
    async (...args: Parameters<typeof inviteBookingAction>) => {
      const result = await inviteBookingAction(...args);
      setIdempotencyKey(crypto.randomUUID());
      return result;
    },
    idleBookingInviteState,
  );
  const [disconnect, disconnectAction, disconnecting] = useActionState(
    disconnectBookingAction,
    idleBookingDisconnectState,
  );
  const status = bookingStatus(manager);
  const live = liveBookingConnection(manager);
  const failure =
    status === "failed" || status === "revoked" || status === "attention"
      ? bookingFailureReason(manager.connection?.lastErrorCode ?? null)
      : null;
  const error =
    invite.status === "error"
      ? invite.code
      : disconnect.status === "error"
        ? disconnect.code
        : null;
  return (
    <li
      className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
      data-booking-manager={manager.email}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium break-all">{manager.email}</span>
          {status === "invited" && manager.invitation !== null ? (
            <span className="type-caption text-muted-foreground">
              {t("invitedUntil", {
                date: format.dateTime(new Date(manager.invitation.expiresAt), {
                  dateStyle: "medium",
                }),
              })}
            </span>
          ) : null}
        </div>
        <Badge variant={badgeVariant[status]}>{t(`status.${status}`)}</Badge>
      </div>
      {live !== null ? (
        <p className="type-caption text-muted-foreground">
          {t("connectionProvider", {
            provider: providers(bookingProviderLabelKeys[live.provider]),
          })}
        </p>
      ) : null}
      {failure !== null ? (
        <p
          className="text-sm text-muted-foreground"
          data-booking-failure={failure.reason}
        >
          {t(`failure.${failure.reason}`, {
            provider: providers(bookingProviderLabelKeys[failure.provider]),
          })}
        </p>
      ) : null}
      <RoleLinks manager={manager} />
      {manager.connection?.emailMismatch === true ? (
        <Alert>
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>
            {t("emailMismatch", {
              provider: providers(
                bookingProviderLabelKeys[manager.connection.provider],
              ),
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {invite.status === "success" ? (
        <CopyLink path={invite.connectionPath} email={invite.email} />
      ) : null}
      {error !== null ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {(status === "connected" || status === "attention") &&
        manager.connection !== null ? (
          <form action={disconnectAction}>
            <input
              type="hidden"
              name="connectionId"
              value={manager.connection.id}
            />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={disconnecting}
            >
              {disconnecting ? t("disconnecting") : t("disconnect")}
            </Button>
          </form>
        ) : status !== "connecting" && manager.roles.length > 0 ? (
          <form action={inviteAction}>
            <input type="hidden" name="companyId" value={companyId} />
            <input type="hidden" name="email" value={manager.email} />
            <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={inviting}
            >
              {inviting
                ? t("creating")
                : status === "invited" || invite.status === "success"
                  ? t("newLink")
                  : t("createLink")}
            </Button>
          </form>
        ) : null}
      </div>
    </li>
  );
}

export function CompanyBookingSyncCard({
  view,
  ambiguous = [],
}: Readonly<{
  view: Loaded;
  ambiguous?: readonly AmbiguousMeetingBooking[];
}>) {
  const t = useTranslations("Product.Company.bookingSync");
  return (
    <Card data-booking-sync-card="" id="booking-sync">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {view.hiringManagers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {view.hiringManagers.map((manager) => (
              <HiringManagerRow
                key={manager.email}
                companyId={view.companyId}
                manager={manager}
              />
            ))}
          </ul>
        )}
        <AmbiguousMeetingBookings bookings={ambiguous} />
      </CardContent>
    </Card>
  );
}

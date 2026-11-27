"use client";

import { useActionState, useId, useState, useSyncExternalStore } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { TriangleAlertIcon } from "lucide-react";

import type {
  CalcomAmbiguousBooking,
  CalcomConnectionList,
  CalcomHiringManager,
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

import { disconnectCalcomAction, inviteCalcomAction } from "../calcom-actions";
import { CalcomAmbiguousBookings } from "./calcom-ambiguous-bookings";
import {
  idleCalcomDisconnectState,
  idleCalcomInviteState,
} from "../calcom-view";

type Loaded = Extract<CalcomConnectionList, { outcome: "loaded" }>;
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

/** One status per hiring manager: a live connection wins over its link. */
export function calcomStatus(manager: CalcomHiringManager): StatusKey {
  const connection = manager.connection;
  if (connection !== null) {
    if (connection.status === "connected") return "connected";
    if (connection.status === "revoked") return "revoked";
    if (connection.status === "degraded") return "attention";
    if (connection.workOperation === "setup") return "connecting";
    if (connection.status === "disconnected") return "disconnected";
  }
  switch (manager.invitation?.status) {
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
  const t = useTranslations("Product.Company.calcom");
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

function HiringManagerRow({
  companyId,
  manager,
}: Readonly<{ companyId: string; manager: CalcomHiringManager }>) {
  const t = useTranslations("Product.Company.calcom");
  const format = useFormatter();
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [invite, inviteAction, inviting] = useActionState(
    async (...args: Parameters<typeof inviteCalcomAction>) => {
      const result = await inviteCalcomAction(...args);
      setIdempotencyKey(crypto.randomUUID());
      return result;
    },
    idleCalcomInviteState,
  );
  const [disconnect, disconnectAction, disconnecting] = useActionState(
    disconnectCalcomAction,
    idleCalcomDisconnectState,
  );
  const status = calcomStatus(manager);
  const error =
    invite.status === "error"
      ? invite.code
      : disconnect.status === "error"
        ? disconnect.code
        : null;
  return (
    <li
      className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
      data-calcom-manager={manager.email}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium break-all">{manager.email}</span>
          {manager.roleTitles.length > 0 ? (
            <span className="type-caption text-muted-foreground">
              {t("roles", { titles: manager.roleTitles.join(", ") })}
            </span>
          ) : null}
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
      {manager.connection?.emailMismatch === true ? (
        <Alert>
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{t("emailMismatch")}</AlertDescription>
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
        ) : status !== "connecting" && manager.roleTitles.length > 0 ? (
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

export function CompanyCalcomCard({
  view,
  ambiguous = [],
}: Readonly<{ view: Loaded; ambiguous?: readonly CalcomAmbiguousBooking[] }>) {
  const t = useTranslations("Product.Company.calcom");
  return (
    <Card data-calcom-card="" id="booking-sync">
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
        <CalcomAmbiguousBookings bookings={ambiguous} />
      </CardContent>
    </Card>
  );
}

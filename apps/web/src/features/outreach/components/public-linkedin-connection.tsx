"use client";
import { useActionState, useId } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2Icon, ShieldCheckIcon, UserRoundIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ProvenaMark } from "@/components/product/provena-mark";
import { DocumentTitle } from "@/components/document-title";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { requestPublicLinkedInAction } from "../public-linkedin-actions";
import {
  idlePublicLinkedInActionState,
  type PublicLinkedInData,
} from "../client-linkedin-view";
export function PublicLinkedInConnection({
  token,
  data,
}: {
  token: string;
  data: PublicLinkedInData;
}) {
  const t = useTranslations("Product.Outreach.linkedinConnection");
  const [state, action, pending] = useActionState(
    requestPublicLinkedInAction,
    idlePublicLinkedInActionState,
  );
  const id = useId();
  if (data.status !== "ready")
    return (
      <ConnectionFrame title={t("title")} brand={t("brand")}>
        <Alert>
          <AlertTitle>{t("unavailableTitle")}</AlertTitle>
          <AlertDescription>{t("unavailable")}</AlertDescription>
        </Alert>
      </ConnectionFrame>
    );
  const view = state.status === "pending" ? state.view : data.view;
  const status =
    state.status === "pending" ? state.connectionStatus : view.status;
  const credentials = view.canConnect;
  const needsPin = status === "awaiting_pin";
  const polling = [
    "connecting",
    "verifying",
    "unknown",
    "connected",
    "disconnected",
    "restricted",
    "rejected",
  ].includes(status);
  // A connected account needs nothing more from the hiring manager.
  const showForm =
    credentials || needsPin || (polling && status !== "connected");
  const operation = credentials ? "connect" : needsPin ? "pin" : "poll";
  const buttonLabel = pending
    ? t("working")
    : credentials
      ? t("connect")
      : needsPin
        ? t("submitPin")
        : t("refresh");
  const connected = status === "connected";
  return (
    <ConnectionFrame
      title={t("title")}
      brand={t("brand")}
      description={t("context", {
        role: view.roleTitle,
        company: view.companyName,
      })}
      footer={t("footer")}
    >
      <div className="flex min-w-0 items-center gap-3 rounded-xl border bg-muted/40 p-4">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card text-card-foreground">
          <UserRoundIcon className="size-4" aria-hidden="true" />
        </div>
        <dl className="min-w-0">
          <dt className="type-label text-muted-foreground">{t("profile")}</dt>
          <dd className="type-section-title font-semibold break-all">
            {displayProfile(view.expectedProfileUrl)}
          </dd>
        </dl>
      </div>
      {connected ? (
        <Alert role="status">
          <CheckCircle2Icon aria-hidden="true" />
          <AlertTitle>{t("status.connected")}</AlertTitle>
          <AlertDescription>{t("connectedHint")}</AlertDescription>
        </Alert>
      ) : status === "pending" ? null : (
        <p role="status" className="type-body">
          {t(`status.${status}`)}
        </p>
      )}
      {showForm && (
        <form action={action} className="flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="operation" value={operation} />
          <input type="hidden" name="attemptId" value={view.attemptId ?? ""} />
          <input
            type="hidden"
            name="lockVersion"
            value={String(view.lockVersion)}
          />
          {credentials && (
            <>
              <Label htmlFor={`${id}-email`}>{t("username")}</Label>
              <Input
                id={`${id}-email`}
                name="username"
                type="email"
                autoComplete="username"
                required
                disabled={pending}
              />
              <Label htmlFor={`${id}-password`}>{t("password")}</Label>
              <Input
                id={`${id}-password`}
                name="password"
                type="password"
                autoComplete="current-password"
                required
                disabled={pending}
              />
              <p className="type-caption text-muted-foreground">
                {t("forgotPassword")}{" "}
                <a
                  href="https://www.linkedin.com/checkpoint/rp/request-password-reset"
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
                >
                  {t("openLinkedIn")}
                </a>
              </p>
            </>
          )}
          {needsPin && (
            <>
              <Label htmlFor={`${id}-pin`}>{t("pin")}</Label>
              <Input
                id={`${id}-pin`}
                name="pin"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                disabled={pending}
              />
            </>
          )}
          <Button type="submit" disabled={pending}>
            {buttonLabel}
          </Button>
        </form>
      )}
      {view.canSubmitPin && !needsPin && (
        <form
          action={action}
          className="flex flex-col gap-3 rounded-lg border p-3"
        >
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="operation" value="pin" />
          <input type="hidden" name="attemptId" value={view.attemptId ?? ""} />
          <input
            type="hidden"
            name="lockVersion"
            value={String(view.lockVersion)}
          />
          <p className="text-sm">{t("optionalPin")}</p>
          <Label htmlFor={`${id}-optional-pin`}>{t("pin")}</Label>
          <Input
            id={`${id}-optional-pin`}
            name="pin"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            disabled={pending}
          />
          <Button type="submit" disabled={pending}>
            {t("submitPin")}
          </Button>
        </form>
      )}
      {state.status === "pending" && state.notice === "pin_not_pending" && (
        <p role="alert" className="text-sm">
          {t("pinNotPending")}
        </p>
      )}
      {view.canReconnect && (
        <form action={action}>
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="operation" value="reconnect" />
          <input type="hidden" name="attemptId" value={view.attemptId ?? ""} />
          <input
            type="hidden"
            name="lockVersion"
            value={String(view.lockVersion)}
          />
          <Button type="submit" disabled={pending}>
            {t("reconnect")}
          </Button>
        </form>
      )}
      {state.status === "unavailable" && (
        <p role="alert" className="text-sm text-destructive">
          {t("requestUnavailable")}
        </p>
      )}
      <section
        aria-labelledby={`${id}-privacy`}
        className="flex flex-col gap-2 border-t pt-5"
      >
        <h2
          id={`${id}-privacy`}
          className="flex items-center gap-2 type-label font-semibold"
        >
          <ShieldCheckIcon
            className="size-4 text-muted-foreground"
            aria-hidden="true"
          />
          {t("privacyTitle")}
        </h2>
        <p className="type-caption text-muted-foreground">{t("privacy")}</p>
        <p className="type-caption text-muted-foreground">{t("noSend")}</p>
      </section>
    </ConnectionFrame>
  );
}

/** linkedin.com/in/name, without the scheme, www or trailing slash. */
function displayProfile(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/u, "").replace(/\/$/u, "");
}

function ConnectionFrame({
  title,
  brand,
  description,
  footer,
  children,
}: Readonly<{
  title: string;
  brand: string;
  description?: string;
  footer?: string;
  children: ReactNode;
}>) {
  return (
    <main className="min-h-svh bg-background px-4 py-8 text-foreground sm:py-12">
      <DocumentTitle>{title}</DocumentTitle>
      <div className="mx-auto flex w-full max-w-md flex-col gap-7">
        <header className="flex items-center gap-2.5">
          <ProvenaMark className="size-8" priority />
          <span className="font-display type-brand-title font-normal tracking-tight">
            {brand}
          </span>
        </header>
        <Card className="gap-6 rounded-2xl py-6 shadow-sm sm:py-8">
          <CardHeader className="gap-2 px-5 sm:px-8">
            <CardTitle>
              <h1 className="font-display type-display-title font-normal tracking-tight">
                {title}
              </h1>
            </CardTitle>
            {description === undefined ? null : (
              <CardDescription className="text-pretty">
                {description}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-5 px-5 sm:px-8">
            {children}
          </CardContent>
          {footer === undefined ? null : (
            <CardFooter className="justify-center px-5 py-4 sm:px-8">
              <p className="text-center type-caption text-muted-foreground">
                {footer}
              </p>
            </CardFooter>
          )}
        </Card>
      </div>
    </main>
  );
}

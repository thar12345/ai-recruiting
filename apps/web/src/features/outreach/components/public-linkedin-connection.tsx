"use client";
import { useActionState, useId } from "react";
import { useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
      <main className="mx-auto w-full max-w-xl p-4">
        <Alert>
          <AlertDescription>{t("unavailable")}</AlertDescription>
        </Alert>
      </main>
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
  const showForm = credentials || needsPin || polling;
  const operation = credentials ? "connect" : needsPin ? "pin" : "poll";
  const buttonLabel = pending
    ? t("working")
    : credentials
      ? t("connect")
      : needsPin
        ? t("submitPin")
        : t("refresh");
  return (
    <main className="mx-auto w-full max-w-xl p-4">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>{t("title")}</h1>
          </CardTitle>
          <CardDescription>
            {t("context", { role: view.roleTitle, company: view.companyName })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div>
            <p className="text-sm font-medium">{t("profile")}</p>
            <p className="text-sm break-all">{view.expectedProfileUrl}</p>
          </div>
          <p role="status" className="text-sm">
            {t(`status.${status}`)}
          </p>
          {showForm && (
            <form action={action} className="flex flex-col gap-3">
              <input type="hidden" name="token" value={token} />
              <input type="hidden" name="operation" value={operation} />
              <input
                type="hidden"
                name="attemptId"
                value={view.attemptId ?? ""}
              />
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
                  <p className="text-sm text-muted-foreground">
                    {t("forgotPassword")}
                  </p>
                  <a
                    href="https://www.linkedin.com/uas/login"
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                    className={buttonVariants({ variant: "link" })}
                  >
                    {t("openLinkedIn")}
                  </a>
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
              <input
                type="hidden"
                name="attemptId"
                value={view.attemptId ?? ""}
              />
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
              <input
                type="hidden"
                name="attemptId"
                value={view.attemptId ?? ""}
              />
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
          <p className="text-sm text-muted-foreground">{t("privacy")}</p>
          <p className="text-sm text-muted-foreground">{t("noSend")}</p>
        </CardContent>
      </Card>
    </main>
  );
}

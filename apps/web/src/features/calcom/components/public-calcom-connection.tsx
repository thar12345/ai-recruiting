"use client";

import { useActionState, useEffect, useId } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  CalendarCheckIcon,
  CheckCircle2Icon,
  ShieldCheckIcon,
} from "lucide-react";

import { DocumentTitle } from "@/components/document-title";
import { ProvenaMark } from "@/components/product/provena-mark";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Separator } from "@/components/ui/separator";

import {
  idlePublicCalcomState,
  type PublicCalcomInvitationData,
} from "../calcom-view";
import {
  disconnectCalcomPublicAction,
  startCalcomOAuthAction,
  submitCalcomApiKeyAction,
} from "../public-calcom-actions";

export function PublicCalcomConnection({
  data,
  token,
}: Readonly<{ data: PublicCalcomInvitationData; token: string }>) {
  const t = useTranslations("Product.CalcomConnection");
  const format = useFormatter();
  const router = useRouter();
  const keyId = useId();
  const keyHelpId = useId();
  const [keyState, submitKey, submittingKey] = useActionState(
    submitCalcomApiKeyAction,
    idlePublicCalcomState,
  );
  const [oauthState, startOAuth, startingOAuth] = useActionState(
    startCalcomOAuthAction,
    idlePublicCalcomState,
  );
  const [disconnectState, disconnect, disconnecting] = useActionState(
    disconnectCalcomPublicAction,
    idlePublicCalcomState,
  );
  const view = data.status === "ready" ? data.view : null;
  const connecting =
    view?.status === "connecting" ||
    (keyState.status === "pending" && view?.status !== "connected");
  useEffect(() => {
    if (!connecting) return;
    // Reads stored state only; the worker owns every cal.com call.
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [connecting, router]);
  const disconnected =
    view?.status === "disconnected" ||
    disconnectState.status === "disconnected";
  const oauthOffered = data.status === "ready" && data.oauthAvailable;
  const keyButtonVariant: "outline" | "default" = oauthOffered
    ? "outline"
    : "default";
  const requestFailed =
    oauthState.status === "error" ||
    disconnectState.status === "error" ||
    (keyState.status === "error" && keyState.code === "unavailable");

  return (
    <main className="min-h-svh bg-background px-4 py-8 text-foreground sm:py-12">
      <DocumentTitle>{t("title")}</DocumentTitle>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-7">
        <header className="flex items-center gap-2.5">
          <ProvenaMark className="size-8" priority />
          <span className="font-display type-brand-title font-normal tracking-tight">
            {t("brand")}
          </span>
        </header>
        <Card className="gap-6 rounded-2xl py-6 shadow-sm sm:py-8">
          <CardHeader className="gap-3 px-5 sm:px-8">
            <p className="type-label font-medium text-muted-foreground">
              {t("eyebrow")}
            </p>
            <CardTitle>
              <h1 className="font-display type-display-title font-normal tracking-tight">
                {t("title")}
              </h1>
            </CardTitle>
            <CardDescription className="text-pretty">
              {t("description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-6 px-5 sm:px-8">
            {view === null ? (
              <Alert data-calcom-connection="unavailable">
                <AlertTitle>{t("unavailableTitle")}</AlertTitle>
                <AlertDescription>
                  {t("unavailableDescription")}
                </AlertDescription>
              </Alert>
            ) : (
              <>
                <div className="flex min-w-0 gap-3 rounded-xl border bg-muted/40 p-4">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card text-card-foreground">
                    <CalendarCheckIcon className="size-4" aria-hidden="true" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <p className="type-label text-muted-foreground">
                      {t("invitedFor", { company: view.companyName })}
                    </p>
                    <dl>
                      <dt className="sr-only">{t("email")}</dt>
                      <dd className="type-section-title font-semibold break-all">
                        {view.email}
                      </dd>
                    </dl>
                    <p className="type-caption text-muted-foreground">
                      {t("expires", {
                        date: format.dateTime(new Date(view.expiresAt), {
                          dateStyle: "medium",
                        }),
                      })}
                    </p>
                  </div>
                </div>

                {requestFailed ? (
                  <Alert variant="destructive" role="alert">
                    <AlertDescription>{t("requestFailed")}</AlertDescription>
                  </Alert>
                ) : null}

                {disconnected ? (
                  <Alert data-calcom-connection="disconnected">
                    <AlertTitle>{t("disconnectedTitle")}</AlertTitle>
                    <AlertDescription>
                      {t("disconnectedDescription")}
                    </AlertDescription>
                  </Alert>
                ) : view.status === "connected" ? (
                  <div
                    className="flex flex-col gap-4"
                    data-calcom-connection="connected"
                  >
                    <Alert>
                      <CheckCircle2Icon aria-hidden="true" />
                      <AlertTitle>{t("completeTitle")}</AlertTitle>
                      <AlertDescription>
                        {t("completeDescription")}
                      </AlertDescription>
                    </Alert>
                    <p className="text-sm text-muted-foreground">
                      {t("revokeHelp")}
                    </p>
                    <form action={disconnect}>
                      <input type="hidden" name="token" value={token} />
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={disconnecting}
                      >
                        {disconnecting ? t("disconnecting") : t("disconnect")}
                      </Button>
                    </form>
                  </div>
                ) : connecting ? (
                  <div role="status" data-calcom-connection="connecting">
                    <Alert>
                      <AlertTitle>{t("pendingTitle")}</AlertTitle>
                      <AlertDescription>
                        {t("pendingDescription")}
                      </AlertDescription>
                    </Alert>
                  </div>
                ) : (
                  <div
                    className="flex flex-col gap-5"
                    data-calcom-connection="ready"
                  >
                    {view.status === "failed" ? (
                      <Alert variant="destructive" role="alert">
                        <AlertTitle>{t("failedTitle")}</AlertTitle>
                        <AlertDescription>
                          {t("failedDescription")}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    {oauthOffered ? (
                      <>
                        <form action={startOAuth}>
                          <input type="hidden" name="token" value={token} />
                          <Button
                            type="submit"
                            className="w-full"
                            disabled={startingOAuth}
                          >
                            {t("connectOAuth")}
                          </Button>
                        </form>
                        <Separator />
                        <p className="type-label text-muted-foreground">
                          {t("orApiKey")}
                        </p>
                      </>
                    ) : null}
                    <form action={submitKey} className="flex flex-col gap-3">
                      <input type="hidden" name="token" value={token} />
                      <Label htmlFor={keyId}>{t("apiKeyLabel")}</Label>
                      <Input
                        id={keyId}
                        name="apiKey"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        required
                        aria-describedby={keyHelpId}
                        aria-invalid={
                          keyState.status === "error" &&
                          keyState.code === "invalid_key"
                        }
                      />
                      <p
                        id={keyHelpId}
                        className="text-sm text-muted-foreground"
                      >
                        {keyState.status === "error" &&
                        keyState.code === "invalid_key"
                          ? t("apiKeyInvalid")
                          : t("apiKeyHelp")}
                      </p>
                      <Button
                        type="submit"
                        variant={keyButtonVariant}
                        disabled={submittingKey}
                      >
                        {submittingKey ? t("submitting") : t("submitApiKey")}
                      </Button>
                    </form>
                  </div>
                )}

                <section
                  aria-labelledby={`${keyId}-privacy`}
                  className="flex flex-col gap-2 rounded-xl border p-4"
                >
                  <h2
                    id={`${keyId}-privacy`}
                    className="flex items-center gap-2 type-section-title font-semibold"
                  >
                    <ShieldCheckIcon className="size-4" aria-hidden="true" />
                    {t("privacyTitle")}
                  </h2>
                  <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
                    <li>{t("privacyRead")}</li>
                    <li>{t("privacyKeep")}</li>
                    <li>{t("privacyWebhook")}</li>
                    <li>{t("noLogin")}</li>
                  </ul>
                </section>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

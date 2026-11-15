"use client";

import { useActionState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { CheckCircle2Icon, MailIcon, ShieldCheckIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DocumentTitle } from "@/components/document-title";
import type {
  PublicMailboxConnectionState,
  PublicMailboxInvitationData,
} from "../client-mailbox-view";
import { requestPublicMailboxConnectionAction } from "../public-mailbox-actions";

const initial: PublicMailboxConnectionState = { status: "idle" };

export function PublicMailboxConnection({
  data,
  token,
  kind,
}: Readonly<{
  data: PublicMailboxInvitationData;
  token: string;
  kind: "connect" | "admin";
}>) {
  const t = useTranslations("Product.MailboxConnection");
  const format = useFormatter();
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  const [state, action, pending] = useActionState(
    requestPublicMailboxConnectionAction,
    initial,
  );
  const view = data.status === "ready" ? data.view : null;
  const connecting =
    kind === "connect" &&
    (view?.status === "connecting" || state.status === "pending");
  const settled =
    view !== null &&
    ["connected", "failed", "uncertain", "revoked", "expired"].includes(
      view.status,
    );
  useEffect(() => {
    if (!connecting || settled) return;
    // This refresh only reads persisted state. Provider status consumption has
    // one durable worker owner and never runs from a browser timer.
    const timer = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [connecting, settled, router]);
  const unavailable = view === null || view.status === "revoked";
  const submitVariant = connecting ? "outline" : "default";
  const title = kind === "admin" ? t("adminTitle") : t("title");
  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground sm:py-16">
      <DocumentTitle>{title}</DocumentTitle>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
        <p className="type-label text-muted-foreground">{t("brand")}</p>
        <Card>
          <CardHeader>
            <CardTitle>
              <h1 className="type-page-title">{title}</h1>
            </CardTitle>
            <CardDescription>
              {kind === "admin" ? t("adminDescription") : t("description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-5">
            {unavailable ? (
              <>
                <Alert>
                  <AlertTitle>{t("unavailableTitle")}</AlertTitle>
                  <AlertDescription>
                    {t("unavailableDescription")}
                  </AlertDescription>
                </Alert>
                <Button
                  variant="outline"
                  disabled={refreshing}
                  onClick={() => refresh(() => router.refresh())}
                >
                  {refreshing ? t("checking") : t("retry")}
                </Button>
              </>
            ) : view !== null ? (
              <>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="type-body text-muted-foreground">
                    {view.roleTitle === null
                      ? t("invitedForCompany", { company: view.companyName })
                      : t("invitedFor", {
                          company: view.companyName,
                          role: view.roleTitle,
                        })}
                  </p>
                  <dl>
                    <dt className="type-label">{t("email")}</dt>
                    <dd className="type-body font-medium break-all">
                      {view.email}
                    </dd>
                  </dl>
                  <p className="type-caption text-muted-foreground">
                    {t("expires", {
                      date: format.dateTime(
                        new Date(view.expiresAt),
                        "shortDate",
                      ),
                    })}
                  </p>
                </div>
                {kind === "admin" ? (
                  <>
                    <h2 className="type-section-title">
                      {t("adminStepsTitle")}
                    </h2>
                    <ol className="list-decimal space-y-3 pl-5 type-body">
                      <li>{t("adminStepOne")}</li>
                      <li>{t("adminStepTwo")}</li>
                      <li>{t("adminStepThree")}</li>
                    </ol>
                    <a
                      href="https://admin.google.com/ac/owl/list"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({ variant: "outline" })}
                    >
                      {t("adminGoogleLink")}
                    </a>
                    <p className="type-caption text-muted-foreground">
                      {t("adminWarning")}
                    </p>
                  </>
                ) : view.remediationRequired ? (
                  <Alert variant="warning">
                    <AlertTitle>{t("remediationTitle")}</AlertTitle>
                    <AlertDescription>
                      {t("remediationDescription")}
                    </AlertDescription>
                  </Alert>
                ) : view.status === "connected" ? (
                  <Alert variant="success" role="status">
                    <CheckCircle2Icon aria-hidden="true" />
                    <AlertTitle>{t("completeTitle")}</AlertTitle>
                    <AlertDescription>
                      {t("completeDescription")}
                    </AlertDescription>
                  </Alert>
                ) : view.status === "failed" ||
                  view.status === "uncertain" ||
                  view.status === "expired" ? (
                  <>
                    <Alert variant="warning">
                      <AlertTitle>{t("failedTitle")}</AlertTitle>
                      <AlertDescription>
                        {t("failedDescription")}
                      </AlertDescription>
                    </Alert>
                    <form action={action}>
                      <input type="hidden" name="token" value={token} />
                      <Button type="submit" disabled={pending}>
                        {pending ? t("starting") : t("connectAgain")}
                      </Button>
                    </form>
                    {state.status === "unavailable" ? (
                      <Alert variant="destructive">
                        <AlertDescription>
                          {t("requestFailed")}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                  </>
                ) : (
                  <>
                    <p className="type-body">{t("noLogin")}</p>
                    <Alert variant="info" role="note">
                      <ShieldCheckIcon aria-hidden="true" />
                      <AlertTitle>{t("privacyTitle")}</AlertTitle>
                      <AlertDescription>
                        <p>{t("privacyDescription")}</p>
                        <p>{t("unibox")}</p>
                      </AlertDescription>
                    </Alert>
                    <p className="type-body">{t("noSending")}</p>
                    <p className="type-caption text-muted-foreground">
                      {t("limit")}
                    </p>
                    {view.authorizationUrl !== null ? (
                      <a
                        href={view.authorizationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonVariants()}
                      >
                        <MailIcon aria-hidden="true" data-icon="inline-start" />
                        {t("connect")}
                      </a>
                    ) : connecting ? (
                      <div role="status" className="flex flex-col gap-1">
                        <p className="type-label">{t("pendingTitle")}</p>
                        <p className="type-body text-muted-foreground">
                          {t("pendingDescription")}
                        </p>
                      </div>
                    ) : null}
                    <form action={action}>
                      <input type="hidden" name="token" value={token} />
                      <Button
                        type="submit"
                        className="w-full"
                        variant={submitVariant}
                        disabled={pending}
                      >
                        {pending
                          ? connecting
                            ? t("checking")
                            : t("starting")
                          : connecting
                            ? t("check")
                            : t("connect")}
                      </Button>
                    </form>
                    {state.status === "unavailable" ? (
                      <Alert variant="destructive">
                        <AlertDescription>
                          {t("requestFailed")}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    <div className="flex flex-col gap-1">
                      <h2 className="type-label">{t("helpTitle")}</h2>
                      <p className="type-caption text-muted-foreground">
                        {t("helpDescription")}
                      </p>
                    </div>
                  </>
                )}
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

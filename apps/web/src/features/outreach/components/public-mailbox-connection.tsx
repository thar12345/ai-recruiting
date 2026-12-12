"use client";

import { useActionState, useEffect, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CircleHelpIcon,
  LoaderCircleIcon,
  MailIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { ProvenaMark } from "@/components/product/provena-mark";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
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
const connectionSteps = ["signIn", "review", "done"] as const;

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
  const title = kind === "admin" ? t("adminTitle") : t("title");
  const submitVariant =
    connecting || view?.authorizationUrl != null ? "ghost" : "outline";
  return (
    <main className="min-h-svh bg-background px-4 py-8 text-foreground sm:py-12">
      <DocumentTitle>{title}</DocumentTitle>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-7">
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ProvenaMark className="size-8" priority />
            <span className="font-display type-brand-title font-normal tracking-tight">
              {t("brand")}
            </span>
          </div>
          <span className="type-label text-muted-foreground">
            {t("workspace")}
          </span>
        </header>
        <Card className="gap-6 rounded-2xl py-6 shadow-sm sm:py-8">
          <CardHeader className="gap-3 px-5 sm:px-8">
            <p className="type-label font-medium text-muted-foreground">
              {kind === "admin" ? t("adminEyebrow") : t("eyebrow")}
            </p>
            <CardTitle>
              <h1 className="font-display type-display-title font-normal tracking-tight">
                {title}
              </h1>
            </CardTitle>
            <CardDescription className="text-pretty">
              {kind === "admin" ? t("adminDescription") : t("description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-6 px-5 sm:px-8">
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
                <div className="flex min-w-0 gap-3 rounded-xl border bg-muted/40 p-4">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card text-card-foreground">
                    <MailIcon className="size-4" aria-hidden="true" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <p className="type-label text-muted-foreground">
                      {view.roleTitle === null
                        ? t("invitedForCompany", { company: view.companyName })
                        : t("invitedFor", {
                            company: view.companyName,
                            role: view.roleTitle,
                          })}
                    </p>
                    <dl>
                      <dt className="sr-only">{t("email")}</dt>
                      <dd className="type-section-title font-semibold break-all">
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
                </div>
                {kind === "admin" ? (
                  <>
                    <h2 className="type-section-title">
                      {t("adminStepsTitle")}
                    </h2>
                    <ol className="list-decimal space-y-4 pl-5 type-body marker:font-semibold marker:text-muted-foreground">
                      <li>{t("adminStepOne")}</li>
                      <li>{t("adminStepTwo")}</li>
                      <li>{t("adminStepThree")}</li>
                    </ol>
                    <a
                      href="https://admin.google.com/ac/owl/list"
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({
                        variant: "outline",
                        className:
                          "h-auto min-h-11 py-3 whitespace-normal motion-reduce:transition-none",
                      })}
                    >
                      {t("adminGoogleLink")}
                      <ArrowUpRightIcon aria-hidden="true" />
                    </a>
                    <p className="type-caption text-muted-foreground">
                      {t("adminWarning")}
                    </p>
                  </>
                ) : view.remediationRequired ? (
                  <Alert variant="warning" className="gap-y-2 rounded-xl p-4">
                    <CircleHelpIcon aria-hidden="true" />
                    <AlertTitle>{t("remediationTitle")}</AlertTitle>
                    <AlertDescription>
                      {t("remediationDescription")}
                    </AlertDescription>
                  </Alert>
                ) : view.status === "connected" ? (
                  <Alert
                    variant="success"
                    role="status"
                    className="gap-y-2 rounded-xl p-5"
                  >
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
                    <Alert variant="warning" className="gap-y-2 rounded-xl p-4">
                      <CircleHelpIcon aria-hidden="true" />
                      <AlertTitle>{t("failedTitle")}</AlertTitle>
                      <AlertDescription>
                        {t("failedDescription")}
                      </AlertDescription>
                    </Alert>
                    <form action={action}>
                      <input type="hidden" name="token" value={token} />
                      <Button
                        type="submit"
                        disabled={pending}
                        className="min-h-11 w-full motion-reduce:transition-none"
                      >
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
                    <ol
                      className="grid gap-3 sm:grid-cols-3"
                      aria-label={t("stepsLabel")}
                    >
                      {connectionSteps.map((step, index) => (
                        <li
                          key={step}
                          className="flex items-center gap-2.5 sm:items-start"
                        >
                          <span
                            className="flex size-6 shrink-0 items-center justify-center rounded-full border type-label font-medium text-muted-foreground"
                            aria-hidden="true"
                          >
                            {format.number(index + 1)}
                          </span>
                          <span className="pt-0.5 type-label font-medium">
                            {t(`steps.${step}`)}
                          </span>
                        </li>
                      ))}
                    </ol>
                    <section
                      aria-labelledby="mailbox-permissions"
                      className="flex flex-col gap-3"
                    >
                      <h2
                        id="mailbox-permissions"
                        className="flex items-center gap-2 type-section-title font-semibold"
                      >
                        <ShieldCheckIcon
                          className="size-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                        {t("privacyTitle")}
                      </h2>
                      <p className="type-body text-muted-foreground">
                        {t("privacyDescription")}
                      </p>
                      <p className="type-body text-muted-foreground">
                        {t("unibox")}
                      </p>
                    </section>
                    <div className="flex flex-col gap-3 border-t pt-5">
                      <p className="type-body">{t("noSending")}</p>
                      <p className="type-caption text-muted-foreground">
                        {t("limit")}
                      </p>
                    </div>
                    <div className="flex flex-col gap-3">
                      {view.authorizationUrl !== null ? (
                        <>
                          <p role="status" className="type-body font-medium">
                            {t("readyTitle")}
                          </p>
                          <a
                            href={view.authorizationUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-describedby="mailbox-google-handoff"
                            className={buttonVariants({
                              variant: "outline",
                              className:
                                "min-h-12 w-full gap-3 motion-reduce:transition-none",
                            })}
                          >
                            <GoogleMark />
                            {t("connect")}
                          </a>
                          <p
                            id="mailbox-google-handoff"
                            className="text-center type-caption text-muted-foreground"
                          >
                            {t("googleHandoff")}
                          </p>
                        </>
                      ) : connecting ? (
                        <div
                          role="status"
                          className="flex items-start gap-3 rounded-xl bg-muted/50 p-4"
                        >
                          <LoaderCircleIcon
                            className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
                            aria-hidden="true"
                          />
                          <div className="flex flex-col gap-1">
                            <p className="type-label font-semibold">
                              {t("pendingTitle")}
                            </p>
                            <p className="type-body text-muted-foreground">
                              {t("pendingDescription")}
                            </p>
                          </div>
                        </div>
                      ) : null}
                      <form action={action}>
                        <input type="hidden" name="token" value={token} />
                        <Button
                          type="submit"
                          className="min-h-11 w-full gap-3 motion-reduce:transition-none"
                          variant={submitVariant}
                          disabled={pending}
                        >
                          {pending ? (
                            <LoaderCircleIcon
                              className="animate-spin motion-reduce:animate-none"
                              aria-hidden="true"
                            />
                          ) : !connecting && view.authorizationUrl === null ? (
                            <GoogleMark />
                          ) : null}
                          {pending
                            ? connecting
                              ? t("checking")
                              : t("starting")
                            : connecting || view.authorizationUrl !== null
                              ? t("check")
                              : t("connect")}
                        </Button>
                      </form>
                      <p className="text-center type-caption text-muted-foreground">
                        {t("noLogin")}
                      </p>
                    </div>
                    {state.status === "unavailable" ? (
                      <Alert variant="destructive">
                        <AlertDescription>
                          {t("requestFailed")}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    <div className="flex flex-col gap-2 border-t pt-5">
                      <h2 className="flex items-center gap-2 type-label font-semibold">
                        <CircleHelpIcon
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        {t("helpTitle")}
                      </h2>
                      <p className="type-caption text-muted-foreground">
                        {t("helpDescription")}
                      </p>
                    </div>
                  </>
                )}
              </>
            ) : null}
          </CardContent>
          <CardFooter className="justify-center px-5 py-4 sm:px-8">
            <p className="text-center type-caption text-muted-foreground">
              {t("footer")}
            </p>
          </CardFooter>
        </Card>
      </div>
    </main>
  );
}

function GoogleMark() {
  return (
    <Image
      src="/brand/google-g.png"
      alt=""
      width={200}
      height={204}
      className="h-4 w-auto"
      aria-hidden="true"
      unoptimized
    />
  );
}

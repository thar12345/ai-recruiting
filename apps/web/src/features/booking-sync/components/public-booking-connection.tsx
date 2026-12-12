"use client";

import { useActionState, useEffect, useId } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  CalendarCheckIcon,
  CheckCircle2Icon,
  InfoIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
} from "lucide-react";

import type { BookingProvider } from "@provena/contracts";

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
  bookingFailureReason,
  bookingProviderLabelKeys,
  idlePublicBookingState,
  type OfferedBookingProvider,
  type PublicBookingInvitationData,
  type PublicBookingState,
  type SignInRefusal,
} from "../booking-sync-view";
import {
  disconnectBookingPublicAction,
  startBookingOAuthAction,
  submitCalcomApiKeyAction,
} from "../public-booking-actions";

type NoteKey =
  | "calcom.privacyRead"
  | "calcom.privacyWebhook"
  | "calcom.revokeHelp"
  | "calendly.privacyRead"
  | "calendly.privacyWebhook"
  | "calendly.revokeHelp"
  | "google.privacyRead"
  | "google.privacyKeep"
  | "google.privacyNotify"
  | "google.disconnectHelp"
  | "google.revokeHelp";

type ProviderNotes = Readonly<{
  read: string;
  /** What is kept, when the shared line does not say it precisely enough. */
  keep: string | null;
  subscription: string;
  /** How to disconnect, said before the hiring manager connects. */
  disconnect: string | null;
  revoke: string;
}>;

/** Provider-specific notes; a provider without them shows only the shared ones. */
function providerNotes(
  t: (key: NoteKey) => string,
  provider: BookingProvider,
): ProviderNotes | null {
  switch (provider) {
    case "calcom":
      return {
        read: t("calcom.privacyRead"),
        keep: null,
        subscription: t("calcom.privacyWebhook"),
        disconnect: null,
        revoke: t("calcom.revokeHelp"),
      };
    case "calendly":
      return {
        read: t("calendly.privacyRead"),
        keep: null,
        subscription: t("calendly.privacyWebhook"),
        disconnect: null,
        revoke: t("calendly.revokeHelp"),
      };
    // Google's verification requires this disclosure before consent: what is
    // read, what is kept, who is told, the privacy policy and how to leave.
    case "google_calendar":
      return {
        read: t("google.privacyRead"),
        keep: t("google.privacyKeep"),
        subscription: t("google.privacyNotify"),
        disconnect: t("google.disconnectHelp"),
        revoke: t("google.revokeHelp"),
      };
    default:
      return null;
  }
}

/** How to set up Google Calendar so a candidate's booking reaches the
 * calendar Provena reads (primary calendar only). */
function GoogleCalendarGuidance() {
  const t = useTranslations("Product.BookingConnection.google");
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-xl border bg-muted/40 p-4"
      data-booking-guidance="google_calendar"
    >
      <h3
        id={headingId}
        className="flex items-center gap-2 type-label font-semibold"
      >
        <InfoIcon className="size-4" aria-hidden="true" />
        {t("guidanceTitle")}
      </h3>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
        <li>{t("guidancePrimary")}</li>
        <li>{t("guidanceInvitations")}</li>
      </ul>
    </section>
  );
}

function refusedProvider(
  state: PublicBookingState,
): Readonly<{ provider: BookingProvider | null }> | null {
  return state.status === "error" &&
    state.code === "already_connected_other_provider"
    ? { provider: state.liveProvider }
    : null;
}

function ProviderOptions({
  offer,
  reconnect,
  token,
  oauthAction,
  oauthPending,
  keyAction,
  keyPending,
  keyState,
}: Readonly<{
  offer: OfferedBookingProvider;
  /** This provider is already live for the hiring manager. */
  reconnect: boolean;
  token: string;
  oauthAction: (form: FormData) => void;
  oauthPending: boolean;
  keyAction: (form: FormData) => void;
  keyPending: boolean;
  keyState: PublicBookingState;
}>) {
  const t = useTranslations("Product.BookingConnection");
  const providers = useTranslations("Product.BookingSync.providers");
  const keyId = useId();
  const keyHelpId = useId();
  const headingId = useId();
  const name = providers(bookingProviderLabelKeys[offer.provider]);
  const keyInvalid =
    keyState.status === "error" && keyState.code === "invalid_key";
  const apiKey = offer.apiKey && offer.provider === "calcom";
  const keyButtonVariant: "outline" | "default" = offer.oauth
    ? "outline"
    : "default";
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-5"
      data-booking-provider={offer.provider}
    >
      <h2 id={headingId} className="type-section-title font-semibold">
        {name}
      </h2>
      {offer.provider === "google_calendar" ? <GoogleCalendarGuidance /> : null}
      {offer.oauth ? (
        <form action={oauthAction}>
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="provider" value={offer.provider} />
          <Button type="submit" className="w-full" disabled={oauthPending}>
            {reconnect
              ? t("reconnect", { provider: name })
              : t("connectOAuth", { provider: name })}
          </Button>
        </form>
      ) : null}
      {offer.oauth && apiKey ? (
        <>
          <Separator />
          <p className="type-label text-muted-foreground">
            {t("calcom.orApiKey")}
          </p>
        </>
      ) : null}
      {apiKey ? (
        <form action={keyAction} className="flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          <Label htmlFor={keyId}>{t("calcom.apiKeyLabel")}</Label>
          <Input
            id={keyId}
            name="apiKey"
            type="password"
            autoComplete="off"
            spellCheck={false}
            required
            aria-describedby={keyHelpId}
            aria-invalid={keyInvalid}
          />
          <p id={keyHelpId} className="text-sm text-muted-foreground">
            {keyInvalid ? t("calcom.apiKeyInvalid") : t("calcom.apiKeyHelp")}
          </p>
          <Button
            type="submit"
            variant={keyButtonVariant}
            disabled={keyPending}
          >
            {keyPending
              ? t("submitting")
              : reconnect
                ? t("calcom.reconnectApiKey")
                : t("calcom.submitApiKey")}
          </Button>
        </form>
      ) : null}
    </section>
  );
}

export function PublicBookingConnection({
  data,
  token,
  refusedForOtherProvider = false,
  signInRefusal = null,
}: Readonly<{
  data: PublicBookingInvitationData;
  token: string;
  /** The sign-in callback was refused because another provider is live. */
  refusedForOtherProvider?: boolean;
  /** The provider sent the hiring manager back with a refusal. */
  signInRefusal?: SignInRefusal | null;
}>) {
  const t = useTranslations("Product.BookingConnection");
  const providers = useTranslations("Product.BookingSync.providers");
  const format = useFormatter();
  const router = useRouter();
  const privacyId = useId();
  const [keyState, submitKey, submittingKey] = useActionState(
    submitCalcomApiKeyAction,
    idlePublicBookingState,
  );
  const [oauthState, startOAuth, startingOAuth] = useActionState(
    startBookingOAuthAction,
    idlePublicBookingState,
  );
  const [disconnectState, disconnect, disconnecting] = useActionState(
    disconnectBookingPublicAction,
    idlePublicBookingState,
  );
  const view = data.status === "ready" ? data.view : null;
  const offers = data.status === "ready" ? data.providers : [];
  const abandonedProvider =
    data.status === "ready" ? data.oauthAbandonedProvider : null;
  const connecting =
    view?.status === "connecting" ||
    (keyState.status === "pending" && view?.status !== "connected");
  useEffect(() => {
    if (!connecting) return;
    // Reads stored state only; the worker owns every provider call.
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [connecting, router]);
  // Disconnecting revokes the link, so once the page refreshes the link no
  // longer reads and the action's own result names the provider.
  const disconnectedJustNow =
    disconnectState.status === "disconnected" ? disconnectState : null;
  const disconnected =
    view?.status === "disconnected" || disconnectedJustNow !== null;
  const requestFailed =
    (oauthState.status === "error" && oauthState.code === "unavailable") ||
    disconnectState.status === "error" ||
    (keyState.status === "error" && keyState.code === "unavailable");

  const liveProvider = view?.liveProvider ?? null;
  // A live connection refuses setup with any other provider, so only the live
  // provider is offered, to reconnect it.
  const openOffers = offers.filter(
    (offer) => liveProvider === null || liveProvider === offer.provider,
  );
  const refusal = refusedProvider(oauthState) ?? refusedProvider(keyState);
  // A refusal from the server is the backstop for a provider that went live
  // after this page loaded, such as in another tab.
  const heldBy: Readonly<{ provider: BookingProvider | null }> | null =
    refusal !== null
      ? { provider: refusal.provider ?? liveProvider }
      : liveProvider !== null && refusedForOtherProvider
        ? { provider: liveProvider }
        : null;
  const liveNote: BookingProvider | null =
    heldBy === null ? liveProvider : null;

  // A refusal the hiring manager just caused is announced; one known up
  // front is read with the page.
  const refusalRole: "alert" | undefined =
    refusal !== null ? "alert" : undefined;
  const shownProvider: BookingProvider | null =
    view?.provider ??
    disconnectedJustNow?.provider ??
    (keyState.status === "pending"
      ? "calcom"
      : offers.length === 1
        ? (offers[0]?.provider ?? null)
        : null);
  const providerName =
    shownProvider === null
      ? t("anyProvider")
      : providers(bookingProviderLabelKeys[shownProvider]);
  // Every provider still on offer is noted, so a link whose last setup
  // failed on one provider still discloses another before its consent.
  const notedProviders = [
    ...new Set([
      ...(view?.provider != null ? [view.provider] : []),
      ...openOffers.map((offer) => offer.provider),
    ]),
  ];
  const notes = notedProviders.flatMap((provider) => {
    const note = providerNotes(t, provider);
    return note === null ? [] : [{ provider, ...note }];
  });
  const sharedKeep =
    notes.length === 0 || notes.some((note) => note.keep === null);
  const failure =
    view?.status === "failed" ? bookingFailureReason(view.errorCode) : null;
  // Google can stop on its own error page when a Workspace admin blocks the
  // app, so a sign-in that never came back is the only sign of it.
  const googleOffered = openOffers.some(
    (offer) => offer.provider === "google_calendar" && offer.oauth,
  );
  const adminBlocked =
    googleOffered &&
    (signInRefusal === "admin_blocked" ||
      (signInRefusal === null && abandonedProvider === "google_calendar"));

  const privacy = (
    <section
      aria-labelledby={privacyId}
      className="flex flex-col gap-2 rounded-xl border p-4"
      data-booking-privacy=""
    >
      <h2
        id={privacyId}
        className="flex items-center gap-2 type-section-title font-semibold"
      >
        <ShieldCheckIcon className="size-4" aria-hidden="true" />
        {t("privacyTitle")}
      </h2>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
        {notes.length > 1 ? (
          // Each tool reads something different, so with a choice on offer
          // each one's lines are grouped under its name.
          notes.map((note) => (
            <li
              key={note.provider}
              data-booking-privacy-provider={note.provider}
            >
              <span className="font-medium text-foreground">
                {t("privacyFor", {
                  provider: providers(bookingProviderLabelKeys[note.provider]),
                })}
              </span>
              <ul className="mt-1 flex list-[circle] flex-col gap-1 pl-5">
                <li>{note.read}</li>
                <li>{note.keep ?? t("privacyKeep")}</li>
                <li>{note.subscription}</li>
                {view?.status === "connected" ||
                note.disconnect === null ? null : (
                  <li>{note.disconnect}</li>
                )}
              </ul>
            </li>
          ))
        ) : (
          <>
            {notes.map((note) => (
              <li key={note.read}>{note.read}</li>
            ))}
            {notes.map((note) =>
              note.keep === null ? null : <li key={note.keep}>{note.keep}</li>,
            )}
            {sharedKeep ? <li>{t("privacyKeep")}</li> : null}
            {notes.map((note) => (
              <li key={note.subscription}>{note.subscription}</li>
            ))}
            {view?.status === "connected"
              ? null
              : notes.map((note) =>
                  note.disconnect === null ? null : (
                    <li key={note.disconnect}>{note.disconnect}</li>
                  ),
                )}
          </>
        )}
        <li>{t("noLogin")}</li>
        {notedProviders.includes("google_calendar") ? (
          <li>
            {t.rich("privacyPolicy", {
              link: (chunks) => (
                <a
                  href="/privacy"
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  {chunks}
                </a>
              ),
            })}
          </li>
        ) : null}
      </ul>
    </section>
  );
  const disconnectedNotice = (
    <Alert data-booking-connection="disconnected">
      <AlertTitle>
        {t("disconnectedTitle", { provider: providerName })}
      </AlertTitle>
      <AlertDescription>{t("disconnectedDescription")}</AlertDescription>
    </Alert>
  );
  // Before connecting, the disclosure sits above every sign-in button.
  const ready =
    !disconnected &&
    view?.status !== "connected" &&
    !connecting &&
    view !== null;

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
            {view === null && disconnectedJustNow !== null ? (
              disconnectedNotice
            ) : view === null ? (
              <Alert data-booking-connection="unavailable">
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
                  disconnectedNotice
                ) : view.status === "connected" ? (
                  <div
                    className="flex flex-col gap-4"
                    data-booking-connection="connected"
                  >
                    <Alert>
                      <CheckCircle2Icon aria-hidden="true" />
                      <AlertTitle>
                        {t("completeTitle", { provider: providerName })}
                      </AlertTitle>
                      <AlertDescription>
                        {t("completeDescription")}
                      </AlertDescription>
                    </Alert>
                    {notes.map((note) => (
                      <p
                        key={note.revoke}
                        className="text-sm text-muted-foreground"
                      >
                        {note.revoke}
                      </p>
                    ))}
                    <form action={disconnect}>
                      <input type="hidden" name="token" value={token} />
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={disconnecting}
                      >
                        {disconnecting
                          ? t("disconnecting")
                          : t("disconnect", { provider: providerName })}
                      </Button>
                    </form>
                  </div>
                ) : connecting ? (
                  <div role="status" data-booking-connection="connecting">
                    <Alert>
                      <AlertTitle>
                        {t("pendingTitle", { provider: providerName })}
                      </AlertTitle>
                      <AlertDescription>
                        {t("pendingDescription")}
                      </AlertDescription>
                    </Alert>
                  </div>
                ) : (
                  <div
                    className="flex flex-col gap-5"
                    data-booking-connection="ready"
                  >
                    {heldBy !== null ? (
                      <Alert
                        role={refusalRole}
                        data-booking-connection="other_provider"
                      >
                        <TriangleAlertIcon aria-hidden="true" />
                        <AlertTitle>
                          {heldBy.provider === null
                            ? t("otherProvider.unknownTitle")
                            : t("otherProvider.title", {
                                provider: providers(
                                  bookingProviderLabelKeys[heldBy.provider],
                                ),
                              })}
                        </AlertTitle>
                        <AlertDescription>
                          {heldBy.provider === null
                            ? t("otherProvider.unknownDescription")
                            : t("otherProvider.description", {
                                provider: providers(
                                  bookingProviderLabelKeys[heldBy.provider],
                                ),
                              })}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    {liveNote !== null ? (
                      <Alert
                        variant="info"
                        role="note"
                        data-booking-connection="live_provider"
                      >
                        <InfoIcon aria-hidden="true" />
                        <AlertTitle>
                          {t("liveProvider.title", {
                            provider: providers(
                              bookingProviderLabelKeys[liveNote],
                            ),
                          })}
                        </AlertTitle>
                        <AlertDescription>
                          {t("liveProvider.description", {
                            provider: providers(
                              bookingProviderLabelKeys[liveNote],
                            ),
                          })}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    {view.status === "failed" ? (
                      <Alert variant="destructive" role="alert">
                        <AlertTitle>
                          {t("failedTitle", { provider: providerName })}
                        </AlertTitle>
                        <AlertDescription>
                          {/* Calendly's own words for its two refusals come
                              before the shared failure reasons. */}
                          {view.errorCode === "calendly_scope_missing"
                            ? t("calendly.scopeMissing")
                            : view.errorCode === "calendly_access_refused"
                              ? t("calendly.accessRefused")
                              : failure === null
                                ? shownProvider === "calendly"
                                  ? t("calendly.failedDescription")
                                  : t("failedDescription", {
                                      provider: providerName,
                                    })
                                : t(`failure.${failure.reason}`, {
                                    provider: providers(
                                      bookingProviderLabelKeys[
                                        failure.provider
                                      ],
                                    ),
                                  })}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    {adminBlocked ? (
                      <Alert data-booking-connection="admin_blocked">
                        <TriangleAlertIcon aria-hidden="true" />
                        <AlertTitle>{t("signIn.adminBlockedTitle")}</AlertTitle>
                        <AlertDescription>
                          {t("signIn.adminBlockedDescription")}
                        </AlertDescription>
                      </Alert>
                    ) : signInRefusal === "declined" ||
                      signInRefusal === "failed" ? (
                      <Alert data-booking-sign-in={signInRefusal}>
                        <TriangleAlertIcon aria-hidden="true" />
                        <AlertTitle>
                          {signInRefusal === "declined"
                            ? t("signIn.declinedTitle")
                            : t("signIn.failedTitle")}
                        </AlertTitle>
                        <AlertDescription>
                          {signInRefusal === "declined"
                            ? t("signIn.declinedDescription")
                            : t("signIn.failedDescription")}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    {privacy}
                    {openOffers.map((offer) => (
                      <ProviderOptions
                        key={offer.provider}
                        offer={offer}
                        reconnect={offer.provider === liveProvider}
                        token={token}
                        oauthAction={startOAuth}
                        oauthPending={startingOAuth}
                        keyAction={submitKey}
                        keyPending={submittingKey}
                        keyState={keyState}
                      />
                    ))}
                  </div>
                )}

                {ready ? null : privacy}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

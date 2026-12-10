"use client";

import { useActionState, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { clientContextSourceGroups } from "@provena/domain";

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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

import {
  acceptClientConnectConsentAction,
  declineClientConnectConsentAction,
} from "../client-connect-consent-actions";
import {
  idleClientConnectConsentState,
  type ClientConnectConsentState,
} from "../client-connect-consent-action-state";
import type {
  ClientConnectConsentData,
  ClientConnectConsentView,
} from "../client-connect-consent-view";

const useKeys = ["briefs", "retention", "noContact"] as const;

export function ClientConnectConsent({
  data,
}: Readonly<{ data: ClientConnectConsentData }>) {
  const t = useTranslations("Product.ClientConnect.consent");
  const [allowState, allow, allowing] = useActionState(
    acceptClientConnectConsentAction,
    idleClientConnectConsentState,
  );
  const needsReview = allowState.status === "needs_review";
  const view = data.status === "ready" && !needsReview ? data.view : null;
  const stop = needsReview
    ? "needs_review"
    : data.status === "ready"
      ? null
      : data.status;

  return (
    <main className="min-h-svh bg-background px-4 py-8 text-foreground sm:py-12">
      <DocumentTitle>{t("documentTitle")}</DocumentTitle>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-7">
        <header className="flex items-center gap-2.5">
          <ProvenaMark className="size-8" priority />
          <span className="font-display type-brand-title font-normal tracking-tight">
            {t("brand")}
          </span>
        </header>
        <Card className="gap-6 rounded-2xl py-6 shadow-sm sm:py-8">
          {view === null ? (
            <StoppedState stop={stop} />
          ) : (
            <ReadyState
              view={view}
              allow={allow}
              allowing={allowing}
              allowState={allowState}
            />
          )}
        </Card>
      </div>
    </main>
  );
}

function StoppedState({
  stop,
}: Readonly<{
  stop: "unavailable" | "invite_required" | "needs_review" | null;
}>) {
  const t = useTranslations("Product.ClientConnect.consent");
  const kind = stop ?? "unavailable";
  return (
    <>
      <CardHeader className="gap-3 px-5 sm:px-8">
        <p className="type-label font-medium text-muted-foreground">
          {t("eyebrow")}
        </p>
        <CardTitle>
          <h1 className="font-display type-display-title font-normal tracking-tight">
            {t(`${kindKey(kind)}Title`)}
          </h1>
        </CardTitle>
      </CardHeader>
      <CardContent className="px-5 sm:px-8">
        <Alert data-client-connect-consent={kind}>
          <AlertTitle>{t(`${kindKey(kind)}Title`)}</AlertTitle>
          <AlertDescription>
            {t(`${kindKey(kind)}Description`)}
          </AlertDescription>
        </Alert>
      </CardContent>
    </>
  );
}

function kindKey(kind: "unavailable" | "invite_required" | "needs_review") {
  return kind === "invite_required"
    ? "inviteRequired"
    : kind === "needs_review"
      ? "needsReview"
      : "unavailable";
}

function ReadyState({
  view,
  allow,
  allowing,
  allowState,
}: Readonly<{
  view: ClientConnectConsentView;
  allow: (payload: FormData) => void;
  allowing: boolean;
  allowState: ClientConnectConsentState;
}>) {
  const t = useTranslations("Product.ClientConnect.consent");
  const id = useId();
  const denyFormId = `${id}-deny`;
  const [denyState, deny, denying] = useActionState(
    declineClientConnectConsentAction,
    idleClientConnectConsentState,
  );
  const [name, setName] = useState(view.contactName ?? "");
  const [title, setTitle] = useState("");
  const [companyName, setCompanyName] = useState(view.companyName);
  const [companyDomain, setCompanyDomain] = useState(
    view.suggestedDomain ?? "",
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [noneChosen, setNoneChosen] = useState(false);
  // Each action keeps its own state, so the error shown is the one of the button pressed last.
  const [lastAction, setLastAction] = useState<"allow" | "deny" | null>(null);
  const busy = allowing || denying;
  const latest = lastAction === "deny" ? denyState : allowState;
  const error = latest.status === "error" ? latest : null;
  const sourceError =
    noneChosen ||
    (lastAction !== "deny" &&
      allowState.status === "error" &&
      allowState.code === "no_source");
  const otherError =
    error !== null && !(error.code === "no_source") ? error : null;
  const requester = view.requester;

  return (
    <>
      <CardHeader className="gap-3 px-5 sm:px-8">
        <p className="type-label font-medium text-muted-foreground">
          {t("eyebrow")}
        </p>
        <CardTitle>
          <h1 className="font-display type-display-title font-normal tracking-tight">
            {requester.returnsTo.kind === "host"
              ? t("titleHost", { host: requester.returnsTo.host })
              : t("titleDevice")}
          </h1>
        </CardTitle>
        <CardDescription className="flex flex-col gap-1 text-pretty">
          {requester.identifiedByHost === null ? null : (
            <span>
              {t("identifiedBy", { host: requester.identifiedByHost })}
            </span>
          )}
          <span>
            {requester.returnsTo.kind === "host"
              ? t("returnsToHost", { host: requester.returnsTo.host })
              : t("returnsToDevice")}
          </span>
          <span>
            {t("invitedBy", {
              member: view.inviterName,
              company: view.companyName,
            })}
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-6 px-5 sm:px-8">
        <div
          className="flex min-w-0 flex-col gap-6"
          data-client-connect-consent="ready"
        >
          <section
            aria-labelledby={`${id}-receive`}
            className="flex flex-col gap-2 rounded-xl border p-4"
          >
            <h2
              id={`${id}-receive`}
              className="type-section-title font-semibold"
            >
              {t("receiveTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("receive")}</p>
            <h2 id={`${id}-use`} className="type-section-title font-semibold">
              {t("useTitle")}
            </h2>
            <ul
              aria-labelledby={`${id}-use`}
              className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground"
            >
              {useKeys.map((key) => (
                <li key={key}>{t(`use.${key}`)}</li>
              ))}
            </ul>
            <h2
              id={`${id}-disconnect`}
              className="type-section-title font-semibold"
            >
              {t("disconnectTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("disconnect", { member: view.inviterName })}
            </p>
          </section>

          <form
            action={allow}
            noValidate={false}
            className="flex min-w-0 flex-col gap-6"
            onSubmit={(event) => {
              setLastAction("allow");
              if (chosen.size === 0) {
                event.preventDefault();
                setNoneChosen(true);
                event.currentTarget
                  .querySelector<HTMLElement>('[role="checkbox"]')
                  ?.focus();
              }
            }}
          >
            <input type="hidden" name="handle" value={view.handle} />
            <fieldset disabled={busy} className="flex min-w-0 flex-col gap-6">
              <FieldSet>
                <FieldLegend>{t("aboutYouTitle")}</FieldLegend>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor={`${id}-email`}>
                      {t("emailLabel")}
                    </FieldLabel>
                    <Input
                      id={`${id}-email`}
                      value={view.contactEmail}
                      readOnly
                      aria-describedby={`${id}-email-help`}
                      autoComplete="email"
                    />
                    <FieldDescription id={`${id}-email-help`}>
                      {t("emailHelp")}
                    </FieldDescription>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-name`}>
                      {t("nameLabel")}
                    </FieldLabel>
                    <Input
                      id={`${id}-name`}
                      name="contactName"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      required
                      maxLength={200}
                      autoComplete="name"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-title`}>
                      {t("titleLabel")}
                    </FieldLabel>
                    <Input
                      id={`${id}-title`}
                      name="contactTitle"
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      required
                      maxLength={200}
                      autoComplete="organization-title"
                    />
                  </Field>
                </FieldGroup>
              </FieldSet>

              <FieldSet>
                <FieldLegend>{t("companyTitle")}</FieldLegend>
                <FieldGroup>
                  {view.companyMode === "existing" ? (
                    <Field>
                      <FieldLabel htmlFor={`${id}-company`}>
                        {t("companyExistingLabel")}
                      </FieldLabel>
                      <Input
                        id={`${id}-company`}
                        value={view.companyName}
                        readOnly
                      />
                    </Field>
                  ) : (
                    <>
                      <Field>
                        <FieldLabel htmlFor={`${id}-company`}>
                          {t("companyNameLabel")}
                        </FieldLabel>
                        <Input
                          id={`${id}-company`}
                          name="companyName"
                          value={companyName}
                          onChange={(event) =>
                            setCompanyName(event.target.value)
                          }
                          required
                          maxLength={200}
                          autoComplete="organization"
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`${id}-domain`}>
                          {t("companyDomainLabel")}
                        </FieldLabel>
                        <Input
                          id={`${id}-domain`}
                          name="companyDomain"
                          value={companyDomain}
                          onChange={(event) =>
                            setCompanyDomain(event.target.value)
                          }
                          maxLength={253}
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          aria-describedby={`${id}-domain-help`}
                        />
                        <FieldDescription id={`${id}-domain-help`}>
                          {t("companyDomainHelp")}
                        </FieldDescription>
                      </Field>
                    </>
                  )}
                </FieldGroup>
              </FieldSet>

              <FieldSet
                aria-describedby={
                  sourceError
                    ? `${id}-sources-help ${id}-sources-error`
                    : `${id}-sources-help`
                }
              >
                <FieldLegend>{t("sourcesLegend")}</FieldLegend>
                <FieldDescription id={`${id}-sources-help`}>
                  {t("sourcesHelp")}
                </FieldDescription>
                <FieldGroup className="gap-3">
                  {clientContextSourceGroups.map((group) => (
                    <Field key={group} orientation="horizontal">
                      <Checkbox
                        id={`${id}-source-${group}`}
                        name="source"
                        value={group}
                        checked={chosen.has(group)}
                        aria-describedby={`${id}-source-${group}-note`}
                        onCheckedChange={(checked) => {
                          const next = new Set(chosen);
                          if (checked) next.add(group);
                          else next.delete(group);
                          setChosen(next);
                          if (next.size > 0) setNoneChosen(false);
                        }}
                      />
                      <div>
                        <FieldLabel htmlFor={`${id}-source-${group}`}>
                          {t(`sources.${group}.label`)}
                        </FieldLabel>
                        <FieldDescription id={`${id}-source-${group}-note`}>
                          {t(`sources.${group}.note`)}
                        </FieldDescription>
                      </div>
                    </Field>
                  ))}
                </FieldGroup>
                {sourceError ? (
                  <p
                    id={`${id}-sources-error`}
                    role="alert"
                    className="text-sm text-destructive"
                  >
                    {t("errors.no_source")}
                  </p>
                ) : null}
              </FieldSet>

              {otherError === null ? null : (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>
                    {t(`errors.${otherError.code}`)}
                  </AlertDescription>
                </Alert>
              )}

              <p className="text-sm text-muted-foreground">
                {t("phishingWarning")}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="submit" disabled={busy} className="sm:w-fit">
                  {allowing ? t("allowing") : t("allow")}
                </Button>
                <Button
                  type="submit"
                  form={denyFormId}
                  variant="outline"
                  onClick={() => setLastAction("deny")}
                  disabled={busy}
                  className="sm:w-fit"
                >
                  {denying ? t("denying") : t("deny")}
                </Button>
              </div>
            </fieldset>
          </form>
          <form id={denyFormId} action={deny}>
            <input type="hidden" name="handle" value={view.handle} />
          </form>
        </div>
      </CardContent>
    </>
  );
}

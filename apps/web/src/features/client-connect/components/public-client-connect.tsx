"use client";

import { useId, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckIcon,
  ClipboardCopyIcon,
  CopyIcon,
  PlugZapIcon,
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
import { Textarea } from "@/components/ui/textarea";

import type { PublicClientConnectData } from "../client-connect-view";

const askKeys = ["overview", "openRoles", "team", "interviewProcess"] as const;
const stepKeys = ["open", "add", "paste", "signIn", "finish"] as const;

export function PublicClientConnect({
  data,
}: Readonly<{ data: PublicClientConnectData }>) {
  const t = useTranslations("Product.ClientConnect");
  const format = useFormatter();
  const addressId = useId();
  const sectionId = useId();
  const promptId = useId();
  const addressRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">(
    "idle",
  );
  const [promptCopyState, setPromptCopyState] = useState<
    "idle" | "copied" | "manual"
  >("idle");
  const view = data.status === "ready" ? data.view : null;

  async function copyAddress(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopyState("copied");
    } catch {
      addressRef.current?.select();
      setCopyState("manual");
    }
  }

  async function copyPrompt(prompt: string) {
    try {
      await navigator.clipboard.writeText(prompt);
      setPromptCopyState("copied");
    } catch {
      promptRef.current?.select();
      setPromptCopyState("manual");
    }
  }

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
                {view === null ? t("unavailableTitle") : t("title")}
              </h1>
            </CardTitle>
            {view === null ? null : (
              <CardDescription className="flex flex-col gap-1 text-pretty">
                {view.contactName === null ? null : (
                  <span>{t("greeting", { name: view.contactName })}</span>
                )}
                <span>
                  {t("invitedBy", {
                    member: view.invitedByName,
                    company: view.companyName,
                  })}
                </span>
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-6 px-5 sm:px-8">
            {view === null ? (
              <Alert data-client-connect="unavailable">
                <AlertTitle>{t("unavailableTitle")}</AlertTitle>
                <AlertDescription>
                  {t("unavailableDescription")}
                </AlertDescription>
              </Alert>
            ) : (
              <div
                className="flex min-w-0 flex-col gap-6"
                data-client-connect="ready"
              >
                <section
                  aria-labelledby={`${sectionId}-asks`}
                  className="flex flex-col gap-2 rounded-xl border p-4"
                >
                  <h2
                    id={`${sectionId}-asks`}
                    className="type-section-title font-semibold"
                  >
                    {t("asksTitle")}
                  </h2>
                  <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
                    {askKeys.map((key) => (
                      <li key={key}>{t(`asks.${key}`)}</li>
                    ))}
                  </ul>
                </section>

                <section
                  aria-labelledby={`${sectionId}-connector`}
                  className="flex min-w-0 flex-col gap-3"
                >
                  <h2
                    id={`${sectionId}-connector`}
                    className="type-section-title font-semibold"
                  >
                    {t("connectorTitle")}
                  </h2>
                  <Label htmlFor={addressId} className="sr-only">
                    {t("connectorLabel")}
                  </Label>
                  <Input
                    id={addressId}
                    ref={addressRef}
                    readOnly
                    value={view.connectorUrl}
                    spellCheck={false}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button
                    type="button"
                    className="w-full sm:w-fit"
                    onClick={() => void copyAddress(view.connectorUrl)}
                  >
                    {copyState === "copied" ? (
                      <CheckIcon aria-hidden="true" />
                    ) : (
                      <PlugZapIcon aria-hidden="true" />
                    )}
                    {t("addToClaude")}
                  </Button>
                  <p
                    role="status"
                    className="min-h-5 type-caption text-muted-foreground"
                  >
                    {copyState === "copied" ? (
                      <span className="inline-flex items-center gap-1.5">
                        <CopyIcon className="size-3.5" aria-hidden="true" />
                        {t("copied")}
                      </span>
                    ) : copyState === "manual" ? (
                      t("copyManual")
                    ) : null}
                  </p>
                </section>

                <section
                  aria-labelledby={`${sectionId}-steps`}
                  className="flex flex-col gap-2"
                >
                  <h2
                    id={`${sectionId}-steps`}
                    className="type-section-title font-semibold"
                  >
                    {t("stepsTitle")}
                  </h2>
                  <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
                    {stepKeys.map((key) => (
                      <li key={key}>{t(`steps.${key}`)}</li>
                    ))}
                  </ol>
                  <p className="text-sm text-muted-foreground">
                    {t("teamNote")}
                  </p>
                </section>

                <section
                  aria-labelledby={`${sectionId}-sync`}
                  className="flex min-w-0 flex-col gap-3"
                >
                  <h2
                    id={`${sectionId}-sync`}
                    className="type-section-title font-semibold"
                  >
                    {t("syncTitle")}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {t("syncDescription")}
                  </p>
                  <Label htmlFor={promptId} className="sr-only">
                    {t("syncPromptLabel")}
                  </Label>
                  <Textarea
                    id={promptId}
                    ref={promptRef}
                    readOnly
                    value={t("syncPrompt")}
                    spellCheck={false}
                    className="max-h-72 overflow-y-auto"
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full sm:w-fit"
                    onClick={() => void copyPrompt(t("syncPrompt"))}
                  >
                    {promptCopyState === "copied" ? (
                      <CheckIcon aria-hidden="true" />
                    ) : (
                      <ClipboardCopyIcon aria-hidden="true" />
                    )}
                    {t("copySyncPrompt")}
                  </Button>
                  <p
                    role="status"
                    className="min-h-5 type-caption text-muted-foreground"
                  >
                    {promptCopyState === "copied"
                      ? t("syncPromptCopied")
                      : promptCopyState === "manual"
                        ? t("syncPromptCopyManual")
                        : null}
                  </p>
                </section>

                <ul className="flex flex-col gap-1.5 border-t pt-4 text-sm text-muted-foreground">
                  <li>{t("nothingConnects")}</li>
                  <li>{t("noEmail", { member: view.invitedByName })}</li>
                  <li>{t("noLogin")}</li>
                  <li>
                    {t("expires", {
                      date: format.dateTime(new Date(view.expiresAt), {
                        dateStyle: "medium",
                      }),
                    })}
                  </li>
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

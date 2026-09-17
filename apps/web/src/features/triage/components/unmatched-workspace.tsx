"use client";

import { useId, type ReactNode, type Ref } from "react";

import type { TriageThreadView } from "@provena/application";
import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
  isTriageNameFragment,
  type TriageThreadFooter,
  type TriageThreadViewModel,
} from "../view-model";
import { ActionReasonLine, ActionRow } from "./action-row";
import { ThreadScrollBody } from "./message-history";
import { TriageStatePillBadge } from "./state-pill";
import { ThreadBackLink, TriageRawStateCode } from "./thread-header";

function latestInbound(thread: TriageThreadView) {
  return (
    thread.messages.findLast((message) => message.direction === "inbound") ??
    null
  );
}

function UnmatchedHeading({
  headingId,
  headingRef,
  thread,
}: {
  headingId: string;
  headingRef: Ref<HTMLHeadingElement>;
  thread: TriageThreadView;
}) {
  const t = useTranslations("Product.Triage");
  const inbound = latestInbound(thread);
  const name = inbound?.senderDisplayName?.trim() || null;
  const address = inbound?.senderAddress ?? null;
  let text: string;
  if (name === null) {
    text = address ?? t("messages.unknownSender");
  } else if (address === null) {
    text = name;
  } else {
    text = isTriageNameFragment(name)
      ? t("unmatched.headerQuoted", { address, name })
      : t("unmatched.header", { address, name });
  }
  return (
    <h2
      className="type-section-title break-words outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      id={headingId}
      ref={headingRef}
      tabIndex={-1}
    >
      {text}
    </h2>
  );
}

function UnmatchedMeta({ thread }: { thread: TriageThreadView }) {
  const t = useTranslations("Product.Triage");
  const format = useFormatter();
  const inbound = latestInbound(thread);
  const mailbox = thread.receivingMailboxAddress;
  if (mailbox === null || inbound === null) return null;
  const date = format.dateTime(new Date(inbound.occurredAt), "dayMonth");
  return (
    <p className="type-body text-muted-foreground">
      {thread.companyName !== null && thread.roleTitle !== null
        ? t("unmatched.meta", {
            company: thread.companyName,
            date,
            mailbox,
            role: thread.roleTitle,
          })
        : t("unmatched.metaNoRole", { date, mailbox })}
    </p>
  );
}

type LinkingFooter = Extract<TriageThreadFooter, { kind: "unmatched" }>;

/** TS59: the link card, off until linking ships. */
function LinkCard({
  footer,
  onReload,
  reasonId,
  thread,
}: {
  footer: LinkingFooter;
  onReload: () => void;
  reasonId: string;
  thread: TriageThreadView;
}) {
  const t = useTranslations("Product.Triage");
  const searchId = useId();
  const { linking } = footer;
  const reason = linking.enabled ? null : linking.reason;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("unmatched.link.title")}</CardTitle>
        <CardDescription>
          {thread.roleTitle !== null && thread.companyName !== null
            ? t("unmatched.link.description", {
                company: thread.companyName,
                role: thread.roleTitle,
              })
            : t("unmatched.link.descriptionNoRole")}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Label className="type-label" htmlFor={searchId}>
          {t("unmatched.link.searchLabel")}
        </Label>
        <Input
          aria-describedby={reason === null ? undefined : reasonId}
          disabled={!linking.enabled}
          id={searchId}
          placeholder={t("unmatched.link.searchPlaceholder")}
          type="search"
        />
        {reason === null ? null : reason.kind === "not_available_yet" ? (
          <p className="type-caption text-muted-foreground" id={reasonId}>
            {t("unmatched.linkingNotAvailable")}
          </p>
        ) : (
          <ActionReasonLine id={reasonId} onReload={onReload} reason={reason} />
        )}
      </CardContent>
    </Card>
  );
}

/** §K's footer: Not a candidate, described by the link card's reason. */
function NotACandidateFooter({
  footer,
  reasonId,
}: {
  footer: LinkingFooter;
  reasonId: string;
}) {
  const t = useTranslations("Product.Triage");
  const enabled = footer.linking.enabled;
  return (
    // A named group, not a region: it sits inside the thread's named section,
    // and no landmark nests in another. It scrolls sideways rather than widen
    // the page when enlarged text outgrows a narrow thread column.
    <div
      role="group"
      aria-label={t("actions.region")}
      data-slot="triage-decisions"
      className="min-w-0 overflow-x-auto border-t border-border bg-background px-4 py-3"
    >
      <Button
        aria-describedby={enabled ? undefined : reasonId}
        aria-disabled={enabled ? undefined : true}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        type="button"
        variant="outline"
      >
        {t("unmatched.notACandidate")}
      </Button>
    </div>
  );
}

/**
 * §K: the Unmatched tab's thread pane. It shares the message history and
 * banners with a matched thread but has its own header and footer, and no
 * label control.
 */
export function UnmatchedWorkspace({
  backHref,
  banners,
  headingId,
  headingRef,
  history,
  model,
  onReload,
}: {
  backHref: Route;
  banners: ReactNode;
  headingId: string;
  headingRef: Ref<HTMLHeadingElement>;
  history: ReactNode;
  model: TriageThreadViewModel;
  onReload: () => void;
}) {
  const t = useTranslations("Product.Triage");
  const reasonId = useId();
  const { footer, thread } = model;
  return (
    <>
      <header className="flex shrink-0 flex-col gap-1 px-4 pt-4">
        <ThreadBackLink href={backHref} />
        <div className="flex flex-wrap items-center gap-2">
          <UnmatchedHeading
            headingId={headingId}
            headingRef={headingRef}
            thread={thread}
          />
          {model.statePill === null ? null : (
            <TriageStatePillBadge pill={model.statePill} />
          )}
        </div>
        <UnmatchedMeta thread={thread} />
        <TriageRawStateCode model={model} />
      </header>
      <ThreadScrollBody>
        {footer.kind === "unmatched" ? (
          <Alert role="status" variant="warning">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{t("unmatched.banner")}</AlertDescription>
          </Alert>
        ) : null}
        {history}
        {banners}
        {footer.kind === "unmatched" ? (
          <LinkCard
            footer={footer}
            onReload={onReload}
            reasonId={reasonId}
            thread={thread}
          />
        ) : null}
      </ThreadScrollBody>
      {footer.kind === "unmatched" ? (
        <NotACandidateFooter footer={footer} reasonId={reasonId} />
      ) : (
        <ActionRow footer={footer} onReload={onReload} />
      )}
    </>
  );
}

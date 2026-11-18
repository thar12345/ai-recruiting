"use client";

import {
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";

import type { TriageThreadView } from "@provena/application";
import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import {
  isTriageNameFragment,
  type TriageThreadConflict,
  type TriageThreadFooter,
  type TriageThreadViewModel,
} from "../view-model";
import { ActionRow } from "./action-row";
import { ThreadScrollBody } from "./message-history";
import { NotACandidateDialog } from "./not-a-candidate-dialog";
import { TriageStatePillBadge } from "./state-pill";
import { ThreadBackLink, TriageRawStateCode } from "./thread-header";
import {
  UnmatchedLinkCard,
  type UnmatchedLinkOutcome,
} from "./unmatched-link-card";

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

/** §K's footer: Not a candidate, described by the link card's reason. */
function NotACandidateFooter({
  buttonRef,
  footer,
  onPress,
  reasonId,
}: {
  buttonRef: Ref<HTMLButtonElement>;
  footer: LinkingFooter;
  onPress: () => void;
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
        onClick={() => {
          if (enabled) onPress();
        }}
        ref={buttonRef}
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
  focusAfterDismiss,
  model,
  onConflict,
  onLinked,
  onReload,
  legacyActionsBlocked = false,
}: {
  legacyActionsBlocked?: boolean;
  backHref: Route;
  banners: ReactNode;
  headingId: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  history: ReactNode;
  model: TriageThreadViewModel;
  /**
   * Where focus goes after a dismissal, as after any decision: the next row,
   * else the tab. Null falls back to the thread heading.
   */
  focusAfterDismiss: () => HTMLElement | null;
  onConflict: (conflict: TriageThreadConflict) => void;
  onLinked: (outcome: UnmatchedLinkOutcome) => void;
  onReload: () => void;
}) {
  const t = useTranslations("Product.Triage");
  const reasonId = useId();
  const [dismissOpen, setDismissOpen] = useState(false);
  const dismissReturnFocus = useRef<HTMLElement | null>(null);
  const dismissButtonRef = useRef<HTMLButtonElement>(null);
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
        {footer.kind === "unmatched" && !legacyActionsBlocked ? (
          <Alert role="status" variant="warning">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{t("unmatched.banner")}</AlertDescription>
          </Alert>
        ) : null}
        {history}
        {banners}
        {footer.kind === "unmatched" && !legacyActionsBlocked ? (
          <UnmatchedLinkCard
            linking={footer.linking}
            model={model}
            onConflict={onConflict}
            onLinked={onLinked}
            onReload={onReload}
            reasonId={reasonId}
          />
        ) : null}
      </ThreadScrollBody>
      {footer.kind === "unmatched" && !legacyActionsBlocked ? (
        <NotACandidateFooter
          buttonRef={dismissButtonRef}
          footer={footer}
          onPress={() => {
            dismissReturnFocus.current = dismissButtonRef.current;
            setDismissOpen(true);
          }}
          reasonId={reasonId}
        />
      ) : footer.kind !== "unmatched" ? (
        <ActionRow footer={footer} onReload={onReload} />
      ) : null}
      <NotACandidateDialog
        model={model}
        onConflict={onConflict}
        onOpenChange={(open) => {
          if (!open) setDismissOpen(false);
        }}
        onReload={onReload}
        onSettled={(result) => {
          // The pressed button is replaced by the closed outcome, so a
          // dismissal moves on like any decision; a stale press stays here.
          dismissReturnFocus.current =
            (result === "done" ? focusAfterDismiss() : null) ??
            headingRef.current;
          setDismissOpen(false);
          if (result === "stale") onReload();
        }}
        open={
          footer.kind === "unmatched" && !legacyActionsBlocked && dismissOpen
        }
        returnFocusRef={dismissReturnFocus}
      />
    </>
  );
}

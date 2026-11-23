"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import type {
  TriageThreadMessage,
  TriageThreadView,
} from "@provena/application";
import { splitTriageQuotedText } from "@provena/domain";
import { useFormatter, useTranslations } from "next-intl";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import {
  campaignBodyContent,
  campaignBodyClassName,
} from "@/features/outreach/components/campaign-body-content";
import { cn } from "@/lib/utils";
import type {
  TriageMessageBodies,
  TriageMessageBodyView,
} from "../message-body-view";

type Translate = ReturnType<typeof useTranslations<"Product.Triage">>;
type Format = ReturnType<typeof useFormatter>;

const collapsedSnippetLength = 160;

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => part.charAt(0).toLocaleUpperCase())
    .join("");
}

/**
 * §D: in a thread of more than two messages, every outbound step but the
 * newest collapses to one line. Replies and the newest step stay open.
 */
function collapsibleMessageIds(
  messages: readonly TriageThreadMessage[],
): ReadonlySet<string> {
  if (messages.length <= 2) return new Set();
  const outbound = messages.filter(
    (message) => message.direction === "outbound",
  );
  return new Set(outbound.slice(0, -1).map((message) => message.messageId));
}

function senderName(
  message: TriageThreadMessage,
  thread: TriageThreadView,
  t: Translate,
): string {
  if (message.senderKind === "member") {
    // A reply goes out as the thread's mailbox person; the Member who sent it
    // is named on the sender line.
    const sender = thread.actionRow?.replyComposer?.sender ?? null;
    if (sender !== null) return `${sender.firstName} ${sender.lastName}`;
  }
  if (message.senderDisplayName !== null) return message.senderDisplayName;
  if (message.direction === "inbound") {
    return (
      thread.candidate?.name ??
      message.senderAddress ??
      t("messages.unknownSender")
    );
  }
  return message.senderAddress ?? t("messages.unknownSender");
}

function senderLine(
  message: TriageThreadMessage,
  thread: TriageThreadView,
  name: string,
  t: Translate,
  format: Format,
): string {
  const at = new Date(message.occurredAt);
  if (message.direction === "inbound") {
    const date = format.dateTime(at, "dayMonthTime");
    return message.addressDiffers && message.senderAddress !== null
      ? t("messages.inboundSenderWithAddress", {
          address: message.senderAddress,
          date,
          name,
        })
      : t("messages.inboundSender", { date, name });
  }
  const date = format.dateTime(at, "dayMonth");
  if (message.senderKind === "member") {
    // A reply's mailbox rides its `from` participant, which the read projects
    // here. The thread's `receivingMailboxAddress` is an unmatched thread's
    // receiving mailbox, and is null on every thread a reply can leave from.
    const { senderAddress: address } = message;
    const member = message.senderDisplayName;
    if (member === null) {
      return address === null
        ? t("messages.replySentByUnnamedNoAddress", { date, name })
        : t("messages.replySentByUnnamed", { address, date, name });
    }
    return address === null
      ? t("messages.replySentByNoAddress", { date, member, name })
      : t("messages.replySentBy", { address, date, member, name });
  }
  if (message.senderAddress === null) {
    return t("messages.inboundSender", { date, name });
  }
  return message.stepPosition !== null && message.stepCount !== null
    ? t("messages.outboundSender", {
        address: message.senderAddress,
        count: message.stepCount,
        date,
        name,
        position: message.stepPosition,
      })
    : t("messages.outboundSenderNoStep", {
        address: message.senderAddress,
        date,
        name,
      });
}

function recipientLine(
  message: TriageThreadMessage,
  thread: TriageThreadView,
  t: Translate,
): string | null {
  if (message.direction !== "outbound") return null;
  const name =
    thread.candidate?.name ??
    message.recipientAddress ??
    t("people.theCandidate");
  return message.stepPosition !== null && message.stepCount !== null
    ? t("messages.recipient", {
        count: message.stepCount,
        name,
        position: message.stepPosition,
      })
    : t("messages.recipientNoStep", { name });
}

function MessageBody({
  message,
  bodyView,
}: {
  message: TriageThreadMessage;
  bodyView: TriageMessageBodyView | undefined;
}) {
  const t = useTranslations("Product.Triage");
  const [showQuoted, setShowQuoted] = useState(false);
  const quotedId = useId();
  if (!message.contentAvailable || !message.body?.trim()) {
    return (
      <p className="type-body text-muted-foreground">
        {t("messages.bodyUnavailable")}
      </p>
    );
  }
  if (bodyView !== undefined) {
    return (
      <div className={cn("type-body break-words", campaignBodyClassName)}>
        {campaignBodyContent(bodyView.model)}
      </div>
    );
  }
  const { quoted, visible } = splitTriageQuotedText(message.body);
  return (
    <div className="flex flex-col gap-2">
      <p className="type-body break-words whitespace-pre-wrap">{visible}</p>
      {quoted === null ? null : (
        <>
          <Button
            aria-controls={quotedId}
            aria-expanded={showQuoted}
            className="self-start"
            onClick={() => setShowQuoted((shown) => !shown)}
            size="xs"
            type="button"
            variant="ghost"
          >
            {showQuoted ? t("messages.hideQuoted") : t("messages.showQuoted")}
          </Button>
          <p
            className="border-l-2 border-border pl-3 type-body break-words whitespace-pre-wrap text-muted-foreground"
            hidden={!showQuoted}
            id={quotedId}
          >
            {quoted}
          </p>
        </>
      )}
    </div>
  );
}

function MessageItem({
  collapsible,
  isNew,
  message,
  bodyView,
  thread,
}: {
  collapsible: boolean;
  isNew: boolean;
  message: TriageThreadMessage;
  bodyView: TriageMessageBodyView | undefined;
  thread: TriageThreadView;
}) {
  const t = useTranslations("Product.Triage");
  const format = useFormatter();
  const [expanded, setExpanded] = useState(false);
  const articleRef = useRef<HTMLElement>(null);
  const expandedInPlace = useRef(false);

  useEffect(() => {
    // Expanding replaces the pressed button, so focus follows the message.
    if (expanded && expandedInPlace.current) {
      expandedInPlace.current = false;
      articleRef.current?.focus();
    }
  }, [expanded]);
  const name = senderName(message, thread, t);
  const recipient = recipientLine(message, thread, t);

  if (collapsible && !expanded) {
    const snippet = (
      bodyView?.text.trim() ||
      message.body?.trim() ||
      t("messages.bodyUnavailable")
    )
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, collapsedSnippetLength);
    return (
      <Button
        aria-expanded={false}
        className="h-auto w-full justify-start py-2 text-left font-normal"
        onClick={() => {
          expandedInPlace.current = true;
          setExpanded(true);
        }}
        type="button"
        variant="ghost"
      >
        <span className="sr-only">{t("messages.expand", { name })}</span>
        <span className="truncate type-body text-muted-foreground">
          {t("messages.collapsed", {
            date: format.dateTime(new Date(message.occurredAt), "dayMonth"),
            name,
            snippet,
          })}
        </span>
      </Button>
    );
  }

  return (
    <article
      className={
        isNew
          ? "flex gap-3 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:animate-in motion-safe:duration-700 motion-safe:fade-in-0"
          : "flex gap-3 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      }
      data-new-message={isNew ? "true" : undefined}
      ref={articleRef}
      tabIndex={collapsible ? -1 : undefined}
    >
      <Avatar aria-hidden="true" size="sm">
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="type-card-title break-words">
            {senderLine(message, thread, name, t, format)}
          </p>
          {message.direction === "inbound" && message.addressDiffers ? (
            <Badge variant="info">{t("pills.different_address")}</Badge>
          ) : null}
        </div>
        {recipient === null ? null : (
          <p className="type-caption text-muted-foreground">{recipient}</p>
        )}
        <MessageBody message={message} bodyView={bodyView} />
      </div>
    </article>
  );
}

/** §D, TS15–TS18: the stored thread, oldest first, read as an email thread. */
/**
 * The thread's scrolling body under its fixed header: the history, then the
 * banners. It is one keyboard stop, named, so the history can be scrolled
 * without a pointer (screens §Keyboard); a group rather than a region, since
 * it sits inside the thread's named section.
 */
export function ThreadScrollBody({ children }: { children: ReactNode }) {
  const t = useTranslations("Product.Triage");
  return (
    <div
      aria-label={t("messages.region")}
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
      data-slot="triage-thread-scroll"
      role="group"
      tabIndex={0}
    >
      {children}
    </div>
  );
}

export function MessageHistory({
  thread,
  messageBodies = {},
  afterMessage,
}: {
  thread: TriageThreadView;
  messageBodies?: TriageMessageBodies;
  afterMessage?: (messageId: string) => ReactNode;
}) {
  const t = useTranslations("Product.Triage");
  const format = useFormatter();
  const lastMessageRef = useRef<HTMLLIElement>(null);
  const [initialMessageIds] = useState(
    () => new Set(thread.messages.map((message) => message.messageId)),
  );
  const collapsible = collapsibleMessageIds(thread.messages);
  const firstReplyIndex = thread.messages.findIndex(
    (message) => message.direction === "inbound",
  );
  const heldRoles = thread.sequence.heldRoles.map((role) => role.roleTitle);

  useEffect(() => {
    // The newest message is in view when the pane opens; a refresh does not
    // remount this component, so it never scrolls under the Member.
    lastMessageRef.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  return (
    <div className="flex flex-col gap-3">
      {thread.operatorTasks.threadIdentityConflictOpen ? (
        <p className="type-caption text-muted-foreground">
          {t("messages.identityConflict")}
        </p>
      ) : null}
      <h3 className="flex flex-wrap items-baseline gap-x-2 type-section-title">
        <span className="break-words">
          {thread.channel === "linkedin"
            ? t("messages.linkedinConversation")
            : (thread.subject ?? t("messages.noSubject"))}
        </span>
        <span className="type-caption font-normal text-muted-foreground">
          {t("messages.subjectCount", { count: thread.messages.length })}
        </span>
      </h3>
      <ol className="flex flex-col divide-y divide-border">
        {thread.messages.map((message, index) => (
          <li
            key={message.messageId}
            ref={index === thread.messages.length - 1 ? lastMessageRef : null}
          >
            {index === firstReplyIndex &&
            index > 0 &&
            thread.sequence.stoppedAt !== null ? (
              <div className="flex flex-col items-center gap-0.5 py-2 text-center type-caption text-muted-foreground">
                <p>
                  {t("messages.sequenceStopped", {
                    date: format.dateTime(
                      new Date(thread.sequence.stoppedAt),
                      "dayMonth",
                    ),
                  })}
                </p>
                {heldRoles.length > 0 ? (
                  <p>
                    {t("messages.alsoWaiting", {
                      roles: format.list(heldRoles, { type: "conjunction" }),
                    })}
                  </p>
                ) : null}
              </div>
            ) : null}
            <MessageItem
              collapsible={collapsible.has(message.messageId)}
              isNew={!initialMessageIds.has(message.messageId)}
              message={message}
              bodyView={messageBodies[message.messageId]}
              thread={thread}
            />
            {afterMessage?.(message.messageId)}
          </li>
        ))}
      </ol>
    </div>
  );
}

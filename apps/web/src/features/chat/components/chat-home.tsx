"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { InboxIcon } from "lucide-react";

import { roleStatusMatchesDashboardFilter } from "@provena/domain";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/components/ui/empty";
import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import type {
  WaitingItem,
  WaitingView,
} from "@/features/chat/chat-waiting-view-model";
import { roleHref } from "@/features/chat/tool-result-view-model";
import { Composer } from "@/features/chat/components/composer";
import {
  FocusPickers,
  type ChatFocusValue,
} from "@/features/chat/components/focus-pickers";
import { RoleStatusBadge } from "@/features/chat/components/role-status-badge";
import { useChatRuntime } from "@/features/chat/runtime/chat-runtime-provider";

const suggestionKeys = ["attention", "drafts", "company"] as const;
const noFocus: ChatFocusValue = { companyId: null, roleId: null };

function WaitingEntry({ item }: Readonly<{ item: WaitingItem }>) {
  const t = useTranslations("Product.Chat.shell.home.waiting");
  const link =
    item.kind === "pack"
      ? t("pack.link", { company: item.companyName, role: item.roleTitle })
      : t(`${item.kind}.link`, { count: item.count });
  const summary =
    item.kind === "pack"
      ? item.count === null
        ? t("pack.summaryUnknown", { number: item.runNumber })
        : t("pack.summary", { count: item.count, number: item.runNumber })
      : t(`${item.kind}.summary`);
  return (
    <li className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
      <Link
        className="w-fit max-w-full rounded-sm type-reading font-semibold break-words outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        href={item.href}
      >
        {link}
      </Link>
      <p className="type-body text-muted-foreground">{summary}</p>
    </li>
  );
}

/**
 * Where a chat starts: a prompt with the Company and Role it can be about,
 * a few suggestions, the Member's active Roles and what waits on them.
 */
export function ChatHome({
  initialFocus = noFocus,
  messageMaximumCharacters,
  options,
  waiting,
}: Readonly<{
  /** The Company and Role the pickers start on, such as the Role a link came from. */
  initialFocus?: ChatFocusValue;
  messageMaximumCharacters: number;
  /** Null when the Companies and Roles could not be read. */
  options: ChatFocusOptions | null;
  /** What is waiting on the Member, each item behind its own gate. */
  waiting: WaitingView;
}>) {
  const t = useTranslations("Product.Chat.shell.home");
  const runtime = useChatRuntime();
  const state = runtime.forConversation(null);
  const clearNotice = runtime.clearNotice;
  const [message, setMessage] = useState("");
  const [focus, setFocus] = useState<ChatFocusValue>(initialFocus);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const activeRoles = (options?.roles ?? []).filter((role) =>
    roleStatusMatchesDashboardFilter(role.status, "active"),
  );

  // A refusal belongs to this view; it is not carried to the next one.
  useEffect(() => () => clearNotice(null), [clearNotice]);

  function send() {
    const text = message;
    setMessage("");
    void runtime.send(
      {
        conversationId: null,
        focus:
          focus.companyId === null
            ? null
            : { companyId: focus.companyId, roleId: focus.roleId },
        message: text,
        retryOfTurnId: null,
      },
      // The words come back unless the Member has typed something new.
      {
        onNotStarted: () =>
          setMessage((current) => (current === "" ? text : current)),
      },
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-8 px-4 py-8 sm:gap-10 sm:px-6 sm:pt-20 sm:pb-12">
      <h1 className="text-center font-display type-display-title font-normal tracking-display-title text-balance sm:type-hero-title">
        {t("heading")}
      </h1>
      <section className="flex min-w-0 flex-col gap-3">
        <Composer
          autoFocus
          controls={
            options === null ? null : (
              <FocusPickers
                disabled={state.pending}
                onChange={setFocus}
                options={options}
                value={focus}
              />
            )
          }
          maxLength={messageMaximumCharacters}
          notice={state.notice}
          onSend={send}
          onStop={() => undefined}
          onValueChange={setMessage}
          running={state.pending}
          stopDisabled
          textareaRef={textarea}
          value={message}
        />
        <ul
          aria-label={t("suggestionsLabel")}
          className="flex min-w-0 flex-wrap justify-center gap-2"
        >
          {suggestionKeys.map((key) => (
            <li className="max-w-full min-w-0" key={key}>
              <Button
                className="h-auto min-h-9 max-w-full py-1 whitespace-normal"
                onClick={() => {
                  setMessage(t(`suggestions.${key}`));
                  textarea.current?.focus();
                }}
                type="button"
                variant="outline"
              >
                <span className="type-reading">{t(`suggestions.${key}`)}</span>
              </Button>
            </li>
          ))}
        </ul>
      </section>
      <section
        aria-labelledby="chat-home-active-roles"
        className="flex min-w-0 flex-col gap-3"
      >
        <h2
          className="font-heading type-reading font-semibold"
          id="chat-home-active-roles"
        >
          {t("activeRoles.heading")}
        </h2>
        {options === null ? (
          <p className="type-reading text-muted-foreground">
            {t("activeRoles.unavailable")}
          </p>
        ) : activeRoles.length === 0 ? (
          <p className="type-reading text-muted-foreground">
            {t("activeRoles.empty")}
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y rounded-xl border bg-card">
            {activeRoles.map((role) => (
              <li
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-3"
                key={role.roleId}
              >
                <Link
                  className="min-w-0 rounded-sm type-reading font-semibold break-words outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  href={roleHref(role.roleId)}
                >
                  {role.title}
                  <span className="font-normal text-muted-foreground">
                    {t("activeRoles.atCompany", { company: role.companyName })}
                  </span>
                </Link>
                <RoleStatusBadge status={role.status} />
              </li>
            ))}
          </ul>
        )}
        {options === null ? null : (
          <Link
            className="w-fit rounded-sm type-reading text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            href="/roles"
          >
            {t("activeRoles.allRoles")}
          </Link>
        )}
      </section>
      <section
        aria-labelledby="chat-home-waiting"
        className="flex min-w-0 flex-col gap-3"
      >
        <h2
          className="font-heading type-reading font-semibold"
          id="chat-home-waiting"
        >
          {t("waiting.heading")}
        </h2>
        {waiting.items.length > 0 ? (
          <ul
            aria-label={t("waiting.listLabel")}
            className="flex min-w-0 flex-col divide-y rounded-xl border bg-card"
          >
            {waiting.items.map((item) => (
              <WaitingEntry item={item} key={item.key} />
            ))}
          </ul>
        ) : null}
        {waiting.items.length === 0 && !waiting.unavailable ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <InboxIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyDescription>
                <span className="type-reading">{t("waiting.empty")}</span>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        {waiting.unavailable ? (
          <p className="type-reading text-muted-foreground" role="status">
            {t("waiting.unavailable")}
          </p>
        ) : null}
      </section>
    </div>
  );
}

"use client";

import { Popover } from "@base-ui/react/popover";
import { ChevronDownIcon, SearchIcon, XIcon } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";

import { V2SearchField } from "@/features/v2/kit/v2-search-field";
import { useV2FontClassName } from "@/features/v2/shell/v2-shell-provider";
import { cn } from "@/lib/utils";

import type { ChatConversation } from "./chat-engine";
import { historyConversations } from "./chat-history";

const focusClassName =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent";

const iconButtonClassName = cn(
  "flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-v2-muted-foreground hover:bg-v2-subtle hover:text-v2-foreground",
  focusClassName,
);

/**
 * "Chat history": this session's chats and the sample chats, with a search
 * that filters by title. Opening a chat closes the popover and hands focus to
 * the message box; Escape closes it and returns focus to the trigger.
 */
export function ChatHistoryPopover({
  conversations,
  currentId,
  onOpenChat,
  textareaRef,
}: Readonly<{
  conversations: readonly ChatConversation[];
  currentId: string;
  onOpenChat: (id: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}>) {
  const t = useTranslations("V2.Chat.screen.history");
  const fontClassName = useV2FontClassName();
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const searchButton = useRef<HTMLButtonElement>(null);
  const focusComposerOnClose = useRef(false);
  const entries = historyConversations(conversations, query);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setSearching(false);
      setQuery("");
    }
  }

  function clearSearch() {
    setQuery("");
    setSearching(false);
    queueMicrotask(() => searchButton.current?.focus());
  }

  function choose(id: string) {
    focusComposerOnClose.current = true;
    onOpenChat(id);
    setOpen(false);
    setSearching(false);
    setQuery("");
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        className={cn(
          "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3 type-v2-body font-semibold hover:bg-v2-subtle",
          focusClassName,
        )}
      >
        {t("trigger")}
        <ChevronDownIcon aria-hidden="true" className="size-4" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={6} className="z-60">
          <Popover.Popup
            finalFocus={() => {
              if (!focusComposerOnClose.current) return true;
              focusComposerOnClose.current = false;
              return textareaRef.current;
            }}
            className={cn(
              fontClassName,
              "flex max-h-[min(30rem,70svh)] w-88 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-2xl border border-v2-border bg-v2-surface p-3 font-v2-sans type-v2-body text-v2-foreground shadow-lg outline-none",
            )}
          >
            <div className="flex min-h-9 items-center justify-between gap-2">
              <Popover.Title className="type-v2-label font-semibold text-v2-muted-foreground">
                {t("heading")}
              </Popover.Title>
              {searching ? null : (
                <button
                  ref={searchButton}
                  type="button"
                  aria-label={t("search")}
                  className={iconButtonClassName}
                  onClick={() => setSearching(true)}
                >
                  <SearchIcon aria-hidden="true" className="size-4" />
                </button>
              )}
            </div>
            {searching ? (
              <div className="flex items-center gap-2">
                <V2SearchField
                  autoFocus
                  label={t("searchLabel")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className="min-h-10 min-w-0 grow"
                />
                <button
                  type="button"
                  aria-label={t("clear")}
                  className={iconButtonClassName}
                  onClick={clearSearch}
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </button>
              </div>
            ) : null}
            <p
              role="status"
              className={cn(
                "px-2 text-v2-muted-foreground",
                entries.length > 0 && "sr-only",
              )}
            >
              {entries.length === 0 ? t("noMatch") : null}
            </p>
            <ul className="-mx-1 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-1 py-0.5">
              {entries.map(({ at, id, title }) => (
                <li key={id}>
                  <button
                    type="button"
                    aria-current={id === currentId || undefined}
                    onClick={() => choose(id)}
                    className={cn(
                      "flex min-h-11 w-full cursor-pointer flex-col items-start rounded-lg px-3 py-1.5 text-left hover:bg-v2-subtle aria-[current=true]:bg-v2-accent-tint",
                      focusClassName,
                    )}
                  >
                    <span className="w-full min-w-0 truncate font-medium">
                      {title}
                    </span>
                    <span className="type-v2-small text-v2-muted-foreground">
                      {at === null
                        ? t("justNow")
                        : t("time", { day: at.day, time: at.time })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

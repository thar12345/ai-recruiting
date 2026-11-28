"use client";

import { ArrowUpIcon } from "lucide-react";
import {
  useId,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { useTranslations } from "next-intl";

import { ChatFocusPickers } from "./chat-focus-pickers";
import type { ChatFocus } from "./chat-focus";

/**
 * The message box with the company and role pickers. Enter sends and
 * Shift+Enter adds a line, and a composition in progress (an input method)
 * never sends. The box stays editable while an answer is coming; only sending
 * waits, and the send button stays focusable with `aria-disabled`.
 */
export function ChatComposer({
  busy,
  focus,
  onFocusChange,
  onSend,
  textareaRef,
}: Readonly<{
  busy: boolean;
  focus: ChatFocus;
  onFocusChange: (focus: ChatFocus) => void;
  /** Returns whether the question was taken. */
  onSend: (text: string) => boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}>) {
  const t = useTranslations("V2.Chat.screen.composer");
  const fieldId = useId();
  const [text, setText] = useState("");
  const unavailable = busy || text.trim() === "";

  function submit() {
    if (unavailable) return;
    if (onSend(text)) setText("");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-v2-input bg-v2-surface p-3 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-v2-accent"
    >
      <label htmlFor={fieldId} className="sr-only">
        {t("label")}
      </label>
      <textarea
        id={fieldId}
        ref={textareaRef}
        rows={2}
        value={text}
        placeholder={t("placeholder")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="max-h-40 min-h-12 w-full resize-none bg-transparent type-v2-body text-v2-foreground outline-none placeholder:text-v2-muted-foreground"
      />
      <ChatFocusPickers
        focus={focus}
        onFocusChange={onFocusChange}
        action={
          <button
            type="submit"
            aria-label={t("send")}
            aria-disabled={unavailable ? true : undefined}
            className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-v2-accent text-v2-accent-foreground hover:bg-v2-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent aria-disabled:cursor-default aria-disabled:opacity-60"
          >
            <ArrowUpIcon aria-hidden="true" className="size-5" />
          </button>
        }
      />
    </form>
  );
}

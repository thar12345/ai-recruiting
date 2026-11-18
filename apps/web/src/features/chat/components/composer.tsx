"use client";

import {
  useId,
  useState,
  type ClipboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslations } from "next-intl";
import { ArrowUpIcon, SquareIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { Textarea } from "@/components/ui/textarea";
import type { ComposerNoticeCode } from "@/features/chat/runtime/use-agent-turn";
import { cn } from "@/lib/utils";

const noticeKeys = {
  configuration_unavailable: "notSetUp",
  conversation_archived: "archived",
  cross_origin: "unavailable",
  focus_not_found: "notFound",
  idempotency_conflict: "unavailable",
  invalid_request: "unavailable",
  member_rate_limited: "rateLimited",
  member_turn_limit: "turnLimit",
  not_found: "notFound",
  payload_too_large: "tooLong",
  prompt_unavailable: "notSetUp",
  retry_not_allowed: "retryNotAllowed",
  stop_failed: "stopFailed",
  turn_in_progress: "busy",
  unavailable: "unavailable",
  unsupported_media_type: "unavailable",
} as const satisfies Record<ComposerNoticeCode, string>;

/**
 * The message box. Enter sends and Shift and Enter adds a line. While an answer
 * runs the Send button becomes Stop, in the same place, so both are one Tab and
 * Enter away from the text.
 */
export function Composer({
  autoFocus = false,
  controls,
  layout = "home",
  maxLength,
  notice,
  onSend,
  onStop,
  onValueChange,
  running,
  stopDisabled,
  textareaRef,
  value,
}: Readonly<{
  autoFocus?: boolean;
  /** Optional Company and Role pickers next to Send. */
  controls?: ReactNode;
  layout?: "home" | "thread";
  maxLength: number;
  notice: ComposerNoticeCode | null;
  onSend: () => void;
  onStop: () => void;
  onValueChange: (value: string) => void;
  running: boolean;
  /** Stop has nothing to stop yet, while the request is starting. */
  stopDisabled: boolean;
  textareaRef?: Ref<HTMLTextAreaElement>;
  value: string;
}>) {
  const t = useTranslations("Product.Chat.shell.composer");
  const hintId = useId();
  const noticeId = useId();
  const pasteId = useId();
  const canSend = !running && value.trim() !== "";
  const [pasteTooLong, setPasteTooLong] = useState(false);

  // The box's own limit would cut a long paste off without a word, and a
  // transcript sent as half a message reads as a whole one. Refuse the paste and
  // say where a transcript goes instead; the box is left as it was.
  function guardPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = event.clipboardData.getData("text");
    const { selectionEnd, selectionStart } = event.currentTarget;
    const selected = Math.max(0, selectionEnd - selectionStart);
    if (value.length - selected + pasted.length > maxLength) {
      event.preventDefault();
      setPasteTooLong(true);
    } else {
      setPasteTooLong(false);
    }
  }

  function submit() {
    if (canSend) onSend();
  }

  const thread = layout === "thread";
  const MessageInput = thread ? InputGroupTextarea : Textarea;
  const input = (
    <MessageInput
      aria-describedby={`${hintId}${notice === null ? "" : ` ${noticeId}`}${pasteTooLong ? ` ${pasteId}` : ""}`}
      autoFocus={autoFocus}
      className={
        thread
          ? "max-h-40 min-h-16 px-4 pt-3 sm:max-h-60 sm:min-h-20"
          : "max-h-60 min-h-24 resize-none p-3"
      }
      id={`${hintId}-message`}
      maxLength={maxLength}
      onChange={(event) => {
        setPasteTooLong(false);
        onValueChange(event.target.value);
      }}
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          !event.shiftKey &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          submit();
        }
      }}
      onPaste={guardPaste}
      placeholder={thread ? t("threadPlaceholder") : t("placeholder")}
      ref={textareaRef}
      typography="reading"
      value={value}
    />
  );
  const stopLabel = stopDisabled ? t("starting") : t("stop");
  const action = running ? (
    <Button
      aria-label={thread ? stopLabel : undefined}
      className={thread ? "rounded-full" : undefined}
      disabled={stopDisabled}
      onClick={onStop}
      size={thread ? "icon-lg" : "default"}
      type="button"
      variant={thread ? "secondary" : "outline"}
    >
      <SquareIcon aria-hidden="true" data-icon="inline-start" />
      {thread ? null : stopLabel}
    </Button>
  ) : (
    <Button
      aria-label={thread ? t("send") : undefined}
      className={thread ? "rounded-full" : undefined}
      disabled={!canSend}
      size={thread ? "icon-lg" : "default"}
      type="submit"
      variant={thread && !canSend ? "secondary" : "default"}
    >
      <ArrowUpIcon aria-hidden="true" data-icon="inline-start" />
      {thread ? null : t("send")}
    </Button>
  );

  return (
    <form
      className={cn(
        "flex min-w-0 flex-col gap-3",
        !thread && "rounded-2xl border bg-card p-3 sm:p-4",
      )}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="sr-only" htmlFor={`${hintId}-message`}>
        {t("label")}
      </label>
      <p className="sr-only" id={hintId}>
        {t("hint")}
      </p>
      {thread ? (
        <InputGroup appearance="plain" className="rounded-2xl">
          {input}
          <InputGroupAddon align="block-end" className="justify-end px-3 pb-3">
            {action}
          </InputGroupAddon>
        </InputGroup>
      ) : (
        <>
          {input}
          <div className="flex items-end justify-end gap-3">
            {controls ? <div className="min-w-0 flex-1">{controls}</div> : null}
            {action}
          </div>
        </>
      )}
      {pasteTooLong ? (
        <Alert id={pasteId} role="status" variant="info">
          <AlertDescription>{t("pasteTooLong")}</AlertDescription>
        </Alert>
      ) : null}
      {notice === null ? null : (
        <Alert id={noticeId} variant="destructive">
          <AlertDescription>
            {t(`notice.${noticeKeys[notice]}`)}
          </AlertDescription>
        </Alert>
      )}
    </form>
  );
}

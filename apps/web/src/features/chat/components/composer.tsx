"use client";

import { useId, type ReactNode, type Ref } from "react";
import { useTranslations } from "next-intl";
import { ArrowUpIcon, SquareIcon } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ComposerNoticeCode } from "@/features/chat/runtime/use-agent-turn";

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
  leading,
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
  /** Controls above the box, such as the Company and Role pickers. */
  leading?: ReactNode;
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
  const canSend = !running && value.trim() !== "";

  function submit() {
    if (canSend) onSend();
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {leading}
      <label className="sr-only" htmlFor={`${hintId}-message`}>
        {t("label")}
      </label>
      <Textarea
        aria-describedby={`${hintId}${notice === null ? "" : ` ${noticeId}`}`}
        autoFocus={autoFocus}
        className="max-h-60 min-h-20 resize-none"
        id={`${hintId}-message`}
        maxLength={maxLength}
        onChange={(event) => onValueChange(event.target.value)}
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
        placeholder={t("placeholder")}
        ref={textareaRef}
        value={value}
      />
      <div className="flex items-center justify-between gap-3">
        <p className="type-caption text-muted-foreground" id={hintId}>
          {t("hint")}
        </p>
        {running ? (
          <Button
            disabled={stopDisabled}
            onClick={onStop}
            type="button"
            variant="outline"
          >
            <SquareIcon aria-hidden="true" data-icon="inline-start" />
            {stopDisabled ? t("starting") : t("stop")}
          </Button>
        ) : (
          <Button disabled={!canSend} type="submit">
            <ArrowUpIcon aria-hidden="true" data-icon="inline-start" />
            {t("send")}
          </Button>
        )}
      </div>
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

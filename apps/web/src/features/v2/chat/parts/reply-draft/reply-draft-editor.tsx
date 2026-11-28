"use client";

import { useEffect, useId, useRef } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { V2PillButton } from "../../../kit/v2-pill-button";

/**
 * The textarea shown while the member edits the draft. It takes focus when it
 * opens, and an empty save keeps focus here with the error read out.
 */
export function ReplyDraftEditor({
  candidateName,
  empty,
  onCancel,
  onChange,
  onSave,
  value,
}: Readonly<{
  candidateName: string;
  empty: boolean;
  onCancel: () => void;
  onChange: (text: string) => void;
  onSave: () => void;
  value: string;
}>) {
  const t = useTranslations("V2.Chat.parts.replyDraft");
  const id = useId();
  const errorId = `${id}-error`;
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  useEffect(() => {
    if (empty) textareaRef.current?.focus();
  }, [empty]);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <label htmlFor={id} className="sr-only">
          {t("editLabel", { name: candidateName })}
        </label>
        <textarea
          ref={textareaRef}
          id={id}
          rows={8}
          value={value}
          aria-invalid={empty ? true : undefined}
          aria-describedby={empty ? errorId : undefined}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            "w-full min-w-0 resize-y rounded-lg border bg-v2-surface px-3 py-2.5 type-v2-body leading-relaxed text-v2-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
            empty ? "border-v2-error" : "border-v2-input",
          )}
        />
      </div>
      {empty ? (
        <p id={errorId} className="type-v2-small text-v2-error">
          {t("empty")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <V2PillButton size="compact" onClick={onSave}>
          {t("saveAndSend")}
        </V2PillButton>
        <V2PillButton size="compact" variant="secondary" onClick={onCancel}>
          {t("cancel")}
        </V2PillButton>
      </div>
    </div>
  );
}

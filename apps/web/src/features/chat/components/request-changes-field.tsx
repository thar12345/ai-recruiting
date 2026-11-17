"use client";

import { useEffect, useId, useRef, useState } from "react";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Where the Member says what to change about a search prompt. Focus moves in
 * when it opens. Enter and Update send the words exactly as typed, trimmed of
 * the whitespace around them; Escape closes it without sending, and the parent
 * returns focus to the button that opened it.
 */
export function RequestChangesField({
  disabled,
  id,
  maxLength,
  onCancel,
  onSubmit,
}: Readonly<{
  /** The chat cannot take a message right now. */
  disabled: boolean;
  id: string;
  maxLength: number;
  onCancel: () => void;
  onSubmit: (text: string) => void;
}>) {
  const t = useTranslations("Product.Chat.proposal.sourcingSearch");
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const trimmed = text.trim();
  const canSubmit = trimmed !== "" && !disabled;
  const submit = () => {
    if (canSubmit) onSubmit(trimmed);
  };

  return (
    <div
      className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:items-center"
      id={id}
      onKeyDown={(event) => {
        // Escape also closes an input method's candidate list; that press is
        // the method's, not a request to close the field.
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <Input
        aria-describedby={hintId}
        aria-label={t("requestChanges.label")}
        className="min-w-0 flex-1"
        maxLength={maxLength}
        onChange={(event) => {
          setText(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          submit();
        }}
        placeholder={t("requestChanges.placeholder")}
        ref={inputRef}
        value={text}
      />
      <span className="sr-only" id={hintId}>
        {t("requestChanges.hint")}
      </span>
      <Button
        className="w-fit"
        disabled={!canSubmit}
        onClick={submit}
        type="button"
      >
        {t("requestChanges.update")}
      </Button>
    </div>
  );
}

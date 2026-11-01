"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const maximumChangeLength = 4000;

/**
 * Replaces a proposal's buttons while the Member says what to change. Focus
 * moves into the field when it opens; Escape closes it without sending, and
 * Update sends the words as an ordinary message. The parent restores focus to
 * the button that opened it.
 */
export function RequestChangesInput({
  disabled,
  number,
  onCancel,
  onSubmit,
}: Readonly<{
  disabled: boolean;
  number: number;
  onCancel: () => void;
  onSubmit: (text: string) => void;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const trimmed = text.trim();
  const submit = () => {
    if (trimmed === "" || disabled) return;
    onSubmit(trimmed);
  };

  return (
    <div
      className="flex flex-col gap-1.5"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          aria-describedby={hintId}
          aria-label={t("components.requestChanges.label", { number })}
          className="h-11 min-w-0 flex-1 lg:h-8"
          maxLength={maximumChangeLength}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            submit();
          }}
          placeholder={t("components.requestChanges.placeholder")}
          ref={inputRef}
          value={text}
        />
        <Button
          className="min-h-11 w-full sm:w-auto lg:min-h-0"
          disabled={disabled || trimmed === ""}
          onClick={submit}
          type="button"
        >
          {t("components.requestChanges.update")}
        </Button>
      </div>
      <p className="type-caption text-muted-foreground" id={hintId}>
        {t("components.requestChanges.hint")}
      </p>
    </div>
  );
}

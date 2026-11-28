import { useId, type Ref } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { V2PillButton } from "../../kit/v2-pill-button";

export function TriageReplyField({
  error,
  onCancel,
  onChange,
  onSend,
  pending,
  textareaRef,
  value,
}: Readonly<{
  error: boolean;
  onCancel: () => void;
  onChange: (text: string) => void;
  onSend: () => void;
  pending: boolean;
  textareaRef: Ref<HTMLTextAreaElement>;
  value: string;
}>) {
  const t = useTranslations("V2.Triage.held");
  const id = useId();
  const errorId = `${id}-error`;

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-semibold">
        {t("ownLabel")}
      </label>
      <textarea
        ref={textareaRef}
        id={id}
        rows={5}
        value={value}
        placeholder={t("ownPlaceholder")}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          "w-full min-w-0 resize-y rounded-[0.625rem] border bg-v2-surface px-3 py-2.5 leading-relaxed text-v2-foreground placeholder:text-v2-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
          error ? "border-v2-error" : "border-v2-input",
        )}
      />
      {error ? (
        <p id={errorId} className="type-v2-small text-v2-error">
          {t("ownRequired")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <V2PillButton
          type="button"
          aria-disabled={pending ? true : undefined}
          onClick={onSend}
          className="aria-disabled:cursor-progress aria-disabled:opacity-75"
        >
          {pending ? t("sending") : t("send")}
        </V2PillButton>
        <V2PillButton
          type="button"
          variant="secondary"
          aria-disabled={pending ? true : undefined}
          onClick={onCancel}
          className="aria-disabled:cursor-progress aria-disabled:opacity-75"
        >
          {t("cancel")}
        </V2PillButton>
      </div>
    </div>
  );
}

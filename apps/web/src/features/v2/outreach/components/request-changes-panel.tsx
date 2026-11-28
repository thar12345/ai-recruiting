import { useEffect, useId, useRef, type FormEvent } from "react";
import { useTranslations } from "next-intl";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

import type { ChangesError } from "../outreach-state";

/** A note to the AI asking for a different template; nothing is sent anywhere. */
export function RequestChangesPanel({
  error,
  onCancel,
  onSubmit,
  onTextChange,
  pending,
  text,
}: Readonly<{
  error: ChangesError | null;
  onCancel: () => void;
  onSubmit: () => void;
  onTextChange: (text: string) => void;
  pending: boolean;
  text: string;
}>) {
  const t = useTranslations("V2.Outreach.changes");
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    fieldRef.current?.focus();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-2.5 rounded-[1rem] border border-v2-input bg-v2-table-header px-5 py-4"
    >
      <label htmlFor={fieldId} className="font-semibold">
        {t("label")}
      </label>
      <textarea
        ref={fieldRef}
        id={fieldId}
        rows={3}
        value={text}
        placeholder={t("placeholder")}
        aria-invalid={error === null ? undefined : true}
        aria-describedby={error === null ? undefined : errorId}
        onChange={(event) => onTextChange(event.target.value)}
        className="w-full resize-y rounded-[0.625rem] border border-v2-input bg-v2-surface px-3 py-2.5 text-v2-foreground placeholder:text-v2-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent aria-invalid:border-v2-error"
      />
      {error === null ? null : (
        <p id={errorId} role="alert" className="type-v2-small text-v2-error">
          {t(`errors.${error}`)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <V2PillButton type="submit" size="compact" disabled={pending}>
          {pending ? t("submitting") : t("submit")}
        </V2PillButton>
        <V2PillButton
          type="button"
          variant="secondary"
          size="compact"
          onClick={onCancel}
        >
          {t("cancel")}
        </V2PillButton>
      </div>
    </form>
  );
}

import type { Ref } from "react";

import { cn } from "@/lib/utils";

/**
 * A labelled text input whose required mark is hidden from assistive
 * technology: `aria-required` already says it, and the label stays the plain
 * field name. The kit's text field takes its label as a string, so it cannot.
 */
export function InlineFormField({
  error,
  id,
  inputRef,
  label,
  onChange,
  placeholder,
  readOnly,
  required,
  requiredMark,
  value,
}: Readonly<{
  error: string | undefined;
  id: string;
  inputRef: Ref<HTMLInputElement>;
  label: string;
  onChange: (value: string) => void;
  placeholder: string | undefined;
  readOnly: boolean;
  required: boolean;
  requiredMark: string;
  value: string;
}>) {
  const errorId = `${id}-error`;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold">
        {label}
        {required ? (
          <span aria-hidden="true" className="ms-0.5 text-v2-muted-foreground">
            {requiredMark}
          </span>
        ) : null}
      </label>
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        readOnly={readOnly}
        aria-required={required ? true : undefined}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : errorId}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          "min-h-11 w-full min-w-0 rounded-[0.625rem] border bg-v2-surface px-3 text-v2-foreground placeholder:text-v2-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent",
          error === undefined ? "border-v2-input" : "border-v2-error",
        )}
      />
      {error === undefined ? null : (
        <p id={errorId} role="alert" className="type-v2-small text-v2-error">
          {error}
        </p>
      )}
    </div>
  );
}

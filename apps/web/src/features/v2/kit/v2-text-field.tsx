import { useId, type ComponentProps } from "react";

import { cn } from "@/lib/utils";

const inputClassName =
  "min-h-11 w-full min-w-0 rounded-[0.625rem] border bg-v2-surface px-3 text-v2-foreground placeholder:text-v2-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent";

/** A labelled text input with an optional hint and error. */
export function V2TextField({
  className,
  error,
  hint,
  id,
  label,
  ...props
}: Omit<ComponentProps<"input">, "id"> & {
  error?: string | undefined;
  hint?: string | undefined;
  id?: string | undefined;
  label: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy =
    [hint === undefined ? null : hintId, error === undefined ? null : errorId]
      .filter((value) => value !== null)
      .join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="font-semibold">
        {label}
      </label>
      <input
        id={inputId}
        type="text"
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy}
        className={cn(
          inputClassName,
          error === undefined ? "border-v2-input" : "border-v2-error",
          className,
        )}
        {...props}
      />
      {hint === undefined ? null : (
        <span id={hintId} className="type-v2-small text-v2-muted-foreground">
          {hint}
        </span>
      )}
      {error === undefined ? null : (
        <p id={errorId} role="alert" className="type-v2-small text-v2-error">
          {error}
        </p>
      )}
    </div>
  );
}

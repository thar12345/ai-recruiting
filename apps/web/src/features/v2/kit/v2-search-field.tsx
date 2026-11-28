import { SearchIcon } from "lucide-react";
import { useId, type ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** A pill-shaped search box. The label is read aloud and not drawn. */
export function V2SearchField({
  className,
  id,
  label,
  ...props
}: Omit<ComponentProps<"input">, "id"> & {
  id?: string | undefined;
  label: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;

  return (
    <div
      className={cn(
        "flex min-h-11 min-w-50 items-center gap-2 rounded-full border border-v2-input bg-v2-surface px-3.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-v2-accent",
        className,
      )}
    >
      <SearchIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-v2-muted-foreground"
      />
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <input
        id={inputId}
        type="search"
        className="min-w-0 grow bg-transparent text-v2-foreground outline-none placeholder:text-v2-muted-foreground"
        {...props}
      />
    </div>
  );
}

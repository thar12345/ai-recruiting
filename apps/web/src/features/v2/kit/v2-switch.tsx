"use client";

import { Switch } from "@base-ui/react/switch";
import { useId } from "react";

import { cn } from "@/lib/utils";

/** An on/off switch with its label beside it. */
export function V2Switch({
  checked,
  className,
  disabled,
  label,
  onCheckedChange,
}: Readonly<{
  checked: boolean;
  className?: string;
  disabled?: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}>) {
  const labelId = useId();

  return (
    <div className={cn("flex min-h-11 items-center gap-3", className)}>
      <Switch.Root
        aria-labelledby={labelId}
        checked={checked}
        disabled={disabled ?? false}
        onCheckedChange={onCheckedChange}
        className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full bg-v2-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent motion-reduce:transition-none data-checked:bg-v2-accent data-disabled:cursor-not-allowed data-disabled:opacity-60"
      >
        <Switch.Thumb className="pointer-events-none block size-5 rounded-full bg-v2-surface transition-transform motion-reduce:transition-none data-checked:translate-x-5.5 data-unchecked:translate-x-0.5" />
      </Switch.Root>
      <span id={labelId} className="font-medium">
        {label}
      </span>
    </div>
  );
}

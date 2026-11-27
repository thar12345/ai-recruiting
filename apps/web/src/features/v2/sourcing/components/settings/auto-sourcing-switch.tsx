"use client";

import { Switch } from "@base-ui/react/switch";

/**
 * The on/off switch with a real `<label>` around it, so its name does not rest
 * on an `aria-labelledby` reference to a span.
 */
export function AutoSourcingSwitch({
  checked,
  label,
  onCheckedChange,
}: Readonly<{
  checked: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}>) {
  return (
    <label className="flex min-h-11 w-fit cursor-pointer items-center gap-3 font-medium">
      <Switch.Root
        checked={checked}
        onCheckedChange={onCheckedChange}
        className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full bg-v2-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent motion-reduce:transition-none data-checked:bg-v2-accent"
      >
        <Switch.Thumb className="pointer-events-none block size-5 rounded-full bg-v2-surface transition-transform motion-reduce:transition-none data-checked:translate-x-5.5 data-unchecked:translate-x-0.5" />
      </Switch.Root>
      <span>{label}</span>
    </label>
  );
}

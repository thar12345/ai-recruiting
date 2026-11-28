import { cn } from "@/lib/utils";

import { v2PillVariants } from "../../../kit/v2-pill-button";

/**
 * A row's button. The visible word is short ("Change"); the accessible name
 * starts with it and says which setting it is about. It stays focusable but
 * does nothing while a turn is in flight.
 */
export function SourcingSettingsActionButton({
  accessibleName,
  busy,
  label,
  onPress,
}: Readonly<{
  accessibleName: string;
  busy: boolean;
  label: string;
  onPress: () => void;
}>) {
  return (
    <button
      type="button"
      aria-label={accessibleName}
      aria-disabled={busy ? true : undefined}
      onClick={() => {
        if (!busy) onPress();
      }}
      className={cn(
        v2PillVariants({ variant: "secondary", size: "compact" }),
        "ms-auto shrink-0 aria-disabled:cursor-progress aria-disabled:opacity-75",
      )}
    >
      {label}
    </button>
  );
}

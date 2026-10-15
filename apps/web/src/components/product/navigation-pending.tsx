"use client";

import { useCallback, useState } from "react";
import { useLinkStatus } from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * The pending mark inside a `<Link>`: a small dot that pulses from the click
 * until the destination has rendered. It is always in the layout, so it never
 * shifts the control, and hidden from assistive technology because
 * `NavigationPendingStatus` announces the move once for the whole group. With
 * reduced motion it stays still and shows at once. It works only as a
 * descendant of a `Link`, and Next shows only the last clicked link's state.
 */
export function LinkPendingHint({
  className,
}: Readonly<{ className?: string }>) {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0 rounded-full bg-current",
        pending ? "animate-pulse motion-reduce:animate-none" : "invisible",
        className,
      )}
      data-pending={pending}
      data-slot="link-pending-hint"
    />
  );
}

/**
 * The spoken half of a pending move. The region is always mounted so a screen
 * reader registers it before its text changes; the text is the target's name
 * while a move is pending and empty otherwise.
 */
export function NavigationPendingStatus({
  target,
}: Readonly<{ target: string | null }>) {
  const t = useTranslations("Product.Common");
  return (
    <p className="sr-only" role="status">
      {target === null ? "" : t("opening", { target })}
    </p>
  );
}

/**
 * Shows the control the Member just chose before the server has answered. The
 * choice is dropped as soon as the value the server renders or the URL's query
 * changes, so a move that lands, is replaced or leaves the page cannot leave a
 * stale choice behind. Choosing is a plain state update: a link's click handler
 * runs it in the same event that starts the navigation.
 */
export function useOptimisticNavigationTarget<Target>(
  current: Target,
): readonly [shown: Target, choose: (next: Target) => void] {
  const search = useSearchParams()?.toString() ?? "";
  const [chosen, setChosen] = useState<Readonly<{
    against: Target;
    search: string;
    value: Target;
  }> | null>(null);

  // A choice belongs to the page it was made on. Dropping it in the same
  // render that sees the page move keeps it from showing for a frame, and from
  // coming back if the Member later returns to the page it was made on.
  const stale =
    chosen !== null && (chosen.against !== current || chosen.search !== search);
  if (stale) setChosen(null);

  const choose = useCallback(
    (next: Target) => setChosen({ against: current, search, value: next }),
    [current, search],
  );
  return [stale || chosen === null ? current : chosen.value, choose];
}

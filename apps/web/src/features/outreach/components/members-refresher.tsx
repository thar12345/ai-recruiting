"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { RefreshCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

export function outreachOverlayIsOpen(): boolean {
  return Array.from(
    document.querySelectorAll(
      '[role="dialog"], [role="alertdialog"], dialog[open]',
    ),
  ).some((element) => {
    if (
      element.closest(
        '[hidden], [inert], [aria-hidden="true"], [data-closed]',
      ) !== null
    )
      return false;
    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

export function outreachRefreshIsBlocked(): boolean {
  return (
    document.visibilityState !== "visible" ||
    outreachOverlayIsOpen() ||
    document.querySelector(
      '[data-outreach-dirty="true"], [data-members-mutation][aria-busy="true"], [data-outreach-mutation][aria-busy="true"]',
    ) !== null
  );
}

const MembersRefreshContext = createContext<Readonly<{
  refresh: () => void;
  refreshing: boolean;
  announcing: boolean;
}> | null>(null);

/** Recovery re-reads Instantly every 5 minutes, so settled evidence is re-checked no faster. */
const settledRecheckMilliseconds = 300_000;
/** The waiting poll, and the cadence at which a blocked lapse re-check retries. */
const pendingPollMilliseconds = 20_000;
/** Lands the lapse re-check just after the lapse, so the server no longer counts the evidence. */
const lapseMarginMilliseconds = 1_000;

/**
 * One refresh owner for the card, including manual retries in its disclosures.
 * Only a refresh the Member asked for is announced; automatic ones are silent.
 */
export function MembersRefreshProvider({
  pendingMembers,
  settledLapseMilliseconds = null,
  children,
}: {
  pendingMembers: boolean;
  /**
   * Settled provider evidence that lapses this long after the page's read:
   * re-check it then, at recovery's cadence, and on return to the tab.
   */
  settledLapseMilliseconds?: number | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [announced, setAnnounced] = useState(false);
  const run = useCallback(
    (announce: boolean) => {
      if (refreshing) {
        // A Member who asks during an automatic refresh still hears that one.
        if (announce) setAnnounced(true);
        return;
      }
      setAnnounced(announce);
      startRefresh(() => router.refresh());
    },
    [refreshing, router],
  );
  const refresh = useCallback(() => run(true), [run]);

  useEffect(() => {
    if (refreshing) return;
    const background = () => {
      if (!outreachRefreshIsBlocked()) run(false);
    };
    if (pendingMembers) {
      const timer = window.setInterval(background, pendingPollMilliseconds);
      return () => window.clearInterval(timer);
    }
    if (settledLapseMilliseconds === null) return;
    const timer = window.setInterval(background, settledRecheckMilliseconds);
    // A re-check blocked at the lapse retries at the waiting poll's cadence. A
    // lapse the read reports as already due waits for that cadence too, so a
    // page that disagreed with the database about the lifetime could not
    // refresh in a tight loop.
    let lapse = 0;
    const atLapse = () => {
      if (outreachRefreshIsBlocked())
        lapse = window.setTimeout(atLapse, pendingPollMilliseconds);
      else run(false);
    };
    lapse = window.setTimeout(
      atLapse,
      settledLapseMilliseconds > 0
        ? settledLapseMilliseconds + lapseMarginMilliseconds
        : pendingPollMilliseconds,
    );
    // Tab return re-checks a settled page, whose 5-minute poll is slow; the 20-second poll never did.
    document.addEventListener("visibilitychange", background);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(lapse);
      document.removeEventListener("visibilitychange", background);
    };
  }, [pendingMembers, settledLapseMilliseconds, refreshing, run]);

  return (
    <MembersRefreshContext
      value={{ refresh, refreshing, announcing: refreshing && announced }}
    >
      {children}
    </MembersRefreshContext>
  );
}

/** The card's one refresh, for a mutation that must show its stored result at once. */
export function useMembersRefresh(): () => void {
  const context = useContext(MembersRefreshContext);
  if (context === null)
    throw new Error("Members refresh requires its card owner");
  return context.refresh;
}

/** Refresh the RSC snapshot without replacing stable row/disclosure keys or the URL. */
export function MembersRefresher({
  retry = false,
  announce = true,
}: {
  retry?: boolean;
  announce?: boolean;
}) {
  const t = useTranslations("Product.Outreach.members");
  const context = useContext(MembersRefreshContext);
  if (context === null)
    throw new Error("Members refresher requires its card owner");
  const { announcing, refresh, refreshing } = context;
  return (
    <div
      className="flex max-w-full min-w-0 flex-wrap items-center gap-2"
      aria-busy={refreshing}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-auto min-h-7 max-w-full min-w-0 py-1 whitespace-normal"
        aria-disabled={refreshing}
        onClick={refresh}
      >
        <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
        <span className="min-w-0 break-words">
          {retry ? t("retry") : t("refresh")}
        </span>
      </Button>
      {announce ? (
        <span
          className="max-w-full min-w-0 type-caption break-words text-muted-foreground"
          aria-live="polite"
          aria-atomic="true"
        >
          {announcing ? t("updating") : null}
        </span>
      ) : null}
    </div>
  );
}

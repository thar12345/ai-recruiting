"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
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
}> | null>(null);

/** One refresh owner for the card, including manual retries in its disclosures. */
export function MembersRefreshProvider({
  pendingMembers,
  children,
}: {
  pendingMembers: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const refresh = useCallback(() => {
    if (!refreshing) startRefresh(() => router.refresh());
  }, [refreshing, router]);

  useEffect(() => {
    if (!pendingMembers || refreshing) return;
    const timer = window.setInterval(() => {
      if (!outreachRefreshIsBlocked()) refresh();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [pendingMembers, refresh, refreshing]);

  return (
    <MembersRefreshContext value={{ refresh, refreshing }}>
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
  const { refresh, refreshing } = context;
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
          {refreshing ? t("updating") : null}
        </span>
      ) : null}
    </div>
  );
}

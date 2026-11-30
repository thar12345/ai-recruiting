"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { TabsList, TabsTrigger } from "@/components/ui/tabs";

import { triageHref, type TriageSearchQuery } from "../triage-search-params";
import type { TriageTabView } from "../view-model";
import { useTriageRefresher } from "./triage-refresher";

/**
 * Unmatched is a different kind of thing, who sent a reply rather than what it
 * means, so a gap sets it apart from the three label tabs.
 */
const unmatchedTabClass = "ml-4";

export type InboxTabsProps = Readonly<{
  query: TriageSearchQuery;
  /** From `toTriageTabs`: a null count draws the name alone (zero, TS51, TS55). */
  tabs: readonly TriageTabView[];
}>;

/**
 * §A tab bar, inside the page's `Tabs` root. Each tab is a link that keeps the
 * rest of the address, the open thread included; arrow keys move between tabs.
 * While a list change is on its way the tabs are drawn without counts (TS51).
 */
export function InboxTabs({ query, tabs }: InboxTabsProps) {
  const t = useTranslations("Product.Triage.tabs");
  const { listPending, navigateList } = useTriageRefresher();
  return (
    <div className="max-w-full min-w-0 overflow-x-auto overflow-y-hidden pb-1">
      <TabsList variant="line" aria-label={t("ariaLabel")}>
        {tabs.map(({ count, linkedinReviewCount, tab }) => {
          const href = triageHref({ ...query, tab });
          return (
            <TabsTrigger
              key={tab}
              value={tab}
              nativeButton={false}
              className={tab === "unmatched" ? unmatchedTabClass : undefined}
              render={
                <Link
                  href={href}
                  scroll={false}
                  onNavigate={(event) => {
                    event.preventDefault();
                    navigateList(href);
                  }}
                />
              }
            >
              {listPending
                ? t(`${tab}.label`)
                : tab === "unmatched" && linkedinReviewCount !== null
                  ? count === null
                    ? t("unmatched.linkedInReviewsOnly", {
                        reviews: linkedinReviewCount,
                      })
                    : t("unmatched.withLinkedInReviews", {
                        count,
                        reviews: linkedinReviewCount,
                      })
                  : count === null
                    ? t(`${tab}.label`)
                    : t(`${tab}.withCount`, { count })}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </div>
  );
}

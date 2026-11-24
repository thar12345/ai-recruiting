import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/product/page-header";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

import { triageHref } from "../triage-search-params";
import { toTriageTabs } from "../view-model";
import { InboxList, InboxListSection } from "./inbox-list";
import { InboxTabs } from "./inbox-tabs";
import { LinkedInReviewList } from "./linkedin-review-list";
import { LinkedInReviewPane } from "./linkedin-review-panel";
import { ListControls } from "./list-controls";
import { ThreadPane } from "./thread-pane";
import type { TriagePageProps } from "./triage-page-props";
import { TriageRefresher } from "./triage-refresher";

/**
 * The Triage route with its gate on: the page frame, the tab band with its
 * controls, and the list and thread side by side. Above 768px the two panes
 * scroll independently under a fixed band; at 768px and below the list stands
 * alone until a thread is in the address, and then the thread does.
 *
 * The list and thread are named `section`s inside the shell's `main` (decision
 * 1), and the decisions a named group inside the thread's, so no landmark
 * nests in another.
 */
export function TriagePage({
  counts,
  filterOptions,
  inbox,
  linkedInReview,
  linkedInReviews,
  query,
  tab,
  thread,
}: TriagePageProps) {
  const t = useTranslations("Product.Triage");
  const scope =
    inbox.status === "ready"
      ? inbox.view.scope
      : counts.status === "ready"
        ? counts.view.scope
        : (query.scope ?? "my_roles");
  const reviewOpen = query.threadId === null && query.reviewId !== null;
  const threadOpen = query.threadId !== null || reviewOpen;
  // A change of tab, scope, filter, search or Show closed starts the list's
  // Show more pages again from page one.
  const listKey = triageHref({ ...query, reviewId: null, tab, threadId: null });
  const listHref = triageHref({ ...query, reviewId: null, threadId: null });

  return (
    <div
      data-slot="triage-page"
      className="flex min-h-svh min-w-0 flex-col split:h-svh"
    >
      <PageHeader title={t("title")} description={t("description")} />
      <TriageRefresher>
        <Tabs value={tab} className="min-h-0 min-w-0 flex-1 gap-0">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b bg-card px-4 py-1.5 sm:px-6">
            <InboxTabs
              query={query}
              // TS52: a list that could not be read shows no counts beside it.
              tabs={toTriageTabs(
                inbox.status === "unavailable" ? null : counts,
              )}
            />
            <ListControls
              filterOptions={filterOptions}
              query={query}
              scope={scope}
            />
          </div>
          <TabsContent
            value={tab}
            className="grid min-h-0 min-w-0 flex-1 split:grid-cols-[min(23rem,50%)_minmax(0,1fr)]"
          >
            <InboxListSection
              className={cn(
                "split:block split:border-r",
                threadOpen ? "hidden" : "block",
              )}
            >
              {linkedInReviews === null ? null : (
                <LinkedInReviewList data={linkedInReviews} query={query} />
              )}
              <InboxList
                key={listKey}
                counts={counts}
                inbox={inbox}
                query={query}
                tab={tab}
                hideEmptyState={
                  linkedInReviews?.status === "ready" &&
                  linkedInReviews.view.rows.length > 0
                }
              />
            </InboxListSection>
            <div
              data-slot="triage-thread"
              className={cn(
                "min-h-0 min-w-0 flex-col split:flex",
                threadOpen ? "flex" : "hidden",
              )}
            >
              {reviewOpen && query.reviewId !== null ? (
                <LinkedInReviewPane
                  data={linkedInReview}
                  listHref={listHref}
                  reviewId={query.reviewId}
                />
              ) : (
                <ThreadPane
                  listHref={listHref}
                  thread={thread}
                  threadId={query.threadId}
                />
              )}
            </div>
          </TabsContent>
        </Tabs>
      </TriageRefresher>
    </div>
  );
}

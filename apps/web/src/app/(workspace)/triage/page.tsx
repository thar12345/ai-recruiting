import type { TriageInboxTab } from "@provena/domain";

import { TriagePage } from "@/features/triage/components/triage-page";
import { TriageUnavailableScreen } from "@/features/triage/components/triage-unavailable-screen";
import { loadTriageCountsData } from "@/features/triage/counts-data";
import { loadTriageInboxData } from "@/features/triage/inbox-data";
import {
  loadTriageThreadData,
  type TriageThreadData,
} from "@/features/triage/thread-data";
import { loadTriageFilterOptionsData } from "@/features/triage/triage-filter-options-data";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { parseTriageSearchParams } from "@/features/triage/triage-search-params";
import { requireMember } from "@/lib/auth/require-member";

const defaultTab: TriageInboxTab = "interested";

/**
 * With the inbox gate closed this is the unavailable boundary and reads
 * nothing, not even its address. Open, the list, counts, filter options and a
 * deep-linked thread are independent regions: one failed read never takes
 * down the others.
 */
export default async function TriageRoute(props: PageProps<"/triage">) {
  await requireMember();
  if (!triageInboxEnabled()) return <TriageUnavailableScreen />;

  const query = parseTriageSearchParams(await props.searchParams);

  // A deep link naming no tab opens on the thread's own tab so its row is in
  // the list, which needs the thread before the list can be asked for.
  const leadingThread: TriageThreadData | null =
    query.threadId !== null && query.tab === null
      ? await loadTriageThreadData(query.threadId)
      : null;
  const tab =
    query.tab ??
    (leadingThread?.status === "ready" ? leadingThread.view.tab : null) ??
    defaultTab;

  const [inbox, counts, filterOptions, thread] = await Promise.all([
    loadTriageInboxData({
      companyId: query.companyId,
      cursor: null,
      includeClosed: query.showClosed,
      roleId: query.roleId,
      scope: query.scope,
      search: query.search,
      tab,
    }),
    loadTriageCountsData({
      companyId: query.companyId,
      roleId: query.roleId,
      scope: query.scope,
      search: query.search,
    }),
    loadTriageFilterOptionsData(),
    query.threadId === null || leadingThread !== null
      ? leadingThread
      : loadTriageThreadData(query.threadId),
  ]);

  return (
    <TriagePage
      counts={counts}
      filterOptions={filterOptions}
      generatedAt={new Date().toISOString()}
      inbox={inbox}
      query={query}
      tab={tab}
      thread={thread}
    />
  );
}

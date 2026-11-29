"use client";

import type { ReactNode, RefObject } from "react";
import { useTranslations } from "next-intl";

import { V2PageHeader } from "../../kit/v2-page-header";
import {
  sampleHomeDashboard,
  sampleHomeEmptyDashboard,
} from "../../sample-data/home";
import { useV2Shell } from "../../shell/v2-shell-provider";
import type { HomeScenario } from "../home-scenario";
import { useHomeSection } from "../use-home-section";
import { HomeAttentionList } from "./home-attention-list";
import { CandidatesCard, MessagesCard } from "./home-count-cards";
import { HomeDueList } from "./home-due-list";
import { CountCardSkeleton } from "./home-skeletons";

/** Takes focus after a retry restores a list, so focus is not lost. */
function FocusTarget({
  children,
  targetRef,
}: Readonly<{
  children: ReactNode;
  targetRef: RefObject<HTMLDivElement | null>;
}>) {
  return (
    <div
      ref={targetRef}
      tabIndex={-1}
      className="min-w-0 rounded-[1rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
    >
      {children}
    </div>
  );
}

/**
 * Home from sample data: two review counts, then Due today and Needs
 * attention. `scenario` comes from `?state=`: loading keeps every section on
 * its skeleton, empty shows zeros and empty lists, and error fails both lists
 * so the counts still render.
 */
export function HomeScreen({ scenario }: Readonly<{ scenario: HomeScenario }>) {
  const t = useTranslations("V2.Home");
  const { heldReplyCount } = useV2Shell();
  const dashboard =
    scenario === "empty" ? sampleHomeEmptyDashboard : sampleHomeDashboard;
  const loading = scenario === "loading";
  const failingStatus = scenario === "error" ? "error" : "ready";
  const due = useHomeSection(loading ? "loading" : failingStatus);
  const attention = useHomeSection(loading ? "loading" : failingStatus);

  return (
    <div className="flex flex-col gap-7">
      <V2PageHeader title={t("title")} />

      <section
        aria-label={t("cards.label")}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      >
        {loading ? (
          <CountCardSkeleton label={t("cards.candidates.label")} />
        ) : (
          <CandidatesCard candidates={dashboard.candidatesToReview} />
        )}
        {loading ? (
          <CountCardSkeleton label={t("cards.messages.label")} />
        ) : (
          <MessagesCard
            heldOutreach={dashboard.heldOutreachEmails}
            heldReplies={scenario === "empty" ? 0 : heldReplyCount}
          />
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <FocusTarget targetRef={due.targetRef}>
          <HomeDueList
            tasks={dashboard.dueToday}
            onRetry={due.retry}
            status={due.status}
          />
        </FocusTarget>
        <FocusTarget targetRef={attention.targetRef}>
          <HomeAttentionList
            alerts={dashboard.needsAttention}
            onRetry={attention.retry}
            status={attention.status}
          />
        </FocusTarget>
      </div>
    </div>
  );
}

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
import { HomeActiveRoles } from "./home-active-roles";
import {
  ApprovalsCard,
  CandidatesCard,
  ClientDecisionsCard,
  HeldRepliesCard,
} from "./home-count-cards";
import { HomeDueToday } from "./home-due-today";
import { HomeCardError } from "./home-section-error";
import { CountCardSkeleton } from "./home-skeletons";

/** Takes focus after a retry restores a section, so focus is not lost. */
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
      className="rounded-[1rem] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent *:data-[slot=v2-card]:h-full"
    >
      {children}
    </div>
  );
}

/**
 * Home from sample data. `scenario` comes from `?state=`: loading keeps every
 * section on its skeleton, empty shows zeros and empty lists, and error fails
 * the Client decisions card and the Due today list so the rest still renders.
 */
export function HomeScreen({ scenario }: Readonly<{ scenario: HomeScenario }>) {
  const t = useTranslations("V2.Home");
  const { heldReplyCount } = useV2Shell();
  const dashboard =
    scenario === "empty" ? sampleHomeEmptyDashboard : sampleHomeDashboard;
  const loading = scenario === "loading";
  const failingStatus = scenario === "error" ? "error" : "ready";
  const decisions = useHomeSection(loading ? "loading" : failingStatus);
  const due = useHomeSection(loading ? "loading" : failingStatus);

  return (
    <div className="flex flex-col gap-7">
      <V2PageHeader title={t("title")} />

      <section
        aria-label={t("cards.label")}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {loading ? (
          <CountCardSkeleton label={t("cards.candidates.label")} />
        ) : (
          <CandidatesCard candidates={dashboard.candidatesToReview} />
        )}
        {loading ? (
          <CountCardSkeleton label={t("cards.held.label")} />
        ) : (
          <HeldRepliesCard held={scenario === "empty" ? 0 : heldReplyCount} />
        )}
        <FocusTarget targetRef={decisions.targetRef}>
          {decisions.status === "ready" ? (
            <ClientDecisionsCard decisions={dashboard.clientDecisions} />
          ) : null}
          {decisions.status === "loading" ? (
            <CountCardSkeleton label={t("cards.decisions.label")} />
          ) : null}
          {decisions.status === "error" ? (
            <HomeCardError
              label={t("cards.decisions.label")}
              onRetry={decisions.retry}
            />
          ) : null}
        </FocusTarget>
        {loading ? (
          <CountCardSkeleton label={t("cards.approvals.label")} />
        ) : (
          <ApprovalsCard approvals={dashboard.approvals} />
        )}
      </section>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 lg:flex-2">
          <HomeActiveRoles loading={loading} roles={dashboard.activeRoles} />
        </div>
        <div className="min-w-0 lg:flex-1">
          <FocusTarget targetRef={due.targetRef}>
            <HomeDueToday
              items={dashboard.dueToday}
              onRetry={due.retry}
              status={due.status}
            />
          </FocusTarget>
        </div>
      </div>
    </div>
  );
}

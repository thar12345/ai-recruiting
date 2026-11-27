import type { ComponentProps, ReactNode } from "react";
import { useTranslations } from "next-intl";

import { V2ActionLink } from "../../kit/v2-action-link";
import { V2CountCard } from "../../kit/v2-count-card";
import { v2Href, v2Routes } from "../../shell/routes";
import type { HomeDashboard } from "../../sample-data/home";

type Counts = Readonly<{
  approvals: HomeDashboard["approvals"];
  candidates: HomeDashboard["candidatesToReview"];
  decisions: HomeDashboard["clientDecisions"];
  held: number;
}>;

/** A card with a count of zero shows the zero and nothing to follow. */
function followLink(
  href: ComponentProps<typeof V2ActionLink>["href"],
  label: string,
  value: number,
): ReactNode {
  return value === 0 ? undefined : (
    <V2ActionLink href={href}>{label}</V2ActionLink>
  );
}

export function CandidatesCard({
  candidates,
}: Readonly<Pick<Counts, "candidates">>) {
  const t = useTranslations("V2.Home.cards.candidates");
  const value = candidates.strong + candidates.maybe + candidates.secondLooks;
  const action = followLink(
    v2Href(v2Routes.sourcing, { view: "queue" }),
    t("action"),
    value,
  );

  return (
    <V2CountCard
      label={t("label")}
      value={value}
      {...(value === 0 ? {} : { detail: t("detail", candidates) })}
      {...(action === undefined ? {} : { action })}
    />
  );
}

export function HeldRepliesCard({ held }: Readonly<Pick<Counts, "held">>) {
  const t = useTranslations("V2.Home.cards.held");
  const action = followLink(
    v2Href(v2Routes.triage, { view: "held" }),
    t("action"),
    held,
  );

  return (
    <V2CountCard
      label={t("label")}
      value={held}
      {...(held === 0 ? {} : { detail: t("detail") })}
      {...(action === undefined ? {} : { action })}
    />
  );
}

export function ClientDecisionsCard({
  decisions,
}: Readonly<Pick<Counts, "decisions">>) {
  const t = useTranslations("V2.Home.cards.decisions");
  const action = followLink(
    v2Href(v2Routes.candidates),
    t("action"),
    decisions.awaiting,
  );

  return (
    <V2CountCard
      label={t("label")}
      value={decisions.awaiting}
      {...(decisions.pastChaseDate === 0
        ? {}
        : { detail: t("detail", { count: decisions.pastChaseDate }) })}
      {...(action === undefined ? {} : { action })}
    />
  );
}

export function ApprovalsCard({
  approvals,
}: Readonly<Pick<Counts, "approvals">>) {
  const t = useTranslations("V2.Home.cards.approvals");
  const value =
    approvals.templates + approvals.heldMessages + approvals.briefChanges;
  const parts = [
    approvals.templates === 0
      ? null
      : t("templates", { count: approvals.templates }),
    approvals.heldMessages === 0
      ? null
      : t("heldMessages", { count: approvals.heldMessages }),
    approvals.briefChanges === 0
      ? null
      : t("briefChanges", { count: approvals.briefChanges }),
  ].filter((part): part is string => part !== null);
  const action = followLink(v2Routes.outreach, t("action"), value);

  return (
    <V2CountCard
      label={t("label")}
      value={value}
      {...(value === 0 ? {} : { detail: parts.join(t("separator")) })}
      {...(action === undefined ? {} : { action })}
    />
  );
}

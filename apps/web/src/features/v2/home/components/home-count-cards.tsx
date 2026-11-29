import type { ComponentProps, ReactNode } from "react";
import { useTranslations } from "next-intl";

import { V2ActionLink } from "../../kit/v2-action-link";
import { V2CountCard } from "../../kit/v2-count-card";
import { v2Href, v2Routes } from "../../shell/routes";
import type { HomeDashboard } from "../../sample-data/home";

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
}: Readonly<{ candidates: HomeDashboard["candidatesToReview"] }>) {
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

export function MessagesCard({
  heldOutreach,
  heldReplies,
}: Readonly<{ heldOutreach: number; heldReplies: number }>) {
  const t = useTranslations("V2.Home.cards.messages");
  const value = heldReplies + heldOutreach;
  const parts = [
    heldReplies === 0 ? null : t("heldReplies", { count: heldReplies }),
    heldOutreach === 0 ? null : t("heldOutreach", { count: heldOutreach }),
  ].filter((part): part is string => part !== null);
  const action = followLink(
    v2Href(v2Routes.triage, { view: "held" }),
    t("action"),
    value,
  );

  return (
    <V2CountCard
      label={t("label")}
      value={value}
      {...(value === 0 ? {} : { detail: parts.join(t("separator")) })}
      {...(action === undefined ? {} : { action })}
    />
  );
}

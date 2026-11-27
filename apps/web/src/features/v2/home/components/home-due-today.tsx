import { useTranslations } from "next-intl";

import { V2EmptyState } from "../../kit/v2-empty-state";
import { V2SectionCard } from "../../kit/v2-section-card";
import { V2Tag } from "../../kit/v2-tag";
import type { HomeDueItem } from "../../sample-data/home";
import { homeRoleLabel } from "../home-labels";
import { HomeSectionError } from "./home-section-error";
import { ListSkeleton } from "./home-skeletons";

function DueItem({ item }: Readonly<{ item: HomeDueItem }>) {
  const t = useTranslations("V2.Home.due");
  const { companyName: company, title: role } = homeRoleLabel(item.roleId);
  let title: string;
  let detail: string;

  switch (item.kind) {
    case "overdueChase":
      title = t("overdueChase.title");
      detail = t("overdueChase.detail", {
        role,
        company,
        businessDays: item.businessDays,
      });
      break;
    case "noBooking":
      title = t("noBooking.title");
      detail = t("noBooking.detail", {
        role,
        company,
        days: item.daysSinceIntro,
      });
      break;
    case "briefChange":
      title = t("briefChange.title");
      detail = t("briefChange.detail", { role, count: item.decisionCount });
      break;
    case "roundReady":
      title = t("roundReady.title", { round: item.round });
      detail = t("roundReady.detail", {
        role,
        share: item.previousRoundReviewedShare,
        previousRound: item.round - 1,
      });
      break;
  }

  return (
    <li className="flex flex-col gap-0.5 border-t border-v2-border px-5 py-3">
      <span className="flex flex-wrap items-center gap-2 font-semibold">
        {item.kind === "overdueChase" ? (
          <V2Tag tone="warning">{t("overdue")}</V2Tag>
        ) : null}
        {title}
      </span>
      <span className="type-v2-small text-v2-muted-foreground">{detail}</span>
    </li>
  );
}

export function HomeDueToday({
  items,
  onRetry,
  status,
}: Readonly<{
  items: readonly HomeDueItem[];
  onRetry: () => void;
  status: "ready" | "loading" | "error";
}>) {
  const t = useTranslations("V2.Home.due");

  return (
    <V2SectionCard title={t("title")}>
      {status === "loading" ? <ListSkeleton /> : null}
      {status === "error" ? (
        <div className="border-t border-v2-border px-5 py-4">
          <HomeSectionError label={t("title")} onRetry={onRetry} />
        </div>
      ) : null}
      {status === "ready" && items.length === 0 ? (
        <div className="px-5 pb-5">
          <V2EmptyState title={t("empty")} />
        </div>
      ) : null}
      {status === "ready" && items.length > 0 ? (
        <ul>
          {items.map((item) => (
            <DueItem key={item.id} item={item} />
          ))}
        </ul>
      ) : null}
    </V2SectionCard>
  );
}

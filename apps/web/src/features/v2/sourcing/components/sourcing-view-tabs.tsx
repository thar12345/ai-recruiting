import { useTranslations } from "next-intl";

import { V2Segmented } from "@/features/v2/kit/v2-segmented";

import { sourcingViews, type SourcingView } from "../../sample-data/sourcing";

export type SourcingViewCounts = Readonly<
  Record<Exclude<SourcingView, "settings">, number>
>;

/** The six Sourcing views, with how much is in each. */
export function SourcingViewTabs({
  counts,
  onViewChange,
  view,
}: Readonly<{
  counts: SourcingViewCounts;
  onViewChange: (view: SourcingView) => void;
  view: SourcingView;
}>) {
  const t = useTranslations("V2.Sourcing.views");

  return (
    <V2Segmented
      label={t("label")}
      value={view}
      onValueChange={onViewChange}
      options={sourcingViews.map((value) =>
        value === "settings"
          ? { value, label: t(value) }
          : { value, label: t(value), count: counts[value] },
      )}
    />
  );
}

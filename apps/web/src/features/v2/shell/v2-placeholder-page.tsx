import { useTranslations } from "next-intl";

import { V2EmptyState } from "../kit/v2-empty-state";
import { V2PageHeader } from "../kit/v2-page-header";

/** Holds a screen's route until its own ticket replaces the page. */
export function V2PlaceholderPage({ title }: Readonly<{ title: string }>) {
  const t = useTranslations("V2.Kit.placeholder");

  return (
    <div className="flex flex-col gap-6">
      <V2PageHeader title={title} />
      <V2EmptyState title={t("title")} description={t("description")} />
    </div>
  );
}

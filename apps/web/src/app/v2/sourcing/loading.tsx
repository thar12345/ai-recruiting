import { getTranslations } from "next-intl/server";

import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { ViewLoading } from "@/features/v2/sourcing/components/view-state";

export default async function V2SourcingLoading() {
  const t = await getTranslations("V2.Sourcing");

  return (
    <div className="flex flex-col gap-6">
      <V2PageHeader title={t("title")} />
      <ViewLoading />
    </div>
  );
}

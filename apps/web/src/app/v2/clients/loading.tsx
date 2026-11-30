import { useTranslations } from "next-intl";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";

export default function V2ClientsLoading() {
  const t = useTranslations("V2.Clients");

  return (
    <div className="flex flex-col gap-6">
      <V2PageHeader title={t("title")} />
      <V2Card aria-busy="true" className="flex flex-col gap-3 p-5">
        <span className="sr-only">{t("loading")}</span>
        <div
          aria-hidden="true"
          className="h-4 w-1/3 rounded-full bg-v2-track"
        />
        <div
          aria-hidden="true"
          className="h-4 w-full rounded-full bg-v2-track"
        />
        <div
          aria-hidden="true"
          className="h-4 w-2/3 rounded-full bg-v2-track"
        />
      </V2Card>
    </div>
  );
}

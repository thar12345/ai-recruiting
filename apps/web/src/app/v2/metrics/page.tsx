import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { V2PlaceholderPage } from "@/features/v2/shell/v2-placeholder-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Metrics");

  return { title: t("documentTitle") };
}

export default async function V2MetricsPage() {
  const t = await getTranslations("V2.Metrics");

  return <V2PlaceholderPage title={t("title")} />;
}

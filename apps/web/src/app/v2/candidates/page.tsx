import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { V2PlaceholderPage } from "@/features/v2/shell/v2-placeholder-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Candidates");

  return { title: t("documentTitle") };
}

export default async function V2CandidatesPage() {
  const t = await getTranslations("V2.Candidates");

  return <V2PlaceholderPage title={t("title")} />;
}

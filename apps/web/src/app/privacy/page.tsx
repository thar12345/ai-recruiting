import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PrivacyPolicy } from "@/features/privacy/components/privacy-policy";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Product.Privacy");
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
  };
}

export default function PrivacyPage() {
  return <PrivacyPolicy />;
}

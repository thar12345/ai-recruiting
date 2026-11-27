import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { HomeScreen } from "@/features/v2/home/components/home-screen";
import { parseHomeScenario } from "@/features/v2/home/home-scenario";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Home");

  return { title: t("documentTitle") };
}

export default async function V2HomePage(props: PageProps<"/v2">) {
  const scenario = parseHomeScenario((await props.searchParams).state);

  return <HomeScreen scenario={scenario} />;
}

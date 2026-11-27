import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { parseCompaniesState } from "@/features/v2/companies/companies-state";
import { CompaniesScreen } from "@/features/v2/companies/components/companies-screen";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Companies");

  return { title: t("documentTitle") };
}

export default async function V2CompaniesPage(
  props: PageProps<"/v2/companies">,
) {
  const { state } = await props.searchParams;

  return <CompaniesScreen state={parseCompaniesState(state)} />;
}

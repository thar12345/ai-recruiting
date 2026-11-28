import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { TriageScreen } from "@/features/v2/triage/components/triage-screen";
import { parseV2TriageSearchParams } from "@/features/v2/triage/triage-search-params";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Triage");

  return { title: t("documentTitle") };
}

export default async function V2TriagePage(props: PageProps<"/v2/triage">) {
  const { focus, view } = parseV2TriageSearchParams(await props.searchParams);

  return (
    <TriageScreen
      key={`${focus.companyId}:${focus.roleId}:${view}`}
      initialFocus={focus}
      initialView={view}
    />
  );
}

import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { SourcingScreen } from "@/features/v2/sourcing/components/sourcing-screen";
import { parseSourcingSearchParams } from "@/features/v2/sourcing/sourcing-focus";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Sourcing");

  return { title: t("documentTitle") };
}

export default async function V2SourcingPage(props: PageProps<"/v2/sourcing">) {
  const t = await getTranslations("V2.Sourcing");
  const { focus, previewState, view } = parseSourcingSearchParams(
    await props.searchParams,
  );

  return (
    <div className="flex flex-col gap-6">
      <V2PageHeader title={t("title")} />
      <SourcingScreen
        initialFocus={focus}
        initialView={view}
        previewState={previewState}
      />
    </div>
  );
}

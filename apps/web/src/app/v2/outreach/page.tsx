import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { V2OutreachScreen } from "@/features/v2/outreach/components/outreach-screen";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { sampleOutreachTemplates } from "@/features/v2/sample-data/outreach";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Outreach");

  return { title: t("documentTitle") };
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function V2OutreachPage(props: PageProps<"/v2/outreach">) {
  const t = await getTranslations("V2.Outreach");
  const searchParams = await props.searchParams;
  const role = firstValue(searchParams["role"]);
  const initialTemplate = sampleOutreachTemplates.find(
    (template) => template.id === role,
  );
  const templates =
    firstValue(searchParams["state"]) === "empty"
      ? []
      : sampleOutreachTemplates;

  return (
    <div className="flex flex-col gap-5">
      <V2PageHeader title={t("title")} />
      <V2OutreachScreen
        templates={templates}
        initialTemplateId={initialTemplate?.id ?? null}
      />
    </div>
  );
}

import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { CandidatesScreen } from "@/features/v2/candidates/components/candidates-screen";
import { parseFocus } from "@/features/v2/candidates/lib/candidates-view";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Candidates");

  return { title: t("documentTitle") };
}

export default async function V2CandidatesPage(
  props: PageProps<"/v2/candidates">,
) {
  const t = await getTranslations("V2.Candidates");
  const initialFocus = parseFocus(await props.searchParams);

  return (
    <div className="flex flex-col gap-6">
      <V2PageHeader title={t("title")} />
      <CandidatesScreen initialFocus={initialFocus} />
    </div>
  );
}

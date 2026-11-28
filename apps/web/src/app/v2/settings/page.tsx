import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { SettingsScreen } from "@/features/v2/settings/components/settings-screen";
import {
  parseSettingsPreview,
  parseSettingsSection,
} from "@/features/v2/settings/settings-sections";
import {
  sampleSettings,
  sampleSettingsUnavailable,
} from "@/features/v2/sample-data/settings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Settings");

  return { title: t("documentTitle") };
}

export default async function V2SettingsPage(props: PageProps<"/v2/settings">) {
  const { state, view } = await props.searchParams;
  const initialSection = parseSettingsSection(view);
  const preview = parseSettingsPreview(state);

  return (
    <SettingsScreen
      key={`${initialSection}:${preview ?? "sample"}`}
      initialSection={initialSection}
      data={
        preview === "unavailable" ? sampleSettingsUnavailable : sampleSettings
      }
    />
  );
}

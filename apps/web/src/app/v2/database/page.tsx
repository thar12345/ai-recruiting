import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { DatabaseScreen } from "@/features/v2/database/components/database-screen";
import {
  parseDatabaseView,
  parseRefreshScenario,
} from "@/features/v2/database/database-state";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Database");

  return { title: t("documentTitle") };
}

export default async function V2DatabasePage(props: PageProps<"/v2/database">) {
  const { state, view } = await props.searchParams;
  const initialView = parseDatabaseView(view);
  const refreshScenario = parseRefreshScenario(state);

  return (
    <DatabaseScreen
      key={`${initialView}:${refreshScenario}`}
      initialView={initialView}
      refreshScenario={refreshScenario}
    />
  );
}

import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import {
  V2RolesScreen,
  type RolesSampleState,
} from "@/features/v2/roles/components/roles-screen";
import type { RolesTableView } from "@/features/v2/roles/components/roles-table";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Roles");

  return { title: t("documentTitle") };
}

function readView(value: string | string[] | undefined): RolesTableView {
  return value === "draft" || value === "archived" ? value : "active";
}

function readSampleState(
  value: string | string[] | undefined,
): RolesSampleState {
  return value === "empty" || value === "unavailable" ? value : "ready";
}

export default async function V2RolesPage(props: PageProps<"/v2/roles">) {
  const searchParams = await props.searchParams;
  const initialView = readView(searchParams.view);
  const sampleState = readSampleState(searchParams.state);

  return (
    <V2RolesScreen
      key={`${initialView}:${sampleState}`}
      initialView={initialView}
      sampleState={sampleState}
    />
  );
}

import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ClientsScreen } from "@/features/v2/clients/components/clients-screen";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Clients");

  return { title: t("documentTitle") };
}

export default async function V2ClientsPage(props: PageProps<"/v2/clients">) {
  // The screen reads the address itself; waiting for it here keeps the page
  // rendered per request, so a shared link opens on its own focus.
  await props.searchParams;

  return <ClientsScreen />;
}

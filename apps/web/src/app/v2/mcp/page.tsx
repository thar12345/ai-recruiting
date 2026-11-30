import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { McpScreen } from "@/features/v2/mcp/components/mcp-screen";
import { parseMcpFocus, parseMcpState } from "@/features/v2/mcp/mcp-focus";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Mcp");

  return { title: t("documentTitle") };
}

export default async function V2McpPage(props: PageProps<"/v2/mcp">) {
  const { company, role, state } = await props.searchParams;

  return (
    <McpScreen
      initialFocus={parseMcpFocus(company, role)}
      state={parseMcpState(state)}
    />
  );
}

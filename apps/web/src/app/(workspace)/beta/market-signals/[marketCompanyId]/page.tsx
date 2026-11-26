import { notFound } from "next/navigation";

import { MarketCompanySignalsScreen } from "@/features/market-signals/components/market-company-signals-screen";
import { loadMarketCompanyData } from "@/features/market-signals/market-signals-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function MarketCompanySignalsPage(
  props: PageProps<"/beta/market-signals/[marketCompanyId]">,
) {
  await requireMember();
  const { marketCompanyId } = await props.params;
  const state = await loadMarketCompanyData(marketCompanyId);

  if (state.status === "not_found") notFound();

  return <MarketCompanySignalsScreen state={state} />;
}

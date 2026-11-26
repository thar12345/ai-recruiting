import { MarketSignalsScreen } from "@/features/market-signals/components/market-signals-screen";
import { loadMarketSignalsOverviewData } from "@/features/market-signals/market-signals-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function MarketSignalsPage() {
  await requireMember();
  const state = await loadMarketSignalsOverviewData();

  return <MarketSignalsScreen state={state} />;
}

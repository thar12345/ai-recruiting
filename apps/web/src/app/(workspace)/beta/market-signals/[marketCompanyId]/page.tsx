import { notFound } from "next/navigation";

import { MarketCompanySignalsScreen } from "@/features/market-signals/components/market-company-signals-screen";
import {
  loadMarketCompanyData,
  loadMarketTeamOpennessData,
} from "@/features/market-signals/market-signals-data";
import { parseMarketTeamChoice } from "@/features/market-signals/market-team-openness-query";
import { requireMember } from "@/lib/auth/require-member";

export default async function MarketCompanySignalsPage(
  props: PageProps<"/beta/market-signals/[marketCompanyId]">,
) {
  await requireMember();
  const { marketCompanyId } = await props.params;
  const team = parseMarketTeamChoice(await props.searchParams);
  const state = await loadMarketCompanyData(marketCompanyId);

  if (state.status === "not_found") notFound();

  const teamOpenness =
    state.status === "ready"
      ? await loadMarketTeamOpennessData(marketCompanyId, team)
      : undefined;

  return (
    <MarketCompanySignalsScreen
      state={state}
      team={team}
      {...(teamOpenness === undefined ? {} : { teamOpenness })}
    />
  );
}

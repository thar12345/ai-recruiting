import { notFound } from "next/navigation";

import { loadAutonomousSourcingMetricsData } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-data";
import { parseAutonomousSourcingMetricsChoice } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-query";
import { AutonomousSourcingMetricsAcrossScreen } from "@/features/autonomous-sourcing/components/autonomous-sourcing-metrics-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingMetricsAcrossRolesPage(
  props: PageProps<"/beta/autonomous-sourcing/metrics">,
) {
  await requireMember();
  const choice = parseAutonomousSourcingMetricsChoice(await props.searchParams);
  const state = await loadAutonomousSourcingMetricsData(
    null,
    choice.window,
    choice.split,
  );

  if (state.status === "not_found") notFound();

  return (
    <AutonomousSourcingMetricsAcrossScreen
      choice={choice}
      path="/beta/autonomous-sourcing/metrics"
      state={state}
    />
  );
}

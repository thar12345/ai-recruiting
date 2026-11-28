import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import {
  parseMetricsFocus,
  parseMetricsState,
} from "@/features/v2/metrics/metrics-address";
import { MetricsScreen } from "@/features/v2/metrics/components/metrics-screen";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Metrics");

  return { title: t("documentTitle") };
}

export default async function V2MetricsPage(props: PageProps<"/v2/metrics">) {
  const { company, role, state } = await props.searchParams;

  return (
    <MetricsScreen
      initialFocus={parseMetricsFocus(company, role)}
      state={parseMetricsState(state)}
    />
  );
}

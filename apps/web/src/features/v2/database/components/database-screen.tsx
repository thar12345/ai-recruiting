"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";
import { simulateSampleRequest } from "@/features/v2/sample-data/simulate";

import {
  sampleDatabase,
  sampleEmptyDelta,
  sampleFirstManualDelta,
  sampleRefreshScenario,
  type MarketCompanyKey,
  type SampleDatabase,
  type SampleRefreshScenario,
} from "../../sample-data/database";
import {
  applyRefresh,
  canRefresh,
  deriveCompanies,
  manualRunsThisVisit,
} from "../database-model";
import type { DatabaseView } from "../database-queries";
import { CompaniesTable } from "./companies-table";
import { CompanyDetail } from "./company-detail";
import { PeopleTable } from "./people-table";
import { RefreshPanel, type RefreshPhase } from "./refresh-panel";
import { RefreshRunsTable } from "./refresh-runs-table";
import { SignalsTable } from "./signals-table";
import { TablesList } from "./tables-list";
import { UpdatesSection } from "./updates-section";

/**
 * The talent intelligence browser. Refresh now is simulated in this component's
 * state: the new run, its updates and the spent cap are lost on reload.
 * `refreshScenario` and `dataset` let a test or the `?state=` preview reach the
 * states a click cannot.
 */
export function DatabaseScreen({
  dataset: initialDataset = sampleDatabase,
  initialView,
  refreshScenario = sampleRefreshScenario,
}: Readonly<{
  dataset?: SampleDatabase;
  initialView: DatabaseView;
  refreshScenario?: SampleRefreshScenario;
}>) {
  const t = useTranslations("V2.Database");
  const { showToast } = useV2Shell();
  const [view, setView] = useState<DatabaseView>(initialView);
  const [dataset, setDataset] = useState(initialDataset);
  const [phase, setPhase] = useState<RefreshPhase>("idle");
  const [selectedKey, setSelectedKey] = useState<MarketCompanyKey | null>(null);
  const buttons = useRef(new Map<MarketCompanyKey, HTMLButtonElement>());
  const detailHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (selectedKey !== null) detailHeading.current?.focus();
  }, [selectedKey]);

  const companies = deriveCompanies(dataset);
  const selected = companies.find((company) => company.key === selectedKey);
  const counts = {
    companies: dataset.companies.length,
    signals: dataset.signals.length,
    people: dataset.people.length,
    runs: dataset.runs.length,
  } satisfies Record<DatabaseView, number>;

  function registerButton(
    key: MarketCompanyKey,
    element: HTMLButtonElement | null,
  ) {
    if (element === null) buttons.current.delete(key);
    else buttons.current.set(key, element);
  }

  function toggleCompany(key: MarketCompanyKey) {
    setSelectedKey((current) => (current === key ? null : key));
  }

  function closeDetail() {
    if (selectedKey !== null) buttons.current.get(selectedKey)?.focus();
    setSelectedKey(null);
  }

  function refresh() {
    if (
      phase === "running" ||
      refreshScenario === "scheduledRunning" ||
      !canRefresh(dataset)
    ) {
      return;
    }
    const delta =
      manualRunsThisVisit(dataset) === 0
        ? sampleFirstManualDelta
        : sampleEmptyDelta;

    setPhase("running");
    void simulateSampleRequest(delta, {
      fail: refreshScenario === "fails",
    }).then(
      (result) => {
        setDataset((current) => applyRefresh(current, result).dataset);
        setPhase("idle");
        showToast(t("refresh.toast"));
      },
      () => setPhase("failed"),
    );
  }

  function renderViewer() {
    if (counts[view] === 0) {
      return (
        <V2EmptyState
          title={t("empty.title")}
          description={t("empty.description")}
        />
      );
    }
    switch (view) {
      case "companies":
        return (
          <>
            <CompaniesTable
              companies={companies}
              dataset={dataset}
              onToggle={toggleCompany}
              registerButton={registerButton}
              selectedKey={selectedKey}
            />
            {selected === undefined ? null : (
              <CompanyDetail
                company={selected}
                dataset={dataset}
                headingRef={detailHeading}
                onClose={closeDetail}
              />
            )}
          </>
        );
      case "signals":
        return <SignalsTable dataset={dataset} />;
      case "people":
        return <PeopleTable dataset={dataset} />;
      case "runs":
        return <RefreshRunsTable dataset={dataset} />;
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <V2PageHeader title={t("title")} />
          <p className="max-w-[60ch] text-v2-muted-foreground">
            {t("description")}
          </p>
        </div>
        <RefreshPanel
          dataset={dataset}
          onRefresh={refresh}
          phase={phase}
          scheduledRunning={refreshScenario === "scheduledRunning"}
        />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <TablesList counts={counts} onSelect={setView} value={view} />
        <div
          aria-busy={phase === "running"}
          className="flex min-w-0 flex-col gap-4"
        >
          {renderViewer()}
        </div>
      </div>
      <UpdatesSection dataset={dataset} />
    </div>
  );
}

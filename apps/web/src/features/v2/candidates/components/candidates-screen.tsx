"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { V2EmptyState } from "../../kit/v2-empty-state";
import {
  filterByFocus,
  V2FocusChips,
  type V2Focus,
} from "../../kit/v2-focus-chips";
import { simulateSampleRequest } from "../../sample-data/simulate";
import { useV2Shell } from "../../shell/v2-shell-provider";
import {
  candidateRecords,
  type CandidateRecord,
  type EnrichStates,
} from "../lib/candidates-view";
import { CandidateDetail } from "./candidate-detail";
import { CandidatesTable, nameButtonId } from "./candidates-table";

export function CandidatesScreen({
  initialFocus,
}: Readonly<{ initialFocus: V2Focus }>) {
  const t = useTranslations("V2.Candidates");
  const { showToast } = useV2Shell();
  const [focus, setFocus] = useState(initialFocus);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [enrichStates, setEnrichStates] = useState<EnrichStates>({});

  const candidates = filterByFocus(candidateRecords, focus);
  const selected = candidates.find(({ id }) => id === selectedId);

  function changeFocus(next: V2Focus) {
    setFocus(next);
    setSelectedId(null);
  }

  function closeDetail(candidateId: string) {
    setSelectedId(null);
    document.getElementById(nameButtonId(candidateId))?.focus();
  }

  async function enrich(candidate: CandidateRecord) {
    setEnrichStates((current) => ({ ...current, [candidate.id]: "running" }));
    try {
      await simulateSampleRequest(candidate.id, {
        fail: candidate.enrichment.outcome === "fails",
      });
    } catch {
      setEnrichStates((current) => ({ ...current, [candidate.id]: "failed" }));
      return;
    }
    setEnrichStates((current) => ({ ...current, [candidate.id]: "done" }));
    showToast(t("detail.enrichedToast", { name: candidate.name }));
  }

  return (
    <div className="flex flex-col gap-6">
      <V2FocusChips value={focus} onValueChange={changeFocus} />
      {candidates.length === 0 ? (
        <V2EmptyState title={t("empty.title")} />
      ) : (
        <CandidatesTable
          candidates={candidates}
          enrichStates={enrichStates}
          selectedId={selected?.id ?? null}
          onToggle={(id) =>
            setSelectedId((current) => (current === id ? null : id))
          }
        />
      )}
      {selected === undefined ? null : (
        <CandidateDetail
          key={selected.id}
          candidate={selected}
          enrichState={enrichStates[selected.id]}
          onClose={() => closeDetail(selected.id)}
          onEnrich={() => void enrich(selected)}
        />
      )}
    </div>
  );
}

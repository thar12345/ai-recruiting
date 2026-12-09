"use client";

import { useEffect, useRef, useState } from "react";

import {
  candidateCompensationViewSchema,
  type CandidateCompensationView,
  type SourcingCompensationBudgetView,
} from "@/features/roles/compensation-contract";
import { CandidateCompensationCard } from "./candidate-compensation";

/** Updates only this estimate. Late pay estimates must not move a candidate or reset an open decision form. */
export function RefreshableCandidateCompensation({
  value,
  budget,
  roleId,
  resultId,
  source,
  disabled = false,
}: Readonly<{
  value: CandidateCompensationView | null | undefined;
  budget: SourcingCompensationBudgetView | null;
  roleId: string;
  resultId: string;
  source: "regular" | "autonomous";
  disabled?: boolean;
}>) {
  const key = `${roleId}/${source}/${resultId}`;
  const [answer, setAnswer] = useState<{
    key: string;
    initialValue: CandidateCompensationView | null | undefined;
    value: CandidateCompensationView;
  } | null>(null);
  const [progress, setProgress] = useState<{
    key: string;
    status: "loading" | "failed" | "idle";
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [key]);

  async function refreshEstimate() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setProgress({ key, status: "loading" });
    try {
      const query = new URLSearchParams({ result: resultId, source });
      const response = await fetch(
        `/api/roles/${encodeURIComponent(roleId)}/compensation?${query}`,
        {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        if (
          (response.status === 403 || response.status === 404) &&
          !controller.signal.aborted
        ) {
          setAnswer({
            key,
            initialValue: value,
            value: { status: "unavailable", estimate: null, estimatedAt: null },
          });
        }
        throw new Error("Compensation read unavailable.");
      }
      const body: unknown = await response.json();
      const parsed = candidateCompensationViewSchema.safeParse(body);
      if (!parsed.success) throw new Error("Compensation response invalid.");
      if (controller.signal.aborted) return;
      setAnswer({ key, initialValue: value, value: parsed.data });
      setProgress({ key, status: "idle" });
    } catch {
      if (!controller.signal.aborted) setProgress({ key, status: "failed" });
    }
  }

  return (
    <CandidateCompensationCard
      value={
        answer?.key === key && answer.initialValue === value
          ? answer.value
          : value
      }
      budget={budget}
      onRefresh={refreshEstimate}
      refreshing={progress?.key === key && progress.status === "loading"}
      refreshFailed={progress?.key === key && progress.status === "failed"}
      refreshDisabled={disabled}
    />
  );
}

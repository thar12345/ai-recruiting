"use client";

import { useCallback, useEffect, useState } from "react";

import { candidateDetailResponseSchema } from "@/features/roles/candidate-detail-contract";
import {
  candidateDetailPath,
  toCandidateDetailView,
  type CandidateDetailView,
} from "@/features/roles/candidate-detail-view-model";

/** What the slide-over draws for the open candidate. */
export type CandidateDetailState =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "loaded"; view: CandidateDetailView }>
  /** The read failed in a way a second request might not: a server error, a
   * lost connection, a session that has ended, an answer outside the
   * contract. Asked again only when the Member chooses to. */
  | Readonly<{ status: "unavailable" }>
  /** The route refused or found no such candidate on this Role; asking again
   * would meet the same answer. */
  | Readonly<{ status: "not_found" }>;

type Answer = Exclude<CandidateDetailState, Readonly<{ status: "loading" }>>;

const unavailable: Answer = Object.freeze({ status: "unavailable" });
const notFound: Answer = Object.freeze({ status: "not_found" });
const loading: CandidateDetailState = Object.freeze({ status: "loading" });

/** The route's answer, or null when the request was cancelled. */
async function fetchDetail(
  url: string,
  signal: AbortSignal,
): Promise<Answer | null> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    });
    if (!response.ok) {
      return response.status === 400 ||
        response.status === 403 ||
        response.status === 404
        ? notFound
        : unavailable;
    }
    const body: unknown = await response.json();
    const parsed = candidateDetailResponseSchema.safeParse(body);
    return parsed.success
      ? Object.freeze({
          status: "loaded" as const,
          view: toCandidateDetailView(parsed.data, new Date()),
        })
      : unavailable;
  } catch {
    return signal.aborted ? null : unavailable;
  }
}

type Kept = Readonly<{
  answer: Answer;
  attempt: number;
  candidacyId: string;
  roleId: string;
}>;

/**
 * The open candidate's detail, read from the detail route when the slide-over
 * opens and whenever another candidate is chosen. One request is in flight for
 * the open candidate: closing the sheet or choosing another cancels it, and a
 * late answer for a candidate the Member moved off is dropped. The last answer
 * stays while the sheet closes, so its content does not vanish mid-animation,
 * and is replaced by a fresh read the next time the sheet opens.
 *
 * A failure that might pass is asked again only through `retry`, never on a
 * timer or a redraw.
 */
export function useCandidateDetail({
  active,
  candidacyId,
  roleId,
}: Readonly<{
  /** True while the sheet is open; a closed sheet reads nothing. */
  active: boolean;
  /** The chosen candidate, null when none is. */
  candidacyId: string | null;
  roleId: string;
}>): Readonly<{ retry: () => void; state: CandidateDetailState }> {
  const [attempt, setAttempt] = useState(0);
  const [kept, setKept] = useState<Kept | null>(null);

  useEffect(() => {
    if (!active || candidacyId === null) return;
    const controller = new AbortController();
    void fetchDetail(
      candidateDetailPath(roleId, candidacyId),
      controller.signal,
    ).then((answer) => {
      if (answer !== null) setKept({ answer, attempt, candidacyId, roleId });
    });
    return () => controller.abort();
  }, [active, attempt, candidacyId, roleId]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const current =
    kept !== null &&
    kept.candidacyId === candidacyId &&
    kept.roleId === roleId &&
    kept.attempt === attempt
      ? kept.answer
      : loading;
  return { retry, state: current };
}

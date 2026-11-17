"use client";

import { useCallback, useEffect, useState } from "react";

import type { CandidateReviewProfile } from "@provena/application";

import { sourcingCardProfilePath } from "@/features/roles/sourcing-cards-contract";
import { sourcingProfileResponseSchema } from "@/features/roles/sourcing-profile-contract";

/** What a card's details draw for the saved profile. */
export type SourcingCardProfileState =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "loaded"; profile: CandidateReviewProfile }>
  /** The profile was saved by a build this one cannot read; asking again would
   * meet the same answer. */
  | Readonly<{ status: "unsupported" }>
  /** The route refused or found no such result on this Role and run; asking
   * again would meet the same answer. */
  | Readonly<{ status: "not_found" }>
  /** The read failed in a way a second request might not: a server error, a
   * lost connection, a session that has ended, an answer outside the
   * contract. Asked again only when the Member chooses to. */
  | Readonly<{ status: "unavailable" }>;

type Answer = Exclude<
  SourcingCardProfileState,
  Readonly<{ status: "loading" }>
>;

const unavailable: Answer = Object.freeze({ status: "unavailable" });
const notFound: Answer = Object.freeze({ status: "not_found" });
const unsupported: Answer = Object.freeze({ status: "unsupported" });
const loading: SourcingCardProfileState = Object.freeze({ status: "loading" });

/** The route's answer, or null when the request was cancelled. */
async function fetchProfile(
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
    const parsed = sourcingProfileResponseSchema.safeParse(body);
    if (!parsed.success) return unavailable;
    return parsed.data.status === "loaded"
      ? Object.freeze({
          profile: parsed.data.profile,
          status: "loaded" as const,
        })
      : unsupported;
  } catch {
    return signal.aborted ? null : unavailable;
  }
}

type Kept = Readonly<{
  answer: Answer;
  attempt: number;
  key: string;
}>;

/**
 * One card's saved profile, read from the profile route the first time the
 * card's details open. A card that is never opened reads nothing. Closing the
 * details cancels a read still in flight, and the next opening asks again; an
 * answer that arrived stays, so closing and opening the details does not read
 * the profile twice. A failure that might pass is asked again only through
 * `retry`, never on a timer or a redraw.
 */
export function useSourcingCardProfile({
  active,
  resultId,
  roleId,
  runId,
}: Readonly<{
  /** True while the details are open; closed details read nothing. */
  active: boolean;
  resultId: string;
  roleId: string;
  runId: string;
}>): Readonly<{ retry: () => void; state: SourcingCardProfileState }> {
  const [attempt, setAttempt] = useState(0);
  const [kept, setKept] = useState<Kept | null>(null);
  const key = `${roleId}/${runId}/${resultId}`;
  const answered =
    kept !== null && kept.key === key && kept.attempt === attempt;

  useEffect(() => {
    if (!active || answered) return;
    const controller = new AbortController();
    void fetchProfile(
      sourcingCardProfilePath(roleId, runId, resultId),
      controller.signal,
    ).then((answer) => {
      if (answer !== null) setKept({ answer, attempt, key });
    });
    return () => controller.abort();
  }, [active, answered, attempt, key, resultId, roleId, runId]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { retry, state: answered ? kept.answer : loading };
}

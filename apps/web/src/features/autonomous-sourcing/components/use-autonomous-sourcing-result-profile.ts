"use client";

import { useCallback, useEffect, useState } from "react";

import type { CandidateReviewProfile } from "@provena/application";

import { autonomousSourcingResultProfilePath } from "@/features/autonomous-sourcing/autonomous-sourcing-review-contract";
import { sourcingProfileResponseSchema } from "@/features/roles/sourcing-profile-contract";

/** What a card draws for the saved profile of its result. */
export type AutonomousSourcingResultProfileState =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "loaded"; profile: CandidateReviewProfile }>
  /** The profile was saved by a build this one cannot read; asking again would
   * meet the same answer. */
  | Readonly<{ status: "unsupported" }>
  /** The route refused: the person was suppressed or the profile redacted after
   * the queue loaded, or the result is gone; asking again would meet the same
   * answer. */
  | Readonly<{ status: "not_found" }>
  /** The read failed in a way a second request might not. Asked again only when
   * the Member chooses to. */
  | Readonly<{ status: "unavailable" }>;

type Answer = Exclude<
  AutonomousSourcingResultProfileState,
  Readonly<{ status: "loading" }>
>;

const unavailable: Answer = Object.freeze({ status: "unavailable" });
const notFound: Answer = Object.freeze({ status: "not_found" });
const unsupported: Answer = Object.freeze({ status: "unsupported" });
const loading: AutonomousSourcingResultProfileState = Object.freeze({
  status: "loading",
});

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

type Kept = Readonly<{ answer: Answer; attempt: number; key: string }>;

/**
 * The saved profile of the current card, read from the profile route as soon as
 * the card is current. A card that is not current reads nothing, and moving to
 * another card cancels a read still in flight. An answer that arrived stays. A
 * failure that might pass is asked again only through `retry`, never on a timer
 * or a redraw.
 */
export function useAutonomousSourcingResultProfile({
  resultId,
  roleId,
}: Readonly<{ resultId: string; roleId: string }>): Readonly<{
  retry: () => void;
  state: AutonomousSourcingResultProfileState;
}> {
  const [attempt, setAttempt] = useState(0);
  const [kept, setKept] = useState<Kept | null>(null);
  const key = `${roleId}/${resultId}`;
  const answered =
    kept !== null && kept.key === key && kept.attempt === attempt;

  useEffect(() => {
    if (answered) return;
    const controller = new AbortController();
    void fetchProfile(
      autonomousSourcingResultProfilePath(roleId, resultId),
      controller.signal,
    ).then((answer) => {
      if (answer !== null) setKept({ answer, attempt, key });
    });
    return () => controller.abort();
  }, [answered, attempt, key, resultId, roleId]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { retry, state: answered ? kept.answer : loading };
}

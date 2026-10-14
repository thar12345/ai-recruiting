"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type {
  CandidateReviewProfile,
  SourcingReviewFacetsProfile,
} from "@provena/application";

import { sourcingProfileResponseSchema } from "@/features/roles/sourcing-profile-contract";

/** What the detail pane draws for the selected candidate's profile. */
export type CandidateProfileState =
  | Readonly<{ status: "loaded"; profile: CandidateReviewProfile }>
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "unavailable" }>;

type Entry = Exclude<CandidateProfileState, Readonly<{ status: "loading" }>>;

/** What was read. A `retryable` answer is one a second request could change: a
 * server error, a lost connection, a session that has ended. */
type Answer = Readonly<{ entry: Entry; retryable: boolean }>;

/** The profile a page was rendered with, and whose it is. */
export type CandidateProfileSeed = Readonly<{
  profile: SourcingReviewFacetsProfile;
  resultId: string;
}>;

const unavailable: Entry = Object.freeze({ status: "unavailable" });
const refused: Answer = Object.freeze({ entry: unavailable, retryable: false });
const failed: Answer = Object.freeze({ entry: unavailable, retryable: true });

function answerOf(response: SourcingReviewFacetsProfile): Answer {
  return response.status === "loaded"
    ? Object.freeze({
        entry: Object.freeze({
          profile: response.profile,
          status: "loaded" as const,
        }),
        retryable: false,
      })
    : refused;
}

/** The profile as the route answers, or null when the request was cancelled.
 * A refusal, a missing candidate and an answer that breaks the contract are
 * things a second request would meet again. A server error, a lost connection
 * or a body that is not JSON (a login page, say) may not be. */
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
        ? refused
        : failed;
    }
    const body: unknown = await response.json();
    const parsed = sourcingProfileResponseSchema.safeParse(body);
    return parsed.success ? answerOf(parsed.data) : refused;
  } catch {
    return signal.aborted ? null : failed;
  }
}

type Flight = { controller: AbortController; selected: boolean };

/**
 * The Focus view's selected candidate's saved profile. A Focus page carries
 * none in its rows: it opens with the selected candidate's (`seed`), and any
 * other is read from the profile route as it is chosen, then kept for the life
 * of the view. Once the selected profile is in hand the next candidate to
 * decide is read ahead, so Approve and next shows a profile that is already
 * there.
 *
 * A request for a candidate the Member has moved off is cancelled; one made
 * ahead of time is kept, because the Member is likely to arrive. A refusal is
 * remembered as unavailable. A failure that might pass (a server error, a lost
 * connection) shows as unavailable too, and is asked again only when the
 * Member chooses that candidate again, never on a timer or a redraw.
 */
export function useCandidateProfile({
  nextResultId,
  resultId,
  roleId,
  runId,
  seed,
}: Readonly<{
  /** The candidate to read ahead, null for none. */
  nextResultId: string | null;
  /** The selected candidate, null when none is shown. */
  resultId: string | null;
  roleId: string;
  runId: string;
  seed: CandidateProfileSeed | null;
}>): CandidateProfileState {
  const [entries, setEntries] = useState<ReadonlyMap<string, Answer>>(() =>
    seed === null
      ? new Map()
      : new Map([[seed.resultId, answerOf(seed.profile)]]),
  );
  const flights = useRef(new Map<string, Flight>());

  // A page the server rendered again can name a profile this view has not
  // seen; it is kept without a request.
  if (seed !== null && !entries.has(seed.resultId)) {
    setEntries((previous) =>
      new Map(previous).set(seed.resultId, answerOf(seed.profile)),
    );
  }

  const read = useCallback(
    (id: string, selected: boolean) => {
      const flight: Flight = { controller: new AbortController(), selected };
      flights.current.set(id, flight);
      void fetchProfile(
        `/api/roles/${roleId}/sourcing/profile?run=${runId}&result=${id}`,
        flight.controller.signal,
      ).then((answer) => {
        if (flights.current.get(id) === flight) flights.current.delete(id);
        if (answer === null) return;
        // A read-ahead that failed leaves nothing: choosing that candidate
        // asks again, and records the failure then.
        if (answer.entry.status === "unavailable" && !flight.selected) return;
        setEntries((previous) => new Map(previous).set(id, answer));
      });
    },
    [roleId, runId],
  );

  const selected = resultId === null ? undefined : entries.get(resultId);
  const selectedKnown = selected !== undefined;
  const selectedRetryable = selected?.retryable === true;
  const selectedLoaded = selected?.entry.status === "loaded";
  const nextKnown = nextResultId !== null && entries.has(nextResultId);
  const lastChosen = useRef<string | null>(null);

  useEffect(() => {
    const chosenAgain = lastChosen.current !== resultId;
    lastChosen.current = resultId;
    if (resultId === null) return;
    // An answer is final, but for a failure that might pass: that is asked
    // again when the Member comes back to the candidate, and not before.
    if (selectedKnown && !(selectedRetryable && chosenAgain)) return;
    const open = flights.current;
    const ahead = open.get(resultId);
    if (ahead === undefined) read(resultId, true);
    else ahead.selected = true;
    return () => {
      const flight = open.get(resultId);
      if (flight?.selected !== true) return;
      flight.controller.abort();
      open.delete(resultId);
    };
  }, [read, resultId, selectedKnown, selectedRetryable]);

  useEffect(() => {
    if (nextResultId === null || nextKnown || !selectedLoaded) return;
    if (flights.current.has(nextResultId)) return;
    read(nextResultId, false);
  }, [nextKnown, nextResultId, read, selectedLoaded]);

  useEffect(() => {
    const open = flights.current;
    return () => {
      for (const flight of open.values()) flight.controller.abort();
      open.clear();
    };
  }, []);

  if (resultId === null) return unavailable;
  return selected?.entry ?? Object.freeze({ status: "loading" as const });
}

"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useTranslations } from "next-intl";

import { JobStatusCard } from "@/features/chat/components/job-status-card";
import { executedRunId } from "@/features/chat/job-watch-view-model";
import {
  ProposedActionCardView,
  type ProposedActionBodyState,
  type ProposedActionCardLoad,
  type ProposedActionNotice,
  type ProposedActionOutcomeKind,
  type SearchApproval,
} from "@/features/chat/components/proposed-action-card-view";
import type { LoadProposedActionState } from "@/features/chat/proposal-action-state";
import {
  confirmProposedActionAction,
  dismissProposedActionAction,
  loadProposedActionAction,
} from "@/features/chat/proposal-actions";

const tickMilliseconds = 1_000;
// Waiting for a click that holds the proposal, or retrying a read that failed,
// backs off from 2 seconds to a 30 second cap and gives up after 90 seconds:
// the confirming lease is 60, so by then an owner who can act has Confirm back
// and anyone else will not get it by waiting.
const pollBaseMilliseconds = 2_000;
const pollCapMilliseconds = 30_000;
const pollBudgetMilliseconds = 90_000;

function formWith(fields: Readonly<Record<string, string>>): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries(fields)) formData.set(name, value);
  return formData;
}

async function readProposal(
  proposalId: string,
): Promise<LoadProposedActionState> {
  try {
    return await loadProposedActionAction(formWith({ proposalId }));
  } catch {
    return { code: "unavailable", status: "error" };
  }
}

/**
 * A proposed change and the two things the Member can do about it. The card
 * reads its live state from the database, never from the stream: the stream
 * carried the proposal once, and the proposal may since have been confirmed in
 * another tab, expired or gone stale. Confirm is bound to the hash the card read
 * and carries a key minted once per card, so a repeated click is the same click.
 */
export function ProposedActionCard({
  children,
  itemLabels,
  onSend,
  outcomeKind,
  proposalId,
  searchApproval,
  sendDisabled,
}: Readonly<{
  children: ReactNode | ((state: ProposedActionBodyState) => ReactNode);
  itemLabels?: Readonly<Record<string, string>> | undefined;
  onSend: (message: string) => void;
  /** Whose words describe how the proposal ended; the search's are the default. */
  outcomeKind?: ProposedActionOutcomeKind | undefined;
  proposalId: string;
  /** Set for a search proposal, which is approved and can be changed. */
  searchApproval?: SearchApproval | undefined;
  sendDisabled: boolean;
}>) {
  const t = useTranslations("Product.Chat.proposal");
  const [load, setLoad] = useState<ProposedActionCardLoad>({
    kind: "loading",
  });
  const [excluded, setExcluded] = useState<readonly string[]>([]);
  const [notice, setNotice] = useState<ProposedActionNotice | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const [submitting, setSubmitting] = useState<"confirm" | "dismiss" | null>(
    null,
  );
  const [loadFailures, setLoadFailures] = useState(0);
  const confirmKey = useRef<string | null>(null);
  const received = useRef({ at: 0, remainingMs: 0 });
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const hasLoaded = useRef(false);
  const failuresRef = useRef(0);

  const apply = useCallback(
    (state: Awaited<ReturnType<typeof readProposal>>) => {
      if (!mounted.current) return;
      if (state.status === "error") {
        // A card the Member has seen stays as it was when a read fails for a
        // moment; the retry below replaces it only if reads keep failing.
        if (hasLoaded.current && state.code === "unavailable") {
          failuresRef.current += 1;
          setLoadFailures(failuresRef.current);
          return;
        }
        failuresRef.current = 0;
        setLoadFailures(0);
        setLoad({ kind: "failed" });
        return;
      }
      hasLoaded.current = true;
      failuresRef.current = 0;
      setLoadFailures(0);
      received.current = {
        at: performance.now(),
        remainingMs: state.proposal.remainingMs,
      };
      setRemainingMs(state.proposal.remainingMs);
      // Left-out items are the Member's own choice while it is pending, and the
      // first confirmation's once it is not.
      if (state.proposal.status !== "pending") {
        setExcluded(state.proposal.excludedItemKeys);
      }
      setLoad({ kind: "loaded", view: state.proposal });
    },
    [],
  );

  const refresh = useCallback(async () => {
    apply(await readProposal(proposalId));
  }, [apply, proposalId]);

  useEffect(() => {
    mounted.current = true;
    void readProposal(proposalId).then(apply);
    return () => {
      mounted.current = false;
    };
  }, [apply, proposalId]);

  const status = load.kind === "loaded" ? load.view.status : null;

  // Count down from the database's clock, and look again when time is up so the
  // card shows what the database made of it.
  useEffect(() => {
    if (status !== "pending") return;
    const timer = setInterval(() => {
      const left = Math.max(
        0,
        received.current.remainingMs -
          (performance.now() - received.current.at),
      );
      setRemainingMs(left);
      if (left === 0) {
        clearInterval(timer);
        void refresh();
      }
    }, tickMilliseconds);
    return () => {
      clearInterval(timer);
    };
  }, [refresh, status]);

  const waitingForAnotherClick =
    load.kind === "loaded" &&
    load.view.status === "confirming" &&
    !load.view.canConfirm &&
    notice !== "archived" &&
    notice !== "gate_closed";
  const polling = waitingForAnotherClick || loadFailures > 0;

  // Another click, here or in another tab, holds the proposal, or the last read
  // failed: look again, backing off. Once the budget is spent a card that could
  // not be read says so; one that is only waiting stays as it is.
  useEffect(() => {
    if (!polling) return;
    const startedAt = performance.now();
    const delayFor = (attempt: number) =>
      Math.min(pollCapMilliseconds, pollBaseMilliseconds * 2 ** attempt);
    let attempt = 0;
    let nextAt = startedAt + delayFor(attempt);
    let reading = false;
    let stopped = false;
    const stop = () => {
      stopped = true;
      clearInterval(timer);
      if (mounted.current && failuresRef.current > 0) {
        failuresRef.current = 0;
        setLoadFailures(0);
        setLoad({ kind: "failed" });
      }
    };
    const timer = setInterval(() => {
      if (reading || stopped || performance.now() < nextAt) return;
      reading = true;
      void refresh().then(() => {
        reading = false;
        if (stopped) return;
        attempt += 1;
        nextAt = performance.now() + delayFor(attempt);
        if (nextAt - startedAt > pollBudgetMilliseconds) stop();
      });
    }, tickMilliseconds);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [polling, refresh]);

  async function confirm() {
    if (inFlight.current || load.kind !== "loaded") return;
    inFlight.current = true;
    setSubmitting("confirm");
    setNotice(null);
    confirmKey.current ??= crypto.randomUUID();
    let state: Awaited<ReturnType<typeof confirmProposedActionAction>>;
    try {
      state = await confirmProposedActionAction(
        formWith({
          confirmKey: confirmKey.current,
          excludedItemKeys: excluded.join(","),
          expectedPayloadSha256: load.view.payloadSha256,
          proposalId,
        }),
      );
    } catch {
      state = { code: "unavailable", status: "error" };
    }
    inFlight.current = false;
    if (!mounted.current) return;
    setSubmitting(null);
    setNotice(state.status === "error" ? state.code : null);
    await refresh();
  }

  async function dismiss() {
    if (inFlight.current || load.kind !== "loaded") return;
    inFlight.current = true;
    setSubmitting("dismiss");
    setNotice(null);
    let state: Awaited<ReturnType<typeof dismissProposedActionAction>>;
    try {
      state = await dismissProposedActionAction(
        formWith({
          expectedLockVersion: load.view.lockVersion,
          proposalId,
        }),
      );
    } catch {
      state = { code: "unavailable", status: "error" };
    }
    inFlight.current = false;
    if (!mounted.current) return;
    setSubmitting(null);
    setNotice(state.status === "error" ? state.code : null);
    await refresh();
  }

  function toggleItem(key: string) {
    setExcluded((current) =>
      current.includes(key)
        ? current.filter((candidate) => candidate !== key)
        : [...current, key],
    );
  }

  // A search that started is followed under its card, where it was confirmed.
  const runId = load.kind === "loaded" ? executedRunId(load.view) : null;

  return (
    <>
      <ProposedActionCardView
        excludedItemKeys={excluded}
        itemLabels={itemLabels}
        load={load}
        notice={notice}
        outcomeKind={outcomeKind}
        onConfirm={() => void confirm()}
        onDismiss={() => void dismiss()}
        onProposeAgain={() => {
          onSend(t("proposeAgainMessage"));
        }}
        onRetry={() => {
          hasLoaded.current = false;
          setLoad({ kind: "loading" });
          void refresh();
        }}
        onToggleItem={toggleItem}
        remainingMs={remainingMs}
        searchApproval={searchApproval}
        sendDisabled={sendDisabled}
        submitting={submitting}
      >
        {children}
      </ProposedActionCardView>
      {runId === null ? null : <JobStatusCard runId={runId} />}
    </>
  );
}

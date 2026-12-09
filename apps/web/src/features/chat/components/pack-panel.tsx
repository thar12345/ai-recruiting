"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import type { Route } from "next";
import { XIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  PackPanelLoading,
  PackPanelRefusal,
  PackPanelView,
} from "@/features/chat/components/pack-panel-view";
import {
  packPanelPath,
  packPanelResponseSchema,
  type PackPanelResponse,
  type PackPanelRow,
  type PackPanelTab,
} from "@/features/chat/pack-panel-contract";
import {
  approveCandidateFromPackAction,
  rejectCandidateFromPackAction,
  switchCandidateToApprovedFromPackAction,
  switchCandidateToRejectedFromPackAction,
} from "@/features/chat/pack-decision-actions";
import { usePackPanelHost } from "@/features/chat/pack-panel-host";
import {
  movedSelection,
  nextSelection,
  packPanelPosition,
  packPanelRowState,
} from "@/features/chat/pack-panel-view-model";
import { usePackPanelShortcuts } from "@/features/chat/use-pack-panel-shortcuts";
import {
  CandidateDecisionSavesProvider,
  useCandidateDecisionSaves,
  type CandidateDecisionActions,
  type CandidateDecisionActor,
} from "@/features/roles/components/candidate-review/candidate-decision-saves";
import type { SourcingResultsDecisionPresentation } from "@/features/roles/sourcing-results-view-model";

const packActions: CandidateDecisionActions = Object.freeze({
  approve: approveCandidateFromPackAction,
  reject: rejectCandidateFromPackAction,
  switchToApproved: switchCandidateToApprovedFromPackAction,
  switchToRejected: switchCandidateToRejectedFromPackAction,
});

/** A phone and a narrow window fill the screen; this is the width the panel docks at. */
const dockedQuery = "(min-width: 80rem)";

export function useDocked(): boolean {
  const [docked, setDocked] = useState(false);
  useEffect(() => {
    const query = matchMedia(dockedQuery);
    const sync = () => setDocked(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return docked;
}

type Load =
  | Readonly<{ status: "error" | "loading" | "not_found" | "not_ready" }>
  | Readonly<{
      data: PackPanelResponse;
      loadMore: "failed" | "idle" | "loading";
      status: "ready";
    }>;

const loadingState: Load = Object.freeze({ status: "loading" });

async function fetchTab(
  url: string,
  signal: AbortSignal,
): Promise<
  | Readonly<{ data: PackPanelResponse; status: "ready" }>
  | Readonly<{ status: "error" | "not_found" | "not_ready" }>
  | null
> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    });
    if (!response.ok) {
      if (response.status === 403 || response.status === 404)
        return { status: "not_found" };
      return { status: response.status === 409 ? "not_ready" : "error" };
    }
    const parsed = packPanelResponseSchema.safeParse(await response.json());
    return parsed.success
      ? { data: parsed.data, status: "ready" }
      : { status: "error" };
  } catch {
    return signal.aborted ? null : { status: "error" };
  }
}

/** The shown rows with a page of more rows added; a row stays where it was first found. */
function appendRows(
  data: PackPanelResponse,
  more: PackPanelResponse,
): PackPanelResponse {
  const seen = new Set(data.rows.map((row) => row.resultId));
  return {
    ...more,
    rows: [...data.rows, ...more.rows.filter((row) => !seen.has(row.resultId))],
    suppressedResultIds: [
      ...new Set([...data.suppressedResultIds, ...more.suppressedResultIds]),
    ],
  };
}

/**
 * The pack side panel: it reads the tab the URL names, shows it, and decides
 * through the pack actions. It docks beside the chat from `xl` and is a modal
 * sheet below it; the chat stays usable beside the docked panel. Nothing here
 * calls a provider: it reads stored candidates and writes Member decisions.
 */
export function PackPanel({
  actor,
  conversationId,
}: Readonly<{ actor: CandidateDecisionActor; conversationId: string }>) {
  const host = usePackPanelHost();
  const docked = useDocked();
  const t = useTranslations("Product.Chat.packPanel");
  const common = useTranslations("Product.Common");
  const headingId = useId();
  const root = useRef<HTMLDivElement>(null);
  const location = host?.location ?? null;
  const [load, setLoad] = useState<Load>(loadingState);
  const [silentTick, setSilentTick] = useState(0);
  const lastKey = useRef<string | null>(null);
  // The page "Show more" is reading, so an answer that arrives after the panel
  // moved to another pack or tab (or closed) is dropped, not added to the new view.
  const moreRead = useRef<AbortController | null>(null);
  useEffect(() => () => moreRead.current?.abort(), []);

  const packId = location?.packId ?? null;
  const roleId = location?.roleId ?? null;
  const tab = location?.tab ?? "matches";
  const toolCallId = location?.toolCallId ?? null;
  const key = `${conversationId}|${packId}|${roleId}|${toolCallId}|${tab}`;

  useEffect(() => {
    if (packId === null || roleId === null || toolCallId === null) return;
    const keyChanged = lastKey.current !== key;
    lastKey.current = key;
    if (keyChanged) {
      moreRead.current?.abort();
      setLoad(loadingState);
    }
    const controller = new AbortController();
    void fetchTab(
      packPanelPath(conversationId, packId, {
        page: 1,
        roleId,
        tab,
        toolCallId,
      }),
      controller.signal,
    ).then((answer) => {
      if (answer === null) return;
      // A quiet reload that fails leaves the pack as it was shown.
      if (answer.status !== "ready") {
        if (keyChanged) setLoad(answer);
        return;
      }
      setLoad({ data: answer.data, loadMore: "idle", status: "ready" });
    });
    return () => controller.abort();
  }, [conversationId, key, packId, roleId, silentTick, tab, toolCallId]);

  // A docked panel does not take focus the way a sheet does, so the first
  // reading of a pack moves it to the chosen candidate: the keys work from there.
  const focusedPack = useRef<string | null>(null);
  const ready = load.status === "ready";
  useEffect(() => {
    if (!docked || !ready || packId === null) return;
    if (focusedPack.current === packId) return;
    focusedPack.current = packId;
    const target =
      root.current?.querySelector<HTMLElement>('button[aria-current="true"]') ??
      root.current;
    target?.focus();
  }, [docked, packId, ready]);
  useEffect(() => {
    if (packId === null) focusedPack.current = null;
  }, [packId]);

  const retry = useCallback(() => {
    setLoad(loadingState);
    setSilentTick((tick) => tick + 1);
  }, []);
  const reload = useCallback(() => setSilentTick((tick) => tick + 1), []);

  const showMore = useCallback(() => {
    if (
      load.status !== "ready" ||
      packId === null ||
      roleId === null ||
      toolCallId === null
    )
      return;
    const { data } = load;
    if (!data.pagination.hasNext || load.loadMore === "loading") return;
    setLoad({ ...load, loadMore: "loading" });
    moreRead.current?.abort();
    const read = new AbortController();
    moreRead.current = read;
    void fetchTab(
      packPanelPath(conversationId, packId, {
        page: data.pagination.page + 1,
        roleId,
        tab,
        toolCallId,
      }),
      read.signal,
    ).then((answer) => {
      if (read.signal.aborted) return;
      setLoad((current) =>
        current.status !== "ready" || current.data.packId !== data.packId
          ? current
          : answer?.status === "ready"
            ? {
                data: appendRows(current.data, answer.data),
                loadMore: "idle",
                status: "ready",
              }
            : { ...current, loadMore: "failed" },
      );
    });
  }, [conversationId, load, packId, roleId, tab, toolCallId]);

  if (host === null || location === null) return null;
  const title =
    load.status === "ready"
      ? t("title", { run: load.data.run.runNumber })
      : t("titleFallback");
  const body =
    load.status === "loading" ? (
      <PackPanelLoading />
    ) : load.status === "ready" ? (
      <CandidateDecisionSavesProvider
        actions={packActions}
        actor={actor}
        rows={load.data.rows}
      >
        <PackPanelBody
          conversationId={conversationId}
          data={load.data}
          docked={docked}
          loadMore={load.loadMore}
          onReload={reload}
          onShowMore={showMore}
          root={root}
        />
      </CandidateDecisionSavesProvider>
    ) : (
      <PackPanelRefusal
        kind={load.status}
        onRetry={load.status === "error" ? retry : null}
      />
    );

  if (docked) {
    return (
      <aside
        aria-labelledby={headingId}
        className="flex min-h-0 min-w-0 flex-1 flex-col border-l bg-card"
        id="pack-panel"
      >
        <header className="flex items-center gap-2 border-b px-4 py-3">
          <h2
            className="min-w-0 flex-1 font-heading type-overlay-title font-semibold break-words"
            id={headingId}
          >
            {title}
          </h2>
          <Button
            aria-label={common("close")}
            onClick={host.closePack}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" />
          </Button>
        </header>
        <div
          className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 outline-none"
          ref={root}
          tabIndex={-1}
        >
          {body}
        </div>
      </aside>
    );
  }
  return (
    <Sheet
      onOpenChange={(open) => {
        if (!open) host.closePack();
      }}
      open
    >
      <SheetContent
        className="gap-0 data-[side=right]:w-full motion-reduce:transition-none data-[side=right]:sm:max-w-3xl"
        closeLabel={common("close")}
        finalFocus={host.openerRef}
        id="pack-panel"
        side="right"
      >
        <SheetHeader className="border-b p-4 pr-12">
          <SheetTitle className="break-words">{title}</SheetTitle>
          <SheetDescription className="break-words">
            {load.status === "ready"
              ? t("description", { thread: load.data.run.threadNumber })
              : t("loading")}
          </SheetDescription>
        </SheetHeader>
        <div
          className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4"
          ref={root}
        >
          {body}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Everything that needs the decision queue: the rows, their selection, the counts and the keys. */
function PackPanelBody({
  conversationId,
  data,
  docked,
  loadMore,
  onReload,
  onShowMore,
  root,
}: Readonly<{
  conversationId: string;
  data: PackPanelResponse;
  docked: boolean;
  loadMore: "failed" | "idle" | "loading";
  onReload: () => void;
  onShowMore: () => void;
  root: React.RefObject<HTMLDivElement | null>;
}>) {
  const host = usePackPanelHost();
  const saves = useCandidateDecisionSaves();
  const approve = useRef<HTMLButtonElement>(null);
  const reject = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<string | null>(null);
  // A docked panel may be too narrow for the list and the candidate side by
  // side, and then it shows the candidate: the keys move the choice, and Back
  // returns to the list.
  const [detailOpen, setDetailOpen] = useState(
    docked || host?.location?.candidateId != null,
  );
  const location = host?.location ?? null;
  const turnId =
    location === null ? null : (host?.turnIdOf(location.toolCallId) ?? null);
  const canDecide = !data.readOnly && data.bound && turnId !== null;
  const suppressed = useMemo(
    () => new Set(data.suppressedResultIds),
    [data.suppressedResultIds],
  );

  // A row decided here leaves the undecided tabs at once, and returns if the
  // server refuses it (a refused decision is not in `decidedIds`).
  const decidedHere = (row: PackPanelRow) =>
    row.review?.decision == null && saves.decidedIds.has(row.resultId);
  const rows = data.rows.filter((row) => !decidedHere(row));
  const hereRows = data.rows.filter(decidedHere);
  const approvedHere = hereRows.filter(
    (row) => saves.decisionFor(row.resultId)?.action === "approve",
  ).length;
  const counts = {
    aboveBudget:
      (data.counts.aboveBudget ?? 0) -
      (data.tab === "above_budget" ? hereRows.length : 0),
    decided: data.counts.decided + hereRows.length,
    matches:
      data.counts.matches - (data.tab === "matches" ? hereRows.length : 0),
    nearMisses:
      data.counts.nearMisses -
      (data.tab === "near_misses" ? hereRows.length : 0),
    previouslySeen:
      data.counts.previouslySeen -
      (data.tab === "previously_seen" ? hereRows.length : 0),
  };

  const selectedId =
    rows.find((row) => row.resultId === location?.candidateId)?.resultId ??
    rows.find(
      (row) =>
        packPanelRowState(row, suppressed, saves.decidedIds) === "reviewable",
    )?.resultId ??
    rows[0]?.resultId ??
    null;

  const select = useCallback(
    (resultId: string | null, focus: boolean) => {
      host?.setPlace({ candidateId: resultId });
      if (resultId !== null) {
        setDetailOpen(true);
        if (focus) focusRow.current = resultId;
      }
    },
    [host],
  );

  // Focus follows the selection the keys moved, once the list has drawn.
  useEffect(() => {
    const id = focusRow.current;
    if (id === null) return;
    focusRow.current = null;
    root.current
      ?.querySelector<HTMLElement>(`button[data-result-id="${id}"]`)
      ?.focus();
  });

  // After the saves settle, read the tab again so counts and rows are the
  // server's own.
  const pending = saves.anyPending;
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending) onReload();
    wasPending.current = pending;
  }, [onReload, pending]);

  // A refused decision returns the candidate to the list and to the detail.
  const refused = rows.find(
    (row) => saves.refusalFor(row.resultId) !== null,
  )?.resultId;
  const shownRefusal = useRef<string | null>(null);
  useEffect(() => {
    if (refused !== undefined && shownRefusal.current !== refused) {
      shownRefusal.current = refused;
      select(refused, false);
    }
    if (refused === undefined) shownRefusal.current = null;
  }, [refused, select]);

  const reviewable = (row: PackPanelRow) =>
    packPanelRowState(row, suppressed, saves.decidedIds) === "reviewable";
  const afterDecision = (resultId: string) =>
    select(
      nextSelection(
        rows,
        resultId,
        (row) => row.resultId !== resultId && reviewable(row),
      ),
      true,
    );

  usePackPanelShortcuts(root, {
    onApprove: () => approve.current?.click(),
    onEscape: docked ? (host?.closePack ?? null) : null,
    onMove: (delta) => select(movedSelection(rows, selectedId, delta), true),
    onReject: () => reject.current?.click(),
  });

  const presentationFor = (
    row: PackPanelRow,
  ): SourcingResultsDecisionPresentation | null => {
    const position = packPanelPosition(rows, row.resultId);
    if (
      !canDecide ||
      host === null ||
      location === null ||
      turnId === null ||
      position === null ||
      row.band === null ||
      row.review === null
    )
      return null;
    return {
      band: row.band,
      cardOrdinal: position.cardOrdinal,
      cardsShown: position.cardsShown,
      conversationId,
      kind: "pack_panel",
      promptVersionId: row.review.strategyVersionId,
      toolCallId: location.toolCallId,
      turnId,
    };
  };

  return (
    <PackPanelView
      approveTriggerRef={approve}
      canDecide={canDecide}
      counts={counts}
      data={data}
      detailOpen={detailOpen}
      docked={docked}
      loadMore={{
        failed: loadMore === "failed",
        loading: loadMore === "loading",
        onLoadMore: data.pagination.hasNext ? onShowMore : null,
      }}
      noTurn={!data.readOnly && (!data.bound || turnId === null)}
      onBack={() => setDetailOpen(false)}
      onConfirm={afterDecision}
      onSelect={(resultId) => select(resultId, false)}
      onSkip={() => {
        const next = movedSelection(rows, selectedId, 1);
        if (next !== null && next !== selectedId) select(next, true);
      }}
      onTabChange={(tab: PackPanelTab) => {
        setDetailOpen(docked);
        host?.setPlace({ candidateId: null, tab });
      }}
      outreachApprovedHere={data.tab === "previously_seen" ? 0 : approvedHere}
      presentationFor={presentationFor}
      rejectTriggerRef={reject}
      rows={rows}
      selectedId={selectedId}
      candidatesHref={`/roles/${data.roleId}/candidates` as Route}
      suppressedResultIds={suppressed}
    />
  );
}

"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { CampaignBodyModel, CampaignSourceNode } from "@provena/domain";

export type SequenceBodyDraft = Readonly<{
  source: readonly CampaignSourceNode[];
  markup: string;
}>;
export type SequenceDraft = Readonly<{
  steps: readonly Readonly<{ key: string; initialBody: CampaignBodyModel }>[];
  subject: string;
  dayOffsets: Readonly<Record<string, string>>;
  bodies: Readonly<Record<string, SequenceBodyDraft>>;
  previews: Readonly<
    Record<string, Readonly<{ model: CampaignBodyModel; renderable: boolean }>>
  >;
  versionId: string | null;
  lockVersion: string | null;
}>;

const maximumDrafts = 10;
const maximumCharacters = 500_000;

/** Ephemeral browser editing state, never saved campaign copy. No dirty draft
 * is evicted to make room for another. Capacity refusals remain visible. */
export function createSequenceDraftStore() {
  const drafts = new Map<string, SequenceDraft>();
  const listeners = new Set<() => void>();
  let unretained: Readonly<{ campaignId: string }> | null = null;
  function snapshot(id: string | null) {
    return id === null
      ? null
      : (drafts.get(id) ?? (unretained?.campaignId === id ? unretained : null));
  }
  function report(id: string | null) {
    const changed = unretained?.campaignId !== id;
    // A refused edit still gets an identity: a late save must not clear its
    // warning or mistake a newer oversized draft for the one it submitted.
    unretained = id === null ? null : { campaignId: id };
    if (!changed) return;
    for (const listener of listeners) listener();
  }
  return {
    snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    unavailable(id: string | null) {
      return id !== null && id === unretained?.campaignId;
    },
    read(id: string | null): SequenceDraft | null {
      return id === null ? null : (drafts.get(id) ?? null);
    },
    write(id: string | null, draft: SequenceDraft) {
      if (id === null) return;
      if (
        JSON.stringify(draft).length > maximumCharacters ||
        (!drafts.has(id) && drafts.size >= maximumDrafts)
      ) {
        drafts.delete(id);
        report(id);
        return;
      }
      drafts.set(id, draft);
      if (unretained?.campaignId === id) report(null);
    },
    remove(id: string | null, expected?: ReturnType<typeof snapshot>) {
      if (id === null) return true;
      if (expected !== undefined && snapshot(id) !== expected) return false;
      drafts.delete(id);
      if (unretained?.campaignId === id) report(null);
      return true;
    },
    clear() {
      drafts.clear();
      report(null);
    },
  };
}

const DraftContext = createContext<ReturnType<
  typeof createSequenceDraftStore
> | null>(null);

export function SequenceDraftProvider({
  memberId,
  children,
}: {
  memberId: string;
  children: ReactNode;
}) {
  return <MemberDrafts key={memberId}>{children}</MemberDrafts>;
}

function MemberDrafts({ children }: { children: ReactNode }) {
  const [store] = useState(createSequenceDraftStore);
  useEffect(() => {
    return () => {
      store.clear();
    };
  }, [store]);
  return <DraftContext value={store}>{children}</DraftContext>;
}

export function useSequenceDraftStore() {
  return useContext(DraftContext);
}

const noSubscription = () => () => undefined;
const available = () => false;
export function useSequenceDraftUnavailable(campaignId: string | null) {
  const store = useSequenceDraftStore();
  return useSyncExternalStore(
    store?.subscribe ?? noSubscription,
    () => store?.unavailable(campaignId) ?? false,
    available,
  );
}

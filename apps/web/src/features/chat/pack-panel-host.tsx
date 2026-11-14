"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import { useSearchParams } from "next/navigation";

import type { PackPanelTab } from "@/features/chat/pack-panel-contract";
import {
  parsePackPanelLocation,
  writePackPanelLocation,
  type PackPanelLocation,
} from "@/features/chat/pack-panel-url";

/** The pack a card opens: the run, its Role and the tool call whose card it is. */
export type PackOpener = Readonly<{
  packId: string;
  roleId: string;
  toolCallId: string;
}>;

export type PackPanelHost = Readonly<{
  /** Closes the panel: back, when this page opened it, so Back and Close agree. */
  closePack: () => void;
  /** Where the panel is, or null when it is closed. */
  location: PackPanelLocation | null;
  openPack: (opener: PackOpener) => void;
  /** Reads the pack again, for a search that finished or a decision elsewhere. */
  refreshPack: (packId: string) => void;
  /** Bumps for the pack named, so an open panel reads it again. */
  refreshVersion: number;
  /** The control that opened the panel, where focus returns when it closes. */
  openerRef: RefObject<HTMLElement | null>;
  /** Keeps the tab or candidate in the URL without a history entry. */
  setPlace: (
    place: Readonly<{ candidateId?: string | null; tab?: PackPanelTab }>,
  ) => void;
  /** The agent turn that made a tool call this chat holds, or null. */
  turnIdOf: (toolCallId: string) => string | null;
}>;

const PackPanelHostContext = createContext<PackPanelHost | null>(null);

/** The chat's pack panel, or null where none is offered: the specimens, and a
 * teammate reading a shared chat. A card that finds none links to the Sourcing
 * tab instead. */
export function usePackPanelHost(): PackPanelHost | null {
  return useContext(PackPanelHostContext);
}

/**
 * The turn each tool call of a conversation was made in, so a decision made in
 * the panel can name the agent turn of the card it was opened from.
 */
export function toolCallTurns(
  turns: readonly Readonly<{
    blocks: readonly Readonly<{
      part: Readonly<{ call?: Readonly<{ toolCallId: string }>; type: string }>;
    }>[];
    turnId: string;
  }>[],
): ReadonlyMap<string, string> {
  const turnOf = new Map<string, string>();
  for (const turn of turns) {
    for (const block of turn.blocks) {
      const id = block.part.call?.toolCallId.toLowerCase();
      if (block.part.type === "tool" && id !== undefined && !turnOf.has(id)) {
        turnOf.set(id, turn.turnId);
      }
    }
  }
  return turnOf;
}

/**
 * Owns where the pack panel is. The place lives in the URL's search parameters:
 * opening and closing add a history entry, so Back closes the panel, and
 * choosing a tab or a candidate replaces the current one, so a reload reopens
 * the panel where it was. Next syncs `useSearchParams` with the History API
 * calls made here. Focus returns to the control that opened the panel when it
 * closes, however it closed.
 */
export function PackPanelHostProvider({
  children,
  turnOf,
}: Readonly<{
  children: ReactNode;
  turnOf: ReadonlyMap<string, string>;
}>) {
  const searchParams = useSearchParams();
  const current = useMemo(
    () => parsePackPanelLocation(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );
  const [refresh, setRefresh] = useState({ packId: "", version: 0 });
  const opener = useRef<HTMLElement | null>(null);
  const pushed = useRef(false);
  const wasOpen = useRef(current !== null);

  const navigate = useCallback(
    (next: PackPanelLocation | null, push: boolean) => {
      const href = writePackPanelLocation(location.href, next);
      if (push) history.pushState(null, "", href);
      else history.replaceState(null, "", href);
    },
    [],
  );

  const openPack = useCallback(
    (target: PackOpener) => {
      const active = document.activeElement;
      if (current === null)
        opener.current = active instanceof HTMLElement ? active : null;
      const push = current === null;
      pushed.current = push || pushed.current;
      navigate(
        {
          candidateId: null,
          packId: target.packId.toLowerCase(),
          roleId: target.roleId.toLowerCase(),
          tab: "matches",
          toolCallId: target.toolCallId.toLowerCase(),
        },
        push,
      );
    },
    [current, navigate],
  );

  const closePack = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      history.back();
    } else navigate(null, false);
  }, [navigate]);

  const setPlace = useCallback(
    (place: Readonly<{ candidateId?: string | null; tab?: PackPanelTab }>) => {
      if (current === null) return;
      navigate(
        {
          ...current,
          candidateId:
            place.candidateId === undefined
              ? current.candidateId
              : place.candidateId,
          tab: place.tab ?? current.tab,
        },
        false,
      );
    },
    [current, navigate],
  );

  const refreshPack = useCallback((packId: string) => {
    setRefresh((current) => ({ packId, version: current.version + 1 }));
  }, []);

  // Focus goes back to the opener once the panel is gone, by Close, Esc or Back.
  const open = current !== null;
  useEffect(() => {
    if (wasOpen.current && !open) {
      pushed.current = false;
      const target = opener.current;
      if (target !== null && target.isConnected) target.focus();
    }
    wasOpen.current = open;
  }, [open]);

  const turnIdOf = useCallback(
    (toolCallId: string) => turnOf.get(toolCallId.toLowerCase()) ?? null,
    [turnOf],
  );

  const value = useMemo<PackPanelHost>(
    () => ({
      closePack,
      location: current,
      openPack,
      openerRef: opener,
      refreshPack,
      refreshVersion:
        current !== null && refresh.packId === current.packId
          ? refresh.version
          : 0,
      setPlace,
      turnIdOf,
    }),
    [closePack, current, openPack, refresh, refreshPack, setPlace, turnIdOf],
  );
  return <PackPanelHostContext value={value}>{children}</PackPanelHostContext>;
}

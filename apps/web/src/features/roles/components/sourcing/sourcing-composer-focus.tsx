"use client";

import {
  createContext,
  useContext,
  useMemo,
  useRef,
  type ReactNode,
} from "react";

/**
 * Carries one request across a navigation: the chat list asks for the composer
 * to take focus when it opens a new persona, and the chat that mounts for the
 * new thread honours it. The request lives in a ref because it is an intent,
 * not something to render, and it must survive the remount that a change of
 * thread causes.
 */
type ComposerFocus = Readonly<{
  /** Drops a request whose navigation was refused. */
  cancel: () => void;
  /** True once, if a request was made since the last consume. */
  consume: () => boolean;
  request: () => void;
}>;

const SourcingComposerFocusContext = createContext<ComposerFocus | null>(null);

export function SourcingComposerFocusProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const wanted = useRef(false);
  const value = useMemo<ComposerFocus>(
    () => ({
      cancel: () => {
        wanted.current = false;
      },
      consume: () => {
        const was = wanted.current;
        wanted.current = false;
        return was;
      },
      request: () => {
        wanted.current = true;
      },
    }),
    [],
  );
  return (
    <SourcingComposerFocusContext value={value}>
      {children}
    </SourcingComposerFocusContext>
  );
}

/** Null outside the provider, where nothing asks for or honours focus. */
export function useSourcingComposerFocus(): ComposerFocus | null {
  return useContext(SourcingComposerFocusContext);
}

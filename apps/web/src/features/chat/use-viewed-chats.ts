"use client";

import { useState } from "react";

import { chatIdFromPathname } from "@/features/chat/chat-shell-view-model";

type Viewed = Readonly<{ ids: readonly string[]; signature: string }>;

/**
 * The chats the Member has opened since the sidebar's own data last changed.
 * The chat layout is not read again when the Member moves between chats, so a
 * chat opened here still says unread in the data the layout holds. The Member
 * has seen it, and the database already counts it as viewed, so the sidebar
 * treats it as read until the layout's data changes (a refresh brings the
 * database's own answer, which replaces this one).
 */
export function useViewedChats(
  pathname: string,
  signature: string,
): readonly string[] {
  const openId = chatIdFromPathname(pathname);
  const [state, setState] = useState<Viewed>({
    ids: openId === null ? [] : [openId],
    signature,
  });
  let current = state;
  if (current.signature !== signature) current = { ids: [], signature };
  if (openId !== null && !current.ids.includes(openId))
    current = { ...current, ids: [...current.ids, openId] };
  // Set during render, guarded so it runs once per change: the sanctioned way
  // to derive state from the props and the path.
  if (current !== state) setState(current);
  return current.ids;
}

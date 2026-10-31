"use client";

/**
 * Carries one request across a remount: the chat list asks for the composer to
 * take focus when it opens a new persona, and the chat sends and stops ask for
 * it back once the composer opens again. The request is browser-side UI intent,
 * not state to render, and it has to survive the remount a change of thread
 * causes, which can take the whole screen with it. It therefore lives in the
 * module, which the page keeps for as long as the tab is open.
 *
 * A request is for a particular chat, so it carries who may honour it. A chat
 * takes a ticket the first time it renders, and a request names either the chat
 * that made it or no chat at all (the list, which asks for the chat that does
 * not exist yet). Only the owner, or a chat that first rendered after the
 * request was made, can take it. Without that, a chat already on the page takes
 * a request made for the next one: a New persona clicked before the page has
 * hydrated is replayed after the hydrated chat's render and before its mount
 * effect, the old chat's effect then finds the request and focuses a composer
 * that the navigation replaces a moment later, and the new chat finds nothing.
 *
 * On a phone the list is a drawer that closes once the new chat is in view, and
 * a closing drawer returns focus to its strip. The chat records that it took the
 * request so the drawer can leave focus where the composer put it.
 */
let clock = 0;
let pending: Readonly<{ at: number; owner: number | null }> | null = null;
let honoured = false;

/** The id of the composer's text field, which the drawer hands focus back to. */
export const composerInputId = "sourcing-chat-input";

export const composerFocus = Object.freeze({
  /** Drops a request whose navigation was refused. */
  cancel: (): void => {
    pending = null;
  },
  /** A chat's ticket, taken once as it first renders. */
  enter: (): number => {
    clock += 1;
    return clock;
  },
  /** True once, if a request was made that this chat may honour. */
  consume: (ticket: number): boolean => {
    if (pending === null) return false;
    if (pending.owner !== ticket && ticket <= pending.at) return false;
    pending = null;
    honoured = true;
    return true;
  },
  /** Asks for the composer of the chat holding `owner`, or of the next chat to
   * render when it is null. */
  request: (owner: number | null = null): void => {
    clock += 1;
    pending = { at: clock, owner };
  },
  /** Forgets whether a request was honoured; the drawer calls it as it opens. */
  resetHonoured: (): void => {
    honoured = false;
  },
  /** True once, if a request was honoured since the drawer opened. */
  takeHonoured: (): boolean => {
    const was = honoured;
    honoured = false;
    return was;
  },
});

"use client";

/**
 * Carries one request across a navigation: the chat list asks for the composer
 * to take focus when it opens a new persona, and the chat that mounts for the
 * new thread honours it. The request is browser-side UI intent, not state to
 * render, and it has to survive the remount the change of thread causes, which
 * can take the whole screen with it. It therefore lives in the module, which
 * the page keeps for as long as the tab is open.
 */
let requested = false;

export const composerFocus = Object.freeze({
  /** Drops a request whose navigation was refused. */
  cancel: (): void => {
    requested = false;
  },
  /** True once, if a request was made since the last consume. */
  consume: (): boolean => {
    const was = requested;
    requested = false;
    return was;
  },
  request: (): void => {
    requested = true;
  },
});

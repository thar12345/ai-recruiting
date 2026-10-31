"use client";

/**
 * Carries one request across a remount: the chat list asks for the composer to
 * take focus when it opens a new persona, and the chat sends and stops ask for
 * it back once the composer opens again. The chat that is mounted when the
 * composer can take focus honours it. The request is browser-side UI intent,
 * not state to render, and it has to survive the remount a change of thread
 * causes, which can take the whole screen with it. It therefore lives in the
 * module, which the page keeps for as long as the tab is open.
 *
 * On a phone the list is a drawer that closes once the new chat is in view, and
 * a closing drawer returns focus to its strip. The chat records that it took the
 * request so the drawer can leave focus where the composer put it.
 */
let requested = false;
let honoured = false;

/** The id of the composer's text field, which the drawer hands focus back to. */
export const composerInputId = "sourcing-chat-input";

export const composerFocus = Object.freeze({
  /** Drops a request whose navigation was refused. */
  cancel: (): void => {
    requested = false;
  },
  /** True once, if a request was made since the last consume. */
  consume: (): boolean => {
    const was = requested;
    requested = false;
    if (was) honoured = true;
    return was;
  },
  request: (): void => {
    requested = true;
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

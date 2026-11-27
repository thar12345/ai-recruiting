import { useState } from "react";

/**
 * Open state for a modal that stays mounted, so closing it hands focus back to
 * the button that opened it. Each opening is a new session; keying the modal on
 * it starts every opening with a fresh form.
 */
export function useModalSession() {
  const [session, setSession] = useState(0);
  const [open, setOpen] = useState(false);

  return {
    open,
    session,
    show: () => {
      setSession((current) => current + 1);
      setOpen(true);
    },
    hide: () => setOpen(false),
  };
}

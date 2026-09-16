"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type PendingNavigation = Readonly<{
  link: HTMLAnchorElement;
  href: string;
}>;

/** Mounted only while the sequence is dirty. Link navigation never fires
 * beforeunload, so capture it before Next's handler can unmount the editor.
 * Browser history traversal is deliberately not rewritten or intercepted. */
export function UnsavedSequenceNavigation({
  onDiscard,
}: {
  onDiscard?: () => void;
}) {
  const t = useTranslations("Product.Outreach.sequence.editor.leave");
  const [pending, setPending] = useState<PendingNavigation | null>(null);
  const [confirmed, setConfirmed] = useState<PendingNavigation | null>(null);
  const discarding = useRef<PendingNavigation | null>(null);
  const replayed = useRef<PendingNavigation | null>(null);
  const permitted = useRef<HTMLAnchorElement | null>(null);
  const confirmedClick = useRef<MouseEvent | null>(null);
  const returnFocus = useRef<HTMLAnchorElement | null>(null);
  const stayButton = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    function intercept(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;
      if (permitted.current === link) {
        confirmedClick.current = event;
        return;
      }
      if (
        link.hasAttribute("download") ||
        (link.target && link.target.toLowerCase() !== "_self")
      )
        return;
      const destination = new URL(link.href);
      if (
        destination.origin !== window.location.origin ||
        (destination.pathname === window.location.pathname &&
          destination.search === window.location.search)
      )
        return;

      event.preventDefault();
      event.stopImmediatePropagation();
      returnFocus.current = link;
      setPending({ link, href: link.href });
    }
    function warn(event: BeforeUnloadEvent) {
      // Read the final event state: Next (or another handler) can cancel the
      // browser's default action after capture. Only an unhandled, confirmed
      // native navigation may consume this one-use unload permission.
      const click = confirmedClick.current;
      confirmedClick.current = null;
      if (click !== null && !click.defaultPrevented) return;
      event.preventDefault();
    }
    document.addEventListener("click", intercept, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("click", intercept, true);
      window.removeEventListener("beforeunload", warn);
    };
  }, []);

  useEffect(() => {
    if (confirmed === null || replayed.current === confirmed) return;
    replayed.current = confirmed;
    const { link, href } = confirmed;
    // A refreshed or removed link must not turn confirmation of one destination
    // into permission to visit a different one.
    if (!link.isConnected || link.href !== href) return;
    onDiscard?.();
    permitted.current = link;
    try {
      link.click();
    } finally {
      permitted.current = null;
    }
  }, [confirmed, onDiscard]);

  return (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) {
          discarding.current = null;
          setPending(null);
        }
      }}
      onOpenChangeComplete={(open) => {
        if (!open && discarding.current !== null) {
          setConfirmed(discarding.current);
          discarding.current = null;
        }
      }}
    >
      <DialogContent
        closeLabel={t("close")}
        initialFocus={stayButton}
        finalFocus={returnFocus}
      >
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose
            render={<Button ref={stayButton} type="button" variant="outline" />}
          >
            {t("stay")}
          </DialogClose>
          <Button
            type="button"
            onClick={() => {
              discarding.current = pending;
              setPending(null);
            }}
          >
            {t("discard")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

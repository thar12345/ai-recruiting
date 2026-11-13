"use client";

import { useEffect } from "react";

type DocumentTitleProps = {
  children: string;
};

export function DocumentTitle({ children }: DocumentTitleProps) {
  useEffect(() => {
    const previousTitle = document.title;

    document.title = children;

    // A page streamed in below a Suspense boundary can hydrate before the
    // head's own `<title>`. React then finds the text this effect wrote where it
    // expects the server's, and writes the previous title back over it. That
    // one write is undone here, once, so the page keeps its title.
    const restoreAfterHydration = new MutationObserver(() => {
      if (document.title !== previousTitle) return;
      restoreAfterHydration.disconnect();
      document.title = children;
    });
    restoreAfterHydration.observe(document.head, {
      characterData: true,
      childList: true,
      subtree: true,
    });

    return () => {
      restoreAfterHydration.disconnect();
      if (document.title === children) {
        document.title = previousTitle;
      }
    };
  }, [children]);

  return null;
}

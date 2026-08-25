"use client";

import { useEffect } from "react";

type DocumentTitleProps = {
  children: string;
};

export function DocumentTitle({ children }: DocumentTitleProps) {
  useEffect(() => {
    const previousTitle = document.title;

    document.title = children;

    return () => {
      if (document.title === children) {
        document.title = previousTitle;
      }
    };
  }, [children]);

  return null;
}

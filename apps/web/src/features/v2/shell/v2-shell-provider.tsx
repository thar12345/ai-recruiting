"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";

const toastDurationMs = 5000;

type V2ShellValue = {
  heldReplyCount: number;
  setHeldReplyCount: (count: number) => void;
  showToast: (message: string) => void;
};

type Toast = { id: number; message: string };

const V2ShellContext = createContext<V2ShellValue | null>(null);
const V2FontClassNameContext = createContext("");

/** Shared /v2 state: the held-reply count on the Triage badge and the toast. */
export function V2ShellProvider({
  children,
  fontClassName = "",
  initialHeldReplyCount,
}: Readonly<{
  children: ReactNode;
  /** The font variables a portaled popup needs, because it leaves the /v2 wrapper. */
  fontClassName?: string;
  initialHeldReplyCount: number;
}>) {
  const t = useTranslations("V2.Shell.toast");
  const [heldReplyCount, setHeldReplyCount] = useState(initialHeldReplyCount);
  const [toast, setToast] = useState<Toast | null>(null);

  const showToast = useCallback((message: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, message }));
  }, []);
  const toastId = toast?.id;

  useEffect(() => {
    if (toastId === undefined) return;
    const timer = setTimeout(() => setToast(null), toastDurationMs);
    return () => clearTimeout(timer);
  }, [toastId]);

  const value = useMemo(
    () => ({ heldReplyCount, setHeldReplyCount, showToast }),
    [heldReplyCount, showToast],
  );

  return (
    <V2FontClassNameContext.Provider value={fontClassName}>
      <V2ShellContext.Provider value={value}>
        {children}
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-4 bottom-6 z-70 flex justify-center"
        >
          {toast === null ? null : (
            <div
              key={toast.id}
              className="pointer-events-auto flex max-w-full animate-in items-center gap-3 rounded-xl bg-v2-foreground py-3 pr-2 pl-4 text-v2-surface shadow-lg fade-in-0 motion-reduce:animate-none"
            >
              <span className="min-w-0">{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="min-h-8 shrink-0 cursor-pointer rounded-full px-2.5 font-semibold text-v2-surface/80 hover:text-v2-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-surface"
              >
                {t("dismiss")}
              </button>
            </div>
          )}
        </div>
      </V2ShellContext.Provider>
    </V2FontClassNameContext.Provider>
  );
}

export function useV2Shell(): V2ShellValue {
  const value = useContext(V2ShellContext);

  if (value === null) {
    throw new Error("useV2Shell needs a V2ShellProvider above it.");
  }

  return value;
}

/** The font variable classes to put on a popup that renders in a portal. */
export function useV2FontClassName(): string {
  return useContext(V2FontClassNameContext);
}

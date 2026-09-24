"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * OS38's Try again. The Slack card is server-rendered from a stored read, so
 * trying again is re-reading the route rather than retrying a request.
 */
export function SlackRetryButton({ label }: Readonly<{ label: string }>) {
  const router = useRouter();
  const [pending, startRefresh] = useTransition();
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-busy={pending}
      data-slack-mutation=""
      disabled={pending}
      onClick={() => startRefresh(() => router.refresh())}
    >
      <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
      {label}
    </Button>
  );
}

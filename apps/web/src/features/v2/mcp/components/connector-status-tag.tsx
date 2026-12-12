import { useTranslations } from "next-intl";

import { V2Tag } from "@/features/v2/kit/v2-tag";
import { cn } from "@/lib/utils";

import type { McpConnector } from "../../sample-data/mcp";

type ConnectorStatus = McpConnector["status"];

const dotTones = {
  active: "bg-v2-chart-1",
  inactive: "bg-v2-warning-foreground",
  notConnected: "bg-v2-muted-foreground",
} as const satisfies Record<ConnectorStatus, string>;

const tagTones = {
  active: "positive",
  inactive: "warning",
  notConnected: "neutral",
} as const satisfies Record<
  ConnectorStatus,
  "positive" | "warning" | "neutral"
>;

/** The coloured dot for a connector status. Decorative: the status is always written out beside it. */
export function ConnectorStatusDot({
  className,
  status,
}: Readonly<{ className?: string; status: ConnectorStatus }>) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full",
        dotTones[status],
        className,
      )}
    />
  );
}

/** Active, Inactive or Not connected, with the word inside the pill. */
export function ConnectorStatusTag({
  status,
}: Readonly<{ status: ConnectorStatus }>) {
  const t = useTranslations("V2.Mcp.status");

  return (
    <V2Tag tone={tagTones[status]} className="gap-1.5">
      <ConnectorStatusDot status={status} />
      {t(status)}
    </V2Tag>
  );
}

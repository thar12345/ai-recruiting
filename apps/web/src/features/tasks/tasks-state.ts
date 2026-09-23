import type { SlackOperatorTask } from "@provena/application";

export type TasksPageState =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      status: "ready";
      generatedAt: string;
      rows: readonly SlackOperatorTask[];
      truncated: boolean;
    }>;

export type TaskActionState =
  | Readonly<{ status: "success" }>
  | Readonly<{
      status: "error";
      code:
        | "unavailable"
        | "invalid"
        | "not_enabled"
        | "not_found"
        | "not_open"
        | "not_dismissed"
        | "restore_expired"
        | "work_completed"
        | "dedupe_conflict"
        | "idempotency_conflict";
    }>;

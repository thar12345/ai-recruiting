import type {
  LinkedInSenderTask,
  SlackOperatorTask,
} from "@provena/application";

/** One task on the page, tagged with the door it came from. */
export type TaskRowState =
  | Readonly<{ source: "slack"; task: SlackOperatorTask }>
  | Readonly<{ source: "linkedin"; task: LinkedInSenderTask }>;

/**
 * Each source is read behind its own gate. `closed` made no read; a failed
 * read is `unavailable` and never empties the other source's tasks.
 */
export type TaskSourceStatus = "ready" | "unavailable" | "closed";

export type TaskSources = Readonly<{
  slack: TaskSourceStatus;
  linkedin: TaskSourceStatus;
}>;

export type TasksPageState =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      status: "ready";
      generatedAt: string;
      rows: readonly TaskRowState[];
      truncated: boolean;
      sources: TaskSources;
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

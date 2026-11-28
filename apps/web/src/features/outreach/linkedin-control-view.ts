export type LinkedInControlData =
  | Readonly<{
      status: "ready";
      view: Readonly<{
        generation: number | null;
        enabled: boolean;
        pauseKind: "manual_pause" | "role_archived" | null;
        pausedAt: string | null;
      }>;
    }>
  | Readonly<{ status: "unavailable" | "not_found" }>;

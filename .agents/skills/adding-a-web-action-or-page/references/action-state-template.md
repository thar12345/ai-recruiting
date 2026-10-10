# Action state template

This is a reference to read and copy, not code that is built. The header
comment names the source file it was lifted from and how to retarget the
imports when you copy it into place.

```ts
// Source: apps/web/src/features/roles/candidate-decision-action-state.ts (trimmed).
// Copy to apps/web/src/features/<area>/<name>-action-state.ts.
// Keep this file free of server-only imports so client components can import it.

export type ExampleActionErrorCode =
  "invalid" | "forbidden" | "conflict" | "unavailable";

export type ExampleSavedView = Readonly<{
  actorMemberId: string;
  occurredAt: string;
}>;

export type ExampleActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: ExampleActionErrorCode }>
  | Readonly<{ status: "success"; saved: ExampleSavedView }>;

export const idleExampleActionState = Object.freeze({
  status: "idle",
} as const satisfies ExampleActionState);
```

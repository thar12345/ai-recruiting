import type { ReactNode } from "react";

import { SuppressedLabel } from "@/features/chat/components/suppressed-label";

function includesPerson(ids: readonly string[], person: string): boolean {
  return ids.some((id) => id.toLowerCase() === person);
}

/**
 * The one place a person's suppression decides what the chat shows. Wrap every
 * contact action for a person in it, so a component cannot offer one by
 * accident.
 *
 * - The person is suppressed: the "Suppressed" label, and no action.
 * - The person was checked and is not suppressed: the actions.
 * - Anything else, as for a person nobody looked up or a call streamed live
 *   with no lists: neither. Not knowing is not permission.
 */
export function SuppressionGate({
  checkedPersonIds,
  children,
  personId,
  suppressedPersonIds,
}: Readonly<{
  /** The people the call concerns that the read looked up; absent when none was. */
  checkedPersonIds: readonly string[] | undefined;
  /** The contact actions; drawn only for a person checked and not suppressed. */
  children: ReactNode;
  personId: string;
  /** The checked people who are suppressed; absent when none was checked. */
  suppressedPersonIds: readonly string[] | undefined;
}>) {
  const person = personId.toLowerCase();
  if (
    suppressedPersonIds !== undefined &&
    includesPerson(suppressedPersonIds, person)
  )
    return <SuppressedLabel />;
  if (
    checkedPersonIds === undefined ||
    suppressedPersonIds === undefined ||
    !includesPerson(checkedPersonIds, person)
  )
    return null;
  return <>{children}</>;
}

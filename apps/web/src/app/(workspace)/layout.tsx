import type { ReactNode } from "react";

import { AppShell } from "@/components/product/app-shell";
import { requireMember } from "@/lib/auth/require-member";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const member = await requireMember();

  return <AppShell member={member}>{children}</AppShell>;
}

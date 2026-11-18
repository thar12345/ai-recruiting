import type { ReactNode } from "react";

import { ChatRuntimeProvider } from "@/features/chat/runtime/chat-runtime-provider";

/**
 * One runtime for the chat segment keeps a turn streaming across chat pages.
 */
export default function ChatLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return <ChatRuntimeProvider>{children}</ChatRuntimeProvider>;
}

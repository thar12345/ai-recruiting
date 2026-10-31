import { Fragment } from "react";
import { useTranslations } from "next-intl";
import { ExternalLinkIcon } from "lucide-react";

import { splitChatText } from "@/features/roles/chat-text-segments";

/**
 * Model text with its citations drawn as links. The label is the model's own
 * and is rendered as text; the link opens in a new tab and says so in its
 * accessible name, as the sources under a reply do.
 */
export function CitedText({ text }: Readonly<{ text: string }>) {
  const t = useTranslations("Product.Role.sourcing");

  return splitChatText(text).map((segment, index) =>
    segment.kind === "text" ? (
      <Fragment key={index}>{segment.text}</Fragment>
    ) : (
      <a
        aria-label={t("chat.webSources.linkLabel", { title: segment.label })}
        className="inline-flex items-baseline gap-0.5 rounded-sm text-primary underline underline-offset-2 hover:text-primary-hover focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        href={segment.href}
        key={index}
        rel="noopener noreferrer"
        target="_blank"
      >
        {segment.label}
        <ExternalLinkIcon aria-hidden="true" className="size-3 self-center" />
      </a>
    ),
  );
}

"use client";

import { useTranslations } from "next-intl";
import Markdown, { type Components } from "react-markdown";

const components: Components = {
  h1: ({ children }) => (
    <h3 className="type-label font-semibold">{children}</h3>
  ),
  h2: ({ children }) => (
    <h3 className="type-label font-semibold">{children}</h3>
  ),
  h3: ({ children }) => (
    <h3 className="type-label font-semibold">{children}</h3>
  ),
  p: ({ children }) => <p className="type-body">{children}</p>,
  ul: ({ children }) => (
    <ul className="list-disc space-y-1 pl-5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal space-y-1 pl-5">{children}</ol>
  ),
  li: ({ children }) => <li className="type-body">{children}</li>,
};

export function SubmitNotePreview({ note }: { note: string }) {
  const t = useTranslations("Product.Triage.submit");
  return (
    <section
      aria-label={t("notePreview")}
      className="min-w-0 space-y-3 rounded-lg border bg-muted/30 p-3 break-words"
    >
      <p className="type-label text-muted-foreground">{t("notePreview")}</p>
      <Markdown
        allowedElements={[
          "p",
          "h1",
          "h2",
          "h3",
          "ul",
          "ol",
          "li",
          "strong",
          "em",
          "br",
        ]}
        components={components}
        skipHtml
        unwrapDisallowed
      >
        {note}
      </Markdown>
    </section>
  );
}

import { useId, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { ProvenaMark } from "@/components/product/provena-mark";
import { Separator } from "@/components/ui/separator";

const googleUserDataPolicyUrl =
  "https://developers.google.com/terms/api-services-user-data-policy";
// Kept apart from the "#" so the colour policy does not read "#add" as a hex colour.
const limitedUseAnchor = "additional_requirements_for_specific_api_scopes";
const googleLimitedUseUrl = `${googleUserDataPolicyUrl}#${limitedUseAnchor}`;
const googleConnectionsUrl = "https://myaccount.google.com/connections";

const linkClassName =
  "font-medium text-foreground underline underline-offset-4 break-words";

function inlineLink(href: string) {
  return function InlineLink(chunks: ReactNode) {
    return (
      <a className={linkClassName} href={href}>
        {chunks}
      </a>
    );
  };
}

function PolicySection({
  children,
  title,
}: Readonly<{ children: ReactNode; title: string }>) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2
        className="font-heading type-section-title font-semibold"
        id={headingId}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function GoogleTopic({
  children,
  title,
}: Readonly<{ children: ReactNode; title: string }>) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="type-card-title font-semibold">{title}</h3>
      <p className="type-reading text-muted-foreground">{children}</p>
    </div>
  );
}

function Paragraph({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="type-reading text-muted-foreground">{children}</p>;
}

export function PrivacyPolicy() {
  const t = useTranslations("Product.Privacy");
  const contact = t("contactAddress");
  const contactLink = inlineLink(`mailto:${contact}`);

  return (
    <main className="min-h-svh bg-background px-4 py-8 text-foreground sm:py-12">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-8">
        <header>
          <Link
            aria-label={t("home")}
            className="inline-flex items-center gap-2.5 rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            href="/"
          >
            <ProvenaMark className="size-8" priority />
            <span className="font-display type-brand-title font-normal tracking-tight">
              {t("brand")}
            </span>
          </Link>
        </header>

        <article className="flex flex-col gap-8">
          <div className="flex flex-col gap-3">
            <h1 className="font-display type-display-title font-normal tracking-tight">
              {t("title")}
            </h1>
            <p className="type-caption text-muted-foreground">{t("updated")}</p>
            <Paragraph>{t("intro")}</Paragraph>
          </div>

          <PolicySection title={t("collect.title")}>
            <Paragraph>{t("collect.website")}</Paragraph>
            <Paragraph>{t("collect.team")}</Paragraph>
            <Paragraph>{t("collect.clients")}</Paragraph>
            <Paragraph>{t("collect.candidates")}</Paragraph>
          </PolicySection>

          <PolicySection title={t("use.title")}>
            <Paragraph>{t("use.body")}</Paragraph>
          </PolicySection>

          <PolicySection title={t("share.title")}>
            <Paragraph>{t("share.body")}</Paragraph>
          </PolicySection>

          <PolicySection title={t("retention.title")}>
            <Paragraph>{t("retention.body")}</Paragraph>
          </PolicySection>

          <PolicySection title={t("choices.title")}>
            <Paragraph>
              {t.rich("choices.body", { contact, contactLink })}
            </Paragraph>
          </PolicySection>

          <Separator />

          {/*
            Google's OAuth verification reviews this section before the Google
            Calendar connector ships, so it states that connector's contract:
            primary calendar only, a 30-day first read, unmatched events dropped
            before any write, no event content in Slack or any AI model, and
            channel stop plus token revocation on disconnect. PRO-830 and
            PRO-831 carry these as acceptance criteria; change this copy with
            them if any of them changes.
          */}
          <PolicySection title={t("google.title")}>
            <Paragraph>{t("google.intro")}</Paragraph>
            <div className="flex flex-col gap-5 pt-2">
              <GoogleTopic title={t("google.accessTitle")}>
                {t("google.access")}
              </GoogleTopic>
              <GoogleTopic title={t("google.useTitle")}>
                {t("google.use")}
              </GoogleTopic>
              <GoogleTopic title={t("google.keepTitle")}>
                {t("google.keep")}
              </GoogleTopic>
              <GoogleTopic title={t("google.retentionTitle")}>
                {t.rich("google.retention", {
                  connectionsLink: inlineLink(googleConnectionsUrl),
                  contact,
                  contactLink,
                })}
              </GoogleTopic>
              <GoogleTopic title={t("google.peopleTitle")}>
                {t("google.people")}
              </GoogleTopic>
              <GoogleTopic title={t("google.sharingTitle")}>
                {t("google.sharing")}
              </GoogleTopic>
              <GoogleTopic title={t("google.aiTitle")}>
                {t("google.ai")}
              </GoogleTopic>
              <GoogleTopic title={t("google.securityTitle")}>
                {t("google.security")}
              </GoogleTopic>
              <GoogleTopic title={t("google.limitedUseTitle")}>
                {t.rich("google.limitedUse", {
                  limitedUseLink: inlineLink(googleLimitedUseUrl),
                  policyLink: inlineLink(googleUserDataPolicyUrl),
                })}
              </GoogleTopic>
            </div>
          </PolicySection>

          <Separator />

          <PolicySection title={t("changes.title")}>
            <Paragraph>{t("changes.body")}</Paragraph>
          </PolicySection>
        </article>
      </div>
    </main>
  );
}

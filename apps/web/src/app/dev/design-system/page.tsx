import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { DocumentTitle } from "@/components/document-title";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { colourBook, type ColourToken } from "@/design-system/colour-registry";
import { v2FontVariables } from "@/features/v2/fonts";
import { requireMember } from "@/lib/auth/require-member";
import { cn } from "@/lib/utils";

import { ThemeToggle } from "./theme-toggle";

type ColourSpecimen = {
  className: string;
  label: string;
  tokens: readonly ColourToken[];
};

function ColourPair({ className, label, tokens }: ColourSpecimen) {
  return (
    <article
      className={cn(
        "flex min-h-32 flex-col justify-between rounded-xl border p-4",
        className,
      )}
    >
      <p className="font-medium">{label}</p>
      <code className="text-xs">{tokens.join(" / ")}</code>
    </article>
  );
}

function ColourSwatch({ className, label, tokens }: ColourSpecimen) {
  return (
    <article className="overflow-hidden rounded-xl border bg-card text-card-foreground">
      <div className={cn("h-20", className)} aria-hidden="true" />
      <div className="flex flex-col gap-1 p-3">
        <p className="text-sm font-medium">{label}</p>
        <code className="text-xs text-muted-foreground">
          {tokens.join(" / ")}
        </code>
      </div>
    </article>
  );
}

const v2PairSpecimens = colourBook.v2.filter(
  (specimen) => specimen.className.split(" ").length > 1,
);
const v2SwatchSpecimens = colourBook.v2.filter(
  (specimen) => specimen.className.split(" ").length === 1,
);

export default async function DesignSystemPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  await requireMember();
  const t = await getTranslations("DesignSystem");
  const c = await getTranslations("DesignSystem.chatKit");
  const v2TypeSpecimens = [
    {
      className: "type-v2-page-title tracking-page-title",
      label: t("typography.v2PageTitle"),
      role: "page-title",
      sample: t("typography.v2PageTitleSample"),
    },
    {
      className: "type-v2-section-title",
      label: t("typography.v2SectionTitle"),
      role: "section-title",
      sample: t("typography.v2SectionTitleSample"),
    },
    {
      className: "type-v2-figure",
      label: t("typography.v2Figure"),
      role: "figure",
      sample: t("typography.v2FigureSample"),
    },
    {
      className: "type-v2-figure-compact",
      label: t("typography.v2FigureCompact"),
      role: "figure-compact",
      sample: t("typography.v2FigureCompactSample"),
    },
    {
      className: "type-v2-wordmark",
      label: t("typography.v2Wordmark"),
      role: "wordmark",
      sample: t("typography.v2WordmarkSample"),
    },
    {
      className: "type-v2-body",
      label: t("typography.v2Body"),
      role: "body",
      sample: t("typography.v2BodySample"),
    },
    {
      className: "type-v2-small text-v2-muted-foreground",
      label: t("typography.v2Small"),
      role: "small",
      sample: t("typography.v2SmallSample"),
    },
    {
      className:
        "type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase",
      label: t("typography.v2Label"),
      role: "label",
      sample: t("typography.v2LabelSample"),
    },
    {
      className: "type-v2-mono font-mono",
      label: t("typography.v2Mono"),
      role: "mono",
      sample: t("typography.v2MonoSample"),
    },
  ];
  const selectItems = [
    { label: t("controls.selectActive"), value: "active" },
    { label: t("controls.selectDraft"), value: "draft" },
  ];

  return (
    <main className="min-h-svh bg-background px-6 py-12 text-foreground">
      <DocumentTitle>{t("documentTitle")}</DocumentTitle>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-14">
        <header className="flex flex-col justify-between gap-6 border-b pb-8 sm:flex-row sm:items-end">
          <div className="flex max-w-2xl flex-col items-start gap-3">
            <Badge variant="secondary">{t("eyebrow")}</Badge>
            <h1 className="font-heading text-4xl font-semibold tracking-tight text-balance">
              {t("title")}
            </h1>
            <p className="text-pretty text-muted-foreground">
              {t("description")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              className={buttonVariants({ variant: "outline" })}
              href="/dev/design-system/chat"
            >
              {c("link")}
            </Link>
            <ThemeToggle
              useLightLabel={t("theme.useLight")}
              useDarkLabel={t("theme.useDark")}
            />
          </div>
        </header>

        <section
          aria-labelledby="typography-title"
          className="flex flex-col gap-5"
        >
          <div className="max-w-2xl">
            <h2 id="typography-title" className="text-2xl font-semibold">
              {t("sections.typography.title")}
            </h2>
            <p className="mt-1 text-muted-foreground">
              {t("sections.typography.description")}
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <article className="flex flex-col gap-4 rounded-xl border bg-card p-5 text-card-foreground">
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.heroTitle")}
                </code>
                <p
                  className="font-display type-hero-title tracking-display-title"
                  data-typography="hero-title"
                >
                  {t("typography.heroTitleSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.displayTitle")}
                </code>
                <p
                  className="font-display type-display-title font-normal tracking-display-title"
                  data-typography="display-title"
                >
                  {t("typography.displayTitleSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.brandTitle")}
                </code>
                <p
                  className="font-display type-brand-title font-normal tracking-tight"
                  data-typography="brand-title"
                >
                  {t("typography.brandTitleSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.overlayTitle")}
                </code>
                <p
                  className="font-heading type-overlay-title font-semibold"
                  data-typography="overlay-title"
                >
                  {t("typography.overlayTitleSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.pageTitle")}
                </code>
                <p
                  className="font-display type-page-title font-normal tracking-page-title"
                  data-typography="page-title"
                >
                  {t("typography.pageTitleSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.sectionTitle")}
                </code>
                <p
                  className="font-heading type-section-title font-semibold"
                  data-typography="section-title"
                >
                  {t("typography.sectionTitleSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.cardTitle")}
                </code>
                <p
                  className="font-heading type-card-title font-semibold"
                  data-typography="card-title"
                >
                  {t("typography.cardTitleSample")}
                </p>
              </div>
            </article>
            <article className="flex flex-col gap-4 rounded-xl border bg-card p-5 text-card-foreground">
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.body")}
                </code>
                <p className="type-body" data-typography="body">
                  {t("typography.bodySample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.reading")}
                </code>
                <p className="type-reading" data-typography="reading">
                  {t("typography.readingSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.label")}
                </code>
                <p className="type-label font-semibold" data-typography="label">
                  {t("typography.labelSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.caption")}
                </code>
                <p
                  className="type-caption text-muted-foreground"
                  data-typography="caption"
                >
                  {t("typography.captionSample")}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <code className="type-caption text-muted-foreground">
                  {t("typography.tableHeading")}
                </code>
                <p
                  className="type-table-heading font-semibold tracking-table-heading text-muted-foreground uppercase"
                  data-typography="table-heading"
                >
                  {t("typography.tableHeadingSample")}
                </p>
              </div>
            </article>
          </div>
        </section>

        <section
          aria-labelledby="surfaces-title"
          className="flex flex-col gap-5"
        >
          <div className="max-w-2xl">
            <h2 id="surfaces-title" className="text-2xl font-semibold">
              {t("sections.surfaces.title")}
            </h2>
            <p className="mt-1 text-muted-foreground">
              {t("sections.surfaces.description")}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {colourBook.surfaces.map((specimen) => (
              <ColourPair
                key={specimen.labelKey}
                className={specimen.className}
                label={t(specimen.labelKey)}
                tokens={specimen.tokens}
              />
            ))}
          </div>
        </section>

        <section
          aria-labelledby="navigation-title"
          className="flex flex-col gap-5"
        >
          <div className="max-w-2xl">
            <h2 id="navigation-title" className="text-2xl font-semibold">
              {t("sections.navigation.title")}
            </h2>
            <p className="mt-1 text-muted-foreground">
              {t("sections.navigation.description")}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {colourBook.navigationSurfaces.map((specimen) => (
              <ColourPair
                key={specimen.labelKey}
                className={specimen.className}
                label={t(specimen.labelKey)}
                tokens={specimen.tokens}
              />
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {colourBook.navigationStructure.map((specimen) => (
              <ColourSwatch
                key={specimen.labelKey}
                className={specimen.className}
                label={t(specimen.labelKey)}
                tokens={specimen.tokens}
              />
            ))}
          </div>
        </section>

        <section
          aria-labelledby="actions-title"
          className="flex flex-col gap-5"
        >
          <div className="max-w-2xl">
            <h2 id="actions-title" className="text-2xl font-semibold">
              {t("sections.actions.title")}
            </h2>
            <p className="mt-1 text-muted-foreground">
              {t("sections.actions.description")}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {colourBook.actions.map((specimen) => (
              <ColourPair
                key={specimen.labelKey}
                className={specimen.className}
                label={t(specimen.labelKey)}
                tokens={specimen.tokens}
              />
            ))}
          </div>
        </section>

        <section
          aria-labelledby="controls-title"
          className="flex flex-col gap-5"
        >
          <div className="max-w-2xl">
            <h2 id="controls-title" className="text-2xl font-semibold">
              {t("sections.controls.title")}
            </h2>
            <p className="mt-1 text-muted-foreground">
              {t("sections.controls.description")}
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <article className="rounded-xl border bg-card p-5 text-card-foreground">
              <h3 className="mb-4 font-medium">{t("controls.buttons")}</h3>
              <div className="flex flex-wrap gap-3">
                <Button type="button">{t("controls.default")}</Button>
                <Button type="button" variant="secondary">
                  {t("controls.secondary")}
                </Button>
                <Button type="button" variant="outline">
                  {t("controls.outline")}
                </Button>
                <Button type="button" variant="ghost">
                  {t("controls.ghost")}
                </Button>
                <Button type="button" variant="destructive">
                  {t("controls.destructive")}
                </Button>
                <Button type="button" disabled>
                  {t("controls.disabled")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  data-typography-control="small-button"
                >
                  {t("controls.small")}
                </Button>
                <Select items={selectItems} defaultValue="active">
                  <SelectTrigger
                    aria-label={t("controls.selectLabel")}
                    data-typography-control="select"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {selectItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </article>
            <article className="rounded-xl border bg-card p-5 text-card-foreground">
              <h3 className="mb-4 font-medium">{t("controls.badges")}</h3>
              <div className="flex flex-wrap gap-3">
                <Badge>{t("controls.default")}</Badge>
                <Badge variant="secondary">{t("controls.secondary")}</Badge>
                <Badge variant="outline">{t("controls.outline")}</Badge>
                <Badge variant="destructive">{t("controls.destructive")}</Badge>
                <Badge className="bg-success text-success-foreground">
                  {t("colors.success")}
                </Badge>
                <Badge className="bg-warning text-warning-foreground">
                  {t("colors.warning")}
                </Badge>
                <Badge className="bg-info text-info-foreground">
                  {t("colors.info")}
                </Badge>
              </div>
            </article>
          </div>
        </section>

        <section aria-labelledby="data-title" className="flex flex-col gap-5">
          <div className="max-w-2xl">
            <h2 id="data-title" className="text-2xl font-semibold">
              {t("sections.data.title")}
            </h2>
            <p className="mt-1 text-muted-foreground">
              {t("sections.data.description")}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[...colourBook.structural, ...colourBook.charts].map(
              (specimen) => (
                <ColourSwatch
                  key={specimen.labelKey}
                  className={specimen.className}
                  label={t(specimen.labelKey)}
                  tokens={specimen.tokens}
                />
              ),
            )}
          </div>
          <article className="rounded-xl border bg-card p-5 text-card-foreground">
            <h3 className="mb-4 font-medium">{t("controls.loading")}</h3>
            <div className="flex max-w-md flex-col gap-3" aria-hidden="true">
              <Skeleton className="h-5 w-28 rounded-full" />
              <Skeleton className="h-8 w-56" />
              <Skeleton className="h-5 w-full" />
            </div>
          </article>
        </section>

        <section aria-labelledby="v2-title" className="flex flex-col gap-5">
          <div className="max-w-2xl">
            <h2 id="v2-title" className="text-2xl font-semibold">
              {t("sections.v2.title")}
            </h2>
            <p className="mt-1 text-muted-foreground">
              {t("sections.v2.description")}
            </p>
          </div>
          <div className={cn(v2FontVariables, "flex flex-col gap-5")}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {v2PairSpecimens.map((specimen) => (
                <ColourPair
                  key={specimen.labelKey}
                  className={specimen.className}
                  label={t(specimen.labelKey)}
                  tokens={specimen.tokens}
                />
              ))}
              {v2SwatchSpecimens.map((specimen) => (
                <ColourSwatch
                  key={specimen.labelKey}
                  className={specimen.className}
                  label={t(specimen.labelKey)}
                  tokens={specimen.tokens}
                />
              ))}
            </div>
            <article className="flex flex-col gap-4 rounded-xl border bg-v2-surface p-5 font-v2-sans text-v2-foreground">
              {v2TypeSpecimens.map((specimen) => (
                <div key={specimen.role} className="flex flex-col gap-1">
                  <code className="type-caption text-v2-muted-foreground">
                    {specimen.label}
                  </code>
                  <p
                    className={specimen.className}
                    data-typography={`v2-${specimen.role}`}
                  >
                    {specimen.sample}
                  </p>
                </div>
              ))}
            </article>
          </div>
        </section>
      </div>
    </main>
  );
}

import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { DocumentTitle } from "@/components/document-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { ThemeToggle } from "./theme-toggle";

type ColourSpecimen = {
  className: string;
  label: string;
  tokens: string;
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
      <code className="text-xs">{tokens}</code>
    </article>
  );
}

function ColourSwatch({ className, label, tokens }: ColourSpecimen) {
  return (
    <article className="overflow-hidden rounded-xl border bg-card text-card-foreground">
      <div className={cn("h-20", className)} aria-hidden="true" />
      <div className="flex flex-col gap-1 p-3">
        <p className="text-sm font-medium">{label}</p>
        <code className="text-xs text-muted-foreground">{tokens}</code>
      </div>
    </article>
  );
}

export default async function DesignSystemPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  const t = await getTranslations("DesignSystem");

  const surfaces: ColourSpecimen[] = [
    {
      className: "bg-background text-foreground",
      label: t("colors.background"),
      tokens: "--background / --foreground",
    },
    {
      className: "bg-card text-card-foreground",
      label: t("colors.card"),
      tokens: "--card / --card-foreground",
    },
    {
      className: "bg-popover text-popover-foreground",
      label: t("colors.popover"),
      tokens: "--popover / --popover-foreground",
    },
    {
      className: "bg-muted text-muted-foreground",
      label: t("colors.muted"),
      tokens: "--muted / --muted-foreground",
    },
  ];

  const navigationSurfaces: ColourSpecimen[] = [
    {
      className: "bg-sidebar text-sidebar-foreground",
      label: t("colors.sidebar"),
      tokens: "--sidebar / --sidebar-foreground",
    },
    {
      className: "bg-sidebar-primary text-sidebar-primary-foreground",
      label: t("colors.sidebarPrimary"),
      tokens: "--sidebar-primary / --sidebar-primary-foreground",
    },
    {
      className: "bg-sidebar-accent text-sidebar-accent-foreground",
      label: t("colors.sidebarAccent"),
      tokens: "--sidebar-accent / --sidebar-accent-foreground",
    },
  ];

  const navigationStructure: ColourSpecimen[] = [
    {
      className: "bg-sidebar-border",
      label: t("colors.sidebarBorder"),
      tokens: "--sidebar-border",
    },
    {
      className: "bg-sidebar-ring",
      label: t("colors.sidebarRing"),
      tokens: "--sidebar-ring",
    },
  ];

  const actions: ColourSpecimen[] = [
    {
      className: "bg-primary text-primary-foreground",
      label: t("colors.primary"),
      tokens: "--primary / --primary-foreground",
    },
    {
      className: "bg-secondary text-secondary-foreground",
      label: t("colors.secondary"),
      tokens: "--secondary / --secondary-foreground",
    },
    {
      className: "bg-secondary-hover text-secondary-foreground",
      label: t("colors.secondaryHover"),
      tokens: "--secondary-hover / --secondary-foreground",
    },
    {
      className: "bg-accent text-accent-foreground",
      label: t("colors.accent"),
      tokens: "--accent / --accent-foreground",
    },
    {
      className: "bg-destructive/10 text-destructive",
      label: t("colors.destructive"),
      tokens: "--destructive",
    },
    {
      className: "bg-success text-success-foreground",
      label: t("colors.success"),
      tokens: "--success / --success-foreground",
    },
    {
      className: "bg-warning text-warning-foreground",
      label: t("colors.warning"),
      tokens: "--warning / --warning-foreground",
    },
    {
      className: "bg-info text-info-foreground",
      label: t("colors.info"),
      tokens: "--info / --info-foreground",
    },
  ];

  const structural: ColourSpecimen[] = [
    {
      className: "bg-border",
      label: t("colors.border"),
      tokens: "--border",
    },
    {
      className: "bg-input",
      label: t("colors.input"),
      tokens: "--input",
    },
    {
      className: "bg-ring",
      label: t("colors.ring"),
      tokens: "--ring",
    },
  ];

  const charts: ColourSpecimen[] = [
    {
      className: "bg-chart-1",
      label: t("colors.chart1"),
      tokens: "--chart-1",
    },
    {
      className: "bg-chart-2",
      label: t("colors.chart2"),
      tokens: "--chart-2",
    },
    {
      className: "bg-chart-3",
      label: t("colors.chart3"),
      tokens: "--chart-3",
    },
    {
      className: "bg-chart-4",
      label: t("colors.chart4"),
      tokens: "--chart-4",
    },
    {
      className: "bg-chart-5",
      label: t("colors.chart5"),
      tokens: "--chart-5",
    },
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
          <ThemeToggle
            useLightLabel={t("theme.useLight")}
            useDarkLabel={t("theme.useDark")}
          />
        </header>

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
            {surfaces.map((specimen) => (
              <ColourPair key={specimen.tokens} {...specimen} />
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
            {navigationSurfaces.map((specimen) => (
              <ColourPair key={specimen.tokens} {...specimen} />
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {navigationStructure.map((specimen) => (
              <ColourSwatch key={specimen.tokens} {...specimen} />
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
            {actions.map((specimen) => (
              <ColourPair key={specimen.tokens} {...specimen} />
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
            {[...structural, ...charts].map((specimen) => (
              <ColourSwatch key={specimen.tokens} {...specimen} />
            ))}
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
      </div>
    </main>
  );
}

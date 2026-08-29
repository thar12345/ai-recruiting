import type englishMessages from "../../messages/en.json";

type ColourLabelKey =
  `colors.${keyof typeof englishMessages.DesignSystem.colors & string}`;

export type ColourToken = `--${string}`;

export type ColourSpecimen = {
  className: string;
  labelKey: ColourLabelKey;
  tokens: readonly [ColourToken, ...ColourToken[]];
};

export const colourBook = {
  surfaces: [
    {
      className: "bg-background text-foreground",
      labelKey: "colors.background",
      tokens: ["--background", "--foreground"],
    },
    {
      className: "bg-card text-card-foreground",
      labelKey: "colors.card",
      tokens: ["--card", "--card-foreground"],
    },
    {
      className: "bg-popover text-popover-foreground",
      labelKey: "colors.popover",
      tokens: ["--popover", "--popover-foreground"],
    },
    {
      className: "bg-muted text-muted-foreground",
      labelKey: "colors.muted",
      tokens: ["--muted", "--muted-foreground"],
    },
  ],
  navigationSurfaces: [
    {
      className: "bg-sidebar text-sidebar-foreground",
      labelKey: "colors.sidebar",
      tokens: ["--sidebar", "--sidebar-foreground"],
    },
    {
      className: "bg-sidebar-primary text-sidebar-primary-foreground",
      labelKey: "colors.sidebarPrimary",
      tokens: ["--sidebar-primary", "--sidebar-primary-foreground"],
    },
    {
      className: "bg-sidebar-accent text-sidebar-accent-foreground",
      labelKey: "colors.sidebarAccent",
      tokens: ["--sidebar-accent", "--sidebar-accent-foreground"],
    },
  ],
  navigationStructure: [
    {
      className: "bg-sidebar-border",
      labelKey: "colors.sidebarBorder",
      tokens: ["--sidebar-border"],
    },
    {
      className: "bg-sidebar-ring",
      labelKey: "colors.sidebarRing",
      tokens: ["--sidebar-ring"],
    },
  ],
  actions: [
    {
      className: "bg-primary text-primary-foreground",
      labelKey: "colors.primary",
      tokens: ["--primary", "--primary-foreground"],
    },
    {
      className: "bg-primary-hover text-primary-foreground",
      labelKey: "colors.primaryHover",
      tokens: ["--primary-hover", "--primary-foreground"],
    },
    {
      className: "bg-secondary text-secondary-foreground",
      labelKey: "colors.secondary",
      tokens: ["--secondary", "--secondary-foreground"],
    },
    {
      className: "bg-secondary-hover text-secondary-foreground",
      labelKey: "colors.secondaryHover",
      tokens: ["--secondary-hover", "--secondary-foreground"],
    },
    {
      className: "bg-accent text-accent-foreground",
      labelKey: "colors.accent",
      tokens: ["--accent", "--accent-foreground"],
    },
    {
      className: "bg-destructive/10 text-destructive",
      labelKey: "colors.destructive",
      tokens: ["--destructive"],
    },
    {
      className: "bg-success text-success-foreground",
      labelKey: "colors.success",
      tokens: ["--success", "--success-foreground"],
    },
    {
      className: "bg-warning text-warning-foreground",
      labelKey: "colors.warning",
      tokens: ["--warning", "--warning-foreground"],
    },
    {
      className: "bg-info text-info-foreground",
      labelKey: "colors.info",
      tokens: ["--info", "--info-foreground"],
    },
  ],
  structural: [
    {
      className: "bg-border",
      labelKey: "colors.border",
      tokens: ["--border"],
    },
    {
      className: "bg-input",
      labelKey: "colors.input",
      tokens: ["--input"],
    },
    {
      className: "bg-ring",
      labelKey: "colors.ring",
      tokens: ["--ring"],
    },
  ],
  charts: [
    {
      className: "bg-chart-1",
      labelKey: "colors.chart1",
      tokens: ["--chart-1"],
    },
    {
      className: "bg-chart-2",
      labelKey: "colors.chart2",
      tokens: ["--chart-2"],
    },
    {
      className: "bg-chart-3",
      labelKey: "colors.chart3",
      tokens: ["--chart-3"],
    },
    {
      className: "bg-chart-4",
      labelKey: "colors.chart4",
      tokens: ["--chart-4"],
    },
    {
      className: "bg-chart-5",
      labelKey: "colors.chart5",
      tokens: ["--chart-5"],
    },
  ],
} as const satisfies Record<string, readonly ColourSpecimen[]>;

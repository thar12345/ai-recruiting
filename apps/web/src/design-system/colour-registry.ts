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
  v2: [
    {
      className: "bg-v2-surface text-v2-foreground",
      labelKey: "colors.v2Surface",
      tokens: ["--v2-surface", "--v2-foreground"],
    },
    {
      className: "bg-v2-subtle text-v2-muted-foreground",
      labelKey: "colors.v2Subtle",
      tokens: ["--v2-subtle", "--v2-muted-foreground"],
    },
    {
      className: "bg-v2-table-header text-v2-foreground",
      labelKey: "colors.v2TableHeader",
      tokens: ["--v2-table-header", "--v2-foreground"],
    },
    {
      className: "bg-v2-accent text-v2-accent-foreground",
      labelKey: "colors.v2Accent",
      tokens: ["--v2-accent", "--v2-accent-foreground"],
    },
    {
      className: "bg-v2-accent-hover text-v2-accent-foreground",
      labelKey: "colors.v2AccentHover",
      tokens: ["--v2-accent-hover", "--v2-accent-foreground"],
    },
    {
      className: "bg-v2-accent-tint text-v2-accent",
      labelKey: "colors.v2AccentTint",
      tokens: ["--v2-accent-tint", "--v2-accent"],
    },
    {
      className: "bg-v2-track text-v2-track-foreground",
      labelKey: "colors.v2Track",
      tokens: ["--v2-track", "--v2-track-foreground"],
    },
    {
      className: "bg-v2-warning-tint text-v2-warning-foreground",
      labelKey: "colors.v2Warning",
      tokens: ["--v2-warning-tint", "--v2-warning-foreground"],
    },
    {
      className: "bg-v2-surface text-v2-error",
      labelKey: "colors.v2Error",
      tokens: ["--v2-surface", "--v2-error"],
    },
    {
      className: "bg-v2-border",
      labelKey: "colors.v2Border",
      tokens: ["--v2-border"],
    },
    {
      className: "bg-v2-input",
      labelKey: "colors.v2Input",
      tokens: ["--v2-input"],
    },
    {
      className: "bg-v2-chart-1",
      labelKey: "colors.v2Chart1",
      tokens: ["--v2-chart-1"],
    },
    {
      className: "bg-v2-chart-2",
      labelKey: "colors.v2Chart2",
      tokens: ["--v2-chart-2"],
    },
  ],
} as const satisfies Record<string, readonly ColourSpecimen[]>;

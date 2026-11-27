import localFont from "next/font/local";

import { cn } from "@/lib/utils";

const figtree = localFont({
  src: "../../../node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
  display: "swap",
  variable: "--font-figtree",
  weight: "300 900",
});

// The `full` file carries every axis the UI refresh uses: opsz, wght, SOFT and WONK.
const fraunces = localFont({
  src: "../../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-full-normal.woff2",
  display: "swap",
  variable: "--font-fraunces",
  weight: "100 900",
});

/** Defines the font variables the UI refresh's `font-v2-*` utilities read. */
export const v2FontVariables = cn(figtree.variable, fraunces.variable);

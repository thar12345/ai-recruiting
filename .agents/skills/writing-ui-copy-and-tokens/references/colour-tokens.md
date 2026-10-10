# Colour tokens

## Contents

- How the four pieces connect
- Registered tokens
- Add a token
- What `colour-policy.test.ts` scans
- Issue codes and what fixes them
- Not by colour alone

## How the four pieces connect

A colour token is only valid when all four of these agree:

1. `apps/web/src/app/globals.css` defines `--<name>` once in `:root` and once in `.dark`.
2. The same file maps it in the single `@theme inline` block as `--color-<name>: var(--<name>);`. This mapping is what makes Tailwind generate `bg-<name>`, `text-<name>` and the other utilities.
3. `apps/web/src/design-system/colour-registry.ts` lists it in `colourBook` with a literal `className`, a `labelKey` and the `tokens` that class uses.
4. `apps/web/messages/en.json` has the label at `DesignSystem.colors.<key>`. The type `ColourLabelKey` in the registry is built from that object, so a missing label is a type error.

The set of tokens is defined by the `--color-*` mappings. The policy then requires `:root`, `.dark` and the registry to each contain exactly that set.

`apps/web/src/app/dev/design-system/page.tsx` renders every specimen with `t(specimen.labelKey)`, in these sections: `surfaces`, `navigationSurfaces`, `navigationStructure`, `actions`, and `structural` plus `charts`. A specimen added to one of those arrays appears on the page with no page change. A new section key needs a block in `page.tsx` and `DesignSystem.sections.<name>.title` and `.description` in `en.json`.

## Registered tokens

Pairs are listed as surface and its text colour.

- Surfaces: `background`/`foreground`, `card`/`card-foreground`, `popover`/`popover-foreground`, `muted`/`muted-foreground`.
- Actions: `primary`/`primary-foreground`, `primary-hover`, `secondary`/`secondary-foreground`, `secondary-hover`, `accent`/`accent-foreground`.
- Status: `destructive` (used as `bg-destructive/10 text-destructive`, no foreground token), `success`, `warning`, `info`, each with a `-foreground` partner except `destructive`.
- Structure: `border`, `input`, `ring`.
- Charts: `chart-1` to `chart-5`.
- Navigation: `sidebar`/`sidebar-foreground`, `sidebar-primary`/`sidebar-primary-foreground`, `sidebar-accent`/`sidebar-accent-foreground`, `sidebar-border`, `sidebar-ring`.

`--secondary-hover` is derived with `color-mix` from `--secondary` and `--foreground` in both modes. A token may reference another mapped token this way. It may not reference an unmapped one.

Custom properties that are not colours (`--radius`, `--sidebar-width`, `--font-sans`, `--text-*`) are allowed and are not part of the colour book.

## Add a token

This is procedure C in `SKILL.md`, in detail.

1. Check the list above. A new status or surface usually means reuse.
2. In `:root` and in `.dark`, add `--<name>: <single colour>;`. Use a hex, an `oklch`, another mapped `var(--token)`, or a `color-mix` of mapped tokens. A compound value such as `1px solid red` is rejected. Raw colour values are allowed only here.
3. In `@theme inline`, add `--color-<name>: var(--<name>);`. The name after `--color-` must equal the token name, and each source token is mapped once.
4. In `colourBook`, add an object to the fitting array:

```ts
{
  className: "bg-<name> text-<name>-foreground",
  labelKey: "colors.<key>",
  tokens: ["--<name>", "--<name>-foreground"],
},
```

Every token in `tokens` must be used by a utility in `className`, and every mapped token used in `className` must be in `tokens`. Write `className` as one plain string literal. Concatenated or computed class names are rejected because Tailwind cannot discover them.

5. In `en.json`, add `"<key>": "Label"` under `DesignSystem.colors`. Labels must be unique across the registry.
6. Use the token in components only through its utilities, for example `bg-<name>`, `text-<name>`, `border-<name>/20`.
7. Run `pnpm --filter @provena/web test src/test/policies` and `pnpm --filter @provena/web test src/i18n`.
8. Look at the page in light and dark, and compare text on the token against the 4.5:1 ratio for normal text. The e2e spec `apps/web/e2e/design-system.dev.spec.ts` computes this for the primary button only. Add a similar check if the new pair carries text.

## What `colour-policy.test.ts` scans

`apps/web/src/test/policies/colour-policy.test.ts` calls `auditColourPolicy` from `apps/web/src/test/policies/colour-policy.ts`. The case "keeps the repository in exact semantic-colour compliance" reads every `.css`, `.svg`, `.js`, `.ts`, `.jsx`, `.tsx` (and `.mjs`, `.cjs`, `.mts`, `.cts`) file under `apps/web/src` and `apps/web/public`. It skips `src/test/**` and `*.test.*` or `*.spec.*` files. The rest of the file holds fixtures that prove each rule rejects its bad input.

It rejects, in CSS, TSX and SVG:

- Tailwind palette utilities such as `bg-red-500`, `text-white`, `border-slate-200`, including opacity suffixes.
- Arbitrary colour utilities such as `bg-[#fff]` and the custom-property shorthand `bg-(--x)`.
- Raw hex, `rgb()`, `oklch()`, named colours and system colours anywhere except a mode token value in `:root` or `.dark`.
- Inline `style` colours, spread styles, `<style>` elements, and `innerHTML` injection.
- Imperative colour writes such as `fillStyle`, `shadowColor`, `strokeStyle` and `style.color`.
- Dynamic class names that build a colour utility at runtime. Use a static variant map.
- SVG `fill`, `stroke`, `stop-color` and similar attributes that are not `none`, `currentColor` or a mapped token. Standalone SVG files may not use `style` attributes or `<style>` blocks.
- A second `--color-*` mapping outside the canonical `@theme inline` block, duplicate mappings, and cycles between tokens.

`apps/web/src/app/global-error.tsx` is the one place with literal colour keywords. The policy allows exactly the system keywords `Canvas`, `CanvasText`, `ButtonFace`, `ButtonText` and `ButtonBorder` there, because that page renders without the app's stylesheet. Do not add to it.

## Issue codes and what fixes them

| Code                                                                          | Meaning and fix                                                                      |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `colour-token-missing`                                                        | A mapped token is not defined in `:root`, `.dark` or the registry. Add it.           |
| `colour-token-extra`                                                          | A token exists in one place but has no `--color-*` mapping. Map it or remove it.     |
| `theme-mapping-invalid`                                                       | The mapping is not exactly `--color-<name>: var(--<name>)`.                          |
| `theme-mapping-location`, `theme-mapping-duplicate`, `theme-source-duplicate` | Mapping outside the one `@theme inline` block, repeated, or one source mapped twice. |
| `colour-token-duplicate`, `colour-token-cycle`                                | A token is defined twice in one mode, or tokens reference each other.                |
| `colour-token-value-invalid`, `colour-token-value-empty`                      | The mode value is not a single colour.                                               |
| `colour-token-reference-unmapped`                                             | A mode value references a token with no `--color-*` mapping.                         |
| `colour-registry-duplicate-label`, `colour-registry-duplicate-token`          | A label or token repeats in the registry.                                            |
| `colour-registry-class-token-missing`, `colour-registry-class-token-extra`    | `className` and `tokens` disagree.                                                   |
| `colour-registry-class-literal`, `colour-registry-class-source-drift`         | `className` is not a plain string literal in the source file.                        |
| `tailwind-palette-colour`, `tailwind-arbitrary-colour`                        | Use the semantic utility.                                                            |
| `dynamic-colour-utility`                                                      | Replace the built class name with a static map.                                      |
| `inline-colour-style`, `dynamic-inline-style`                                 | Move the colour into a class.                                                        |
| `raw-colour-literal`, `raw-css-colour`, `raw-svg-colour`                      | Replace the literal with a token utility or `currentColor`.                          |
| `unregistered-colour-token`, `unmapped-css-token`                             | A custom property aliases a colour that is not mapped.                               |

## Not by colour alone

Colour must never be the only carrier of state. The repo pairs it with text or an icon: the `Alert` in `apps/web/src/features/triage/components/triage-unavailable-screen.tsx` uses `variant="warning"` with `CircleAlertIcon` and a title, and `Badge` variants always render a text label. For a new status, add the word or an icon, not just a hue.

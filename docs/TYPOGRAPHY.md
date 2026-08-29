# Typography

Provena OS uses a compact Instrument Sans hierarchy derived from the production-intent wireframes. Typography is mode-independent: light and dark themes change semantic colours, while font family, size, weight, tracking, and rhythm remain stable.

## Contract

- `@fontsource-variable/instrument-sans` is self-hosted from the root layout.
- `apps/web/src/app/globals.css` is the canonical type-token source. Product UI consumes the named Tailwind utilities defined there instead of introducing local font sizes.
- `font-sans` is the default interface face and `font-heading` resolves to the same Instrument Sans family. Monospace is reserved for identifiers, variables, and developer-facing token names.
- Shared shadcn primitives own control, card, table, label, and caption typography. Feature components should compose those primitives instead of restyling their text.
- Theme changes must never alter typography. Both modes use the same hierarchy and rendering metrics.

## Scale

| Role          | Utility              |   Size |  Weight | Additional treatment                   |
| ------------- | -------------------- | -----: | ------: | -------------------------------------- |
| Display title | `type-display-title` |   30px |     600 | Empty/error states; −0.025em tracking  |
| Brand title   | `type-brand-title`   |   20px |     600 | Authentication and brand moments       |
| Overlay title | `type-overlay-title` |   16px |     600 | Dialog and sheet titles                |
| Page title    | `type-page-title`    |   18px |     700 | `tracking-page-title` (−0.01em)        |
| Section title | `type-section-title` |   14px |     600 | Primary section headings               |
| Body          | `type-body`          |   13px |     400 | 1.45 line height                       |
| Control text  | `type-control`       | 12.5px | 400–600 | Values/options 400; labels/actions 600 |
| Card title    | `type-card-title`    | 12.5px |     600 | Compact card and subsection headings   |
| Label         | `type-label`         | 11.5px |     600 | Form, menu-group, and metadata labels  |
| Caption       | `type-caption`       |   11px | 400–600 | Secondary metadata                     |
| Table heading | `type-table-heading` | 10.5px |     600 | Uppercase, 0.06em tracking             |

`text-sm` and `text-xs` are aligned to the body and label sizes for compatibility with the installed shadcn primitives. Input values and option rows use the regular control-text weight so dense data remains easy to scan; action labels, tabs, and selected navigation use semibold. Text inputs remain 16px on narrow screens to avoid mobile browser zoom and adopt the compact control size at the desktop breakpoint.

The development-only `/dev/design-system` route contains rendered specimens for every role. Changes to the scale should update the token definitions, specimens, shared primitives, this document, and computed-style browser coverage together.

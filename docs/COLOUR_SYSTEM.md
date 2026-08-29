# Colour system

Provena OS uses semantic Tailwind and shadcn/ui utilities backed by one canonical colour book. Application code describes purpose with classes such as `bg-background`, `text-foreground`, and `border-border`; it does not choose colour literals.

## Contract

- `apps/web/src/app/globals.css` is the canonical token source. Raw colour values belong only in the mapped `:root` and `.dark` definitions there.
- The top-level `@theme inline` block maps each CSS token to its Tailwind colour utility.
- `apps/web/src/design-system/colour-registry.ts` is the colour-book registry shown by the design-system page. Its specimen classes must be literal so Tailwind can discover them, and each specimen declares the tokens it demonstrates.
- Human-readable specimen labels come from the English message catalogue, not the registry itself.
- Product UI consumes semantic utilities. If a page needs a distinct colour role, add a semantic page or design-system token instead of using a literal, palette utility, arbitrary colour, or local alias.
- Interactive colour changes use registered state tokens. Primary actions use `primary-hover`; opacity-mixing `primary` over a surface is not an acceptable substitute because it can reduce foreground contrast below the palette contract.

Adding a colour token requires all of the following:

1. Add its `@theme inline` mapping.
2. Define matching light and dark values in `:root` and `.dark`.
3. Add a registry specimen with its token, literal semantic classes, and catalogue-backed label.
4. Use the resulting semantic utility in application code.

## Enforcement and exceptions

The colour-policy tests enforce mapping, mode, registry, class-discovery, and label parity. They also inspect application CSS, TypeScript and JavaScript, JSX, CSS-in-JS, standalone and inline SVG, inline styles, and imperative style or stylesheet APIs for raw, unmapped, or hidden colour values.

`transparent` and `currentColor` remain valid structural primitives where shadcn/ui or SVG composition needs them; they do not define a new product colour. The provider-independent fatal-error screen is the only system-colour exception: it uses platform colours so it remains readable even when the normal theme and provider tree cannot render.

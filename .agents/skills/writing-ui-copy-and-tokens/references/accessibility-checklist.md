# Accessibility checklist

The rule is in `AGENTS.md` ("Architecture and implementation rules"): preserve keyboard operation, focus visibility, labels, landmarks, contrast, responsive behaviour, reduced motion, and loading, empty and error states. Do not encode meaning by colour alone.

Use this list when you add or change a component. Each item says what the repo already does and where. Browser-level proof belongs in Playwright; hand that to `writing-browser-tests`.

## Contents

- Keyboard operation
- Focus visibility
- Labels and names
- Landmarks and headings
- Contrast and colour
- Responsive behaviour
- Reduced motion
- Loading, empty and error states
- What unit tests can and cannot prove

## Keyboard operation

- [ ] Every action is a real `<button>`, `<a>`/`Link`, or a form control. Never a `div` with `onClick`.
- [ ] Menus, dialogs, selects, tabs, popovers and toggles come from `apps/web/src/components/ui/`. Most wrap Base UI (`@base-ui/react`), which provides focus trapping, arrow keys and Escape. Do not rebuild them.
- [ ] A dialog or sheet keeps its close button. Pass a catalog string as `closeLabel` to `DialogContent` (`apps/web/src/components/ui/dialog.tsx`), as `apps/web/src/features/companies/components/add-suppression-dialog.tsx` does.
- [ ] Tab order follows reading order. Do not use positive `tabIndex`.
- [ ] A submit that navigates away or changes state works from the keyboard alone.

## Focus visibility

- [ ] `apps/web/src/app/globals.css` sets `* { @apply border-border outline-ring/50 }` in `@layer base`, so any element that shows an outline uses the ring colour.
- [ ] Primitives that remove the default outline (`outline-none`) add their own ring: `focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50` in `apps/web/src/components/ui/button.tsx` and `input.tsx`. Sidebar items use `focus-visible:ring-2` with `ring-sidebar-ring` in `sidebar.tsx`.
- [ ] If you add a custom focusable element, do the same. Never ship `outline-none` without a `focus-visible` ring.
- [ ] Invalid fields use `aria-invalid` and the primitives style it (`aria-invalid:border-destructive`). Set the attribute, do not hand-style the error.

## Labels and names

- [ ] Every control has a visible label (`Label` or `Field` from `apps/web/src/components/ui/label.tsx` and `field.tsx`) or an `aria-label` from the catalog.
- [ ] Icon-only buttons have a catalog `aria-label` or an `sr-only` span. See the `label` prop on `SidebarTrigger` in `apps/web/src/components/ui/sidebar.tsx`.
- [ ] Decorative icons are hidden from assistive technology. `lucide-react` adds `aria-hidden="true"` itself unless you pass an `aria-*` prop, and the repo also writes it explicitly (`<CircleAlertIcon aria-hidden="true" />`).
- [ ] Help and error text is tied to its field with `aria-describedby` and an `id` (`apps/web/src/features/companies/components/add-suppression-dialog.tsx`). `FieldError` renders `role="alert"`.
- [ ] A visual badge that repeats a count is `aria-hidden`, and the link's accessible name carries the count (`Product.Shell.triageUnread`).
- [ ] All names and descriptions come from `apps/web/messages/en.json` (see `references/copy-catalog.md`).

## Landmarks and headings

- [ ] The workspace shell already supplies `<nav aria-label=...>` and a `<main>` (`SidebarInset` in `apps/web/src/components/ui/sidebar.tsx`). A screen inside it uses `<section>` and `<header>`, not a second `<main>`.
- [ ] Standalone pages outside the shell (login, not-authorized, loading, error) use their own `<main>`, as `apps/web/src/components/page-state.tsx` does.
- [ ] Each screen has one `h1`. `PageHeader` (`apps/web/src/components/product/page-header.tsx`) renders it with `type-page-title`. Section headings step down without skipping a level.
- [ ] Set the document title with `DocumentTitle` (`apps/web/src/components/document-title.tsx`) and a catalog string.
- [ ] Regions that need a name get `aria-labelledby` pointing at their heading, as each section of `apps/web/src/app/dev/design-system/page.tsx` does.

## Contrast and colour

- [ ] Text sits on its paired token: `bg-card` with `text-card-foreground`, `bg-primary` with `text-primary-foreground`. The pairs are in `references/colour-tokens.md`.
- [ ] Check both light and dark. `apps/web/e2e/design-system.dev.spec.ts` asserts a 4.5:1 ratio for the primary button in both themes and runs axe over the page.
- [ ] Muted text (`text-muted-foreground`) is for secondary text only, not for the only copy that explains an action.
- [ ] Meaning is never colour alone. Pair status colour with a word or an icon. `apps/web/src/features/triage/components/triage-unavailable-screen.tsx` shows a warning `Alert` with an icon and a title.
- [ ] Disabled state uses the primitives' `disabled:` styles and the `disabled` attribute, not only a lighter colour.

## Responsive behaviour

- [ ] Layouts hold from 320px wide to desktop. The Playwright suites check 320px, 768px and 1440px (`apps/web/e2e/publish-candidates.spec.ts`).
- [ ] Content survives 200% text zoom and long strings: use `min-w-0` on flex and grid children, wrap or truncate deliberately, and avoid fixed heights on text.
- [ ] The `md:` breakpoint switches the shell between the mobile sheet and the sidebar (`apps/web/src/hooks/use-mobile.ts`). `split:` is a custom breakpoint of `48.0625rem` for Triage's list-and-thread layout (`apps/web/src/app/globals.css`).
- [ ] Touch targets in new controls are not smaller than the existing `Button` sizes.

## Reduced motion

- [ ] `globals.css` has no global `prefers-reduced-motion` rule. Reduction is per element with Tailwind variants.
- [ ] Every animation or transition you add carries a variant: `animate-spin motion-reduce:animate-none` (`apps/web/src/features/outreach/components/sequence-editor.tsx`), `transition-transform motion-reduce:transition-none` (`apps/web/src/features/outreach/components/sending-setup-card.tsx`).
- [ ] The `Skeleton` primitive (`apps/web/src/components/ui/skeleton.tsx`) uses `animate-pulse` with no reduced-motion variant. Do not rely on it as proof that loading states are motion-safe.
- [ ] Do not make information depend on motion. Browser specs that cover this call `page.emulateMedia({ reducedMotion: "reduce" })` (`apps/web/e2e/heyreach-export.spec.ts`).

## Loading, empty and error states

- [ ] Loading: a container with `role="status"`, `aria-busy="true"`, `aria-live="polite"`, an `sr-only` catalog message, and `Skeleton` blocks marked `aria-hidden` (`apps/web/src/app/loading.tsx`, `apps/web/src/app/(workspace)/loading.tsx`).
- [ ] Empty: use `Empty`, `EmptyHeader`, `EmptyTitle`, `EmptyDescription` from `apps/web/src/components/ui/empty.tsx`, with copy that says what to do next (`Product.Companies.empty`).
- [ ] Error: use `Alert` (it renders `role="alert"`) or `PageState` with `announceError` (`apps/web/src/components/page-state.tsx`). A recoverable error offers an action, as `apps/web/src/app/error.tsx` offers a retry.
- [ ] A status that is not urgent uses `role="status"`, not `role="alert"`, as the Triage unavailable `Alert` does.
- [ ] Each state has catalog copy, and each state is rendered by a test.

## What unit tests can and cannot prove

Vitest runs in jsdom with `@testing-library/react` and `fireEvent` (there is no `user-event` dependency in `apps/web/package.json`). Use role and name queries (`getByRole("button", { name: ... })`) so the test fails when a label disappears. jsdom does not compute layout, contrast or focus rings. Those are covered by the axe and viewport checks in the Playwright suites (`apps/web/e2e/accessibility.ts`), which `writing-browser-tests` explains.

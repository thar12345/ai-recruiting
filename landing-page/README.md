# Provena landing page

Provena OS serves this page at `/` and its assets under `/landing-assets/`.
Run `pnpm dev` from the repository root and open <http://127.0.0.1:3000/>.

Edit `index.html`, `styles.css`, and `site.js` to update the marketing page.
Copy marked `{{key}}` comes from `Product.Landing` in `apps/web/messages/en.json`,
and the key lists in `apps/web/src/features/landing/landing-pages.ts`.
The console examples use fictional people, companies and scores, shown without an "Illustrative" label at the page owner's request. The "Start a search" form submits a
name, email address and optional company website to `/api/search-requests`. The
workflow sends accepted submissions to the private Slack channel configured in
`SLACK_SEARCH_REQUEST_CHANNEL_ID`.

`intelligence/` holds the earlier talent-intelligence page, served at
`/intelligence` with its own `styles.css` and `site.js` and the
`Product.IntelligenceLanding` copy. It shares `assets/` with the home page.

The site serves the same Figtree and Fraunces variants as the Provena OS v2
preview. The fonts and their SIL Open Font Licenses are bundled in `assets/`.

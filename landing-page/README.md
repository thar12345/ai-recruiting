# Provena landing page

Provena OS serves this page at `/` and its assets under `/landing-assets/`.
Run `pnpm dev` from the repository root and open <http://127.0.0.1:3000/>.

Edit `index.html`, `styles.css`, and `site.js` to update the marketing page.
The terminal examples use illustrative data. The waitlist form submits a name,
email address and optional company website to `/api/search-requests`. The workflow
sends accepted submissions to the private
Slack channel configured in `SLACK_SEARCH_REQUEST_CHANNEL_ID`.

The site serves the same Figtree and Fraunces variants as the Provena OS v2
preview. The fonts and their SIL Open Font Licenses are bundled in `assets/`.

# Provena landing page

Provena OS serves this page at `/` and its assets under `/landing-assets/`.
Run `pnpm dev` from the repository root and open <http://127.0.0.1:3000/>.

Edit `index.html`, `styles.css`, and `site.js` to update the marketing page.
The recruiting demos use sample data and run in the browser.

The hero uses muted H.264 films in `apps/web/public/brand/films/`. To edit the cut, change `film/sequence.mjs` and run `node apps/web/scripts/render-landing-film.mjs` from the repository root with Chrome and FFmpeg installed. The renderer exports all three roles in landscape and portrait, with a reduced-motion poster for each.

The ChatGPT toolbar uses the controls shown on page 8 of [OpenAI’s ChatGPT Enterprise prompt pack](https://cdn.openai.com/pdf/b96a6047-53b2-43bd-85b9-44885cf4007a%20/chatgpt-enterprise-prompt-pack-for-financial-services.pdf). The Grok Bot composer uses the ends of the input field from a [desktop screenshot on the Cursor forum](https://forum.cursor.com/t/grok-bot-not-starting-desktop/169889). The prompts and Provena connection states are authored for the film.

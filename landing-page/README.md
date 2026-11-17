# Provena landing page

A static preview of the Provena marketing site. The recruiting demos use sample data and run in the browser.

From the repository root, serve the folder with Python 3:

```sh
python3 -m http.server 8766 --bind 127.0.0.1 --directory landing-page
```

Open <http://127.0.0.1:8766/>. Edit `index.html`, `styles.css`, and `site.js` to update the page.

The header always links to the Provena OS home route, which handles Google login
and workspace routing. The hosted preview shows **View dashboard** for an active
Member once the OS landing-session route is deployed. Local copies show **Login**.

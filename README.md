# ekshenXV site sources

- `content/site.json` — apps, texts (EN/RU), releases, screenshots, cards. Edited by the admin page (`/admin`).
- `media-src/` — uploaded source images (screenshots, custom cards). The build turns them into slides,
  thumbnails, home cards and hover previews (`scripts/media.js`, cached in `.media-cache/`).
- `static/` — files copied as they are (scripts, styles, fonts, info and 404 pages, the admin page).
- `templates/layout.html` — shared page shell.
- `build.js` — `node build.js <out-dir> [--prod]` generates the site (needs ffmpeg and Chrome).
- `scripts/update-releases.js` — writes each app's latest GitHub release into site.json.

Publish: commit and push to main — GitHub Actions builds and deploys (.github/workflows/pages.yml),
and checks for new app releases every 15 minutes.

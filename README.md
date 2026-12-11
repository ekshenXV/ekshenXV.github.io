# ekshenXV site sources

- `content/site.json` — apps, texts (EN/RU), releases, screenshots, cards. Edit this.
- `static/` — files copied as they are (scripts, styles, fonts, media, info and 404 pages).
- `templates/layout.html` — shared page shell.
- `build.js` — `node build.js <out-dir>` generates the site (home, app pages, app list script).

Publish: commit and push to main — GitHub Actions builds and deploys (.github/workflows/pages.yml).

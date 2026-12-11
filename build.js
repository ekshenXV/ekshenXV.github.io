// Builds the ekshenXV site from content/site.json.
//  static/              files copied as they are (scripts, styles, fonts, media, info and 404 pages)
//  templates/layout.html  the shared page shell ({{lang}} {{meta}} {{skip}} {{page}})
//  content/site.json    everything that changes: apps, texts, releases, screenshots, cards
// Generated: index.html, ru/index.html, work/<slug>/index.html, ru/work/<slug>/index.html,
//            _astro/content.CFZxyfkA.js (app list for the site scripts).
// With --prod (the live build) it also adds what only the public site needs: absolute og:image,
// canonical/og:url/hreflang links, noindex on the 404 page, 404.html and CNAME.
// Usage: node build.js <out-dir> [--prod]   (the out dir is replaced, except .git)
const fs = require('fs');
const path = require('path');

const here = __dirname;
const args = process.argv.slice(2);
const prod = args.includes('--prod');
const out = args.find((a) => !a.startsWith('--'));
if (!out) throw new Error('usage: node build.js <out-dir> [--prod]');

const data = JSON.parse(fs.readFileSync(path.join(here, 'content', 'site.json'), 'utf8'));
const layout = fs.readFileSync(path.join(here, 'templates', 'layout.html'), 'utf8');
const { site, apps } = data;
const LANGS = ['en', 'ru'];

const T = {
  en: { locale: 'en_US', skip: 'Skip to content', nav: 'Language', release: 'Release', source: 'Source', builds: 'Builds',
        allReleases: 'All releases', next: 'Next Project', download: (n, p) => `Download ${n} for ${p}`, downloadLabel: (p) => `Download for ${p}` },
  ru: { locale: 'ru_RU', skip: 'Перейти к содержимому', nav: 'Язык', release: 'Версия', source: 'Исходный код', builds: 'Сборки',
        allReleases: 'Все релизы', next: 'Следующий проект', download: (n, p) => `Скачать ${n} для ${p}`, downloadLabel: (p) => `Скачать для ${p}` },
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pre = (lang) => (lang === 'en' ? '' : '/' + lang);

// --- checks: a broken content file must never reach the live site
const slugs = new Set();
for (const a of apps) {
  for (const k of ['slug', 'name', 'color', 'repo', 'platform', 'card', 'hover']) if (!a[k]) throw new Error(`app ${a.slug || '?'}: missing ${k}`);
  if (!/^[a-z0-9-]+$/.test(a.slug)) throw new Error(`bad slug ${a.slug}`);
  if (slugs.has(a.slug)) throw new Error(`duplicate slug ${a.slug}`);
  slugs.add(a.slug);
  for (const l of LANGS) {
    if (!a.description?.[l]) throw new Error(`${a.slug}: missing ${l} description`);
    if (!a.screens?.[l]?.length) throw new Error(`${a.slug}: no ${l} screenshots`);
  }
  if (!a.release?.tag || !a.release?.asset) throw new Error(`${a.slug}: missing release`);
}
if (!apps.length) throw new Error('no apps');

function meta(title, desc, lang) {
  const t = esc(title), d = esc(desc);
  return `<title>${t}</title><meta content="${d}" name="description"/><meta content="${T[lang].locale}" property="og:locale"/>` +
    `<meta content="website" property="og:type"/><meta content="${t}" property="og:title"/><meta content="${d}" property="og:description"/>` +
    `<meta content="${esc(site.name)}" property="og:site_name"/><meta content="/media/og.png" property="og:image"/>` +
    `<meta content="1200" property="og:image:width"/><meta content="900" property="og:image:height"/><meta content="image/png" property="og:image:type"/>` +
    `<meta content="summary_large_image" name="twitter:card"/><meta content="${t}" name="twitter:title"/><meta content="${d}" name="twitter:description"/>` +
    `<meta content="/media/og.png" name="twitter:image"/><meta content="${esc(site.name)}" name="author"/>`;
}

function head(lang, enHref, ruHref) {
  const cur = (l) => (l === lang ? ' aria-current="true"' : '');
  return `<a class="logo" href="${pre(lang)}/">${esc(site.name)}</a> <nav aria-label="${T[lang].nav}" class="nav"> ` +
    `<a class="nav-link link" href="${enHref}" hreflang="en" lang="en"${cur('en')}>EN</a> ` +
    `<a class="nav-link link" href="${ruHref}" hreflang="ru" lang="ru"${cur('ru')}>RU</a> </nav>`;
}

const footer = () =>
  `<div class="metas footer-metas"> <dl class="meta meta-profile"> <dt class="label">GitHub</dt> <dd> ` +
  `<a class="text link" href="${esc(site.github)}" rel="noopener noreferrer" target="_blank">${esc(site.handle)}</a>   </dd> </dl> </div>`;

function page(lang, title, desc, body) {
  return layout.replace('{{lang}}', lang).replace('{{meta}}', meta(title, desc, lang)).replace('{{skip}}', T[lang].skip).replace('{{page}}', body);
}

function home(lang) {
  const p = pre(lang);
  const items = apps.map((a) =>
    `<li class="project-item"> <a class="project" data-id="${a.slug}" data-src="${esc(a.card)}" href="${p}/work/${a.slug}"> ` +
    `<figure class="media-wrapper image-wrapper" data-src="${esc(a.card)}"> <img alt="${esc(a.name)}" class="media image" decoding="async" fetchpriority="high" height="356" loading="eager" src="${esc(a.card)}" width="548"/> </figure> ` +
    `<span class="project-meta mobile-only"> <span class="title">${esc(a.name)}</span> </span> </a> </li>`).join('');
  const titles = apps.map((a) =>
    `<li> <a class="project-title" data-id="${a.slug}" href="${p}/work/${a.slug}"> <span class="project-title-text">${esc(a.name)}</span> </a> </li>`).join('');
  const videos = apps.map((a) =>
    `<div class="project-video" data-id="${a.slug}"> <figure class="media-wrapper video-wrapper" data-src="${esc(a.hover)}"> ` +
    `<video aria-hidden="true" class="media video" height="80" loop="" muted="" playsinline="" preload="none" src="${esc(a.hover)}" tabindex="-1" width="122"></video> </figure> </div>`).join('');
  const body =
    `<div class="page" data-router="container" data-router-namespace="home" data-slug="home" id="home" tabindex="-1"> ${head(lang, '/', '/ru/')} ` +
    `<main class="page-content" id="page-content" tabindex="-1"> <div class="text-wrapper"> <h1 class="title">${site.home.heading}</h1> </div> ` +
    `<div class="work"> <ul class="projects">${items}</ul> <div class="project-index desktop-only"> <ul class="project-titles">${titles}</ul> ` +
    `<div class="project-videos">${videos}</div> </div> </div> ${footer()} </main> </div>`;
  return page(lang, `${site.home.title[lang]} | ${site.name}`, site.home.description[lang], body);
}

function work(a, i, lang) {
  const t = T[lang], p = pre(lang), next = apps[(i + 1) % apps.length];
  const gh = `https://github.com/${a.repo}`;
  const dl = `${gh}/releases/download/${a.release.tag}/${a.release.asset}`;
  const shots = a.screens[lang].map((src) =>
    `<figure class="media-wrapper video-wrapper" data-src="${esc(src)}"> <video aria-hidden="true" class="media video" height="390" loop="" muted="" playsinline="" preload="none" src="${esc(src)}" tabindex="-1" width="690"></video> </figure>`).join('');
  const body =
    `<div class="page" data-router="container" data-router-namespace="work" data-slug="${a.slug}" id="work" tabindex="-1"> ${head(lang, `/work/${a.slug}`, `/ru/work/${a.slug}`)} ` +
    `<main class="page-content" id="page-content" tabindex="-1"> <h1 class="title">${esc(a.name)}</h1> <p class="description">${esc(a.description[lang])}</p> ` +
    `<div class="metas"> <dl class="meta"> <dt class="label">${t.release}</dt> <dd class="text">${esc(a.release.tag)}</dd> </dl> ` +
    `<dl class="meta"> <dt class="label">${t.source}</dt> <dd><a class="link text" href="${gh}" rel="noopener noreferrer" target="_blank">GitHub</a></dd> </dl> ` +
    `<dl class="meta"> <dt class="label">${t.builds}</dt> <dd> <a class="visit link text" href="${gh}/releases" rel="noopener noreferrer" target="_blank"> ` +
    `<span class="visit-text">${t.allReleases}</span> <span class="visit-arrow"></span> </a> </dd> </dl> </div> ` +
    `<div class="content"> ${shots} </div> ` +
    `<a aria-label="${esc(t.download(a.name, a.platform))}" class="download" href="${esc(dl)}"> <span aria-hidden="true" class="download-bg"></span> ` +
    `<span class="download-label">${esc(t.downloadLabel(a.platform))}</span> <span aria-hidden="true" class="download-arrow"></span> </a> ` +
    `<div class="work-bottom"> ${footer()} <a class="next-project" data-id="${next.slug}" href="${p}/work/${next.slug}"> ` +
    `<span class="meta"> <span class="label">${t.next}</span> <span class="text link"> ${esc(next.name)} </span> </span> ` +
    `<figure class="media-wrapper image-wrapper" data-src="${esc(next.card)}"> <img alt="${esc(next.name)}" class="media image" decoding="async" fetchpriority="auto" height="80" loading="lazy" src="${esc(next.card)}" width="122"/> </figure> </a> </div> </main> </div>`;
  return page(lang, `${a.name} | ${site.name}`, a.description[lang], body);
}

function contentModule() {
  const projects = {};
  for (const a of apps) {
    const ruOwn = a.screens.ru.some((s, k) => s !== a.screens.en[k]) || a.screens.ru.length !== a.screens.en.length;
    projects[a.slug] = {
      title: a.name, slug: a.slug, year: a.year, role: a.role, url: `https://github.com/${a.repo}`,
      description: a.description.en, image: a.card, video: a.hover, media: a.screens.en,
      darkColor: a.color, lightColor: a.color,
      ...(ruOwn ? { thumbsRu: a.screens.ru.length } : {}),
    };
  }
  return 'export const c = ' + JSON.stringify({ rafi: { info: '/media/info.webp' }, projects }, null, 2) + ';\n';
}

// --- check that every file the pages point at exists
const st = path.join(here, 'static');
const need = new Set();
for (const a of apps) {
  need.add(a.card); need.add(a.hover);
  for (const l of LANGS) for (const s of a.screens[l]) need.add(s);
  for (let k = 1; k <= 5; k++) need.add(`/thumbs/${a.slug}/${k}.jpg`);
  if (a.screens.ru.some((s, k) => s !== a.screens.en[k])) for (let k = 1; k <= a.screens.ru.length; k++) need.add(`/thumbs/ru/${a.slug}/${k}.jpg`);
}
const missing = [...need].filter((u) => !fs.existsSync(path.join(st, u)));
if (missing.length) throw new Error('missing files:\n  ' + missing.join('\n  '));

// --- write
fs.mkdirSync(out, { recursive: true });
for (const e of fs.readdirSync(out)) if (e !== '.git') fs.rmSync(path.join(out, e), { recursive: true, force: true });
fs.cpSync(st, out, { recursive: true });
const write = (rel, s) => { const f = path.join(out, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
for (const l of LANGS) {
  write(path.join(pre(l), 'index.html'), home(l));
  apps.forEach((a, i) => write(path.join(pre(l), 'work', a.slug, 'index.html'), work(a, i, l)));
}
write('_astro/content.CFZxyfkA.js', contentModule());

if (prod) {
  const origin = site.origin;
  if (!origin) throw new Error('site.origin missing');
  const once = (s, from, to, label) => {
    const n = s.split(from).length - 1;
    if (n !== 1) throw new Error(`${label}: expected 1, found ${n}: ${from}`);
    return s.replace(from, to);
  };
  const pages = (dir, rel = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.name === '.git' ? [] : e.isDirectory() ? pages(path.join(dir, e.name), rel + e.name + '/') : e.name === 'index.html' ? [rel] : []);
  for (const rel of pages(out)) {
    const f = path.join(out, rel, 'index.html');
    let s = fs.readFileSync(f, 'utf8');
    s = once(s, '<meta content="/media/og.png" property="og:image"/>', `<meta content="${origin}/media/og.png" property="og:image"/>`, f);
    s = once(s, '<meta content="/media/og.png" name="twitter:image"/>', `<meta content="${origin}/media/og.png" name="twitter:image"/>`, f);
    let extra;
    if (rel === '404/') extra = '<meta content="noindex" name="robots"/>';
    else {
      const url = `${origin}/${rel}`, enRel = rel.startsWith('ru/') ? rel.slice(3) : rel;
      extra = `<link href="${url}" rel="canonical"/><link href="${origin}/${enRel}" hreflang="en" rel="alternate"/>` +
        `<link href="${origin}/ru/${enRel}" hreflang="ru" rel="alternate"/><link href="${origin}/${enRel}" hreflang="x-default" rel="alternate"/>` +
        `<meta content="${url}" property="og:url"/>`;
    }
    s = once(s, '<meta content="website" property="og:type"/>', '<meta content="website" property="og:type"/>' + extra, f);
    fs.writeFileSync(f, s);
  }
  fs.copyFileSync(path.join(out, '404', 'index.html'), path.join(out, '404.html'));
  fs.writeFileSync(path.join(out, 'CNAME'), new URL(origin).host + '\n');
}
console.log(`built ${out}: ${apps.length} apps, ${LANGS.length} languages${prod ? ', live version' : ''}`);

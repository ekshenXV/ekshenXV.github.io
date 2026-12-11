// Turns the uploaded source images (media-src/...) into what the site shows:
//   slides     /media/work/<slug>/<hash>.mp4 (RU-only ones under /media/work/<slug>/ru/)
//              1-second still H.264 1280x738; the image is padded to the carousel ratio 1.736
//              with a blurred copy of itself ("blur") or by smearing its edge colour ("smear")
//   thumbs     /thumbs/<slug>/N.jpg and /thumbs/ru/<slug>/N.jpg (960x552, shown until a slide loads)
//   card       /media/work/<slug>/card-<hash>.webp (1080x666): static/admin/card.html rendered by
//              headless Chrome at 2x, or the uploaded card image itself
//   hover      /media/work/<slug>/hover-<hash>.mp4 (480x276 slideshow of the EN slides)
// Results are cached in .media-cache by a hash of the inputs, so unchanged media is not rebuilt.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const RECIPE = 1; // bump to rebuild everything after changing a recipe
const AR = 1.736;
const root = path.join(__dirname, '..');
const cacheDir = path.join(root, '.media-cache');

const sha = (b) => crypto.createHash('sha1').update(b).digest('hex');
const fileHash = new Map();
function hashOf(rel) {
  if (!fileHash.has(rel)) {
    const f = path.join(root, rel);
    if (!fs.existsSync(f)) throw new Error(`missing file: ${rel}`);
    fileHash.set(rel, sha(fs.readFileSync(f)));
  }
  return fileHash.get(rel);
}
const key = (o) => sha(JSON.stringify({ RECIPE, ...o })).slice(0, 12);

function ff(args) { execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'inherit'] }); }
function size(f) {
  const o = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).toString().trim();
  const [w, h] = o.split(',').map(Number);
  return { w, h };
}
function chrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const c of ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']) if (fs.existsSync(c)) return c;
  throw new Error('Chrome not found (set CHROME)');
}
const fileUrl = (f) => 'file://' + (path.resolve(f).replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1:'));

function cached(name, make) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const f = path.join(cacheDir, name);
  if (!fs.existsSync(f)) { const tmp = f + '.tmp' + path.extname(f); make(tmp); fs.renameSync(tmp, f); }
  return f;
}

function slide(src, pad) {
  const k = key({ t: 'slide', src: hashOf(src), pad });
  const mp4 = cached(`${k}.mp4`, (out) => {
    const { w, h } = size(path.join(root, src));
    let W = w, H = h, X = 0, Y = 0;
    if (w / h < AR) { W = Math.ceil((h * AR) / 2) * 2; X = Math.floor((W - w) / 2); }
    else if (w / h > AR) { H = Math.ceil(w / AR / 2) * 2; Y = Math.floor((H - h) / 2); }
    const tail = 'scale=1280:738:flags=lanczos,format=yuvj420p';
    const args = ['-loop', '1', '-framerate', '12', '-t', '1', '-i', path.join(root, src)];
    if (pad === 'smear') {
      const fb = X ? `left=${X}:right=${W - w - X}` : `top=${Y}:bottom=${H - h - Y}`;
      args.push('-vf', `format=rgb24,pad=${W}:${H}:${X}:${Y}${X || Y ? `,fillborders=${fb}:mode=smear` : ''},${tail}`);
    } else {
      args.push('-filter_complex', `[0]split[a][b];[a]scale=${W}:${H},boxblur=40:2[bg];[bg][b]overlay=${X}:${Y},${tail}`);
    }
    ff([...args, '-c:v', 'libx264', '-profile:v', 'high', '-crf', '14', '-tune', 'stillimage', '-movflags', '+faststart', '-an', out]);
  });
  const jpg = cached(`${k}.jpg`, (out) => ff(['-i', mp4, '-frames:v', '1', '-vf', 'scale=960:552:flags=lanczos', '-q:v', '2', out]));
  return { k, mp4, jpg };
}

function hover(slides) {
  const k = key({ t: 'hover', s: slides.map((s) => s.k) });
  const mp4 = cached(`${k}.mp4`, (out) => {
    const n = slides.length;
    const inputs = slides.flatMap((s) => ['-i', s.mp4]);
    const chains = slides.map((_, i) => `[${i}]trim=0:1,loop=28:1:0,setpts=N/18/TB[v${i}]`).join(';');
    const cat = slides.map((_, i) => `[v${i}]`).join('');
    ff([...inputs, '-filter_complex', `${chains};${cat}concat=n=${n},fps=18,scale=480:276:flags=lanczos,format=yuvj420p`,
      '-frames:v', String(29 * n), '-c:v', 'libx264', '-profile:v', 'high', '-crf', '16', '-tune', 'stillimage', '-movflags', '+faststart', '-an', out]);
  });
  return { k, mp4 };
}

function card(app) {
  const c = app.card || {};
  if (c.image) {
    const k = key({ t: 'cardimg', src: hashOf(c.image) });
    return { k, webp: cached(`${k}.webp`, (out) => ff(['-i', path.join(root, c.image), '-vf', 'scale=1080:666:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:666', '-c:v', 'libwebp', '-quality', '95', out])) };
  }
  const tpl = path.join(root, 'static', 'admin', 'card.html');
  const k = key({ t: 'card', src: hashOf(c.screen), name: app.name, glow: c.glow, meta: c.meta || '', tpl: sha(fs.readFileSync(tpl)) });
  const webp = cached(`${k}.webp`, (out) => {
    const png = out + '.png';
    const hash = new URLSearchParams({ n: app.name, i: fileUrl(path.join(root, c.screen)), g: c.glow || '#8f8cf0', ...(c.meta ? { m: c.meta } : {}) }).toString();
    const args = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--force-device-scale-factor=2',
      '--window-size=1080,666', '--virtual-time-budget=4000', `--screenshot=${png}`];
    if (process.platform === 'linux') args.push('--no-sandbox');
    execFileSync(chrome(), [...args, fileUrl(tpl) + '#' + hash], { stdio: 'ignore' });
    if (!fs.existsSync(png)) throw new Error(`card render failed for ${app.slug}`);
    ff(['-i', png, '-vf', 'scale=1080:666:flags=lanczos', '-c:v', 'libwebp', '-quality', '95', out]);
    fs.rmSync(png);
  });
  return { k, webp };
}

// Builds every app's media into <out>; returns { slug: { en: [urls], ru: [urls], ruOwn, card, hover } }.
function buildMedia(apps, out) {
  const res = {};
  const put = (from, url) => { const f = path.join(out, url); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(from, f); return url; };
  for (const a of apps) {
    const pad = a.pad === 'smear' ? 'smear' : 'blur';
    const en = a.screens.en.map((s) => slide(s, pad));
    const ruSame = !a.screens.ru || a.screens.ru === 'same';
    const ru = ruSame ? en : a.screens.ru.map((s) => slide(s, pad));
    const ruOwn = !ruSame && (ru.length !== en.length || ru.some((s, i) => s.k !== en[i].k));
    const r = { en: [], ru: [], ruOwn };
    en.forEach((s, i) => { r.en.push(put(s.mp4, `/media/work/${a.slug}/${s.k}.mp4`)); put(s.jpg, `/thumbs/${a.slug}/${i + 1}.jpg`); });
    if (ruOwn) ru.forEach((s, i) => { r.ru.push(put(s.mp4, `/media/work/${a.slug}/ru/${s.k}.mp4`)); put(s.jpg, `/thumbs/ru/${a.slug}/${i + 1}.jpg`); });
    else r.ru = r.en;
    const cd = card(a);
    r.card = put(cd.webp, `/media/work/${a.slug}/card-${cd.k}.webp`);
    const hv = hover(en);
    r.hover = put(hv.mp4, `/media/work/${a.slug}/hover-${hv.k}.mp4`);
    res[a.slug] = r;
  }
  return res;
}

module.exports = { buildMedia };

// ekshenXV admin. Runs entirely in the browser; the site has no server.
// Sign-in = a fine-grained GitHub token that can only edit this one repository. Every save is one
// commit to content/site.json (+ uploaded images in media-src/); GitHub Actions then builds and
// publishes the site. Nothing is ever written anywhere except the repository.
'use strict';
const REPO = 'ekshenXV/ekshenXV.github.io';
const OWNER = 'ekshenXV';
const BRANCH = 'main';
const API = 'https://api.github.com';
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMG = 15 * 1024 * 1024;

const S = {
  token: null, user: null,
  content: null, loaded: '',          // working copy of site.json and its text as loaded/saved
  uploads: new Map(),                 // repo path -> { b64, url }
  urls: new Map(),                    // repo path -> object URL (images already in the repo)
  tab: 'apps', sel: 0, latest: {}, busy: false,
};

// ---------- tiny DOM helper (text is always set as text, never as HTML)
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const $ = (s) => document.querySelector(s);
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  requestAnimationFrame(() => t.classList.add('show'));
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.classList.remove('show'); setTimeout(() => (t.hidden = true), 260); }, 2600);
}
function setStatus(msg, cls) { const s = $('#status'); s.textContent = msg || ''; s.className = 'status' + (cls ? ' ' + cls : ''); }

// ---------- GitHub API
async function gh(path, opt = {}) {
  const res = await fetch(API + path, {
    method: opt.method || 'GET',
    headers: { Authorization: `Bearer ${S.token}`, Accept: opt.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', ...(opt.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
    cache: 'no-store',
  });
  if (!res.ok) {
    let m = ''; try { m = (await res.json()).message || ''; } catch {}
    const e = new Error(`GitHub ${res.status}${m ? ': ' + m : ''}`); e.status = res.status; throw e;
  }
  if (opt.blob) return res.blob();
  if (opt.raw) return res.text();
  return res.status === 204 ? null : res.json();
}
const enc = encodeURIComponent;
const pathUrl = (p) => p.split('/').map(enc).join('/');

// ---------- sign-in
function signOut() {
  localStorage.removeItem('xv_tok'); sessionStorage.removeItem('xv_tok');
  S.token = null; S.content = null; S.uploads.clear();
  for (const u of S.urls.values()) URL.revokeObjectURL(u); S.urls.clear();
  $('#tabs').hidden = true; $('#right').hidden = true; showLogin();
}
function showLogin(err) {
  const tokUrl = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
    name: 'ekshenxv.dev admin', description: 'Edit the ekshenxv.dev site from its admin page',
    target_name: OWNER, expires_in: '90', contents: 'write', actions: 'write' });
  const input = h('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: false });
  let remember = false;
  const errEl = h('div', { class: 'err hint', style: 'opacity:1;min-height:2rem' }, err || '');
  const go = async () => {
    const t = input.value.trim(); if (!t) return;
    btn.disabled = true; errEl.textContent = 'Проверяю…';
    try { await signIn(t, remember); } catch (e) { errEl.textContent = e.message; btn.disabled = false; }
  };
  const btn = pill('Войти', go, { icon: 'out' });
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  $('#main').replaceChildren(h('div', { class: 'login fade-in' },
    h('h1', { class: 'title' }, 'Admin'),
    h('p', { class: 'lead' }, 'Вход только для владельца сайта — по ключу доступа из вашего аккаунта GitHub. Ключ умеет менять только этот сайт и хранится только в этом браузере.'),
    h('ol', {},
      h('li', {}, 'Откройте ', h('a', { href: tokUrl, target: '_blank', rel: 'noopener' }, 'создание ключа на GitHub'), '.'),
      h('li', {}, 'Repository access → Only select repositories → ', h('b', {}, 'ekshenXV.github.io'), '.'),
      h('li', {}, 'Permissions: ', h('b', {}, 'Contents'), ' и ', h('b', {}, 'Actions'), ' — Read and write.'),
      h('li', {}, 'Generate token → скопируйте ключ и вставьте ниже.')),
    field('Ключ доступа', input),
    h('div', { class: 'row mt' }, btn, check('Запомнить на этом устройстве', false, (v) => (remember = v))),
    errEl));
  input.focus();
}
async function signIn(token, remember) {
  S.token = token;
  let user, repo;
  try { [user, repo] = await Promise.all([gh('/user'), gh(`/repos/${REPO}`)]); }
  catch (e) { S.token = null; throw new Error(e.status === 401 ? 'Ключ не подходит или устарел.' : e.status === 404 ? 'У ключа нет доступа к репозиторию сайта.' : e.message); }
  if (user.login.toLowerCase() !== OWNER.toLowerCase()) { S.token = null; throw new Error(`Это ключ аккаунта ${user.login}. Вход только для ${OWNER}.`); }
  if (repo.permissions && !repo.permissions.push) { S.token = null; throw new Error('У ключа нет права записи (Contents: Read and write).'); }
  S.user = user.login;
  (remember ? localStorage : sessionStorage).setItem('xv_tok', token);
  if (!remember) localStorage.removeItem('xv_tok');
  await loadContent();
}

// ---------- content
async function loadContent() {
  $('#main').replaceChildren(h('div', { class: 'page muted' }, 'Загружаю данные сайта…'));
  const text = await gh(`/repos/${REPO}/contents/content/site.json?ref=${BRANCH}`, { raw: true });
  S.content = JSON.parse(text);
  S.loaded = JSON.stringify(S.content);
  S.base = JSON.parse(text);
  $('#tabs').hidden = false; $('#right').hidden = false;
  setStatus(`Вошли как ${S.user}`);
  try { render(); } catch (e) { $('#main').replaceChildren(h('div', { class: 'page err' }, 'Ошибка страницы: ' + e.message)); throw e; }
  refreshLatest();
}
const dirty = () => S.content && JSON.stringify(S.content) !== S.loaded;
function changed() { $('#save').disabled = !dirty() || S.busy; }
window.addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });

function imgUrl(p) {
  if (S.uploads.has(p)) return S.uploads.get(p).url;
  if (S.urls.has(p)) return S.urls.get(p);
  const ph = 'data:image/svg+xml,' + enc('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>');
  S.urls.set(p, ph);
  gh(`/repos/${REPO}/contents/${pathUrl(p)}?ref=${BRANCH}`, { raw: true, blob: true })
    .then((b) => { const u = URL.createObjectURL(b); S.urls.set(p, u); document.querySelectorAll(`img[data-p="${CSS.escape(p)}"]`).forEach((i) => (i.src = u)); refreshPreview(); })
    .catch(() => S.urls.delete(p));
  return ph;
}
function img(p) { return h('img', { src: imgUrl(p), 'data-p': p, alt: '' }); }

function pickFiles(multiple) {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept: IMG_TYPES.join(','), multiple });
    i.addEventListener('change', () => resolve([...i.files]));
    i.click();
  });
}
async function addUpload(file, slug) {
  if (!IMG_TYPES.includes(file.type)) throw new Error(`${file.name}: нужен PNG, JPG или WebP`);
  if (file.size > MAX_IMG) throw new Error(`${file.name}: файл больше 15 МБ`);
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[file.type];
  const id = crypto.getRandomValues(new Uint32Array(2)).reduce((s, n) => s + n.toString(36), '').slice(0, 10);
  const p = `media-src/${slug}/${id}.${ext}`;
  const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
  S.uploads.set(p, { b64, url: URL.createObjectURL(file) });
  return p;
}

// ---------- rendering (site design: labels over values, outlined pills, no boxes)
const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(kind) {
  const d = { down: 'M4.35 0H5.65V6.86L8.42 4.09L9.34 5.01L5 9.35L0.66 5.01L1.58 4.09L4.35 6.86V0Z',
    out: 'M0.909801 7.69602L0 6.78125L5.51349 1.25781H1.28764L1.29759 0H7.68608V6.39347H6.41832L6.42827 2.16761L0.909801 7.69602Z' }[kind];
  const s = document.createElementNS(SVG_NS, 'svg'); s.setAttribute('viewBox', kind === 'out' ? '0 0 8 8' : '0 0 10 10'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', 'currentColor'); s.append(p);
  return s;
}
function pill(label, onclick, opts = {}) { return h('button', { class: 'pill' + (opts.small ? ' small' : ''), onclick, disabled: opts.disabled }, label, opts.icon ? icon(opts.icon) : null); }
function txt(label, onclick, opts = {}) { return h('button', { class: 'txt' + (opts.danger ? ' danger' : '') + (opts.on ? ' on' : ''), onclick, title: opts.title, disabled: opts.disabled }, label); }
function block(title, note, ...kids) { return h('section', { class: 'block' }, h('div', { class: 'head' }, h('h2', {}, title), note ? h('span', { class: 'note' }, note) : null), ...kids); }
function page(title, ...kids) { return h('div', { class: 'page fade-in' }, h('h1', { class: 'title' }, title), ...kids); }
function check(labelText, checked, onchange, type = 'checkbox', name) {
  const c = h('input', { type, checked, name }); c.addEventListener('change', () => onchange(c.checked));
  return h('label', { class: 'check' }, c, labelText);
}

function render() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  const main = $('#main');
  if (S.tab === 'apps') main.replaceChildren(renderApps());
  else if (S.tab === 'home') main.replaceChildren(renderHome());
  else main.replaceChildren(renderReleases());
  fitPreview();
  changed();
}
function field(labelText, input, hint) { return h('div', { class: 'f' }, h('label', {}, labelText), input, hint ? h('div', { class: 'hint' }, hint) : null); }
function text(obj, key, opts = {}) {
  const el = h(opts.area ? 'textarea' : 'input', { ...(opts.area ? {} : { type: 'text' }), value: obj[key] ?? '', placeholder: opts.ph || '', spellcheck: !!opts.area });
  el.addEventListener('input', () => { obj[key] = el.value; opts.on && opts.on(); changed(); });
  return el;
}
function color(obj, key, on) {
  const el = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(obj[key] || '') ? obj[key] : '#8f8cf0' });
  el.addEventListener('input', () => { obj[key] = el.value; on && on(); changed(); });
  return el;
}

function renderApps() {
  const apps = S.content.apps;
  if (S.sel >= apps.length) S.sel = Math.max(0, apps.length - 1);
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= apps.length) return; [apps[i], apps[j]] = [apps[j], apps[i]]; S.sel = j; render(); };
  const list = h('div', { class: 'list' },
    h('div', { class: 'label' }, 'Приложения'),
    apps.map((a, i) => h('div', { class: 'item' + (i === S.sel ? ' on' : '') },
      h('button', { class: 'nm', onclick: () => { S.sel = i; render(); } }, a.name || 'Без названия', a.hidden ? h('span', { class: 'muted' }, ' · скрыто') : null),
      h('span', { class: 'ord' }, txt('↑', () => move(i, -1), { title: 'Выше', disabled: i === 0 }), txt('↓', () => move(i, 1), { title: 'Ниже', disabled: i === apps.length - 1 })))),
    h('div', { class: 'mt' }, txt('+ Добавить приложение', newApp)),
    h('div', { class: 'hint' }, 'Порядок здесь — порядок на главной.'));
  const a = apps[S.sel];
  return page(a ? a.name || 'App' : 'Apps', h('div', { class: 'layout' }, list, a ? appEditor(a) : h('div', { class: 'muted' }, 'Нет приложений.')));
}

function newApp() {
  const name = prompt('Название приложения (латиницей, как на GitHub):');
  if (!name) return;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) return toast('Название должно содержать латинские буквы или цифры');
  if (S.content.apps.some((a) => a.slug === slug)) return toast('Такое приложение уже есть');
  S.content.apps.push({ slug, name, year: new Date().getFullYear(), role: '', color: '#8f8cf0', repo: `${OWNER}/${slug}`, platform: 'Windows',
    description: { en: '', ru: '' }, release: { tag: '', asset: '', pattern: '' }, pad: 'blur', screens: { en: [], ru: 'same' },
    card: { screen: '', glow: '#8f8cf0' }, hidden: true, _new: true });
  S.sel = S.content.apps.length - 1; render();
  toast('Добавлено скрытым. Заполните и снимите «Скрыть с сайта»');
}

function appEditor(a) {
  const isNew = !!a._new;
  const basics = block('Основное', null,
    h('div', { class: 'grid3' },
      field('Название', text(a, 'name', { on: () => { refreshPreview(); const t = document.querySelector('.title'); if (t) t.textContent = a.name || 'App'; } })),
      field('Адрес страницы', isNew ? text(a, 'slug') : h('input', { type: 'text', value: '/work/' + a.slug, disabled: true }), isNew ? 'латиница, цифры, дефис' : 'не меняется, чтобы не ломать ссылки'),
      field('Тип, по-английски', text(a, 'role', { ph: 'Voice chat' })),
      field('Репозиторий на GitHub', text(a, 'repo', { ph: 'ekshenXV/app' })),
      field('Платформа', text(a, 'platform', { ph: 'Windows' }), 'на кнопке: Download for …'),
      field('Цвет страницы', h('div', { class: 'row' }, color(a, 'color')), 'оттенок сцены на странице приложения')),
    h('div', { class: 'row mt' },
      check('Скрыть с сайта', !!a.hidden, (v) => { a.hidden = v; render(); }),
      h('span', { style: 'margin-left:auto' }, txt('Удалить приложение', () => {
        if (!confirm(`Удалить «${a.name}» с сайта? Можно отменить, пока не нажали «Сохранить».`)) return;
        S.content.apps.splice(S.content.apps.indexOf(a), 1); S.sel = 0; render(); }, { danger: true }))));

  const texts = block('Описание', 'под названием на странице приложения',
    h('div', { class: 'grid2' }, field('English', text(a.description, 'en', { area: true })), field('Русский', text(a.description, 'ru', { area: true }))));

  const assetsBox = h('div', { class: 'assets' });
  const rel = block('Скачивание', 'ссылка обновляется сама после нового релиза на GitHub',
    h('div', { class: 'grid3' },
      field('Версия на сайте', h('input', { type: 'text', value: a.release.tag || '—', disabled: true })),
      field('Файл', h('input', { type: 'text', value: a.release.asset || '—', disabled: true })),
      field('Правило выбора файла', text(a.release, 'pattern', { ph: '^App-.*\\.exe$' }), 'по нему берётся файл из каждого нового релиза')),
    h('div', { class: 'mt' }, pill('Выбрать файл из последнего релиза', async () => {
      assetsBox.replaceChildren(h('span', { class: 'muted' }, 'Смотрю последний релиз…'));
      try {
        const r = await gh(`/repos/${a.repo}/releases/latest`);
        const files = (r.assets || []).filter((x) => !/\.(json|txt|sha256|sig|asc)$/i.test(x.name));
        if (!files.length) return assetsBox.replaceChildren(h('span', { class: 'err' }, `В релизе ${r.tag_name} нет файлов.`));
        assetsBox.replaceChildren(h('span', { class: 'label' }, `Релиз ${r.tag_name}. Какой файл скачивать по кнопке?`),
          ...files.map((x) => h('button', { class: 'txt on', onclick: () => {
            a.release = { tag: r.tag_name, asset: x.name, pattern: patternFor(x.name, r.tag_name) };
            toast(`Файл: ${x.name}`); render(); } }, `${x.name}  ·  ${(x.size / 1048576).toFixed(1)} МБ`)));
      } catch (e) { assetsBox.replaceChildren(h('span', { class: 'err' }, e.status === 404 ? 'У репозитория нет релизов (или неверное имя).' : e.message)); }
    }, { small: true, icon: 'down' })), assetsBox);

  const padSel = h('select', {}, h('option', { value: 'blur' }, 'размытой копией скриншота'), h('option', { value: 'smear' }, 'продолжением цвета краёв — для плоских окон'));
  padSel.value = a.pad || 'blur'; padSel.addEventListener('change', () => { a.pad = padSel.value; changed(); });
  const shots = block('Скриншоты', 'карусель на странице приложения',
    shotList(a, 'en', 'English'),
    h('div', { class: 'mt' }, check('Для русской версии те же скриншоты', a.screens.ru === 'same', (v) => { a.screens.ru = v ? 'same' : [...a.screens.en]; render(); })),
    a.screens.ru === 'same' ? null : h('div', { class: 'mt' }, shotList(a, 'ru', 'Русский')),
    h('div', { class: 'mt', style: 'max-width:56rem' }, field('Если пропорции не совпадают с каруселью, края дополняются', padSel)));

  return h('div', { class: 'editor' }, basics, texts, rel, shots, cardEditor(a));
}

function patternFor(asset, tag) {
  const v = String(tag).replace(/^v/i, '');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (v && asset.includes(v)) return '^' + asset.split(v).map(esc).join('.*') + '$';
  return '^' + esc(asset) + '$';
}

function shotList(a, lang, title) {
  const arr = a.screens[lang];
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; render(); };
  return h('div', {}, h('div', { class: 'label' }, title),
    h('div', { class: 'shots' },
      arr.map((p, i) => h('div', { class: 'shot' }, img(p),
        h('div', { class: 'bar' }, h('span', { class: 'n' }, String(i + 1).padStart(2, '0')),
          txt('←', () => move(i, -1), { title: 'Раньше', disabled: i === 0 }), txt('→', () => move(i, 1), { title: 'Позже', disabled: i === arr.length - 1 }),
          txt('Убрать', () => { arr.splice(i, 1); render(); }, { danger: true })))),
      h('button', { class: 'add', onclick: async () => {
        try { for (const f of await pickFiles(true)) arr.push(await addUpload(f, a.slug)); render(); } catch (e) { toast(e.message); }
      } }, '+ Добавить')));
}

function cardEditor(a) {
  a.card = a.card || { screen: '', glow: '#8f8cf0' };
  const c = a.card;
  const own = !!c.image;
  const all = [...a.screens.en, ...(Array.isArray(a.screens.ru) ? a.screens.ru.filter((p) => !a.screens.en.includes(p)) : [])];
  const upload = async () => { const [f] = await pickFiles(false); if (!f) return render(); try { c.image = await addUpload(f, a.slug); } catch (e) { toast(e.message); } render(); };
  const mode = h('div', { class: 'row', style: 'margin-bottom:3.2rem' },
    check('Сделать из скриншота', !own, () => { delete c.image; c.screen = c.screen || all[0] || ''; render(); }, 'radio', 'cm'),
    check('Своя картинка', own, upload, 'radio', 'cm'));
  let body;
  if (own) {
    body = h('div', { class: 'cardrow' }, h('div', { class: 'preview' }, img(c.image)),
      h('div', {}, h('div', { class: 'hint', style: 'margin-top:0' }, 'Подгоняется под 1080×666: если пропорции другие, края обрезаются.'),
        h('div', { class: 'mt' }, pill('Заменить картинку', upload, { small: true }))));
  } else {
    body = h('div', {},
      h('div', { class: 'cardrow' },
        h('div', { class: 'preview', id: 'cardPreview' }, h('iframe', { src: '/admin/card.html', title: 'Превью карточки', tabIndex: -1, onload: () => { fitPreview(); refreshPreview(); } })),
        h('div', {},
          field('Цвет свечения', h('div', { class: 'row' }, color(c, 'glow', refreshPreview))),
          h('div', { class: 'mt' }, field('Подпись под названием', text(c, 'meta', { ph: 'Windows', on: refreshPreview }))),
          h('div', { class: 'hint mt' }, 'Название берётся из поля «Название». Скриншот для окна — ниже.'))),
      h('div', { class: 'label mt' }, 'Скриншот в карточке'),
      all.length ? h('div', { class: 'shots' }, all.map((p) => h('div', { class: 'shot pick' + (p === c.screen ? ' sel' : ''), onclick: () => { c.screen = p; render(); } }, img(p))))
        : h('div', { class: 'muted' }, 'Сначала добавьте скриншоты.'));
  }
  return block('Карточка на главной', null, mode, body);
}
function fitPreview() {
  const box = document.getElementById('cardPreview'); if (!box) return;
  const f = box.querySelector('iframe'); if (f) f.style.transform = `scale(${box.clientWidth / 1080})`;
}
window.addEventListener('resize', fitPreview);
function refreshPreview() {
  const f = document.querySelector('#cardPreview iframe');
  const a = S.content && S.content.apps[S.sel];
  if (!f || !a || !a.card || a.card.image) return;
  const p = a.card.screen;
  f.contentWindow && (f.contentWindow.location.hash = new URLSearchParams({ n: a.name || '', i: p ? imgUrl(p) : '', g: a.card.glow || '#8f8cf0', ...(a.card.meta ? { m: a.card.meta } : {}) }).toString());
}

function renderHome() {
  const hm = S.content.site.home;
  return page('Home',
    block('Главная страница', 'заголовок вкладки и описание для поисковиков и ссылок',
      h('div', { class: 'grid2' },
        field('Заголовок, English', text(hm.title, 'en')), field('Заголовок, русский', text(hm.title, 'ru')),
        field('Описание, English', text(hm.description, 'en', { area: true })), field('Описание, русский', text(hm.description, 'ru', { area: true })))),
    block('Профиль', 'ссылка внизу страниц',
      h('div', { class: 'grid2' }, field('Ссылка на GitHub', text(S.content.site, 'github')), field('Подпись ссылки', text(S.content.site, 'handle')))));
}

async function refreshLatest() {
  await Promise.all(S.content.apps.map(async (a) => {
    try { const r = await gh(`/repos/${a.repo}/releases/latest`); S.latest[a.slug] = r.tag_name; } catch { S.latest[a.slug] = null; }
  }));
  if (S.tab === 'releases') render();
}
function renderReleases() {
  const runs = h('div', { class: 'rows' }, h('span', { class: 'muted' }, 'Загружаю…'));
  gh(`/repos/${REPO}/actions/workflows/pages.yml/runs?per_page=6`).then((r) => {
    runs.replaceChildren(h('div', { class: 'r h' }, h('span', {}, 'Когда'), h('span', {}, 'Что'), h('span', {}), h('span', {}, 'Итог'), h('span', {})),
      ...r.workflow_runs.map((w) => h('div', { class: 'r' }, h('span', {}, new Date(w.created_at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })),
        h('span', { style: 'grid-column:span 2' }, w.event === 'schedule' ? 'Проверка по расписанию' : w.event === 'workflow_dispatch' ? 'Проверка вручную' : (w.display_title || 'Изменение')),
        runState(w), h('a', { href: w.html_url, target: '_blank', rel: 'noopener' }, 'Подробно ', icon('out')))));
  }).catch((e) => runs.replaceChildren(h('span', { class: 'err' }, e.message)));
  const check = pill('Проверить релизы и обновить сейчас', async () => {
    check.disabled = true;
    try { await gh(`/repos/${REPO}/actions/workflows/pages.yml/dispatches`, { method: 'POST', body: { ref: BRANCH } }); toast('Проверка запущена, займёт пару минут'); setTimeout(render, 4000); }
    catch (e) { toast(e.status === 403 ? 'Ключу не хватает права Actions: Read and write' : e.message); check.disabled = false; }
  });
  return page('Releases',
    block('Версии', 'GitHub сам проверяет новые релизы каждые 15 минут',
      h('div', { class: 'rows' }, h('div', { class: 'r h' }, h('span', {}, 'Приложение'), h('span', {}, 'На сайте'), h('span', {}, 'Последний релиз'), h('span', {}, 'Состояние'), h('span', {})),
        S.content.apps.map((a) => {
          const l = S.latest[a.slug];
          return h('div', { class: 'r' }, h('span', {}, a.name), h('span', {}, a.release.tag || '—'), h('span', {}, l === undefined ? '…' : l || '—'),
            l === undefined ? h('span', {}) : !l ? h('span', { class: 'state bad' }, 'нет релизов') : l === a.release.tag ? h('span', { class: 'state ok' }, 'актуально') : h('span', { class: 'state wait' }, 'обновится само'),
            h('a', { href: `https://github.com/${a.repo}/releases`, target: '_blank', rel: 'noopener' }, 'Релизы ', icon('out')));
        })),
      h('div', { class: 'mt' }, check)),
    block('Последние публикации', null, runs));
}
function runState(w) {
  if (w.status !== 'completed') return h('span', { class: 'state wait' }, 'идёт');
  if (w.conclusion === 'success') return h('span', { class: 'state ok' }, 'готово');
  if (w.conclusion === 'skipped') return h('span', { class: 'state wait' }, 'без изменений');
  return h('span', { class: 'state bad' }, 'ошибка');
}

// ---------- validation (same rules as the build, so a save can never break the site)
function validate(c) {
  const errs = [], slugs = new Set();
  for (const a of c.apps) {
    const n = a.name || a.slug || '?';
    if (!a.name) errs.push(`${n}: нет названия`);
    if (!/^[a-z0-9-]+$/.test(a.slug || '')) errs.push(`${n}: адрес страницы — только латиница, цифры, дефис`);
    if (slugs.has(a.slug)) errs.push(`${n}: такой адрес уже есть`); slugs.add(a.slug);
    if (a.hidden) continue; // hidden apps are drafts: the build skips them
    if (!/^[\w.-]+\/[\w.-]+$/.test(a.repo || '')) errs.push(`${n}: репозиторий в виде владелец/имя`);
    if (!a.platform) errs.push(`${n}: нет платформы`);
    if (!/^#[0-9a-f]{6}$/i.test(a.color || '')) errs.push(`${n}: цвет страницы`);
    if (!a.description?.en || !a.description?.ru) errs.push(`${n}: нужно описание на обоих языках`);
    if (!a.screens?.en?.length) errs.push(`${n}: нет скриншотов`);
    if (a.screens.ru !== 'same' && !a.screens.ru?.length) errs.push(`${n}: нет русских скриншотов`);
    if (!a.card?.image && !a.card?.screen) errs.push(`${n}: выберите скриншот для карточки`);
    if (a.card?.screen && !a.card.image && ![...a.screens.en, ...(Array.isArray(a.screens.ru) ? a.screens.ru : [])].includes(a.card.screen)) errs.push(`${n}: скриншот карточки удалён — выберите другой`);
    if (!a.release?.tag || !a.release?.asset) errs.push(`${n}: выберите файл для скачивания`);
    if (a.release?.pattern) { try { new RegExp(a.release.pattern); } catch { errs.push(`${n}: правило выбора файла с ошибкой`); } }
  }
  if (!c.apps.some((a) => !a.hidden)) errs.push('На сайте должно остаться хотя бы одно видимое приложение');
  return errs;
}
function referenced(c) {
  const s = new Set();
  for (const a of c.apps) {
    a.screens.en.forEach((p) => s.add(p)); if (Array.isArray(a.screens.ru)) a.screens.ru.forEach((p) => s.add(p));
    if (a.card.image) s.add(a.card.image); else if (a.card.screen) s.add(a.card.screen);
  }
  return s;
}

// ---------- save = one commit
async function save() {
  const c = JSON.parse(JSON.stringify(S.content));
  const errs = validate(c);
  if (errs.length) { alert('Не сохранено:\n\n• ' + errs.join('\n• ')); return; }
  S.busy = true; changed(); setStatus('Сохраняю…');
  try {
    for (let attempt = 0; ; attempt++) {
      const ref = await gh(`/repos/${REPO}/git/ref/heads/${BRANCH}`);
      const head = await gh(`/repos/${REPO}/git/commits/${ref.object.sha}`);
      // keep download versions the GitHub job may have updated since this page loaded
      const remote = JSON.parse(await gh(`/repos/${REPO}/contents/content/site.json?ref=${ref.object.sha}`, { raw: true }));
      for (const a of c.apps) {
        const was = S.base.apps.find((x) => x.slug === a.slug), now = remote.apps.find((x) => x.slug === a.slug);
        if (was && now && JSON.stringify(was.release) === JSON.stringify(a.release)) a.release = now.release;
      }
      for (const a of c.apps) delete a._new;
      const refs = referenced(c);
      const tree = [];
      for (const [p, u] of S.uploads) if (refs.has(p)) {
        const b = await gh(`/repos/${REPO}/git/blobs`, { method: 'POST', body: { content: u.b64, encoding: 'base64' } });
        tree.push({ path: p, mode: '100644', type: 'blob', sha: b.sha });
      }
      const full = await gh(`/repos/${REPO}/git/trees/${head.tree.sha}?recursive=1`);
      for (const e of full.tree) if (e.type === 'blob' && e.path.startsWith('media-src/') && !refs.has(e.path)) tree.push({ path: e.path, mode: '100644', type: 'blob', sha: null });
      const json = JSON.stringify(c, null, 2) + '\n';
      tree.push({ path: 'content/site.json', mode: '100644', type: 'blob', content: json });
      const t = await gh(`/repos/${REPO}/git/trees`, { method: 'POST', body: { base_tree: head.tree.sha, tree } });
      const commit = await gh(`/repos/${REPO}/git/commits`, { method: 'POST', body: { message: 'Admin: site update', tree: t.sha, parents: [ref.object.sha] } });
      try { await gh(`/repos/${REPO}/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: { sha: commit.sha, force: false } }); }
      catch (e) { if (e.status === 422 && attempt < 2) continue; throw e; }
      S.content = c; S.base = JSON.parse(json); S.loaded = JSON.stringify(c);
      for (const [p, u] of S.uploads) if (refs.has(p)) S.urls.set(p, u.url);
      S.uploads.clear();
      render();
      watchDeploy(commit.sha);
      return;
    }
  } catch (e) {
    setStatus('Не сохранено: ' + e.message, 'bad');
  } finally { S.busy = false; changed(); }
}
async function watchDeploy(sha) {
  setStatus('Сохранено. Публикую на сайт…');
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, i < 3 ? 5000 : 10000));
    try {
      const r = await gh(`/repos/${REPO}/actions/runs?head_sha=${sha}&per_page=1`);
      const w = r.workflow_runs[0];
      if (w && w.status === 'completed') {
        if (w.conclusion === 'success') { setStatus('Опубликовано на ekshenxv.dev ✓', 'ok'); toast('Изменения на сайте'); }
        else setStatus('Публикация не удалась — сайт остался прежним. Подробно: вкладка «Версии».', 'bad');
        return;
      }
    } catch {}
  }
  setStatus('Публикация идёт дольше обычного — проверьте вкладку «Версии».');
}

// ---------- start
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.tab; render(); }));
$('#save').addEventListener('click', save);
$('#logout').addEventListener('click', () => { if (!dirty() || confirm('Есть несохранённые изменения. Всё равно выйти?')) signOut(); });
(async () => {
  const t = localStorage.getItem('xv_tok') || sessionStorage.getItem('xv_tok');
  if (!t) return showLogin();
  try { await signIn(t, !!localStorage.getItem('xv_tok')); } catch (e) { signOut(); showLogin(e.message); }
})();

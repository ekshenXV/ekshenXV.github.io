// ekshenXV admin. Runs entirely in the browser; the site has no server.
// Sign-in = a fine-grained GitHub token that can only edit this one repository. Every save is one
// commit to content/site.json (+ uploaded images in media-src/); GitHub Actions then builds and
// publishes the site. Nothing is ever written anywhere except the repository.
// UI rule: only the site's own design — no native dialogs, pickers, selects, tooltips or scrollbars.
'use strict';
const REPO = 'ekshenXV/ekshenXV.github.io';
const OWNER = 'ekshenXV';
const BRANCH = 'main';
const API = 'https://api.github.com';
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMG = 15 * 1024 * 1024;
const SWATCHES = ['#8f8cf0', '#856ab5', '#4f9cf5', '#67adbf', '#5fd0b0', '#7fd47a', '#f2c66d', '#ff9a5c', '#ef7fb8', '#ffffff'];
const SECTIONS = [['text', 'Описание'], ['shots', 'Скриншоты'], ['card', 'Карточка'], ['download', 'Скачивание'], ['settings', 'Настройки']];

const S = {
  token: null, user: null,
  content: null, loaded: '', base: null, // working copy of site.json, its saved text, its saved object
  uploads: new Map(),                     // repo path -> { b64, url }
  urls: new Map(),                        // repo path -> object URL (images already in the repo)
  tab: 'apps', sel: 0, sec: 'text', latest: {}, busy: false,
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

// ---------- site-style dialog (replaces alert / confirm / prompt)
function dialog({ title, text, list, input, ok = 'Готово', cancel, danger }) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const field = input ? h('input', { type: 'text', value: input.value || '', placeholder: input.ph || '', spellcheck: false, autocomplete: 'off' }) : null;
    const close = (v) => { wrap.classList.remove('show'); setTimeout(() => wrap.remove(), 260); document.removeEventListener('keydown', key); prev && prev.focus && prev.focus(); resolve(v); };
    const okBtn = pill(ok, () => close(field ? field.value.trim() : true), { danger });
    const key = (e) => { if (e.key === 'Escape') close(field ? null : false); if (e.key === 'Enter' && (field || !cancel)) { e.preventDefault(); okBtn.click(); } };
    const wrap = h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', onclick: (e) => { if (e.target === wrap) close(field ? null : false); } },
      h('div', { class: 'dlg-box' },
        title ? h('div', { class: 'label' }, title) : null,
        text ? h('p', { class: 'dlg-text' }, text) : null,
        list ? h('ul', { class: 'dlg-list' }, list.map((x) => h('li', {}, x))) : null,
        field ? h('div', { class: 'f' }, field) : null,
        h('div', { class: 'row', style: 'margin-top:3.2rem' }, okBtn, cancel ? txt(cancel, () => close(field ? null : false)) : null)));
    document.body.append(wrap);
    document.addEventListener('keydown', key);
    requestAnimationFrame(() => { wrap.classList.add('show'); (field || okBtn).focus(); });
  });
}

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

// ---------- building blocks in the site's style
const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(kind) {
  const d = { down: 'M4.35 0H5.65V6.86L8.42 4.09L9.34 5.01L5 9.35L0.66 5.01L1.58 4.09L4.35 6.86V0Z',
    out: 'M0.909801 7.69602L0 6.78125L5.51349 1.25781H1.28764L1.29759 0H7.68608V6.39347H6.41832L6.42827 2.16761L0.909801 7.69602Z' }[kind];
  const s = document.createElementNS(SVG_NS, 'svg'); s.setAttribute('viewBox', kind === 'out' ? '0 0 8 8' : '0 0 10 10'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', 'currentColor'); s.append(p);
  return s;
}
function pill(label, onclick, opts = {}) { return h('button', { class: 'pill' + (opts.small ? ' small' : '') + (opts.danger ? ' danger' : ''), onclick, disabled: opts.disabled }, label, opts.icon ? icon(opts.icon) : null); }
function txt(label, onclick, opts = {}) { return h('button', { class: 'txt' + (opts.danger ? ' danger' : '') + (opts.on ? ' on' : ''), onclick, disabled: opts.disabled, 'aria-label': opts.aria }, label); }
// a choice of a few options, shown like the site's "EN RU" switch
function seg(options, value, onchange) {
  return h('div', { class: 'seg', role: 'radiogroup' }, options.map(([v, label]) =>
    h('button', { class: 'txt' + (v === value ? ' on' : ''), role: 'radio', 'aria-checked': String(v === value), onclick: () => { if (v !== value) onchange(v); } }, label)));
}
function meta(label, value) { return h('div', { class: 'meta' }, h('div', { class: 'label' }, label), h('div', { class: 'val' }, value)); }
function field(labelText, input, hint) { return h('div', { class: 'f' }, labelText ? h('label', {}, labelText) : null, input, hint ? h('div', { class: 'hint' }, hint) : null); }
function grow(el) { const fit = () => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }; el.addEventListener('input', fit); requestAnimationFrame(fit); return el; }
function text(obj, key, opts = {}) {
  const el = h(opts.area ? 'textarea' : 'input', { ...(opts.area ? { rows: 2 } : { type: 'text' }), value: obj[key] ?? '', placeholder: opts.ph || '', spellcheck: false, autocomplete: 'off' });
  el.addEventListener('input', () => { obj[key] = el.value; opts.on && opts.on(); changed(); });
  return opts.area ? grow(el) : el;
}
// colour: a row of swatches plus a hex field (no system colour dialog)
function colorPick(obj, key, on) {
  const cur = () => (obj[key] || '').toLowerCase();
  const hex = h('input', { type: 'text', value: obj[key] || '', spellcheck: false, autocomplete: 'off', maxLength: 7, class: 'hex' });
  const set = (v) => { obj[key] = v; hex.value = v; row.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', b.dataset.c === v)); on && on(); changed(); };
  hex.addEventListener('input', () => { const v = hex.value.trim().toLowerCase(); if (/^#[0-9a-f]{6}$/.test(v)) set(v); });
  const row = h('div', { class: 'swatches' },
    SWATCHES.map((c) => h('button', { class: 'sw' + (cur() === c ? ' on' : ''), 'data-c': c, style: `--c:${c}`, 'aria-label': c, onclick: () => set(c) })), hex);
  return row;
}
function block(...kids) { return h('section', { class: 'block fade-in' }, ...kids); }
function sub(title) { return h('div', { class: 'label sub' }, title); }

function render() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  const main = $('#main');
  if (S.tab === 'apps') main.replaceChildren(renderApps());
  else if (S.tab === 'home') main.replaceChildren(renderHome());
  else main.replaceChildren(renderReleases());
  fitPreview();
  changed();
}

// ---------- sign-in
function signOut() {
  localStorage.removeItem('xv_tok'); sessionStorage.removeItem('xv_tok');
  S.token = null; S.content = null; S.uploads.clear();
  for (const u of S.urls.values()) if (u.startsWith('blob:')) URL.revokeObjectURL(u); S.urls.clear();
  $('#tabs').hidden = true; $('#right').hidden = true; setStatus(''); showLogin();
}
function showLogin(err) {
  const tokUrl = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
    name: 'ekshenxv.dev admin', description: 'Edit the ekshenxv.dev site from its admin page',
    target_name: OWNER, expires_in: '90', contents: 'write', actions: 'write' });
  const input = h('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: false });
  let remember = false;
  const rem = h('div', {});
  const drawRem = () => rem.replaceChildren(h('span', { class: 'label', style: 'display:inline;margin-right:1.6rem' }, 'Запомнить на этом устройстве'),
    seg([[false, 'Нет'], [true, 'Да']], remember, (v) => { remember = v; drawRem(); }));
  drawRem();
  const errEl = h('div', { class: 'msg' }, err || '');
  const go = async () => {
    const t = input.value.trim(); if (!t) return input.focus();
    btn.disabled = true; errEl.className = 'msg'; errEl.textContent = 'Проверяю…';
    try { await signIn(t, remember); } catch (e) { errEl.className = 'msg err'; errEl.textContent = e.message; btn.disabled = false; }
  };
  const btn = pill('Войти', go, { icon: 'out' });
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  $('#main').replaceChildren(h('div', { class: 'login fade-in' },
    h('h1', { class: 'title' }, 'Admin'),
    h('p', { class: 'lead' }, 'Вход по ключу доступа из вашего аккаунта GitHub. Ключ меняет только этот сайт и хранится только в этом браузере.'),
    h('ol', {},
      h('li', {}, h('a', { href: tokUrl, target: '_blank', rel: 'noopener' }, 'Создайте ключ на GitHub', icon('out'))),
      h('li', {}, 'Repository access → Only select repositories → ekshenXV.github.io'),
      h('li', {}, 'Permissions: Contents и Actions → Read and write'),
      h('li', {}, 'Generate token, скопируйте ключ и вставьте ниже')),
    field('Ключ доступа', input),
    h('div', { class: 'mt' }, rem),
    h('div', { class: 'row mt' }, btn, errEl)));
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
  $('#main').replaceChildren(h('div', { class: 'page muted' }, 'Загружаю…'));
  const text = await gh(`/repos/${REPO}/contents/content/site.json?ref=${BRANCH}`, { raw: true });
  S.content = JSON.parse(text);
  S.loaded = JSON.stringify(S.content);
  S.base = JSON.parse(text);
  $('#tabs').hidden = false; $('#right').hidden = false;
  try { render(); } catch (e) { $('#main').replaceChildren(h('div', { class: 'page err' }, 'Ошибка страницы: ' + e.message)); throw e; }
  refreshLatest();
}
const dirty = () => !!S.content && JSON.stringify(S.content) !== S.loaded;
function changed() {
  const d = dirty();
  $('#save').disabled = !d || S.busy;
  $('#save').classList.toggle('show', d || S.busy);
}
// closing the tab with unsaved edits: the browser's own guard is the only way to stop it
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
function img(p) { return h('img', { src: imgUrl(p), 'data-p': p, alt: '', draggable: false }); }

// the system file window is the one thing a web page cannot restyle; files can also be dropped
function pickFiles(multiple) {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept: IMG_TYPES.join(','), multiple });
    i.addEventListener('change', () => resolve([...i.files]));
    i.addEventListener('cancel', () => resolve([]));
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
async function takeFiles(files, slug, put) {
  for (const f of files) { try { put(await addUpload(f, slug)); } catch (e) { toast(e.message); } }
  render();
}
function dropZone(el, onFiles) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag'); });
  el.addEventListener('dragleave', () => el.classList.remove('drag'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drag'); onFiles([...e.dataTransfer.files]); });
  return el;
}

// ---------- apps
function renderApps() {
  const apps = S.content.apps;
  if (S.sel >= apps.length) S.sel = Math.max(0, apps.length - 1);
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= apps.length) return; [apps[i], apps[j]] = [apps[j], apps[i]]; S.sel = j; render(); };
  const list = h('div', { class: 'list' },
    apps.map((a, i) => h('div', { class: 'item' + (i === S.sel ? ' on' : '') },
      h('button', { class: 'nm', onclick: () => { S.sel = i; render(); } }, a.name || 'Без названия', a.hidden ? h('span', { class: 'tagline' }, 'скрыто') : null),
      h('span', { class: 'ord' }, txt('↑', () => move(i, -1), { disabled: i === 0, aria: 'Выше' }), txt('↓', () => move(i, 1), { disabled: i === apps.length - 1, aria: 'Ниже' })))),
    h('div', { class: 'mt' }, txt('+ Добавить', newApp)));
  const a = apps[S.sel];
  if (!a) return h('div', { class: 'page fade-in' }, h('h1', { class: 'title' }, 'Apps'), h('div', { class: 'layout' }, list, h('div', { class: 'muted' }, 'Нет приложений.')));
  if (!SECTIONS.some(([k]) => k === S.sec)) S.sec = 'text';
  const body = { text: secText, shots: secShots, card: secCard, download: secDownload, settings: secSettings }[S.sec](a);
  return h('div', { class: 'page fade-in' },
    h('h1', { class: 'title' }, a.name || 'App'),
    h('div', { class: 'layout' }, list,
      h('div', { class: 'editor' },
        h('nav', { class: 'secnav' }, SECTIONS.map(([k, label]) => txt(label, () => { S.sec = k; render(); }, { on: k === S.sec }))),
        body)));
}

async function newApp() {
  const name = await dialog({ title: 'Новое приложение', text: 'Название латиницей, как на GitHub.', input: { ph: 'MyApp' }, ok: 'Добавить', cancel: 'Отмена' });
  if (!name) return;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!slug) return dialog({ title: 'Не добавлено', text: 'В названии нужны латинские буквы или цифры.' });
  if (S.content.apps.some((a) => a.slug === slug)) return dialog({ title: 'Не добавлено', text: 'Такое приложение уже есть.' });
  S.content.apps.push({ slug, name, year: new Date().getFullYear(), role: '', color: '#8f8cf0', repo: `${OWNER}/${slug}`, platform: 'Windows',
    description: { en: '', ru: '' }, release: { tag: '', asset: '', pattern: '' }, pad: 'blur', screens: { en: [], ru: 'same' },
    card: { screen: '', glow: '#8f8cf0' }, hidden: true, _new: true });
  S.sel = S.content.apps.length - 1; S.sec = 'text'; render();
  toast('Добавлено скрытым — заполните разделы, затем «Настройки → Показывать»');
}

function secText(a) {
  return block(h('div', { class: 'grid2' },
    field('English', text(a.description, 'en', { area: true })),
    field('Русский', text(a.description, 'ru', { area: true }))));
}

function secShots(a) {
  const ru = a.screens.ru;
  return block(
    shotList(a, 'en', ru === 'same' ? 'English и русский' : 'English'),
    h('div', { class: 'row mt2' }, h('span', { class: 'label', style: 'margin:0' }, 'Русская версия'),
      seg([['same', 'Те же скриншоты'], ['own', 'Свои']], ru === 'same' ? 'same' : 'own', (v) => { a.screens.ru = v === 'same' ? 'same' : [...a.screens.en]; render(); })),
    ru === 'same' ? null : h('div', { class: 'mt2' }, shotList(a, 'ru', 'Русский')));
}
function shotList(a, lang, title) {
  const arr = a.screens[lang];
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; render(); };
  const add = dropZone(h('button', { class: 'add', onclick: async () => takeFiles(await pickFiles(true), a.slug, (p) => arr.push(p)) },
    h('span', {}, '+ Добавить'), h('span', { class: 'hint' }, 'или перетащите сюда')), (files) => takeFiles(files, a.slug, (p) => arr.push(p)));
  return h('div', {}, sub(title),
    h('div', { class: 'shots' },
      arr.map((p, i) => h('div', { class: 'shot' }, img(p),
        h('div', { class: 'bar' }, h('span', { class: 'n' }, String(i + 1).padStart(2, '0')),
          txt('←', () => move(i, -1), { disabled: i === 0, aria: 'Раньше' }), txt('→', () => move(i, 1), { disabled: i === arr.length - 1, aria: 'Позже' }),
          txt('Убрать', () => { arr.splice(i, 1); render(); })))),
      add));
}

function secCard(a) {
  a.card = a.card || { screen: '', glow: '#8f8cf0' };
  const c = a.card;
  const all = [...a.screens.en, ...(Array.isArray(a.screens.ru) ? a.screens.ru.filter((p) => !a.screens.en.includes(p)) : [])];
  const upload = async (files) => { const [f] = files; if (!f) return; try { c.image = await addUpload(f, a.slug); } catch (e) { toast(e.message); } render(); };
  const mode = seg([['shot', 'Из скриншота'], ['own', 'Своя картинка']], c.image ? 'own' : 'shot', async (v) => {
    if (v === 'shot') { delete c.image; c.screen = c.screen || all[0] || ''; render(); } else upload(await pickFiles(false));
  });
  if (c.image) {
    return block(mode, h('div', { class: 'cardrow mt2' },
      dropZone(h('div', { class: 'preview' }, img(c.image)), upload),
      h('div', {}, h('p', { class: 'hint', style: 'margin:0 0 2.4rem' }, 'Картинка подгоняется под 1080 × 666, лишнее по краям обрезается. Новую можно перетащить на превью.'),
        pill('Заменить картинку', async () => upload(await pickFiles(false)), { small: true }))));
  }
  return block(mode,
    h('div', { class: 'cardrow mt2' },
      h('div', { class: 'preview', id: 'cardPreview' }, h('iframe', { src: '/admin/card.html?v=3', title: 'Превью', tabIndex: -1, onload: () => { fitPreview(); refreshPreview(); } })),
      h('div', {},
        field('Свечение на карточке', colorPick(c, 'glow', refreshPreview), 'Только для этой картинки на главной. Планета на странице приложения — в «Настройки → Цвет планеты».'),
        h('div', { class: 'mt2' }, field('Подпись под названием', text(c, 'meta', { ph: 'Windows', on: refreshPreview }))))),
    h('div', { class: 'mt2' }, sub('Скриншот в окне'),
      all.length ? h('div', { class: 'shots' }, all.map((p) => h('button', { class: 'shot pick' + (p === c.screen ? ' sel' : ''), onclick: () => { c.screen = p; render(); } }, img(p))))
        : h('div', { class: 'muted' }, 'Сначала добавьте скриншоты.')));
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

function secDownload(a) {
  const box = h('div', { class: 'assets' });
  const pat = h('div', {});
  const drawPat = (edit) => pat.replaceChildren(edit
    ? field('Правило выбора файла', text(a.release, 'pattern', { ph: '^App-.*\\.exe$' }), 'Регулярное выражение для имени файла в релизе')
    : h('div', { class: 'row', style: 'align-items:flex-end' }, meta('Правило выбора файла', a.release.pattern || '—'), txt('Изменить', () => drawPat(true))));
  drawPat(false);
  const l = S.latest[a.slug];
  return block(
    h('div', { class: 'metas' },
      meta('Версия на сайте', a.release.tag || '—'),
      meta('Последний релиз на GitHub', l === undefined ? '…' : l || 'нет'),
      meta('Файл по кнопке', a.release.asset || '—')),
    h('p', { class: 'hint mt2', style: 'max-width:60rem' }, 'После каждого нового релиза на GitHub версия и ссылка обновляются сами, в течение 15 минут.'),
    h('div', { class: 'mt2' }, pill('Выбрать файл из последнего релиза', async () => {
      box.replaceChildren(h('span', { class: 'muted' }, 'Смотрю последний релиз…'));
      try {
        const r = await gh(`/repos/${a.repo}/releases/latest`);
        const files = (r.assets || []).filter((x) => !/\.(json|txt|sha256|sig|asc)$/i.test(x.name));
        if (!files.length) return box.replaceChildren(h('span', { class: 'err' }, `В релизе ${r.tag_name} нет файлов.`));
        box.replaceChildren(sub(`Релиз ${r.tag_name} — какой файл отдавать по кнопке?`),
          ...files.map((x) => txt(`${x.name}   ${(x.size / 1048576).toFixed(1)} МБ`, () => {
            a.release = { tag: r.tag_name, asset: x.name, pattern: patternFor(x.name, r.tag_name) };
            toast(`Файл: ${x.name}`); render(); }, { on: x.name === a.release.asset })));
      } catch (e) { box.replaceChildren(h('span', { class: 'err' }, e.status === 404 ? 'У репозитория нет релизов или неверное имя.' : e.message)); }
    }, { small: true, icon: 'down' })), box,
    h('div', { class: 'mt2' }, pat));
}
function patternFor(asset, tag) {
  const v = String(tag).replace(/^v/i, '');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (v && asset.includes(v)) return '^' + asset.split(v).map(esc).join('.*') + '$';
  return '^' + esc(asset) + '$';
}

function secSettings(a) {
  const isNew = !!a._new;
  return block(
    h('div', { class: 'grid3' },
      field('Название', text(a, 'name', { on: () => { const t = $('.title'); if (t) t.textContent = a.name || 'App'; const n = document.querySelector('.item.on .nm'); if (n && n.firstChild) n.firstChild.textContent = a.name || 'Без названия'; } })),
      isNew ? field('Адрес страницы', text(a, 'slug'), 'латиница, цифры, дефис') : meta('Адрес страницы', '/work/' + a.slug),
      field('Тип, по-английски', text(a, 'role', { ph: 'Voice chat' })),
      field('Репозиторий на GitHub', text(a, 'repo', { ph: 'ekshenXV/app' })),
      field('Платформа', text(a, 'platform', { ph: 'Windows' }))),
    h('div', { class: 'mt2' }, field('Цвет планеты', colorPick(a, 'color'), 'Планета и свет на странице приложения')),
    h('div', { class: 'grid2 mt2' },
      h('div', {}, sub('Края скриншотов, если пропорции не совпадают с каруселью'),
        seg([['blur', 'Размытая копия'], ['smear', 'Продолжение цвета']], a.pad === 'smear' ? 'smear' : 'blur', (v) => { a.pad = v; render(); })),
      h('div', {}, sub('На сайте'),
        seg([[false, 'Показывать'], [true, 'Скрыто']], !!a.hidden, (v) => { a.hidden = v; render(); }))),
    h('div', { class: 'mt3' }, txt('Удалить приложение', async () => {
      if (!(await dialog({ title: 'Удалить приложение', text: `«${a.name}» исчезнет с сайта после сохранения. До сохранения это можно отменить, просто не сохраняя.`, ok: 'Удалить', cancel: 'Отмена', danger: true }))) return;
      S.content.apps.splice(S.content.apps.indexOf(a), 1); S.sel = 0; S.sec = 'text'; render();
    }, { danger: true })));
}

// ---------- home
function renderHome() {
  const hm = S.content.site.home;
  return h('div', { class: 'page fade-in' }, h('h1', { class: 'title' }, 'Home'),
    h('div', { class: 'narrow' },
      block(sub('Заголовок вкладки'), h('div', { class: 'grid2' }, field('English', text(hm.title, 'en')), field('Русский', text(hm.title, 'ru')))),
      block(sub('Описание для поисковиков и ссылок'), h('div', { class: 'grid2' }, field('English', text(hm.description, 'en', { area: true })), field('Русский', text(hm.description, 'ru', { area: true })))),
      block(sub('Ссылка внизу страниц'), h('div', { class: 'grid2' }, field('Адрес', text(S.content.site, 'github')), field('Подпись', text(S.content.site, 'handle'))))));
}

// ---------- releases
async function refreshLatest() {
  await Promise.all(S.content.apps.map(async (a) => {
    try { const r = await gh(`/repos/${a.repo}/releases/latest`); S.latest[a.slug] = r.tag_name; } catch { S.latest[a.slug] = null; }
  }));
  if (S.tab === 'releases' || (S.tab === 'apps' && S.sec === 'download')) render();
}
function renderReleases() {
  const runs = h('div', { class: 'rows' }, h('span', { class: 'muted' }, 'Загружаю…'));
  gh(`/repos/${REPO}/actions/workflows/pages.yml/runs?per_page=6`).then((r) => {
    runs.replaceChildren(...r.workflow_runs.map((w) => h('div', { class: 'r' },
      h('span', { class: 'when' }, new Date(w.created_at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })),
      h('span', {}, w.event === 'schedule' ? 'Проверка по расписанию' : w.event === 'workflow_dispatch' ? 'Проверка вручную' : (w.display_title || 'Изменение')),
      runState(w), h('a', { href: w.html_url, target: '_blank', rel: 'noopener', class: 'more' }, 'Подробно', icon('out')))));
  }).catch((e) => runs.replaceChildren(h('span', { class: 'err' }, e.message)));
  const checkBtn = pill('Проверить релизы сейчас', async () => {
    checkBtn.disabled = true;
    try { await gh(`/repos/${REPO}/actions/workflows/pages.yml/dispatches`, { method: 'POST', body: { ref: BRANCH } }); toast('Проверка запущена — пара минут'); setTimeout(render, 4000); }
    catch (e) { toast(e.status === 403 ? 'Ключу не хватает права Actions: Read and write' : e.message); checkBtn.disabled = false; }
  }, { small: true });
  return h('div', { class: 'page fade-in' }, h('h1', { class: 'title' }, 'Releases'),
    h('div', { class: 'narrow' },
      block(sub('Версии · GitHub проверяет новые релизы сам каждые 15 минут'),
        h('div', { class: 'rows' }, S.content.apps.map((a) => {
          const l = S.latest[a.slug];
          return h('div', { class: 'r' }, h('span', {}, a.name), h('span', { class: 'muted' }, `на сайте ${a.release.tag || '—'}`),
            l === undefined ? h('span', { class: 'state wait' }, '…') : !l ? h('span', { class: 'state bad' }, 'нет релизов') : l === a.release.tag ? h('span', { class: 'state ok' }, 'актуально') : h('span', { class: 'state wait' }, `${l} — обновится само`),
            h('a', { href: `https://github.com/${a.repo}/releases`, target: '_blank', rel: 'noopener', class: 'more' }, 'Релизы', icon('out')));
        })),
        h('div', { class: 'mt2' }, checkBtn)),
      block(sub('Последние публикации'), runs)));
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
    if (!/^#[0-9a-f]{6}$/i.test(a.color || '')) errs.push(`${n}: цвет планеты`);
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
    (a.screens?.en || []).forEach((p) => s.add(p)); if (Array.isArray(a.screens?.ru)) a.screens.ru.forEach((p) => s.add(p));
    if (a.card?.image) s.add(a.card.image); else if (a.card?.screen) s.add(a.card.screen);
  }
  return s;
}

// ---------- save = one commit
async function save() {
  const c = JSON.parse(JSON.stringify(S.content));
  const errs = validate(c);
  if (errs.length) { await dialog({ title: 'Не сохранено — поправьте', list: errs }); return; }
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
      S.busy = false;
      render();
      watchDeploy(commit.sha);
      return;
    }
  } catch (e) {
    setStatus('Не сохранено: ' + e.message, 'bad');
  } finally { S.busy = false; changed(); }
}
async function watchDeploy(sha) {
  setStatus('Публикую на сайт…');
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, i < 3 ? 5000 : 10000));
    try {
      const r = await gh(`/repos/${REPO}/actions/runs?head_sha=${sha}&per_page=1`);
      const w = r.workflow_runs[0];
      if (w && w.status === 'completed') {
        if (w.conclusion === 'success') { setStatus('Опубликовано', 'ok'); toast('Изменения на сайте'); setTimeout(() => !dirty() && setStatus(''), 8000); }
        else setStatus('Публикация не удалась, сайт прежний — см. «Версии»', 'bad');
        return;
      }
    } catch {}
  }
  setStatus('Публикация идёт дольше обычного — см. «Версии»');
}

// ---------- start
document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => { S.tab = b.dataset.tab; render(); }));
$('#save').addEventListener('click', save);
$('#logout').addEventListener('click', async () => {
  if (dirty() && !(await dialog({ title: 'Выйти', text: 'Есть несохранённые изменения — они пропадут.', ok: 'Выйти', cancel: 'Остаться', danger: true }))) return;
  signOut();
});
(async () => {
  const t = localStorage.getItem('xv_tok') || sessionStorage.getItem('xv_tok');
  if (!t) return showLogin();
  try { await signIn(t, !!localStorage.getItem('xv_tok')); } catch (e) { signOut(); showLogin(e.message); }
})();

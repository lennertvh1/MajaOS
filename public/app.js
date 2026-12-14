/* MajaOS — frontend */
(function () {
  'use strict';

  /* ------------------------------------------------------------ helpers */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A question mark that shows an explanation on hover, focus or tap, instead of a paragraph of text (tooltip below).
  // A drawn question mark: a letter sits off-centre depending on the font.
  const HINT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.2 9.2a2.9 2.9 0 1 1 4 2.7c-.8.35-1.2 1-1.2 1.8v.6"/><circle cx="12" cy="17.4" r=".4"/></svg>';
  const hint = (text) => `<button type="button" class="hint" data-tip="${esc(text)}" aria-label="${esc(text)}">${HINT_ICON}</button>`;
  // A folder on the server: a small button that opens it in Files (/api/files/locate finds the place).
  const DIR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2h9A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/><path d="m11 11.5 2.5 2-2.5 2"/></svg>';
  const dirLink = (dir) => (dir && String(dir).startsWith('/')
    ? `<button type="button" class="dir-link" data-open-dir="${esc(dir)}" data-tip="${esc(t('Open in Files'))}" aria-label="${esc(t('Open {path} in Files', { path: dir }))}">${DIR_ICON}</button>` : '');
  // The explanation of a settings pane. Expert: a ? next to the pane's title. Beginner: a card above the pane
  // (explainCard) until it is put away with Got it; then the ? next to the title brings it back.
  const paneHint = (text) => { if (!(experienceLevel() === 'beginner' && PANE_EXPLAIN[settingsTab()])) setPaneExplain(text); return ''; };

  /* ------------------------------------------------------------ language */
  // The English text is the key itself (like gettext). Other languages are in public/lang/<code>.js (see languages.js).
  const LANG_INFO = window.TB_LANGS || { en: { name: 'English', locale: 'en-GB' } };
  const LANGS = Object.fromEntries(Object.entries(LANG_INFO).map(([k, v]) => [k, v.name]));
  const DICTS = window.TB_LANG || {};
  let LANG = 'en', LOCALE = 'en-GB';
  let nf = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });
  let nf0 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
  const fill = (s, vars) => (vars ? String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : String(s));
  // ctx: a context for a word with two meanings (like gettext's msgctxt), e.g. t('Devices', null, 'backup'): the dictionary key is
  // 'backup\u0004Devices'; without it, the plain word is used.
  function t(s, vars, ctx) {
    const d = DICTS[LANG], k = ctx && d && d[ctx + '\u0004' + s] != null ? ctx + '\u0004' + s : s;
    return fill(d && d[k] != null ? d[k] : s, vars);
  }
  // Server messages are always in English: recognise them by a template from the dictionary and fill in the values.
  let patterns = null;
  function tr(msg) {
    const m = String(msg == null ? '' : msg); const d = DICTS[LANG];
    if (!d || !m) return m;
    if (d[m] != null) return d[m];
    if (!patterns) {
      patterns = Object.keys(d).filter((k) => /\{\w+\}/.test(k)).map((k) => {
        const names = [];
        const src = k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, n) => { names.push(n); return '([\\s\\S]+?)'; });
        return { re: new RegExp('^' + src + '$'), names, out: d[k] };
      }).sort((a, b) => b.re.source.length - a.re.source.length); // the most specific template first
    }
    for (const p of patterns) {
      const hit = m.match(p.re);
      // A value that is a list ("app data, shared folder Films") is translated item by item.
      if (hit) return fill(p.out, Object.fromEntries(p.names.map((n, i) => [n, hit[i + 1].split(', ').map(tr).join(', ')])));
    }
    return m;
  }
  // Fixed text from index.html: collect it once, fill it in again on every language change.
  const STATIC = [];
  (function collectStatic() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeValue.trim() && !n.parentElement.closest('script,style,svg') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const [, lead, key, trail] = n.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
      STATIC.push({ n, lead, key, trail });
    }
    document.querySelectorAll('[placeholder],[aria-label],[title]').forEach((el) => {
      ['placeholder', 'aria-label', 'title'].forEach((attr) => { if (el.hasAttribute(attr)) STATIC.push({ el, attr, key: el.getAttribute(attr) }); });
    });
  })();
  function setLang(l) {
    LANG = LANGS[l] ? l : 'en'; LOCALE = LANG_INFO[LANG].locale || LANG; patterns = null;
    nf = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });
    nf0 = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
    document.documentElement.lang = LANG;
    STATIC.forEach((s) => { if (s.n) s.n.nodeValue = s.lead + t(s.key) + s.trail; else s.el.setAttribute(s.attr, t(s.key)); });
    try { localStorage.setItem('tb-lang', LANG); } catch (e) { /* private window */ }
  }
  try { setLang(localStorage.getItem('tb-lang') || 'en'); } catch (e) { setLang('en'); }

  // Theme per device: automatic (follows the system), light or dark.
  function setTheme(v) {
    if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem('tb-theme', v || 'auto'); } catch (e) { /* private window */ }
  }
  const themeNow = () => { try { return localStorage.getItem('tb-theme') || 'auto'; } catch (e) { return 'auto'; } };
  setTheme(themeNow());
  // Style per device, apart from light or dark: the MajaOS landscape, Glass (frosted glass on soft colours)
  // or Astryx (flat and plain, after Meta's Astryx design system, with a simple dashboard instead of the widgets).
  const STYLES = ['majaos', 'glass', 'astryx'];
  function setStyle(v) {
    if (v === 'majaos') delete document.documentElement.dataset.style; else document.documentElement.dataset.style = v === 'astryx' ? 'astryx' : 'glass';
    try { localStorage.setItem('tb-style', STYLES.includes(v) ? v : 'glass'); } catch (e) { /* private window */ }
    // An open page window (e.g. Settings, where the style is chosen) switches between page and window right away.
    for (const id of ['win', 'setWin', 'pop']) {
      const d = document.getElementById(id);
      if (d && d.open && d.classList.contains('paged') !== (v === 'glass')) { d.dataset.restyle = '1'; d.close(); d.showModal(); delete d.dataset.restyle; }
    }
  }
  // Glass is the default: only a device where someone chose MajaOS keeps the landscape.
  const styleNow = () => { try { const v = localStorage.getItem('tb-style'); return STYLES.includes(v) ? v : 'glass'; } catch (e) { return 'glass'; } };
  setStyle(styleNow());
  // The theme cards (with a small preview) and the light/dark choice, used in Settings > General and the welcome wizard.
  function themeChoicesHtml(title = true) {
    const style = styleNow(), mode = themeNow();
    return `<h2 class="pane-title">${t('Theme')}${title ? ' ' + hint(t('Applies to this device only.')) : ''}</h2>
      <div class="theme-choices" role="radiogroup" aria-label="${t('Theme')}">${[['majaos', 'MajaOS', t('A landscape at dusk')], ['glass', t('Glass'), t('Frosted glass on soft colours')], ['astryx', 'Astryx', t('Flat and plain, with a simple dashboard')]].map(([k, name, sub]) => `
        <label class="theme-card"><input type="radio" name="uistyle" value="${k}"${k === style ? ' checked' : ''}>
          <span class="theme-prev theme-prev-${k}" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="theme-name">${esc(name)}</span><span class="theme-sub">${esc(sub)}</span></label>`).join('')}
      </div>
      <h2 class="pane-title">${t('Light or dark')}</h2>
      <div class="choice-row" role="radiogroup" aria-label="${t('Light or dark')}">${[['auto', t('Automatic')], ['light', t('Light')], ['dark', t('Dark')]].map(([k, name]) => `
        <label class="choice"><input type="radio" name="theme" value="${k}"${k === mode ? ' checked' : ''}><span>${esc(name)}</span></label>`).join('')}
      </div>`;
  }

  function bytes(n) {
    if (n == null || Number.isNaN(n)) return '–';
    const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; let v = Number(n);
    while (v >= 1000 && i < u.length - 1) { v /= 1024; i++; }
    return (v >= 100 ? nf0.format(v) : nf.format(v)) + ' ' + u[i];
  }
  function duration(sec) {
    if (sec == null) return '';
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    if (d) return t(d === 1 ? '{d} day {h} h' : '{d} days {h} h', { d, h });
    if (h) return t('{h} h {m} min', { h, m });
    return t('{m} min', { m });
  }
  function level(pct, warn = 75, bad = 90) { return pct >= bad ? 'bad' : pct >= warn ? 'warn' : ''; }
  function tempClass(t) { return t == null ? '' : t >= 50 ? 'temp-bad' : t >= 45 ? 'temp-warn' : 'temp-ok'; }
  const KNOWN = { 'open-webui': 'Open WebUI', pihole: 'Pi-hole', qbittorrent: 'qBittorrent', 'nginx-proxy-manager': 'Nginx Proxy Manager',
    'paperless-ngx': 'Paperless-ngx', 'uptime-kuma': 'Uptime Kuma', zigbee2mqtt: 'Zigbee2MQTT', homeassistant: 'Home Assistant',
    'home-assistant': 'Home Assistant', adguardhome: 'AdGuard Home', nextcloud: 'Nextcloud', immich: 'Immich' };
  // The name of an app as the user named it (Rename…), otherwise one made from the container name.
  let appLabels = {}; // container name → own name, from /api/apps
  function prettyName(n) {
    const own = appLabels[n];
    return own || autoName(n);
  }
  function autoName(n) {
    if (KNOWN[n.toLowerCase()]) return KNOWN[n.toLowerCase()];
    return n.replace(/[-_]+/g, ' ').replace(/\b(ngx|npm|mqtt|ai|vm|os|ui|ddns|dns|vpn|nas|api|smb|nfs|ssh|ftp|sftp|db|iot|nvr|sql|http|https|url|rss|ups|dlna|vnc|rdp|ldap|sso|tts|stt|llm|gpu)\b/gi, (m) => m.toUpperCase())
      .replace(/^\w/, (c) => c.toUpperCase());
  }
  const PALETTE = ['#2f6f9f', '#3e8e7e', '#7a5ea8', '#b05a3c', '#3d7a3a', '#a2457a', '#4f5fb3', '#8a6d1f', '#26738a', '#9b4d4d'];
  function colorFor(name) { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }
  // [IP] = the server's address in the home network. Opened through a public domain (remote access), location.hostname
  // is that domain and the app's port isn't reachable there, so the server's own address (/api/config serverIp) is used.
  const localHost = () => (S.config && S.config.serverIp) || location.hostname || 'localhost';
  function webuiUrl(tpl) { return tpl ? tpl.replace(/\[IP\]/g, localHost()) : null; }
  // Is this page opened from outside the home network? An address, a name without dots or a local name means home.
  function onRemote() {
    const h = location.hostname || '';
    if (!h || h === localHost() || !h.includes('.') || h.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return false;
    return !/\.(local|lan|home|internal|localdomain|home\.arpa)$/i.test(h);
  }

  /* ------------------------------------------------------------ API */
  // The server can't be reached (it restarts, the network changed, or its certificate changed and the browser refuses
  // the new connections): after a second check, a bar with Reload instead of "Failed to fetch" everywhere.
  let lostCheck = null;
  function connectionLost() {
    if (lostCheck) return;
    lostCheck = setTimeout(async () => {
      try { await fetch('/api/config', { credentials: 'same-origin', cache: 'no-store' }); }
      catch (e) { const bar = document.getElementById('connLost'); if (bar) bar.hidden = false; }
      lostCheck = null;
    }, 1500);
  }
  function connectionBack() { const bar = document.getElementById('connLost'); if (bar && !bar.hidden) bar.hidden = true; }
  // The browser's own "Failed to fetch" says nothing: say that the server can't be reached.
  const offline = () => { const e = new Error(t('MajaOS can\'t be reached right now. Check the connection, or wait if the server is restarting.')); e.status = 0; e.offline = true; return e; };
  const realApi = {
    async req(method, path, body) {
      let res;
      const send = () => fetch(path, {
        method, credentials: 'same-origin',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      try { res = await send(); }
      catch (e) {
        // A reading request is tried once more: a connection that closed just then, or a server that is restarting.
        if (method !== 'GET') { connectionLost(); throw offline(); }
        await new Promise((r) => setTimeout(r, 800));
        try { res = await send(); } catch (e2) { connectionLost(); throw offline(); }
      }
      connectionBack();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { const e = new Error(tr(data.error) || t('Error {status}', { status: res.status })); e.status = res.status; e.data = data; throw e; }
      return data;
    },
    get(p) { return this.req('GET', p); },
    post(p, b) { return this.req('POST', p, b || {}); },
    del(p) { return this.req('DELETE', p); },
    async put(p, body) {
      const res = await fetch(p, { method: 'PUT', credentials: 'same-origin', body }).catch(() => { connectionLost(); throw offline(); });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { const e = new Error(tr(data.error) || t('Error {status}', { status: res.status })); e.status = res.status; e.data = data; throw e; }
      return data;
    },
    // An upload with progress (fetch can't report it): onProgress(sent, total); signal (AbortController) stops it.
    upload(p, file, { onProgress = () => {}, signal } = {}) {
      return new Promise((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open('PUT', p);
        x.withCredentials = true;
        x.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : file.size);
        const fail = (msg, status) => { const e = new Error(msg); e.status = status; reject(e); };
        x.onload = () => {
          let data = {};
          try { data = JSON.parse(x.responseText || '{}'); } catch (e) { /* not JSON */ }
          if (x.status >= 200 && x.status < 300) resolve(data);
          else { const e = new Error(tr(data.error) || t('Error {status}', { status: x.status })); e.status = x.status; e.data = data; reject(e); }
        };
        x.onerror = () => { connectionLost(); fail(t('The connection to the server was lost.'), 0); };
        x.onabort = () => fail(t('The upload was stopped.'), 499);
        if (signal) { if (signal.aborted) { x.abort(); return; } signal.addEventListener('abort', () => x.abort(), { once: true }); }
        x.send(file);
      });
    },
    async download(p) {
      const res = await fetch(p, { credentials: 'same-origin' }).catch(() => { connectionLost(); throw offline(); });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const e = new Error(tr(data.error) || t('Error {status}', { status: res.status })); e.status = res.status; e.data = data; throw e;
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const plain = cd.match(/filename="([^"]+)"/i) || cd.match(/filename=([^;]+)/i);
      let name = 'download';
      try { name = decodeURIComponent((star && star[1]) || (plain && plain[1]) || 'download'); } catch (e) { name = (plain && plain[1]) || 'download'; }
      return { blob, name };
    },
    async stream(path, body, onLine, { signal } = {}) {
      const res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
        .catch((e) => { if (e && e.name === 'AbortError') throw e; connectionLost(); throw offline(); });
      if (!res.ok || !res.body) { const d = await res.json().catch(() => ({})); throw new Error(tr(d.error) || t('Error {status}', { status: res.status })); }
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (line) { const obj = JSON.parse(line); if (obj.error) throw new Error(tr(obj.error)); onLine(obj); }
        }
      }
      if (buf.trim()) onLine(JSON.parse(buf));
    },
  };
  let api = realApi;
  // The demo throws the same (English) messages as the server: translate those too.
  function translatedApi(src) {
    const wrap = (fn) => async (...args) => { try { return await fn(...args); } catch (e) { e.message = tr(e.message); throw e; } };
    return { get: wrap(src.get), post: wrap(src.post), del: wrap(src.del), stream: wrap(src.stream), put: wrap(src.put), upload: wrap(src.upload), download: wrap(src.download) };
  }

  /* ------------------------------------------------------------ state */
  // The ways to sort the apps (the select next to Grid/List, and the list view's head). Each compares two apps; ties go by name.
  const byName = (a, b) => prettyName(a.name).localeCompare(prettyName(b.name), undefined, { sensitivity: 'base', numeric: true });
  const SORTS = {
    own: null,
    name: byName,
    state: (a, b) => Number(isRunning(b)) - Number(isRunning(a)),
    update: (a, b) => Number(!!b.update) - Number(!!a.update),
    uptime: (a, b) => (a.started || Infinity) - (b.started || Infinity),
    recent: (a, b) => (b.started || -Infinity) - (a.started || -Infinity),
    network: (a, b) => String((a.network && a.network.name) || '~').localeCompare(String((b.network && b.network.name) || '~')),
    autostart: (a, b) => Number(!!b.autoStart) - Number(!!a.autoStart),
  };
  function sortApps(list) {
    const f = SORTS[S.sort.by]; if (!f) return list;
    return list.slice().sort((a, b) => (f(a, b) * S.sort.dir) || byName(a, b));
  }
  const sorted = () => S.sort.by !== 'own';
  const SORT_NAMES = { own: 'My order', name: 'Name', state: 'Running first', update: 'Updates first', uptime: 'Running longest', recent: 'Started last', network: 'Network', autostart: 'Autostart first' };
  function setSort(by, dir) {
    S.sort = { by: SORTS[by] !== undefined ? by : 'own', dir: dir === -1 ? -1 : 1 };
    try { localStorage.setItem('tb-app-sort', JSON.stringify(S.sort)); } catch (e) { /* private window */ }
    const sel = $('#appSort'); if (sel) sel.value = S.sort.by;
    renderApps();
  }
  const S = { overview: null, apps: [], vms: [], ai: null, aiError: null, filter: 'all', search: '', config: {},
    vmsLoaded: false, vmError: null, vmFilter: 'all', vmSearch: '', vmBusy: {},
    store: null, storeQuery: '', storeCat: 'featured', storeShown: 48, appBusy: {}, hardware: null, hardwareDisks: [],
    view: (() => { try { return localStorage.getItem('tb-app-view') === 'list' ? 'list' : 'grid'; } catch (e) { return 'grid'; } })(), // per device
    // How the apps are sorted: own = the home layout (folders, dragging); anything else is a plain sorted list. Per device.
    sort: (() => { try { const v = JSON.parse(localStorage.getItem('tb-app-sort') || 'null'); return v && SORTS[v.by] ? { by: v.by, dir: v.dir === -1 ? -1 : 1 } : { by: 'own', dir: 1 }; } catch (e) { return { by: 'own', dir: 1 }; } })(),
    layout: { items: [] }, shortcuts: [], placing: false, folder: null };
  const EXPERIENCE_LEVELS = new Set(['beginner', 'expert']);
  function experienceLevel() {
    let v = S.config && S.config.experience;
    if (v === 'standard') v = 'beginner';
    return EXPERIENCE_LEVELS.has(v) ? v : 'beginner';
  }
  function applyExperienceLevel() { document.documentElement.dataset.experience = experienceLevel(); arrangeSettingsTabs(); }
  // Beginner: the technical settings pages (data-adv in index.html) go under More settings at the end of the sidebar;
  // expert: everything in its own order.
  let setTabOrder = null;
  function arrangeSettingsTabs() {
    const nav = document.getElementById('setTabs'), toggle = document.getElementById('setAdvToggle');
    if (!nav || !toggle) return;
    if (!setTabOrder) setTabOrder = [...nav.children];
    if (experienceLevel() === 'beginner') {
      nav.append(toggle, ...setTabOrder.filter((x) => x.matches('a[data-adv]')));
      let open = false; try { open = localStorage.getItem('tb-set-adv') === '1'; } catch (e) { /* private mode */ }
      nav.classList.toggle('show-adv', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.querySelector('span').textContent = open ? t('Fewer settings') : t('More settings');
    } else { nav.append(...setTabOrder); nav.classList.remove('show-adv'); }
  }

  /* ------------------------------------------------------------ explanations */
  // A block that explains: its own colour and an "i", never mistaken for a button or a setting.
  const EXPLAIN_SEEN = 'tb-explain-hidden';
  const explainHidden = () => { try { return JSON.parse(localStorage.getItem(EXPLAIN_SEEN) || '[]'); } catch (e) { return []; } };
  function explainCard(text, id) {
    return `<div class="explain" role="note"${id ? ` data-explain-id="${esc(id)}"` : ''}><span class="explain-ico" aria-hidden="true">i</span>
      <div><span class="explain-label">${t('Explanation')}</span><p>${esc(text)}</p></div>
      ${id ? `<button class="explain-ok" type="button" data-explain-ok="${esc(id)}">${t('Got it')}</button>` : ''}</div>`;
  }
  // What each settings page is for, in plain words (shown to beginners above the page).
  const PANE_EXPLAIN = {
    general: 'The basics: the language, how MajaOS looks, the time and the name of your server.',
    storage: 'Where MajaOS keeps your data. A new pool gets the folders appdata, media, backups, vms and isos.',
    hardware: 'What is in your server: the processor, the memory, the graphics card and the disks, and where each disk sits.',
    network: 'How your server is connected to your home network. Usually nothing needs to change here: your router gives the server an address by itself.',
    docker: 'Networks for apps. Apps work without changing anything here; you only need this for an app that needs its own address in your home network.',
    vmnet: 'Networks for virtual machines. A new VM is in your home network by default, so you rarely need to change anything here.',
    security: 'Protect access to MajaOS: your password, a code from your phone when you sign in, and who may use the terminal.',
    users: 'The people who may open the shared folders, and what each of them may see or change.',
    ai: 'Run AI models on your own server, without sending anything to the internet.',
    mcp: 'Let an AI assistant on your computer manage this server for you. Only needed if you use such an assistant.',
    update: 'Keep MajaOS and Debian, the system underneath it, up to date. Updates fix problems and close security holes.',
    cooling: 'MajaOS reads the temperatures and fans of the motherboard. Auto leaves a fan to the BIOS. With Fixed or Curve MajaOS sets it; from {hot} °C on the processor every fan runs at full speed, and when MajaOS stops the BIOS takes over again.',
    ups: 'A UPS is a battery that keeps the server running during a power cut. MajaOS then shuts the server down safely before the battery runs out.',
    logs: 'What happened on the server: who changed what, and the system\'s own messages. Useful when something goes wrong.',
    migration: 'Move from Unraid to MajaOS. Choose whether to connect the Unraid USB stick and disks here, or copy from a running Unraid server over the network.',
    about: 'The hardware and software of your server, and the versions of everything MajaOS uses.',
  };
  let paneExplain = { tab: null, text: '' };
  // Draw the explanation of the open settings page: a card for beginners (until Got it), else a ? next to the title.
  function drawPaneExplain() {
    const slot = document.getElementById('setExplain'), h = document.getElementById('setWinTitle');
    if (!slot || !h) return;
    h.querySelectorAll('.hint').forEach((x) => x.remove());
    slot.innerHTML = '';
    const { tab, text } = paneExplain;
    if (!text) return;
    if (experienceLevel() === 'beginner' && !explainHidden().includes(tab)) slot.innerHTML = explainCard(text, tab);
    else h.insertAdjacentHTML('beforeend', ' ' + hint(text).replace('class="hint"', `class="hint" data-explain-tab="${esc(tab)}"`));
  }
  function setPaneExplain(text, tab = settingsTab()) {
    paneExplain = { tab, text: text || '' };
    drawPaneExplain();
  }
  // Got it puts the card away for that page; the ? next to the title (beginner) brings it back.
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('#setAdvToggle')) {
      const open = !document.getElementById('setTabs').classList.contains('show-adv');
      try { localStorage.setItem('tb-set-adv', open ? '1' : '0'); } catch (ex) { /* private mode */ }
      arrangeSettingsTabs();
      return;
    }
    if (e.target.closest && e.target.closest('[data-explain-reset]')) {
      try { localStorage.removeItem(EXPLAIN_SEEN); } catch (ex) { /* private mode */ }
      toast(t('Every explanation is shown again.'));
      showSettings(true);
      return;
    }
    const ok = e.target.closest && e.target.closest('[data-explain-ok]');
    if (ok) {
      const list = explainHidden(); if (!list.includes(ok.dataset.explainOk)) list.push(ok.dataset.explainOk);
      try { localStorage.setItem(EXPLAIN_SEEN, JSON.stringify(list)); } catch (ex) { /* private mode */ }
      drawPaneExplain();
      return;
    }
    const back = e.target.closest && e.target.closest('[data-explain-tab]');
    if (back && experienceLevel() === 'beginner') {
      e.preventDefault(); e.stopImmediatePropagation();
      try { localStorage.setItem(EXPLAIN_SEEN, JSON.stringify(explainHidden().filter((x) => x !== back.dataset.explainTab))); } catch (ex) { /* private mode */ }
      drawPaneExplain();
    }
  }, true);
  function experienceChoiceHtml(selected) {
    let sel = selected;
    if (sel === 'standard') sel = 'beginner';
    const cur = EXPERIENCE_LEVELS.has(sel) ? sel : experienceLevel();
    return [['beginner', t('Beginner'), t('Explanations on every page, fewer questions when installing apps, and the technical settings tucked away under More settings.')],
      ['expert', t('Expert'), t('Full options everywhere, including ports, networks, RAID layouts and compose files.')]]
      .map(([v, title, desc]) => `<label class="choice-card"><input type="radio" name="experience" value="${v}"${v === cur ? ' checked' : ''}><span><b>${esc(title)}</b><small class="muted">${esc(desc)}</small></span></label>`).join('');
  }

  /* ------------------------------------------------------------ notifications */
  // The windows are modal dialogs: everything outside the topmost one is inert, also a popover above it (you see it, but
  // can't click it). So the toasts live inside the topmost open modal dialog (or the body without one), and move along
  // when a dialog opens or closes. showModal is wrapped once to know the order the dialogs opened in.
  const modalStack = [];
  // The windows that are pages in the Glass style (see the showModal wrapper below and markSysBar).
  const PAGED_WINDOWS = ['win', 'setWin', 'pop'];
  const glassPaged = () => document.documentElement.dataset.style === 'glass';
  function placeToasts() {
    const box = $('#toasts'); if (!box) return;
    for (let i = modalStack.length - 1; i >= 0; i--) if (!modalStack[i].open) modalStack.splice(i, 1);
    const host = modalStack[modalStack.length - 1] || document.body;
    if (box.parentElement !== host) host.appendChild(box); // moving a popover closes it: shown again below
    if (box.children.length && box.showPopover) { try { if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); } catch (e) { /* no popovers */ } }
  }
  if (window.HTMLDialogElement && !HTMLDialogElement.prototype.showModal.majaos) {
    const showModal = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      // Glass: the big windows are pages next to the rail (show(), not modal), so the rail and the header stay usable.
      if (PAGED_WINDOWS.includes(this.id) && glassPaged()) { this.classList.add('paged'); this.show(); return; }
      this.classList.remove('paged');
      showModal.call(this); modalStack.push(this); placeToasts(); const bar = document.getElementById('minimizedWindows'); if (bar && bar.children.length) { bar.hidden = false; this.appendChild(bar); } };
    HTMLDialogElement.prototype.showModal.majaos = true;
    const closeDialog = HTMLDialogElement.prototype.close;
    HTMLDialogElement.prototype.close = function (...args) {
      // Move the taskbar before this dialog leaves the top layer; the close event arrives later.
      const bar = document.getElementById('minimizedWindows');
      if (bar && bar.parentElement === this) {
        const host = [...modalStack].reverse().find((dialog) => dialog !== this && dialog.open) || document.body;
        host.appendChild(bar);
      }
      return closeDialog.apply(this, args);
    };
  }
  document.addEventListener('close', (e) => { if (e.target instanceof HTMLDialogElement) { placeToasts(); const bar = document.getElementById('minimizedWindows'); if (bar && bar.children.length) { const host = [...modalStack].reverse().find((d) => d.open) || document.body; if (bar.parentElement !== host) host.appendChild(bar); } } }, true);
  // Each toast has a × to close it. Errors and long messages stay until they are closed
  // (no time to read them otherwise); short confirmations go away by themselves.
  // opts.action {label, run}: a button in the message (the message then stays until it is used or closed).
  // Copy text to the clipboard: the clipboard API first (https), otherwise a selected text box. That box goes inside
  // the modal dialog that is open: with showModal() everything outside it is inert, so a box in <body> can't be
  // selected, and execCommand('copy') then reports success while the clipboard stays empty.
  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); return true; } catch { /* blocked: try the text box */ }
    }
    let host = null;
    try { host = document.querySelector('dialog:modal'); } catch { /* older browser without :modal */ }
    host = host || [...document.querySelectorAll('dialog[open]')].pop() || document.body;
    const back = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
    host.appendChild(ta);
    ta.focus(); ta.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    ta.remove();
    if (back && back.focus) back.focus();
    return copied;
  }

  function toast(msg, bad, opts = {}) {
    const box = $('#toasts'), text = String(msg);
    // The same message once at a time (e.g. several requests failing while the server restarts).
    if ([...box.children].some((x) => ($('.toast-text', x) || x).textContent === text)) return;
    const el = document.createElement('div');
    el.className = 'toast' + (bad ? ' bad' : '');
    el.setAttribute('role', bad ? 'alert' : 'status');
    el.innerHTML = `<span class="toast-text"></span>${opts.action ? `<button class="btn sm toast-act" type="button">${esc(opts.action.label)}</button>` : ''}<button class="toast-x" type="button" aria-label="${esc(t('Close'))}" title="${esc(t('Close'))}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
    $('.toast-text', el).textContent = text;
    const close = () => {
      el.remove();
      if (!box.children.length && box.hidePopover) { try { box.hidePopover(); } catch (e) { /* already hidden */ } }
    };
    $('.toast-x', el).addEventListener('click', close);
    if (opts.action) $('.toast-act', el).addEventListener('click', () => { close(); opts.action.run(); });
    box.appendChild(el);
    placeToasts();
    if (!bad && !opts.action && text.length <= 90) setTimeout(close, 3200);
  }

  /* ------------------------------------------------------------ clock */
  // Time format from Settings > General: 'auto' (following the language), '24' or '12'.
  function clockOpts(c = S.config && S.config.clock) { return c === '24' ? { hourCycle: 'h23' } : c === '12' ? { hourCycle: 'h12', hour: 'numeric' } : {}; }
  function tickClock() {
    const now = new Date();
    $('#clock').textContent = now.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', ...clockOpts() });
    const d = now.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
    $('#date').textContent = d.charAt(0).toUpperCase() + d.slice(1);
    const h = now.getHours();
    $('#greeting').textContent = t(h < 6 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening');
    const mt = document.querySelector('#mHome .m-time'); if (mt) { mt.textContent = $('#clock').textContent; $('#mHome .m-date').textContent = $('#date').textContent; $('#mHome .m-greet').textContent = $('#greeting').textContent; }
  }

  /* ------------------------------------------------------------ widgets */
  function widgetListCap(slot) {
    if (!slot || !slot.classList.contains('home-widget')) return 5;
    const h = Number((slot && slot.dataset.h) || 2), w = Number((slot && slot.dataset.w) || 2);
    if (w >= 6 && h >= 2) return 16;
    if (h >= 4 || (w >= 4 && h >= 2)) return 12;
    if (w >= 4 || h >= 3) return 8;
    if (h >= 2) return 4;
    return 2;
  }
  function setRing(id, pct) {
    const el = $(id); const c = 113.1;
    el.style.strokeDashoffset = pct == null ? c : String(c * (1 - Math.min(100, pct) / 100));
    el.classList.remove('warn', 'bad');
    const lv = level(pct || 0); if (lv) el.classList.add(lv);
  }

  function renderOverview() {
    const o = S.overview; if (!o) return;
    $('#host').textContent = o.hostname || '';
    document.title = (o.hostname ? o.hostname + ' – ' : '') + 'MajaOS';
    const cpu = o.cpu && o.cpu.percent; const mem = o.memory && o.memory.percent;
    setRing('#cpuRing', cpu); $('#cpuPct').textContent = cpu == null ? '–' : Math.round(cpu) + '%';
    setRing('#memRing', mem); $('#memPct').textContent = mem == null ? '–' : Math.round(mem) + '%';
    const g = o.gpu && o.gpu[0];
    const vp = g && g.memTotal ? (g.memUsed / g.memTotal) * 100 : null;
    $('#gpuRingWrap').hidden = vp == null;
    if (vp != null) { setRing('#gpuRing', vp); $('#gpuPct').textContent = Math.round(vp) + '%'; }
    $('#uptime').textContent = o.uptime != null ? t('Up for {time}', { time: duration(o.uptime) }) : '';
    const facts = [];
    if (o.cpu && o.cpu.brand) facts.push([t('Processor'), o.cpu.brand.replace(/\s+\d+-Core Processor/i, '').replace(/\(R\)|\(TM\)/g, '')]);
    if (o.memory) facts.push([t('Memory'), t('{used} of {total}', { used: bytes(o.memory.used), total: bytes(o.memory.total) })]);
    if (g) facts.push(['GPU', g.name.replace(/^NVIDIA (GeForce )?/, '') + (g.temp != null ? ' · ' + g.temp + ' °C' : '')]);
    // Without nvidia-smi (no driver yet, or an AMD/Intel card): the card as lspci sees it.
    // A driver that is there but nvidia-smi doesn't answer: say so (its message on hover).
    else (o.gpus || []).slice(0, 2).forEach((c) => facts.push(['GPU', c.name.replace(/^(GeForce|Radeon)\s+/, '') + (!c.ready ? ' · ' + t('no driver') : c.vendor === 'nvidia' && o.gpuError ? ' · ' + t('nvidia-smi doesn\'t answer') : ''), c.vendor === 'nvidia' ? o.gpuError : null]));
    if (o.version) facts.push([t('System'), o.version.replace(' GNU/Linux', '')]);
    // The UPS (lib/ups.js): charge and time left; orange on battery, red when the battery is almost empty.
    const u = o.ups;
    if (u) {
      const state = u.lowBattery ? t('Battery almost empty') : u.onBattery ? t('On battery') : null;
      // The load in watts (or as a percentage when the UPS doesn't report watts).
      const load = upsWatts(u) ? upsWatts(u) : u.load != null ? t('load {n}%', { n: nf0.format(u.load) }) : null;
      const v = [u.charge != null ? nf0.format(u.charge) + '%' : null, u.runtime != null ? upsTime(u.runtime) : null, load, state].filter(Boolean).join(' · ') || t('On mains power');
      facts.push(['UPS', v, u.onBattery || u.lowBattery ? null : t('On mains power'), u.lowBattery ? 'temp-bad' : u.onBattery ? 'temp-warn' : '']);
    }
    $('#sysFacts').innerHTML = facts.map(([k, v, why, cls]) => `<dt>${esc(k)}</dt><dd${cls ? ` class="${cls}"` : ''} title="${esc(why ? v + ' – ' + why : v)}">${esc(v)}</dd>`).join('');

    const s = o.storage;
    const st = $('#arrayState');
    if (!s || !s.pools) {
      $('#storeFree').textContent = '–'; $('#storeBar').style.width = '0';
      $('#storeLine').textContent = t(s ? 'No ZFS pool yet. Create one (see README).' : 'ZFS is not reachable.');
      st.textContent = ''; st.className = 'pill'; renderDiskAlerts(); return;
    }
    const pct = s.total ? (s.used / s.total) * 100 : 0;
    $('#storeFree').textContent = bytes(s.free);
    $('#storeFreeLabel').textContent = t('free');
    const bar = $('#storeBar'); bar.style.width = pct.toFixed(1) + '%'; bar.className = level(pct, 80, 92);
    // While rebuilding, the bar under the widget (rebuildRow) shows it; this line keeps the space used.
    const fix = s.repair && s.repair.state !== 'rebuilding' && s.repair.state !== 'expanding' ? repairLine(s.repair) : '';
    $('#storeLine').textContent = fix || t(s.pools > 1 ? '{used} of {total} used in {n} pools' : '{used} of {total} used', { used: bytes(s.used), total: bytes(s.total), n: s.pools });
    const [label, cls] = s.repair && s.repair.state === 'rebuilding' ? [t('Rebuilding'), 'warn'] : s.repair && s.repair.state === 'expanding' ? [t('Growing'), 'warn'] : poolHealth(s.health);
    st.textContent = label; st.className = 'pill ' + cls;
    // With more than one pool: each pool with its own bar, free space and capacity.
    const poolsEl = $('#storePools'), list = (s.list || []).filter((p) => p && p.total);
    if (poolsEl) {
      poolsEl.hidden = list.length < 2;
      poolsEl.innerHTML = list.length < 2 ? '' : list.map((p) => {
        const pp = Math.min(100, (p.used / p.total) * 100);
        const bad = p.health && !/^(ONLINE|HEALTHY|OK)$/i.test(p.health);
        return `<li title="${esc(t('{used} of {total} used', { used: bytes(p.used), total: bytes(p.total) }))}">
          <span class="name">${esc(p.name)}${bad ? ` <span class="pill ${poolHealth(p.health)[1]}">${esc(poolHealth(p.health)[0])}</span>` : ''}</span>
          <span class="val">${esc(t('{free} free of {total}', { free: bytes(Math.max(0, p.total - p.used)), total: bytes(p.total) }))}</span>
          <span class="bar"><span class="${level(pp, 80, 92)}" style="width:${pp.toFixed(1)}%"></span></span></li>`;
      }).join('');
    }
    const extra = [];
    if (list.length < 2 && s.used != null) extra.push([t('Used'), bytes(s.used)]);
    if (list.length < 2 && s.total != null) extra.push([t('Capacity'), bytes(s.total)]);
    if (list.length < 2 && s.pools) extra.push([t('Pools'), String(s.pools)]);
    const factsEl = $('#storeFacts');
    if (factsEl) factsEl.innerHTML = extra.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
    renderDiskAlerts();
  }
  function diskAlertView(a) {
    const name = a.name || a.serial || '';
    const title = a.kind === 'missing'
      ? (a.bay ? t('A disk was removed from bay {bay}.', { bay: a.bay }) : t('A disk in {pool} was removed.', { pool: a.pool || '' }))
      : a.kind === 'failing'
        ? (a.bay ? t('The disk in bay {bay} is failing.', { bay: a.bay }) : t('Disk {name} in {pool} is failing.', { name, pool: a.pool || '' }))
        : (a.bay ? t('The disk in bay {bay} is no longer healthy.', { bay: a.bay }) : t('Disk {name} in {pool} is no longer healthy.', { name, pool: a.pool || '' }));
    const bits = [];
    if (a.model) bits.push(a.model);
    if (a.serial) bits.push(t('Serial {serial}', { serial: a.serial }));
    if (a.pool) bits.push(a.pool);
    if (a.name && a.bay) bits.push(a.name);
    return { title, detail: bits.filter(Boolean).join(' · ') };
  }
  function renderDiskAlerts() {
    const box = $('#diskAlerts'); if (!box) return;
    const list = (S.overview && S.overview.storage && S.overview.storage.alerts) || [];
    box.hidden = !list.length;
    box.innerHTML = list.map((a) => {
      const v = diskAlertView(a);
      return `<button type="button" class="disk-alert"><b>${esc(v.title)}</b>${v.detail ? `<span>${esc(v.detail)}</span>` : ''}</button>`;
    }).join('');
  }
  $('#diskAlerts').addEventListener('click', () => storageWindow());
  // SMART self-tests of disks (lib/disks.js activeTests): a line with a bar in the Storage widget while they run,
  // the result for half an hour after.
  const SMART_RESULT = { ok: ['Passed', 'ok'], failed: ['Failed', 'bad'], fatal: ['Failed', 'bad'], aborted: ['Stopped', 'warn'], interrupted: ['Stopped', 'warn'] };
  const smartKind = (x) => t(x.type === 'short' ? 'Short test' : x.type === 'long' ? 'Long test' : 'Self-test');
  const smartResult = (x) => { const [k, cls] = SMART_RESULT[x.result] || ['Finished', '']; return [t(k), cls]; };
  // A rebuild after a disk was replaced: a line with a bar at the top of the same list, until ZFS is done.
  function rebuildRow(r) {
    if (!r || (r.state !== 'rebuilding' && r.state !== 'expanding')) return '';
    const pct = Math.max(0, Math.min(100, r.progress || 0));
    const where = r.state === 'expanding' ? t('New disk') : r.bay ? t('New disk in bay {bay}', { bay: r.bay }) : r.disk || '';
    return `<li class="smart-test"><span class="smart-k">${esc(t(r.state === 'expanding' ? 'Growing {pool}' : 'Rebuilding {pool}', { pool: r.pool }))} <span class="muted">${esc(where)}</span></span><b>${esc(nf0.format(pct) + '%')}</b>
      <span class="bar"><span style="width:${Math.max(2, pct).toFixed(0)}%"></span></span>${r.left ? `<span class="muted smart-left">${esc(t('{time} left', { time: duration(r.left) }))}</span>` : ''}</li>`;
  }
  function renderSmartTests() {
    const box = $('#storeTests'); if (!box) return;
    const list = (S.overview && S.overview.smartTests) || [];
    const rebuild = rebuildRow(S.overview && S.overview.storage && S.overview.storage.repair);
    box.hidden = !list.length && !rebuild;
    box.innerHTML = rebuild + list.map((x) => {
      const disk = [x.name, x.model].filter(Boolean).join(' · ');
      if (x.done) {
        const [res, cls] = smartResult(x);
        return `<li class="smart-test done"><span class="smart-k">${esc(smartKind(x))} <span class="muted">${esc(disk)}</span></span><b${cls ? ` class="temp-${cls}"` : ''}>${esc(res)}</b></li>`;
      }
      const left = x.minutes && x.percent < 100 ? Math.max(1, Math.round(x.minutes * (100 - x.percent) / 100)) : null;
      return `<li class="smart-test"><span class="smart-k">${esc(smartKind(x))} <span class="muted">${esc(disk)}</span></span><b>${esc(nf0.format(x.percent) + '%')}</b>
        <span class="bar"><span style="width:${Math.max(2, x.percent).toFixed(0)}%"></span></span>${left ? `<span class="muted smart-left">${esc(t('About {n} min left', { n: left }))}</span>` : ''}</li>`;
    }).join('');
  }
  // A message when a test that ran while the page was open finishes.
  const smartSeen = new Set();
  function smartTestToasts(list) {
    for (const x of list || []) {
      const id = x.name + '|' + x.started;
      if (!x.done) { smartSeen.add(id); continue; }
      if (!smartSeen.has(id)) continue;
      smartSeen.delete(id);
      const [res, cls] = smartResult(x);
      toast(t('{test} on {disk}: {result}', { test: smartKind(x), disk: x.name, result: res.toLowerCase() }), cls === 'bad', { action: { label: t('Open storage'), run: () => storageWindow() } });
    }
  }
  function repairLine(r) {
    if (!r) return '';
    if (r.state === 'rebuilding') {
      const bits = [t('Rebuilding {pool}: {pct}%', { pool: r.pool, pct: nf0.format(r.progress || 0) })];
      if (r.left) bits.push(t('{time} left', { time: duration(r.left) }));
      return bits.join(' · ');
    }
    if (r.state === 'expanding') {
      const bits = [t('Spreading the data of {pool} over the new disk: {pct}%', { pool: r.pool, pct: nf0.format(r.progress || 0) })];
      if (r.left) bits.push(t('{time} left', { time: duration(r.left) }));
      return bits.join(' · ');
    }
    if (r.state === 'replacing') return t('New disk found. Rebuilding {pool} starts now.', { pool: r.pool });
    if (r.state === 'ready') return t('New disk {disk} found for {pool}. Start the rebuild to use it.', { disk: r.newDisk || '', pool: r.pool });
    const manual = r.auto === false;
    if (r.state === 'waiting' && r.bay) return manual ? t('A disk failed in bay {bay}. Put a new disk in that bay, then start the rebuild.', { bay: r.bay }) : t('A disk failed in bay {bay}. Put a new disk in that bay and the pool rebuilds itself.', { bay: r.bay });
    if (r.state === 'waiting') return manual ? t('A disk in {pool} failed. Put a new disk in its place, then start the rebuild.', { pool: r.pool }) : t('A disk in {pool} failed. Put a new disk in its place and the pool rebuilds itself.', { pool: r.pool });
    if (r.state === 'failing') return manual ? t('Disk {disk} in {pool} is failing. Replace it, then start the rebuild.', { disk: r.disk, pool: r.pool }) : t('Disk {disk} in {pool} is failing. Replace it and the pool rebuilds itself.', { disk: r.disk, pool: r.pool });
    return '';
  }
  function poolHealth(h) {
    if (h === 'ONLINE') return [t('Healthy'), 'ok'];
    if (h === 'DEGRADED') return [t('Degraded'), 'warn'];
    return [h ? t('Problem: {state}', { state: h.toLowerCase() }) : t('Unknown'), 'bad'];
  }

  function renderAiWidget() {
    const st = $('#aiState');
    const ai = S.ai;
    const mini = $('#aiMini');
    if (!ai) {
      if (!S.aiError) return;
      $('#aiLine').textContent = t('AI is not reachable');
      $('#aiSub').textContent = tr(S.aiError);
      st.textContent = t('Not active'); st.className = 'pill';
      return;
    }
    if (ai.provider === 'off' || !ai.reachable) {
      const off = ai.provider === 'off';
      $('#aiLine').textContent = t(off ? 'No AI connected' : 'AI is not reachable');
      $('#aiSub').textContent = off ? t('Choose an AI in Settings.') : tr(ai.error || S.aiError || '');
      st.textContent = t('Not active'); st.className = 'pill';
      if (mini) mini.innerHTML = `<li class="muted small">${esc(t(off ? 'No AI connected' : 'AI is not reachable'))}</li>`;
      return;
    }
    const loaded = (ai.models || []).filter((m) => m.loaded);
    $('#aiLine').textContent = loaded.length ? loaded.map((m) => m.name).join(', ') : t('No model loaded');
    const g = ai.gpu && ai.gpu[0];
    const nModels = (ai.models || []).length;
    $('#aiSub').textContent = t(nModels === 1 ? '{n} model installed' : '{n} models installed', { n: nModels }) +
      (g ? ' · ' + t('{used} of {total} VRAM', { used: bytes(g.memUsed), total: bytes(g.memTotal) }) : '');
    st.textContent = t(loaded.length ? 'Ready' : 'Idle'); st.className = 'pill ' + (loaded.length ? 'ok' : '');
    if (mini) {
      mini.innerHTML = (ai.models || []).map((m) => `<li><span class="name">${esc(m.name)}</span><span class="muted small">${esc(m.loaded ? t('Ready') : t('Idle'))}</span></li>`).join('')
        || `<li class="muted small">${t('No model loaded')}</li>`;
    }
  }

  function vmStateText(s) {
    const k = ({ RUNNING: 'Running', SHUTOFF: 'Off', SHUTDOWN: 'Shutting down', PAUSED: 'Paused', CRASHED: 'Crashed', IDLE: 'Idle',
      PMSUSPENDED: 'Suspended', NOSTATE: 'Unknown' })[String(s).toUpperCase()];
    return k ? t(k) : s;
  }
  let vmWidgetSig = '';
  function renderVmWidget() {
    const ul = $('#vmMini');
    const running = S.vms.filter((v) => vmKind(v.state) === 'on').length;
    $('#vmWidgetCount').textContent = S.vms.length ? t('{n} of {total} running', { n: running, total: S.vms.length }) : '';
    if (!S.vms.length) {
      const empty = S.vmError ? 'err:' + S.vmError : 'empty';
      if (vmWidgetSig === empty) return;
      vmWidgetSig = empty;
      ul.innerHTML = `<li class="muted small">${S.vmError ? t('VMs not available: {error}', { error: esc(S.vmError) }) : t('No virtual machines yet')}</li>`;
      return;
    }
    // State and address rebuild the rows. CPU, RAM and the start countdown only change the text, so a click is not lost.
    const sig = S.vms.map((v) => [v.id, v.state, S.vmBusy[v.id] || '', (v.ips || []).join(',')].join('|')).join('\n');
    if (sig !== vmWidgetSig) {
      vmWidgetSig = sig;
      const dot = { on: 'on', paused: 'warn', stopping: 'warn', bad: 'bad' };
      ul.innerHTML = S.vms.map((v) => {
        const kind = vmKind(v.state);
        const live = kind === 'on' || kind === 'paused';
        const ip = v.ips && v.ips.length ? v.ips[0] + (v.ips.length > 1 ? ' +' + (v.ips.length - 1) : '') : '';
        const extra = live
          ? `<span class="vm-stat">CPU ${esc(vmCpuText(v))}</span><span class="vm-stat">${esc(vmRamText(v))}</span><span class="vm-stat">${esc(ip || '–')}</span>`
          : `<span class="vm-stat">${esc(vmPendingText(v) || vmStateText(v.state))}</span>`;
        return `<li><button type="button" class="vm-mini-btn" data-vm-menu="${esc(v.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(v.name)}, ${esc(vmStateText(v.state))}">
          <span class="vm-dot ${dot[kind] || ''}" aria-hidden="true"></span>
          <span class="vm-mini-name">${esc(v.name)}</span>
          <span class="vm-mini-extra">${extra}</span>
        </button></li>`;
      }).join('');
    }
    S.vms.forEach((v) => {
      const btn = $(`[data-vm-menu="${CSS.escape(v.id)}"]`, ul); if (!btn) return;
      const stats = $$('.vm-stat', btn);
      const kind = vmKind(v.state);
      if (kind === 'on' || kind === 'paused') {
        if (stats[0]) stats[0].textContent = 'CPU ' + vmCpuText(v);
        if (stats[1]) stats[1].textContent = vmRamText(v);
      } else if (stats[0]) stats[0].textContent = vmPendingText(v) || vmStateText(v.state);
    });
    if (vmTipFor) showVmTip(vmTipFor, true);
  }
  // Hover on a name shows CPU, RAM and the address when the widget itself is too small to show them.
  let vmTipFor = null, vmTipTimer = null;
  function hideVmTip() {
    clearTimeout(vmTipTimer); vmTipTimer = null; vmTipFor = null;
    const tip = $('#vmTip'); if (tip) tip.hidden = true;
  }
  function vmTipHtml(v) {
    const live = vmKind(v.state) === 'on' || vmKind(v.state) === 'paused';
    const ip = v.ips && v.ips.length ? v.ips[0] + (v.ips.length > 1 ? ' +' + (v.ips.length - 1) : '') : '';
    const rows = [['CPU', live ? vmCpuText(v) : '–'], ['RAM', live ? vmRamText(v) : '–'], [t('IP'), live && ip ? ip : '–']];
    const note = live ? '' : `<span class="muted">${esc(vmPendingText(v) || vmStateText(v.state))}</span>`;
    return `<b>${esc(v.name)}</b>${note}<dl>${rows.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`).join('')}</dl>`;
  }
  function showVmTip(btn, refresh) {
    const tip = $('#vmTip'); if (!tip || !btn.isConnected) return hideVmTip();
    const extra = $('.vm-mini-extra', btn);
    if ((drag && drag.started) || (extra && getComputedStyle(extra).display !== 'none') || !menu.hidden) return hideVmTip();
    const v = S.vms.find((x) => x.id === btn.dataset.vmMenu); if (!v) return hideVmTip();
    tip.innerHTML = vmTipHtml(v);
    tip.hidden = false;
    vmTipFor = btn;
    if (refresh) return;
    const r = btn.getBoundingClientRect(), tr = tip.getBoundingClientRect();
    let left = r.right + 8, top = r.top + (r.height - tr.height) / 2;
    if (left + tr.width > innerWidth - 8) { left = Math.max(8, r.left); top = r.bottom + 6; }
    if (top + tr.height > innerHeight - 8) top = Math.max(8, r.top - tr.height - 6);
    tip.style.left = Math.max(8, Math.min(left, innerWidth - tr.width - 8)) + 'px';
    tip.style.top = top + 'px';
  }
  $('#vmMini').addEventListener('pointerover', (e) => {
    const btn = e.target.closest('[data-vm-menu]');
    if (!btn || btn.contains(e.relatedTarget)) return;
    clearTimeout(vmTipTimer);
    vmTipTimer = setTimeout(() => showVmTip(btn), 280);
  });
  $('#vmMini').addEventListener('pointerout', (e) => {
    const btn = e.target.closest('[data-vm-menu]');
    if (!btn || btn.contains(e.relatedTarget)) return;
    hideVmTip();
  });
  $('#vmMini').addEventListener('scroll', hideVmTip);

  /* ------------------------------------------------------------ apps */
  function isRunning(a) { return /RUNNING/i.test(a.state); }
  // Installed by MajaOS (app store or own app) with its compose folder: removing takes the folder and maybe the data along.
  // Other containers can only be removed (the container alone) once they are stopped.
  const managedApp = (a) => !!((a.storeId || a.custom) && a.compose);
  // An update that is running: its job (lib/appstore.js startUpdate), with percent and phase.
  const updating = (a) => (a && a.updateJob && !a.updateJob.done ? a.updateJob : null);
  const progHtml = (job) => `<span class="app-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${job.percent || 0}"><span style="width:${job.percent || 0}%"></span></span>`;
  function iconHtml(a) {
    const job = updating(a);
    const dot = `<span class="dot ${isRunning(a) ? 'on' : ''}" aria-hidden="true"></span>` +
      (a.update && !job ? '<span class="upd-badge" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 19V6M6 11l6-6 6 6"/></svg></span>' : '') +
      (job ? progHtml(job) : '');
    if (a.icon) return `<span class="app-icon" data-letter="${esc(a.name.charAt(0).toUpperCase())}" data-color="${colorFor(a.name)}"><img src="${esc(a.icon)}" alt="" loading="lazy" draggable="false">${dot}</span>`;
    return `<span class="app-icon" style="background:${colorFor(a.name)}">${esc(a.name.charAt(0).toUpperCase())}${dot}</span>`;
  }

  function renderApps() {
    if (drag && drag.started) return; // don't redraw while dragging (and landing)
    const q = S.search.trim().toLowerCase();
    const list = sortApps(S.apps.filter((a) => {
      if (q && !(a.name.toLowerCase().includes(q) || (a.image || '').toLowerCase().includes(q) || prettyName(a.name).toLowerCase().includes(q))) return false;
      if (S.filter === 'running') return isRunning(a);
      if (S.filter === 'stopped') return !isRunning(a);
      if (S.filter === 'update') return !!a.update;
      return true;
    }));
    // The Updates filter only makes sense when the server can report updates.
    const updBtn = $('#filters [data-filter="update"]');
    updBtn.hidden = !S.apps.some((a) => a.update);
    if (updBtn.hidden && S.filter === 'update') { S.filter = 'all'; $$('#filters button').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.filter === 'all'))); return renderApps(); }
    const running = S.apps.filter(isRunning).length;
    $('#appCount').textContent = S.apps.length ? t('{n} of {total} running', { n: running, total: S.apps.length }) : '';
    renderUpdateInfo();
    const grid = $('#appGrid');
    // Searching or filtering: a plain list. Otherwise the own layout with folders and widgets.
    const flat = !!q || S.filter !== 'all' || sorted(), listView = S.view === 'list';
    if ((flat || listView) && S.placing) S.placing = false;
    grid.classList.toggle('app-list', listView);
    const mixed = !flat && !listView;
    grid.classList.toggle('home-mix', mixed);
    grid.classList.toggle('placing', !!S.placing && mixed);
    $$('#viewSeg [data-view]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.view === S.view)));
    stashHomeWidgets();
    if (listView) {
      const html = flat
        ? visiblePages().map(pageRow).join('') + visibleShortcuts().map(shortcutRow).join('') + list.map(appRow).join('')
        : homeListRows();
      grid.innerHTML = html ? listHead() + html : `<p class="empty">${t(S.apps.length ? 'No apps match.' : 'No containers found yet.')}</p>`;
      return;
    }
    if (flat) {
      const tiles = visiblePages().map(pageTile).concat(visibleShortcuts().map((s) => shortcutTile(s.id)), list.map(appTile));
      grid.innerHTML = tiles.length ? tiles.join('') : `<p class="empty">${t(S.apps.length ? 'No apps match.' : 'No containers found yet.')}</p>`;
      return;
    }
    syncHomeGrid(homeItems());
    if (S.folder) renderFolder();
  }
  // Published ports as short labels: following ports with the same protocol (and the same offset inside the app) become
  // one range, "25565–25575" or "8000–8001→80–81", UDP with "/udp".
  function portRanges(list) {
    const sorted = [...list].sort((x, y) => String(x.type).localeCompare(String(y.type)) || x.public - y.public);
    const out = [];
    for (const p of sorted) {
      const last = out[out.length - 1];
      if (last && last.type === p.type && p.public === last.to + 1 && p.private === last.pto + 1) { last.to = p.public; last.pto = p.private; }
      else if (!last || last.type !== p.type || last.to !== p.public || last.pto !== p.private) out.push({ type: p.type, from: p.public, to: p.public, pfrom: p.private, pto: p.private });
    }
    const span = (a, b) => (a === b ? String(a) : a + '–' + b);
    return out.map((r) => span(r.from, r.to) + (r.pfrom !== r.from ? '→' + span(r.pfrom, r.pto) : '') + (String(r.type).toUpperCase() === 'UDP' ? '/udp' : ''));
  }
  const portsOpen = () => { try { return new Set(JSON.parse(localStorage.getItem('tb-ports-open') || '[]')); } catch (e) { return new Set(); } };
  // A row in the list view: icon, name and image, status, address and ports, folder, and quick buttons.
  // The network column: Host, Bridge (Docker's own or a compose project's …_default), or the network's name; with the
  // app's own address under it when it has one in that network (an own address in the home network, or a fixed one).
  function netCell(n) {
    if (!n) return '';
    const name = n.kind === 'host' ? t('Host') : n.kind === 'none' ? t('None') : n.kind === 'bridge' ? 'Bridge' : n.name;
    const ip = n.ip && (n.kind === 'own' || n.kind === 'custom') ? `<span class="muted">${esc(n.ip)}</span>` : '';
    return `<span class="net-pill net-${n.kind}">${esc(name)}${n.more ? ` +${n.more}` : ''}</span>${ip}`;
  }
  // The list view, arranged like Unraid's Docker page in MajaOS's own style: one card with a quiet head row, a row per
  // app (name with its state and a waiting update under it, network, address, ports, start with the server, uptime,
  // and Open/Start and the menu).
  // [title, the class of its cells]: narrow lists drop the same column in the head and the rows.
  // [title, the class of its cells, the sort a click on the title gives]
  const LIST_COLS = [['App', 'row-open', 'name'], ['Network', 'row-net', 'network'], ['Address', 'row-where'], ['Ports', 'row-ports'],
    ['Autostart', 'row-auto', 'autostart'], ['Uptime', 'row-uptime', 'uptime'], ['', 'row-actions']];
  function listHead() {
    // Drag a row to move it; drop it on the middle of another app for a new folder, or on a folder to put it in.
    const hint = S.search.trim() || S.filter !== 'all' || sorted() ? '' : `<button class="btn sm list-newfolder" type="button" data-list-newfolder title="${esc(t('Drag an app onto another app to make a folder.'))}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS.newfolder}</svg>${t('New folder…')}</button>`;
    // A title with a sort is a button: a click sorts on it, a second click turns the order around (like Unraid's columns).
    const head = (c, sort) => {
      if (!sort) return esc(t(c));
      const on = S.sort.by === sort, arrow = on ? (S.sort.dir === 1 ? '↑' : '↓') : '';
      return `<button class="list-sort${on ? ' on' : ''}" type="button" data-list-sort="${sort}" aria-label="${esc(t('Sort by {column}', { column: t(c) }))}">${esc(t(c))}<span aria-hidden="true">${arrow}</span></button>`;
    };
    return `<div class="list-head">${LIST_COLS.map(([c, cls, sort]) => `<span class="${cls}">${c ? head(c, sort) : hint}</span>`).join('')}</div>`;
  }
  function appRow(a) {
    const label = prettyName(a.name), run = isRunning(a);
    const busy = S.appBusy[a.id], job = updating(a), url = appUrl(a);
    const local = localUrl(a), remote = remoteUrl(a);
    const state = job ? `<span class="row-state warn">${esc(t('updating… {n}%', { n: job.percent || 0 }))}</span>`
      : busy ? `<span class="row-state busy">${esc(t(APP_ACTS[busy].noun))}…</span>`
      : `<span class="row-state${run ? ' ok' : ''}">${t(run ? 'running' : 'stopped')}</span>`;
    // Only a waiting update is worth a word next to the state (up to date is the normal case); the button that does it
    // sits with the other buttons.
    const upd = !job && a.update ? `<span class="row-upd" title="${esc(t('A new version is available'))}">${t('update', null, 'new version')}</span>` : '';
    // A stopped app still shows its address (greyed, not a link), so its ports keep their place.
    const where = urlHost(local || webuiUrl(a.webui) || '');
    // The other ports (the one in the address is already shown), one per line in their own column.
    const ports = portRanges((a.ports || []).filter((p) => !where.endsWith(':' + p.public) && !where.includes(':' + p.public + '/')));
    // A long list (e.g. a game server with a range per world) folds into one line; open/closed is kept per app.
    const fold = ports.length > 3, open = fold && portsOpen().has(a.name);
    const link = (u, cls, title, icon = '') => `<a class="row-link ${cls}" href="${esc(u)}" target="_blank" rel="noopener" data-app-link="${esc(a.id)}" title="${esc(title)}">${icon}<span>${esc(urlHost(u))}</span></a>`;
    const quick = (act, txt, cls = '') => `<button class="btn sm ${cls}" type="button" data-app="${esc(a.id)}" data-action="${act}"${busy || job ? ' disabled' : ''}>${txt}</button>`;
    return `<div class="app-row${run ? '' : ' stopped'}${busy ? ' busy' : ''}${job ? ' updating' : ''}" data-item="${esc(a.name)}">
        <button class="app-open row-open" type="button" data-app="${esc(a.id)}" data-action="open" title="${esc(label)} · ${esc(a.image || '')} – ${t(job ? 'click to follow the update' : url ? 'click to open' : 'click for the menu')}">
          ${iconHtml(a)}<span class="row-name"><b>${esc(label)}</b><span class="row-sub">${state}${upd}</span></span></button>
        <span class="row-net small">${netCell(a.network)}</span>
        <span class="row-where small">${local ? link(local, 'row-local', t('Local address')) : where ? `<span class="muted" title="${esc(t('The app is stopped.'))}">${esc(where)}</span>` : ''}${remote ? link(remote, 'row-remote', t('Remote address'), `<svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS.openalt}</svg>`) : ''}</span>
        <span class="row-ports small muted${fold ? ' foldable' : ''}${open ? ' open' : ''}">${fold ? `<button class="ports-toggle" type="button" data-ports-toggle="${esc(a.name)}" aria-expanded="${open}">${esc(t('{n} ports', { n: ports.length }))}</button>` : ''}${ports.map((x) => `<span>${esc(x)}</span>`).join('')}</span>
        <span class="row-auto"><button class="row-switch" type="button" role="switch" aria-checked="${a.autoStart ? 'true' : 'false'}" data-app="${esc(a.id)}" data-action="autostart"
          title="${esc(t('Start with the server'))}" aria-label="${esc(t('Start {name} with the server', { name: label }))}"${busy ? ' disabled' : ''}></button></span>
        <span class="row-uptime small muted">${run && a.started ? esc(duration(Math.max(0, (Date.now() - a.started) / 1000))) : ''}</span>
        <span class="row-actions">${!job && a.update && a.canUpdate ? `<button class="row-upd-btn" type="button" data-app="${esc(a.id)}" data-action="update" title="${esc(t('Update to the new version'))}" aria-label="${esc(t('Update {name}', { name: label }))}"${busy ? ' disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS.update}</svg></button>` : ''}${run ? (url ? quick('open', t('Open'), 'primary') : '') : quick('start', t('Start'))}
          <button class="app-more" type="button" data-app="${esc(a.id)}" data-action="menu" aria-haspopup="menu" aria-label="${esc(t('Menu for {name}', { name: label }))}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button></span>
      </div>`;
  }
  const PAGE_IDS = ['storage', 'shares', 'vms', 'store', 'files', 'backup'];
  const PAGE_META = {
    storage: { name: 'Storage', open: 'storage', color: '#3d6d8c', svg: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>' },
    shares: { name: 'Shared folders', open: 'shares', color: '#c47a32', svg: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="1.8"/><path d="M8.8 17a3.2 3.2 0 0 1 6.4 0"/>' },
    vms: { name: 'VMs', open: 'vms', color: '#5b4b8a', svg: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>' },
    store: { name: 'App store', open: 'store', color: '#3e8e7e', svg: '<path d="M5 8h14l-1.2 11.1a2 2 0 0 1-2 1.9H8.2a2 2 0 0 1-2-1.9z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>' },
    files: { name: 'Files', open: 'files', color: '#2f6f9f', svg: '<path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H10l2 2h6.5A2.5 2.5 0 0 1 21 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M7 12.5h10M7 16h6"/>' },
    backup: { name: 'Backups', open: 'backup', color: '#4f5fb3', svg: '<path d="M7 18.5a4.5 4.5 0 0 1-.7-8.9A6 6 0 0 1 17.8 8a4.3 4.3 0 0 1-.3 8.5"/><path d="M12 20.5v-8M8.8 15.5 12 12.3l3.2 3.2"/>' },
  };
  function visiblePages() {
    return []; // the system pages are in the menu bar under the header now, not between the apps
  }
  function pageIcon(id) {
    const p = PAGE_META[id];
    return `<span class="app-icon page-home-icon" style="background:${p.color}" aria-hidden="true"><svg viewBox="0 0 24 24">${p.svg}</svg></span>`;
  }
  function pageTile(id) {
    const label = t(PAGE_META[id].name);
    return `<div class="app page-tile" data-item="p:${esc(id)}">
        <button class="app-open" type="button" data-open="${PAGE_META[id].open}" title="${esc(label)}">
          ${pageIcon(id)}<span class="app-name">${esc(label)}</span>
        </button>
      </div>`;
  }
  function pageRow(id) {
    const label = t(PAGE_META[id].name);
    return `<div class="app-row page-tile" data-item="p:${esc(id)}">
        <button class="app-open row-open" type="button" data-open="${PAGE_META[id].open}" title="${esc(label)}">
          ${pageIcon(id)}<span class="row-name"><b>${esc(label)}</b></span></button>
      </div>`;
  }
  const shortcutById = (id) => (S.shortcuts || []).find((s) => s.id === id);
  function shortcutHost(url) { try { return new URL(url).host; } catch (e) { return ''; } }
  function visibleShortcuts() {
    if (S.filter !== 'all') return [];
    const q = S.search.trim().toLowerCase();
    return (S.shortcuts || []).filter((s) => !q || s.name.toLowerCase().includes(q) || shortcutHost(s.url).toLowerCase().includes(q));
  }
  const shortcutBadge = '<span class="cut-badge" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14 5h5v5"/><path d="M19 5 10 14"/><path d="M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg></span>';
  function shortcutIconHtml(s) {
    const letter = esc((s.name || '?').trim().charAt(0).toUpperCase() || '?');
    if (s.icon) return `<span class="app-icon" data-letter="${letter}" data-color="${colorFor(s.name)}"><img src="${esc(s.icon)}" alt="" draggable="false">${shortcutBadge}</span>`;
    return `<span class="app-icon" style="background:${colorFor(s.name)}">${letter}${shortcutBadge}</span>`;
  }
  const shortcutMore = (s) => `<button class="app-more" type="button" data-shortcut="${esc(s.id)}" data-action="menu" aria-haspopup="menu" aria-label="${esc(t('Menu for {name}', { name: s.name }))}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>`;
  function shortcutTile(id) {
    const s = shortcutById(id); if (!s) return '';
    return `<div class="app shortcut-tile" data-item="s:${esc(id)}">
        <button class="app-open" type="button" data-shortcut="${esc(id)}" data-action="open" title="${esc(s.name)} – ${esc(s.url)}">
          ${shortcutIconHtml(s)}<span class="app-name">${esc(s.name)}</span>
        </button>
        ${shortcutMore(s)}
      </div>`;
  }
  function shortcutRow(s) {
    const host = shortcutHost(s.url);
    return `<div class="app-row shortcut-tile" data-item="s:${esc(s.id)}">
        <button class="app-open row-open" type="button" data-shortcut="${esc(s.id)}" data-action="open" title="${esc(s.name)} – ${esc(s.url)}">
          ${shortcutIconHtml(s)}<span class="row-name"><b>${esc(s.name)}</b><span class="row-sub"><span class="row-state">${t('Shortcut')}</span></span></span></button>
        <span class="row-net"></span>
        <span class="row-where small">${host ? `<span>${esc(host)}</span>` : ''}</span>
        <span class="row-ports"></span><span class="row-auto"></span><span class="row-uptime"></span>
        <span class="row-actions"><button class="btn sm" type="button" data-shortcut="${esc(s.id)}" data-action="menu">${t('Edit')}</button>${shortcutMore(s)}</span>
      </div>`;
  }
  function homeListRows() {
    // Each folder gets its own colour, in the order of the list, so two folders never look alike.
    const FOLDER_COLORS = ['--pool-1', '--pool-2', '--pool-3', '--pool-4', '--pool-5'];
    let folderNo = 0;
    return homeItems().flatMap((it) => {
      if (typeof it === 'string') { const a = appByName(it); return a ? [appRow(a)] : []; }
      if (it && it.heading) return it.name ? [`<h3 class="list-heading" data-item="h:${esc(it.heading)}">${esc(it.name)}</h3>`] : [];
      if (it && it.page) return [pageRow(it.page)];
      if (it && it.shortcut) { const s = shortcutById(it.shortcut); return s ? [shortcutRow(s)] : []; }
      if (it && it.apps) {
        // A folder is its own tinted block in the list, with a coloured bar on the left: a head (icon, name, how many
        // apps and how many run, fold) and its apps under it. Folded folders are kept per device.
        const apps = it.apps.map((n) => (n && n.page ? null : appByName(n))).filter(Boolean);
        const rows = it.apps.flatMap((n) => {
          if (n && n.page) return [pageRow(n.page)];
          const a = appByName(n);
          return a ? [appRow(a)] : [];
        });
        if (!rows.length) return [];
        const folded = listFolded().has(it.folder), on = apps.filter(isRunning).length, upd = apps.filter((a) => a.update).length;
        const icons = apps.slice(0, 4).map((a) => iconHtml(a)).join('');
        return [`<div class="list-folder${folded ? ' folded' : ''}" style="--fc:var(${FOLDER_COLORS[folderNo++ % FOLDER_COLORS.length]})" data-list-folder="${esc(it.folder)}">
          <div class="list-folder-head" data-item="f:${esc(it.folder)}">
            <button class="lf-toggle" type="button" data-list-fold="${esc(it.folder)}" aria-expanded="${!folded}">
              <span class="lf-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></span>
              <span class="lf-name"><b>${esc(folderLabel(it.name))}</b><span class="muted small">${esc(t('{n} apps', { n: apps.length }))} · ${esc(t('{n} running', { n: on }))}${upd ? ` · <span class="lf-upd">${esc(t(upd === 1 ? '{n} update' : '{n} updates', { n: upd }))}</span>` : ''}</span></span>
              <span class="lf-icons" aria-hidden="true">${icons}</span>
              <span class="lf-chev" aria-hidden="true"></span>
            </button>
            <button class="app-more lf-more" type="button" data-folder-menu="${esc(it.folder)}" aria-haspopup="menu" aria-label="${esc(t('Menu for {name}', { name: folderLabel(it.name) }))}">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>
          </div>${rows.join('')}</div>`];
      }
      return [];
    }).join('');
  }
  const listFolded = () => { try { return new Set(JSON.parse(localStorage.getItem('tb-list-folded') || '[]')); } catch (e) { return new Set(); } };
  function appTile(a) {
    const label = prettyName(a.name);
    const busy = S.appBusy[a.id], job = updating(a);
    const state = job ? t('updating… {n}%', { n: job.percent || 0 }) : busy ? t(APP_ACTS[busy].noun).toLowerCase() + '…' : t(a.update ? 'update available' : isRunning(a) ? 'running' : 'stopped');
    const hint = t(job ? 'click to follow the update' : appUrl(a) ? 'click to open' : 'click for the menu');
    return `<div class="app ${isRunning(a) ? '' : 'stopped'}${busy ? ' busy' : ''}${job ? ' updating' : ''}" data-item="${esc(a.name)}">
        <button class="app-open" type="button" data-app="${esc(a.id)}" data-action="open" title="${esc(label)} – ${state}, ${hint}">
          ${iconHtml(a)}<span class="app-name">${esc(label)}</span>
        </button>
        <button class="app-more" type="button" data-app="${esc(a.id)}" data-action="menu" aria-haspopup="menu" aria-label="${esc(t('Menu for {name}', { name: label }))}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
        </button>
      </div>`;
  }
  // Folder: a frosted-glass tile with the icons of the first nine apps in a 3 × 3 grid, like on an iPad.
  function memberMini(n) {
    if (n && n.page && PAGE_META[n.page]) {
      const p = PAGE_META[n.page];
      return `<span class="mini" style="background:${p.color}"><svg viewBox="0 0 24 24">${p.svg}</svg></span>`;
    }
    const a = appByName(n);
    if (!a) return '';
    return a.icon ? `<span class="mini" data-letter="${esc(a.name.charAt(0).toUpperCase())}" data-color="${colorFor(a.name)}"><img src="${esc(a.icon)}" alt="" draggable="false"></span>`
      : `<span class="mini" style="background:${colorFor(a.name)}">${esc(a.name.charAt(0).toUpperCase())}</span>`;
  }
  function folderTile(f) {
    const apps = f.apps.map((n) => (typeof n === 'string' ? appByName(n) : null)).filter(Boolean);
    const mini = f.apps.slice(0, 9).map(memberMini).filter(Boolean).join('');
    const upd = apps.some((a) => a.update), on = apps.filter(isRunning).length;
    return `<div class="app folder" data-item="f:${esc(f.folder)}">
        <button class="app-open" type="button" data-folder-open="${esc(f.folder)}" title="${esc(t('{name} – folder with {n} apps, {on} running', { name: folderLabel(f.name), n: f.apps.length, on }))}">
          <span class="app-icon folder-icon">${mini}${upd ? '<span class="upd-badge" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 19V6M6 11l6-6 6 6"/></svg></span>' : ''}</span>
          <span class="app-name">${esc(folderLabel(f.name))}</span>
        </button>
        <button class="app-more" type="button" data-folder-menu="${esc(f.folder)}" aria-haspopup="menu" aria-label="${esc(t('Menu for {name}', { name: folderLabel(f.name) }))}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
        </button>
      </div>`;
  }
  // A heading over the whole width: it starts a section. Its menu (⋯ or a right click) renames or removes it.
  function headingTile(it) {
    const name = it.name || t('Section');
    return `<div class="home-heading" data-item="h:${esc(it.heading)}">
        <h3 class="home-heading-name">${esc(name)}</h3>
        <button class="app-more" type="button" data-heading-menu="${esc(it.heading)}" aria-haspopup="menu" aria-label="${esc(t('Menu for {name}', { name }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>
      </div>`;
  }
  // An empty spot: only visible (dashed) while something is dragged.
  const spacerTile = (it) => `<div class="home-spacer" data-item="g:${esc(it.spacer)}"></div>`;
  function homeTileHtml(it) {
    const a = typeof it === 'string' ? appByName(it) : null;
    return a ? appTile(a) : it.folder ? folderTile(it) : it.vm ? vmHomeTile(it.vm) : it.page ? pageTile(it.page)
      : it.shortcut ? shortcutTile(it.shortcut) : it.heading ? headingTile(it) : it.spacer ? spacerTile(it) : '';
  }
  function vmHomeTile(name) {
    const v = (S.vms || []).find((x) => x.name === name);
    if (!v) return '';
    const kind = vmKind(v.state);
    return `<div class="app vm-tile" data-item="vm:${esc(v.name)}">
        <button class="app-open" type="button" data-open="vms" title="${esc(v.name)} – ${esc(vmStateText(v.state))}">
          <span class="app-icon vm-home-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
            <span class="dot ${kind === 'on' ? 'on' : ''}"></span></span>
          <span class="app-name">${esc(v.name)}</span>
        </button>
      </div>`;
  }

  /* --- widgets on the home screen (mixed with apps, like on an iPad) */
  const WIDGET_NAMES = { clock: 'Clock', sys: 'System', storage: 'Storage', shares: 'Shared folders', backup: 'Backups', ai: 'AI', vms: 'Virtual machines' };
  const WIDGET_IDS = Object.keys(WIDGET_NAMES);
  const WIDGET_MAX = 8;
  const WIDGET_DEFAULT = { clock: [2, 2], sys: [2, 2], storage: [2, 2], shares: [2, 2], backup: [2, 2], ai: [2, 2], vms: [2, 2] };
  const WIDGET_ICONS = {
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.9 8.3 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  };
  const widgetBox = $('#widgets');
  function itemKey(it) {
    if (typeof it === 'string') return it;
    if (it.folder) return 'f:' + it.folder;
    if (it.widget) return 'w:' + it.widget;
    if (it.vm) return 'vm:' + it.vm;
    if (it.page) return 'p:' + it.page;
    if (it.shortcut) return 's:' + it.shortcut;
    if (it.heading) return 'h:' + it.heading;
    if (it.spacer) return 'g:' + it.spacer;
    return '';
  }
  function homeCols() {
    const w = $('#appGrid').clientWidth || innerWidth;
    const cell = w < 640 ? 86 : 112;
    return Math.max(3, Math.min(12, Math.floor(w / cell)));
  }
  function clampWidgetSize(id, w, h) {
    const def = WIDGET_DEFAULT[id] || [2, 2], cols = homeCols();
    let cw = Number.isInteger(w) && w >= 1 && w <= WIDGET_MAX ? w : def[0];
    let ch = Number.isInteger(h) && h >= 1 && h <= WIDGET_MAX ? h : def[1];
    if (cw > cols) cw = cols;
    return [Math.max(1, cw), Math.max(1, ch)];
  }
  function snapWidgetSize(id, w, h) {
    return clampWidgetSize(id, Math.round(w), Math.round(h));
  }
  function applyWidgetChrome(slot, w, h) {
    const id = slot.dataset.widget, name = t(WIDGET_NAMES[id] || id);
    const [cw, ch] = clampWidgetSize(id, w, h);
    slot.dataset.item = 'w:' + id;
    slot.dataset.w = String(cw); slot.dataset.h = String(ch);
    slot.style.setProperty('--w', String(cw)); slot.style.setProperty('--h', String(ch));
    slot.classList.add('home-widget');
    slot.classList.toggle('wide', cw >= 3);
    slot.classList.toggle('xl', cw >= 6);
    slot.classList.toggle('tall', ch >= 3);
    slot.classList.toggle('short', ch === 1);
    slot.hidden = false;
    slot.querySelectorAll(':scope > .widget-resize').forEach((el) => el.remove());
    const RESIZE = [
      ['ne', 'Resize {name} from the top right'], ['se', 'Resize {name} from the bottom right'],
      ['sw', 'Resize {name} from the bottom left'], ['nw', 'Resize {name} from the top left'],
    ];
    let frame = slot.querySelector(':scope > .widget-frame');
    if (!frame) {
      frame = document.createElement('div');
      frame.className = 'widget-frame';
      slot.appendChild(frame);
    }
    frame.title = t('Drag a corner to resize.');
    if (frame.childElementCount !== RESIZE.length) {
      frame.innerHTML = RESIZE.map(([d]) => `<button type="button" class="widget-handle" data-resize="${d}"></button>`).join('');
    }
    $$('.widget-handle', frame).forEach((btn) => {
      const key = (RESIZE.find(([d]) => d === btn.dataset.resize) || [])[1] || 'Resize {name}';
      btn.setAttribute('aria-label', t(key, { name }));
    });
    let ctl = slot.querySelector(':scope > .widget-ctl');
    if (!ctl) { ctl = document.createElement('div'); ctl.className = 'widget-ctl'; slot.appendChild(ctl); }
    ctl.innerHTML = `<button type="button" data-wact="hide" aria-label="${esc(t('Hide {name}', { name }))}" title="${esc(t('Hide {name}', { name }))}"><svg viewBox="0 0 24 24" aria-hidden="true">${WIDGET_ICONS.eyeOff}</svg></button>`;
  }
  function stripWidgetChrome(slot) {
    slot.classList.remove('home-widget', 'wide', 'xl', 'tall', 'short', 'resizing');
    slot.style.removeProperty('--w'); slot.style.removeProperty('--h');
    delete slot.dataset.w; delete slot.dataset.h;
    const frame = slot.querySelector(':scope > .widget-frame'); if (frame) frame.remove();
  }
  function stashHomeWidgets() {
    $$('#appGrid > .widget-slot').forEach((el) => {
      if (drag && drag.el === el) return;
      stripWidgetChrome(el); widgetBox.appendChild(el);
    });
  }
  function htmlNode(html) {
    const t2 = document.createElement('template'); t2.innerHTML = html.trim();
    return t2.content.firstElementChild;
  }
  function syncHomeGrid(items) {
    const grid = $('#appGrid');
    grid.style.setProperty('--home-cols', String(homeCols()));
    const want = items.map(itemKey);
    for (const el of [...grid.children]) {
      if (el.classList.contains('home-pad') || el.id === 'widgetSizePreview') continue;
      const k = el.dataset.item;
      if (el.classList.contains('widget-slot')) {
        if (!want.includes(k)) { stripWidgetChrome(el); widgetBox.appendChild(el); }
        continue;
      }
      if (!want.includes(k)) el.remove();
    }
    items.forEach((it, i) => {
      const key = itemKey(it);
      let el = grid.querySelector(`:scope > [data-item="${CSS.escape(key)}"]`);
      if (it.widget) {
        el = el || widgetBox.querySelector(`[data-widget="${it.widget}"]`) || $(`#appGrid [data-widget="${it.widget}"]`);
        if (!el) return;
        applyWidgetChrome(el, it.w, it.h);
      } else if (!el) {
        const html = homeTileHtml(it);
        if (!html) return;
        el = htmlNode(html);
      } else if (!(drag && drag.el === el) && !it.spacer) {
        const html = homeTileHtml(it);
        if (html) { const next = htmlNode(html); el.replaceWith(next); el = next; }
      }
      const ref = [...grid.children].filter((x) => x.dataset.item)[i];
      // A widget after the last app must stay in front of the empty cells, or the cleanup below sends it back to the column.
      const tail = grid.querySelector(':scope > .home-pad, :scope > #widgetSizePreview');
      if (el && el !== ref) grid.insertBefore(el, ref || tail || null);
    });
    for (const extra of [...grid.children]) {
      if (extra.classList.contains('home-pad') || extra.id === 'widgetSizePreview') continue;
      if (want.includes(extra.dataset.item)) continue;
      if (extra.classList.contains('widget-slot')) { stripWidgetChrome(extra); widgetBox.appendChild(extra); }
      else extra.remove();
    }
    fillHomePads();
    applyWidgets();
    renderSharesWidget(); renderBackupWidget(); renderVmWidget(); renderAiWidget();
  }
  // Empty cells after the last apps, so you can drop a widget where the list stops.
  function fillHomePads() {
    const grid = $('#appGrid');
    $$('#appGrid > .home-pad').forEach((el) => el.remove());
    if (!grid.classList.contains('home-mix') || !S.placing) return;
    const n = (Number(grid.style.getPropertyValue('--home-cols')) || homeCols()) * 2;
    for (let i = 0; i < n; i++) {
      const pad = document.createElement('div');
      pad.className = 'home-pad';
      pad.setAttribute('aria-hidden', 'true');
      grid.appendChild(pad);
    }
  }
  function applyWidgets() {
    const hidden = new Set(((S.layout && S.layout.widgets) || {}).hidden || []);
    const placed = new Set(homeItems().filter((it) => it && it.widget).map((it) => it.widget));
    const tray = $('#widgetTray'), list = $('#widgetTrayList');
    const order = ((S.layout && S.layout.widgets) || {}).order || [];
    const col = WIDGET_IDS.filter((id) => !placed.has(id) && !hidden.has(id));
    const sorted = [...order.filter((id) => col.includes(id)), ...col.filter((id) => !order.includes(id))];
    sorted.forEach((id) => {
      const el = widgetBox.querySelector(`[data-widget="${id}"]`) || $(`#appGrid [data-widget="${id}"]`);
      if (!el || (drag && drag.el === el)) return;
      stripWidgetChrome(el);
      widgetBox.appendChild(el);
      el.hidden = false;
      el.classList.remove('is-hidden');
      const name = t(WIDGET_NAMES[id] || id);
      let ctl = el.querySelector(':scope > .widget-ctl');
      if (!ctl) { ctl = document.createElement('div'); ctl.className = 'widget-ctl'; el.appendChild(ctl); }
      ctl.innerHTML = `<button type="button" data-wact="hide" aria-label="${esc(t('Hide {name}', { name }))}" title="${esc(t('Hide {name}', { name }))}"><svg viewBox="0 0 24 24" aria-hidden="true">${WIDGET_ICONS.eyeOff}</svg></button>`;
    });
    WIDGET_IDS.filter((id) => hidden.has(id)).forEach((id) => {
      const el = widgetBox.querySelector(`[data-widget="${id}"]`) || $(`#appGrid [data-widget="${id}"]`);
      if (!el || (drag && drag.el === el)) return;
      stripWidgetChrome(el);
      widgetBox.appendChild(el);
      el.classList.add('is-hidden');
      el.hidden = true;
      const ctl = el.querySelector(':scope > .widget-ctl'); if (ctl) ctl.remove();
    });
    widgetBox.hidden = sorted.length === 0;
    $('#desk').classList.toggle('no-widgets', sorted.length === 0);
    const hid = WIDGET_IDS.filter((id) => hidden.has(id));
    tray.hidden = !hid.length;
    list.innerHTML = hid.map((id) => `<button type="button" class="btn sm" data-add-widget="${esc(id)}">${esc(t(WIDGET_NAMES[id] || id))}</button>`).join('');
    $('#widgetTrayHint').textContent = t('Hidden widgets. Tap one to put it back on the home screen.');
    applyAiChrome();
  }
  function applyAiChrome() {
    const on = !S.ai || S.ai.enabled !== false;
    const btn = $('.topnav [data-open="ai"]');
    if (btn) btn.hidden = !on;
    const slot = $('[data-widget="ai"]');
    if (slot && !on) slot.hidden = true;
  }
  function setWidgetHidden(id, hide) {
    const cur = new Set(((S.layout && S.layout.widgets) || {}).hidden || []);
    if (hide) cur.add(id); else cur.delete(id);
    const items = homeItems().filter((it) => !(it.widget === id));
    const prev = ((S.layout && S.layout.widgets) || {}).order || [];
    S.layout = { ...S.layout, items: tidy(items), widgets: { order: prev.length ? prev : WIDGET_IDS, hidden: [...cur] } };
    renderApps(); postLayout();
  }
  $('#widgetTrayList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-add-widget]'); if (!b) return;
    setWidgetHidden(b.dataset.addWidget, false);
  });
  widgetBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wact="hide"]'); if (!b) return;
    e.stopPropagation();
    setWidgetHidden(b.closest('.widget-slot').dataset.widget, true);
  });
  $('#appGrid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-wact="hide"]'); if (!b) return;
    e.stopPropagation();
    setWidgetHidden(b.closest('.widget-slot').dataset.widget, true);
  });

  /* --- widget: shared folders */
  async function loadShares() {
    try { S.shares = await api.get('/api/shares'); S.sharesError = null; } catch (e) { S.sharesError = e.message; }
    renderSharesWidget(); renderMobileHome();
  }
  function renderSharesWidget() {
    const ul = $('#shareMini'), pill = $('#shareConn'), d = S.shares;
    if (!d) { ul.innerHTML = `<li class="muted small">${S.sharesError ? esc(S.sharesError) : t('Loading…')}</li>`; pill.textContent = ''; return; }
    if (!d.installed) { ul.innerHTML = `<li class="muted small">${t('Samba is not installed yet.')}</li>`; pill.textContent = ''; return; }
    const c = d.connections || { total: 0, perShare: {} };
    pill.textContent = c.total ? t('{n} connected', { n: c.total }) : (d.running ? t('Active') : t('Off'));
    pill.className = 'pill ' + (c.total || d.running ? 'ok' : 'warn');
    const cap = widgetListCap($('#appGrid [data-widget="shares"], #widgets [data-widget="shares"]'));
    ul.innerHTML = d.shares.slice(0, cap).map((sh) => {
      // also those who have access through a group
      const members = new Set(Object.keys(sh.users));
      Object.keys(sh.groups || {}).forEach((g) => { const gr = (d.groups || []).find((x) => x.name === g); (gr ? gr.members : []).forEach((m) => members.add(m)); });
      const users = members.size, n = c.perShare[sh.name] || 0;
      const side = n ? t('{n} connected', { n }) : [users ? t(users === 1 ? '{n} user' : '{n} users', { n: users }) : null, sh.guest ? t('guests') : null].filter(Boolean).join(' · ');
      return `<li><span class="name">${esc(sh.name)}</span><span class="muted small">${esc(side)}</span></li>`;
    }).join('') + (d.shares.length > cap ? `<li class="muted small">${t('and {n} more', { n: d.shares.length - cap })}</li>` : '')
      || `<li class="muted small">${t('No shared folders yet. Click to create one.')}</li>`;
  }

  /* --- widget: backups */
  async function loadBackups() {
    try { S.backup = await api.get('/api/backup?brief=1'); S.backupError = null; } catch (e) { S.backupError = e.message; }
    renderBackupWidget();
    renderNotes(); renderMobileHome();
  }
  function renderBackupWidget() {
    const ul = $('#bkMini'), pill = $('#bkState'), d = S.backup;
    if (!d) { ul.innerHTML = `<li class="muted small">${S.backupError ? esc(S.backupError) : t('Loading…')}</li>`; pill.textContent = ''; return; }
    const running = d.jobs.filter((j) => j.running).length, failed = d.jobs.filter((j) => !j.running && j.lastRun && j.lastRun.state === 'failed').length;
    pill.textContent = running ? t('In progress') : failed ? t('{n} failed', { n: failed }) : d.jobs.length ? t('All good') : '';
    pill.className = 'pill ' + (running ? '' : failed ? 'bad' : 'ok');
    const side = (j) => {
      if (j.running) return t('in progress') + (j.running.percent != null ? ' ' + Math.floor(j.running.percent) + '%' : '');
      if (!j.lastRun) return t('not done yet');
      return (j.lastRun.state === 'ok' ? '' : t(j.lastRun.state === 'failed' ? 'failed' : 'stopped') + ' · ') + ago(j.lastRun.ended);
    };
    const cap = widgetListCap($('#appGrid [data-widget="backup"], #widgets [data-widget="backup"]'));
    ul.innerHTML = d.jobs.slice(0, cap).map((j) => `<li><span class="name">${esc(j.name)}</span><span class="muted small${!j.running && j.lastRun && j.lastRun.state === 'failed' ? ' temp-bad' : ''}">${esc(side(j))}</span></li>`).join('')
      + (d.jobs.length > cap ? `<li class="muted small">${t('and {n} more', { n: d.jobs.length - cap })}</li>` : '')
      + (d.devices ? `<li><span class="name">${t('Devices', null, 'backup')}</span><span class="muted small">${esc(t(d.devices === 1 ? '{n} device' : '{n} devices', { n: d.devices }))}</span></li>` : '')
      || `<li class="muted small">${t('No backups yet. Click to create one.')}</li>`;
  }


  /* --- phone home screen (≤ 640 px): equal tiles like an iOS or Android app, and Apps as a tile of its own (#apps) */
  const mqPhone = window.matchMedia('(max-width: 640px)');
  const M_ICONS = {
    apps: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    sys: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>',
    ai: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/>',
    ups: '<rect x="2.5" y="7" width="17" height="10" rx="2"/><path d="M21.5 10.5v3M11 9l-2 3.5h4L11 16"/>',
  };
  // Astryx: one row of plain cards above the apps instead of the widgets (System, Storage, Apps, VMs).
  // Built from the same data as the widgets; only drawn while that style is on.
  const SX_ICONS = {
    sys: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>',
    storage: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/>',
    apps: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    vms: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  };
  function renderSimpleDash() {
    const box = $('#sxDash');
    if (!box || document.documentElement.dataset.style !== 'astryx') return;
    const o = S.overview || {};
    const pct = (v) => (v == null ? '–' : nf0.format(Math.round(v)) + '%');
    const meter = (label, p, value) => `<span class="sx-meter"><span class="sx-k">${esc(label)}</span><span class="sx-v">${esc(value)}</span>
      <span class="bar"><span class="${p == null ? '' : level(p)}" style="width:${p == null ? 0 : Math.min(100, p).toFixed(1)}%"></span></span></span>`;
    const card = (open, icon, label, value, sub, extra = '', pill = null) => `<${open ? `button type="button" ${open}` : 'div'} class="sx-card">
        <span class="sx-head"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${esc(label)}</span>${pill ? `<span class="pill ${pill[1] || ''}">${esc(pill[0])}</span>` : ''}</span>
        <span class="sx-value">${esc(value)}</span>${sub ? `<span class="sx-sub">${esc(sub)}</span>` : ''}${extra}</${open ? 'button' : 'div'}>`;
    const cards = [];
    const cpu = o.cpu && o.cpu.percent, mem = o.memory && o.memory.percent;
    cards.push(card('data-open="system"', SX_ICONS.sys, t('System'), pct(cpu), o.uptime != null ? t('Up for {time}', { time: duration(o.uptime) }) : '',
      meter('CPU', cpu, pct(cpu)) + meter('RAM', mem, o.memory ? t('{used} of {total}', { used: bytes(o.memory.used), total: bytes(o.memory.total) }) : '–')));
    const s = o.storage;
    if (s && s.pools) {
      const used = s.total ? (s.used / s.total) * 100 : 0;
      cards.push(card('data-open="storage"', SX_ICONS.storage, t('Storage'), bytes(s.free) + ' ' + t('free'), t('{used} of {total} used', { used: bytes(s.used), total: bytes(s.total) }),
        `<span class="bar"><span class="${level(used, 80, 92)}" style="width:${used.toFixed(1)}%"></span></span>`, poolHealth(s.health)));
    } else cards.push(card('data-open="storage"', SX_ICONS.storage, t('Storage'), '–', t('No pool yet')));
    const apps = S.apps || [], running = apps.filter(isRunning).length, upd = apps.filter((a) => a.update === true).length;
    cards.push(card('', SX_ICONS.apps, t('Apps'), nf0.format(running), t('{n} of {total} running', { n: running, total: apps.length }), '',
      upd ? [t(upd === 1 ? '{n} update' : '{n} updates', { n: upd }), 'warn'] : null));
    const vms = S.vms || [], vmOn = vms.filter((v) => vmKind(v.state) === 'on').length;
    cards.push(card('data-open="vms"', SX_ICONS.vms, t('Virtual machines'), nf0.format(vmOn), t('{n} of {total} running', { n: vmOn, total: vms.length })));
    box.innerHTML = cards.join('');
  }
  function renderMobileHome() {
    renderSimpleDash();
    const box = $('#mHome');
    if (!box || !mqPhone.matches) return;
    const hidden = new Set(((S.layout && S.layout.widgets) || {}).hidden || []);
    const o = S.overview || {};
    const txt = (sel) => { const el = $(sel); return el ? el.textContent.trim() : ''; };
    const pct = (v) => (v == null ? '–' : nf0.format(Math.round(v)) + '%');
    // A meter row: label, bar, value. A list row: status dot, name, a short value.
    const meter = (label, p, value, cls) => `<li class="m-meter"><span class="m-k">${esc(label)}</span><span class="m-bar"><i class="${cls != null ? cls : p == null ? '' : level(p)}" style="width:${p == null ? 0 : Math.max(2, Math.min(100, p)).toFixed(1)}%"></i></span><span class="m-v">${esc(value)}</span></li>`;
    const row = (dot, name, value) => `<li class="m-row"><span class="m-dot ${dot || ''}"></span><span class="m-n">${esc(name)}</span><span class="m-v">${esc(value || '')}</span></li>`;
    const more = (n) => (n > 0 ? `<li class="m-more">${esc(t('and {n} more', { n }))}</li>` : '');
    // pillBelow: the status label on its own line under the title, so a long title stays readable.
    const tile = ({ open, color, icon, label, pill, pillBelow, body, foot }) => `<button type="button" class="m-tile" ${open}>
        <span class="m-tile-head"><span class="m-ico" style="--c:${color}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></span>
          <span class="m-label">${esc(label)}</span>${pill && !pillBelow ? `<span class="pill ${pill[1] || ''}">${esc(pill[0])}</span>` : ''}</span>
        ${pill && pillBelow ? `<span class="m-pill-row"><span class="pill ${pill[1] || ''}">${esc(pill[0])}</span></span>` : ''}
        <span class="m-body">${body}</span>${foot ? `<span class="m-sub">${esc(foot)}</span>` : ''}</button>`;
    const tiles = [];

    // Apps: six icons, how many run, updates.
    const apps = S.apps || [];
    const running = apps.filter(isRunning).length, upd = apps.filter((a) => a.update === true).length;
    tiles.push(tile({ open: 'data-m-apps', color: '#3e8e7e', icon: M_ICONS.apps, label: t('Apps'),
      pill: upd ? [t(upd === 1 ? '{n} update' : '{n} updates', { n: upd }), 'warn'] : null,
      body: `<span class="m-app-icons">${apps.slice(0, 6).map((a) => iconHtml(a)).join('')}</span>`,
      foot: t('{n} of {total} running', { n: running, total: apps.length }) }));

    // System: CPU, RAM and the graphics card (load and VRAM), temperature and how long it is up.
    if (!hidden.has('sys')) {
      const g = o.gpu && o.gpu[0];
      const vram = g && g.memTotal ? (g.memUsed / g.memTotal) * 100 : null;
      const lines = [meter('CPU', o.cpu && o.cpu.percent, pct(o.cpu && o.cpu.percent)), meter('RAM', o.memory && o.memory.percent, o.memory ? bytes(o.memory.used) : '–')];
      if (g && g.util != null) lines.push(meter('GPU', g.util, pct(g.util)));
      if (vram != null) lines.push(meter('VRAM', vram, bytes(g.memUsed)));
      tiles.push(tile({ open: 'data-open="system"', color: '#4a6fb5', icon: M_ICONS.sys, label: t('System'),
        pill: g && g.temp != null ? [g.temp + ' °C', g.temp >= 80 ? 'bad' : g.temp >= 70 ? 'warn' : ''] : null,
        body: `<ul class="m-lines">${lines.join('')}</ul>`, foot: o.uptime != null ? t('Up for {time}', { time: duration(o.uptime) }) : '' }));
    }
    // Storage: free space, then each pool with how full it is.
    if (!hidden.has('storage')) {
      const s = o.storage;
      const pools = (s && s.list) || [];
      // A disk self-test that runs takes the second line (the tile has room for two).
      const testing = (o.smartTests || []).find((x) => !x.done);
      const body = s && s.pools
        ? `<span class="m-big">${esc(bytes(s.free))}<small> ${esc(t('free'))}</small></span><ul class="m-lines">${(testing ? pools.slice(0, 1) : pools.slice(0, 3)).map((p) => meter(p.name, p.total ? (p.used / p.total) * 100 : null, pct(p.total ? (p.used / p.total) * 100 : null))).join('')}${testing ? meter(t('Test {disk}', { disk: testing.name }), testing.percent, pct(testing.percent), '') : more(pools.length - 3)}</ul>`
        : `<span class="m-big small">${esc(txt('#storeLine') || '–')}</span>`;
      tiles.push(tile({ open: 'data-open="storage"', color: PAGE_META.storage.color, icon: PAGE_META.storage.svg, label: t('Storage'),
        pill: s && s.pools ? [txt('#arrayState'), ($('#arrayState').className.split(' ')[1] || '')] : null, pillBelow: true, body }));
    }
    // VMs: each VM with its state, and CPU and RAM of the ones that run.
    if (!hidden.has('vms')) {
      const vms = S.vms || [], on = vms.filter((v) => vmKind(v.state) === 'on').length;
      const dot = (v) => ({ on: 'ok', paused: 'warn', bad: 'bad' })[vmKind(v.state)] || '';
      const sorted = [...vms].sort((a, b) => (vmKind(a.state) === 'on' ? 0 : 1) - (vmKind(b.state) === 'on' ? 0 : 1));
      const body = vms.length ? `<ul class="m-lines">${sorted.slice(0, 4).map((v) => row(dot(v), v.name, vmKind(v.state) === 'on' ? (v.cpu != null ? nf0.format(v.cpu) + '% · ' : '') + bytes(v.memUsed || v.memory) : vmStateText(v.state))).join('')}${more(vms.length - 4)}</ul>`
        : `<span class="m-big small">${esc(t('No VMs yet'))}</span>`;
      tiles.push(tile({ open: 'data-open="vms"', color: PAGE_META.vms.color, icon: PAGE_META.vms.svg, label: t('VMs'),
        pill: vms.length ? [t('{n} of {total}', { n: on, total: vms.length }), on ? 'ok' : ''] : null, body }));
    }
    // Shared folders: each folder with who is connected.
    if (!hidden.has('shares')) {
      const d = S.shares;
      const c = (d && d.connections) || { total: 0, perShare: {} };
      const body = d && d.shares && d.shares.length ? `<ul class="m-lines">${d.shares.slice(0, 4).map((sh) => row(c.perShare[sh.name] ? 'ok' : '', sh.name, c.perShare[sh.name] ? t('{n} connected', { n: c.perShare[sh.name] }) : '')).join('')}${more(d.shares.length - 4)}</ul>`
        : `<span class="m-big small">${esc(d ? t('No shared folders yet') : t('Loading…'))}</span>`;
      tiles.push(tile({ open: 'data-open="shares"', color: PAGE_META.shares.color, icon: PAGE_META.shares.svg, label: t('Shared folders'),
        body, foot: d && d.installed ? txt('#shareConn') : '' }));
    }
    // Backups: each task with how it went.
    if (!hidden.has('backup')) {
      const d = S.backup, jobs = (d && d.jobs) || [];
      const st = (j) => (j.running ? 'warn' : !j.lastRun ? '' : j.lastRun.state === 'ok' ? 'ok' : 'bad');
      const when = (j) => (j.running ? (j.running.percent != null ? Math.floor(j.running.percent) + '%' : t('in progress')) : j.lastRun ? ago(j.lastRun.ended) : t('not done yet'));
      const body = jobs.length ? `<ul class="m-lines">${jobs.slice(0, 4).map((j) => row(st(j), j.name, when(j))).join('')}${more(jobs.length - 4)}</ul>`
        : `<span class="m-big small">${esc(t('No backups yet'))}</span>`;
      tiles.push(tile({ open: 'data-open="backup"', color: PAGE_META.backup.color, icon: PAGE_META.backup.svg, label: t('Backups'),
        pill: txt('#bkState') ? [txt('#bkState'), ($('#bkState').className.split(' ')[1] || '')] : null, body,
        foot: d && d.devices ? t(d.devices === 1 ? '{n} device' : '{n} devices', { n: d.devices }) : '' }));
    }
    // AI: the models (loaded first) and the graphics card's memory.
    if (!hidden.has('ai') && !(S.ai && S.ai.enabled === false)) {
      const ai = S.ai, models = ((ai && ai.models) || []).slice().sort((a, b) => Number(b.loaded) - Number(a.loaded));
      const g = ai && ai.gpu && ai.gpu[0];
      const body = models.length ? `<ul class="m-lines">${models.slice(0, 3).map((m) => row(m.loaded ? 'ok' : '', m.name, m.loaded ? t('Ready') : '')).join('')}${more(models.length - 3)}${g && g.memTotal ? meter('VRAM', (g.memUsed / g.memTotal) * 100, bytes(g.memUsed)) : ''}</ul>`
        : `<span class="m-big small">${esc(txt('#aiLine') || '–')}</span>`;
      tiles.push(tile({ open: 'data-open="ai"', color: '#7a5bc4', icon: M_ICONS.ai, label: 'AI', pill: txt('#aiState') ? [txt('#aiState'), ($('#aiState').className.split(' ')[1] || '')] : null, body }));
    }
    // UPS: charge, time left, load.
    const u = o.ups;
    if (u) {
      const state = u.lowBattery ? ['Battery almost empty', 'bad'] : u.onBattery ? ['On battery', 'warn'] : ['On mains power', 'ok'];
      tiles.push(tile({ open: 'data-m-ups', color: u.lowBattery ? '#c0392b' : u.onBattery ? '#d4881c' : '#2f8f5b', icon: M_ICONS.ups, label: 'UPS', pill: [t(state[0]), state[1]], pillBelow: true,
        body: `<span class="m-big">${u.charge != null ? esc(nf0.format(u.charge) + '%') : '–'}</span><ul class="m-lines">${u.charge != null ? meter(t('Battery'), u.charge, '', u.charge <= 20 ? 'bad' : u.charge <= 50 ? 'warn' : '') : ''}${u.runtime != null ? row('', t('Time left'), upsTime(u.runtime)) : ''}${u.load != null ? row('', t('UPS load'), nf0.format(u.load) + '%' + (upsWatts(u) ? ' · ' + upsWatts(u) : '')) : ''}</ul>` }));
    }
    box.innerHTML = `
      <div class="m-hero"><span class="m-greet">${esc(txt('#greeting'))}</span><span class="m-time">${esc(txt('#clock'))}</span><span class="m-date">${esc(txt('#date'))}</span></div>
      <div class="m-grid">${tiles.join('')}</div>`;
  }
  mqPhone.addEventListener('change', renderMobileHome);
  $('#mHome').addEventListener('click', (e) => {
    if (e.target.closest('[data-m-apps]')) { location.hash = 'apps'; return; }
    if (e.target.closest('[data-m-ups]')) goSettings('settings/ups');
  });
  document.addEventListener('click', (e) => { if (e.target.closest('[data-m-back]')) location.hash = ''; });

  /* --- home screen: order and folders (like on an iPad) */
  const appByName = (n) => S.apps.find((a) => a.name === n);
  // The saved layout, without apps that are gone and with new apps at the end.
  // Widgets in items sit between the apps; the rest stay in the left column.
  function homeItems() {
    const names = new Set(S.apps.map((a) => a.name)), placed = new Set(), placedW = new Set(), placedVm = new Set(), placedP = new Set(), placedS = new Set(), marks = new Set(), out = [];
    const hidden = new Set(((S.layout && S.layout.widgets) || {}).hidden || []);
    const vmNames = new Set((S.vms || []).map((v) => v.name));
    for (const it of (S.layout && S.layout.items) || []) {
      if (typeof it === 'string') { if (names.has(it) && !placed.has(it)) { out.push(it); placed.add(it); } continue; }
      if (it && it.widget) {
        if (!WIDGET_IDS.includes(it.widget) || placedW.has(it.widget) || hidden.has(it.widget)) continue;
        placedW.add(it.widget);
        const [w, h] = clampWidgetSize(it.widget, it.w, it.h);
        out.push({ widget: it.widget, w, h });
        continue;
      }
      if (it && it.vm) {
        if (vmNames.has(it.vm) && !placedVm.has(it.vm)) { placedVm.add(it.vm); out.push({ vm: it.vm }); }
        continue;
      }
      if (it && it.page) continue; // the system pages are in the menu bar in the header (#sysBar)
      if (it && it.shortcut) {
        if (shortcutById(it.shortcut) && !placedS.has(it.shortcut)) { placedS.add(it.shortcut); out.push({ shortcut: it.shortcut }); }
        continue;
      }
      if (it && it.heading) { if (!marks.has('h:' + it.heading)) { marks.add('h:' + it.heading); out.push({ heading: it.heading, name: it.name || '' }); } continue; }
      if (it && it.spacer) { if (!marks.has('g:' + it.spacer)) { marks.add('g:' + it.spacer); out.push({ spacer: it.spacer }); } continue; }
      if (!it || !it.apps) continue;
      const apps = [];
      for (const n of it.apps) {
        if (typeof n === 'string' && names.has(n) && !placed.has(n)) { placed.add(n); apps.push(n); }
      }
      if (apps.length > 1) out.push({ ...it, apps }); else if (apps.length === 1) out.push(apps[0]);
    }
    S.apps.forEach((a) => { if (!placed.has(a.name)) out.push(a.name); });
    (S.shortcuts || []).forEach((s) => { if (!placedS.has(s.id)) out.push({ shortcut: s.id }); });
    return out;
  }
  // Folder names that are interface text ("System") are translated; a name you typed stays as it is.
  const folderLabel = (name) => t(name || 'Folder');
  // Folders with one app become a plain app again; empty folders disappear. Widgets and VMs stay.
  // Empty spots right before a heading or at the end leave nothing behind them (like trimSpacers in lib/layout.js).
  function trimSpacers(items) {
    const out = [];
    let tail = true;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it && it.spacer) { if (!tail) out.push(it); continue; }
      tail = !!(it && it.heading);
      out.push(it);
    }
    return out.reverse();
  }
  const tidy = (items) => trimSpacers(tidyItems(items));
  const tidyItems = (items) => items.flatMap((it) => {
    if (typeof it === 'string') return [it];
    if (it && it.heading) return [{ heading: it.heading, name: it.name || '' }];
    if (it && it.spacer) return [{ spacer: it.spacer }];
    if (it && it.widget) { const [w, h] = clampWidgetSize(it.widget, it.w, it.h); return [{ widget: it.widget, w, h }]; }
    if (it && it.vm) return [{ vm: it.vm }];
    if (it && it.page && PAGE_IDS.includes(it.page)) return [{ page: it.page }];
    if (it && it.shortcut && shortcutById(it.shortcut)) return [{ shortcut: it.shortcut }];
    if (it && it.apps) {
      const seen = new Set(), apps = [];
      for (const n of it.apps) {
        if (n && n.page && PAGE_IDS.includes(n.page) && !seen.has('p:' + n.page)) { seen.add('p:' + n.page); apps.push({ page: n.page }); }
        else if (typeof n === 'string' && !seen.has(n)) { seen.add(n); apps.push(n); }
      }
      if (apps.length > 1 && it.folder) return [{ folder: it.folder, name: it.name, apps }];
      return apps;
    }
    return [];
  });
  let layoutTimer = null;
  function columnIds() {
    return [...widgetBox.children]
      .filter((el) => el.classList.contains('widget-slot') && !el.hidden && !el.classList.contains('is-hidden'))
      .map((el) => el.dataset.widget).filter(Boolean);
  }
  function mergedColumnOrder() {
    const col = columnIds(), prev = ((S.layout && S.layout.widgets) || {}).order || [];
    return [...col, ...prev.filter((id) => !col.includes(id))];
  }
  function setLayout(items, order) {
    const w = (S.layout && S.layout.widgets) || { order: [], hidden: [] };
    S.layout = { ...S.layout, items: tidy(items), widgets: { order: order || w.order, hidden: w.hidden } };
    if (S.folder && !S.layout.items.some((it) => it.folder === S.folder)) closeFolder();
    renderApps();
    postLayout();
  }
  function postLayout() {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => api.post('/api/layout', S.layout).catch((e) => toast(t('Saving the layout failed: {error}', { error: e.message }), true)), 300);
  }
  async function loadLayout() {
    try {
      const [lay, cuts] = await Promise.all([api.get('/api/layout'), api.get('/api/shortcuts').catch(() => [])]);
      S.layout = lay;
      S.shortcuts = Array.isArray(cuts) ? cuts : [];
    } catch (e) { S.layout = { items: [] }; S.shortcuts = []; }
    renderApps(); applyWidgets();
  }
  function readDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(new Error(t('This file could not be read.')));
      r.readAsDataURL(file);
    });
  }
  function shortcutWindow(id) {
    const s = id ? shortcutById(id) : null;
    if (id && !s) return;
    const preview = s && s.icon
      ? `<span class="app-icon" data-letter="${esc((s.name || '?').charAt(0).toUpperCase())}" data-color="${colorFor(s.name)}"><img src="${esc(s.icon)}" alt=""></span>`
      : '';
    openWindow(s ? t('Edit shortcut') : t('New shortcut'), `
      <form class="form" id="cutForm">
        <div class="store-head">${preview}</div>
        <label class="fld"><span>${t('Name')}</span><input class="field" name="name" required maxlength="40" value="${s ? esc(s.name) : ''}"></label>
        <label class="fld"><span>${t('Address')} ${hint(t('Opens in a new tab.'))}</span><input class="field" name="url" required placeholder="https://" value="${s ? esc(s.url) : ''}" spellcheck="false" autocomplete="off">
          </label>
        <label class="fld"><span>${t('Icon')} ${hint(t('Upload an image, or leave this empty to use the site\'s icon.'))}</span><input class="field" name="file" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/x-icon,.ico">
          </label>
        <label class="check"><input type="checkbox" name="fetchIcon"${s && s.icon ? '' : ' checked'}> ${t('Use the site\'s icon')}</label>
        <p class="form-error" role="alert"></p>
        <div class="btn-row">
          <button class="btn primary" type="submit">${t('Save')}</button>
          ${s ? `<button class="btn danger" type="button" data-cut-del>${t('Remove')}</button>` : ''}
          <button class="btn" type="button" data-close>${t('Cancel')}</button>
        </div>
      </form>`);
    const form = $('#cutForm');
    const err = $('.form-error', form);
    let previewUrl = '', lookedUp = '', lookedIcon = '', lookToken = 0;
    onWinClose = () => { lookToken++; if (previewUrl) URL.revokeObjectURL(previewUrl); };
    async function lookUp() {
      if (form.elements.file.files[0] || !form.elements.fetchIcon.checked) return;
      const url = form.elements.url.value.trim();
      if (!url) return;
      const token = ++lookToken;
      err.textContent = t('Looking up the site\'s icon…');
      try {
        const res = await fetch('/api/shortcuts/fetch-icon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
        const data = await res.json().catch(() => ({}));
        if (token !== lookToken) return;
        if (data.icon) {
          lookedUp = url; lookedIcon = data.icon;
          const head = $('.store-head', form);
          if (head) head.innerHTML = `<span class="app-icon"><img src="${esc(data.icon)}" alt=""></span>`;
          err.textContent = '';
        } else {
          lookedUp = ''; lookedIcon = '';
          err.textContent = t('The site has no icon MajaOS can use. Upload one instead.');
        }
      } catch (e) { if (token === lookToken) err.textContent = ''; }
    }
    form.elements.url.addEventListener('change', lookUp);
    form.elements.fetchIcon.addEventListener('change', () => { if (form.elements.fetchIcon.checked) lookUp(); });
    form.elements.file.addEventListener('change', () => {
      if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = ''; }
      const file = form.elements.file.files[0];
      const head = $('.store-head', form);
      if (!file) { if (head && !s) head.innerHTML = ''; return; }
      form.elements.fetchIcon.checked = false;
      previewUrl = URL.createObjectURL(file);
      if (head) head.innerHTML = `<span class="app-icon"><img src="${esc(previewUrl)}" alt=""></span>`;
    });
    if (s) {
      const del = $('[data-cut-del]', form);
      del.addEventListener('click', async () => {
        if (!(await ask(t('Remove {name}?', { name: s.name }), t('Remove')))) return;
        del.disabled = true;
        try {
          await api.del('/api/shortcuts/' + encodeURIComponent(s.id));
          S.shortcuts = (S.shortcuts || []).filter((x) => x.id !== s.id);
          setLayout(homeItems());
          win.close();
        } catch (e) { err.textContent = e.message; del.disabled = false; }
      });
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      const file = form.elements.file.files[0];
      if (file && file.size > 512 * 1024) { err.textContent = t('The icon is too big. Use an image under 512 KB.'); return; }
      const body = { name: form.elements.name.value, url: form.elements.url.value };
      try { if (file) body.icon = await readDataUrl(file); } catch (ex) { err.textContent = ex.message; return; }
      if (!body.icon && lookedIcon && lookedUp === body.url.trim()) body.icon = lookedIcon;
      if (!body.icon) body.fetchIcon = form.elements.fetchIcon.checked;
      if (body.fetchIcon) err.textContent = t('Looking up the site\'s icon…');
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        const r = await api.post(s ? '/api/shortcuts/' + encodeURIComponent(s.id) : '/api/shortcuts', body);
        try { S.shortcuts = await api.get('/api/shortcuts'); } catch (ex) { /* the tile still shows after the next refresh */ }
        setLayout(homeItems());
        if (body.fetchIcon && r.iconFetched === false) toast(t('The site has no icon MajaOS can use. Upload one instead.'), true);
        else toast(t('Saved.'));
        win.close();
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
  }
  const newFolderId = () => 'f' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  const newHeadingId = () => 'h' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  let spacerSeq = 0;
  const newSpacerId = () => 'g' + Date.now().toString(36) + (spacerSeq++ % 1296).toString(36);
  const memberKey = (n) => (typeof n === 'string' ? n : n && n.page ? 'p:' + n.page : '');
  const memberFromKey = (key) => (String(key).startsWith('p:') ? { page: String(key).slice(2) } : key);
  const folderOf = (name) => ((S.layout && S.layout.items) || []).find((it) => it && it.apps && it.apps.includes(name)) || null;
  // Take an app or a built-in page out of the layout (home or out of a folder). Returns the new list.
  function without(items, key) {
    return items.filter((it) => itemKey(it) !== key).map((it) => (!it || typeof it === 'string' || !it.apps ? it : { ...it, apps: it.apps.filter((n) => memberKey(n) !== key) }));
  }
  function moveToFolder(key, folderId, folderName) {
    let items = without(homeItems(), key);
    const member = memberFromKey(key);
    if (folderId) items = items.map((it) => (it.folder === folderId ? { ...it, apps: [...it.apps, member] } : it));
    else items.push({ folder: newFolderId(), name: folderName || t('New folder'), apps: [member] });
    setLayout(items);
  }
  function takeOutOfFolder(key) {
    const items = homeItems(), at = items.findIndex((it) => it && it.apps && it.apps.some((n) => memberKey(n) === key));
    if (at < 0) return;
    const next = without(items, key);
    next.splice(at + 1, 0, memberFromKey(key)); // right after the folder
    setLayout(next);
  }

  // While a widget is held, the home screen becomes a cell grid so it can be dropped among the apps.
  function setPlacing(on) {
    const flat = !!S.search.trim() || S.filter !== 'all' || sorted() || S.view === 'list';
    S.placing = !!on && !flat;
    // The browser's scroll anchoring would scroll the page along when the empty rows are added under the apps.
    document.documentElement.classList.toggle('no-anchor', S.placing);
    const grid = $('#appGrid');
    const mixed = !flat;
    grid.classList.toggle('home-mix', mixed);
    grid.classList.toggle('placing', S.placing && mixed);
    // The number of columns stays as it is while dragging: the empty cells make the page longer, a scrollbar can
    // appear and make the grid narrower, and new columns would move every tile (and the page) at once.
    if (mixed && !grid.style.getPropertyValue('--home-cols')) grid.style.setProperty('--home-cols', String(homeCols()));
    fillHomePads();
  }
  $('#shortcutBtn').addEventListener('click', () => shortcutWindow());

  /* open a folder: a panel above the home screen */
  const folderPanel = $('#folderPanel'), folderOverlay = $('#folderOverlay');
  function openFolder(id) {
    // The panel zooms open from the folder tile.
    const tile = $(`#appGrid [data-item="f:${CSS.escape(id)}"] .app-icon`);
    if (tile) { const r = tile.getBoundingClientRect(); folderPanel.style.setProperty('--from-x', (r.left + r.width / 2 - innerWidth / 2) + 'px'); folderPanel.style.setProperty('--from-y', (r.top + r.height / 2 - innerHeight / 2) + 'px'); }
    S.folder = id; folderPanel.hidden = false; folderOverlay.hidden = false;
    renderFolder();
    const first = $('#folderGrid .app-open', folderPanel); if (first) first.focus();
  }
  function closeFolder() {
    if (!S.folder) return;
    const id = S.folder; S.folder = null; folderPanel.hidden = true; folderOverlay.hidden = true;
    const tile = $(`#appGrid [data-item="f:${CSS.escape(id)}"] .app-open`); if (tile) tile.focus();
  }
  function renderFolder() {
    const f = homeItems().find((it) => it.folder === S.folder);
    if (!f) { closeFolder(); return; }
    const name = $('#folderName');
    if (document.activeElement !== name) name.value = folderLabel(f.name);
    const tileFor = (n) => (n && n.page ? pageTile(n.page) : (appByName(n) ? appTile(appByName(n)) : ''));
    $('#folderGrid').innerHTML = f.apps.map(tileFor).filter(Boolean).join('');
    renderFolderHint();
  }
  function renderFolderHint() {
    $('#folderHint').textContent = t('Drag an app outside to take it out of the folder. Click the name to rename it.');
  }
  $('#folderClose').addEventListener('click', closeFolder);
  folderOverlay.addEventListener('click', () => { if (!drag) closeFolder(); });
  $('#folderName').addEventListener('change', (e) => {
    const name = e.target.value.trim().slice(0, 40) || t('Folder');
    setLayout(homeItems().map((it) => (it.folder === S.folder ? { ...it, name } : it)));
  });
  $('#folderName').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('#folderUngroup').addEventListener('click', () => {
    const items = homeItems(), at = items.findIndex((it) => it.folder === S.folder);
    if (at < 0) return;
    items.splice(at, 1, ...items[at].apps); // the apps take the place of the folder
    closeFolder(); setLayout(items);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.folder && menu.hidden) closeFolder(); });

  /* dragging (mouse and touch), like on an iPad: the other apps move aside; holding above an app for a moment makes a folder */
  let drag = null;
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // FLIP: after a change in the grid the tiles slide smoothly from their old to their new place.
  function flip(grid, change) {
    const before = new Map([...grid.children].map((el) => [el, el.getBoundingClientRect()]));
    change();
    if (calm()) return;
    for (const el of grid.children) {
      const b = before.get(el); if (!b || (drag && el === drag.el)) continue;
      const a = el.getBoundingClientRect(), dx = b.left - a.left, dy = b.top - a.top;
      if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
  }
  // Briefly bounce (put in a folder) or appear (new folder).
  function bump(item, cls = 'bump') {
    const icon = $(`#appGrid [data-item="${CSS.escape(item)}"] .app-icon`); if (!icon || calm()) return;
    icon.classList.add(cls); icon.addEventListener('animationend', () => icon.classList.remove(cls), { once: true });
  }
  // Where is the pointer? Middle of an app = folder (only for an app on the home screen), elsewhere on a tile = move.
  function tileTarget(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    if (S.folder && drag.ctx === 'folder' && !folderPanel.contains(el)) return { out: true };
    const overCol = !!(el.id === 'widgets' || el.closest('#widgets'));
    if (drag.item.startsWith('w:') && overCol) {
      const col = el.closest('#widgets > .widget-slot');
      if (col && col !== drag.el) return { tile: col, mode: 'col' };
      return drag.el.parentNode === $('#appGrid') ? { mode: 'dock' } : { mode: 'hold' };
    }
    const tile = el.closest('#appGrid [data-item], #folderGrid [data-item]');
    if (tile === drag.el) return { mode: 'hold' };
    if (tile) {
      if ((tile.closest('#folderGrid') ? 'folder' : 'home') !== drag.ctx) return null;
      // Widgets, VM tiles and shortcuts stay on their own. Apps and built-in pages can start or join a folder.
      const fixed = (k) => /^(w:|vm:|s:|h:|g:)/.test(k);
      if (tile.classList.contains('home-spacer')) return cellTarget(x, y);
      const canGroup = (k) => k && !fixed(k) && !k.startsWith('f:');
      const icon = tile.querySelector('.app-icon');
      const r = (icon || tile).getBoundingClientRect();
      const inner = icon && x > r.left + r.width * 0.2 && x < r.right - r.width * 0.2 && y > r.top + r.height * 0.2 && y < r.bottom - r.height * 0.2;
      if (inner && drag.ctx === 'home' && canGroup(drag.item) && (tile.dataset.item.startsWith('f:') || canGroup(tile.dataset.item))) return { tile, mode: 'merge' };
      return { tile, mode: 'move' };
    }
    if (drag.ctx !== 'home') return null;
    const gr = $('#appGrid').getBoundingClientRect();
    if (x < gr.left || x > gr.right || y < gr.top || y > gr.bottom) return null;
    return cellTarget(x, y);
  }
  // An empty spot of the home grid (also the empty cells after the last apps while dragging): the cell under the pointer.
  function cellAt(x, y) {
    const { grid, cols, gapX, gapY, cellW, cellH } = gridMetrics();
    const gr = grid.getBoundingClientRect(), ux = cellW + gapX, uy = cellH + gapY;
    const pos = (el) => {
      const r = el.getBoundingClientRect();
      return { c: Math.round((r.left - gr.left) / ux), r: Math.round((r.top - gr.top) / uy), w: Math.max(1, Math.round((r.width + gapX) / ux)), h: Math.max(1, Math.round((r.height + gapY) / uy)) };
    };
    const tc = Math.max(0, Math.min(cols - 1, Math.floor((x - gr.left) / ux))), tr = Math.max(0, Math.floor((y - gr.top) / uy));
    // Covers the cell, or lies before it in reading order (the grid fills row by row).
    const covers = (p) => p.r <= tr && tr < p.r + p.h && p.c <= tc && tc < p.c + p.w;
    const before = (p) => p.r + p.h - 1 < tr || (p.r <= tr && p.c + p.w - 1 < tc);
    return { grid, tc, tr, pos, covers, before };
  }
  function cellTarget(x, y) {
    const { tc, tr } = cellAt(x, y);
    return { mode: 'cell', key: `cell:${tc}:${tr}` };
  }
  // Put the dragged tile on the empty cell under the pointer: empty spots fill the cells before it. An app leaves an
  // empty spot where it was, so the rest stays where it is. Everything is undone again (clearTemp) when the pointer
  // goes elsewhere; only the drop keeps it.
  function clearTemp() {
    if (!drag) return;
    (drag.temp || []).forEach((s) => s.remove()); drag.temp = [];
    if (drag.swallow) { drag.swallow.mark.replaceWith(drag.swallow.el); drag.swallow = null; }
    if (drag.mark) { drag.mark.before(drag.el); drag.mark.remove(); drag.mark = null; }
  }
  function tempSpacer() {
    const s = htmlNode(spacerTile({ spacer: newSpacerId() }));
    (drag.temp = drag.temp || []).push(s);
    return s;
  }
  function placeAtCell(x, y) {
    const grid = $('#appGrid');
    flip(grid, () => {
      clearTemp();
      const { pos, covers, before } = cellAt(x, y);
      const kids = [...grid.children].filter((el) => el.dataset.item && el !== drag.el);
      if (drag.el.parentNode === grid && covers(pos(drag.el))) return; // already there
      const hit = kids.find((k) => covers(pos(k)));
      const heading = drag.item.startsWith('h:'), widget = drag.item.startsWith('w:');
      if (hit && !hit.classList.contains('home-spacer')) return; // a tile, not an empty cell
      // Where it was: an empty spot (only for a tile of one cell that has something after it).
      if (drag.el.parentNode === grid) {
        drag.mark = document.createComment('');
        drag.el.before(drag.mark);
        if (!heading && !widget && kids.some((k) => drag.mark.compareDocumentPosition(k) & Node.DOCUMENT_POSITION_FOLLOWING)) drag.mark.before(tempSpacer());
      }
      if (hit && !widget && !heading) {
        // An empty spot under the pointer: the tile takes its place.
        const mark = document.createComment('');
        hit.replaceWith(mark); mark.before(drag.el);
        drag.swallow = { el: hit, mark };
        drag.moved = true;
        return;
      }
      let anchor = null;
      for (const k of kids) if (k.isConnected && before(pos(k))) anchor = k;
      if (widget && drag.el.parentNode !== grid) widgetToGrid(); // from the column: its size on the grid
      if (anchor) anchor.after(drag.el);
      else grid.insertBefore(drag.el, [...grid.children].find((el) => el.dataset.item && el !== drag.el) || grid.firstChild);
      drag.moved = true;
      if (heading) return; // a heading always takes a row of its own
      for (let i = 0; i < 400; i++) {
        const p = pos(drag.el);
        if (covers(p) || !before(p)) break;
        const s = tempSpacer(); drag.el.before(s);
        const q = pos(drag.el);
        if (q.r === p.r && q.c === p.c) { s.remove(); drag.temp.pop(); break; } // no progress (it doesn't fit there)
        if (!covers(q) && !before(q)) { s.remove(); drag.temp.pop(); break; } // went past it
      }
    });
  }
  function setMerge(tile) {
    if (drag.merge) drag.merge.classList.remove('merge');
    drag.merge = tile || null;
    if (tile) tile.classList.add('merge');
  }
  function dropRef(tile, x, y) {
    if (!tile || tile.classList.contains('home-pad')) return tile;
    const r = tile.getBoundingClientRect();
    // A heading: above its middle = the end of the section before, below = the start of its own.
    if (tile.classList.contains('home-heading')) return y > r.top + r.height / 2 ? tile.nextSibling : tile;
    const after = y > r.top + r.height * 0.55 || (y >= r.top && x > r.left + r.width * 0.55);
    return after ? tile.nextSibling : tile;
  }
  function putDragBefore(parent, ref) {
    if (ref === drag.el || drag.el.nextSibling === ref) return false;
    flip(parent, () => parent.insertBefore(drag.el, ref || null));
    drag.moved = true;
    return true;
  }
  // The place of the app you are dragging (half transparent) moves to the app you hover over; the rest moves along.
  // A widget from the column gets its size on the grid (and the ghost too).
  function widgetToGrid() {
    const id = drag.el.dataset.widget;
    const [w, h] = WIDGET_DEFAULT[id] || [2, 2];
    applyWidgetChrome(drag.el, w, h);
    if (drag.ghost) {
      const { cellW, cellH, gapX, gapY } = gridMetrics();
      drag.ghost.style.width = Math.max(0, w * cellW + (w - 1) * gapX) + 'px';
      drag.ghost.style.height = Math.max(0, h * cellH + (h - 1) * gapY) + 'px';
      drag.ghost.dataset.w = String(w); drag.ghost.dataset.h = String(h);
    }
  }
  function movePlaceholder(tile, x, y) {
    clearTemp();
    if (!tile || !tile.isConnected) return;
    if (tile.parentNode === widgetBox) {
      if (drag.el.parentNode !== widgetBox) stripWidgetChrome(drag.el);
      putDragBefore(widgetBox, dropRef(tile, x, y));
      return;
    }
    const grid = $('#appGrid');
    if (!grid.contains(tile) && tile !== grid) return;
    if (drag.el.parentNode !== grid) widgetToGrid();
    putDragBefore(grid, dropRef(tile, x, y));
  }
  // Only react when you hold still: whoever just slides over it (on the way to the middle of an app) moves nothing.
  function hover(tg, x, y) {
    const key = !tg ? '' : tg.out ? 'out' : tg.mode === 'dock' ? 'dock' : tg.mode === 'hold' ? 'hold'
      : (tg.key || (tg.tile && tg.tile.dataset.item) || 'x') + ':' + tg.mode;
    const still = drag.restX != null && Math.hypot(x - drag.restX, y - drag.restY) < 8;
    if (key === drag.hoverKey && still) return;
    drag.restX = x; drag.restY = y;
    if (key !== drag.hoverKey && drag.merge) setMerge(null);
    drag.hoverKey = key; drag.out = key === 'out';
    clearTimeout(drag.timer);
    folderOverlay.classList.toggle('drop-out', drag.out);
    if (!tg || tg.out || tg.mode === 'hold') return;
    if (tg.mode === 'dock') {
      setMerge(null);
      drag.timer = setTimeout(() => {
        if (!drag || drag.el.parentNode !== $('#appGrid')) return;
        clearTemp();
        stripWidgetChrome(drag.el);
        widgetBox.appendChild(drag.el);
        drag.moved = true;
      }, 280);
      return;
    }
    if (tg.mode === 'col') {
      setMerge(null);
      drag.timer = setTimeout(() => movePlaceholder(tg.tile, x, y), 160);
      return;
    }
    if (tg.mode === 'merge') { if (drag.merge !== tg.tile) drag.timer = setTimeout(() => setMerge(tg.tile), 280); return; }
    setMerge(null);
    if (tg.mode === 'cell') { drag.timer = setTimeout(() => { if (drag) placeAtCell(x, y); }, 160); return; }
    const grid = $('#appGrid');
    const first = drag.el.parentNode !== grid;
    if (first) movePlaceholder(tg.tile, x, y);
    else drag.timer = setTimeout(() => movePlaceholder(tg.tile, x, y), 180);
  }
  function onDragStart(e) {
    if (e.button > 0 || drag || S.view === 'list') return;
    const tile = e.target.closest('#appGrid [data-item], #folderGrid [data-item], #widgets [data-item]');
    if (!tile || tile.classList.contains('home-spacer') || e.target.closest('.app-more, .widget-frame, .widget-handle, [data-wact], input, textarea, select')) return;
    const inFolder = !!tile.closest('#folderGrid');
    if (!inFolder && (S.search.trim() || S.filter !== 'all' || sorted())) return;
    // A click that does not move still opens the app. The drag starts after a small movement.
    drag = { item: tile.dataset.item, ctx: inFolder ? 'folder' : 'home', el: tile, x0: e.clientX, y0: e.clientY, pointerId: e.pointerId, started: false, hoverKey: '', moved: false, fromCol: tile.parentNode === widgetBox };
    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
    document.addEventListener('pointercancel', onDragEnd);
  }
  function onDragMove(e) {
    if (!drag || drag.ending) return;
    if (!drag.started) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
      drag.started = true;
      const grab = drag.el.classList.contains('widget-slot')
        ? (drag.el.querySelector('.widget') || drag.el)
        : drag.el.querySelector('.app-icon') || drag.el;
      const r = grab.getBoundingClientRect();
      drag.dx = drag.x0 - r.left; drag.dy = drag.y0 - r.top; // where you grabbed the icon
      drag.ghost = grab.cloneNode(true); drag.ghost.classList.add('drag-ghost');
      if (drag.el.classList.contains('widget-slot')) {
        drag.ghost.classList.add('home-widget');
        drag.ghost.dataset.w = drag.el.dataset.w;
        drag.ghost.dataset.h = drag.el.dataset.h;
      }
      drag.ghost.style.width = r.width + 'px'; drag.ghost.style.height = r.height + 'px';
      document.body.appendChild(drag.ghost);
      drag.el.classList.add('dragging');
      if (drag.ctx === 'home') setPlacing(true); // the empty cells after the last apps show
    }
    e.preventDefault();
    drag.ghost.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px) scale(1.1)`;
    hover(tileTarget(e.clientX, e.clientY), e.clientX, e.clientY);
  }
  let suppressClick = false;
  const ignoreNextClick = () => { suppressClick = true; setTimeout(() => { suppressClick = false; }, 500); };
  function onDragEnd() {
    ['pointermove', 'pointerup', 'pointercancel'].forEach((t2) => document.removeEventListener(t2, t2 === 'pointermove' ? onDragMove : onDragEnd));
    const d = drag;
    if (!d || d.ending) return;
    clearTimeout(d.timer);
    if (!d.started) { drag = null; return; }
    d.ending = true;
    if (d.mark) { d.mark.remove(); d.mark = null; }
    if (d.swallow) { d.swallow.mark.remove(); d.swallow = null; }
    ignoreNextClick(); // the click after releasing must open nothing
    folderOverlay.classList.remove('drop-out');
    // The icon flies to its place (or shrinks into the folder); only then save the layout.
    const land = (rect, into, then) => {
      const done = () => { d.ghost.remove(); d.el.classList.remove('dragging'); drag = null; then(); setPlacing(false); fitHomeCols(); };
      if (calm() || !rect) { done(); return; }
      const to = `translate(${rect.left}px, ${rect.top}px) scale(${into ? 0.3 : 1})`;
      const a = d.ghost.animate([{ transform: d.ghost.style.transform, opacity: 1 }, { transform: to, opacity: into ? 0 : 1 }],
        { duration: into ? 240 : 200, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'forwards' });
      a.onfinish = done;
    };
    if (d.merge) {
      const target = d.merge.dataset.item, r = d.merge.querySelector('.app-icon').getBoundingClientRect();
      const center = { left: r.left + r.width * 0.35, top: r.top + r.height * 0.35 };
      land(center, true, () => {
        d.merge.classList.remove('merge');
        if (target.startsWith('f:')) { moveToFolder(d.item, target.slice(2)); bump(target); return; }
        // New folder in the place of the app you dropped on.
        const id = newFolderId();
        setLayout(without(homeItems(), d.item).map((it) => (itemKey(it) === target ? { folder: id, name: t('New folder'), apps: [memberFromKey(target), memberFromKey(d.item)] } : it)));
        bump('f:' + id, 'pop-in');
        setTimeout(() => { openFolder(id); const n = $('#folderName'); n.focus(); n.select(); }, calm() ? 0 : 260);
      });
      return;
    }
    if (d.out) { land(null, false, () => takeOutOfFolder(d.item)); return; }
    const inCol = d.el.parentNode === widgetBox;
    if (d.item.startsWith('w:') && inCol) {
      land(d.el.getBoundingClientRect(), false, () => {
        if (!d.moved) return;
        setLayout(homeItems().filter((it) => itemKey(it) !== d.item), mergedColumnOrder());
      });
      return;
    }
    const landEl = d.el.querySelector('.app-icon') || d.el;
    land(landEl.getBoundingClientRect(), false, () => {
      if (!d.moved && !d.fromCol) return;
      if (!d.el.parentNode || d.el.parentNode.id !== 'appGrid') return;
      // The order as it is in the grid now.
      const order = [...d.el.parentNode.children].map((x) => x.dataset.item).filter(Boolean);
      if (d.ctx === 'folder') setLayout(homeItems().map((it) => (it.folder === S.folder ? { ...it, apps: order.map(memberFromKey) } : it)));
      else {
        const by = new Map(homeItems().map((it) => [itemKey(it), it]));
        for (const k of order) if (k.startsWith('g:') && !by.has(k)) by.set(k, { spacer: k.slice(2) }); // new empty spots
        if (d.item.startsWith('w:') && !by.has(d.item)) {
          const id = d.item.slice(2);
          const [w, h] = clampWidgetSize(id, Number(d.el.dataset.w), Number(d.el.dataset.h));
          by.set(d.item, { widget: id, w, h });
        }
        setLayout(order.map((k) => by.get(k)).filter(Boolean), mergedColumnOrder());
      }
    });
  }
  /* --- dragging in the list view: rows move up and down, into and out of folders, and an app dropped on the middle of
     another app makes a folder (like the grid). A folder's head moves the whole folder. */
  let ldrag = null;
  function onListDragStart(e) {
    if (e.button > 0 || ldrag || drag || S.view !== 'list' || S.search.trim() || S.filter !== 'all' || sorted()) return;
    const el = e.target.closest('#appGrid .app-row[data-item], #appGrid .list-folder-head[data-item]');
    if (!el || e.target.closest('.row-actions, .row-auto, .row-link, .ports-toggle, .lf-more, input, select, textarea')) return;
    ldrag = { el, key: el.dataset.item, x0: e.clientX, y0: e.clientY, started: false, target: null, touch: e.pointerType === 'touch', held: e.pointerType !== 'touch' };
    // On a touch screen a swipe scrolls the page: hold a row for a moment first, then drag it.
    if (ldrag.touch) ldrag.timer = setTimeout(() => { if (ldrag && !ldrag.started) { ldrag.held = true; el.classList.add('list-held'); if (navigator.vibrate) navigator.vibrate(10); } }, 350);
    document.addEventListener('pointermove', onListDragMove);
    document.addEventListener('pointerup', onListDragEnd);
    document.addEventListener('pointercancel', onListDragEnd);
  }
  function listDropTarget(x, y) {
    const d = ldrag, isFolder = d.key.startsWith('f:');
    let el = document.elementFromPoint(x, y);
    el = el && el.closest('#appGrid .app-row[data-item], #appGrid .list-folder-head[data-item], #appGrid .list-heading[data-item]');
    if (!el || el === d.el || (isFolder && d.el.parentNode.contains(el))) return null;
    const r = el.getBoundingClientRect(), f = (y - r.top) / r.height;
    const key = el.dataset.item, folderBox = el.closest('.list-folder'), parent = folderBox && !el.classList.contains('list-folder-head') ? folderBox.dataset.listFolder : null;
    if (el.classList.contains('list-folder-head')) {
      if (isFolder) return { el: folderBox, mode: f < 0.5 ? 'before' : 'after', key, parent: null };
      if (f < 0.25) return { el: folderBox, mode: 'before', key, parent: null };
      if (f > 0.75 && folderBox.classList.contains('folded')) return { el: folderBox, mode: 'after', key, parent: null };
      return { el, mode: 'into', key, parent: null };
    }
    if (isFolder) { // a folder never goes into a folder: before or after the folder the row is in
      const top = folderBox || el;
      return { el: top, mode: f < 0.5 ? 'before' : 'after', key: folderBox ? 'f:' + folderBox.dataset.listFolder : key, parent: null };
    }
    if (el.classList.contains('list-heading')) return { el, mode: f < 0.5 ? 'before' : 'after', key, parent: null };
    if (f > 0.3 && f < 0.7 && !el.classList.contains('shortcut-tile') && !key.startsWith('s:')) return { el, mode: 'merge', key, parent };
    return { el, mode: f <= 0.3 ? 'before' : 'after', key, parent };
  }
  function onListDragMove(e) {
    const d = ldrag; if (!d) return;
    if (!d.started) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
      if (!d.held) { clearTimeout(d.timer); ldrag = null; onListDragEnd(); return; } // a swipe before the hold: let the page scroll
      d.started = true;
      const r = d.el.getBoundingClientRect();
      d.dy = d.y0 - r.top; d.dx = Math.min(d.x0 - r.left, 60);
      const name = d.el.querySelector('.row-name b, .lf-name b');
      const icon = d.el.querySelector('.app-icon, .lf-ico');
      d.ghost = document.createElement('div');
      d.ghost.className = 'list-ghost';
      d.ghost.innerHTML = (icon ? icon.outerHTML : '') + `<b>${esc(name ? name.textContent : '')}</b>`;
      const box = d.el.closest('.list-folder');
      if (box) d.ghost.style.setProperty('--fc', getComputedStyle(box).getPropertyValue('--fc'));
      document.body.appendChild(d.ghost);
      d.line = document.createElement('div'); d.line.className = 'list-drop-line'; d.line.hidden = true;
      document.body.appendChild(d.line);
      (d.key.startsWith('f:') ? d.el.closest('.list-folder') : d.el).classList.add('list-dragging');
      document.body.classList.add('list-drag');
    }
    e.preventDefault();
    d.ghost.style.transform = `translate(${e.clientX - d.dx}px, ${e.clientY - d.dy}px)`;
    const tg = listDropTarget(e.clientX, e.clientY);
    if (d.target && d.target.el !== (tg && tg.el)) d.target.el.classList.remove('list-drop-merge', 'list-drop-into');
    d.target = tg;
    if (!tg) { d.line.hidden = true; return; }
    if (tg.mode === 'merge' || tg.mode === 'into') {
      d.line.hidden = true;
      tg.el.classList.add(tg.mode === 'merge' ? 'list-drop-merge' : 'list-drop-into');
    } else {
      tg.el.classList.remove('list-drop-merge', 'list-drop-into');
      const r = tg.el.getBoundingClientRect();
      Object.assign(d.line.style, { left: r.left + 'px', width: r.width + 'px', top: (tg.mode === 'before' ? r.top : r.bottom) - 1 + 'px' });
      d.line.hidden = false;
    }
    // Scroll along near the top and bottom of the window.
    if (e.clientY < 70) scrollBy(0, -12); else if (e.clientY > innerHeight - 70) scrollBy(0, 12);
  }
  function onListDragEnd() {
    ['pointermove', 'pointerup', 'pointercancel'].forEach((n) => document.removeEventListener(n, n === 'pointermove' ? onListDragMove : onListDragEnd));
    const d = ldrag; ldrag = null;
    if (d) { clearTimeout(d.timer); d.el.classList.remove('list-held'); }
    if (!d || !d.started) return;
    ignoreNextClick();
    d.ghost.remove(); d.line.remove();
    document.body.classList.remove('list-drag');
    $$('#appGrid .list-dragging, #appGrid .list-drop-merge, #appGrid .list-drop-into').forEach((x) => x.classList.remove('list-dragging', 'list-drop-merge', 'list-drop-into'));
    if (d.target) listDrop(d.key, d.target);
  }
  // Put the dragged item where it was dropped, in the layout (homeItems), and save.
  async function listDrop(key, tg) {
    const items = homeItems();
    if (key.startsWith('f:')) {
      const f = items.find((it) => itemKey(it) === key); if (!f) return;
      const rest = items.filter((it) => it !== f);
      const at = rest.findIndex((it) => itemKey(it) === tg.key);
      if (at < 0) return;
      rest.splice(tg.mode === 'before' ? at : at + 1, 0, f);
      setLayout(rest);
      return;
    }
    const member = memberFromKey(key);
    let next = without(items, key);
    if (tg.mode === 'into') {
      next = next.map((it) => (itemKey(it) === tg.key ? { ...it, apps: [...it.apps, member] } : it));
      setLayout(next);
      return;
    }
    if (tg.mode === 'merge') {
      if (tg.parent) { // dropped on an app inside a folder: into that folder, after it
        next = next.map((it) => (it.folder === tg.parent ? { ...it, apps: insertAfter(it.apps, tg.key, member) } : it));
        setLayout(next);
        return;
      }
      const res = await ask(t('A new folder with {a} and {b}. Its name:', { a: labelOfKey(tg.key), b: labelOfKey(key) }), t('Make folder'), null,
        { value: t('New folder'), label: t('Name'), max: 40 });
      if (!res) return;
      const id = newFolderId(), name = String(res.value || '').trim() || t('New folder');
      setLayout(next.map((it) => (itemKey(it) === tg.key ? { folder: id, name, apps: [memberFromKey(tg.key), member] } : it)));
      return;
    }
    if (tg.parent) { // before or after an app inside a folder
      next = next.map((it) => {
        if (it.folder !== tg.parent) return it;
        const apps = it.apps.filter((n) => memberKey(n) !== key);
        const at = apps.findIndex((n) => memberKey(n) === tg.key);
        apps.splice(at < 0 ? apps.length : tg.mode === 'before' ? at : at + 1, 0, member);
        return { ...it, apps };
      });
      setLayout(next);
      return;
    }
    const at = next.findIndex((it) => itemKey(it) === tg.key);
    if (at < 0) return;
    next.splice(tg.mode === 'before' ? at : at + 1, 0, member);
    setLayout(next);
  }
  const insertAfter = (list, key, member) => { const a = list.filter((n) => memberKey(n) !== memberKey(member)); const i = a.findIndex((n) => memberKey(n) === key); a.splice(i < 0 ? a.length : i + 1, 0, member); return a; };
  const labelOfKey = (key) => { const a = appByName(key); if (a) return prettyName(a.name); const sc = String(key).startsWith('s:') && shortcutById(key.slice(2)); return sc ? sc.name : String(key); };
  $('#appGrid').addEventListener('pointerdown', onListDragStart, { passive: false });
  $('#appGrid').addEventListener('pointerdown', onDragStart, { passive: false });
  $('#folderGrid').addEventListener('pointerdown', onDragStart, { passive: false });
  widgetBox.addEventListener('pointerdown', onDragStart, { passive: false });
  widgetBox.addEventListener('dragstart', (e) => e.preventDefault());
  function gridMetrics() {
    const grid = $('#appGrid');
    const cs = getComputedStyle(grid);
    // The columns the grid really has (not what the width would give now).
    const cols = Number(grid.style.getPropertyValue('--home-cols')) || homeCols();
    const gapX = parseFloat(cs.columnGap) || 10;
    const gapY = parseFloat(cs.rowGap) || 12;
    const cellW = (grid.clientWidth - gapX * (cols - 1)) / cols;
    const cellH = parseFloat(cs.getPropertyValue('--home-row')) || 60;
    return { grid, cols, gapX, gapY, cellW, cellH };
  }
  function showSizePreview(slot, w, h) {
    const { grid, gapX, gapY, cellW, cellH } = gridMetrics();
    let el = $('#widgetSizePreview');
    if (!el) {
      el = document.createElement('div');
      el.id = 'widgetSizePreview';
      el.className = 'widget-size-preview';
      el.setAttribute('aria-hidden', 'true');
      grid.appendChild(el);
    }
    const r = slot.getBoundingClientRect(), gr = grid.getBoundingClientRect();
    el.style.left = (r.left - gr.left + grid.scrollLeft) + 'px';
    el.style.top = (r.top - gr.top + grid.scrollTop) + 'px';
    el.style.width = Math.max(0, w * cellW + (w - 1) * gapX) + 'px';
    el.style.height = Math.max(0, h * cellH + (h - 1) * gapY) + 'px';
    el.hidden = false;
  }
  function hideSizePreview() {
    const el = $('#widgetSizePreview'); if (el) el.hidden = true;
  }
  // Resize a widget by dragging a corner. A light box shows the size it will snap to.
  let wresize = null;
  $('#appGrid').addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.widget-handle'); if (!grip || e.button > 0) return;
    e.preventDefault(); e.stopPropagation();
    const slot = grip.closest('.widget-slot');
    const { cellW, cellH } = gridMetrics();
    const dir = grip.dataset.resize || 'se';
    wresize = { slot, id: slot.dataset.widget, dir, x0: e.clientX, y0: e.clientY, w0: Number(slot.dataset.w) || 2, h0: Number(slot.dataset.h) || 2, cellW, cellH, moved: false };
    slot.classList.add('resizing');
    showSizePreview(slot, wresize.w0, wresize.h0);
    try { grip.setPointerCapture(e.pointerId); } catch (err) { /* capture is best-effort */ }
    const move = (ev) => {
      if (!wresize) return;
      if (Math.hypot(ev.clientX - wresize.x0, ev.clientY - wresize.y0) > 6) wresize.moved = true;
      const dx = (ev.clientX - wresize.x0) / wresize.cellW;
      const dy = (ev.clientY - wresize.y0) / wresize.cellH;
      const d = wresize.dir;
      let dw = 0, dh = 0;
      if (d.includes('e')) dw = dx;
      if (d.includes('w')) dw = -dx;
      if (d.includes('s')) dh = dy;
      if (d.includes('n')) dh = -dy;
      const [w, h] = snapWidgetSize(wresize.id, wresize.w0 + Math.round(dw), wresize.h0 + Math.round(dh));
      showSizePreview(wresize.slot, w, h);
      wresize.next = [w, h];
    };
    const up = () => {
      document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
      slot.classList.remove('resizing');
      hideSizePreview();
      const moved = wresize.moved, next = wresize.next, id = slot.dataset.widget;
      wresize = null;
      if (!moved || !next) return;
      ignoreNextClick();
      setLayout(homeItems().map((it) => (it.widget === id ? { ...it, w: next[0], h: next[1] } : it)));
    };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
  }, true);
  // The browser's own dragging (image or link) breaks our dragging with pointercancel: always prevent it.
  ['#appGrid', '#folderGrid'].forEach((sel) => $(sel).addEventListener('dragstart', (e) => e.preventDefault()));
  // After dragging or a long press: ignore the click that follows.
  document.addEventListener('click', (e) => { if (suppressClick) { suppressClick = false; if (e.target.closest('#appGrid, #folderGrid, #widgets')) { e.stopPropagation(); e.preventDefault(); } } }, true);
  $('#folderGrid').addEventListener('contextmenu', (e) => {
    const tg = e.target.closest('[data-app]'); if (!tg) return;
    const a = S.apps.find((x) => x.id === tg.dataset.app); if (!a) return;
    e.preventDefault();
    openAppMenu(a, e.clientX, e.clientY, tg);
  });

  // To folder…: choose an existing folder or make a new one.
  function folderPickWindow(a) {
    const folders = homeItems().filter((it) => it && it.folder);
    const cur = folderOf(a.name);
    openWindow(t('Move {name} to a folder', { name: prettyName(a.name) }), `
      <ul class="rows">${folders.map((f) => `<li><div><div class="row-title">${esc(folderLabel(f.name))}</div><div class="row-sub">${esc(t('{n} apps', { n: f.apps.length }))}</div></div>
        <div class="row-side">${cur && cur.folder === f.folder ? `<span class="muted">${t('already here')}</span>` : `<button class="btn sm" type="button" data-pick="${esc(f.folder)}">${t('Move here')}</button>`}</div></li>`).join('')
        || `<li><span class="muted">${t('No folders yet.')}</span></li>`}</ul>
      <form class="inline-form" id="newFolderForm" style="margin-top:14px">
        <input class="field" name="name" maxlength="40" placeholder="${t('Name of a new folder, e.g. Media')}" aria-label="${t('Name of a new folder')}" autocomplete="off">
        <button class="btn primary" type="submit">${t('New folder')}</button>
      </form>`, (body) => {
      body.addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) { moveToFolder(a.name, b.dataset.pick); win.close(); toast(t('{name} is now in the folder.', { name: prettyName(a.name) })); } });
      $('#newFolderForm', body).addEventListener('submit', (e) => {
        e.preventDefault();
        moveToFolder(a.name, null, e.target.elements.name.value.trim().slice(0, 40)); win.close();
        toast(t('{name} is now in the folder.', { name: prettyName(a.name) }));
      });
    });
  }

  // New folder… (the dashboard's own menu): a name and the apps that go in it. A folder needs at least two apps:
  // one with a single app becomes a plain app again (tidy). Apps already in another folder move.
  function newFolderWindow() {
    const apps = S.apps.slice().sort((x, y) => prettyName(x.name).localeCompare(prettyName(y.name)));
    openWindow(t('New folder'), `
      <form class="form" id="nfForm">
        <label class="fld"><span>${t('Name')}</span><input class="field" name="name" maxlength="40" placeholder="${t('e.g. Media')}" autocomplete="off" required></label>
        <div class="fld"><span>${t('Apps in this folder')} ${hint(t('Choose at least two apps. Later you can drag apps onto the folder or out of it.'))}</span>
        <div class="nf-apps">${apps.map((a) => {
          const f = folderOf(a.name);
          return `<label class="check"><input type="checkbox" name="app" value="${esc(a.name)}">${memberMini(a.name)}<span>${esc(prettyName(a.name))}${f ? ` <span class="muted small">· ${esc(t('in {folder}', { folder: folderLabel(f.name) }))}</span>` : ''}</span></label>`;
        }).join('') || `<p class="muted">${t('No apps yet.')}</p>`}</div></div>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Create folder')}</button></div>
      </form>`, (body) => {
      const form = $('#nfForm', body);
      setTimeout(() => form.elements.name.focus(), 0);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = form.elements.name.value.trim().slice(0, 40);
        const picked = $$('input[name="app"]:checked', form).map((x) => x.value);
        const err = $('.form-error', form);
        if (!name) { err.textContent = t('Give the folder a name.'); return; }
        if (picked.length < 2) { err.textContent = t('Choose at least two apps.'); return; }
        // The folder takes the place of the first chosen app on the home screen.
        let items = homeItems();
        const at = items.findIndex((it) => (typeof it === 'string' && picked.includes(it)) || (it && it.apps && it.apps.some((n) => picked.includes(n))));
        for (const n of picked) items = without(items, n);
        items.splice(at < 0 ? items.length : Math.min(at, items.length), 0, { folder: newFolderId(), name, apps: picked });
        win.close();
        setLayout(items);
        toast(t('Folder {name} created.', { name }));
      });
    });
  }
  // Right-click on an empty spot of the dashboard: a menu of its own (new folder, shortcut, app, view, hidden widgets).
  let deskAt = null; // where the dashboard's menu was opened: {x, y, key} (key = the heading or empty spot under it)
  const DESK_ICON = { heading: 'heading', 'heading-rename': 'rename', 'heading-remove': 'remove', 'spacer-remove': 'remove' };
  function openDeskMenu(x, y, target, opener) {
    const hidden = (((S.layout && S.layout.widgets) || {}).hidden || []).filter((id) => WIDGET_IDS.includes(id) && (id !== 'ai' || !S.ai || S.ai.enabled !== false));
    const key = target ? target.dataset.item : '';
    const head = key.startsWith('h:') ? homeItems().find((it) => it.heading === key.slice(2)) : null;
    deskAt = { x, y, key };
    const own = head ? [['heading-rename', t('Rename heading…')], ['heading-remove', t('Remove heading'), 'danger'], '-']
      : key.startsWith('g:') ? [['spacer-remove', t('Remove empty spot')], '-'] : [];
    const items = [...own,
      ['newfolder', t('New folder…')], ['heading', t('New heading…')], ['shortcut', t('New shortcut…')], ['store', t('Add app…')], '-',
      S.view === 'list' ? ['grid', t('Show as grid')] : ['list', t('Show as list')],
      ...(hidden.length ? ['-', ...hidden.map((id) => ['widget:' + id, t('Show widget: {name}', { name: t(WIDGET_NAMES[id] || id) })])] : []),
    ];
    menu.innerHTML = `<div class="menu-head"><b>${esc(head ? head.name || t('Section') : t('Dashboard'))}</b></div>` +
      items.map((it) => (it === '-' ? '<hr>' : `<button type="button" role="menuitem" class="menu-item ${it[2] || ''}" data-menu="${esc(it[0])}"><svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[it[0].startsWith('widget:') ? 'widget' : DESK_ICON[it[0]] || it[0]] || ''}</svg>${esc(it[1])}</button>`)).join('');
    delete menu.dataset.forApp; delete menu.dataset.forVm; delete menu.dataset.forFolder;
    menu.dataset.forDesk = '1';
    placeMenu(x, y, opener || null);
  }
  // Where a new heading goes: after the last tile before the spot that was clicked (the end when it wasn't on the grid).
  function insertIndexAt(items, x, y) {
    const grid = $('#appGrid'), gr = grid.getBoundingClientRect();
    if (S.view === 'list' || !grid.classList.contains('home-mix') || x < gr.left || x > gr.right || y < gr.top || y > gr.bottom) return items.length;
    const { pos, before } = cellAt(x, y);
    let anchor = null;
    for (const k of grid.children) if (k.dataset.item && before(pos(k))) anchor = k.dataset.item;
    if (!anchor) return 0;
    const i = items.findIndex((it) => itemKey(it) === anchor);
    return i < 0 ? items.length : i + 1;
  }
  async function newHeading(at) {
    const r = await ask(t('New heading'), t('Add'), null, { value: '', placeholder: t('e.g. Media'), label: t('Name'), max: 60 });
    const name = r && r.value.trim().slice(0, 60);
    if (!name) return;
    const items = homeItems();
    items.splice(at ? insertIndexAt(items, at.x, at.y) : items.length, 0, { heading: newHeadingId(), name });
    setLayout(items);
  }
  async function headingCommand(act, id) {
    const h = homeItems().find((it) => it.heading === id); if (!h) return;
    if (act === 'heading-rename') {
      const r = await ask(t('Rename heading'), t('Save'), null, { value: h.name || '', label: t('Name'), max: 60 });
      const name = r && r.value.trim().slice(0, 60);
      if (!name) return;
      setLayout(homeItems().map((it) => (it.heading === id ? { ...it, name } : it)));
      return;
    }
    if (!(await ask(t('Remove the heading {name}? The apps under it stay.', { name: h.name || t('Section') }), t('Remove')))) return;
    setLayout(homeItems().filter((it) => it.heading !== id));
  }
  function deskCommand(act) {
    const at = deskAt; deskAt = null;
    if (act === 'heading') return newHeading(at);
    if ((act === 'heading-rename' || act === 'heading-remove') && at && at.key.startsWith('h:')) return headingCommand(act, at.key.slice(2));
    if (act === 'spacer-remove' && at && at.key.startsWith('g:')) return setLayout(homeItems().filter((it) => itemKey(it) !== at.key));
    if (act === 'newfolder') return newFolderWindow();
    if (act === 'shortcut') return shortcutWindow();
    if (act === 'store') { location.hash = 'store'; return; }
    if (act === 'grid' || act === 'list') { const b = $(`#viewSeg [data-view="${act}"]`); if (b) b.click(); return; }
    if (act.startsWith('widget:')) setWidgetHidden(act.slice(7), false);
  }
  $('#desk').addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || S.config.role === 'user') return;
    // Keep the browser's own menu where it is useful: fields, links, selected text, and the tiles that have their own menu.
    if (e.target.closest('input, textarea, select, a[href], [contenteditable], [data-app], [data-shortcut], [data-vm]')) return;
    const sel = window.getSelection && String(window.getSelection());
    if (sel && sel.trim()) return;
    e.preventDefault();
    openDeskMenu(e.clientX, e.clientY, e.target.closest('#appGrid > .home-heading, #appGrid > .home-spacer'));
  });
  $('#appGrid').addEventListener('click', (e) => {
    const fm = e.target.closest('[data-folder-menu]');
    if (fm) { const r = fm.getBoundingClientRect(); openFolderMenu(fm.dataset.folderMenu, r.right - 8, r.bottom + 4, fm); return; }
    const b = e.target.closest('[data-heading-menu]'); if (!b) return;
    const r = b.getBoundingClientRect();
    openDeskMenu(r.left, r.bottom + 4, b.closest('.home-heading'), b);
  });

  // Under the title: how many updates there are, with View, Update all and Check now.
  function renderUpdateInfo() {
    const el = $('#updInfo');
    const upd = S.apps.filter((a) => a.update);
    const canAll = upd.filter((a) => a.canUpdate && !S.appBusy[a.id]);
    const checked = Math.max(0, ...S.apps.map((a) => a.updateChecked || 0));
    const when = checked ? t('Last checked: {when}', { when: new Date(checked).toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit', ...clockOpts() }) }) : t('Not checked yet');
    el.innerHTML = (upd.length
      ? `<button class="pill warn upd-pill" type="button" data-upd="show"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V6M6 11l6-6 6 6"/></svg>${t(upd.length === 1 ? '{n} update' : '{n} updates', { n: upd.length })}</button>
         ${canAll.length ? `<button class="linkish" type="button" data-upd="all">${t('Update all')}</button>` : ''}`
      : (checked ? `<span class="muted small">${t('Everything is up to date')}</span>` : ''))
      + `<button class="linkish" type="button" data-upd="check" title="${esc(when)}"${S.updChecking ? ' disabled' : ''}>${t(S.updChecking ? 'Checking…' : 'Check now')}</button>`
      // Sorted: say on what, with a × back to the own order (folders and dragging come back).
      + (sorted() ? `<span class="pill sort-chip">${esc(t('Sorted: {how}', { how: t(SORT_NAMES[S.sort.by]) }))}${S.sort.dir === -1 ? ' ↓' : ''}
          <button type="button" data-sort-reset aria-label="${esc(t('Back to my order'))}" title="${esc(t('Back to my order'))}">×</button></span>` : '');
    const pick = $('.sort-pick');
    if (pick) { pick.classList.toggle('on', sorted()); pick.title = t('Sort apps') + ': ' + t(SORT_NAMES[S.sort.by]); }
  }
  async function checkUpdatesNow() {
    S.updChecking = true; renderUpdateInfo();
    try {
      const r = await api.post('/api/apps/check-updates');
      toast(r.updates ? t(r.updates === 1 ? '{n} app has an update.' : '{n} apps have an update.', { n: r.updates }) : t('All apps are up to date.'));
      if (r.errors && r.errors.length) toast(t('Not checked: {list}', { list: r.errors.map(tr).join('; ') }), true);
    } catch (e) { toast(t('Checking for updates failed: {error}', { error: e.message }), true); }
    S.updChecking = false;
    await loadApps().catch(() => renderApps());
  }
  async function updateAll() {
    const list = S.apps.filter((a) => a.update && a.canUpdate && !S.appBusy[a.id]);
    if (!list.length) return;
    if (!(await ask(t(list.length === 1 ? 'Update {n} app? {names}. It will be unavailable for a moment while it restarts.'
      : 'Update {n} apps? {names}. Each will be unavailable for a moment while it restarts.', { n: list.length, names: list.map((a) => prettyName(a.name)).join(', ') }), t('Update all')))) return;
    for (const a of list) await startAppUpdate(a, true);
  }

  // Update an app: a job with progress (bar on the tile) and a log (click the tile, or Update log in the menu).
  async function startAppUpdate(a, quiet) {
    try {
      const r = await api.post(appPath(a, '/update'));
      a.updateJob = { job: r.job, done: false, ok: false, percent: 0, phase: 'pull' };
      renderApps(); watchUpdates();
      if (!quiet) toast(t('Updating {name}… Click the app to follow it.', { name: prettyName(a.name) }));
    } catch (e) { toast(t('Updating {name} failed: {error}', { name: prettyName(a.name), error: e.message }), true); }
  }
  // One poller for all running updates: the bar on each tile follows the job; when it is done, a notification and the new list.
  let updWatch = null;
  function watchUpdates() {
    if (updWatch) return;
    const tick = async () => {
      const list = S.apps.filter(updating);
      if (!list.length) { updWatch = null; return; }
      let finished = false;
      await Promise.all(list.map(async (a) => {
        let j; try { j = await api.get('/api/store/jobs/' + a.updateJob.job); } catch (e) { return; }
        Object.assign(a.updateJob, { done: j.done, ok: j.ok, error: j.error, percent: j.percent, phase: j.phase });
        const tile = $(`#appGrid [data-item="${CSS.escape(a.name)}"], #folderGrid [data-item="${CSS.escape(a.name)}"]`);
        const bar = tile && $('.app-prog', tile);
        if (bar) { bar.firstElementChild.style.width = (j.percent || 0) + '%'; bar.setAttribute('aria-valuenow', String(j.percent || 0)); }
        const open = tile && $('.app-open', tile);
        const pill = tile && $('.row-status .pill', tile);
        if (pill && !j.done) pill.textContent = t('updating… {n}%', { n: j.percent || 0 });
        if (open && !j.done) open.title = `${prettyName(a.name)} – ${t('updating… {n}%', { n: j.percent || 0 })}, ${t('click to follow the update')}`;
        if (j.done) {
          finished = true;
          if (j.ok) toast(t('Updated: {name}', { name: prettyName(a.name) }));
          else toast(t('Updating {name} failed: {error}', { name: prettyName(a.name), error: tr(j.error || '') }), true);
        }
      }));
      if (finished) await loadApps().catch(() => renderApps());
      updWatch = setTimeout(tick, 1000);
    };
    updWatch = setTimeout(tick, 600);
  }
  // The update's progress and log in a window, like when installing.
  function updateLogWindow(a) {
    const label = prettyName(a.name), id = a.updateJob && a.updateJob.job;
    if (!id) return;
    openWindow(t('{name} · update', { name: label }), jobHtml(), (body) => {
      $('#storeJob', body).hidden = false;
      const follow = async () => {
        let j;
        try { j = await api.get('/api/store/jobs/' + id); }
        catch (e) { $('#jobState', body).textContent = t('This update is no longer known (the log is kept for an hour).'); return; }
        if (!body.isConnected) return;
        drawJob(body, j);
        if (!j.done) { setTimeout(follow, 1000); return; }
        $('#jobState', body).innerHTML = j.ok ? esc(t('Updated: {name}', { name: label }))
          : `<span class="temp-bad">${esc(t('Updating {name} failed: {error}', { name: label, error: tr(j.error || '') }))}</span>`;
        if (!j.ok) $('.job-log', body).open = true;
        $('#jobBtns', body).innerHTML = `<button class="btn" type="button" data-close>${t('Close')}</button>`;
      };
      follow();
    });
  }
  $('#updInfo').addEventListener('click', (e) => {
    const b = e.target.closest('[data-upd]'); if (!b) return;
    if (b.dataset.upd === 'check') return checkUpdatesNow();
    if (b.dataset.upd === 'all') return updateAll();
    S.filter = 'update'; $$('#filters button').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.filter === 'update'))); renderApps();
  });

  /* ------------------------------------------------------------ window */
  const win = $('#win');
  let onWinClose = null;
  let minimizingWindow = false;
  function showMinimizedBar() { const bar = $('#minimizedWindows'); bar.hidden = false; if (!bar.parentElement.closest('dialog[open]')) document.body.appendChild(bar); return bar; }
  function hideMinimizedBarIfEmpty() { const bar = $('#minimizedWindows'); if (!bar.children.length) { bar.hidden = true; } }
  let nextTaskId = 0;
  const taskStorageKey = 'tb-minimized-windows';
  const recoveredWindowTasks = new Map();
  let tasksRecovered = false;
  function storedTasks() { try { return JSON.parse(sessionStorage.getItem(taskStorageKey) || '{}'); } catch (e) { return {}; } }
  function saveTasks(tasks) { try { sessionStorage.setItem(taskStorageKey, JSON.stringify(tasks)); } catch (e) { /* private window */ } }
  function forgetTask(id) { const tasks = storedTasks(); delete tasks[id]; saveTasks(tasks); }
  function addMinimizedTask(title, icon, restore, descriptor) {
    const bar = showMinimizedBar();
    const item = document.createElement('button'); item.type = 'button'; item.className = 'btn sm minimized-task'; item.dataset.windowId = 'window-' + Date.now() + '-' + ++nextTaskId;
    const glyph = document.createElement('span'); glyph.className = 'minimized-icon'; glyph.setAttribute('aria-hidden', 'true');
    if (icon && /^<svg/.test(icon)) glyph.innerHTML = icon; else if (icon && /^https?:|^\//.test(icon)) { const img = document.createElement('img'); img.src = icon; img.alt = ''; glyph.appendChild(img); } else glyph.textContent = icon;
    const label = document.createElement('span'); label.textContent = title; item.append(glyph, label);
    item.setAttribute('aria-label', t('Restore {name}', { name: title })); item.addEventListener('click', () => { item.remove(); forgetTask(item.dataset.windowId); hideMinimizedBarIfEmpty(); restore(); });
    bar.appendChild(item);
    if (descriptor) { const tasks = storedTasks(); tasks[item.dataset.windowId] = { ...descriptor, title }; saveTasks(tasks); }
    return item;
  }
  function windowGlyph(title) {
    const app = S.apps.find((a) => prettyName(a.name) === title || a.name === title || title.startsWith(prettyName(a.name) + ' ·'));
    if (app && app.icon) return app.icon;
    const pageId = ({ [t('Storage')]: 'storage', [t('Shared folders')]: 'shares', [t('VMs')]: 'vms', [t('App store')]: 'store', [t('Files')]: 'files', [t('Backups')]: 'backup' })[title];
    const p = pageId && PAGE_META[pageId];
    if (p) return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${p.svg}</svg>`;
    const s = title.toLowerCase();
    if (/settings|instellingen/.test(s)) return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5v.1h-4v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1-2.8-2.8.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3v-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1L7 4.3l.1.1a1.7 1.7 0 0 0 1.8.3 1.7 1.7 0 0 0 1-1.5V3h4v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1 2.8 2.8-.1.1a1.7 1.7 0 0 0-.3 1.8 1.7 1.7 0 0 0 1.5 1h.1v4h-.1a1.7 1.7 0 0 0-1.2 1.1z"/></svg>';
    if (title === 'App') return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${PAGE_META.store.svg}</svg>`;
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>';
  }
  function reopenWindow(title) {
    if (title === t('System')) return systemWindow();
    if (title === t('Storage')) return storageWindow();
    if (title === t('Shared folders')) return sharesWindow();
    if (title === t('Backups')) return backupWindow();
    if (title === t('AI')) return aiWindow();
    if (title === t('Create pool')) return poolCreateWindow();
    if (title === t('Import pool')) return poolImportWindow();
    if (title === t('Add your own app')) return customAppWindow();
    if (title === t('New VM')) return vmCreateWindow();
    if (title === t('App')) { location.hash = 'store'; return; }
    const app = S.apps.find((a) => title.startsWith(prettyName(a.name) + ' · '));
    if (!app && !S.apps.length) return loadApps().then(() => reopenWindow(title));
    if (app && title.endsWith(' · ' + t('logs'))) return logWindow(app);
    if (app && title.endsWith(' · ' + t('console'))) return consoleWindow(app);
    if (app && title.endsWith(' · ' + t('settings'))) return appSettingsWindow(app);
  }
  function canReopenWindow(title) {
    return [t('System'), t('Storage'), t('Shared folders'), t('Backups'), t('AI'), t('Create pool'), t('Import pool'), t('Add your own app'), t('New VM'), t('App')].includes(title)
      || [t('logs'), t('console'), t('settings')].some((part) => title.endsWith(' · ' + part));
  }
  function restoreMinimizedTasks() {
    if (tasksRecovered) return;
    tasksRecovered = true;
    const tasks = storedTasks();
    for (const [id, task] of Object.entries(tasks)) {
      if (!task || !task.kind) { delete tasks[id]; continue; }
      let item;
      if (task.kind === 'pop' && ['store', 'files'].includes(task.page)) {
        item = addMinimizedTask(task.title, windowGlyph(task.title), () => { popTasks.delete(task.page); if (location.hash === task.address) showPop(task.page); else location.hash = task.address; });
        popTasks.set(task.page, item);
      } else if (task.kind === 'settings') {
        item = addMinimizedTask(task.title, windowGlyph(task.title), () => { setTaskItem = null; location.hash = task.address || '#settings'; });
        setTaskItem = item;
      } else if (task.kind === 'window' && canReopenWindow(task.title)) {
        item = addMinimizedTask(task.title, windowGlyph(task.title), () => { recoveredWindowTasks.delete(task.title); reopenWindow(task.title); });
        recoveredWindowTasks.set(task.title, item);
      } else { delete tasks[id]; continue; }
      item.dataset.windowId = id;
    }
    saveTasks(tasks);
    // A reload can route to the same address before the saved minimized tasks are rebuilt.
    if (pop.open && popTasks.has(popKindOf(location.hash))) { popMinimizing = true; pop.close(); pop.classList.add('window-minimized'); }
    if (setWin.open && setTaskItem && settingsHash()) { setWin.close(); setWin.classList.add('window-minimized'); }
    const top = [...modalStack].reverse().find((dialog) => dialog.open); if (top) mountTaskbar(top);
  }
  function mountTaskbar(dialog) { const bar = $('#minimizedWindows'); if (bar.children.length) { bar.hidden = false; dialog.appendChild(bar); } }
  // After a refresh you come back where you were: pages have their own address (#vms, #store, #files, #settings/…),
  // windows are remembered per browser tab in sessionStorage (tb-window: [kind, …args]) and opened again by startDesk.
  // Opening another window or closing it forgets it.
  function rememberWindow(...args) { try { sessionStorage.setItem('tb-window', JSON.stringify(args)); } catch (e) { /* private mode */ } }
  function forgetWindow() { try { sessionStorage.removeItem('tb-window'); } catch (e) { /* private mode */ } }
  function reopenWindow() {
    let w = null;
    try { w = JSON.parse(sessionStorage.getItem('tb-window') || 'null'); } catch (e) { w = null; }
    if (!Array.isArray(w) || settingsHash()) return;
    const [kind, a, b] = w;
    const open = { storage: () => storageWindow(), shares: () => sharesWindow(), backup: () => backupWindow(a), system: () => systemWindow(),
      ai: () => aiWindow(), vm: () => vmEditWindow(a, b || 'general') }[kind];
    railWin = ['storage', 'shares', 'backup'].includes(kind) ? kind : null; // the rail lights up the page that came back
    if (open) open(); else forgetWindow();
  }
  function openWindow(title, html, after) {
    forgetWindow(); // the window that opens now remembers itself again (rememberWindow) if it can come back
    const recovered = recoveredWindowTasks.get(title); if (recovered) { recovered.remove(); forgetTask(recovered.dataset.windowId); recoveredWindowTasks.delete(title); hideMinimizedBarIfEmpty(); }
    win.classList.remove('win-wide', 'file-win', 'chat-win'); // only the storage window is wide; the editor is a bit wider
    const gear = $('#winGear'); if (gear) gear.hidden = true;
    $('#winAdv').hidden = true;
    if (onWinClose) { try { onWinClose(); } catch (e) { /* ignore */ } onWinClose = null; }
    $('#winTitle').textContent = title;
    // New element, so listeners of a previous window don't hang around.
    const old = $('#winBody'), body = old.cloneNode(false);
    old.replaceWith(body);
    body.innerHTML = html;
    win.classList.remove('window-minimized');
    mountTaskbar(win);
    if (glassPaged()) {
      if (setWin.open) closeSettings();
      if (pop.open) { closePop(); history.replaceState(null, '', underHash || location.pathname + location.search); }
    }
    if (!win.open) win.showModal();
    markSysBar();
    if (after) after(body);
  }
  $('#winClose').addEventListener('click', () => { minimizingWindow = false; win.close(); });
  function minimizeAppWindow() {
    if (!win.open) return;
    const snapshot = { title: $('#winTitle').textContent, body: $('#winBody'), classes: win.className, close: onWinClose };
    onWinClose = null; // Keep the window's state and listeners until it is restored.
    const y = window.scrollY;
    addMinimizedTask(snapshot.title, windowGlyph(snapshot.title), () => {
      if (win.open) minimizeAppWindow();
      const current = $('#winBody'); current.replaceWith(snapshot.body);
      $('#winTitle').textContent = snapshot.title;
      win.className = snapshot.classes;
      onWinClose = snapshot.close;
      minimizingWindow = true;
      win.showModal();
      window.scrollTo(0, y);
      requestAnimationFrame(() => window.scrollTo(0, y));
    }, canReopenWindow(snapshot.title) ? { kind: 'window' } : null);
    minimizingWindow = true;
    win.close(); win.classList.add('window-minimized');
    requestAnimationFrame(() => window.scrollTo(0, y));
  }
  $('#winMinimize').addEventListener('click', minimizeAppWindow);
  // A link to Settings in a window: the window closes, Settings opens on top.
  win.addEventListener('click', (e) => { if (e.target.closest('a[href^="#settings"]')) win.close(); });
  win.addEventListener('click', (e) => { if (e.target === win || e.target.closest('[data-close]')) win.close(); });
  // The close event comes asynchronously: if a new window is already open by then, don't empty that one.
  win.addEventListener('close', () => { if (win.dataset.restyle) return; if (minimizingWindow) { minimizingWindow = false; return; } railWin = null; markSysBar(); forgetWindow(); if (onWinClose) { onWinClose(); onWinClose = null; } if (!win.open) $('#winBody').innerHTML = ''; });

  // Own confirmation (also works where confirm() is blocked).
  // With checkLabel a checkbox is added and ask() returns { checked } instead of true.
  // input {value, placeholder, label, max}: a text field too; then ask() returns {value} (and checked).
  function ask(text, yesLabel, checkLabel, input) {
    const d = $('#ask'), field = $('#askInput');
    $('#askText').textContent = text; $('#askYes').textContent = yesLabel || t('Continue');
    $('#askCheckWrap').hidden = !checkLabel; $('#askCheck').checked = false; $('#askCheckText').textContent = checkLabel || '';
    field.hidden = !input;
    if (input) {
      field.type = input.type || 'text';
      if (input.min) field.min = input.min; else field.removeAttribute('min');
      field.value = input.value || ''; field.placeholder = input.placeholder || '';
      field.setAttribute('aria-label', input.label || text);
      if (input.max) field.maxLength = input.max; else field.removeAttribute('maxlength');
    }
    d.showModal();
    if (input) { field.focus(); if (field.type === 'text') field.select(); } else $('#askNo').focus();
    return new Promise((resolve) => {
      const done = (v) => { d.close(); $('#askYes').onclick = $('#askNo').onclick = field.onkeydown = null; d.onclose = null; resolve(v); };
      const yes = () => {
        if (!input) return done(checkLabel ? { checked: $('#askCheck').checked } : true);
        done({ value: field.value, ...(checkLabel ? { checked: $('#askCheck').checked } : {}) });
      };
      $('#askYes').onclick = yes;
      $('#askNo').onclick = () => done(false);
      field.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); yes(); } };
      d.onclose = () => resolve(false);
    });
  }

  /* Folder fields (app store, own app, compose form, shared folders, backups): while typing, the datalist also gets
     the folders inside the folder typed so far, so folders another app made deeper down show up too (/api/folders). */
  const DIR_LISTS = new Set(['appFolders', 'shareRoots', 'bkFolders', 'sysFolders', 'dirSuggest']);
  let dirSeq = 0;
  async function suggestDirs(input) {
    let list = input.list;
    if (!list && input.getAttribute('list') === 'dirSuggest') {
      list = document.createElement('datalist'); list.id = 'dirSuggest'; document.body.append(list);
    }
    if (!list) return;
    const v = input.value;
    const dir = v.endsWith('/') ? v.replace(/\/+$/, '') : v.lastIndexOf('/') > 0 ? v.slice(0, v.lastIndexOf('/')) : '';
    if (list.dataset.dirAt === dir && list.dataset.dirFor === (input.name || input.dataset.cf || '')) return;
    list.dataset.dirAt = dir; list.dataset.dirFor = input.name || input.dataset.cf || '';
    if (!('base' in list.dataset)) list.dataset.base = JSON.stringify([...list.options].map((o) => o.value));
    const seq = ++dirSeq;
    let dirs = [];
    try { dirs = (await api.get('/api/folders' + (dir ? '?path=' + encodeURIComponent(dir) : ''))).dirs || []; } catch { /* keep the base */ }
    if (seq !== dirSeq) return;
    const all = [...new Set([...dirs, ...JSON.parse(list.dataset.base)])];
    list.innerHTML = all.map((f) => `<option value="${esc(f)}">`).join('');
  }
  for (const type of ['input', 'focusin']) document.addEventListener(type, (e) => {
    const x = e.target;
    if (x instanceof HTMLInputElement && DIR_LISTS.has(x.getAttribute('list') || '')) suggestDirs(x);
  });

  async function withBusy(btn, fn) {
    btn.disabled = true;
    try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
  }

  /* --- apps: menu (right click or ⋯), actions, log, console and settings */
  const APP_ACTS = {
    start: { noun: 'Start', done: 'Started' }, stop: { noun: 'Stop', done: 'Stopped' },
    restart: { noun: 'Restart', done: 'Restarted' }, update: { noun: 'Update', done: 'Updated' },
  };
  // An app has its local address (webui) and maybe a remote one (set in its settings). Clicking opens the remote one only
  // when this page is opened from outside the home network; without a remote address always the local one.
  const localUrl = (a) => (isRunning(a) ? webuiUrl(a.webui) : null);
  const remoteUrl = (a) => (isRunning(a) && a.remote ? a.remote : null);
  const appUrl = (a) => (onRemote() && remoteUrl(a)) || localUrl(a) || remoteUrl(a);
  // The address that isn't opened by a click, for *Open at …* in the menu.
  const otherUrl = (a) => { const u = appUrl(a), l = localUrl(a), r = remoteUrl(a); return l && r ? (u === r ? l : r) : null; };
  const urlHost = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const appPath = (a, suffix = '') => '/api/apps/' + encodeURIComponent(a.id) + suffix;

  function openAppUrl(a, url = appUrl(a)) {
    if (!url) return;
    if (api !== realApi) { toast(t('In the demo this opens {name} at {url}', { name: prettyName(a.name), url: url.replace(localHost(), t('your server')) })); return; }
    window.open(url, '_blank', 'noopener');
  }

  const MENU_ICONS = {
    heading: '<path d="M5 5v14M15 5v14M5 12h10M19 9v10"/>',
    newfolder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5h5"/>',
    shortcut: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    store: '<path d="M12 5v14M5 12h14"/>',
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4.8 6h.01M4.8 12h.01M4.8 18h.01"/>',
    widget: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 11h16M11 11v9"/>',
    snapshot: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    snapshots: '<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5M12 8v4l3 2"/>',
    open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    openalt: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5s1.1-6.1 3.4-8.5z"/>',
    start: '<path d="M7 5l12 7-12 7z"/>', 'start-console': '<path d="M3 5h18v12H3zM8 21h8M12 17v4M10 8.5l4.5 2.5-4.5 2.5z"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    restart: '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>', update: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    logs: '<path d="M6 4h9l4 4v12H6zM9 12h7M9 16h7M9 8h3"/>', updlog: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', console: '<path d="M4 5h16v14H4zM7 10l3 2-3 2M12 15h5"/>',
    pause: '<path d="M9 5v14M15 5v14"/>', resume: '<path d="M8 5v14l10-7z"/>',
    reset: '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>', 'force-stop': '<path d="M12 3v9M7.5 6.5a7 7 0 1 0 9 0"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
    remove: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>',
    autostart: '<path d="M12 3v8M7.5 6.5a7 7 0 1 0 9 0"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>',
    rename: '<path d="M4 20h4l10-10-4-4L4 16zM13 7l4 4"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    share: '<circle cx="6" cy="12" r="2.2"/><circle cx="17" cy="7" r="2.2"/><circle cx="17" cy="17" r="2.2"/><path d="M8 11.2 15 8.2M8 12.8l7 2.4"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/>',
    rename: '<path d="M4 20h4l10-10-4-4L4 16zM13 7l4 4"/>',
    tofolder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5h5"/>',
    outfolder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9.5 13.5h5"/>',
  };
  const menu = $('#appMenu');
  let menuOpener = null;
  function closeMenu(refocus) {
    if (menu.hidden) return;
    menu.hidden = true;
    if (menuOpener) menuOpener.setAttribute('aria-expanded', 'false');
    if (refocus && menuOpener) menuOpener.focus();
    menuOpener = null;
  }
  function placeMenu(x, y, opener) {
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    menu.style.top = Math.max(8, y + r.height > innerHeight - 8 ? y - r.height : y) + 'px';
    if (opener) opener.setAttribute('aria-expanded', 'true');
    menuOpener = opener || null;
    const first = $('.menu-item:not([disabled])', menu); if (first) first.focus();
  }
  function openAppMenu(a, x, y, opener) {
    const run = isRunning(a), busy = S.appBusy[a.id];
    const items = [
      appUrl(a) && ['open', t('Open')], otherUrl(a) && ['openalt', t('Open at {address}', { address: urlHost(otherUrl(a)) })], '-',
      !run && ['start', t('Start')], run && ['restart', t('Restart')], run && ['stop', t('Stop'), 'danger'],
      a.canUpdate && !updating(a) && (a.update ? ['update', t('Update to the new version'), 'accent'] : ['update', t('Update')]),
      a.updateJob && ['updlog', updating(a) ? t('Update progress') : t('Update log')],
      !a.canUpdate && a.update && ['update', t('Updating only works for compose apps'), 'off'], '-',
      ['logs', t('Logs')], run && ['console', t('Console')], ['settings', t('Settings')], ['rename', t('Rename…')], '-',
      ['autostart', t('Start with the server'), 'switch'], '-',
      ['tofolder', t('Move to folder…')], folderOf(a.name) && ['outfolder', t('Remove from folder')],
      (managedApp(a) || !run) && '-', (managedApp(a) || !run) && ['remove', t('Remove'), 'danger'],
    ].filter(Boolean).filter((it, i, arr) => it !== '-' || (i > 0 && arr[i - 1] !== '-' && i < arr.length - 1));
    menu.innerHTML = `<div class="menu-head"><b>${esc(prettyName(a.name))}</b><span>${esc(busy ? t(APP_ACTS[busy].noun) + '…' : a.status || a.state)}</span>
        ${a.update && !busy ? `<span class="menu-upd">${t('A new version is available')}</span>` : ''}</div>` +
      items.map((it) => (it === '-' ? '<hr>' : it[2] === 'switch'
        ? `<button type="button" role="menuitemcheckbox" aria-checked="${a.autoStart ? 'true' : 'false'}" class="menu-item" data-menu="${it[0]}"${S.appBusy[a.id] === 'autostart' ? ' disabled' : ''}>
          <svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[it[0]]}</svg>${it[1]}<span class="menu-switch" aria-hidden="true"></span></button>`
        : `<button type="button" role="menuitem" class="menu-item ${it[2] || ''}" data-menu="${it[0]}"
        ${(busy && APP_ACTS[it[0]]) || it[2] === 'off' ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[it[0]]}</svg>${it[1]}</button>`)).join('');
    delete menu.dataset.forVm; delete menu.dataset.forDesk; delete menu.dataset.forFolder;
    menu.dataset.forApp = a.id; // not data-app: the tiles' click handling reacts to that
    placeMenu(x, y, opener);
  }
  const VM_MENU_ICON = { reboot: 'restart', edit: 'settings', 'snap-revert': 'restart', webui: 'open' };
  function openVmMenu(v, x, y, opener) {
    const kind = vmKind(v.state), busy = S.vmBusy[v.id];
    const items = [
      (kind === 'on' || kind === 'paused') && v.webuiUrl && ['webui', t('Open web interface')],
      kind !== 'on' && kind !== 'paused' && kind !== 'stopping' && ['start', t('Start')],
      kind !== 'on' && kind !== 'paused' && kind !== 'stopping' && ['start-console', t('Start with console')],
      kind === 'paused' && ['resume', t('Resume')],
      kind === 'on' && ['pause', t('Pause')],
      (kind === 'on' || kind === 'paused') && ['console', t('Console')],
      kind === 'on' && ['reboot', t('Restart')],
      kind === 'on' && ['stop', t('Shut down'), 'danger'],
      '-',
      (kind === 'on' || kind === 'paused' || kind === 'stopping' || kind === 'bad') && ['force-stop', t('Force off'), 'danger'],
      kind === 'on' && ['reset', t('Hard reset'), 'danger'],
      '-',
      ['snapshot', t('Take snapshot…')],
      ['snap-revert', t('Back to the current snapshot…')],
      ['snapshots', t('Manage snapshots…')],
      '-',
      ['edit', t('Edit')],
    ].filter(Boolean).filter((it, i, arr) => it !== '-' || (i > 0 && arr[i - 1] !== '-' && i < arr.length - 1));
    menu.innerHTML = `<div class="menu-head"><b>${esc(v.name)}</b><span>${esc(busy ? t(VM_ACTS[busy].noun) + '…' : vmStateText(v.state))}</span></div>` +
      items.map((it) => (it === '-' ? '<hr>' : `<button type="button" role="menuitem" class="menu-item ${it[2] || ''}" data-menu="${it[0]}"
        ${busy && VM_ACTS[it[0]] ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[VM_MENU_ICON[it[0]] || it[0]] || ''}</svg>${it[1]}</button>`)).join('');
    delete menu.dataset.forApp; delete menu.dataset.forDesk; delete menu.dataset.forFolder;
    menu.dataset.forVm = v.id;
    placeMenu(x, y, opener);
  }
  // A folder's menu (⋯ or a right click): which apps in it have an update, with a button for each, plus open, rename, ungroup.
  function openFolderMenu(id, x, y, opener) {
    const f = homeItems().find((it) => it.folder === id); if (!f) return;
    const apps = f.apps.map((n) => (typeof n === 'string' ? appByName(n) : null)).filter(Boolean);
    const upd = apps.filter((a) => a.update), can = upd.filter((a) => a.canUpdate && !updating(a) && !S.appBusy[a.id]);
    const busy = apps.filter(updating), on = apps.filter(isRunning).length;
    const items = [
      ...upd.map((a) => (updating(a) ? ['updlog:' + a.id, t('{name}: update progress', { name: prettyName(a.name) }), '', 'updlog']
        : a.canUpdate ? ['update:' + a.id, t('Update {name}', { name: prettyName(a.name) }), 'accent', 'update']
          : ['update:' + a.id, t('{name}: updating only works for compose apps', { name: prettyName(a.name) }), 'off', 'update'])),
      ...busy.filter((a) => !a.update).map((a) => ['updlog:' + a.id, t('{name}: update progress', { name: prettyName(a.name) }), '', 'updlog']),
      can.length > 1 && ['update-all', t('Update all in this folder'), 'accent', 'update'],
      (upd.length || busy.length) && '-',
      ['open', t('Open folder'), '', 'newfolder'], ['rename', t('Rename…')], ['ungroup', t('Remove folder'), '', 'outfolder'],
    ].filter(Boolean);
    menu.innerHTML = `<div class="menu-head"><b>${esc(folderLabel(f.name))}</b><span>${esc(t('{n} apps, {on} running', { n: apps.length, on }))}</span>
        ${upd.length ? `<span class="menu-upd">${esc(t(upd.length === 1 ? '{n} update available' : '{n} updates available', { n: upd.length }))}</span>` : ''}</div>` +
      items.map((it) => (it === '-' ? '<hr>' : `<button type="button" role="menuitem" class="menu-item ${it[2] || ''}" data-menu="${esc(it[0])}"${it[2] === 'off' ? ' disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${MENU_ICONS[it[3] || it[0]] || ''}</svg>${esc(it[1])}</button>`)).join('');
    delete menu.dataset.forApp; delete menu.dataset.forVm; delete menu.dataset.forDesk;
    menu.dataset.forFolder = id;
    placeMenu(x, y, opener);
  }
  async function folderCommand(id, act) {
    const f = homeItems().find((it) => it.folder === id); if (!f) return;
    const byId = (x) => S.apps.find((a) => a.id === x);
    if (act.startsWith('update:')) { const a = byId(act.slice(7)); if (a) startAppUpdate(a); return; }
    if (act.startsWith('updlog:')) { const a = byId(act.slice(7)); if (a) updateLogWindow(a); return; }
    if (act === 'update-all') {
      const list = f.apps.map((n) => (typeof n === 'string' ? appByName(n) : null)).filter((a) => a && a.update && a.canUpdate && !updating(a) && !S.appBusy[a.id]);
      if (!list.length) return;
      if (!(await ask(t('Update {n} apps? {names}. Each will be unavailable for a moment while it restarts.', { n: list.length, names: list.map((a) => prettyName(a.name)).join(', ') }), t('Update all')))) return;
      for (const a of list) await startAppUpdate(a, true);
      return;
    }
    if (act === 'open') return openFolder(id);
    if (act === 'rename') {
      const r = await ask(t('Rename folder'), t('Save'), null, { value: folderLabel(f.name), label: t('Name'), max: 40 });
      const name = r && r.value.trim().slice(0, 40);
      if (name) setLayout(homeItems().map((it) => (it.folder === id ? { ...it, name } : it)));
      return;
    }
    if (act === 'ungroup') {
      const items = homeItems(), at = items.findIndex((it) => it.folder === id);
      if (at < 0) return;
      items.splice(at, 1, ...items[at].apps);
      if (S.folder === id) closeFolder();
      setLayout(items);
    }
  }
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-menu]'); if (!b) return;
    if (menu.dataset.forDesk) { const act = b.dataset.menu; closeMenu(false); deskCommand(act); return; }
    if (menu.dataset.forFolder) { const id = menu.dataset.forFolder, act = b.dataset.menu; closeMenu(false); folderCommand(id, act); return; }
    if (menu.dataset.forVm) {
      const v = S.vms.find((x) => x.id === menu.dataset.forVm);
      const act = b.dataset.menu;
      closeMenu(false);
      if (v) vmCommand(v, act);
      return;
    }
    const a = S.apps.find((x) => x.id === menu.dataset.forApp);
    closeMenu(false);
    if (a) appCommand(a, b.dataset.menu);
  });
  menu.addEventListener('keydown', (e) => {
    const items = $$('.menu-item:not([disabled])', menu);
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
    else if (e.key === 'Tab') closeMenu(false);
  });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(false); }, true);
  // The columns follow the grid's own width (the window, the widget column appearing, a scrollbar), but never while
  // something is dragged: then every tile would move at once.
  function fitHomeCols() {
    const grid = $('#appGrid');
    if (!grid || !grid.classList.contains('home-mix') || drag || wresize) return;
    const cols = String(homeCols());
    if (grid.style.getPropertyValue('--home-cols') !== cols) {
      grid.style.setProperty('--home-cols', cols);
      $$('#appGrid > .widget-slot').forEach((el) => applyWidgetChrome(el, Number(el.dataset.w), Number(el.dataset.h)));
    }
  }
  window.addEventListener('resize', () => { closeMenu(false); fitHomeCols(); });
  if (window.ResizeObserver) new ResizeObserver(() => fitHomeCols()).observe($('#appGrid'));
  window.addEventListener('scroll', () => { closeMenu(false); hideVmTip(); }, true);

  async function appCommand(a, act) {
    const label = prettyName(a.name);
    if (act === 'open') return openAppUrl(a);
    if (act === 'openalt') return openAppUrl(a, otherUrl(a));
    if (act === 'logs') return logWindow(a);
    if (act === 'update') return startAppUpdate(a);
    if (act === 'updlog') return updateLogWindow(a);
    if (act === 'console') return consoleWindow(a);
    if (act === 'settings') return appSettingsWindow(a);
    if (act === 'remove') return removeApp(a);
    if (act === 'tofolder') return folderPickWindow(a);
    if (act === 'outfolder') { takeOutOfFolder(a.name); return; }
    if (act === 'autostart') return toggleAutoStart(a);
    if (act === 'rename') return renameApp(a);
    if (act === 'stop' && !(await ask(t('Stop {name}? Whatever runs on it will no longer be reachable.', { name: label }), t('Stop')))) return;
    S.appBusy[a.id] = act; renderApps();
    try { await api.post(appPath(a, '/' + act)); toast(t(APP_ACTS[act].done) + ': ' + label); }
    catch (e) {
      const why = e.data && e.data.last ? e.message + ' ' + t('Last message: {line}', { line: e.data.last }) : e.message;
      toast(t('{action} {name} failed: {error}', { action: t(APP_ACTS[act].noun), name: label, error: why }), true,
        e.data && e.data.stopped ? { action: { label: t('Logs'), run: () => logWindow(a) } } : {});
    }
    delete S.appBusy[a.id];
    await loadApps().catch(() => renderApps());
  }

  // Rename: only the name on the dashboard (DATA_DIR/apps.json); the container, its folders and compose project stay.
  async function renameApp(a) {
    const old = prettyName(a.name);
    const r = await ask(t('New name for {name}', { name: old }), t('Rename'), null, { value: old, placeholder: autoName(a.name), label: t('Name'), max: 40 });
    if (!r) return;
    const value = r.value.replace(/\s+/g, ' ').trim();
    if (value === old) return;
    const label = value === autoName(a.name) ? '' : value; // the automatic name again = no own name
    try {
      await api.post(appPath(a, '/settings'), { label });
      toast(t('Renamed to {name}', { name: label || autoName(a.name) }));
    } catch (e) { toast(t('Renaming {name} failed: {error}', { name: old, error: e.message }), true); }
    await loadApps().catch(() => renderApps());
  }

  // Start with the server: Docker's restart policy (unless-stopped or no), the same switch as in the app's settings.
  async function toggleAutoStart(a) {
    const on = !a.autoStart, label = prettyName(a.name);
    try {
      await api.post(appPath(a, '/settings'), { autoStart: on });
      a.autoStart = on;
      toast(on ? t('{name} now starts with the server.', { name: label }) : t('{name} no longer starts with the server.', { name: label }));
    } catch (e) { toast(t('Changing the start of {name} failed: {error}', { name: label, error: e.message }), true); }
    await loadApps().catch(() => renderApps());
  }

  async function removeApp(a) {
    const label = prettyName(a.name);
    const own = managedApp(a);
    // A stack with several containers is removed as a whole.
    const mates = own ? S.apps.filter((x) => x.compose === a.compose && x.id !== a.id) : [];
    const dirs = [...new Set([a, ...mates].flatMap((x) => x.dataDirs))];
    const r = own ? await ask(t('Remove {name}? The app will be stopped and removed, together with its compose file.', { name: label }) +
        (mates.length ? ' ' + t('This also removes {names}, which belong to the same app.', { names: mates.map((x) => prettyName(x.name)).join(', ') }) : ''), t('Remove'),
      dirs.length ? t('Also delete the app\'s data ({dirs})', { dirs: dirs.join(', ') }) : null)
      : await ask(t('Remove the container {name}? The image stays.', { name: label }) +
        (a.compose ? ' ' + t('It was made with a compose file elsewhere on the server: docker compose up there makes it again.') : ''), t('Remove'),
      dirs.length ? t('Also delete the app\'s data ({dirs})', { dirs: dirs.join(', ') }) : null);
    if (!r) return;
    S.appBusy[a.id] = 'stop'; renderApps();
    try {
      const res = await api.del(appPath(a) + (r.checked ? '?data=1' : ''));
      toast(t('Removed: {name}', { name: label }) + (res.kept && res.kept.length ? '. ' + t('These folders were kept: {list}', { list: res.kept.join(', ') }) : ''));
      if (S.store) { const s = S.store.apps.find((x) => x.id === a.storeId); if (s) s.installed = false; }
    } catch (e) { toast(t('Removing {name} failed: {error}', { name: label, error: e.message }), true); }
    delete S.appBusy[a.id];
    await loadApps().catch(() => renderApps());
  }

  // Log: follow live while the window is open; only scroll along if you were at the bottom.
  function logWindow(a) {
    openWindow(prettyName(a.name) + ' · ' + t('logs'), `
      <div class="log-tools">
        <label class="check"><input type="checkbox" id="logFollow" checked> ${t('Follow live')}</label>
        <select class="field" id="logTail" aria-label="${t('Number of lines')}">${[100, 500, 2000].map((n) =>
          `<option value="${n}"${n === 500 ? ' selected' : ''}>${t('Last {n} lines', { n })}</option>`).join('')}</select>
        <button class="btn sm" type="button" id="logRefresh">${t('Refresh')}</button>
      </div>
      <pre class="logs logs-big" id="logs" tabindex="0">${t('Loading…')}</pre>`, (body) => {
      const pre = $('#logs', body);
      let timer = null;
      const load = async () => {
        const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30;
        try {
          const lines = await api.get(appPath(a, '/logs?tail=' + $('#logTail', body).value));
          pre.innerHTML = lines.length ? lines.map((l) => {
            const ts = l.timestamp ? new Date(l.timestamp).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', ...clockOpts() }) : '';
            return (ts ? `<span class="ts">${esc(ts)}</span>  ` : '') + esc(l.message);
          }).join('\n') : t('No log lines yet.');
          if (atEnd) pre.scrollTop = pre.scrollHeight;
        } catch (e) { pre.textContent = t('The logs could not be loaded: {error}', { error: e.message }); }
      };
      const schedule = () => { clearTimeout(timer); if (body.isConnected && $('#logFollow', body).checked) timer = setTimeout(() => load().then(schedule), 3000); };
      load().then(() => { pre.scrollTop = pre.scrollHeight; schedule(); });
      $('#logFollow', body).addEventListener('change', schedule);
      $('#logTail', body).addEventListener('change', load);
      $('#logRefresh', body).addEventListener('click', load);
      onWinClose = () => clearTimeout(timer);
    });
  }

  // Console: each command runs separately with sh in the container. We remember cd ourselves.
  function consoleWindow(a) {
    let cwd = '/';
    const hist = []; let hi = 0;
    openWindow(prettyName(a.name) + ' · ' + t('console'), `
      <pre class="logs console-out" id="conOut" aria-live="polite"></pre>
      <form class="console-line" id="conForm">
        <label class="console-prompt" for="conIn" id="conPrompt">/ $</label>
        <input class="console-input" id="conIn" autocomplete="off" autocapitalize="off" spellcheck="false">
      </form>
      <p class="muted small">${t('Each command runs separately in the app. Programs that wait for your keyboard (such as top, vi or nano) do not work here. The up and down arrows bring back earlier commands. {clear} clears the screen.', { clear: '<code>clear</code>' })}</p>`, (body) => {
      const out = $('#conOut', body), input = $('#conIn', body), prompt = $('#conPrompt', body);
      const print = (html) => { out.insertAdjacentHTML('beforeend', html); out.scrollTop = out.scrollHeight; };
      print(`<span class="muted">${t('Connected to {name} ({image}).', { name: esc(prettyName(a.name)), image: esc(a.image) })}</span>\n`);
      input.focus();
      $('#conForm', body).addEventListener('submit', async (e) => {
        e.preventDefault();
        const cmd = input.value; if (!cmd.trim()) return;
        hist.push(cmd); hi = hist.length; input.value = '';
        if (cmd.trim() === 'clear') { out.innerHTML = ''; return; }
        print(`<span class="console-cmd">${esc(cwd)} $ ${esc(cmd)}</span>\n`);
        input.disabled = true;
        try {
          const r = await api.post(appPath(a, '/exec'), { cmd, cwd });
          if (r.output) print(esc(r.output) + '\n');
          if (r.exitCode) print(`<span class="console-err">[${t('exit code {code}', { code: r.exitCode })}]</span>\n`);
          cwd = r.cwd; prompt.textContent = cwd + ' $';
        } catch (ex) { print(`<span class="console-err">${esc(ex.message)}</span>\n`); }
        input.disabled = false; input.focus();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' && hi > 0) { e.preventDefault(); input.value = hist[--hi]; }
        else if (e.key === 'ArrowDown') { e.preventDefault(); hi = Math.min(hist.length, hi + 1); input.value = hist[hi] || ''; }
        else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); out.innerHTML = ''; }
      });
    });
  }

  async function appSettingsWindow(a) {
    const label = prettyName(a.name);
    openWindow(label + ' · ' + t('settings'), `<p class="lead">${t('Loading…')}</p>`);
    let s;
    try { s = await api.get(appPath(a, '/settings')); }
    catch (e) { $('#winBody').innerHTML = `<p class="lead">${t('The settings could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    const ports = s.ports.length ? s.ports.map((p) => p.public + (p.public !== p.private ? ' → ' + p.private : '') + '/' + p.type.toLowerCase()).join(', ') : t('None');
    const c = s.compose;
    const body = $('#winBody');
    body.innerHTML = `
      <dl class="kv">
        <dt>${t('Status')}</dt><dd>${esc(a.status || a.state)}</dd>
        <dt>${t('Image')}</dt><dd>${esc(s.image)}</dd>
        <dt>${t('Version')}</dt><dd>${a.update ? `<span class="temp-warn">${t('A new version is available')}</span>` + (a.canUpdate ? ' · ' + t('choose Update in the menu') : '')
          : a.update === false ? t('Up to date') : esc(a.updateError ? t('Unknown: {reason}', { reason: tr(a.updateError) }) : t('Not checked yet'))}
          ${a.updateChecked ? `<span class="muted small"> · ${t('checked {when}', { when: esc(new Date(a.updateChecked).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...clockOpts() })) })}</span>` : ''}</dd>
        <dt>${t('Ports')}</dt><dd>${esc(ports)}</dd>
        ${c ? `<dt>${t('Compose project')}</dt><dd>${esc(c.project)}</dd>` : ''}
      </dl>
      <form class="form" id="appSetForm" novalidate style="margin-top:16px">
        <label class="fld"><span>${t('Name')} ${hint(t('The name on the dashboard. The container keeps its own name. Leave empty = automatic.'))}</span>
          <input class="field" name="label" value="${esc(s.label || '')}" placeholder="${esc(autoName(a.name))}" maxlength="40" autocomplete="off"></label>
        <label class="fld"><span>${t('Web interface address (WebUI)')}</span>
          <input class="field" name="webui" value="${esc(s.webui)}" placeholder="${esc(s.webuiDefault || s.webuiAuto || 'http://[IP]:[PORT:8080]/')}" autocomplete="off" spellcheck="false">
          <small>${t('This opens when you click the app. {ip} becomes the address of your server, {port} the port on the server that is mapped to port 80 in the app.', { ip: '<code>[IP]</code>', port: '<code>[PORT:80]</code>' })}
            ${t('Leave empty = automatic ({value}).', { value: esc(s.webuiDefault || s.webuiAuto || t('none')) })}</small></label>
        <label class="fld"><span>${t('Remote address')} ${hint(t('The address of this app from outside your home network, e.g. through a reverse proxy or tunnel. When you open MajaOS through its public address, a click on the app opens this one. Leave empty = only the local address.'))}</span>
          <input class="field" name="remote" type="url" value="${esc(s.remote || '')}" placeholder="https://${esc(a.name)}.example.com" maxlength="500" autocomplete="off" spellcheck="false"></label>
        <label class="fld"><span>${t('Icon')} ${hint(t('Address of an image. Leave empty = automatic.'))}</span>
          <input class="field" name="icon" value="${esc(s.icon)}" placeholder="${esc(s.iconDefault || 'https://…/logo.png')}" autocomplete="off" spellcheck="false">
          </label>
        <label class="check"><input type="checkbox" name="autoStart"${s.autoStart ? ' checked' : ''}> ${t('Start automatically when the server starts')}</label>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Save')}</button><button class="btn" type="button" data-close>${t('Close')}</button></div>
      </form>
      <h3>${t('Container')}</h3>
      ${!c ? `<p class="muted small">${t('This app was not started with Docker Compose. You change ports, folders and variables by recreating the container, e.g. from the app store.')}</p>`
        : !c.editable ? `<p class="muted small">${c.files.length > 1 ? t('This project uses several files ({files}). Edit them there yourself.', { files: esc(c.files.join(', ')) })
          : t('This project uses a file MajaOS cannot read. Edit it there yourself.')}</p>`
        : `<p class="muted small">${esc(c.file)}${c.project !== a.name ? ' · ' + t('project {name}', { name: esc(c.project) }) : ''}</p>
          <div id="cfForm"${c.form ? '' : ' hidden'}></div>
          <div id="cfText"${c.form ? ' hidden' : ''}>
            ${c.form ? '' : `<p class="lead">${t('The form is not available for this file. You can still edit it as text.')}${c.formError ? ' (' + esc(tr(c.formError)) + ')' : ''}</p>`}
            <textarea class="field code" id="composeText" rows="18" spellcheck="false" aria-label="${t('Compose file')}">${esc(c.text)}</textarea>
          </div>
          <p class="form-error" id="composeErr" role="alert"></p>
          <div class="btn-row">
            <button class="btn primary" type="button" id="composeSave">${t('Save and restart')}</button>
            ${c.form ? `<button class="btn" type="button" id="cfToggle">${t('Code')}</button>` : ''}
          </div>`}`;
    const form = $('#appSetForm', body);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', form), btn = $('[type=submit]', form);
      err.textContent = ''; btn.disabled = true;
      try {
        await api.post(appPath(a, '/settings'), { label: form.elements.label.value, webui: form.elements.webui.value, remote: form.elements.remote.value, icon: form.elements.icon.value, autoStart: form.elements.autoStart.checked });
        toast(t('Saved: {name}', { name: label }));
        await loadApps().catch(() => {});
      } catch (ex) { err.textContent = t('Saving failed: {error}', { error: ex.message }); }
      btn.disabled = false;
    });
    if (!c || !c.editable) return;

    // Form (like Unraid's container form) or text.
    const model = c.form ? JSON.parse(JSON.stringify(c.form)) : null;
    let mode = c.form ? 'form' : 'text';
    if (model) composeFormMount($('#cfForm', body), model, c.dockerNetworks || []);
    if (experienceLevel() === 'expert' && c.form) { body.classList.add('expert-compose'); $('#cfText', body).hidden = false; }
    const toggle = $('#cfToggle', body);
    if (toggle) toggle.addEventListener('click', () => {
      mode = mode === 'form' ? 'text' : 'form';
      $('#cfForm', body).hidden = mode !== 'form'; $('#cfText', body).hidden = mode !== 'text';
      toggle.textContent = t(mode === 'form' ? 'Code' : 'Fields');
      if (mode === 'form') toast(t('The form shows the saved version. Save changes to the text in text mode.'));
    });
    const save = $('#composeSave', body);
    save.addEventListener('click', async () => {
      const err = $('#composeErr', body); err.textContent = '';
      if (mode === 'form') { const problem = composeFormCheck(model); if (problem) { err.textContent = problem; return; } }
      const who = c.project !== a.name ? t('the project {name}', { name: c.project }) : label;
      const note = mode === 'form' ? ' ' + t('Comments (#) in the file will disappear; the previous version is kept as .bak.') : '';
      if (!(await ask(t('Save the compose file and restart {who}?', { who }) + note, t('Save and start')))) return;
      save.disabled = true; save.textContent = t('Working…');
      try {
        const r = mode === 'form'
          ? await api.post(appPath(a, '/compose-form'), { form: model })
          : await api.post(appPath(a, '/compose'), { text: $('#composeText', body).value });
        toast(t('Saved and restarted. The previous version is in {file}.', { file: r.backup }));
        await loadApps().catch(() => {});
        const fresh = S.apps.find((x) => x.name === a.name) || a;
        return appSettingsWindow(fresh); // load again: that way you see what is really in the file
      } catch (ex) { err.textContent = ex.message; }
      save.disabled = false; save.textContent = t('Save and restart');
    });
  }

  /* --- compose form: rows for ports, folders, variables, devices and labels */
  const CF_KINDS = [
    ['ports', 'Ports', 'Port', { host: '', container: '', protocol: 'tcp' }],
    ['volumes', 'Folders', 'Folder', { host: '', container: '', mode: 'rw' }],
    ['env', 'Variables', 'Variable', { name: '', value: '' }],
    ['devices', 'Devices', 'Device', { host: '', container: '' }],
    ['labels', 'Labels', 'Label', { name: '', value: '' }],
  ];
  const SECRET = /pass|secret|token|key|pwd/i;
  function cfRow(kind, r, i) {
    const del = `<button class="cf-del" type="button" data-cf-del="${kind}:${i}" aria-label="${t('Remove')}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
    const inp = (k, ph, extra = '') => `<input class="field" data-cf="${kind}:${i}:${k}" value="${esc(r[k] == null ? '' : r[k])}" placeholder="${ph}" autocomplete="off" spellcheck="false"${extra}>`;
    if (r.locked) {
      const what = kind === 'ports' ? (r.host || '?') + ' → ' + r.container + '/' + r.protocol : (r.host || r.kind || '') + ' → ' + r.container;
      return `<div class="cf-row cf-locked"><span class="cf-lock" title="${t('Advanced setting: change it in text mode')}">🔒</span>
        <span class="cf-text">${esc(what)} <span class="muted">· ${t('advanced, text mode only')}</span></span>${del}</div>`;
    }
    if (kind === 'ports') return `<div class="cf-row cf-pair">${inp('host', t('on the server'), ` inputmode="numeric" aria-label="${t('Port on the server')}"`)}<span class="cf-sep">→</span>
      ${inp('container', t('in the app'), ` inputmode="numeric" aria-label="${t('Port in the app')}"`)}
      <select class="field cf-small" data-cf="${kind}:${i}:protocol" aria-label="Protocol"><option${r.protocol !== 'udp' ? ' selected' : ''}>tcp</option><option${r.protocol === 'udp' ? ' selected' : ''}>udp</option></select>${del}</div>`;
    if (kind === 'volumes') return `<div class="cf-row cf-pair">${inp('host', t('folder on the server, e.g. /tank/media'), ` aria-label="${t('Folder on the server')}" list="dirSuggest"`)}<span class="cf-sep">→</span>
      ${inp('container', t('folder in the app, e.g. /media'), ` aria-label="${t('Folder in the app')}"`)}
      <select class="field cf-small" data-cf="${kind}:${i}:mode" aria-label="${t('Access')}"><option value="rw"${r.mode !== 'ro' ? ' selected' : ''}>${t('read and write')}</option><option value="ro"${r.mode === 'ro' ? ' selected' : ''}>${t('read only')}</option></select>${del}</div>`;
    if (kind === 'devices') return `<div class="cf-row cf-pair">${inp('host', t('on the server, e.g. /dev/dri'), ` aria-label="${t('Device on the server')}"`)}<span class="cf-sep">→</span>
      ${inp('container', t('in the app (empty = the same)'), ` aria-label="${t('Device in the app')}"`)}<span></span>${del}</div>`;
    const secret = kind === 'env' && SECRET.test(r.name);
    return `<div class="cf-row cf-kv">${inp('name', kind === 'env' ? t('NAME') : t('name'), ` aria-label="${t('Name')}"`)}<span class="cf-sep">=</span>
      ${inp('value', t(r.unset ? '(passed on from the server)' : 'value'), ` aria-label="${t('Value')}"${secret ? ' type="password"' : ''}`)}${del}</div>`;
  }
  // Network choices: default, host, none, the networks from the compose file and the other Docker networks.
  function netChoices(f, dockerNets) {
    const out = [{ value: '', label: t('Default (bridge)') }, { value: 'host', label: t('Host (the server\'s network)') }, { value: 'none', label: t('None') }];
    if (f.network === '*') out.unshift({ value: '*', label: t('Custom networks ({list})', { list: f.networks.join(', ') }) });
    const pn = f.projectNetworks || [];
    pn.filter((x) => !x.external).forEach((x) => out.push({ value: x.key, label: t('{name} (from this compose file)', { name: x.key }) }));
    out.push({ value: LAN_CHOICE, label: t('Own address in my home network') });
    dockerNets.filter((n) => !pn.some((x) => !x.external && x.name === n.name)).forEach((n) =>
      out.push({ value: n.name, label: netLabel(n) }));
    if (f.network && !out.some((o) => o.value === f.network)) out.push({ value: f.network, label: f.network });
    return out;
  }
  function composeFormMount(el, f, dockerNets = []) {
    const draw = (focus) => {
      el.innerHTML = `
        <div class="form">
          <label class="fld"><span>${t('Image')} ${hint(t('Want a fixed version? Put it after the colon, e.g. :10.10.7 instead of :latest.'))}</span><input class="field" data-cf-top="image" value="${esc(f.image)}" placeholder="${t('e.g. lscr.io/linuxserver/jellyfin:latest')}" spellcheck="false">
            </label>
          <div class="fld-row">
            <label class="fld"><span>${t('Restart')}</span><select class="field" data-cf-top="restart">
              ${[['unless-stopped', 'Always, unless I stop it'], ['always', 'Always'], ['on-failure', 'Only after a failure'], ['no', 'Never'], ['', 'Not set']]
                .map(([v, label]) => `<option value="${v}"${f.restart === v ? ' selected' : ''}>${t(label)}</option>`).join('')}</select></label>
            <label class="fld"><span>${t('Network')}</span><select class="field" data-cf-top="network"${f.networkOther ? ' disabled' : ''}>
              ${netChoices(f, dockerNets).map((o) => `<option value="${esc(o.value)}"${f.network === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
              ${f.networkOther ? `<small>${t('Uses {name}. Change that in text mode.', { name: esc(f.networkOther) })}</small>` : ''}</label>
          </div>
          ${f.networkOther ? '' : `<p class="muted small" style="margin-top:-6px">${t('Create new networks in Settings → Docker networks.')}</p>`}
          ${f.network === 'host' ? `<p class="lead small">${t('With the host network the app listens directly on its own ports and Docker ignores the ports below. Another port only works through the app\'s own port setting, e.g. a variable like WEBUI_PORT; then set the same port below, so the WebUI follows.')}</p>` : ''}
          ${['host', 'none', '*'].includes(f.network) || f.networkOther ? '' : ipFieldHtml('data-cf-top="ip"', f.ip)}
          <label class="check"><input type="checkbox" data-cf-top="privileged"${f.privileged ? ' checked' : ''}> ${t('Privileged (almost full access to the server, only if the app really needs it)')}</label>
          ${f.gpu !== undefined ? `<label class="check"><input type="checkbox" data-cf-top="gpu"${f.gpu ? ' checked' : ''}> ${t('Use the NVIDIA graphics card (GPU)')} ${hint(t('For AI models and video transcoding. Needs the NVIDIA driver (Settings → Hardware).'))}</label>` : ''}
          ${f.otherServices.length ? `<p class="muted small">${t('This file also contains: {list}. Those stay unchanged.', { list: esc(f.otherServices.join(', ')) })}</p>` : ''}
        </div>
        ${CF_KINDS.map(([kind, title]) => (f[kind].length ? `<h3>${t(title)}</h3><div class="cf-list">${f[kind].map((r, i) => cfRow(kind, r, i)).join('')}</div>` : '')).join('')}
        <div class="cf-add"><span class="muted small">${t('Add:')}</span>
          ${CF_KINDS.map(([kind, , one]) => `<button class="btn sm" type="button" data-cf-add="${kind}">+ ${t(one)}</button>`).join('')}</div>`;
      if (focus) { const x = $(`[data-cf^="${focus}:"]`, el); if (x) x.focus(); }
      // Automatic or a fixed address, with an example in the right subnet.
      const ipBox = $('[data-ipbox]', el);
      if (ipBox) {
        const n = dockerNets.find((x) => x.name === f.network), lan = f.network === LAN_CHOICE || ownNet(n);
        // Only after choosing another network: an app that is edited keeps the address Docker gave it.
        if (!ipChosen && f.network !== startNet) {
          if (lan && ipMode !== 'fixed') setIpMode('fixed');
          else if (!lan && ipMode === 'fixed') { setIpMode('auto'); f.ip = ''; }
        }
        paintIpField(ipBox, ipMode, lan ? 'lan' : f.network === '' ? 'maja' : 'net', lan ? null : n && n.subnet ? n.subnet : f.network === '' ? majaSubnet(dockerNets) : null,
          (ip) => { f.ip = ip; });
      }
    };
    // Fixed when the file already has an address. Kept on f (not sent: not enumerable) for composeFormCheck.
    let ipMode = String(f.ip || '').trim() ? 'fixed' : 'auto';
    // Chosen by the user (or already in the file): MajaOS no longer switches between Automatic and a suggested address.
    let ipChosen = ipMode === 'fixed';
    const startNet = f.network;
    lanInfoP = null;
    const setIpMode = (m) => { ipMode = m; Object.defineProperty(f, 'ipFixed', { value: m === 'fixed', writable: true, configurable: true, enumerable: false }); };
    setIpMode(ipMode);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ipmode]'); if (!b) return;
      setIpMode(b.dataset.ipmode); ipChosen = true;
      if (ipMode === 'auto') f.ip = '';
      draw();
      if (ipMode === 'fixed') { const x = $('[data-cf-top="ip"]', el); if (x) x.focus(); }
    });
    draw();
    el.addEventListener('input', (e) => {
      const tg = e.target;
      if (tg.dataset.cfTop) {
        f[tg.dataset.cfTop] = tg.type === 'checkbox' ? tg.checked : tg.value;
        if (tg.dataset.cfTop === 'ip') ipChosen = true;
        if (tg.dataset.cfTop === 'network') { if (['host', 'none'].includes(f.network)) { f.ip = ''; setIpMode('auto'); } draw(); }
        return;
      }
      if (!tg.dataset.cf) return;
      const [kind, i, k] = tg.dataset.cf.split(':');
      f[kind][i][k] = tg.value;
      if (k === 'value') delete f[kind][i].unset;
    });
    el.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox') e.target.dispatchEvent(new Event('input', { bubbles: true })); });
    el.addEventListener('click', (e) => {
      const add = e.target.closest('[data-cf-add]');
      if (add) {
        const kind = add.dataset.cfAdd, def = CF_KINDS.find((k) => k[0] === kind)[3];
        f[kind].push({ ...def }); draw(kind + ':' + (f[kind].length - 1));
        return;
      }
      const del = e.target.closest('[data-cf-del]');
      if (del) { const [kind, i] = del.dataset.cfDel.split(':'); f[kind].splice(Number(i), 1); draw(); }
    });
  }
  // Quick check in the browser; the server checks everything again.
  function composeFormCheck(f) {
    if (!f.image.trim() && !f.build) return t('Fill in the image.');
    if (f.ip && !/^\d{1,3}(\.\d{1,3}){3}$/.test(String(f.ip).trim())) return t('The fixed IP address is not a valid address, e.g. 192.168.1.200.');
    if (f.ipFixed && !String(f.ip || '').trim() && !['host', 'none', '*'].includes(f.network)) return t('Fill in an IP address, or choose Automatic.');
    for (const p of f.ports) if (!p.locked && !/^\d{1,5}(-\d{1,5})?$/.test(String(p.container).trim())) return t('Fill in the port in the app for every port (a number).');
    for (const v of f.volumes) if (!v.locked && (!String(v.host).trim() || !String(v.container).trim().startsWith('/'))) return t('Fill in both sides for every folder; the folder in the app starts with /.');
    for (const d of f.devices) if (!/^\/dev\//.test(String(d.host).trim())) return t('A device starts with /dev/, e.g. /dev/dri.');
    for (const e of f.env) if (String(e.value).trim() && !String(e.name).trim()) return t('A variable needs a name.');
    return null;
  }

  /* --- storage */
  function scrubText(sc) {
    if (!sc || !sc.kind) return t('No check (scrub) done yet');
    if (sc.running) return t(sc.kind === 'resilver' ? 'Repair in progress: {pct}%' : 'Check (scrub) in progress: {pct}%', { pct: nf0.format(sc.progress || 0) });
    const when = sc.last ? new Date(sc.last).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    return sc.errors ? t('Last check {when}: {n} errors found', { when, n: sc.errors }) : t('Last check {when}: no errors', { when });
  }
  /* --- disk bays: which disk is in which bay (drag, or tap and then tap a bay) */
  function bayState(d) {
    if (!d) return 'missing';
    const sec = d.sectors || {};
    if ((d.state && d.state !== 'ONLINE') || d.errors || d.smartOk === false || sec.pending > 0 || sec.uncorrectable > 0) return 'bad';
    if ((d.temp != null && d.temp >= 50) || sec.reallocated > 0) return 'warn';
    return d.pool ? 'ok' : 'idle';
  }
  const diskLabel = (d) => [d.model || d.name, d.serial].filter(Boolean).join(' · ');
  // Cases people build a NAS in, and how their drive bays really sit: one or more groups (blocks) of bays, each with its
  // own columns and drawers (upright side by side, or lying stacked). Choosing one fills in the bays and the 2.5" slots;
  // M.2 depends on the motherboard and stays. Everything can still be changed by hand afterwards.
  const NAS_CASES = [
    { id: 'jonsbo-n1', brand: 'Jonsbo', name: 'N1', ssd: 1, groups: [{ count: 5, columns: 5, orient: 'vertical', label: 'Hot-swap (top)' }] },
    { id: 'jonsbo-n2', brand: 'Jonsbo', name: 'N2', ssd: 1, groups: [{ count: 5, columns: 5, orient: 'vertical', label: 'Hot-swap' }] },
    { id: 'jonsbo-n3', brand: 'Jonsbo', name: 'N3', ssd: 1, groups: [{ count: 8, columns: 8, orient: 'vertical', label: 'Hot-swap' }] },
    { id: 'jonsbo-n4', brand: 'Jonsbo', name: 'N4', ssd: 2, groups: [{ count: 4, columns: 4, orient: 'vertical', label: 'Hot-swap' }, { count: 2, columns: 2, orient: 'vertical', label: 'Fixed (cable to the motherboard)' }] },
    { id: 'jonsbo-n5', brand: 'Jonsbo', name: 'N5', ssd: 4, groupsDir: 'row', groups: [{ count: 4, columns: 1, orient: 'horizontal', label: 'Lying cage', start: 9 }, { count: 8, columns: 8, orient: 'vertical', label: 'Upright bays', start: 1 }] },
    { id: 'silverstone-ds380', brand: 'SilverStone', name: 'DS380', ssd: 4, groups: [{ count: 8, columns: 1, orient: 'horizontal', label: 'Hot-swap' }] },
    { id: 'silverstone-cs351', brand: 'SilverStone', name: 'CS351', ssd: 0, groups: [{ count: 5, columns: 1, orient: 'horizontal', label: 'Hot-swap' }] },
    { id: 'silverstone-cs381', brand: 'SilverStone', name: 'CS381', ssd: 4, groups: [{ count: 8, columns: 2, orient: 'horizontal', label: 'Hot-swap' }] },
    { id: 'silverstone-cs382', brand: 'SilverStone', name: 'CS382', ssd: 3, groups: [{ count: 8, columns: 2, orient: 'horizontal', label: 'Hot-swap' }] },
    { id: 'fractal-define-r5', brand: 'Fractal Design', name: 'Define R5', ssd: 2, groups: [{ count: 5, columns: 1, orient: 'horizontal', label: 'Top cage' }, { count: 3, columns: 1, orient: 'horizontal', label: 'Bottom cage' }] },
    { id: 'fractal-node-304', brand: 'Fractal Design', name: 'Node 304', ssd: 0, groups: [{ count: 6, columns: 3, orient: 'horizontal', label: '3 brackets of 2' }] },
  ].map((c) => ({ ...c, count: c.groups.reduce((n, g) => n + g.count, 0) }));
  const nasCase = (id) => NAS_CASES.find((c) => c.id === id) || null;
  function mountBays(el, s) {
    let cfg = JSON.parse(JSON.stringify(s.bays || { count: 0, columns: 12, orient: 'vertical', model: '', m2: 0, ssd: 0, slots: {} }));
    if (!cfg.orient) cfg.orient = 'vertical';
    if (cfg.m2 == null) cfg.m2 = 0;
    if (cfg.ssd == null) cfg.ssd = 0;
    // A place is a bay ("3"), an M.2 slot ("m1") or a 2.5" slot ("s1"), all in cfg.slots.
    const slotName = (id) => { const k = String(id)[0], n = String(id).replace(/^[ms]/, '');
      return k === 'm' ? t('M.2 slot {n}', { n }) : k === 's' ? t('2.5" slot {n}', { n }) : t('bay {n}', { n }); };
    let edit = false, picked = null, saveTimer = null;
    const byKey = new Map(s.disks.map((d) => [d.key, d]));
    const bayOf = (key) => Object.keys(cfg.slots).find((b) => cfg.slots[b].key === key);
    const save = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        try { cfg = await api.post('/api/bays', cfg); s.bays = cfg; }
        catch (e) { toast(t('Saving the layout failed: {error}', { error: e.message }), true); }
      }, 300);
    };
    const place = (key, bay) => {
      const from = bayOf(key), occupant = cfg.slots[bay];
      if (from === String(bay)) return;
      // Swap with the disk that was already there; a disk that is no longer in the server is forgotten instead (the moved
      // disk took its place), so it doesn't turn up in the bay this one came from.
      if (from) { if (occupant && byKey.has(occupant.key)) cfg.slots[from] = occupant; else delete cfg.slots[from]; }
      const d = byKey.get(key);
      cfg.slots[bay] = { key, label: d ? diskLabel(d) : (occupant && occupant.key === key ? occupant.label : '') };
      picked = null; save(); draw();
    };
    const unplace = (key) => { const b = bayOf(key); if (b) { delete cfg.slots[b]; save(); } picked = null; draw(); };

    // Chosen disk (click on a bay): details from smartctl in the panel next to the case.
    let sel = null; // { key, name, info, loading, error }
    const hoursText = (h) => (h == null ? '–' : h >= 8766 ? t('{years} years ({hours} hours)', { years: nf.format(h / 8766), hours: nf0.format(h) })
      : h >= 48 ? t('{days} days ({hours} hours)', { days: nf0.format(h / 24), hours: nf0.format(h) }) : t('{hours} hours', { hours: nf0.format(h) }));
    const WATCH = [
      ['reallocated', 'Reallocated sectors', 'Spots the disk had to replace. If this keeps rising, replace the disk.', 'warn'],
      ['pending', 'Pending sectors', 'Spots that could not be read. A bad sign.', 'bad'],
      ['uncorrectable', 'Uncorrectable sectors', 'Data the disk could not recover. ZFS covers this with the other disks.', 'bad'],
      ['reportedUncorrect', 'Reported read errors', 'Read errors the disk reported itself.', 'warn'],
      ['crcErrors', 'CRC errors (cable)', 'Usually a bad SATA cable or connection, not the disk.', 'warn'],
      ['mediaErrors', 'Media errors', 'Errors in the SSD\'s memory.', 'bad'],
    ];
    const panelBox = () => $('#diskPanel', el);
    function renderPanel() {
      const box = panelBox(); if (!box) return;
      box.hidden = !sel;
      const hint = $('#bayHint', el); if (hint) hint.hidden = !!sel;
      if (!sel) { box.innerHTML = ''; return; }
      const d = byKey.get(sel.key), bayNo = bayOf(sel.key);
      if (!d) {
        const slot = cfg.slots[bayNo];
        // Which disk sits here now: one of the disks the server has (also one drawn in another bay), or none.
        const kindOk = (x) => (String(bayNo)[0] === 'm' ? x.transport === 'nvme' : String(bayNo)[0] === 's' ? x.transport !== 'nvme' && !x.rotational : x.transport !== 'nvme');
        const cands = s.disks.filter((x) => x.transport !== 'usb' && kindOk(x)).sort((a, b) => (bayOf(a.key) ? 1 : 0) - (bayOf(b.key) ? 1 : 0));
        box.innerHTML = `<div class="dp-head"><div><h4>${esc(slotName(bayNo))}: ${t('disk missing')}</h4><p class="small muted">${esc(slot ? slot.label : '')}</p></div>
          <button class="cf-del" type="button" data-dp-close aria-label="${t('Close')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
          <p class="small muted">${t('This disk was in this bay, but the server can no longer find it. Is it broken or unplugged? Which disk is in this bay now?')}</p>
          ${cands.length ? `<ul class="dp-here">${cands.map((x) => { const b = bayOf(x.key);
            return `<li><button class="btn sm" type="button" data-dp-here="${esc(x.key)}">${esc(x.name)}</button> <span class="small muted">${esc(diskLabel(x))}${b ? ' · ' + esc(t('now drawn in {bay}', { bay: slotName(b) })) : ''}</span></li>`; }).join('')}</ul>` : ''}
          <button class="btn sm" type="button" data-dp-forget>${t('No disk: leave this bay empty')}</button>`;
        return;
      }
      const head = `<div class="dp-head"><div><h4>${esc(d.name)}${bayNo ? ` <span class="muted">· ${esc(slotName(bayNo))}</span>` : ''}</h4>
          <p class="small muted">${esc([sel.info && sel.info.family, (sel.info && sel.info.model) || d.model].filter(Boolean).join(' · '))}</p></div>
          <button class="cf-del" type="button" data-dp-close aria-label="${t('Close')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`;
      if (sel.loading) { box.innerHTML = head + `<p class="muted small">${t('Reading SMART…')}</p>`; return; }
      if (sel.error) { box.innerHTML = head + `<p class="small temp-bad">${esc(sel.error)}</p><button class="btn sm" type="button" data-dp-retry>${t('Try again')}</button>`; return; }
      const i = sel.info;
      if (i.sleeping) {
        box.innerHTML = head + `<p class="small">${t('The disk is asleep to save power. Reading it wakes it up; afterwards it goes back to sleep by itself.')}</p>
          <button class="btn sm" type="button" data-dp-wake>${t('Read anyway')}</button>`;
        return;
      }
      const kind = d.transport === 'nvme' ? 'NVMe' : !d.rotational ? 'SSD' : i.rpm ? t('HDD, {rpm} rpm', { rpm: i.rpm }) : 'HDD';
      const tc = i.temp == null ? '' : i.temp >= 50 ? 'temp-bad' : i.temp >= 45 ? 'temp-warn' : 'temp-ok';
      const watch = WATCH.filter(([k]) => i.watch[k] != null && (i.watch[k] > 0 || ['reallocated', 'pending', 'uncorrectable', 'crcErrors', 'mediaErrors'].includes(k)))
        .map(([k, label, help, lvl]) => `<li title="${esc(t(help))}"><span>${t(label)}</span><b class="${i.watch[k] > 0 ? 'temp-' + lvl : 'temp-ok'}">${nf0.format(i.watch[k])}</b></li>`).join('');
      const nv = i.nvme;
      const nvRows = nv ? [
        [t('Wear'), nv.percentUsed != null ? nv.percentUsed + '%' : '–', nv.percentUsed >= 100 ? 'temp-bad' : nv.percentUsed >= 80 ? 'temp-warn' : 'temp-ok'],
        [t('Spare'), nv.spare != null ? nv.spare + '%' : '–', nv.spare != null && nv.spareThreshold != null && nv.spare <= nv.spareThreshold ? 'temp-bad' : 'temp-ok'],
        [t('Written'), nv.written != null ? bytes(nv.written) : '–', ''],
        [t('Unsafe shutdowns'), nv.unsafeShutdowns != null ? nf0.format(nv.unsafeShutdowns) + '×' : '–', ''],
      ].map(([k, v, c]) => `<li><span>${k}</span><b class="${c}">${esc(v)}</b></li>`).join('') : '';
      const RES = { ok: 'passed', failed: 'failed', aborted: 'aborted', interrupted: 'interrupted', fatal: 'error', running: 'in progress', unknown: 'unknown' };
      const running = i.testRunning;
      box.innerHTML = head + `
        <div class="dp-badges">
          <span class="pill ${i.smartOk === false ? 'bad' : i.smartOk ? 'ok' : ''}">${i.smartOk === false ? t('SMART: problem') : i.smartOk ? t('SMART: OK') : t('SMART: unknown')}</span>
          ${i.temp != null ? `<span class="pill ${tc.replace('temp-', '')}">${i.temp} °C</span>` : ''}
          ${d.pool ? `<span class="pill">${esc(d.pool)}${d.role && d.role !== 'data' ? ' · ' + esc(d.role) : ''}${d.state && d.state !== 'ONLINE' ? ' · ' + esc(d.state.toLowerCase()) : ''}</span>` : ''}
        </div>
        <dl class="kv dp-kv">
          <dt>${t('On')}</dt><dd>${esc(hoursText(i.powerOnHours))}</dd>
          <dt>${t('Power cycles')}</dt><dd>${i.powerCycles != null ? nf0.format(i.powerCycles) : '–'}</dd>
          <dt>${t('Size')}</dt><dd>${bytes(i.size || d.size)}</dd>
          <dt>${t('Type')}</dt><dd>${esc([kind, i.formFactor].filter(Boolean).join(' · '))}</dd>
          ${i.link ? `<dt>${t('Interface')}</dt><dd>${esc(i.link)}</dd>` : ''}
          <dt>${t('Serial number')}</dt><dd><code>${esc(i.serial || d.serial || '–')}</code></dd>
          ${i.firmware ? `<dt>${t('Firmware')}</dt><dd>${esc(i.firmware)}</dd>` : ''}
          ${d.pool ? `<dt>${t('ZFS errors')}</dt><dd class="${d.errors ? 'temp-bad' : ''}">${nf0.format(d.errors || 0)}</dd>` : ''}
          ${i.errorLog ? `<dt>${t('Error log')}</dt><dd class="temp-warn">${t('{n} errors reported', { n: i.errorLog })}</dd>` : ''}
        </dl>
        ${watch || nvRows ? `<h4 class="dp-sub">${t('Health')}</h4><ul class="dp-watch">${nvRows}${watch}</ul>` : ''}
        <h4 class="dp-sub">${t('Self-test')}</h4>
        ${running ? `<p class="small">${running.remaining != null ? t('Test running: {n}% to go.', { n: running.remaining }) : t('A test is running.')}</p>` : ''}
        ${i.tests.length ? `<ul class="dp-tests">${i.tests.slice(0, 3).map((x) => `<li><span>${esc(x.type)}</span>
            <b class="${x.result === 'ok' ? 'temp-ok' : x.result === 'running' ? '' : 'temp-bad'}">${t(RES[x.result] || x.result)}</b>
            <span class="muted">${x.hours != null ? t('at {hours} hours', { hours: nf0.format(x.hours) }) : ''}</span></li>`).join('')}</ul>`
          : `<p class="small muted">${t('No self-test done yet.')}</p>`}
        <div class="btn-row" style="margin-top:8px">
          <button class="btn sm" type="button" data-dp-test="short"${running ? ' disabled' : ''}>${t('Short test')}${i.testMinutes && i.testMinutes.short ? ' (' + t('{n} min', { n: i.testMinutes.short }) + ')' : ''}</button>
          <button class="btn sm" type="button" data-dp-test="long"${running ? ' disabled' : ''}>${t('Long test')}${i.testMinutes && i.testMinutes.long ? ' (' + t('{n} min', { n: i.testMinutes.long }) + ')' : ''}</button>
        </div>
        <p class="small muted" style="margin-top:6px">${t('A test checks the disk while it keeps working normally. The long test takes hours.')}</p>
        ${i.attributes.length ? `<details class="adv dp-attrs"><summary>${t('All SMART values ({n})', { n: i.attributes.length })}</summary>
          <ul class="attr-list">${i.attributes.map((a) => `<li class="${a.failing ? 'temp-bad' : ''}">
            <span class="attr-name"><span class="muted">${a.id}</span> ${esc(a.name)}</span>
            <span class="attr-vals"><span><i>${t('Value')}</i> ${esc(a.value)}</span><span><i>${t('Threshold')}</i> ${esc(a.thresh)}</span><span><i>Raw</i> ${esc(a.raw)}</span></span>
          </li>`).join('')}</ul></details>` : ''}`;
    }
    let testTimer = null;
    async function loadDisk(wake = false, quiet = false) {
      clearTimeout(testTimer);
      const d = byKey.get(sel.key); if (!d) { renderPanel(); return; }
      const key = sel.key;
      if (!quiet) { sel.loading = true; sel.error = null; renderPanel(); }
      try { const info = await api.get('/api/disks/' + encodeURIComponent(d.name) + (wake ? '?wake=1' : '')); if (sel && sel.key === key) { sel.info = info; sel.loading = false; } }
      catch (e) { if (sel && sel.key === key) { sel.error = e.message; sel.loading = false; } }
      renderPanel();
      // If a test is running, refresh every 10 s while the window is open.
      if (sel && sel.key === key && sel.info && sel.info.testRunning) testTimer = setTimeout(() => { if (el.isConnected && sel && sel.key === key) loadDisk(false, true); }, 10000);
    }
    // Clicking the same disk again: panel closed and nothing selected anymore.
    function selectDisk(key) {
      clearTimeout(testTimer);
      sel = sel && sel.key === key ? null : { key, info: null, loading: false, error: null };
      $$('[data-bay]', el).forEach((b) => { if (b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', String(!!(sel && cfg.slots[b.dataset.bay] && cfg.slots[b.dataset.bay].key === sel.key))); });
      if (sel) { loadDisk(); const box = $('#diskPanel', el); if (box) box.scrollIntoView({ block: 'nearest' }); }
      else renderPanel();
    }

    // Labels on a drawer: the pool (each pool its own colour, with the role if it isn't a plain data disk) and the temperature.
    const poolNames = (s.pools || []).map((p) => p.name);
    const tags = (d) => {
      const pool = d.pool ? `<span class="tag pool p${(poolNames.indexOf(d.pool) % 5) + 1}">${esc(d.pool)}${d.role && d.role !== 'data' ? ' · ' + esc(d.role) : ''}</span>`
        : d.boot ? `<span class="tag boot" title="${esc(t('Debian starts from this disk'))}">${t('Boot drive')}</span>`
        : `<span class="tag">${t('No pool')}</span>`;
      const tc = d.temp == null ? 'sleep' : d.temp >= 50 ? 'bad' : d.temp >= 45 ? 'warn' : 'ok';
      return pool + `<span class="tag temp ${tc}">${d.temp != null ? d.temp + ' °C' : t('Standby')}</span>`;
    };
    async function runTest(type, btn) {
      const d = sel && byKey.get(sel.key); if (!d) return;
      btn.disabled = true;
      try {
        const r = await api.post('/api/disks/' + encodeURIComponent(d.name) + '/test', { type });
        toast(t(type === 'short' ? 'Short test started on {disk}.' : 'Long test started on {disk}.', { disk: d.name }) + (r.minutes ? ' ' + t('Done in about {n} minutes.', { n: r.minutes }) : ''));
        loadDisk();
      } catch (e) { toast(e.message, true); btn.disabled = false; }
    }
    const kindOf = (d) => (d.transport === 'nvme' ? 'NVMe' : d.rotational ? 'HDD' : 'SSD');
    // The blocks of bays: the case's groups, or one grid of count × columns. first = the number of its first bay.
    const bayGroups = () => {
      const list = Array.isArray(cfg.groups) && cfg.groups.reduce((n, g) => n + g.count, 0) === cfg.count ? cfg.groups : [{ count: cfg.count, columns: cfg.columns, orient: cfg.orient }];
      // A group's own start number (the N5's cage on the left is 9–12), otherwise the numbers run on.
      let first = 1;
      return list.map((g) => { const out = { ...g, first: Number.isInteger(g.start) ? g.start : first }; first += g.count; return out; });
    };
    // A 2.5" SATA SSD in a 3.5" bay: the drawer stays the same size, with the small SSD on an adapter in it.
    const isSsd = (d) => d && d.transport !== 'nvme' && !d.rotational;
    const bayCard = (n) => {
      const slot = cfg.slots[n], d = slot && byKey.get(slot.key), st = slot ? bayState(d) : 'vacant';
      const title = !slot ? t('Bay {n}: empty', { n }) : d ? t('Bay {n}: {disk}', { n, disk: d.name }) : t('Bay {n}: disk missing', { n });
      const head = `<span class="tray-top"><span class="bay-no">${n}</span><span class="tray-leds" aria-hidden="true"><i class="led"></i></span></span>`;
      return `<button type="button" class="bay ${st}${slot && picked === slot.key ? ' picked' : ''}" data-bay="${n}"
          ${slot ? `data-key="${esc(slot.key)}"` : ''} aria-label="${esc(title)}"${edit ? '' : slot ? ` aria-pressed="${!!(sel && sel.key === slot.key)}"` : ' tabindex="-1"'}>
        ${!slot ? `<span class="slot-hole">${head}<span class="bay-empty">${edit ? t('Drop a disk here') : t('Empty')}</span></span>`
          : `<span class="tray">${head}${isSsd(d) ? `<span class="tray-ssd" aria-hidden="true"><span class="tray-ssd-drive">2.5″ SSD</span></span>` : '<span class="tray-vents" aria-hidden="true"></span>'}
            ${d ? `<span class="tray-info"><b class="bay-name">${esc(d.name)}</b>
                <span class="bay-sub" title="${esc(diskLabel(d))}">${esc(d.model || '')}</span>
                <span class="bay-sub">${esc(bytes(d.size))}</span><span class="bay-sub">${esc(kindOf(d))}</span></span>
              <span class="tray-tags">${tags(d)}</span>`
            : `<span class="tray-info"><b class="bay-name">${t('Disk missing')}</b><span class="bay-sub" title="${esc(slot.label)}">${esc(slot.label)}</span></span>`}
            <span class="tray-handle" aria-hidden="true"></span></span>`}
      </button>`;
    };
    // M.2 slot: a horizontal circuit board with chips and a gold-coloured connector.
    const m2Card = (n) => {
      const id = 'm' + n, slot = cfg.slots[id], d = slot && byKey.get(slot.key), st = slot ? bayState(d) : 'vacant';
      const title = !slot ? t('M.2 slot {n}: empty', { n }) : d ? t('M.2 slot {n}: {disk}', { n, disk: d.name }) : t('M.2 slot {n}: disk missing', { n });
      return `<button type="button" class="m2 ${st}${slot && picked === slot.key ? ' picked' : ''}" data-bay="${id}"
          ${slot ? `data-key="${esc(slot.key)}"` : ''} aria-label="${esc(title)}"${edit ? '' : slot ? ` aria-pressed="${!!(sel && sel.key === slot.key)}"` : ' tabindex="-1"'}>
        <span class="m2-label">M.2 ${n}</span>
        ${!slot ? `<span class="m2-empty">${edit ? t('Drop an NVMe here') : t('Empty')}</span>`
          : `<span class="m2-stick"><span class="m2-gold" aria-hidden="true"></span><span class="m2-chip" aria-hidden="true"></span>
            <span class="m2-info"><b class="bay-name">${d ? esc(d.name) : t('Disk missing')}</b>
              <span class="bay-sub" title="${esc(d ? diskLabel(d) : slot.label)}">${esc(d ? [d.model, bytes(d.size)].filter(Boolean).join(' · ') : slot.label)}</span></span>
            ${d ? `<span class="m2-tags">${tags(d)}</span>` : ''}
            <span class="tray-leds" aria-hidden="true"><i class="led"></i></span><span class="m2-notch" aria-hidden="true"></span></span>`}
      </button>`;
    };
    // 2.5" slot: a horizontal, narrow drawer (like the hot-swap slots for SSDs).
    const ssdCard = (n) => {
      const id = 's' + n, slot = cfg.slots[id], d = slot && byKey.get(slot.key), st = slot ? bayState(d) : 'vacant';
      const title = !slot ? t('2.5" slot {n}: empty', { n }) : d ? t('2.5" slot {n}: {disk}', { n, disk: d.name }) : t('2.5" slot {n}: disk missing', { n });
      return `<button type="button" class="sff ${st}${slot && picked === slot.key ? ' picked' : ''}" data-bay="${id}"
          ${slot ? `data-key="${esc(slot.key)}"` : ''} aria-label="${esc(title)}"${edit ? '' : slot ? ` aria-pressed="${!!(sel && sel.key === slot.key)}"` : ' tabindex="-1"'}>
        ${!slot ? `<span class="sff-hole"><span class="sff-no">${n}</span><span class="sff-empty">${edit ? t('Drop an SSD here') : t('Empty')}</span></span>`
          : `<span class="sff-tray"><span class="sff-no">${n}</span><span class="sff-vents" aria-hidden="true"></span>
            <span class="sff-info"><b class="bay-name">${d ? esc(d.name) : t('Disk missing')}</b>
              <span class="bay-sub" title="${esc(d ? diskLabel(d) : slot.label)}">${esc(d ? bytes(d.size) : slot.label)}</span></span>
            ${d ? `<span class="sff-tags">${tags(d)}</span>` : ''}
            <span class="tray-leds" aria-hidden="true"><i class="led"></i></span><span class="sff-handle" aria-hidden="true"></span></span>`}
      </button>`;
    };
    const draw = () => {
      const unplaced = s.disks.filter((d) => !bayOf(d.key));
      if (!cfg.count && !edit) {
        el.innerHTML = `<h3>${t('Drive bays')} ${hint(t('Give your case its number of bays and drag your disks to the right place. That way you see right away which disk to replace.'))}</h3>
          <div class="btn-row" style="margin-top:10px"><button class="btn sm" type="button" data-bay-edit>${t('Set up bays')}</button></div>`;
        return;
      }
      el.innerHTML = `
        <div class="bays-head"><h3>${t('Drive bays')}</h3>
          <button class="btn sm${edit ? ' primary' : ''}" type="button" data-bay-edit>${edit ? t('Ready') : t('Edit layout')}</button></div>
        ${edit ? `<div class="bays-cfg">
            <label class="fld bays-case"><span>${t('Case')}</span><select class="field" data-bay-case>
              <option value="">${t('My own layout')}</option>
              ${[...new Set(NAS_CASES.map((c) => c.brand))].map((b) => `<optgroup label="${esc(b)}">${NAS_CASES.filter((c) => c.brand === b).map((c) => `<option value="${esc(c.id)}"${cfg.model === c.id ? ' selected' : ''}>${esc(c.brand + ' ' + c.name)} · ${esc(t('{n} bays', { n: c.count }))}</option>`).join('')}</optgroup>`).join('')}
            </select></label>
            <label class="fld bays-orient"><span>${t('Drawers')}</span><select class="field" data-bay-cfg="orient">
              <option value="vertical"${cfg.orient !== 'horizontal' ? ' selected' : ''}>${t('Upright, side by side')}</option>
              <option value="horizontal"${cfg.orient === 'horizontal' ? ' selected' : ''}>${t('Lying, stacked')}</option></select></label>
            <label class="fld"><span>${t('Number of bays')}</span><input class="field" type="number" min="1" max="60" step="1" data-bay-cfg="count" value="${cfg.count}"></label>
            <label class="fld"><span>${t('Bays per row')}</span><input class="field" type="number" min="1" max="12" step="1" data-bay-cfg="columns" value="${cfg.columns}"></label>
            <label class="fld"><span>${t('2.5" slots')}</span><input class="field" type="number" min="0" max="16" step="1" data-bay-cfg="ssd" value="${cfg.ssd}"></label>
            <label class="fld"><span>${t('M.2 slots')}</span><input class="field" type="number" min="0" max="8" step="1" data-bay-cfg="m2" value="${cfg.m2}"></label>
          </div>
          <p class="muted small">${t('Drag a disk to a bay. On a full bay the two swap places. Can\'t drag? Tap a disk and then a bay.')}</p>` : ''}
        <div class="bays-wrap"><div class="nas">
          <div class="nas-top"><span class="nas-name">${esc((S.overview && S.overview.hostname) || 'MajaOS')}${nasCase(cfg.model) ? `<span class="nas-model"> · ${esc(nasCase(cfg.model).brand + ' ' + nasCase(cfg.model).name)}</span>` : ''}</span>
            <span class="nas-power" title="${t('On')}"><i class="led"></i></span></div>
          <div class="bay-groups${cfg.groupsDir === 'row' && bayGroups().length > 1 ? ' row' : ''}">${bayGroups().map((g) => `<div class="bay-group">
            ${g.label && bayGroups().length > 1 ? `<div class="bay-group-label">${esc(t(g.label))}</div>` : ''}
            <div class="bay-grid${g.orient === 'horizontal' ? ' horizontal' : ''}" style="--bay-cols:${g.columns}">${Array.from({ length: g.count }, (_, i) => bayCard(g.first + i)).join('')}</div></div>`).join('')}</div>
          ${cfg.ssd ? `<div class="sff-row">${Array.from({ length: cfg.ssd }, (_, i) => ssdCard(i + 1)).join('')}</div>` : ''}
          ${cfg.m2 ? `<div class="m2-row">${Array.from({ length: cfg.m2 }, (_, i) => m2Card(i + 1)).join('')}</div>` : ''}
        </div></div>
        ${edit ? '' : '<div class="disk-panel" id="diskPanel" aria-live="polite" hidden></div>'}
        ${edit ? '' : `<p class="muted small" id="bayHint">${t('Click a bay to see the disk\'s details: hours, SMART, temperature and self-tests.')} ${t('Drag a disk to another bay to move it; on a full bay the two swap places.')}</p>`}
        ${edit ? `<div class="bay-pool${picked && bayOf(picked) ? ' droppable' : ''}" data-unplace>
            <span class="muted small">${unplaced.length ? t('Not in a bay yet (drag a disk here to take it out of its bay):') : t('All disks are in a bay. Drag one here to take it out of its bay.')}</span>
            <div class="bay-chips">${unplaced.map((d) => `<button type="button" class="bay-chip ${bayState(d)}${picked === d.key ? ' picked' : ''}" data-key="${esc(d.key)}">
              <span class="bay-led" aria-hidden="true"></span><b>${esc(d.name)}</b> <span class="muted">${esc([d.model, bytes(d.size)].filter(Boolean).join(' · '))}</span>${tags(d)}</button>`).join('')}</div>
          </div>`
        : unplaced.length ? `<p class="muted small" style="margin-top:8px">${t(unplaced.length === 1 ? '{n} disk is not in a bay yet:' : '{n} disks are not in a bay yet:', { n: unplaced.length })}
            ${unplaced.map((d) => `<button type="button" class="link-btn" data-dp-disk="${esc(d.key)}" data-key="${esc(d.key)}">${esc(d.name)}</button>`).join(', ')}</p>` : ''}
        ${edit ? '' : `<div class="bay-pool bay-out" data-unplace><span class="muted small">${t('Drop the disk here to take it out of its bay.')}</span></div>`}`;
      renderPanel();
    };
    draw();

    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-bay-edit]')) {
        if (!edit && !cfg.count) {
          const nvme = s.disks.filter((d) => d.transport === 'nvme').length, sata = s.disks.filter((d) => d.transport !== 'nvme' && !d.rotational).length;
          cfg.count = Math.max(1, s.disks.length - nvme - sata); cfg.m2 = nvme; cfg.ssd = sata;
          cfg.columns = Math.min(12, cfg.count); // by default all bays next to each other on one row
          save();
        }
        edit = !edit; picked = null; draw(); return;
      }
      if (!edit) {
        if (e.target.closest('[data-dp-close]')) { sel = null; draw(); return; }
        // A missing disk's bay: put a disk the server has in it, or forget the missing one (the drawing only; no pool changes).
        const here = e.target.closest('[data-dp-here]');
        if (here && sel) { const b = bayOf(sel.key); if (b) { const key = here.dataset.dpHere; sel = null; place(key, b); selectDisk(key); } return; }
        if (e.target.closest('[data-dp-forget]') && sel) { const key = sel.key; sel = null; unplace(key); return; }
        if (e.target.closest('[data-dp-retry]')) { loadDisk(); return; }
        if (e.target.closest('[data-dp-wake]')) { loadDisk(true); return; }
        const tb = e.target.closest('[data-dp-test]');
        if (tb) { runTest(tb.dataset.dpTest, tb); return; }
        const pick = e.target.closest('[data-dp-disk]'); if (pick) { selectDisk(pick.dataset.dpDisk); return; }
        const bv = e.target.closest('[data-bay]'); const slot = bv && cfg.slots[bv.dataset.bay];
        if (slot) selectDisk(slot.key);
        return;
      }
      const bay = e.target.closest('[data-bay]'), chip = e.target.closest('.bay-chip');
      if (chip) { picked = picked === chip.dataset.key ? null : chip.dataset.key; draw(); return; }
      if (bay) {
        const slot = cfg.slots[bay.dataset.bay];
        if (picked) place(picked, bay.dataset.bay);
        else if (slot) { picked = slot.key; draw(); }
        return;
      }
      if (e.target.closest('[data-unplace]') && picked) unplace(picked);
    });
    el.addEventListener('change', (e) => {
      // A case from the list: its bays, drawers and 2.5" slots; disks in bays that no longer exist come out of them.
      if (e.target.matches('[data-bay-case]')) {
        const c = nasCase(e.target.value);
        cfg.model = c ? c.id : '';
        if (!c) { delete cfg.groups; delete cfg.groupsDir; }
        if (c) {
          Object.assign(cfg, { count: c.count, columns: c.groups[0].columns, orient: c.groups[0].orient, ssd: c.ssd, groups: c.groups.map((g) => ({ ...g })), groupsDir: c.groupsDir || 'column' });
          Object.keys(cfg.slots).forEach((b) => { const x = b.match(/^([ms]?)(\d+)$/); if (x && ((x[1] === '' && Number(x[2]) > c.count) || (x[1] === 's' && Number(x[2]) > c.ssd))) delete cfg.slots[b]; });
        }
        save(); draw(); return;
      }
      if (e.target.dataset.bayCfg === 'orient') { cfg.orient = e.target.value === 'horizontal' ? 'horizontal' : 'vertical'; cfg.model = ''; delete cfg.groups; save(); draw(); return; }
      const k = e.target.dataset.bayCfg; if (!k) return;
      const v = Math.round(Number(e.target.value));
      if (k === 'count' && !(v >= 1 && v <= 60)) { toast(t('Choose between 1 and 60 bays.'), true); draw(); return; }
      if (k === 'columns' && !(v >= 1 && v <= 12)) { toast(t('Choose between 1 and 12 columns.'), true); draw(); return; }
      if (k === 'm2' && !(v >= 0 && v <= 8)) { toast(t('Choose between 0 and 8 M.2 slots.'), true); draw(); return; }
      if (k === 'ssd' && !(v >= 0 && v <= 16)) { toast(t('Choose between 0 and 16 2.5" slots.'), true); draw(); return; }
      // If all bays were on one row, that stays so with more or fewer bays.
      if (k === 'count' && cfg.columns === Math.min(12, cfg.count)) cfg.columns = Math.min(12, v);
      const prefix = { count: '', m2: 'm', ssd: 's' }[k];
      if (prefix != null) Object.keys(cfg.slots).forEach((b) => { const x = b.match(/^([ms]?)(\d+)$/); if (x && x[1] === prefix && Number(x[2]) > v) delete cfg.slots[b]; });
      cfg[k] = v; if (k !== 'm2') { cfg.model = ''; if (k !== 'ssd') delete cfg.groups; } save(); draw();
    });
    // Dragging with pointer events (also without Edit layout): the browser's own drag and drop doesn't start on a
    // button in every browser (Firefox). Mouse: move 5 px. Touch: hold the disk a moment, then drag (a quick swipe scrolls).
    let pd = null, swallowClick = false;
    const dropAt = (x, y) => { const t2 = document.elementFromPoint(x, y); const tg = t2 && t2.closest('[data-bay], [data-unplace]'); return tg && el.contains(tg) ? tg : null; };
    const dragCleanup = () => {
      if (pd) { clearTimeout(pd.timer); if (pd.ghost) pd.ghost.remove(); if (pd.src) pd.src.classList.remove('dragging'); }
      pd = null; el.classList.remove('bays-dragging'); $$('.over', el).forEach((x) => x.classList.remove('over'));
      window.removeEventListener('pointermove', onBayMove); window.removeEventListener('pointerup', onBayUp); window.removeEventListener('pointercancel', onBayCancel);
    };
    const beginDrag = () => {
      const r = pd.src.getBoundingClientRect(), g = pd.src.cloneNode(true);
      g.removeAttribute('id'); g.classList.add('bay-ghost'); g.setAttribute('aria-hidden', 'true');
      Object.assign(g.style, { position: 'fixed', left: '0px', top: '0px', width: r.width + 'px', height: r.height + 'px', margin: '0', pointerEvents: 'none', zIndex: '1000' });
      el.appendChild(g); // inside the window: a modal dialog sits above everything outside it
      const o = g.getBoundingClientRect(); // a transformed parent moves "fixed": correct for it
      pd.ghost = g; pd.ox = o.left; pd.oy = o.top; pd.dx = pd.x - r.left; pd.dy = pd.y - r.top; pd.started = true;
      pd.src.classList.add('dragging'); if (bayOf(pd.key)) el.classList.add('bays-dragging');
      picked = pd.key;
    };
    const moveGhost = (x, y) => {
      pd.ghost.style.transform = `translate(${x - pd.dx - pd.ox}px, ${y - pd.dy - pd.oy}px)`;
      const tg = dropAt(x, y);
      $$('.over', el).forEach((n) => { if (n !== tg) n.classList.remove('over'); }); if (tg) tg.classList.add('over');
    };
    function onBayMove(e) {
      if (!pd || e.pointerId !== pd.id) return;
      const far = Math.hypot(e.clientX - pd.x, e.clientY - pd.y);
      if (!pd.started) {
        if (pd.touch) { if (far > 8) dragCleanup(); return; } // moved before the hold: it's a scroll
        if (far < 5) return;
        beginDrag();
      }
      e.preventDefault(); moveGhost(e.clientX, e.clientY);
    }
    function onBayUp(e) {
      if (!pd || e.pointerId !== pd.id) return;
      if (!pd.started) { dragCleanup(); return; }
      const key = pd.key, tg = dropAt(e.clientX, e.clientY);
      swallowClick = true; setTimeout(() => { swallowClick = false; }, 0);
      dragCleanup(); picked = null;
      if (tg && tg.dataset.bay) place(key, tg.dataset.bay); else if (tg) unplace(key); else draw();
    }
    function onBayCancel() { const was = pd && pd.started; dragCleanup(); if (was) { picked = null; draw(); } }
    el.addEventListener('pointerdown', (e) => {
      const src = e.target.closest('[data-key]');
      if (!src || pd || (e.pointerType === 'mouse' && e.button !== 0)) return;
      pd = { id: e.pointerId, src, key: src.dataset.key, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', started: false };
      if (pd.touch) pd.timer = setTimeout(() => { if (pd && !pd.started) { beginDrag(); moveGhost(pd.x, pd.y); if (navigator.vibrate) navigator.vibrate(10); } }, 350);
      window.addEventListener('pointermove', onBayMove, { passive: false });
      window.addEventListener('pointerup', onBayUp); window.addEventListener('pointercancel', onBayCancel);
    });
    // While a touch drag runs the page must not scroll (and the browser not cancel the pointer).
    el.addEventListener('touchmove', (e) => { if (pd && pd.started) e.preventDefault(); }, { passive: false });
    el.addEventListener('contextmenu', (e) => { if (pd) e.preventDefault(); });
    el.addEventListener('dragstart', (e) => e.preventDefault());
    el.addEventListener('click', (e) => { if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false; } }, true);
  }

  /* --- create a pool: choose disks and layout, with right away the storage it gives */
  const POOL_LAYOUTS = [
    ['stripe', 'Stripe', 1, 'All the space, but no protection: if one disk fails, you lose everything.'],
    ['mirror', 'Mirror', 2, 'Every disk holds the same data. Very safe, but you get the space of one disk.'],
    ['raidz1', 'RAID-Z1', 3, 'Like RAID 5: one disk may fail. Good for 3 to 5 disks.'],
    ['raidz2', 'RAID-Z2', 4, 'Like RAID 6: two disks may fail. Recommended from 6 disks or with large disks.'],
    ['raidz3', 'RAID-Z3', 5, 'Three disks may fail. For many large disks.'],
    ['mirrors', 'Mirror pairs (RAID 10)', 4, 'Pairs of two: fast, and one disk per pair may fail. An even number of disks.'],
  ];
  // Same calculation as capacity() in lib/zpool.js.
  function poolCapacity(layout, sizes) {
    const n = sizes.length, L = POOL_LAYOUTS.find((x) => x[0] === layout);
    if (!L || n < L[2] || (layout === 'mirrors' && n % 2)) return null;
    const raw = sizes.reduce((a, b) => a + b, 0), min = Math.min(...sizes);
    let usable, unused = 0;
    if (layout === 'stripe') usable = raw;
    else if (layout === 'mirrors') { const x = [...sizes].sort((a, b) => b - a); usable = 0; for (let i = 0; i < n; i += 2) usable += Math.min(x[i], x[i + 1]); unused = raw / 2 - usable; }
    else { usable = ({ mirror: 1, raidz1: n - 1, raidz2: n - 2, raidz3: n - 3 })[layout] * min; unused = sizes.reduce((a, b) => a + b - min, 0); }
    const slop = Math.min(Math.max(usable / 32, 128 * 1048576), 128 * 1073741824);
    const failures = ({ stripe: 0, mirror: n - 1, raidz1: 1, raidz2: 2, raidz3: 3, mirrors: 1 })[layout];
    return { raw, usable: Math.max(0, usable - slop), redundancy: Math.max(0, raw - usable - unused), unused, failures };
  }
  const suggestLayout = (n) => (n <= 1 ? 'stripe' : n === 2 ? 'mirror' : n <= 5 ? 'raidz1' : 'raidz2');
  // Plain-language pool layouts for beginners (keys are translation keys for title and description).
  const BEGINNER_POOL_LAYOUT = {
    stripe: ['Maximum space', 'Uses all disk space. If that disk breaks, you can lose everything on it.'],
    mirror: ['Safe copy on two disks', 'Both disks hold the same files. One can fail and your data is still there. You only get the space of one disk.'],
    raidz1: ['Protected (good for most homes)', 'Spreads your files across the disks. Usually one disk can fail without losing your photos and apps.'],
    raidz2: ['Extra protection', 'Two disks can fail before your files are at risk. Good when you have many disks or very important data.'],
  };
  function beginnerPoolLayoutChoices(n) {
    if (n < 1) return [];
    const rec = suggestLayout(n);
    const keys = [];
    const add = (key) => {
      const L = POOL_LAYOUTS.find((x) => x[0] === key);
      if (!L || n < L[2] || keys.includes(key)) return;
      keys.push(key);
    };
    add(rec);
    if (n >= 4) add('raidz2');
    if (n >= 3) add('raidz1');
    if (n >= 2) add('mirror');
    if (n > 1) add('stripe');
    const out = [];
    for (const key of keys) {
      if (out.length >= 3) break;
      out.push({ key, recommended: key === rec });
    }
    return out;
  }
  function beginnerPoolLayoutCopy(key, recommended) {
    const pair = BEGINNER_POOL_LAYOUT[key];
    if (!pair) return { title: t(POOL_LAYOUTS.find((x) => x[0] === key)[1]), desc: '' };
    const title = recommended ? t('Recommended for you') : t(pair[0]);
    const desc = t(pair[1]) + (recommended ? ' ' + t('This is what we suggest for the disks you selected.') : '');
    return { title, desc };
  }
  function beginnerPoolSafetyLine(c, diskCount) {
    if (!c.failures) return t('If this disk stops working, you can lose everything on it. Back up important files elsewhere.');
    if (c.failures === 1) return t('If one disk stops working, your files on this pool should still be OK.');
    return t('If up to {n} disks stop working, your files on this pool should still be OK.', { n: c.failures });
  }

  const POOL_DISK_SVG_HDD = '<svg viewBox="0 0 72 96" class="pool-disk-art" aria-hidden="true"><rect x="6" y="10" width="60" height="76" rx="8" fill="var(--glass)" stroke="currentColor" stroke-opacity=".18"/><rect x="14" y="18" width="44" height="52" rx="4" fill="currentColor" fill-opacity=".05"/><path d="M16 70h40" stroke="currentColor" stroke-opacity=".12"/><circle cx="54" cy="78" r="4" fill="var(--accent)" opacity=".5"/></svg>';
  const POOL_DISK_SVG_SSD = '<svg viewBox="0 0 72 72" class="pool-disk-art pool-disk-art-ssd" aria-hidden="true"><rect x="8" y="14" width="56" height="44" rx="6" fill="var(--glass)" stroke="currentColor" stroke-opacity=".18"/><rect x="14" y="20" width="44" height="32" rx="3" fill="currentColor" fill-opacity=".06"/></svg>';
  const POOL_DISK_SVG_NVME = '<svg viewBox="0 0 72 48" class="pool-disk-art pool-disk-art-nvme" aria-hidden="true"><rect x="10" y="8" width="52" height="32" rx="4" fill="var(--glass)" stroke="currentColor" stroke-opacity=".18"/><rect x="16" y="14" width="20" height="20" rx="2" fill="currentColor" fill-opacity=".08"/><path d="M42 18h14v4H42zM42 26h10v2H42z" fill="currentColor" fill-opacity=".15"/></svg>';
  function poolDiskArt(d) {
    if (d.transport === 'nvme') return POOL_DISK_SVG_NVME;
    return d.rotational ? POOL_DISK_SVG_HDD : POOL_DISK_SVG_SSD;
  }
  function poolSpaceBarHtml(c, beginner) {
    const pct = (v) => (c.raw ? Math.max(0, (v / c.raw) * 100) : 0);
    const wU = pct(c.usable), wR = pct(c.redundancy), wX = pct(c.unused);
    const fileLab = beginner ? t('Your files') : t('Usable');
    const safeLab = beginner ? t('Safety reserve') : t('Protection');
    const unusedLab = t('Unused');
    return `<div class="pool-bar" role="img" aria-hidden="true"><span class="u" style="width:${wU}%"></span><span class="r" style="width:${wR}%"></span>${wX > 0.5 ? `<span class="x" style="width:${wX}%"></span>` : ''}</div>
      <ul class="pool-bar-legend">
        <li><i class="u"></i><span>${esc(fileLab)}</span><b>${esc(bytes(c.usable))}</b></li>
        ${c.redundancy > 1e6 ? `<li><i class="r"></i><span>${esc(safeLab)}</span><b>${esc(bytes(c.redundancy))}</b></li>` : ''}
        ${c.unused > 1e9 ? `<li><i class="x"></i><span>${esc(unusedLab)}</span><b>${esc(bytes(c.unused))}</b></li>` : ''}
      </ul>`;
  }

  // Add disks to a ZFS pool (lib/expand.js). Nothing is added until the user ticks the disks and types the pool's name.
  const EXPAND_MODES = {
    stripe: ['More space', 'The disks are added next to the others. Still no protection: if one disk fails, you lose the whole pool.'],
    mirrors: ['A new mirror pair', 'Two disks that copy each other are added. More space, the same protection. Choose the disks in pairs.'],
    copy: ['An extra copy', 'The disk becomes one more copy in the mirror. No more space, but one more disk may fail.'],
    raidz: ['One more disk in RAID-Z', 'ZFS spreads the data over the new disk in the background, which takes hours. One disk at a time.'],
  };
  async function poolExpandWindow(name, pools) {
    openWindow(t('Add disks to {name}', { name }), `<p class="lead">${t('Looking for disks…')}</p>`);
    $('#winBody').classList.add('ex-win');
    let o;
    try { o = await api.get(`/api/pools/${encodeURIComponent(name)}/expand`); }
    catch (e) { $('#winBody').innerHTML = `<p class="lead">${esc(tr(e.message))}</p>`; return; }
    const body = $('#winBody');
    const W = { mode: o.modes[0] || null, picked: new Set(), confirm: '' };
    const back = `<button class="btn" type="button" data-ex-back>${t('Back to storage')}</button>`;
    const poolPick = pools && pools.length > 1 ? `<label class="fld ex-pool"><span>${t('Pool')}</span><select class="field" data-ex-pool>${pools.map((n) => `<option${n === name ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : '';
    const added = () => {
      const d = o.disks.filter((x) => W.picked.has(x.name)).map((x) => x.size).sort((a, b) => b - a);
      if (!d.length) return 0;
      if (W.mode === 'stripe') return d.reduce((a, x) => a + x, 0);
      if (W.mode === 'mirrors') return d.reduce((a, x, i) => (i % 2 ? a + Math.min(x, d[i - 1]) : a), 0);
      if (W.mode === 'raidz') return Math.min(d[0], o.smallest || d[0]);
      return 0;
    };
    const problem = () => {
      const n = W.picked.size;
      if (!n) return t('Tick the disks to add.');
      if (W.mode === 'mirrors' && n % 2) return t('Mirror pairs need an even number of disks.');
      if ((W.mode === 'copy' || W.mode === 'raidz') && n > 1) return t('Add one disk at a time this way.');
      const small = (W.mode === 'copy' || W.mode === 'raidz') && o.smallest && o.disks.find((x) => W.picked.has(x.name) && x.size < o.smallest * 0.99);
      if (small) return t('The disk {disk} is smaller than the disks in the pool. Choose one of at least the same size.', { disk: small.name });
      if (W.confirm !== name) return t('Type {name} to confirm that the chosen disks may be erased.', { name });
      return null;
    };
    const draw = () => {
      if (o.busy || !o.modes.length || !o.disks.length) {
        const why = o.busy ? tr(o.busy)
          : !o.modes.length ? (o.raidzUnsupported ? t('This pool needs a newer ZFS feature first. Run zpool upgrade {name} in the terminal, then try again.', { name }) : t('This pool is built in a way that cannot grow from here.'))
          : t('There are no free disks. Put a disk in and click Look for new disks in Storage.');
        body.innerHTML = `${poolPick}<p class="lead">${esc(why)}</p><div class="btn-row">${back}</div>`;
        return;
      }
      const tile = (d) => `<button type="button" class="pool-disk-tile${W.picked.has(d.name) ? ' on' : ''}" data-ex-disk="${esc(d.name)}" aria-pressed="${W.picked.has(d.name) ? 'true' : 'false'}">
        ${poolDiskArt(d)}<span class="pool-disk-size">${esc(bytes(d.size))}</span><span class="pool-disk-model muted small">${esc(d.model || d.name)}</span>
        <span class="pool-disk-bay muted small">${esc(d.name)}</span>${d.warn && W.picked.has(d.name) ? `<span class="pool-disk-warn small temp-warn" title="${esc(tr(d.warn))}">${t('Its data is erased')}</span>` : ''}</button>`;
      const more = added(), why = problem();
      body.innerHTML = `${poolPick}
        <h3 class="wz-q">${t('How should {name} grow?', { name })}</h3>
        <div class="pool-kinds" role="radiogroup" aria-label="${esc(t('How the pool grows'))}">${o.modes.map((m) => `<label class="layout${W.mode === m ? ' on' : ''}"><input type="radio" name="exMode" value="${m}"${W.mode === m ? ' checked' : ''}><b>${esc(t(EXPAND_MODES[m][0]))}</b><span class="small muted">${esc(t(EXPAND_MODES[m][1]))}</span></label>`).join('')}</div>
        <h3 class="wz-q">${t('Which disks?')}</h3>
        <div class="pool-disk-tiles">${o.disks.map(tile).join('')}</div>
        <p class="pool-space-note ${more ? 'temp-ok' : ''}">${esc(W.picked.size ? (more ? t('About {size} more space.', { size: bytes(more) }) : t('No more space, one more copy of your data.')) : '')}</p>
        <label class="fld"><span>${t('Type {name} to confirm that the chosen disks may be erased.', { name })}</span>
          <input class="field" data-ex-confirm spellcheck="false" autocomplete="off" value="${esc(W.confirm)}" placeholder="${esc(name)}"></label>
        <p class="small temp-warn" data-ex-why>${why && W.picked.size ? esc(why) : ''}</p>
        <div class="btn-row">${back}<button class="btn primary" type="button" data-ex-go${why ? ' disabled' : ''}>${t('Add disks')}</button></div>`;
    };
    draw();
    body.addEventListener('change', (e) => {
      if (e.target.name === 'exMode') { W.mode = e.target.value; draw(); }
      if (e.target.matches('[data-ex-pool]')) poolExpandWindow(e.target.value, pools);
    });
    body.addEventListener('input', (e) => {
      if (!e.target.matches('[data-ex-confirm]')) return;
      W.confirm = e.target.value.trim();
      const why = problem(), go = $('[data-ex-go]', body), line = $('[data-ex-why]', body);
      if (go) go.disabled = !!why;
      if (line) line.textContent = why && W.picked.size && W.confirm ? why : '';
    });
    body.addEventListener('click', async (e) => {
      if (e.target.closest('[data-ex-back]')) { storageWindow(); return; }
      const tileEl = e.target.closest('[data-ex-disk]');
      if (tileEl) {
        const n = tileEl.dataset.exDisk;
        if (W.picked.has(n)) W.picked.delete(n); else { if (W.mode === 'copy' || W.mode === 'raidz') W.picked.clear(); W.picked.add(n); }
        draw(); return;
      }
      const go = e.target.closest('[data-ex-go]'); if (!go || problem()) return;
      go.disabled = true; go.textContent = t('Adding…');
      try {
        await api.post(`/api/pools/${encodeURIComponent(name)}/expand`, { mode: W.mode, disks: [...W.picked], confirm: W.confirm });
        toast(W.mode === 'raidz' ? t('The disk was added to {name}. ZFS now spreads the data over it; Storage shows the progress.', { name }) : t('The disks were added to {name}.', { name }));
        loadOverview().catch(() => {});
        storageWindow();
      } catch (ex) { toast(tr(ex.message), true); go.disabled = false; go.textContent = t('Add disks'); }
    });
  }

  // Create pool as a wizard: 1 kind (ZFS or mixed disks), 2 disks, 3 protection, 4 name and options, 5 overview with
  // the confirmation, then the job's steps (createPoolJob). The same checks as lib/zpool.js and lib/mixed.js.
  async function poolCreateWindow(bays) {
    openWindow(t('Create pool'), `<p class="lead">${t('Looking for disks…')}</p>`);
    let o;
    try { o = await api.get('/api/pools/options'); }
    catch (e) { $('#winBody').innerHTML = `<p class="lead">${t('The disks could not be read: {error}', { error: esc(e.message) })}</p>`; return; }
    const body = $('#winBody');
    const beginner = experienceLevel() === 'beginner';
    const free = o.disks.filter((d) => d.available);
    const kindOf = (d) => (d.transport === 'nvme' ? 'NVMe' : d.rotational ? 'HDD' : 'SSD');
    const bayOf = (d) => {
      const k = d.serial ? 's:' + d.serial : 'n:' + d.name;
      const b = Object.keys((bays && bays.slots) || {}).find((x) => bays.slots[x].key === k);
      return !b ? '' : b.startsWith('m') ? t('M.2 slot {n}', { n: b.slice(1) }) : b.startsWith('s') ? t('2.5" slot {n}', { n: b.slice(1) }) : t('bay {n}', { n: b });
    };
    // A second pool: the default folders already have a place. They aren't made again; you can move them here instead.
    const homes = o.homes || [];
    const HOME_KINDS = {
      appdata: ['App data', 'The apps that use it stop for a moment and start again from the new folder.'],
      media: ['Media', 'Apps and shared folders that use it follow.'],
      isos: ['ISO files', 'VMs that use an ISO follow.'],
      vms: ['VM disks', 'All VMs must be off and without snapshots.'],
      shares: ['New shared folders', 'Nothing is copied: new shared folders are made on this pool.'],
    };
    const W = { step: 0, kind: 'zfs', picked: new Set(), role: new Map(), layout: 'stripe', layoutByUser: false,
      name: '', nameByUser: false, compression: 'lz4', folders: !homes.length, move: new Set(), ok: false };
    const STEPS = [t('Kind'), t('Disks'), t('Protection'), t('Name'), t('Overview')];
    const zfsDisks = () => free.filter((d) => W.picked.has(d.name));
    const mixedOf = (r) => free.filter((d) => W.role.get(d.name) === r);
    const chosen = () => (W.kind === 'zfs' ? zfsDisks() : [...mixedOf('data'), ...mixedOf('parity')]);
    const defaultName = () => (W.kind === 'zfs' ? ['tank', 'fast', 'data', 'storage'] : ['media', 'data', 'storage', 'pool']).find((n) => !o.pools.includes(n)) || 'pool' + (o.pools.length + 1);
    // Why the current step can't go on yet (null: it can).
    const problem = () => {
      if (W.step === 1) {
        if (W.kind === 'zfs') return zfsDisks().length ? null : t('Tick the disks that go into the pool.');
        return mixedOf('data').length ? null : t('Choose at least one data disk.');
      }
      if (W.step === 2) {
        if (W.kind === 'zfs') {
          if (poolCapacity(W.layout, zfsDisks().map((x) => x.size))) return null;
          const L = POOL_LAYOUTS.find((x) => x[0] === W.layout);
          return W.layout === 'mirrors' && zfsDisks().length >= L[2] ? t('Mirror pairs need an even number of disks.') : t('{layout} needs at least {n} disks.', { layout: t(L[1]), n: L[2] });
        }
        const data = mixedOf('data'), parity = mixedOf('parity');
        if (parity.length > 2) return t('Choose at most two parity disks.');
        const largest = Math.max(...data.map((d) => d.size));
        const small = parity.find((d) => d.size < largest);
        return small ? t('The parity disk {disk} is smaller than the largest data disk ({size}). A parity disk must be at least as large as every data disk.', { disk: small.name, size: bytes(largest) }) : null;
      }
      if (W.step === 3) {
        if (W.kind === 'zfs' && !/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(W.name)) return t('Choose a name that starts with a letter, with letters, digits, - or _ (e.g. tank or fast). Names like mirror or raidz are not allowed.');
        if (W.kind === 'mixed' && !/^[a-z][a-z0-9_-]{0,31}$/.test(W.name)) return t('Choose a name of lowercase letters, digits, - or _ that starts with a letter (e.g. media).');
        if (o.pools.includes(W.name)) return t('A pool named {name} already exists.', { name: W.name });
        return null;
      }
      if (W.step === 4) return W.ok ? null : t('Tick that the data on the disks may be lost.');
      return null;
    };
    // What the pool gives: space and how many disks may fail.
    const summary = () => {
      if (W.kind === 'zfs') {
        const d = zfsDisks(), c = poolCapacity(W.layout, d.map((x) => x.size));
        if (!c) return { html: '', usable: null, safe: '' };
        const warns = [];
        if (W.layout === 'stripe' && d.length > 1) warns.push(t('No protection: if one disk fails, you lose the whole pool.'));
        if (c.unused > 1e9) warns.push(t('{size} stays unused: with this layout, each disk only counts as much as the smallest one.', { size: bytes(c.unused) }));
        if (d.some((x) => x.rotational) && d.some((x) => !x.rotational)) warns.push(t('You are mixing hard drives and SSDs: the pool is as slow as the hard drives. Better make two pools.'));
        if (W.layout === 'raidz1' && d.length >= 6) warns.push(t('With 6 or more disks RAID-Z2 is safer: while a disk is being rebuilt, another one may still fail.'));
        const safe = beginner ? beginnerPoolSafetyLine(c, d.length) : c.failures ? t(c.failures === 1 ? '{n} disk may fail without losing your data.' : '{n} disks may fail without losing your data.', { n: c.failures }) : t('No protection.');
        return { usable: c.usable, safe, failures: c.failures, html: `<div class="pool-space-head"><b>${esc(bytes(c.usable))}</b><span class="muted">${beginner ? t('for your files (approximately)') : t('usable (approximately)')}</span></div>
          ${poolSpaceBarHtml(c, beginner)}<p class="pool-space-note ${c.failures ? 'temp-ok' : 'temp-warn'}">${esc(safe)}</p>${warns.map((w) => `<p class="small temp-warn">${esc(w)}</p>`).join('')}` };
      }
      const data = mixedOf('data'), parity = mixedOf('parity');
      const usable = Math.round(data.reduce((a, d) => a + d.size, 0) * 0.98);
      const safe = parity.length ? t(parity.length === 1 ? 'If one disk stops working, its files can be rebuilt from the parity.' : 'If up to {n} disks stop working, their files can be rebuilt from the parity.', { n: parity.length })
        : t('No parity disk: no protection. If a disk stops working, the files on that disk are lost; the other disks keep theirs.');
      return { usable, safe, failures: parity.length, html: `<div class="pool-space-head"><b>${esc(bytes(usable))}</b><span class="muted">${t('room for your files (approximately)')}</span></div>
        <p class="pool-space-note ${parity.length ? 'temp-ok' : 'temp-warn'}">${esc(safe)}</p>
        ${data.some((d) => d.rotational) && data.some((d) => !d.rotational) ? `<p class="small temp-warn">${t('You are mixing hard drives and SSDs: new files go to the disk with the most free space, so some files will be slower than others.')}</p>` : ''}` };
    };
    const tile = (d, on, extra = '') => `<button type="button" class="pool-disk-tile${on ? ' on' : ''}" data-wz-disk="${esc(d.name)}" aria-pressed="${on ? 'true' : 'false'}">
        ${poolDiskArt(d)}<span class="pool-disk-size">${esc(bytes(d.size))}</span><span class="pool-disk-kind">${esc(kindOf(d))}</span>
        <span class="pool-disk-model muted small">${esc(d.model || d.name)}</span>${bayOf(d) ? `<span class="pool-disk-bay muted small">${esc(bayOf(d))}</span>` : ''}${extra}</button>`;
    const stepHtml = () => {
      if (W.step === 0) {
        const kinds = [['zfs', t('ZFS pool'), t('Fast and self-healing. Works best with disks of the same size.')],
          ['mixed', t('Mixed disks'), t('Disks of any size, each with its own files. One or two parity disks protect them.')]];
        return `<h3 class="wz-q">${t('What kind of pool?')}</h3><div class="pool-kinds" role="radiogroup" aria-label="${esc(t('Kind of pool'))}">${kinds.map(([k, label, help]) =>
          `<label class="layout${W.kind === k ? ' on' : ''}"><input type="radio" name="wzKind" value="${k}"${W.kind === k ? ' checked' : ''}><b>${esc(label)}</b><span class="small muted">${esc(help)}</span></label>`).join('')}</div>`;
      }
      if (W.step === 1) {
        if (!free.length) return `<p class="lead">${t('There are no free disks. Every disk is already in a pool or holds the system.')}</p>`;
        if (W.kind === 'zfs') {
          return `<h3 class="wz-q">${t('Which disks go into the pool?')}</h3><p class="muted small">${t('Tap the disks you want to use together.')}</p>
            <div class="pool-disk-tiles">${free.map((d) => tile(d, W.picked.has(d.name), d.warn && W.picked.has(d.name) ? `<span class="pool-disk-warn small temp-warn" title="${esc(tr(d.warn))}">${t('Its data is erased')}</span>` : '')).join('')}</div>`;
        }
        return `<h3 class="wz-q">${t('Which disks go into the pool?')}</h3><p class="muted small">${t('Mark each disk as Data or Parity.')} ${hint(t('Each disk keeps its own files and may have a different size; you can add disks later. A parity disk protects against a disk that stops working and must be at least as large as your largest data disk. The parity is brought up to date every night: files from today are protected after that.'))}</p>
          <ul class="rows mix-disks">${free.map((d) => {
            const r = W.role.get(d.name) || '';
            const seg = [['', t('Not used')], ['data', t('Data', null, 'disk')], ['parity', t('Parity')]].map(([k, label]) =>
              `<button type="button" role="radio" aria-checked="${r === k ? 'true' : 'false'}" data-wz-role="${esc(d.name)}" data-role="${k}">${esc(label)}</button>`).join('');
            return `<li><div><div class="row-title">${esc(d.name)} · ${esc(bytes(d.size))}</div>
              <div class="row-sub">${esc([d.model, kindOf(d), bayOf(d)].filter(Boolean).join(' · '))}${d.warn && r ? ` · <span class="temp-warn">${esc(tr(d.warn))}</span>` : ''}</div></div>
              <div class="row-side"><div class="seg" role="radiogroup" aria-label="${esc(t('Role of {disk}', { disk: d.name }))}">${seg}</div></div></li>`;
          }).join('')}</ul>`;
      }
      if (W.step === 2) {
        if (W.kind === 'mixed') return `<h3 class="wz-q">${t('How are your files protected?')}</h3><div class="pool-sum">${summary().html}</div>`;
        const n = zfsDisks().length;
        let cards;
        if (beginner) {
          const choices = beginnerPoolLayoutChoices(n);
          cards = n === 1 ? `<p class="muted">${t('With one disk there is no backup inside the server. Copy important files elsewhere (e.g. via Backups).')}</p>`
            : `<div class="layout-grid layout-grid-simple">${choices.map(({ key, recommended }) => {
              const { title, desc } = beginnerPoolLayoutCopy(key, recommended);
              return `<label class="layout layout-simple${W.layout === key ? ' on' : ''}"><input type="radio" name="wzLayout" value="${key}"${W.layout === key ? ' checked' : ''}>
                <span class="layout-simple-head"><b>${esc(title)}</b>${recommended ? `<span class="pill ok">${t('Recommended')}</span>` : ''}</span><span class="small muted">${esc(desc)}</span></label>`;
            }).join('')}</div>`;
        } else {
          cards = `<div class="layout-grid">${POOL_LAYOUTS.map(([k, label, min, help]) => {
            const short = n < min ? min - n : 0, odd = k === 'mirrors' && n >= min && n % 2;
            return `<label class="layout${W.layout === k ? ' on' : ''}${short || odd ? ' short' : ''}"><input type="radio" name="wzLayout" value="${k}"${W.layout === k ? ' checked' : ''}${short || odd ? ' disabled' : ''}>
              <b>${t(label)}</b><span class="small muted">${t(help)}</span>
              <span class="small">${short ? t(short === 1 ? '{n} more disk needed' : '{n} more disks needed', { n: short }) : odd ? t('Choose an even number') : t(min === 1 ? 'At least {n} disk' : 'At least {n} disks', { n: min })}</span></label>`;
          }).join('')}</div>`;
        }
        return `<h3 class="wz-q">${beginner ? t('How should your files be protected?') : t('Layout')}</h3>${cards}<div class="pool-sum">${summary().html}</div>`;
      }
      if (W.step === 3) {
        return `<h3 class="wz-q">${t('Name and options')}</h3>
          <label class="fld"><span>${t('Pool name')} ${hint(W.kind === 'zfs' ? t('For example tank for the hard drives and fast for the SSDs. The pool is mounted at /name.') : t('Lowercase letters, digits, - or _. The pool is mounted at /name.'))}</span>
            <input class="field" data-wz-name value="${esc(W.name)}" maxlength="${W.kind === 'zfs' ? 64 : 32}" autocomplete="off" spellcheck="false"></label>
          ${W.kind === 'zfs' && !beginner ? `<label class="fld"><span>${t('Compression')}</span><select class="field" data-wz-compression>
            ${[['lz4', t('lz4 (recommended: fast and saves space)')], ['zstd', t('zstd (saves more, a bit slower)')], ['off', t('Off')]].map(([v, l]) => `<option value="${v}"${W.compression === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
          ${homes.length ? `<fieldset class="fld wz-move"><span>${t('Move the default folders to this pool?')} ${hint(t('They are not made twice. What you tick moves here after the pool is made; the old folders stay until you remove them. You can also do this later in Settings → Storage.'))}</span>
            ${homes.filter((h) => HOME_KINDS[h.kind]).map((h) => `<label class="check"><input type="checkbox" data-wz-move="${esc(h.kind)}"${W.move.has(h.kind) ? ' checked' : ''}>
              <span><b>${t(HOME_KINDS[h.kind][0])}</b> <span class="muted small">${esc(h.path)}</span><br><span class="muted small">${t(HOME_KINDS[h.kind][1])}</span></span></label>`).join('')}
            ${homes.some((h) => h.kind === 'backups') ? `<p class="muted small">${t('The backups stay on {pool}: devices and the backup app use that folder.', { pool: esc(homes.find((h) => h.kind === 'backups').pool) })}</p>` : ''}
          </fieldset>`
          : `<label class="check"><input type="checkbox" data-wz-folders${W.folders ? ' checked' : ''}> <span>${t('Create default folders: {list}', { list: 'appdata, media, backups, vms, isos' })}
            ${hint(t('Apps, VMs and ISOs that have no place yet go on this pool. You can move them later in Settings → Storage.'))}</span></label>`}`;
      }
      // Overview: everything at a glance, and the confirmation that the disks are erased.
      const d = chosen(), sum = summary();
      const L = POOL_LAYOUTS.find((x) => x[0] === W.layout);
      const how = W.kind === 'zfs' ? t('ZFS pool') + ' · ' + t(L[1]) : t('Mixed disks') + ' · ' + t('{data} data and {parity} parity disks', { data: mixedOf('data').length, parity: mixedOf('parity').length });
      return `<h3 class="wz-q">${t('Check and create')}</h3>
        <dl class="kv wz-review">
          <dt>${t('Pool name')}</dt><dd><b>${esc(W.name)}</b> <span class="muted">/${esc(W.name)}</span></dd>
          <dt>${t('Kind')}</dt><dd>${esc(how)}</dd>
          <dt>${t('Disks')}</dt><dd>${d.map((x) => `${esc(x.name)} <span class="muted small">${esc([bytes(x.size), x.model, W.kind === 'mixed' ? (W.role.get(x.name) === 'parity' ? t('Parity') : t('Data', null, 'disk')) : null].filter(Boolean).join(' · '))}</span>`).join('<br>')}</dd>
          <dt>${t('Space')}</dt><dd>${esc(bytes(sum.usable))}</dd>
          <dt>${t('Protection')}</dt><dd class="${sum.failures ? '' : 'temp-warn'}">${esc(sum.safe)}</dd>
          ${W.kind === 'zfs' ? `<dt>${t('Compression')}</dt><dd>${esc(W.compression)}</dd>` : ''}
          <dt>${t('Folders')}</dt><dd>${homes.length ? (W.move.size ? esc(t('Move here: {list}', { list: [...W.move].map((k) => t(HOME_KINDS[k][0])).join(', ') })) : t('The default folders stay where they are')) : W.folders ? 'appdata, media, backups, vms, isos' : '–'}</dd>
        </dl>
        ${d.some((x) => x.warn) ? d.filter((x) => x.warn).map((x) => `<p class="small temp-warn">${esc(x.name)}: ${esc(tr(x.warn))}</p>`).join('') : ''}
        <label class="check wz-confirm"><input type="checkbox" data-wz-ok${W.ok ? ' checked' : ''}> <span>${esc(t('I understand that everything on {list} will be erased', { list: d.map((x) => x.name).join(', ') }))}</span></label>`;
    };
    const draw = () => {
      if (!W.nameByUser) W.name = defaultName();
      const last = W.step === STEPS.length - 1;
      body.innerHTML = `<div class="wz" data-wz>
        <ol class="wz-steps">${STEPS.map((label, i) => `<li class="${i < W.step ? 'done' : i === W.step ? 'now' : ''}"${i === W.step ? ' aria-current="step"' : ''}><span>${i + 1}</span>${esc(label)}</li>`).join('')}</ol>
        <div class="wz-body">${stepHtml()}</div>
        <p class="form-error" role="alert"></p>
        <div class="btn-row wz-btns">
          ${W.step ? `<button class="btn" type="button" data-wz-back>${t('Back')}</button>` : `<button class="btn" type="button" data-wz-cancel>${t('Back to storage')}</button>`}
          <span class="grow"></span>
          <button class="btn primary" type="button" data-wz-next${problem() ? ' disabled' : ''}>${last ? t('Create pool') : t('Next')}</button>
        </div></div>`;
      const why = problem();
      // A hint why Next is off, except on the first visit of a step where nothing has been chosen yet.
      if (why && W.step === 2) $('.form-error', body).textContent = why;
    };
    body.addEventListener('click', async (e) => {
      if (e.target.closest('[data-wz-cancel]')) { storageWindow(); return; }
      if (e.target.closest('[data-wz-back]')) { W.step--; draw(); return; }
      const dk = e.target.closest('[data-wz-disk]');
      if (dk) { const n = dk.dataset.wzDisk; if (W.picked.has(n)) W.picked.delete(n); else W.picked.add(n); if (!W.layoutByUser) W.layout = suggestLayout(W.picked.size); draw(); return; }
      const rl = e.target.closest('[data-wz-role]');
      if (rl) { if (rl.dataset.role) W.role.set(rl.dataset.wzRole, rl.dataset.role); else W.role.delete(rl.dataset.wzRole); draw(); return; }
      if (!e.target.closest('[data-wz-next]')) return;
      const why = problem();
      if (why) { $('.form-error', body).textContent = why; return; }
      if (W.step < STEPS.length - 1) { W.step++; draw(); return; }
      // Create: the wizard makes way for the job's steps.
      const next = $('[data-wz-next]', body); next.disabled = true; next.textContent = t('Creating…');
      const d = chosen();
      const payload = W.kind === 'zfs'
        ? { name: W.name, layout: W.layout, disks: d.map((x) => x.name), compression: W.compression, confirm: W.name, folders: W.folders, move: [...W.move] }
        : { kind: 'mixed', name: W.name, confirm: W.name, folders: W.folders, move: [...W.move], disks: d.map((x) => ({ name: x.name, role: W.role.get(x.name) })) };
      try {
        const res = await createPoolJob($('[data-wz]', body), payload);
        const folders = res.folders || [];
        toast(folders.length ? t('Pool {name} was created with the folders {list}.', { name: W.name, list: folders.join(', ') }) : t('Pool {name} was created and is mounted at /{name}.', { name: W.name }));
        if (res.warning) toast(tr(res.warning), true);
        loadOverview().catch(() => {});
        if (res.migration) { toast(t('The folders are moving to {name}. Follow it in Settings → Storage.', { name: W.name })); goSettings('settings/storage'); return; }
        if (body.isConnected) storageWindow();
      } catch (ex) { if (!body.isConnected) return; draw(); $('.form-error', body).textContent = ex.message; }
    });
    body.addEventListener('change', (e) => {
      const tg = e.target;
      if (tg.name === 'wzKind') { W.kind = tg.value; W.nameByUser = false; W.name = ''; draw(); return; }
      if (tg.name === 'wzLayout') { W.layout = tg.value; W.layoutByUser = true; draw(); return; }
      if (tg.matches('[data-wz-compression]')) { W.compression = tg.value; return; }
      if (tg.matches('[data-wz-folders]')) { W.folders = tg.checked; return; }
      if (tg.matches('[data-wz-move]')) { if (tg.checked) W.move.add(tg.dataset.wzMove); else W.move.delete(tg.dataset.wzMove); return; }
      if (tg.matches('[data-wz-ok]')) { W.ok = tg.checked; const n = $('[data-wz-next]', body); if (n) n.disabled = !!problem(); $('.form-error', body).textContent = ''; }
    });
    body.addEventListener('input', (e) => {
      if (!e.target.matches('[data-wz-name]')) return;
      W.name = e.target.value.trim(); W.nameByUser = true;
      const n = $('[data-wz-next]', body), why = problem();
      if (n) n.disabled = !!why;
      $('.form-error', body).textContent = why && W.name ? why : '';
    });
    draw();
  }

  // Pools that are on the disks but not in use: after a new installation, or disks from another server (zpool import).
  async function poolImportWindow() {
    openWindow(t('Import pool'), `<p class="lead">${t('Looking for pools on the disks…')}</p>`);
    let r;
    try { r = await api.get('/api/pools/importable'); }
    catch (e) { $('#winBody').innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    const back = `<div class="btn-row"><button class="btn" type="button" data-pool-back>${t('Back to storage')}</button></div>`;
    $('#winBody').innerHTML = `<p class="muted">${t('Pools that are on the disks of this server but not in use: for example after a new installation, or disks from another server.')}</p>
      <ul class="rows">${r.pools.map((p) => {
        const [label, cls] = poolHealth(p.state);
        return `<li><div><div class="row-title">${esc(p.name)} <span class="pill ${cls}">${esc(label)}</span></div>
            <div class="row-sub">${esc(p.status ? tr(p.status) : 'ID ' + p.id)}</div></div>
          <div class="row-side"><button class="btn sm primary" type="button" data-pool-import-id="${esc(p.id)}" data-name="${esc(p.name)}">${t('Import')}</button></div></li>`;
      }).join('') || `<li><span class="muted">${t('No pools found to import.')}</span></li>`}</ul>${back}`;
    $('#winBody').onclick = async (e) => {
      if (e.target.closest('[data-pool-back]')) { $('#winBody').onclick = null; storageWindow(); return; }
      const b = e.target.closest('[data-pool-import-id]'); if (!b) return;
      b.disabled = true; b.textContent = t('Importing…');
      try {
        const res = await api.post('/api/pools/import', { id: b.dataset.poolImportId });
        toast(t('Pool {name} was imported.', { name: res.name }));
        loadOverview().catch(() => {});
        $('#winBody').onclick = null; storageWindow();
      } catch (ex) { toast(ex.message, true); b.disabled = false; b.textContent = t('Import'); }
    };
  }

  // System in detail (a click on the System widget): every core with its clock, the CPU's temperature and load,
  // memory split up, the GPU and the network per card. Refreshes every 2 s while it is open.
  async function systemWindow() {
    openWindow(t('System'), `<p class="lead">${t('Loading…')}</p>`);
    rememberWindow('system');
    win.classList.add('win-wide');
    const body = $('#winBody');
    let timer = null;
    const pctClass = (p) => level(p || 0, 70, 90);
    const bar = (p, cls) => `<div class="usage-bar"><span class="${cls || pctClass(p)}" style="width:${Math.max(0, Math.min(100, p || 0)).toFixed(1)}%"></span></div>`;
    const ghz = (mhz) => (mhz ? nf.format(mhz / 1000) + ' GHz' : '');
    const rate = (b) => (b == null ? '–' : bytes(b) + '/s');
    const draw = (d) => {
      const m = d.memory, c = d.cpu;
      const memParts = m ? [['apps', t('Apps and system'), m.apps], ['zfs', t('ZFS cache'), m.zfsCache], ['cache', t('Other cache'), Math.max(0, m.cache)],
        ['free', t('free'), Math.max(0, m.total - m.apps - m.zfsCache - Math.max(0, m.cache))]] : [];
      const g = d.gpu && d.gpu[0];
      body.innerHTML = `
        <div class="stat-strip sysd-summary">
          <div class="stat"><b>${c.percent == null ? '–' : nf0.format(c.percent) + '%'}</b><span>CPU</span></div>
          <div class="stat"><b>${c.temp == null ? '–' : nf.format(c.temp) + ' °C'}</b><span>${t('CPU temperature')}${c.temp == null && c.tempWhy === 'relative' ? ' ' + hint(t('This processor (AMD from before Ryzen) only reports a relative value, not a real temperature. Load the motherboard\'s sensor driver in Settings → Cooling: then its CPU sensor is used.')) : ''}</span></div>
          <div class="stat"><b>${d.load.map((x) => nf.format(x)).join(' · ')}</b><span>${t('Load (1, 5, 15 min)')} ${hint(t('How many tasks were waiting for the processor on average. Below the number of threads ({n}) the server keeps up easily.', { n: c.threads }))}</span></div>
          <div class="stat"><b>${d.uptime != null ? esc(duration(d.uptime)) : '–'}</b><span>${t('Up for')}</span></div>
        </div>
        <section class="pool-card plain sysd-sec">
          <div class="sub-head">${t('Processor')}</div>
          <p class="muted small">${esc([c.brand, c.physical && c.threads ? t('{cores} cores, {threads} threads', { cores: c.physical, threads: c.threads }) : null].filter(Boolean).join(' · '))}</p>
          <ul class="sysd-cores">${c.cores.map((x) => `<li><span class="sysd-core">${esc(t('Thread {n}', { n: x.id }))}</span>${bar(x.percent)}<b>${x.percent == null ? '–' : nf0.format(x.percent) + '%'}</b><span class="muted small">${esc(ghz(x.mhz))}</span></li>`).join('')}</ul>
        </section>
        ${m ? `<section class="pool-card plain sysd-sec">
          <div class="sysd-heading"><div class="sub-head">${t('Memory')}</div><b>${esc(bytes(m.total))}</b></div>
          <div class="sysd-stack" role="img" aria-label="${esc(memParts.map(([, l, v]) => l + ' ' + bytes(v)).join(', '))}">${memParts.map(([k, , v]) => `<span class="mem-${k}" style="width:${((v / m.total) * 100).toFixed(2)}%"></span>`).join('')}</div>
          <ul class="sysd-legend">${memParts.map(([k, l, v]) => `<li><span class="dot mem-${k}"></span>${esc(l)} <b>${esc(bytes(v))}</b></li>`).join('')}
            <li class="muted sysd-memory-note">${esc(t('{used} of {total}', { used: bytes(m.total - m.available - m.zfsCache), total: bytes(m.total) }))} ${hint(t('The ZFS cache is given back as soon as apps need the memory, so it doesn\'t count as used.'))}</li></ul>
          ${m.swapTotal ? `<p class="muted small">${esc(t('Swap: {used} of {total}', { used: bytes(m.swapUsed), total: bytes(m.swapTotal) }))}</p>` : ''}
        </section>` : ''}
        ${g ? `<section class="pool-card plain sysd-sec">
          <div class="sub-head">GPU</div>
          <p class="muted small">${esc([g.name, g.temp != null ? g.temp + ' °C' : null, g.power != null ? nf0.format(g.power) + ' W' : null].filter(Boolean).join(' · '))}</p>
          <ul class="sysd-rows">
            <li><span>${t('Usage')}</span>${bar(g.util)}<b>${g.util == null ? '–' : nf0.format(g.util) + '%'}</b></li>
            ${g.memTotal ? `<li><span>VRAM</span>${bar((g.memUsed / g.memTotal) * 100)}<b>${esc(bytes(g.memUsed))} / ${esc(bytes(g.memTotal))}</b></li>` : ''}
          </ul></section>`
        : (d.gpus || []).length ? `<section class="pool-card plain sysd-sec"><div class="sub-head">GPU</div>
          ${d.gpus.map((x) => `<p class="small">${esc(x.name)} · <span class="${x.ready ? 'muted' : 'temp-warn'}">${esc(!x.ready ? t('no driver') : d.gpuError ? t('nvidia-smi doesn\'t answer') : t('no measurements'))}</span></p>`).join('')}</section>` : ''}
        ${(d.net || []).length ? `<section class="pool-card plain sysd-sec">
          <div class="sub-head">${t('Network')}</div>
          <ul class="sysd-net">${d.net.map((n) => `<li><b>${esc(n.name)}</b><div class="sysd-transfer"><span class="muted small">↓ ${t('Received')}</span><strong>${esc(rate(n.rx))}</strong></div><div class="sysd-transfer"><span class="muted small">↑ ${t('Sent')}</span><strong>${esc(rate(n.tx))}</strong></div>
            <span class="muted small">${esc(t('since start: {rx} in, {tx} out', { rx: bytes(n.rxTotal), tx: bytes(n.txTotal) }))}</span></li>`).join('')}</ul>
        </section>` : ''}`;
    };
    const tick = async () => {
      if (!win.open || !body.isConnected) return;
      try { draw(await api.get('/api/system/details')); }
      catch (e) { if (!body.querySelector('.stat-strip')) body.innerHTML = `<p class="lead">${esc(e.message)}</p>`; }
      if (win.open && body.isConnected) timer = setTimeout(tick, 2000);
    };
    onWinClose = () => clearTimeout(timer);
    tick();
  }

  // Moving from Unraid: the stick and the old disks are in this server. Choose what comes along (disks, shared folders,
  // users, apps with or without their data, VMs), then one job with steps (lib/unraid.js).
  // Settings → Cooling (lib/fans.js): every temperature, every fan with its speed, and per fan Auto (the BIOS),
  // Fixed or Curve. The numbers refresh every 2 s; the forms stay as they are while you edit.
  /* --- UPS through NUT (Settings → UPS, lib/ups.js): status, where it is connected, when the server shuts down */
  const UPS_DRIVERS = ['usbhid-ups', 'nutdrv_qx', 'blazer_usb', 'apc_modbus', 'snmp-ups', 'blazer_ser', 'apcsmart', 'riello_usb', 'bcmxcp_usb', 'tripplite_usb'];
  let upsRun = 0;
  async function upsPane(el) {
    const runId = ++upsRun;
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let d;
    try { d = await api.get('/api/ups'); } catch (e) { el.innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    if (settingsTab() !== 'ups') return;
    let found = null; // nut-scanner (and lsusb) results
    let foundNote = ''; // why nut-scanner found nothing
    let foundOthers = []; // the other USB devices, when no UPS was found
    let names = null; // UPS names on another NUT server
    const when = (ms) => new Date(ms).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...clockOpts() });
    const statusHtml = () => {
      if (d.mode === 'off') return '';
      if (!d.status) return `<p class="notice warn"><span>${t('The UPS does not answer.')} ${esc(tr(d.error || ''))}</span></p>`;
      const s = d.status;
      const state = s.lowBattery ? `<span class="pill bad">${t('Battery almost empty')}</span>`
        : s.onBattery ? `<span class="pill warn">${t('On battery')}</span>`
        : s.online ? `<span class="pill ok">${t('On mains power')}</span>` : `<span class="pill">${esc(s.flags.join(' ') || '–')}</span>`;
      const row = (label, v) => (v == null || v === '' ? '' : `<dt>${label}</dt><dd>${v}</dd>`);
      return `<dl class="kv">
          ${row(t('Status'), state + (s.charging ? ` <span class="muted small">${t('charging')}</span>` : '') + (s.replaceBattery ? ` <span class="pill bad">${t('Replace the battery')}</span>` : ''))}
          ${row(t('Battery'), s.charge != null ? esc(nf0.format(s.charge)) + '%' : null)}
          ${row(t('Time left on battery'), s.runtime != null ? esc(t('{n} min', { n: nf0.format(Math.round(s.runtime / 60)) })) : null)}
          ${row(t('Load on the UPS'), s.load != null ? esc(nf0.format(s.load)) + '%' + (upsWatts(s) ? ` · ${esc(upsWatts(s))}` : '') : null)}
          ${row(t('Input voltage'), s.inputVoltage != null ? esc(nf0.format(s.inputVoltage)) + ' V' : null)}
          ${row(t('Model'), s.model ? esc(s.model) + (s.serial ? ` <span class="muted small">${esc(s.serial)}</span>` : '') : null)}
        </dl>
        ${d.countdown && s.onBattery ? `<p class="notice warn"><span>${t('The server shuts down at {time} unless the power comes back.', { time: esc(when(d.countdown)) })}</span></p>` : ''}`;
    };
    const shareHtml = () => (d.share ? `
        <h2 class="pane-title">${t('Other devices')}</h2>
        <p class="muted small">${t('Home Assistant, a NAS or another server can follow this UPS with these details (NUT, as secondary).')}</p>
        <dl class="kv">
          <dt>${t('Server')}</dt><dd><code>${esc(location.hostname)}</code></dd>
          <dt>${t('Port')}</dt><dd><code>${esc(String(d.share.port))}</code></dd>
          <dt>${t('UPS name')}</dt><dd><code>${esc(d.share.upsName)}</code></dd>
          <dt>${t('User')}</dt><dd><code>${esc(d.share.user)}</code></dd>
          <dt>${t('Password')}</dt><dd><code>${esc(d.share.password)}</code> <button class="btn sm" type="button" data-copy="${esc(d.share.password)}">${t('Copy')}</button></dd>
        </dl>` : '');
    // Everything the UPS reports (upsc), grouped by the first part of the name: battery, device, input, output, ups, driver.
    const UPS_GROUPS = { battery: 'Battery', device: 'Device', input: 'Input', output: 'Output', ups: 'UPS', driver: 'Driver' };
    const varsHtml = (open = false) => {
      const vars = d.vars || {};
      const keys = Object.keys(vars).sort();
      if (!keys.length) return '';
      const groups = {};
      for (const k of keys) { const g = k.split('.')[0]; (groups[g] = groups[g] || []).push(k); }
      const order = [...Object.keys(UPS_GROUPS).filter((g) => groups[g]), ...Object.keys(groups).filter((g) => !UPS_GROUPS[g])];
      return `<details class="ups-vars"${open ? ' open' : ''}><summary class="pane-title">${t('All details ({n})', { n: keys.length })}</summary>
        ${order.map((g) => `<h3 class="muted small" style="margin:12px 0 4px">${esc(UPS_GROUPS[g] ? t(UPS_GROUPS[g]) : g)}</h3>
          <dl class="kv">${groups[g].map((k) => `<dt><code>${esc(k)}</code></dt><dd>${esc(vars[k])}</dd>`).join('')}</dl>`).join('')}
      </details>`;
    };
    const eventsHtml = () => (d.events.length ? `
        <h2 class="pane-title">${t('Log')}</h2>
        <ul class="rows">${d.events.slice(0, 15).map((e) => `<li><div><div class="row-title">${esc(tr(e.text))}</div><div class="row-sub">${esc(when(e.at))}</div></div></li>`).join('')}</ul>` : '');
    const draw = (mode) => {
      const c = d.config;
      const devList = found ? (found.length ? `<div style="margin:8px 0">${found.map((x, i) => `<label class="check"><input type="radio" name="dev" value="${i}"${i === 0 ? ' checked' : ''}> ${esc([x.vendor, x.product].filter(Boolean).join(' ') || x.driver)} <span class="muted small">${esc(x.driver)}${x.serial ? ' · ' + esc(x.serial) : ''}${x.vendorid ? ' · ' + esc(x.vendorid + ':' + x.productid) : ''}${x.source === 'lsusb' ? ' · ' + t('found on USB, the driver is a suggestion') : ''}</span></label>`).join('')}</div>`
        : `<p class="muted small">${t('No UPS found on USB. Check the cable, or fill in the driver yourself.')}</p>`) : '';
      const scanNote = !found || found.length ? '' : `${foundNote ? `<p class="muted small"><code>${esc(foundNote)}</code></p>` : ''}
        ${foundOthers.length ? `<p class="muted small">${t('These USB devices are on the server. If one of them is the UPS, choose it:')}</p>
          <div style="margin:8px 0">${foundOthers.map((x, i) => `<label class="check"><input type="radio" name="usbdev" value="${i}"> ${esc(x.product || x.vendorid + ':' + x.productid)} <span class="muted small">${esc(x.vendorid + ':' + x.productid)}</span></label>`).join('')}</div>`
        : `<p class="muted small">${t('The server sees no USB devices besides its own hubs. Is MajaOS running in a virtual machine? Then pass the UPS through to that VM first.')}</p>`}`;
      el.innerHTML = `
        ${d.installed ? '' : `<p class="notice warn"><span>${t('NUT is not installed on the server. Update MajaOS, or run the installer again.')}</span></p>`}
        <div data-ups-status>${statusHtml()}</div>
        <form class="form" id="upsForm" novalidate>
          <h2 class="pane-title">${t('Connection')}</h2>
          <label class="fld" style="max-width:420px"><span>${t('Where is the UPS connected?')}</span><select class="field" name="mode">
            <option value="off"${mode === 'off' ? ' selected' : ''}>${t('No UPS')}</option>
            <option value="local"${mode === 'local' ? ' selected' : ''}>${t('On this server (USB)')}</option>
            <option value="remote"${mode === 'remote' ? ' selected' : ''}>${t('On another NUT server (a NAS, another server)')}</option>
          </select></label>
          ${mode === 'local' ? `
            <div class="btn-row" style="justify-content:flex-start"><button class="btn" type="button" data-ups-scan>${t('Search for a UPS')}</button></div>
            ${devList}${scanNote}
            <div class="fld-row">
              <label class="fld"><span>${t('Driver')} ${hint(t('usbhid-ups fits most UPSes on USB (APC, Eaton, CyberPower). Search fills it in.'))}</span>
                <input class="field" name="driver" list="upsDrivers" value="${esc(c.driver || 'usbhid-ups')}" autocomplete="off" spellcheck="false"></label>
              <label class="fld"><span>${t('Port')}</span><input class="field" name="port" value="${esc(c.port || 'auto')}" autocomplete="off" spellcheck="false"></label>
            </div>
            <datalist id="upsDrivers">${UPS_DRIVERS.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
            <input type="hidden" name="vendorid" value="${esc(c.extra.vendorid || '')}"><input type="hidden" name="productid" value="${esc(c.extra.productid || '')}"><input type="hidden" name="serial" value="${esc(c.extra.serial || '')}">
            <label class="check"><input type="checkbox" name="share"${c.share ? ' checked' : ''}> ${t('Share the UPS with other devices in my network (Home Assistant, a NAS)')}</label>` : ''}
          ${mode === 'remote' ? `
            <p class="muted small">${t('MajaOS follows a UPS that hangs on another NUT server. Use the NUT details of that server: on a Synology the user is monuser and the password secret.')}</p>
            <div class="fld-row">
              <label class="fld"><span>${t('Address of the NUT server')}</span><input class="field" name="host" value="${esc(c.host || '')}" placeholder="192.168.1.20" autocomplete="off" spellcheck="false"></label>
              <label class="fld" style="max-width:120px"><span>${t('Port')}</span><input class="field" name="hostPort" inputmode="numeric" value="${esc(String(c.hostPort || 3493))}"></label>
            </div>
            <div class="fld-row">
              <label class="fld"><span>${t('UPS name')}</span><input class="field" name="upsName" list="upsNames" value="${esc(c.upsName || 'ups')}" autocomplete="off" spellcheck="false"></label>
              <div class="fld" style="align-self:end"><button class="btn" type="button" data-ups-names>${t('Find the names')}</button></div>
            </div>
            <datalist id="upsNames">${(names || []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
            ${names ? `<p class="muted small">${names.length ? t('Found: {list}', { list: esc(names.join(', ')) }) : t('That server has no UPS.')}</p>` : ''}
            <div class="fld-row">
              <label class="fld"><span>${t('User')}</span><input class="field" name="user" value="${esc(c.user || '')}" placeholder="monuser" autocomplete="off" spellcheck="false"></label>
              <label class="fld"><span>${t('Password')}</span><input class="field" type="password" name="password" autocomplete="new-password" placeholder="${c.hasPassword ? t('Saved. Type a new one to replace it.') : ''}"></label>
            </div>` : ''}
          ${mode !== 'off' ? `
            <h2 class="pane-title">${t('When to shut down')}</h2>
            <p class="muted small">${t('When the battery is almost empty, NUT always shuts the server down. Apps and VMs stop first. You can shut down earlier:')}</p>
            <div class="fld-row">
              <label class="fld"><span>${t('After minutes on battery')} ${hint(t('0 = wait until the battery is almost empty.'))}</span><input class="field" name="minutes" inputmode="numeric" value="${esc(String(c.minutes || 0))}"></label>
              <label class="fld"><span>${t('Or at a battery charge of (%)')} ${hint(t('0 = off.'))}</span><input class="field" name="percent" inputmode="numeric" value="${esc(String(c.percent || 0))}"></label>
            </div>
            <p class="muted small">${t('Tip: set the BIOS to power on after a power loss (Restore on AC power loss: Power On), so the server starts again when the power returns.')}</p>` : ''}
          <p class="form-error" role="alert"></p>
          <div class="btn-row"><button class="btn primary" type="submit"${d.installed ? '' : ' disabled'}>${t('Save')}</button></div>
        </form>
        <div data-ups-share>${shareHtml()}</div>
        <div data-ups-vars>${varsHtml()}</div>
        <div data-ups-events>${eventsHtml()}</div>`;
      const form = $('#upsForm', el);
      const f = form.elements;
      const err = $('.form-error', form);
      f.mode.addEventListener('change', () => { found = null; names = null; draw(f.mode.value); });
      const pick = () => {
        const x = found && found[Number((form.querySelector('[name="dev"]:checked') || {}).value)];
        if (!x) return;
        f.driver.value = x.driver; f.port.value = x.port || 'auto';
        f.vendorid.value = x.vendorid || ''; f.productid.value = x.productid || ''; f.serial.value = x.serial || '';
      };
      form.addEventListener('change', (e) => {
        if (e.target.name === 'dev') pick();
        // A USB device the user points out as the UPS: usbhid-ups with its id, the driver most UPSes use.
        if (e.target.name === 'usbdev') {
          const x = foundOthers[Number(e.target.value)];
          if (x) { f.driver.value = 'usbhid-ups'; f.port.value = 'auto'; f.vendorid.value = x.vendorid; f.productid.value = x.productid; f.serial.value = ''; }
        }
      });
      if (found && found.length && mode === 'local') pick();
      const scanBtn = $('[data-ups-scan]', form);
      if (scanBtn) scanBtn.addEventListener('click', async () => {
        scanBtn.disabled = true; scanBtn.textContent = t('Searching…'); err.textContent = '';
        try { const r = await api.post('/api/ups/scan', {}); found = r.devices || []; foundNote = r.note || ''; foundOthers = r.others || []; draw('local'); }
        catch (ex) { err.textContent = ex.message; scanBtn.disabled = false; scanBtn.textContent = t('Search for a UPS'); }
      });
      const namesBtn = $('[data-ups-names]', form);
      if (namesBtn) namesBtn.addEventListener('click', async () => {
        namesBtn.disabled = true; err.textContent = '';
        const keep = { host: f.host.value, hostPort: f.hostPort.value, user: f.user.value };
        try {
          names = (await api.post('/api/ups/scan', { host: f.host.value, hostPort: f.hostPort.value })).names || [];
          d.config = { ...d.config, ...keep, upsName: names[0] || f.upsName.value };
          draw('remote');
        } catch (ex) { err.textContent = ex.message; namesBtn.disabled = false; }
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('button[type="submit"]', form); btn.disabled = true; err.textContent = '';
        const m = f.mode.value;
        const body = { mode: m, minutes: f.minutes ? f.minutes.value : 0, percent: f.percent ? f.percent.value : 0 };
        if (m === 'local') Object.assign(body, { driver: f.driver.value, port: f.port.value, share: f.share.checked, extra: { vendorid: f.vendorid.value, productid: f.productid.value, serial: f.serial.value } });
        if (m === 'remote') Object.assign(body, { host: f.host.value, hostPort: f.hostPort.value, upsName: f.upsName.value, user: f.user.value, password: f.password.value });
        try {
          d = await api.post('/api/ups', body);
          found = null; names = null;
          toast(t('Saved.'));
          draw(d.mode);
        } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
      });
    };
    draw(d.mode);
    // The status every 5 s while this tab is open; the form stays as it is.
    const refresh = async () => {
      if (runId !== upsRun || settingsTab() !== 'ups' || !el.isConnected || !$('#upsForm', el)) return;
      try {
        const n = await api.get('/api/ups');
        if (settingsTab() !== 'ups' || !$('#upsForm', el)) return;
        d = { ...n, config: d.config };
        $('[data-ups-status]', el).innerHTML = statusHtml();
        $('[data-ups-share]', el).innerHTML = shareHtml();
        const open = $('[data-ups-vars] details', el);
        $('[data-ups-vars]', el).innerHTML = varsHtml(open && open.open);
        $('[data-ups-events]', el).innerHTML = eventsHtml();
      } catch { /* try again next time */ }
      setTimeout(refresh, 5000);
    };
    setTimeout(refresh, 5000);
  }

  async function coolingPane(el) {
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let d;
    try { d = await api.get('/api/fans'); } catch (e) { el.innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    if (settingsTab() !== 'cooling') return;
    // Plain names: the processor (also older AMD CPUs, whose k10temp has no label), disks, NVMe, the graphics card and the board's chip.
    const BOARD_CHIP = /^(nct|it8|f71|w83|asus|gigabyte|nct6687)/;
    const tName = (x) => {
      if (x.name) return x.name;
      if (x.id === 'gpu') return t('Graphics card') + (x.label ? ' · ' + x.label : '');
      if (x.cpu) return t('Processor') + (x.label && !/^T(ctl|die)$/.test(x.label) ? ' · ' + x.label : '');
      if (x.chip === 'drivetemp') return t('Disk {name}', { name: x.label || x.n });
      if (x.chip === 'nvme') return t('NVMe SSD') + (x.label && x.label !== 'Composite' ? ' · ' + x.label : '');
      if (/^(amdgpu|radeon|nouveau)$/.test(x.chip)) return t('Graphics card') + (x.label ? ' · ' + x.label : '');
      if (BOARD_CHIP.test(x.chip)) return x.label ? x.label + ' · ' + t('Motherboard') : t('Motherboard sensor {n}', { n: x.n });
      return [x.label || t('Sensor {n}', { n: x.n }), x.chip].join(' · ');
    };
    // The processor first, then the rest as the server listed them.
    const byCpu = (list) => [...list].sort((a, b) => (b.cpu ? 1 : 0) - (a.cpu ? 1 : 0));
    const fName = (f, i) => f.name || f.label || t('Fan {n}', { n: i + 1 });
    const DEF_POINTS = [[30, 25], [45, 35], [60, 60], [75, 100]];
    const tempsHtml = () => byCpu(d.temps).map((x) => `<li data-temp="${esc(x.id)}"><span>${esc(tName(x))}</span><b class="${tempClass(x.value >= 70 ? 51 : x.value >= 55 ? 46 : 40)}">${nf.format(x.value)} °C</b></li>`).join('');
    const curveSvg = (points) => {
      const p = [...points].sort((a, b) => a[0] - b[0]), X = (v) => 8 + (v / 100) * 224, Y = (v) => 92 - (v / 100) * 84;
      return `<svg class="fan-curve" viewBox="0 0 240 100" aria-hidden="true"><path class="grid" d="M8 8V92H232"/>
        <polyline points="${[[0, p[0] ? p[0][1] : 100], ...p, [100, p.length ? p[p.length - 1][1] : 100]].map(([a, b]) => X(Math.min(100, a)) + ',' + Y(b)).join(' ')}"/>
        ${p.map(([a, b]) => `<circle cx="${X(Math.min(100, a))}" cy="${Y(b)}" r="3"/>`).join('')}</svg>`;
    };
    const sourceRow = (id) => `<div class="fan-src"><select class="field" data-src>${byCpu(d.temps).map((x) => `<option value="${esc(x.id)}"${x.id === id ? ' selected' : ''}>${esc(tName(x))} · ${nf.format(x.value)} °C</option>`).join('')}</select>
      <button class="btn sm" type="button" data-src-del aria-label="${esc(t('Remove'))}">×</button></div>`;
    const fanHtml = (f, i) => {
      const p = f.pwm;
      const head = `<div class="fan-head"><span class="fan-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M12 10c0-4 1-7 4-7s3 4-2 7M14 12c4 0 7 1 7 4s-4 3-7-2M12 14c0 4-1 7-4 7s-3-4 2-7M10 12c-4 0-7-1-7-4s4-3 7 2"/></svg></span>
        <div class="fan-title"><b>${esc(fName(f, i))}</b><span class="muted small">${esc([f.chip, f.label && f.name ? f.label : null].filter(Boolean).join(' · '))}</span>
          ${p && p.calib ? `<span class="muted small fan-calib">${esc(p.calib.start != null ? t('Starts at {start}%, stops at {stop}% · max {rpm} rpm', { start: p.calib.start, stop: p.calib.stop != null ? p.calib.stop : 0, rpm: nf0.format(p.calib.maxRpm || 0) })
            : t('Never stops · max {rpm} rpm', { rpm: nf0.format(p.calib.maxRpm || 0) }))}</span>` : ''}</div>
        <div class="fan-now"><b data-rpm="${esc(f.id)}">${f.rpm == null ? '–' : nf0.format(f.rpm) + ' rpm'}</b><span class="muted small" data-pct="${esc(f.id)}">${p && p.percent != null ? p.percent + '%' : ''}</span></div></div>`;
      if (!p) return `<li class="fan-card">${head}<p class="muted small">${t('This fan can only be read: its speed is set by the BIOS.')}</p></li>`;
      if (!p.writable) return `<li class="fan-card">${head}<p class="muted small">${t('This fan can\'t be controlled: the chip doesn\'t allow it. Use the fan settings in the BIOS.')}</p></li>`;
      const pts = p.points || DEF_POINTS;
      return `<li class="fan-card" data-fan="${esc(p.id)}">${head}
        <form class="fan-form" novalidate>
          <div class="fld-row">
            <label class="fld"><span>${t('Name')}</span><input class="field" name="name" value="${esc(f.name || '')}" placeholder="${esc(fName(f, i))}" maxlength="40" autocomplete="off"></label>
            <div class="fld"><span>${t('Mode')}</span><div class="seg" role="radiogroup">${[['auto', t('Auto (BIOS)')], ['fixed', t('Fixed')], ['curve', t('Curve')]].map(([k, l]) =>
              `<button type="button" role="radio" aria-checked="${p.mode === k ? 'true' : 'false'}" data-mode="${k}">${esc(l)}</button>`).join('')}</div></div>
          </div>
          <input type="hidden" name="mode" value="${esc(p.mode)}">
          <div data-show="fixed"${p.mode === 'fixed' ? '' : ' hidden'}><label class="fld"><span>${t('Speed')} <b data-fixed-out>${p.fixed}%</b></span><input type="range" name="percent" min="0" max="100" step="5" value="${p.fixed}"></label></div>
          <div data-show="curve" class="fan-curve-box"${p.mode === 'curve' ? '' : ' hidden'}>
            <div class="fld"><span>${t('Follows')} ${hint(t('With more than one sensor the highest temperature counts, e.g. the processor and the graphics card.'))}</span>
              <div class="fan-sources" data-sources>${(p.sources && p.sources.length ? p.sources : [p.source || (d.temps.find((y) => y.cpu) || d.temps[0] || {}).id]).map((id) => sourceRow(id)).join('')}</div>
              <button class="btn sm" type="button" data-src-add>${t('+ Sensor')}</button></div>
            <div class="fan-points"><table><thead><tr><th>°C</th><th>%</th><th></th></tr></thead><tbody>${pts.map(([a, b]) => `<tr><td><input class="field sm" type="number" min="0" max="110" value="${a}" data-pt="t"></td><td><input class="field sm" type="number" min="0" max="100" value="${b}" data-pt="p"></td><td><button class="btn sm" type="button" data-pt-del aria-label="${esc(t('Remove'))}">×</button></td></tr>`).join('')}</tbody></table>
              <button class="btn sm" type="button" data-pt-add>${t('+ Point')}</button></div>
            <div data-curve-svg>${curveSvg(pts)}</div>
          </div>
          <details class="fan-more" data-show="fixed curve"${p.mode === 'auto' ? ' hidden' : ''}><summary>${t('Response')}</summary>
            <div class="fld-row">
              <label class="fld" data-show-in="curve"${p.mode === 'curve' ? '' : ' hidden'}><span>${t('Hysteresis')} ${hint(t('The fan only slows down once the temperature dropped this much. Stops the speed going up and down all the time.'))}</span>
                <span class="fan-unit"><input class="field sm" type="number" name="hyst" min="0" max="15" step="0.5" value="${p.hyst != null ? p.hyst : 2}"> °C</span></label>
              <label class="fld"><span>${t('Speed up')} ${hint(t('How fast the fan may speed up, in % per second. 0 = right away.'))}</span>
                <span class="fan-unit"><input class="field sm" type="number" name="stepUp" min="0" max="100" value="${p.stepUp || 0}"> %/s</span></label>
              <label class="fld"><span>${t('Slow down')} ${hint(t('How fast the fan may slow down, in % per second. A low value keeps it quieter after a short peak. 0 = right away.'))}</span>
                <span class="fan-unit"><input class="field sm" type="number" name="stepDown" min="0" max="100" value="${p.stepDown || 0}"> %/s</span></label>
            </div></details>
          <div data-show="fixed curve"${p.mode === 'auto' ? ' hidden' : ''}><label class="fld fan-min"><span>${t('Never below')} ${hint(t('Some fans stop or don\'t start again below a certain speed. MajaOS never goes lower than this.'))}</span>
            <input class="field sm" type="number" name="min" min="0" max="100" value="${p.min}"> %</label></div>
          <p class="form-error" role="alert"></p>
          <div class="btn-row"><button class="btn primary sm" type="submit">${t('Save')}</button></div>
        </form></li>`;
    };
    const draw = () => {
      el.innerHTML = `${paneHint(t('MajaOS reads the temperatures and fans of the motherboard. Auto leaves a fan to the BIOS. With Fixed or Curve MajaOS sets it; from {hot} °C on the processor every fan runs at full speed, and when MajaOS stops the BIOS takes over again.', { hot: d.hot }))}
        <h2 class="pane-title">${t('Temperatures')}</h2>
        ${d.temps.length ? `<ul class="temp-grid">${tempsHtml()}</ul>` : `<p class="muted">${t('No temperature sensors found.')}</p>`}
        <h2 class="pane-title">${t('Fans')}</h2>
        ${d.controllable ? `<div class="fan-detect" data-fan-detect>${detectHtml(d.detect)}</div>` : ''}
        ${d.fans.length ? `<ul class="fan-list">${d.fans.map(fanHtml).join('')}</ul>` : ''}
        ${!d.controllable ? `<div class="fan-diag" data-fan-diag><p class="muted">${d.fans.length ? t('These fans can only be read. Checking what your motherboard\'s sensor chip needs…') : t('No fans found. Checking which sensor chip your motherboard has…')}</p></div>` : ''}
        <div class="btn-row"><button class="btn" type="button" data-fan-probe>${t('Look for sensors')}</button></div>`;
    };
    // Detect fans: which channel drives which fan, and where each fan stops and starts (like FanControl's pairing).
    const detectHtml = (j) => {
      if (j && j.state === 'running') return `<div class="fan-detect-run"><b>${t('Detecting fans…')}</b> <span class="muted small">${esc(tr(j.step || ''))}</span>
        <div class="bar"><span style="width:${Math.max(2, j.percent || 0)}%"></span></div>
        <p class="muted small">${t('The fans speed up and slow down one by one. This takes about a minute per fan.')}</p></div>`;
      const res = j && j.state === 'done' ? `<span class="muted small">${t('{n} of {total} channels drive a fan.', { n: j.results.filter((r) => r.fan).length, total: j.results.length })}</span>`
        : j && j.state === 'failed' ? `<span class="small temp-bad">${esc(tr(j.error || ''))}</span>` : '';
      return `<div class="fan-detect-idle"><div><b>${t('Detect fans')}</b> ${hint(t('MajaOS turns each channel up and down to see which fan it drives, and measures at which speed each fan stops and starts again. Curves then never let a fan stall.'))}
        <div>${res}</div></div><button class="btn" type="button" data-fan-detect-start>${t('Detect fans')}</button></div>`;
    };
    const followDetect = async () => {
      let j;
      try { j = await api.get('/api/fans/detect'); } catch (e) { return; }
      const box = $('[data-fan-detect]', el);
      if (!box || settingsTab() !== 'cooling') return;
      if (j.state === 'running') { box.innerHTML = detectHtml(j); setTimeout(followDetect, 1500); return; }
      try { d = await api.get('/api/fans'); } catch (e) { /* keep the old numbers */ }
      draw();
      if (j.state === 'done') toast(t('Fans detected.'));
    };
    // No fans: what the board's sensor chip needs, with whether a restart is needed, before anything is installed.
    const REBOOT = { no: ['ok', 'No restart needed'], yes: ['warn', 'Needs a restart'], maybe: ['warn', 'Maybe a restart'] };
    const REBOOT_WHY = { yes: 'The BIOS keeps this chip for itself. MajaOS allows the driver from the next start, so the server has to restart once.',
      maybe: 'The driver is already loaded but sees no fans. If the BIOS keeps the chip for itself, MajaOS allows it from the next start (one restart).' };
    const diagnose = async (fresh) => {
      const box = $('[data-fan-diag]', el); if (!box) return;
      let g;
      try { g = await api.post('/api/fans/diagnose', { fresh: !!fresh }); }
      catch (e) { box.innerHTML = `<p class="small temp-bad">${esc(e.message)}</p>`; return; }
      if (!box.isConnected) return;
      if (g.state === 'none') { box.innerHTML = `<p class="muted">${t('MajaOS found no sensor chip on this motherboard. Its fans can only be set in the BIOS.')}</p>`; return; }
      if (g.state === 'unsupported') { box.innerHTML = `<p class="muted">${esc(t('The sensor chip {chip} has no driver in this Linux version yet. Set the fans in the BIOS.', { chip: g.chip }))}</p>`; return; }
      if (g.state === 'community' && g.community) {
        box.innerHTML = `<div class="upd-card new"><span class="nv-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg></span>
          <div class="upd-text"><b>${esc(t('Sensor chip: {chip}', { chip: g.chip }))}</b>
            <div class="muted small">${esc(t('Linux itself can\'t control this chip yet. A driver from the community can: {repo} (version {commit}).', { repo: g.community.repo, commit: g.community.commit }))}
              ${hint(t('MajaOS downloads exactly this version, builds it for this kernel (DKMS) and builds it again after a kernel update. No restart needed.'))}</div>
            ${g.secureBoot ? `<div class="small temp-bad">${t('Secure Boot is on: a driver built on this server would not load. Turn Secure Boot off in the BIOS first.')}</div>` : ''}
            ${g.community.installed ? `<div class="muted small">${t('This driver is already installed.')}</div>` : ''}</div>
          <div class="btn-row"><button class="btn primary" type="button" data-fan-install data-community="1"${g.secureBoot ? ' disabled' : ''}>${t('Install driver')}</button></div></div>`;
        return;
      }
      const [cls, label] = REBOOT[g.reboot] || REBOOT.no;
      box.innerHTML = `<div class="upd-card new"><span class="nv-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg></span>
        <div class="upd-text"><b>${esc(t('Sensor chip: {chip}', { chip: g.chip }))}</b>
          <div class="muted small">${esc(t('Driver: {driver}', { driver: g.driver }))} · <span class="pill ${cls}">${esc(t(label))}</span></div>
          ${g.state === 'pending' ? `<div class="muted small">${t('The driver is installed. Restart the server once to see the fans.')}</div>` : REBOOT_WHY[g.reboot] ? `<div class="muted small">${esc(t(REBOOT_WHY[g.reboot]))}</div>` : ''}</div>
        <div class="btn-row">${g.state === 'pending' ? `<button class="btn primary" type="button" data-fan-reboot>${t('Restart now')}</button>`
          : `<button class="btn primary" type="button" data-fan-install data-reboot="${esc(g.reboot)}">${t('Install driver')}</button>`}</div></div>`;
    };
    draw();
    diagnose(false);
    if (d.detect && d.detect.state === 'running') setTimeout(followDetect, 1500);
    // Live numbers, without redrawing the forms.
    const live = async () => {
      if (settingsTab() !== 'cooling' || !el.isConnected || !$('.temp-grid, .fan-list', el)) return;
      try {
        const n = await api.get('/api/fans');
        n.temps.forEach((x) => { const b = $(`[data-temp="${CSS.escape(x.id)}"] b`, el); if (b) { b.textContent = nf.format(x.value) + ' °C'; b.className = tempClass(x.value >= 70 ? 51 : x.value >= 55 ? 46 : 40); } });
        n.fans.forEach((f) => {
          const r = $(`[data-rpm="${CSS.escape(f.id)}"]`, el); if (r) r.textContent = f.rpm == null ? '–' : nf0.format(f.rpm) + ' rpm';
          const p = $(`[data-pct="${CSS.escape(f.id)}"]`, el); if (p) p.textContent = f.pwm && f.pwm.percent != null ? f.pwm.percent + '%' : '';
        });
      } catch (e) { /* keep the last numbers */ }
      setTimeout(live, 2000);
    };
    setTimeout(live, 2000);
    const points = (form) => $$('tbody tr', form).map((tr) => [Number($('[data-pt="t"]', tr).value), Number($('[data-pt="p"]', tr).value)]);
    el.onclick = async (e) => {
      if (e.target.closest('[data-fan-reboot]')) { powerAction('reboot'); return; }
      const inst = e.target.closest('[data-fan-install]');
      if (inst) {
        const reboot = inst.dataset.reboot, community = inst.dataset.community === '1';
        if (reboot === 'yes' && !(await ask(t('Install the driver? The server needs one restart before the fans can be controlled.'), t('Install driver')))) return;
        if (community && !(await ask(t('Install the driver from the community? MajaOS downloads it from GitHub and builds it for this kernel. This takes a few minutes.'), t('Install driver')))) return;
        inst.disabled = true; inst.textContent = community ? t('Building the driver… (a few minutes)') : t('Installing…');
        try {
          const r = await api.post('/api/fans/install', { community });
          d = r; draw();
          if (r.reboot) toast(t('The driver is installed. Restart the server once to see the fans.'), false, { action: { label: t('Restart now'), run: () => powerAction('reboot') } });
          else toast(t('The driver is installed: the fans are there.'));
          if (!d.fans.length) diagnose(true);
        } catch (ex) { toast(ex.message, true); inst.disabled = false; inst.textContent = t('Install driver'); }
        return;
      }
      if (e.target.closest('[data-fan-probe]')) {
        const b = e.target.closest('[data-fan-probe]'); b.disabled = true; b.textContent = t('Looking…');
        try { const r = await api.post('/api/fans/probe'); d = r; draw(); if (!d.fans.length) diagnose(true); toast(r.loaded.length ? t('Sensor drivers loaded: {list}', { list: r.loaded.join(', ') }) : t('No new sensors found.')); }
        catch (ex) { toast(ex.message, true); b.disabled = false; b.textContent = t('Look for sensors'); }
        return;
      }
      const det = e.target.closest('[data-fan-detect-start]');
      if (det) {
        if (!(await ask(t('Detect fans? Every controlled fan runs at full speed for a moment, then each one slows down and stops one by one. This takes about a minute per fan.'), t('Detect fans')))) return;
        det.disabled = true;
        try { const j = await api.post('/api/fans/detect'); $('[data-fan-detect]', el).innerHTML = detectHtml(j); setTimeout(followDetect, 1500); }
        catch (ex) { toast(ex.message, true); det.disabled = false; }
        return;
      }
      const form = e.target.closest('.fan-form'); if (!form) return;
      const m = e.target.closest('[data-mode]');
      if (m) {
        form.elements.mode.value = m.dataset.mode;
        $$('[data-mode]', form).forEach((x) => x.setAttribute('aria-checked', String(x === m)));
        $$('[data-show]', form).forEach((x) => { x.hidden = !x.dataset.show.split(' ').includes(m.dataset.mode); });
        $$('[data-show-in]', form).forEach((x) => { x.hidden = x.dataset.showIn !== m.dataset.mode; });
        return;
      }
      if (e.target.closest('[data-src-add]')) {
        const box = $('[data-sources]', form);
        if ($$('[data-src]', box).length >= 4) return;
        const used = $$('[data-src]', box).map((x) => x.value);
        box.insertAdjacentHTML('beforeend', sourceRow((d.temps.find((x) => !used.includes(x.id)) || d.temps[0]).id));
        return;
      }
      if (e.target.closest('[data-src-del]')) {
        if ($$('[data-src]', form).length <= 1) return;
        e.target.closest('.fan-src').remove();
        return;
      }
      if (e.target.closest('[data-pt-add]')) {
        const rows = points(form), last = rows[rows.length - 1] || [60, 60];
        if (rows.length >= 8) return;
        $('tbody', form).insertAdjacentHTML('beforeend', `<tr><td><input class="field sm" type="number" min="0" max="110" value="${Math.min(110, last[0] + 10)}" data-pt="t"></td><td><input class="field sm" type="number" min="0" max="100" value="${Math.min(100, last[1] + 15)}" data-pt="p"></td><td><button class="btn sm" type="button" data-pt-del aria-label="${esc(t('Remove'))}">×</button></td></tr>`);
        $('[data-curve-svg]', form).innerHTML = curveSvg(points(form));
        return;
      }
      if (e.target.closest('[data-pt-del]')) {
        if ($$('tbody tr', form).length <= 2) return;
        e.target.closest('tr').remove(); $('[data-curve-svg]', form).innerHTML = curveSvg(points(form));
      }
    };
    el.oninput = (e) => {
      const form = e.target.closest('.fan-form'); if (!form) return;
      if (e.target.name === 'percent') $('[data-fixed-out]', form).textContent = e.target.value + '%';
      if (e.target.dataset.pt) $('[data-curve-svg]', form).innerHTML = curveSvg(points(form));
    };
    el.onsubmit = async (e) => {
      const form = e.target.closest('.fan-form'); if (!form) return;
      e.preventDefault();
      const id = form.closest('[data-fan]').dataset.fan, err = $('.form-error', form), btn = $('[type=submit]', form);
      const mode = form.elements.mode.value;
      if (mode !== 'auto' && Number(form.elements.min.value) < 20 && !(await ask(t('A minimum below 20% can stop some fans completely. Continue?'), t('Save')))) return;
      err.textContent = ''; btn.disabled = true;
      try {
        const sources = $$('[data-src]', form).map((x) => x.value);
        d = await api.post('/api/fans/channel', { id, name: form.elements.name.value.trim(), mode, percent: Number(form.elements.percent.value),
          min: Number(form.elements.min.value), source: sources[0] || null, sources, points: points(form),
          hyst: form.elements.hyst ? form.elements.hyst.value : null, stepUp: form.elements.stepUp.value, stepDown: form.elements.stepDown.value });
        toast(t('Saved.'));
        draw();
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    };
  }

  // Settings → Migration: where to move from (now Unraid). A running move shows its steps right away.
  async function migrationPane(el) {
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    const p = await api.get('/api/unraid/progress').catch(() => ({ state: 'idle' }));
    if (settingsTab() !== 'migration') return;
    if (p.state === 'running') { unraidProgress(el); return; }
    el.innerHTML = `${paneHint(t('Move from Unraid to MajaOS. Choose whether to connect the Unraid USB stick and disks here, or copy from a running Unraid server over the network.'))}
      <section class="pool-card plain mig-card">
        <span class="mig-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 7h11M11 3l4 4-4 4M20 17H9M13 13l-4 4 4 4"/></svg></span>
        <div class="mig-text"><b>${t('Migrate from Unraid to MajaOS')}</b><div class="muted small">${t('A few steps take your shared folders, users, apps and VMs from Unraid to this server. Nothing starts before you checked the overview.')}
          <div class="btn-row" style="margin-top:12px"><button class="btn primary" type="button" data-mig-start>${t('Start the migration')}</button></div>
        </div></div>
      </section>
      <section class="pool-card plain mig-card mig-hardware">
        <span class="mig-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9zM9 1v3m6-3v3M9 20v3m6-3v3M1 9h3m-3 6h3m16-6h3m-3 6h3"/></svg></span>
        <div class="mig-text"><b>${t('Move MajaOS to new hardware')}</b>
          <div class="muted small">${t('Set up a fresh MajaOS server with new disks, then bring your apps, virtual machines and settings across.')}</div>
          <details class="mig-hardware-details"><summary>${t('How the move works')}</summary>
            <ol><li>${t('Install MajaOS on the new boot drive and create a pool on the new data drives.')}</li>
            <li>${t('On the old server, back up apps and virtual machines to storage both servers can reach.')}</li>
            <li>${t('On the new server, restore those backups and set storage paths, network addresses and hardware options.')}</li></ol>
            <p class="muted small">${t('New disks do not contain the old data automatically. Copy shared files separately and keep the old server until you have checked the new one.')}</p>
          </details>
          <button class="btn primary" type="button" data-mig-hardware>${t('Prepare migration')}</button>
          <p class="form-error" role="alert" data-mig-hardware-msg></p></div>
      </section>`;
    $('[data-mig-start]', el).addEventListener('click', () => openUnraidWizard());
    $('[data-mig-hardware]', el).addEventListener('click', () => {
      backupWindow('system');
      toast(t('Create app and VM backups on storage the new server can reach, then restore them there.'));
    });
  }
  function openUnraidWizard() {
    openWindow(t('Migrate from Unraid to MajaOS'), '<div class="ur-root"></div>');
    unraidConnect($('.ur-root', $('#winBody')));
  }
  // The steps at the top of the migration wizard: done, the one you are on, and the ones still to come.
  const wzSteps = (labels, now) => `<ol class="wz-steps">${labels.map((label, i) => `<li class="${i < now ? 'done' : i === now ? 'now' : ''}"${i === now ? ' aria-current="step"' : ''}><span>${i < now ? '✓' : i + 1}</span>${esc(label)}</li>`).join('')}</ol>`;
  const UR_OUTLINE = () => [t('Connect'), t('Choose'), t('Check'), t('Move')];
  // Step 1: how MajaOS reaches Unraid. Over the network (SSH) or the stick and disks in this server.
  function unraidConnect(el, how = 'network', given = {}) {
    const net = how === 'network';
    el.innerHTML = `<form class="wz ur-wz" data-ur-connect novalidate>
      ${wzSteps(UR_OUTLINE(), 0)}
      <div class="wz-body">
        <h3 class="wz-q">${t('How can MajaOS reach your Unraid server?')}</h3>
        <div class="pool-kinds" role="radiogroup" aria-label="${esc(t('How can MajaOS reach your Unraid server?'))}">
          <label class="layout${net ? ' on' : ''}"><input type="radio" name="how" value="network"${net ? ' checked' : ''}><b>${t('Over the network')}</b>
            <span class="small muted">${t('Your Unraid server keeps running. MajaOS signs in with SSH and copies what you choose.')}</span></label>
          <label class="layout${net ? '' : ' on'}"><input type="radio" name="how" value="usb"${net ? '' : ' checked'}><b>${t('USB stick and disks')}</b>
            <span class="small muted">${t('The Unraid USB stick and its disks are in this server. The data disks keep their files.')}</span></label>
        </div>
        ${net ? `<div class="ur-fields">
            <label class="fld"><span>${t('Address')}</span><input class="field" name="host" value="${esc(given.host || '')}" placeholder="${esc(t('e.g. 192.168.1.10 or tower.local'))}" autocomplete="off" spellcheck="false" required></label>
            <label class="fld"><span>${t('User name')}</span><input class="field" name="user" value="${esc(given.user || 'root')}" autocomplete="off" spellcheck="false"></label>
            <label class="fld"><span>${t('Password')}</span><input class="field" name="password" type="password" autocomplete="off"></label>
          </div>
          <p class="muted small">${t('Turn SSH on in Unraid first: Settings → Management Access → Use SSH.')}</p>`
        : `<p class="muted small">${t('Shut down Unraid, put its USB stick and disks in this server, then look for them. Disks you plug in while the server runs may need Look for new disks in Storage.')}</p>`}
      </div>
      <p class="form-error" role="alert"></p>
      <div class="btn-row wz-btns"><button class="btn" type="button" data-ur-cancel>${t('Cancel')}</button><span class="grow"></span>
        <button class="btn primary" type="submit">${net ? t('Connect') : t('Look for the stick')}</button></div>
    </form>`;
    const form = $('[data-ur-connect]', el);
    const keep = () => ({ host: form.elements.host ? form.elements.host.value : given.host, user: form.elements.user ? form.elements.user.value : given.user });
    form.addEventListener('change', (e) => { if (e.target.name === 'how') unraidConnect(el, e.target.value, keep()); });
    $('[data-ur-cancel]', form).addEventListener('click', () => win.close());
    const first = net ? form.elements.host : null;
    if (first) setTimeout(() => (form.elements.host.value ? form.elements.password : first).focus(), 0);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', form), btn = $('[type=submit]', form);
      err.textContent = '';
      if (!net) { unraidFlow(el); return; }
      if (!form.elements.host.value.trim()) { err.textContent = t('Fill in the address of your Unraid server.'); form.elements.host.focus(); return; }
      if (!form.elements.password.value) { err.textContent = t('Fill in the password of that user.'); form.elements.password.focus(); return; }
      btn.disabled = true; btn.textContent = t('Connecting…');
      try {
        const r = await api.post('/api/unraid/connect', { host: form.elements.host.value.trim(), user: form.elements.user.value.trim(), password: form.elements.password.value });
        unraidFlow(el, false, r);
      } catch (ex) { err.textContent = tr(ex.message); btn.disabled = false; btn.textContent = t('Connect'); }
    });
  }
  // given: the answer of /api/unraid/connect (over SSH); otherwise the stick (or the connection that is open) is read.
  // A wizard: one page per kind of thing to take over (only the kinds the server has), then the overview, then the move.
  async function unraidFlow(el, fresh, given) {
    el.innerHTML = `<div class="ur-root"><div class="wz ur-wz">${wzSteps(UR_OUTLINE(), 0)}<p class="lead">${t('Looking for the Unraid USB stick and its disks…')}</p></div></div>`;
    const body = $('.ur-root', el);
    const toConnect = (how) => { api.post('/api/unraid/close').catch(() => {}); unraidConnect(el, how); };
    let r = given;
    if (!r) {
      try { r = await api.get('/api/unraid' + (fresh ? '?fresh=1' : '')); }
      catch (e) {
        body.innerHTML = `<div class="wz ur-wz">${wzSteps(UR_OUTLINE(), 0)}<p class="lead">${esc(tr(e.message))}</p>
          <div class="btn-row wz-btns"><button class="btn" type="button" data-ur-back>${t('Back')}</button></div></div>`;
        $('[data-ur-back]', body).addEventListener('click', () => toConnect('usb')); return;
      }
    }
    if (!body.isConnected) return;
    if (r.running) { unraidProgress(body); return; }
    if (!r.found) {
      body.innerHTML = `<div class="wz ur-wz">${wzSteps(UR_OUTLINE(), 0)}
        <div class="wz-body"><h3 class="wz-q">${t('No Unraid USB stick found.')}</h3>
        <p class="muted">${t('Put the Unraid USB stick and the disks of your Unraid server in this server. Disks you plug in while it runs may need Look for new disks in Storage.')}</p></div>
        <div class="btn-row wz-btns"><button class="btn" type="button" data-ur-back>${t('Back')}</button><span class="grow"></span><button class="btn primary" type="button" data-ur-again>${t('Look again')}</button></div></div>`;
      $('[data-ur-back]', body).addEventListener('click', () => toConnect('usb'));
      $('[data-ur-again]', body).addEventListener('click', () => unraidFlow(el, true));
      return;
    }
    const net = r.mode === 'ssh';
    const ROLE_NAME = { data: 'Data disk', parity: 'Parity disk', cache: 'Cache', encrypted: 'Encrypted', zfs: 'ZFS pool', other: 'Other disk' };
    const kindOf = (d) => (d.transport === 'nvme' ? 'NVMe' : d.rotational ? 'HDD' : 'SSD');
    const poolDisks = r.disks.filter((d) => ['data', 'parity'].includes(d.role) || (d.role === 'other' && !d.fs));
    // What happens on Unraid to an app or VM that comes along (over the network).
    const onUnraid = (running, vm) => [running ? t(vm ? 'is shut down on Unraid' : 'stops on Unraid') : null, t('autostart goes off on Unraid')].filter(Boolean).join(' · ');
    // Ports of an app that are taken on this server: where they go instead, or (host network) that they can't move.
    // A moved port has a field: the free port MajaOS found, which the user can change.
    const portNotes = (p, i) => !p ? '' : [
      ...(p.moved || []).map((m) => `<span class="small temp-warn ur-port">${esc(t('Port {from} is already used by {app} here.', { from: m.from, app: tr(m.app) }))}</span>
        <label class="ur-port-edit small"><span>${esc(t('Port for this app instead of {from}', { from: m.from }))}</span><input class="field sm" data-ur-port="${i}" data-key="${esc(m.key)}" data-suggest="${esc(m.to)}" value="${esc(m.to)}" inputmode="numeric" autocomplete="off" spellcheck="false" aria-label="${esc(t('New port for {name}', { name: m.name || m.from }))}"></label>
        <span class="small temp-bad ur-port-err" data-ur-port-err="${i}:${esc(m.key)}"></span>`),
      ...(p.stuck || []).map((m) => `<span class="small temp-bad ur-port">${esc(t('Port {port} is already used by {app} here. On the host network the app can\'t use another port: it won\'t start until {app} stops.', { port: m.port, app: tr(m.app) }))}</span>`),
    ].join('');
    const appRow = (a, i) => `<li data-ur-find="${esc((a.name + ' ' + a.image).toLowerCase())}"><label class="check ur-item"><input type="checkbox" data-ur-app="${i}"${a.installed ? ' checked' : ''}>
        <span class="ur-icon">${a.icon ? `<img src="${esc(a.icon)}" alt="" loading="lazy">` : ''}</span>
        <span class="ur-text"><b>${esc(a.name)}</b>${net && a.installed ? ` <span class="pill${a.state === 'running' ? ' ok' : ''}">${esc(a.state === 'running' ? t('Running') : t('Stopped'))}</span>` : ''}<br><span class="muted small">${esc(a.image)}${net && a.installed ? ' · ' + esc(onUnraid(a.state === 'running')) : ''}</span></span></label>
      <div class="row-side"><select class="field sm" data-ur-appdata="${i}" aria-label="${esc(t('App data of {name}', { name: a.name }))}">
        <option value="1">${esc(a.dataSize != null ? t('With app data ({size})', { size: bytes(a.dataSize) }) : t('With app data'))}</option>
        <option value="0">${t('Without app data')}</option></select></div>${portNotes(a.ports, i) ? `<div class="ur-ports">${portNotes(a.ports, i)}</div>` : ''}</li>`;
    const vmRow = (v, i) => {
      const size = v.disks.reduce((n, d) => n + (d.size || 0), 0);
      const notes = [v.vcpus ? t('{n} vCPUs', { n: v.vcpus }) : null, v.memory ? bytes(v.memory) + ' RAM' : null, size ? t('disk {size}', { size: bytes(size) }) : null,
        v.disks.length > 1 ? t('only the first disk') : null, v.passthrough ? t('without passed-through devices') : null, v.disks.some((d) => d.at) ? null : t('disk not found'),
        net ? onUnraid(v.state && !/shut off/i.test(v.state), true) : null].filter(Boolean);
      return `<li><label class="check ur-item"><input type="checkbox" data-ur-vm="${i}"${v.disks.some((d) => d.at) ? ' checked' : ' disabled'}>
        <span><b>${esc(v.name)}</b><br><span class="muted small">${esc(notes.join(' · '))}</span></span></label></li>`;
    };
    // The first row of each list, like the head of a table: one box above the others that ticks all of them, and the count.
    const th = `<li class="ur-th"><label class="check ur-all"><input type="checkbox" data-ur-all><span>${t('Select all')}</span></label><span class="muted small" data-ur-count></span></li>`;
    const liveApps = r.apps.map((a, i) => [a, i]).filter(([a]) => a.installed);
    const oldApps = r.apps.map((a, i) => [a, i]).filter(([a]) => !a.installed);
    // The pages: [id, title in the steps, question, explanation, html].
    const pages = [];
    if (!net && poolDisks.length) pages.push(['disks', t('Disks'), t('Do the data disks come along?'),
      t('The data disks keep their files: nothing is copied or formatted. They become a pool with mixed disks. The parity disk is erased and gets new parity; until that first parity update is done (hours), the files aren\'t protected.'),
      `<label class="check ur-choice"><input type="checkbox" data-ur-pool${poolDisks.some((d) => d.role === 'data') ? ' checked' : ''}> <b>${t('Take over the data disks as a pool')}</b></label>
      <div data-ur-poolbox>
        <label class="fld"><span>${t('Pool name')}</span><input class="field" data-ur-poolname value="media" maxlength="32" autocomplete="off" spellcheck="false"></label>
        <ul class="rows">${poolDisks.map((d) => `<li><div><div class="row-title">${esc(d.name)} · ${esc(bytes(d.size))} <span class="pill">${esc(t(ROLE_NAME[d.role] || d.role))}</span></div>
            <div class="row-sub">${esc([d.model, kindOf(d), d.fs, d.used != null ? t('{size} used', { size: bytes(d.used) }) : null, (d.folders || []).slice(0, 6).join(', ')].filter(Boolean).join(' · '))}</div></div>
          <div class="row-side"><select class="field sm" data-ur-role="${esc(d.name)}" aria-label="${esc(t('Role of {name}', { name: d.name }))}">
            ${d.fs ? `<option value="data"${d.role === 'data' ? ' selected' : ''}>${t('Data', null, 'disk')}</option>` : ''}
            ${d.fs ? '' : `<option value="parity"${d.role === 'parity' ? ' selected' : ''}>${t('Parity (erased)')}</option>`}
            <option value=""${d.role === 'other' ? ' selected' : ''}>${t('Not used')}</option></select></div></li>`).join('')}</ul>
      </div>
      <p class="muted small" data-ur-nopool hidden>${t('The disks stay as they are. MajaOS only reads from them.')}</p>`]);
    if (r.shares.length) pages.push(['shares', t('Shared folders'), t('Which shared folders come along?'),
      net ? t('Their files are copied over the network to the pool you choose. That can take hours for a large folder.') : t('They come along with the data disks. Files that were still on the cache are copied onto the pool.'),
      `<div data-ur-shares data-ur-group>
        ${net ? ((r.pools || []).length ? `<label class="fld"><span>${t('Copy to')}</span><select class="field" data-ur-target>${r.pools.map((p) => `<option value="${esc(p.name)}">${esc(p.name)} · ${esc(t('{size} free', { size: bytes(p.free) }))}</option>`).join('')}</select></label>`
          : `<p class="small temp-warn">${t('Create a pool first to copy shared folders to.')}</p>`) : `<p class="small temp-warn" data-ur-needpool hidden>${t('Shared folders come along with the data disks. Go back and tick the data disks to take them over.')}</p>`}
        <ul class="rows">${th}${r.shares.map((sh, i) => `<li><label class="check ur-item"><input type="checkbox" data-ur-share="${i}"${!net && sh.exported && (sh.onData.length || sh.onCache.length) ? ' checked' : ''}${net && !(r.pools || []).length ? ' disabled' : ''}>
          <span><b>${esc(sh.name)}</b>${sh.comment ? ` <span class="muted">${esc(sh.comment)}</span>` : ''}<br><span class="muted small">${esc([
            sh.exported ? (sh.guest ? t('everyone can read') : t('users: {list}', { list: Object.keys(sh.users).join(', ') || '–' })) : t('not shared on the network'),
            sh.onCache.length ? t('partly on the cache') : null].filter(Boolean).join(' · '))}</span></span></label></li>`).join('')}</ul></div>`]);
    if (r.users.length) pages.push(['users', t('Users'), t('Which users come along?'),
      t('Unraid doesn\'t give out its passwords: choose a new one for each user you take over (at least 8 characters).'),
      `<div data-ur-group><ul class="rows">${th}${r.users.map((n, i) => `<li><label class="check ur-item"><input type="checkbox" data-ur-user="${i}" checked><span><b>${esc(n)}</b></span></label>
          <div class="row-side"><input class="field sm" type="password" data-ur-pw="${i}" placeholder="${esc(t('New password'))}" aria-label="${esc(t('New password for {name}', { name: n }))}" autocomplete="new-password"></div></li>`).join('')}</ul></div>`]);
    if (r.apps.length) pages.push(['apps', t('Apps'), t('Which apps come along?'),
      t('With app data, the app\'s folder (settings, database) is copied, so it continues where it was. Without, it starts empty with the same settings.'),
      `${net ? urNote(t('A running app stops on Unraid while its data is copied. Once it runs here, its autostart on Unraid goes off, so it doesn\'t start twice. If taking it over fails, Unraid keeps it as it was.')) : ''}
      <div data-ur-group>
        ${r.apps.length > 8 ? `<input class="field" type="search" data-ur-filter placeholder="${esc(t('Search apps'))}" aria-label="${esc(t('Search apps'))}" autocomplete="off" spellcheck="false">` : ''}
        ${liveApps.length ? `<ul class="rows">${th}${liveApps.map(([a, i]) => appRow(a, i)).join('')}</ul>` : `<p class="muted small">${t('No containers found on Unraid.')}</p>`}</div>
      ${oldApps.length ? `<details class="ur-old"><summary>${esc(t('Old templates ({n})', { n: oldApps.length }))} <span class="muted small">${t('no container on Unraid anymore')}</span>
          ${hint(t('Unraid keeps the template of every app you ever installed, also after you removed it. These have no container on Unraid anymore, so you probably don\'t need them.'))}</summary>
        <div data-ur-group><ul class="rows">${th}${oldApps.map(([a, i]) => appRow(a, i)).join('')}</ul></div></details>` : ''}
      <div data-ur-folders></div>`]);
    if (r.vms.length) pages.push(['vms', t('VMs'), t('Which VMs come along?'),
      t('The VM\'s disk is copied into the VM folder, with the same vCPUs, memory and firmware.'),
      `${net ? urNote(t('A running VM is shut down on Unraid before its disk is copied. Once it exists here, its autostart on Unraid goes off.')) : ''}
      <div data-ur-group><ul class="rows">${th}${r.vms.map(vmRow).join('')}</ul></div>`]);
    pages.push(['review', t('Overview'), t('Check what will happen'), '', '<div data-ur-review></div>']);
    const labels = [t('Connect'), ...pages.map((p) => p[1]), t('Move')];
    const W = { page: 0 };
    body.innerHTML = `<div class="wz ur-wz">
      <div data-ur-steps></div>
      <p class="ur-source muted small">${esc(t('Unraid server {name}', { name: r.name || '' }))}${r.version ? ' · ' + esc(t('version {v}', { v: r.version })) : ''}${net ? ' · ' + esc(r.host) : ''}</p>
      ${r.warnings.map((w) => `<p class="small temp-warn">${esc(tr(w))}</p>`).join('')}
      <div class="wz-body">${pages.map(([id, , q, help, html]) => `<section class="ur-page" data-ur-page="${id}" hidden>
        <h3 class="wz-q">${esc(q)}</h3>${help ? `<p class="muted small ur-lead">${esc(help)}</p>` : ''}${html}</section>`).join('')}</div>
      <p class="form-error" role="alert"></p>
      <div class="btn-row wz-btns"><button class="btn" type="button" data-ur-prev></button><span class="grow"></span>
        <span class="muted small" data-ur-picked></span><button class="btn primary" type="button" data-ur-next></button></div></div>`;
    const err = $('.form-error', body);
    const usePool = () => { const c = $('[data-ur-pool]', body); return !!(c && c.checked); };
    const copied = () => (net ? $$('[data-ur-share]:checked', body).map((c) => r.shares[c.dataset.urShare].name) : []);
    // When the disks don't come along (or a share isn't copied): a folder for each share the chosen apps use.
    const drawFolders = () => {
      if (!net && $('[data-ur-poolbox]', body)) {
        $('[data-ur-poolbox]', body).hidden = !usePool();
        $('[data-ur-nopool]', body).hidden = usePool();
      }
      const sec = $('[data-ur-shares]', body);
      if (sec && !net) {
        sec.classList.toggle('muted', !usePool());
        $$('[data-ur-share]', sec).forEach((c) => { c.disabled = !usePool(); });
        const need = $('[data-ur-needpool]', sec); if (need) need.hidden = usePool();
      }
      const box = $('[data-ur-folders]', body); if (!box) return;
      const need = usePool() ? [] : [...new Set($$('[data-ur-app]:checked', body).flatMap((c) => r.apps[c.dataset.urApp].shares))].filter((x) => !copied().includes(x));
      const keep = Object.fromEntries($$('[data-ur-folder]', box).map((x) => [x.dataset.urFolder, x.value]));
      box.innerHTML = need.length ? `<div class="sub-head">${t('Folders for the apps')} ${hint(t('The apps use these Unraid folders. Choose where they are on this server; leave a field empty to leave that folder out.'))}</div>
        ${need.map((sh) => `<label class="fld"><span>/mnt/user/${esc(sh)}</span><input class="field" data-ur-folder="${esc(sh)}" value="${esc(keep[sh] != null ? keep[sh] : '')}" placeholder="/tank/${esc(sh)}" autocomplete="off" spellcheck="false"></label>`).join('')}` : '';
    };
    // The boxes a Select all button works on: the ones that can be ticked and aren't hidden by the search.
    const boxesOf = (g) => $$('.ur-item input[type=checkbox]', g).filter((c) => !c.disabled && !c.closest('li').hidden);
    const drawCounts = () => $$('[data-ur-group]', body).forEach((g) => {
      const all = $$('.ur-item input[type=checkbox]', g), on = all.filter((c) => c.checked).length, can = boxesOf(g);
      $('[data-ur-count]', g).textContent = t('{n} of {total} chosen', { n: on, total: all.length });
      const box = $('[data-ur-all]', g), ticked = can.filter((c) => c.checked).length;
      box.disabled = !can.length;
      box.checked = !!can.length && ticked === can.length;
      box.indeterminate = ticked > 0 && ticked < can.length;
    });
    const payloadOf = () => {
      const roles = $$('[data-ur-role]', body).map((x) => [x.dataset.urRole, x.value]);
      const pool = usePool() ? { name: $('[data-ur-poolname]', body).value.trim(), data: roles.filter(([, v]) => v === 'data').map(([n]) => n), parity: roles.filter(([, v]) => v === 'parity').map(([n]) => n) } : null;
      return {
        pool,
        shares: usePool() || net ? $$('[data-ur-share]:checked', body).map((c) => r.shares[c.dataset.urShare].name) : [],
        target: net && $('[data-ur-target]', body) ? $('[data-ur-target]', body).value : null,
        users: $$('[data-ur-user]:checked', body).map((c) => ({ name: r.users[c.dataset.urUser], password: $(`[data-ur-pw="${c.dataset.urUser}"]`, body).value })),
        apps: $$('[data-ur-app]:checked', body).map((c) => {
          // Only the ports the user changed: the others MajaOS picks again when the app is installed.
          const ports = Object.fromEntries($$(`[data-ur-port="${c.dataset.urApp}"]`, body).filter((x) => x.value.trim() !== x.dataset.suggest).map((x) => [x.dataset.key, x.value.trim()]));
          return { file: r.apps[c.dataset.urApp].file, data: $(`[data-ur-appdata="${c.dataset.urApp}"]`, body).value === '1', ...(Object.keys(ports).length ? { ports } : {}) };
        }),
        folders: Object.fromEntries($$('[data-ur-folder]', body).map((x) => [x.dataset.urFolder, x.value.trim()]).filter(([, v]) => v)),
        vms: $$('[data-ur-vm]:checked', body).map((c) => r.vms[c.dataset.urVm].name),
      };
    };
    // A port typed for a ticked app: a number (a range keeps its length), not used here, not by another app of this move.
    const portIssue = (inp) => {
      const a = r.apps[inp.dataset.urPort], key = inp.dataset.key;
      const all = (a.ports && a.ports.all) || [], f = all.find((x) => x.key === key) || { value: inp.dataset.suggest, mode: 'tcp' };
      const parse = (v) => { const m = String(v).trim().match(/^(\d{1,5})(?:-(\d{1,5}))?$/); return m ? [Number(m[1]), Number(m[2] || m[1])] : null; };
      const want = parse(inp.value), was = parse(f.value);
      if (!want || want[0] < 1 || want[1] > 65535 || want[1] < want[0]) return t('Use a port number from 1 to 65535.');
      if (was && want[1] - want[0] !== was[1] - was[0]) return t('This is a range of {n} ports: keep the same length, like {example}.', { n: was[1] - was[0] + 1, example: `${want[0]}-${want[0] + was[1] - was[0]}` });
      const protos = [/^udp$/i.test(f.mode) ? null : 'TCP', /udp/i.test(f.mode) ? 'UDP' : null].filter(Boolean);
      const hits = (from, to, ps, list) => list.find((x) => x.from <= to && x.to >= from && x.protos.some((p) => ps.includes(p)));
      const taken = (r.taken || []).map((x) => ({ from: Number(x.port), to: Number(x.port), protos: [x.type], app: x.app }));
      const hit = hits(want[0], want[1], protos, taken);
      if (hit) return t('Port {port} is already used by {app} here. Choose another port.', { port: inp.value.trim(), app: tr(hit.app) });
      // The other ports of this move: the ticked apps' ports as they will be.
      const others = [];
      $$('[data-ur-app]:checked', body).forEach((c) => {
        const x = r.apps[c.dataset.urApp];
        ((x.ports && x.ports.all) || []).forEach((g) => {
          if (c.dataset.urApp === inp.dataset.urPort && g.key === key) return;
          const field = $(`[data-ur-port="${c.dataset.urApp}"][data-key="${CSS.escape(g.key)}"]`, body);
          const moved = ((x.ports && x.ports.moved) || []).find((m) => m.key === g.key);
          const v = parse(field ? field.value : moved ? moved.to : g.value);
          if (v) others.push({ from: v[0], to: v[1], protos: [/^udp$/i.test(g.mode) ? null : 'TCP', /udp/i.test(g.mode) ? 'UDP' : null].filter(Boolean), app: x.name });
        });
      });
      const twice = hits(want[0], want[1], protos, others);
      return twice ? t('Port {port} is already used by {app} here. Choose another port.', { port: inp.value.trim(), app: twice.app }) : null;
    };
    const drawPorts = () => {
      let first = null;
      $$('[data-ur-port]', body).forEach((inp) => {
        const on = $(`[data-ur-app="${inp.dataset.urPort}"]`, body).checked;
        const why = on ? portIssue(inp) : null;
        const out = $(`[data-ur-port-err="${inp.dataset.urPort}:${CSS.escape(inp.dataset.key)}"]`, body);
        if (out) out.textContent = why || '';
        inp.classList.toggle('bad', !!why);
        if (why && !first) first = `${r.apps[inp.dataset.urPort].name}: ${why}`;
      });
      return first;
    };
    // Why the page can't go on (null: it can). The overview is the last check: at least one thing.
    const problem = (id) => {
      const p = payloadOf();
      if (id === 'apps') { const why = drawPorts(); if (why) return why; }
      if (id === 'disks' && p.pool && !p.pool.data.length) return t('Choose at least one data disk.');
      if (id === 'users') {
        const bad = p.users.find((u) => u.password.length < 8);
        if (bad) return t('Choose a new password of at least 8 characters for {name}.', { name: bad.name });
      }
      if (id === 'review' && !p.pool && !p.shares.length && !p.users.length && !p.apps.length && !p.vms.length) return t('Choose at least one thing to take over.');
      return null;
    };
    // What is ticked on this page, next to Next.
    const pickedText = (id) => {
      const n = (sel) => $$(sel + ':checked', body).length;
      if (id === 'disks') return usePool() ? t('The data disks come along') : t('The disks stay as they are');
      const k = (sel, one, many) => { const c = n(sel); return t(c === 1 ? one : many, { n: c }); };
      if (id === 'shares') return k('[data-ur-share]', '{n} shared folder chosen', '{n} shared folders chosen');
      if (id === 'users') return k('[data-ur-user]', '{n} user chosen', '{n} users chosen');
      if (id === 'apps') return k('[data-ur-app]', '{n} app chosen', '{n} apps chosen');
      if (id === 'vms') return k('[data-ur-vm]', '{n} VM chosen', '{n} VMs chosen');
      return '';
    };
    const draw = () => {
      const [id] = pages[W.page];
      $('[data-ur-steps]', body).innerHTML = wzSteps(labels, W.page + 1);
      $$('[data-ur-page]', body).forEach((s) => { s.hidden = s.dataset.urPage !== id; });
      err.textContent = '';
      const prev = $('[data-ur-prev]', body), next = $('[data-ur-next]', body);
      prev.textContent = t('Back');
      next.textContent = id === 'review' ? t('Start the move') : pages[W.page + 1] && pages[W.page + 1][0] === 'review' ? t('To the overview') : t('Next');
      $('[data-ur-picked]', body).textContent = pickedText(id);
      if (id === 'review') showReview(payloadOf()); else next.disabled = false;
    };
    const go = (to) => { W.page = to; draw(); const top = $('.wz-steps', body); if (top) top.scrollIntoView({ block: 'nearest' }); };
    // Before the listener below, which then redraws the counts and the folders.
    body.addEventListener('change', (e) => {
      const box = e.target.closest('[data-ur-all]'); if (!box) return;
      boxesOf(box.closest('[data-ur-group]')).forEach((c) => { c.checked = box.checked; });
    });
    const filter = $('[data-ur-filter]', body);
    if (filter) filter.addEventListener('input', () => {
      const q = filter.value.trim().toLowerCase();
      $$('[data-ur-find]', body).forEach((li) => { li.hidden = !!q && !li.dataset.urFind.includes(q); });
      const old = $('.ur-old', body); if (old && q && $$('[data-ur-find]', old).some((li) => !li.hidden)) old.open = true;
      drawCounts();
    });
    body.addEventListener('input', (e) => { if (e.target.closest('[data-ur-port]')) drawPorts(); });
    body.addEventListener('change', (e) => {
      if (e.target.closest('[data-ur-review]')) return;
      drawFolders(); drawCounts(); drawPorts();
      $('[data-ur-picked]', body).textContent = pickedText(pages[W.page][0]);
    });
    $('[data-ur-prev]', body).addEventListener('click', () => {
      if (W.page) go(W.page - 1);
      else if (net) unraidConnect(el, 'network', { host: r.host });
      else toConnect('usb');
    });
    $('[data-ur-next]', body).addEventListener('click', async () => {
      const [id] = pages[W.page];
      const why = problem(id);
      if (why) { err.textContent = why; return; }
      if (id !== 'review') { go(W.page + 1); return; }
      const start = $('[data-ur-next]', body);
      start.disabled = true; start.textContent = t('Starting…');
      try { await api.post('/api/unraid/migrate', payloadOf()); unraidProgress(body, { labels }); }
      catch (ex) { err.textContent = tr(ex.message); start.disabled = false; start.textContent = t('Start the move'); }
    });
    // The overview before anything starts: every step in the order it runs, with what was ticked, and a confirmation.
    const showReview = (payload) => {
      const box = $('[data-ur-review]', body), start = $('[data-ur-next]', body);
      const { pool } = payload;
      const li = (title, lines) => `<li><b>${esc(title)}</b>${lines.filter(Boolean).length ? `<ul class="ur-review-sub">${lines.filter(Boolean).map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}</li>`;
      const warn = (x) => `<span class="temp-warn">${esc(x)}</span>`;
      const appOf = (a) => r.apps.find((x) => x.file === a.file) || { name: a.file };
      const vmOf = (n) => r.vms.find((x) => x.name === n) || { name: n, disks: [] };
      const vmOn = (v) => net && v.state && !/shut off/i.test(v.state);
      const steps = [];
      if (pool) steps.push(li(t('Pool {name} with mixed disks', { name: pool.name }), [
        esc(t('Data disks: {list}. Their files stay; nothing is formatted.', { list: pool.data.join(', ') })),
        pool.parity.length ? warn(t('Parity disk: {list}. It is erased and gets new parity (hours).', { list: pool.parity.join(', ') })) : warn(t('No parity disk: the files aren\'t protected against a failing disk.')),
      ]));
      if (payload.users.length) steps.push(li(t('Users ({n})', { n: payload.users.length }), [esc(payload.users.map((u) => u.name).join(', ')), esc(t('Each one gets the new password you chose.'))]));
      if (payload.shares.length) steps.push(li(t('Shared folders ({n})', { n: payload.shares.length }), [
        esc(payload.shares.join(', ')),
        net ? esc(t('Copied over the network to the pool {name}.', { name: payload.target || '–' })) : esc(t('Files that were still on the cache are copied onto the pool.')),
      ]));
      if (payload.apps.length) steps.push(li(t('Apps ({n})', { n: payload.apps.length }), payload.apps.map((a) => {
        const x = appOf(a);
        const moved = ((x.ports && x.ports.moved) || []).map((m) => t('port {from} → {to}', { from: m.from, to: (a.ports && a.ports[m.key]) || m.to }));
        const stuck = ((x.ports && x.ports.stuck) || []).length;
        return esc([x.name, a.data ? (x.dataSize != null ? t('with app data ({size})', { size: bytes(x.dataSize) }) : t('with app data')) : t('without app data'),
          net && x.installed ? onUnraid(x.state === 'running') : null, ...moved].filter(Boolean).join(' · ')) + (stuck ? ' ' + warn(t('a port is taken: it won\'t start')) : '');
      }).concat(Object.keys(payload.folders).length ? [esc(t('Folders: {list}', { list: Object.entries(payload.folders).map(([k, v]) => `/mnt/user/${k} → ${v}`).join(', ') }))] : [])));
      if (payload.vms.length) steps.push(li(t('VMs ({n})', { n: payload.vms.length }), payload.vms.map((n) => {
        const v = vmOf(n);
        return esc([v.name, v.disks.length > 1 ? t('only the first disk') : null, v.passthrough ? t('without passed-through devices') : null,
          net ? onUnraid(vmOn(v), true) : null].filter(Boolean).join(' · '));
      })));
      const left = [
        r.shares.length && !payload.shares.length ? t('shared folders') : null,
        r.users.length && !payload.users.length ? t('users') : null,
        r.apps.length && !payload.apps.length ? t('apps') : null,
        r.vms.length && !payload.vms.length ? t('VMs') : null,
      ].filter(Boolean);
      const touchesUnraid = net && (payload.apps.length || payload.vms.length);
      const none = problem('review');
      box.innerHTML = none ? `<p class="small temp-warn">${esc(none)}</p><p class="muted small">${t('Go back and tick what you want to take over.')}</p>` : `
        <section class="pool-card plain ur-sec"><div class="sub-head">${t('Steps, in this order')}</div><ol class="ur-review">${steps.join('')}</ol>
          ${!pool && !net ? `<p class="muted small">${t('The disks stay as they are. MajaOS only reads from them.')}</p>` : ''}
          ${left.length ? `<p class="muted small">${esc(t('Not taken over: {list}', { list: left.join(', ') }))}</p>` : ''}
          <p class="muted small">${t('If one step fails, the others still run. You see the result of each step.')}</p></section>
        ${touchesUnraid ? urNote(t('Running apps and VMs you chose are stopped there while they are copied. Once each one runs here, its autostart on Unraid goes off. Your files on Unraid stay.')) : ''}
        <label class="check wz-confirm"><input type="checkbox" data-ur-ok> <span>${t('I checked this overview')}</span></label>
        ${pool && pool.parity.length ? `<label class="check wz-confirm"><input type="checkbox" data-ur-erase> <span>${esc(t('I understand that {list} will be erased', { list: pool.parity.join(', ') }))}</span></label>` : ''}`;
      const ready = () => !none && $$('[data-ur-ok], [data-ur-erase]', box).every((c) => c.checked);
      start.disabled = !ready();
      box.onchange = () => { start.disabled = !ready(); };
    };
    drawFolders(); drawCounts(); draw();
  }
  // A note on what happens on Unraid, in the colour of explanations.
  const urNote = (text) => `<div class="explain ur-note" role="note"><span class="explain-ico" aria-hidden="true">i</span><div><span class="explain-label">${t('On Unraid')}</span><p>${esc(text)}</p></div></div>`;
  // What happened on Unraid to an app or VM that came along over the network (stopped, autostart off), as small pills.
  function unraidNotes(x) {
    const u = x.unraid; if (!u) return '';
    const vm = String(x.id || '').startsWith('vm:');
    const out = [];
    if (u.restarted === true) out.push(['ok', t('Started again on Unraid')]);
    else if (u.restarted === false) out.push(['warn', t('Still stopped on Unraid')]);
    else if (u.stopped === true) out.push(['ok', vm ? t('Shut down on Unraid') : t('Stopped on Unraid')]);
    if (u.stopped === false) out.push(['warn', t('Still running on Unraid')]);
    if (u.autostart === 'off') out.push(['ok', t('Autostart off on Unraid')]);
    if (u.autostart === 'failed') out.push(['warn', t('Autostart still on on Unraid')]);
    return out.length ? `<span class="ur-chips">${out.map(([cls, text]) => `<span class="pill ${cls}">${esc(text)}</span>`).join('')}</span>` : '';
  }
  // A port that was taken here, and the one the app got instead.
  function portChips(x) {
    const list = x.ports || [];
    return list.length ? `<span class="ur-chips">${list.map((m) => `<span class="pill warn" title="${esc(m.chosen ? t('Port {from} became {to}, as you chose.', { from: m.from, to: m.to }) : t('Port {from} is already used by {app} here: the app gets {to} instead.', { from: m.from, to: m.to, app: tr(m.app) }))}">${esc(t('Port {from} → {to}', { from: m.from, to: m.to }))}</span>`).join('')}</span>` : '';
  }
  // The job: each step with its state, failures with their reason, the log behind Details (it stays open or closed as
  // the user left it while the steps update). own: opened from the header pill, so Close instead of Back.
  async function unraidProgress(body, { own = false, labels = null } = {}) {
    const outline = labels || UR_OUTLINE();
    body.innerHTML = `<div class="wz ur-wz">${wzSteps(outline, outline.length - 1)}<div class="pool-progress" role="status" aria-live="polite"></div><div class="btn-row wz-btns" data-ur-btns></div></div>`;
    const box = $('.pool-progress', body);
    let logOpen = null; // null = the user didn't touch it yet
    box.addEventListener('toggle', (e) => { if (e.target.matches && e.target.matches('details.job-log') && e.isTrusted !== false && box.dataset.drawing !== '1') logOpen = e.target.open; }, true);
    box.addEventListener('click', (e) => { const sm = e.target.closest('details.job-log > summary'); if (sm) logOpen = !sm.parentElement.open; });
    watchMigration();
    for (;;) {
      let p;
      try { p = await api.get('/api/unraid/progress'); } catch (e) { await new Promise((x) => setTimeout(x, 1500)); continue; }
      if (!body.isConnected) return;
      const steps = p.steps || [];
      const cur = steps.find((x) => x.state === 'running');
      const failed = steps.filter((x) => x.state === 'failed').length, worked = steps.filter((x) => x.state === 'done').length;
      const head = p.done ? (p.ok ? t('Everything was taken over.') : tr(p.error || 'Not everything could be taken over. See the steps.')) : cur ? t(cur.label, { name: cur.name }) : t('Starting…');
      const pct = p.percent || 0;
      const pre = $('details.job-log pre', box);
      const stick = !pre || pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 8, top = pre ? pre.scrollTop : 0;
      const open = logOpen != null ? logOpen : !!(p.done && !p.ok);
      box.dataset.drawing = '1';
      // On Unraid: what was stopped and whose autostart went off (only over the network), and what still needs a hand.
      const onU = steps.filter((x) => x.unraid);
      const offU = onU.filter((x) => x.unraid.autostart === 'off'), stillU = onU.filter((x) => x.unraid.autostart === 'failed' || x.unraid.stopped === false);
      const backU = onU.filter((x) => x.unraid.restarted === true), downU = onU.filter((x) => x.unraid.restarted === false);
      const unraidCard = p.done && onU.length ? `<section class="pool-card plain ur-sec ur-unraid"><div class="sub-head">${t('On Unraid')}</div>
          ${offU.length ? `<p class="small temp-ok">${esc(t(offU.length === 1 ? '{n} app or VM no longer starts by itself on Unraid: {list}.' : '{n} apps and VMs no longer start by themselves on Unraid: {list}.', { n: offU.length, list: offU.map((x) => x.name).join(', ') }))}</p>` : ''}
          ${stillU.length ? `<p class="small temp-warn">${esc(t('Check these on Unraid yourself (stop them and turn their autostart off): {list}.', { list: stillU.map((x) => x.name).join(', ') }))}</p>` : ''}
          ${backU.length ? `<p class="small">${esc(t('Taking these over failed, so they run on Unraid again as before: {list}.', { list: backU.map((x) => x.name).join(', ') }))}</p>` : ''}
          ${downU.length ? `<p class="small temp-warn">${esc(t('Taking these over failed and they could not be started on Unraid again. Start them there yourself: {list}.', { list: downU.map((x) => x.name).join(', ') }))}</p>` : ''}
          <p class="muted small">${t('Your files on Unraid stay. Turn the Unraid server off once you checked everything here.')}</p></section>` : '';
      box.innerHTML = `${p.done ? `<div class="ur-done ${p.ok ? 'ok' : 'bad'}">
          <span class="ur-done-ico" aria-hidden="true"><svg viewBox="0 0 24 24">${p.ok ? '<path d="m6 12.5 4 4 8-9"/>' : '<path d="M12 7v6M12 16.5v.5"/>'}</svg></span>
          <div><b>${p.ok ? t('The migration is done.') : t('The migration is done, but not everything worked.')}</b>
          <div class="small">${esc(t('{done} of {total} steps worked.', { done: worked, total: steps.length }))}${failed ? ' ' + esc(t('The steps in red show what went wrong.')) : ''}</div></div></div>${unraidCard}` : ''}
        <div class="pp-head"><b>${esc(head)}</b><span class="muted">${nf0.format(pct)}%</span></div>
        <div class="usage-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span class="${p.done && !p.ok ? 'bad' : ''}" style="width:${pct}%"></span></div>
        <ol class="pp-steps">${steps.map((x) => `<li class="${esc(x.state)}"><span class="pp-dot" aria-hidden="true"></span>${esc(t(x.label, { name: x.name }))}
          ${x.state === 'running' && x.percent ? ` <span class="muted small">${nf0.format(x.percent)}%</span>` : ''}${x.secs >= 5 ? ` <span class="muted small">${esc(elapsed(x.secs))}</span>` : ''}
          ${portChips(x)}${unraidNotes(x)}${x.error ? `<br><span class="small temp-bad">${esc(tr(x.error))}</span>` : ''}</li>`).join('')}</ol>
        ${(p.lines || []).length ? `<details class="job-log"${open ? ' open' : ''}><summary>${t('Details')}</summary><pre>${esc(p.lines.map((l) => tr(l)).join('\n'))}</pre></details>` : ''}
        ${p.done ? '' : `<p class="muted small">${t('You can close this window. The migration goes on, and the pill at the top shows how far it is.')}</p>`}`;
      const npre = $('details.job-log pre', box);
      if (npre) npre.scrollTop = stick ? npre.scrollHeight : top;
      setTimeout(() => { delete box.dataset.drawing; }, 0);
      if (p.done) {
        migrationSeen(p.started);
        const btns = $('[data-ur-btns]', body);
        // In the wizard's window: Close; in Settings → Migration: back to the start of that page.
        const inWin = own || !!body.closest('#winBody');
        btns.innerHTML = `<span class="grow"></span><button class="btn primary" type="button" data-ur-close>${inWin ? t('Close') : t('Done')}</button>`;
        $('[data-ur-close]', btns).addEventListener('click', () => {
          api.post('/api/unraid/close').catch(() => {});
          if (inWin) win.close(); else migrationPane(body);
        });
        loadOverview().catch(() => {}); loadApps().catch(() => {});
        return;
      }
      await new Promise((x) => setTimeout(x, 1500));
    }
  }
  // The pill in the header while ZFS rebuilds a pool or spreads its data over a new disk, and while a new disk waits for
  // Start rebuild (Settings → Storage → Rebuild automatically is off). From /api/overview (every 5 s); a click opens Storage.
  function renderRepairPill() {
    const pill = $('#repairPill'); if (!pill) return;
    const r = !isUserRole() && S.overview && S.overview.storage && S.overview.storage.repair;
    const show = r && ['rebuilding', 'expanding', 'ready'].includes(r.state);
    pill.hidden = !show;
    pill.classList.remove('running', 'ready');
    if (!show) return;
    const pct = nf0.format(Math.max(0, Math.min(100, r.progress || 0)));
    const text = r.state === 'ready' ? t('New disk for {pool}', { pool: r.pool })
      : t(r.state === 'expanding' ? 'Growing {pool}: {pct}%' : 'Rebuilding {pool}: {pct}%', { pool: r.pool, pct });
    pill.classList.add(r.state === 'ready' ? 'ready' : 'running');
    $('#repairPillText').textContent = text;
    $('#repairPillShort').textContent = r.state === 'ready' ? '' : pct + '%'; // narrow header: only the icon and the percentage
    const tip = r.state === 'ready' ? t('Open storage to start the rebuild') : [repairLine(r), t('Open storage')].filter(Boolean).join(' · ');
    pill.title = tip;
    pill.setAttribute('aria-label', text + ' – ' + tip);
  }
  $('#repairPill').addEventListener('click', () => storageWindow());

  // The pill in the header while a migration runs, and once it is done until its result was seen; a click opens it.
  let migTimer = null;
  const MIG_SEEN = 'tb-migration-seen';
  function migrationSeen(started) {
    try { localStorage.setItem(MIG_SEEN, String(started || '')); } catch (e) { /* private window */ }
    const pill = $('#migPill'); if (pill && !pill.classList.contains('running')) pill.hidden = true;
  }
  async function watchMigration() {
    clearTimeout(migTimer);
    const pill = $('#migPill');
    if (!pill || isUserRole()) return;
    let p = null;
    try { p = await api.get('/api/unraid/progress'); } catch (e) { /* not now */ }
    let seen = null; try { seen = localStorage.getItem(MIG_SEEN); } catch (e) { /* private window */ }
    const state = p ? p.state : 'idle';
    pill.hidden = !(state === 'running' || ((state === 'done' || state === 'failed') && String(p.started || '') !== seen));
    pill.classList.remove('running', 'done', 'failed');
    if (!pill.hidden) {
      pill.classList.add(state);
      const text = state === 'running' ? t('Migration {pct}%', { pct: nf0.format(p.percent || 0) }) : state === 'done' ? t('Migration done') : t('Migration has errors');
      $('#migPillText').textContent = text;
      pill.setAttribute('aria-label', text + ' – ' + t('Show the migration'));
      pill.title = t('Show the migration');
    }
    if (state === 'running') migTimer = setTimeout(watchMigration, 3000);
  }
  function openMigrationProgress() {
    openWindow(t('Migrate from Unraid to MajaOS'), '<div class="ur-root"></div>');
    unraidProgress($('.ur-root', $('#winBody')), { own: true });
  }
  $('#migPill').addEventListener('click', openMigrationProgress);

  // Creating a pool is a job (POST /api/pools, then /api/pools/progress): its steps show in place of the form, a bar
  // and each disk, the pool and the folders. Returns the result; on an error the form is back and this throws.
  // How long a step has been running: "40 s", "2 min 5 s".
  const elapsed = (secs) => (secs < 60 ? t('{n} s', { n: secs }) : t('{m} min {s} s', { m: Math.floor(secs / 60), s: secs % 60 }));
  function drawPoolProgress(box, p) {
    const cur = (p.steps || []).find((x) => x.state === 'running' || x.state === 'failed');
    const del = p.kind === 'destroy', ren = p.kind === 'rename';
    const head = p.done ? (p.ok ? (ren ? t('Pool {from} is now called {name}.', { from: p.from, name: p.name }) : t(del ? 'Pool {name} was deleted.' : 'Pool {name} is ready.', { name: p.name }))
      : (ren ? t('Renaming {name} failed.', { name: p.from }) : t(del ? 'Deleting {name} failed.' : 'Creating {name} failed.', { name: p.name })))
      : cur ? t(cur.label, { name: cur.name }) : t('Starting…');
    const pct = p.percent || 0;
    box.innerHTML = `<div class="pp-head"><b>${esc(head)}</b><span class="muted">${nf0.format(pct)}%</span></div>
      <div class="usage-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span class="${p.done && !p.ok ? 'bad' : ''}" style="width:${pct}%"></span></div>
      <ol class="pp-steps">${(p.steps || []).map((x) => `<li class="${esc(x.state)}"><span class="pp-dot" aria-hidden="true"></span>${esc(t(x.label, { name: x.name }))}${x.secs >= 5 ? ` <span class="muted small">${esc(elapsed(x.secs))}</span>` : ''}</li>`).join('')}</ol>
      ${p.done ? '' : `<p class="muted small">${t(ren ? 'You can close this window: the pool is renamed anyway.' : del ? 'You can close this window: the pool is deleted anyway.' : 'You can close this window: the pool is created anyway.')}</p>`}`;
  }
  // Follows the job of /api/pools/progress in box until it is done; returns the last state.
  async function followPoolJob(box, p) {
    for (;;) {
      drawPoolProgress(box, p);
      if (p.done || !box.isConnected) return p;
      await new Promise((res) => setTimeout(res, 1000));
      try { p = await api.get('/api/pools/progress'); } catch (e) { /* the server is busy: ask again */ }
    }
  }
  async function createPoolJob(form, payload) {
    const r = await api.post('/api/pools', payload);
    // The form and the ZFS / mixed disks choice above it make way for the steps.
    const kinds = (form.closest('#winBody') || form).querySelector('.pool-kinds');
    const kids = [...form.children, ...(kinds && !kinds.hidden ? [kinds] : [])].filter((x) => !x.hidden);
    kids.forEach((x) => { x.hidden = true; });
    const box = document.createElement('div');
    box.className = 'pool-progress'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
    form.prepend(box);
    const p = await followPoolJob(box, r.progress);
    if (p.ok) return p.result;
    box.remove(); kids.forEach((x) => { x.hidden = false; });
    throw new Error(tr(p.error || 'Creating the pool failed.'));
  }
  // Form to create a pool: in the Storage window and right in the welcome wizard (inline: without its own buttons,
  // the wizard calls submit() and hears through onPick whether disks were chosen).
  function poolForm(body, o, bays, { inline = false, onCreated = () => {}, onBack = null, onPick = () => {} } = {}) {
    const poolBeginner = experienceLevel() === 'beginner';
    const wiz = inline;
    const bayOfDisk = (d) => { const k = d.serial ? 's:' + d.serial : 'n:' + d.name; return Object.keys((bays && bays.slots) || {}).find((x) => bays.slots[x].key === k) || null; };
    const kind = (d) => (d.transport === 'nvme' ? 'NVMe' : d.rotational ? 'HDD' : 'SSD');
    let name = ['tank', 'fast', 'data', 'storage'].find((n) => !o.pools.includes(n)) || 'data' + (o.pools.length + 1);
    const picked = new Set(); let layout = 'stripe', chosenByUser = false;
    const layoutLabel = poolBeginner ? t('How should your files be protected?') : t('Layout');
    const layoutIntro = poolBeginner && !wiz ? `<p class="muted small pool-beginner-intro">${t('When you use more than one disk, MajaOS can keep your photos, films and app data safe if one disk stops working. Not sure? Choose Recommended.')}</p>` : '';
    const compressionFld = poolBeginner ? '<input type="hidden" name="compression" value="lz4">' : `<label class="fld"><span>${t('Compression')}</span><select class="field" name="compression">
            <option value="lz4">${t('lz4 (recommended: fast and saves space)')}</option><option value="zstd">${t('zstd (saves more, a bit slower)')}</option><option value="off">${t('Off')}</option></select></label>`;
    const foldersCheck = (o.homes || []).length ? '' : `<label class="check${wiz ? ' check-compact' : ''}"><input type="checkbox" name="folders" checked> <span>${t('Create default folders: {list}', { list: 'appdata, media, backups, vms, isos' })}
          ${wiz ? '' : `${hint(t('Apps, VMs and ISOs that have no place yet go on this pool. You can move them later in Settings → Storage.'))}`}</span></label>`;
    body.innerHTML = wiz ? `
      <form class="form pool-form-wizard${poolBeginner ? ' pool-form-beginner' : ''}" id="poolForm" novalidate>
        <p class="muted small pool-wizard-hint">${t('Tap the disks you want to use together.')}</p>
        <fieldset class="fld pool-disks-field"><span>${t('Your disks')}</span><div class="pool-disk-tiles" id="poolDisks"></div></fieldset>
        <div class="pool-wizard-panel" id="poolWizardPanel" hidden>
          <div class="pool-sum pool-sum-compact" id="poolSum" aria-live="polite"></div>
          <fieldset class="fld pool-layout-field" id="poolLayoutField"><span>${layoutLabel}</span>
            <div class="layout-grid${poolBeginner ? ' layout-grid-simple layout-grid-wizard' : ' layout-grid-wizard'}" id="poolLayouts" role="radiogroup" aria-label="${layoutLabel}"></div></fieldset>
          <label class="fld pool-wizard-name"><span>${t('Pool name')}</span><input class="field" name="name" value="${esc(name)}" maxlength="64" autocomplete="off" spellcheck="false"></label>
          ${poolBeginner ? '<input type="hidden" name="compression" value="lz4">' : `<details class="pool-wizard-more"><summary>${t('More options')}</summary>${compressionFld}</details>`}
          ${foldersCheck}
        </div>
        <p class="form-error" role="alert"></p>
      </form>` : `
      <form class="form${poolBeginner ? ' pool-form-beginner' : ''}" id="poolForm" novalidate>
        <div class="fld-row">
          <label class="fld"><span>${t('Pool name')}</span><input class="field" name="name" value="${esc(name)}" maxlength="64" autocomplete="off" spellcheck="false">
            <small>${poolBeginner ? t('A short name for this storage, e.g. tank for your hard drives.') : t('For example tank for the hard drives and fast for the SSDs. The pool is mounted at /name.')}</small></label>
          ${compressionFld}
        </div>
        <fieldset class="fld"><span>${t('Disks')}</span><div class="dev-list" id="poolDisks"></div></fieldset>
        <fieldset class="fld" id="poolLayoutField"><span>${layoutLabel}</span>${layoutIntro}
          <div class="layout-grid${poolBeginner ? ' layout-grid-simple' : ''}" id="poolLayouts" role="radiogroup" aria-label="${layoutLabel}"></div></fieldset>
        <div class="pool-sum" id="poolSum" aria-live="polite"></div>
        ${foldersCheck}
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Create pool')}</button>${onBack ? `<button class="btn" type="button" data-pool-back>${t('Back to storage')}</button>` : ''}</div>
      </form>`;
    const form = $('#poolForm', body);
    const sel = () => o.disks.filter((d) => picked.has(d.name));
    const drawDisks = () => {
      // Only free disks: what is in a pool or carries the system can't be chosen anyway.
      const free = o.disks.filter((d) => d.available);
      const box = $('#poolDisks', form);
      if (wiz) {
        box.innerHTML = free.map((d) => {
          const on = picked.has(d.name);
          const b = bayOfDisk(d);
          const bayLbl = b ? (b.startsWith('m') ? t('M.2 slot {n}', { n: b.slice(1) }) : b.startsWith('s') ? t('2.5" slot {n}', { n: b.slice(1) }) : t('bay {n}', { n: b })) : '';
          return `<button type="button" class="pool-disk-tile${on ? ' on' : ''}" data-pdisk-tile="${esc(d.name)}" aria-pressed="${on ? 'true' : 'false'}">
            ${poolDiskArt(d)}
            <span class="pool-disk-size">${esc(bytes(d.size))}</span>
            <span class="pool-disk-kind">${esc(kind(d))}</span>
            <span class="pool-disk-model muted small">${esc(d.model || d.name)}</span>
            ${bayLbl ? `<span class="pool-disk-bay muted small">${esc(bayLbl)}</span>` : ''}
            ${d.warn && on ? `<span class="pool-disk-warn small temp-warn">${esc(tr(d.warn))}</span>` : ''}</button>`;
        }).join('') || `<p class="muted">${t('There are no free disks. Every disk is already in a pool or holds the system.')}</p>`;
        return;
      }
      box.innerHTML = free.map((d) => {
        const b = bayOfDisk(d);
        return `<label class="check dev"><input type="checkbox" data-pdisk="${esc(d.name)}"${picked.has(d.name) ? ' checked' : ''}>
          <span><b>${esc(d.name)}</b> <span class="muted small">${esc([d.model, bytes(d.size), kind(d), b ? (b.startsWith('m') ? t('M.2 slot {n}', { n: b.slice(1) }) : b.startsWith('s') ? t('2.5" slot {n}', { n: b.slice(1) }) : t('bay {n}', { n: b })) : null].filter(Boolean).join(' · '))}</span>
          ${d.warn && picked.has(d.name) ? `<span class="small temp-warn">${esc(tr(d.warn))}</span>` : ''}</span></label>`;
      }).join('') || `<p class="muted">${t('There are no free disks. Every disk is already in a pool or holds the system.')}</p>`;
    };
    const drawLayouts = () => {
      const n = picked.size;
      const box = $('#poolLayouts', form);
      if (poolBeginner) {
        if (!n) {
          box.innerHTML = `<p class="muted">${t('First tick the disks above. Then choose how safe your files should be.')}</p>`;
          return;
        }
        const choices = beginnerPoolLayoutChoices(n);
        const rec = choices.find((x) => x.recommended);
        if (rec && !chosenByUser && layout !== rec.key) layout = rec.key;
        if (choices.length && !choices.some((x) => x.key === layout)) layout = rec ? rec.key : choices[0].key;
        if (n === 1) {
          layout = 'stripe';
          box.innerHTML = `<p class="muted">${t('With one disk there is no backup inside the server. Copy important files elsewhere (e.g. via Backups).')}</p>`;
          return;
        }
        const compact = wiz;
        box.innerHTML = choices.map(({ key, recommended }) => {
          const { title, desc } = beginnerPoolLayoutCopy(key, recommended);
          if (compact) {
            return `<label class="pool-layout-chip${layout === key ? ' on' : ''}" title="${esc(desc)}"><input type="radio" name="layout" value="${key}"${layout === key ? ' checked' : ''}>
              <span>${esc(title)}${recommended ? ` <span class="pill ok">${t('Recommended')}</span>` : ''}</span></label>`;
          }
          return `<label class="layout layout-simple${layout === key ? ' on' : ''}"><input type="radio" name="layout" value="${key}"${layout === key ? ' checked' : ''}>
            <span class="layout-simple-head"><b>${esc(title)}</b>${recommended ? `<span class="pill ok">${t('Recommended')}</span>` : ''}</span>
            <span class="small muted">${esc(desc)}</span></label>`;
        }).join('');
        return;
      }
      if (wiz) {
        box.innerHTML = `<div class="pool-layout-chips">${POOL_LAYOUTS.map(([k, label, min, help]) => {
          const short = n < min ? min - n : 0, odd = k === 'mirrors' && n >= min && n % 2;
          if (short || odd) return '';
          return `<label class="pool-layout-chip${layout === k ? ' on' : ''}" title="${esc(t(help))}"><input type="radio" name="layout" value="${k}"${layout === k ? ' checked' : ''}><span>${esc(t(label))}</span></label>`;
        }).join('')}</div>`;
        return;
      }
      box.innerHTML = POOL_LAYOUTS.map(([k, label, min, help]) => {
        const short = n < min ? min - n : 0, odd = k === 'mirrors' && n >= min && n % 2;
        return `<label class="layout${layout === k ? ' on' : ''}${short || odd ? ' short' : ''}"><input type="radio" name="layout" value="${k}"${layout === k ? ' checked' : ''}>
          <b>${t(label)}</b><span class="small muted">${t(help)}</span>
          <span class="small">${short ? t(short === 1 ? '{n} more disk needed' : '{n} more disks needed', { n: short }) : odd ? t('Choose an even number') : t(min === 1 ? 'At least {n} disk' : 'At least {n} disks', { n: min })}</span></label>`;
      }).join('');
    };
    const drawSum = () => {
      const d = sel(), c = poolCapacity(layout, d.map((x) => x.size)), box = $('#poolSum', form);
      if (!d.length) { box.innerHTML = `<p class="muted">${t('Tick the disks that go into the pool.')}</p>`; return; }
      if (!c) {
        const L = POOL_LAYOUTS.find((x) => x[0] === layout);
        box.innerHTML = `<p class="muted">${layout === 'mirrors' && d.length >= L[2] ? t('Mirror pairs need an even number of disks.') : t('{layout} needs at least {n} disks.', { layout: t(L[1]), n: L[2] })}</p>`; return;
      }
      const pct = (v) => (c.raw ? (v / c.raw) * 100 : 0).toFixed(1);
      const warns = [];
      if (layout === 'stripe' && d.length > 1) warns.push(t('No protection: if one disk fails, you lose the whole pool.'));
      if (c.unused > 1e9) warns.push(t('{size} stays unused: with this layout, each disk only counts as much as the smallest one.', { size: bytes(c.unused) }));
      if (d.some((x) => x.rotational) && d.some((x) => !x.rotational)) warns.push(t('You are mixing hard drives and SSDs: the pool is as slow as the hard drives. Better make two pools.'));
      if (!poolBeginner && layout === 'raidz1' && d.length >= 6) warns.push(t('With 6 or more disks RAID-Z2 is safer: while a disk is being rebuilt, another one may still fail.'));
      if (poolBeginner) {
        if (layout === 'stripe' && d.length > 1) warns.push(t('If one disk stops working, you can lose everything on this storage.'));
        if (d.some((x) => x.rotational) && d.some((x) => !x.rotational)) warns.push(t('You mixed fast SSDs and slow hard drives in one pool. Everything will be as slow as the hard drives. Two separate pools work better.'));
        if (layout === 'raidz1' && d.length >= 6) warns.push(t('With this many disks, Extra protection is often a better choice. You can switch to it above.'));
        if (wiz) {
          box.innerHTML = `
            <div class="pool-space-head"><b>${esc(bytes(c.usable))}</b><span class="muted">${t('for your files (approximately)')}</span></div>
            ${poolSpaceBarHtml(c, true)}
            <p class="pool-space-note ${c.failures ? 'temp-ok' : 'temp-warn'}">${esc(beginnerPoolSafetyLine(c, d.length))}</p>
            ${warns.map((w) => `<p class="small temp-warn">${esc(w)}</p>`).join('')}`;
          return;
        }
        box.innerHTML = `
          <div class="pool-big"><b>${bytes(c.usable)}</b> <span>${t('room for your files (approximately)')}</span></div>
          <p class="${c.failures ? 'temp-ok' : 'temp-warn'}">${esc(beginnerPoolSafetyLine(c, d.length))}</p>
          ${warns.map((w) => `<p class="small temp-warn">${esc(w)}</p>`).join('')}
          <p class="small muted">${t('MajaOS also turns on space saving (compression) by default.')}</p>`;
        return;
      }
      if (wiz) {
        box.innerHTML = `
          <div class="pool-space-head"><b>${esc(bytes(c.usable))}</b><span class="muted">${t('usable (approximately)')}</span></div>
          ${poolSpaceBarHtml(c, false)}
          <p class="pool-space-note ${c.failures ? 'temp-ok' : 'temp-warn'}">${c.failures ? esc(t(c.failures === 1 ? '{n} disk may fail without losing your data.' : '{n} disks may fail without losing your data.', { n: c.failures })) : esc(t('No protection.'))}</p>
          ${warns.map((w) => `<p class="small temp-warn">${esc(w)}</p>`).join('')}`;
        return;
      }
      box.innerHTML = `
        <div class="pool-big"><b>${bytes(c.usable)}</b> <span>${t('usable (approximately)')}</span></div>
        <div class="pool-bar" aria-hidden="true"><span class="u" style="width:${pct(c.usable)}%"></span><span class="r" style="width:${pct(c.redundancy)}%"></span><span class="x" style="width:${pct(c.unused)}%"></span></div>
        <div class="pool-legend small">
          <span><i class="u"></i>${t('Usable {size}', { size: bytes(c.usable) })}</span>
          <span><i class="r"></i>${t('Protection {size}', { size: bytes(c.redundancy) })}</span>
          ${c.unused > 1e9 ? `<span><i class="x"></i>${t('Unused {size}', { size: bytes(c.unused) })}</span>` : ''}
          <span class="muted">${t('Raw {size} on {n} disks', { size: bytes(c.raw), n: d.length })}</span>
        </div>
        <p class="${c.failures ? 'temp-ok' : 'temp-warn'}">${c.failures ? t(c.failures === 1 ? '{n} disk may fail without losing your data.' : '{n} disks may fail without losing your data.', { n: c.failures })
          + (layout === 'mirrors' ? ' ' + t('(one per pair)') : '') : t('No protection.')}</p>
        ${warns.map((w) => `<p class="small temp-warn">${esc(w)}</p>`).join('')}
        <p class="small muted">${t('ZFS keeps about 3% for itself; compression often gives you more back.')}</p>`;
    };
    const syncWizardPanel = () => {
      const panel = $('#poolWizardPanel', form);
      if (panel) panel.hidden = picked.size === 0;
    };
    const pickDisk = (dn, on) => {
      if (on) picked.add(dn); else picked.delete(dn);
      if (!chosenByUser) layout = suggestLayout(picked.size);
      drawAll(); onPick(picked.size > 0);
    };
    const drawAll = () => { drawDisks(); syncWizardPanel(); drawLayouts(); drawSum(); };
    drawAll();
    form.addEventListener('click', (e) => {
      const tile = e.target.closest('[data-pdisk-tile]');
      if (!tile) return;
      e.preventDefault();
      const dn = tile.dataset.pdiskTile;
      pickDisk(dn, !picked.has(dn));
    });
    form.addEventListener('change', (e) => {
      const tg = e.target;
      if (tg.dataset.pdisk) {
        pickDisk(tg.dataset.pdisk, tg.checked);
        return;
      }
      if (tg.name === 'layout') { layout = tg.value; chosenByUser = true; drawLayouts(); drawSum(); }
    });
    if (onBack) body.addEventListener('click', (e) => { if (e.target.closest('[data-pool-back]')) onBack(); });
    // true = created, false = not (the error is in the form, or cancelled).
    async function submit() {
      const err = $('.form-error', form), btn = $('[type=submit]', form); err.textContent = '';
      name = form.elements.name.value.trim();
      const d = sel();
      if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(name)) { err.textContent = t('Choose a name that starts with a letter, with letters, digits, - or _ (e.g. tank or fast). Names like mirror or raidz are not allowed.'); return false; }
      if (!poolCapacity(layout, d.map((x) => x.size))) { err.textContent = d.length ? t('This layout does not fit the number of chosen disks.') : t('Tick the disks that go into the pool.'); return false; }
      const r = await ask(t('Create pool {name} on {list}? Everything currently on these disks will be erased.', { name, list: d.map((x) => x.name).join(', ') }),
        t('Create pool'), t('I understand that all data on these disks will be lost'));
      if (!r) return false;
      if (!r.checked) { err.textContent = t('Tick that the data on the disks may be lost.'); return false; }
      if (btn) { btn.disabled = true; btn.textContent = t('Creating…'); }
      try {
        const res = await createPoolJob(form, { name, layout, disks: d.map((x) => x.name), compression: form.elements.compression.value, confirm: name, folders: form.elements.folders.checked });
        const folders = res.folders || [];
        toast(folders.length ? t('Pool {name} was created with the folders {list}.', { name, list: folders.join(', ') }) : t('Pool {name} was created and is mounted at /{name}.', { name }));
        if (res.warning) toast(tr(res.warning), true);
        loadOverview().catch(() => {});
        if (form.isConnected) onCreated(res); // closed in the meantime: don't open it again
        return true;
      } catch (ex) { err.textContent = ex.message; if (btn) { btn.disabled = false; btn.textContent = t('Create pool'); } return false; }
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    return { submit, picked: () => picked.size > 0 };
  }

  async function storageWindow(opt) {
    // Refreshing (a disk came or went): no "Loading" in between, and the window keeps its scroll position.
    const again = opt && opt.again;
    const scroll = again ? $('#winBody').scrollTop : 0;
    let s;
    if (!again) { openWindow(t('Storage'), `<p class="lead">${t('Loading disks…')}</p>`); win.classList.add('win-wide'); rememberWindow('storage'); }
    try { s = await api.get('/api/storage'); } catch (e) { if (!again) $('#winBody').innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    if (again) { if (!win.open || !$('#poolsBox')) return; openWindow(t('Storage'), ''); win.classList.add('win-wide'); }
    const pct = s.total ? (s.used / s.total) * 100 : 0;
    const ROLE = { cache: 'Read cache', log: 'Write log', spare: 'Spare', special: 'Metadata', dedup: 'Dedup', parity: 'Parity' };
    const LAYOUT_NAME = { stripe: 'Stripe', mirror: 'Mirror', raidz1: 'RAID-Z1', raidz2: 'RAID-Z2', raidz3: 'RAID-Z3' };
    const layoutName = (l) => String(l || '').split(' + ').map((x) => t(LAYOUT_NAME[x] || x)).join(' + ');
    // Each pool has the same colour as in the drawing of the case (p1…p5 by position).
    const colorOf = (name) => (s.pools.findIndex((x) => x.name === name) % 5) + 1;
    const DISK_ICON = {
      hdd: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2.5"/><circle cx="12" cy="10.5" r="4"/><circle cx="12" cy="10.5" r=".8"/><path d="M8 18h3"/></svg>',
      ssd: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h6M7 14h3"/></svg>',
      nvme: '<svg viewBox="0 0 24 24"><rect x="2" y="8" width="20" height="8" rx="1.5"/><path d="M6 11h5v2H6zM14 11h1M17 11h1M14 13h1M17 13h1"/></svg>',
    };
    const POOL_ICON = '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>';
    const diskKind = (d) => (d.transport === 'nvme' ? 'nvme' : d.rotational ? 'hdd' : 'ssd');
    // A bar with the numbers next to it: used, free and the share. big = the pool itself.
    const usage = (used, total, big) => {
      if (total == null || !(total > 0)) return '';
      const pc = Math.max(0, Math.min(100, (used / total) * 100));
      return `<div class="usage${big ? ' big' : ''}">
        <div class="usage-bar" role="img" aria-label="${esc(t('{pct}% used', { pct: nf0.format(pc) }))}"><span class="${level(pc, 80, 92)}" style="width:${pc.toFixed(1)}%"></span></div>
        <div class="usage-nums"><span><b>${esc(bytes(used))}</b> ${t('used')}</span><span><b>${esc(bytes(Math.max(0, total - used)))}</b> ${t('free')}</span><span class="muted">${esc(t('{pct}% of {total}', { pct: nf0.format(pc), total: bytes(total) }))}</span></div></div>`;
    };
    // One disk: kind, name with its role, model, its own usage (only a pool with mixed disks knows it), size and temperature.
    const diskItem = (d, member) => {
      const kind = diskKind(d);
      const bad = (d.state && d.state !== 'ONLINE') || d.errors || d.smartOk === false;
      const pills = [
        d.role && d.role !== 'data' && ROLE[d.role] ? `<span class="pill role-${esc(d.role)}">${esc(t(ROLE[d.role]))}</span>` : '',
        member && d.role === 'data' ? `<span class="pill">${esc(t('Data', null, 'disk'))} ${esc(String(member.index))}</span>` : '',
        d.state && d.state !== 'ONLINE' ? `<span class="pill bad">${esc(d.state.toLowerCase())}</span>` : '',
        d.errors ? `<span class="pill bad">${esc(t('{n} errors', { n: d.errors }))}</span>` : '',
        d.smartOk === false ? `<span class="pill bad">${esc(t('SMART reports a problem'))}</span>` : '',
      ].join('');
      const own = member && member.total ? usage(member.total - member.free, member.total, false) : '';
      const swap = member ? `<button class="btn sm" type="button" data-mx-replace="${esc(mxId(member))}">${t('Replace disk')}</button>` : '';
      return `<li class="disk-item${bad ? ' bad' : ''}">
        <span class="disk-kind ${kind}" title="${kind.toUpperCase()}">${DISK_ICON[kind]}</span>
        <div class="disk-main"><div class="disk-name"><b>${esc(d.name)}</b>${pills}</div>
          <div class="muted small">${esc([d.model, kind === 'nvme' ? 'NVMe' : kind.toUpperCase()].filter(Boolean).join(' · '))}</div>${own}${swap}</div>
        <div class="disk-side"><b>${esc(bytes(d.size))}</b><span class="${tempClass(d.temp)}">${d.temp != null ? d.temp + ' °C' : t('Standby')}</span></div>
      </li>`;
    };
    // A pool's disks fold away with a click on their heading; which pools are folded is kept per device.
    let foldedPools = new Set();
    try { foldedPools = new Set(JSON.parse(localStorage.getItem('tb-pool-folded') || '[]')); } catch (e) { /* private mode */ }
    const diskList = (disks, members, pool) => `<details class="pool-disks" data-pool-disks="${esc(pool)}"${foldedPools.has(pool) ? '' : ' open'}>
      <summary class="sub-head">${t('Disks')} <span class="pool-disks-n">${nf0.format(disks.length)}</span></summary>
      <ul class="disk-list">${disks.map((d) => diskItem(d, (members || []).find((m) => m.device === d.name))).join('')}</ul></details>`;
    const poolHead = (p, kindLabel, detail) => {
      const [label, cls] = poolHealth(p.health);
      return `<header class="pool-head"><span class="pool-ico">${POOL_ICON}</span>
        <div class="pool-title"><h3>${esc(p.name)}${p.health === 'UNAVAIL' ? '' : dirLink(p.mountpoint)}</h3><div class="muted small">${esc([kindLabel, detail].filter(Boolean).join(' · '))}</div></div>
        <span class="pill ${cls}">${esc(label)}</span></header>`;
    };
    const when = (iso) => new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', ...clockOpts() });
    // A pool with mixed disks: the parity (last update, schedule, a running job) and its own buttons.
    const mxId = (m) => (m.role === 'parity' ? 'p' : 'd') + m.index;
    const mxName = (id) => t(id[0] === 'p' ? 'parity disk {n}' : 'data disk {n}', { n: id.slice(1) });
    const REPLACE_PHASE = {
      prepare: 'Replacing {disk}: preparing the new disk…', swap: 'Replacing {disk}: putting the new disk in place…',
      copy: 'Replacing {disk}: copying the files: {pct}%', fix: 'Replacing {disk}: restoring the files from the parity: {pct}%',
      sync: 'Replacing {disk}: updating the parity: {pct}%',
    };
    const parityLine = (p) => {
      const j = p.job;
      if (j && !j.done && j.action === 'replace') return t(REPLACE_PHASE[j.phase] || REPLACE_PHASE.prepare, { disk: mxName(j.disk), pct: nf0.format(j.percent || 0) });
      if (!p.parityCount) return t('No parity disk: no protection.');
      if (j && !j.done) return t(j.action === 'scrub' ? 'Checking the parity: {pct}%' : 'Updating the parity: {pct}%', { pct: nf0.format(j.percent || 0) });
      const ls = p.last && p.last.sync;
      const base = !ls ? t('The parity has not been updated yet.')
        : ls.ok ? t('Parity up to date since {when}.', { when: when(ls.at) }) : t('The last parity update failed ({when}): {error}', { when: when(ls.at), error: tr(ls.error || '') });
      const sc = p.last && p.last.scrub;
      return base + (sc ? ' ' + (sc.ok ? t('Last check {when}: no errors.', { when: when(sc.at) }) : t('Last check {when} failed: {error}', { when: when(sc.at), error: tr(sc.error || '') })) : '');
    };
    // Disk sleep for a pool with hard disks: opens Settings → Storage at Disk sleep.
    const sleepBtn = (p) => (s.disks.some((d) => d.pool === p.name && d.rotational) ? `<button class="btn sm" type="button" data-sleep-link="${esc(p.name)}">${t('Disk sleep')}</button>` : '');
    const mixedBlock = (p) => {
      const disks = s.disks.filter((d) => d.pool === p.name);
      const missing = (p.members || []).filter((m) => !m.present || !m.mounted);
      const busy = p.job && !p.job.done;
      const every = (p.schedule && p.schedule.sync && p.schedule.sync.every) || 'daily';
      // A replacement that failed: restoring again is possible once the new disk is in place (it is then mounted).
      const lr = p.last && p.last.replace;
      const lrMember = lr && (p.members || []).find((m) => mxId(m) === lr.disk);
      const retry = lrMember && lrMember.present && lrMember.mounted && p.parityCount;
      return `<section class="pool-card p${colorOf(p.name)}${busy ? ' mx-busy' : ''}" data-mx="${esc(p.name)}">
        ${poolHead(p, t('Mixed disks'), t('{data} data and {parity} parity disks', { data: p.diskCount, parity: p.parityCount }))}
        ${p.total != null ? usage(p.used, p.total, true) : `<p class="temp-bad">${t('Not mounted')}</p>`}
        <p class="pool-status${p.parityCount ? '' : ' temp-warn'}" data-mx-line>${esc(parityLine(p))}</p>
        ${missing.map((m) => `<p class="pool-status temp-bad mx-missing">${esc(t(m.role === 'parity' ? 'Parity disk {n} is missing ({model}).' : 'Data disk {n} is missing ({model}): its files are not available.', { n: m.index, model: m.model || m.byId }))}
          <button class="btn sm" type="button" data-mx-replace="${esc(mxId(m))}"${busy ? ' hidden' : ''}>${t('Replace disk')}</button></p>`).join('')}
        ${lr && lr.ok === false && !busy ? `<p class="pool-status temp-bad">${esc(t('Replacing {disk} failed: {error}', { disk: mxName(lr.disk), error: tr(lr.error || '') }))}
          ${retry ? `<button class="btn sm" type="button" data-mx-retry="${esc(lr.disk)}">${t('Restore again')}</button>` : ''}</p>` : ''}
        <div class="mx-form" data-mx-form hidden></div>
        <div class="pool-acts">
          ${p.parityCount ? `<button class="btn sm" type="button" data-mx-act="sync"${busy ? ' hidden' : ''}>${t('Update parity now')}</button>
          <button class="btn sm" type="button" data-mx-act="scrub"${busy ? ' hidden' : ''}>${t('Check parity')}</button>
          <button class="btn sm" type="button" data-mx-act="stop"${busy ? '' : ' hidden'}>${t('Stop')}</button>
          <label class="mx-sched small muted">${t('Update automatically')}
            <select class="field sm" data-mx-sched>${[['hourly', t('Every hour')], ['daily', t('Every night')], ['weekly', t('Every week')], ['manual', t('Only by hand')]].map(([k, l]) => `<option value="${k}"${k === every ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
          ${sleepBtn(p)}<span class="grow"></span><button class="btn sm danger" type="button" data-mx-act="remove">${t('Remove pool')}</button></div>
        ${diskList(disks, p.members, p.name)}
      </section>`;
    };
    const poolBlock = (p) => {
      if (p.kind === 'mixed') return mixedBlock(p);
      const disks = s.disks.filter((d) => d.pool === p.name);
      return `<section class="pool-card p${colorOf(p.name)}" data-zp="${esc(p.name)}">
        ${poolHead(p, t('ZFS pool'), [layoutName(p.layout), p.diskCount ? t(p.diskCount === 1 ? '{n} disk' : '{n} disks', { n: p.diskCount }) : null].filter(Boolean).join(' · '))}
        ${usage(p.used, p.total, true)}
        <p class="pool-status">${esc(scrubText(p.scrub))}</p>
        ${p.expand && p.expand.running ? `<p class="pool-status temp-warn">${esc(t('Spreading the data over the new disk: {pct}%', { pct: nf0.format(p.expand.progress || 0) }) + (p.expand.left ? ' · ' + t('{time} left', { time: duration(p.expand.left) }) : ''))}</p>` : ''}
        <div class="pool-acts">
          ${p.scrub && p.scrub.running ? `<button class="btn sm" type="button" data-zp-act="scrub-stop">${t('Stop check')}</button>` : `<button class="btn sm" type="button" data-zp-act="scrub">${t('Check now')}</button>`}
          <button class="btn sm" type="button" data-zp-act="expand">${t('Add disks')}</button>
          <button class="btn sm" type="button" data-zp-act="rename">${t('Rename')}</button>
          <button class="btn sm" type="button" data-zp-act="export">${t('Disconnect')}</button>
          ${sleepBtn(p)}<span class="grow"></span><button class="btn sm danger" type="button" data-zp-act="destroy">${t('Delete pool')}</button></div>
        ${diskList(disks, null, p.name)}
      </section>`;
    };
    // The boot drive (Debian starts from it) is never a disk for a pool: it stays out of this list, the bays still show it.
    const loose = s.disks.filter((d) => !d.pool && !d.boot);
    const zfsPools = s.pools.filter((p) => p.kind !== 'mixed').map((p) => p.name);
    $('#winBody').innerHTML = `
      <div class="stat-strip">
        <div class="stat"><b>${bytes(s.free)}</b><span>${t('free')}</span></div>
        <div class="stat"><b>${nf0.format(pct)}%</b><span>${t('used of {total}', { total: bytes(s.total) })}</span></div>
        <div class="stat"><b>${s.disks.length}</b><span>${t('disks')}</span></div>
        <div class="stat"><b>${s.disks.reduce((n, d) => n + (d.errors || 0), 0)}</b><span>${t('disk errors')}</span></div>
      </div>
      <section class="bays-sec" id="baySec"></section>
      ${s.zfsError ? `<p class="lead temp-bad">${t('ZFS reported an error: {error}', { error: esc(tr(s.zfsError)) })}</p>` : ''}
      ${!s.zfsError && repairLine(s.repair) ? `<p class="lead temp-warn">${esc(repairLine(s.repair))}${s.repair.state === 'ready' ? ` <button class="btn sm primary" type="button" data-rebuild="${esc(s.repair.pool)}">${t('Start rebuild')}</button>` : ''}</p>` : ''}
      <div class="section-head"><h2>${t('Pools')}</h2><span class="btn-row"><button class="btn sm" type="button" data-disk-rescan>${t('Look for new disks')}</button><button class="btn sm" type="button" data-pool-import>${t('Import pool')}</button><button class="btn sm primary" type="button" data-pool-new>${t('Create pool')}</button></span></div>
      <div id="poolsBox">${s.pools.map(poolBlock).join('') || `<p class="empty-card">${t('There is no pool yet. Click Create pool to combine your disks.')}</p>`}</div>
      ${loose.length ? `<div class="section-head"><h2>${t('Disks not in a pool')}</h2>${zfsPools.length ? `<button class="btn sm" type="button" data-pool-grow>${t('Add to a pool…')}</button>` : ''}</div>
        <section class="pool-card loose"><ul class="disk-list">${loose.map((d) => diskItem(d)).join('')}</ul></section>` : ''}
      <div class="section-head"><h2>${t('Datasets')}</h2><button class="btn sm" type="button" data-open="shares">${t('Manage shared folders')}</button></div>
      <section class="pool-card plain"><ul class="disk-list">${s.datasets.map((d) => {
        // A dataset shares its pool's free space: show its part of the pool, in the pool's colour.
        const poolName = String(d.name).split('/')[0], pool = s.pools.find((x) => x.name === poolName);
        const share = pool && pool.total ? Math.min(100, (d.used / pool.total) * 100) : null;
        return `<li class="disk-item${pool ? ' p' + colorOf(poolName) : ''}">
        <span class="disk-kind folder"><svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></span>
        <div class="disk-main"><div class="disk-name"><b>${esc(d.name)}</b>${d.compress > 1.01 ? `<span class="pill">${esc(t('compression {x}×', { x: nf.format(d.compress) }))}</span>` : ''}</div>
          <div class="muted small">${esc(d.mountpoint || '')}${dirLink(d.mountpoint)}</div>
          ${share != null ? `<div class="usage"><div class="usage-bar"><span style="width:${share.toFixed(1)}%"></span></div>
            <div class="usage-nums"><span><b>${esc(bytes(d.used))}</b> ${t('used')}</span><span class="muted">${esc(t('{pct}% of {pool}', { pct: nf0.format(share), pool: poolName }))}</span></div></div>` : ''}</div>
        <div class="disk-side"><b>${esc(bytes(d.used))}</b></div></li>`;
      }).join('') || `<li class="disk-item"><span class="muted">${t('No datasets')}</span></li>`}</ul></section>`;
    mountBays($('#baySec'), s);
    $('[data-pool-new]').addEventListener('click', () => poolCreateWindow(s.bays));
    $('[data-pool-import]').addEventListener('click', () => poolImportWindow());
    if (scroll) $('#winBody').scrollTop = scroll;
    // A disk plugged in or taken out while the window is open: show it right away.
    const diskSig = (list) => list.map((d) => d.name + ':' + (d.serial || '')).sort().join(',');
    const known = diskSig(s.disks);
    const changed = (list) => {
      const had = new Set(s.disks.map((d) => d.name)), has = new Set(list.map((d) => d.name));
      // The message itself comes from the dashboard (diskEvents), also when this window is closed.
      loadOverview().catch(() => {});
      storageWindow({ again: true });
    };
    let diskTimer = null;
    const watch = () => {
      diskTimer = setTimeout(() => api.get('/api/storage/disks').then((r) => {
        if (!win.open || !$('#poolsBox')) return;
        if (diskSig(r.disks) !== known) changed(r.disks); else watch();
      }, () => watch()), 5000);
    };
    watch();
    onWinClose = () => clearTimeout(diskTimer);
    const grow = $('[data-pool-grow]');
    if (grow) grow.addEventListener('click', () => poolExpandWindow(zfsPools[0], zfsPools));
    // A new disk waits for the user (Settings → Storage → Rebuild automatically is off): erase it and rebuild.
    const rb = $('[data-rebuild]');
    if (rb) rb.addEventListener('click', async () => {
      const r = s.repair;
      const yes = await ask(t('Use disk {disk} to rebuild {pool}? Everything on {disk} is erased.', { disk: r.newDisk || '', pool: r.pool }), t('Start rebuild'));
      if (!yes) return;
      rb.disabled = true;
      try {
        await api.post('/api/storage/rebuild', { pool: r.pool });
        toast(t('Rebuilding {pool} started.', { pool: r.pool }));
        storageWindow({ again: true });
      } catch (ex) { toast(tr(ex.message), true); rb.disabled = false; }
    });
    $('[data-disk-rescan]').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true; b.textContent = t('Looking…');
      clearTimeout(diskTimer);
      try {
        const r = await api.post('/api/storage/rescan');
        if (diskSig(r.disks) !== known) { changed(r.disks); return; }
        toast(t('No new disk found. Check that it has power and a data cable. Some servers only see a disk plugged in while running when hot plug is on for that port in the BIOS; otherwise restart the server.'), true);
      } catch (ex) { toast(ex.message, true); }
      b.disabled = false; b.textContent = t('Look for new disks');
      watch();
    });
    // Mixed disks: follow a running parity job in place, start/stop it, the schedule, removing the pool.
    const follow = (name) => {
      const ul = $(`[data-mx="${CSS.escape(name)}"]`);
      if (!ul || !document.body.contains(ul)) return;
      api.get(`/api/mixed-pools/${encodeURIComponent(name)}/log`).then((r) => {
        const p = s.pools.find((x) => x.name === name);
        if (!p || !document.body.contains(ul)) return;
        const was = p.job;
        p.job = r.job; p.last = r.last;
        $('[data-mx-line]', ul).textContent = parityLine(p);
        const busy = r.job && !r.job.done;
        if (!busy && r.job && r.job.action === 'replace') {
          if (was && !was.done) toast(r.job.ok ? t('{name}: {disk} was replaced and the parity is up to date.', { disk: mxName(r.job.disk), name }) : tr(r.job.error || ''), !r.job.ok);
          storageWindow({ again: true });
          return;
        }
        $$('[data-mx-act="sync"], [data-mx-act="scrub"]', ul).forEach((b) => { b.hidden = busy; });
        const stop = $('[data-mx-act="stop"]', ul); if (stop) stop.hidden = !busy;
        if (busy) setTimeout(() => follow(name), 2000);
        else if (r.job && r.job.done && r.job.ok === false && r.job.error) toast(tr(r.job.error), true);
      }).catch(() => {});
    };
    s.pools.filter((p) => p.kind === 'mixed' && p.job && !p.job.done).forEach((p) => follow(p.name));
    // 'toggle' doesn't bubble: listen in the capture phase.
    $('#poolsBox').addEventListener('toggle', (e) => {
      const d = e.target.closest && e.target.closest('[data-pool-disks]');
      if (!d || d !== e.target) return;
      if (d.open) foldedPools.delete(d.dataset.poolDisks); else foldedPools.add(d.dataset.poolDisks);
      try { localStorage.setItem('tb-pool-folded', JSON.stringify([...foldedPools])); } catch (ex) { /* private mode */ }
    }, true);
    $('#poolsBox').addEventListener('click', (e) => {
      if (!e.target.closest('[data-sleep-link]')) return;
      scrollToSleep = true; goSettings('settings/storage');
    });
    // ZFS: check now / stop, disconnect (the files stay), delete (everything is erased).
    $('#poolsBox').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-zp-act]'); if (!b) return;
      const name = b.closest('[data-zp]').dataset.zp, act = b.dataset.zpAct, url = `/api/pools/${encodeURIComponent(name)}`;
      const label = b.textContent;
      const busy = (text) => { b.disabled = true; b.textContent = text; };
      try {
        if (act === 'expand') { poolExpandWindow(name); return; }
        if (act === 'rename') {
          // 1. the new name, 2. what stops for a moment (GET …/rename?to=), 3. the job's steps in the pool's card.
          const r1 = await ask(t('New name for the pool {name}:', { name }), t('Next'), null, { value: name, label: t('New name'), max: 64 });
          if (!r1) return;
          const to = String(r1.value || '').trim();
          if (!to || to === name) return;
          busy(t('Checking…'));
          let pl;
          try { pl = await api.get(`${url}/rename?to=${encodeURIComponent(to)}`); } finally { b.disabled = false; b.textContent = label; }
          const lines = [pl.folder ? t('Rename {name} to {to}? Its folder {from} becomes {folder}.', { name, to, from: pl.from, folder: pl.folder }) : t('Rename {name} to {to}?', { name, to })];
          if (pl.apps.length) lines.push(t('These apps stop for a moment and start again with the new folder: {list}.', { list: pl.apps.join(', ') }));
          if (pl.vms.length) lines.push(t('These VMs get the new folder: {list}.', { list: pl.vms.join(', ') }));
          if (pl.samba) lines.push(t('Shared folders on the pool are unavailable for a moment.'));
          if (pl.stoppedApps.length) lines.push(t('These stopped apps have no compose file on the server and keep pointing to the old folder: {list}.', { list: pl.stoppedApps.join(', ') }));
          if (!(await ask(lines.join(' '), t('Rename')))) return;
          busy(t('Renaming…'));
          const res = await api.post(`${url}/rename`, { to, confirm: name });
          const card = b.closest('[data-zp]');
          const box = document.createElement('div');
          box.className = 'pool-progress'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
          [...card.children].forEach((x) => { x.hidden = true; });
          card.append(box);
          const p = await followPoolJob(box, res.progress);
          if (!p.done) return;
          if (!p.ok) { toast(tr(p.error || ''), true); storageWindow({ again: true }); return; }
          (p.result && p.result.notes || []).forEach((n) => toast(tr(n), true));
          toast(t('Pool {from} is now called {name}.', { from: name, name: to }));
        }
        if (act === 'scrub') { await api.post(url + '/scrub'); toast(t('The check of {name} has started.', { name })); }
        if (act === 'scrub-stop') { await api.post(url + '/scrub-stop'); toast(t('The check of {name} was stopped.', { name })); }
        if (act === 'export') {
          if (!(await ask(t('Disconnect the pool {name}? It stays on the disks with all its files, but is not available until you import it again (also possible on another server).', { name }), t('Disconnect')))) return;
          busy(t('Disconnecting…'));
          await api.post(url + '/export'); toast(t('Pool {name} was disconnected. Import pool brings it back.', { name }));
        }
        if (act === 'destroy') {
          const r = await ask(t('Delete the pool {name}? Everything on it is erased for good: files, folders and snapshots.', { name }), t('Delete pool'), t('I understand that all data on {name} will be erased', { name }));
          if (!r) return;
          if (!r.checked) { toast(t('Tick that the data on the pool may be erased.'), true); return; }
          busy(t('Deleting…'));
          let res;
          try { res = await api.del(`${url}?confirm=${encodeURIComponent(name)}`); }
          catch (ex) {
            // Still in use: say what, and let the user decide to go on anyway.
            if (!(ex.status === 409 && ex.data && ex.data.canForce)) throw ex;
            const list = (ex.data.inUse || []).map((x) => tr(x)).join(', ');
            const go = await ask(`${t('{name} is still used by {list}.', { name, list })} ${t('Delete it anyway? The apps that use it are stopped, and their data, shared folders and VMs on {name} are gone for good.', { name })}`, t('Delete anyway'));
            if (!go) { b.disabled = false; b.textContent = label; return; }
            res = await api.del(`${url}?confirm=${encodeURIComponent(name)}&force=1`);
          }
          // The steps in place of the pool's card, until it is gone.
          const card = b.closest('[data-zp]');
          const box = document.createElement('div');
          box.className = 'pool-progress'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
          [...card.children].forEach((x) => { x.hidden = true; });
          card.append(box);
          drawPoolProgress(box, res.progress);
          box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          const p = await followPoolJob(box, res.progress);
          if (!p.done) return; // the window was closed: it goes on on the server
          if (!p.ok) { toast(tr(p.error || ''), true); storageWindow({ again: true }); return; }
          toast(t('Pool {name} was deleted.', { name }));
        }
        loadOverview().catch(() => {});
        storageWindow({ again: true });
      } catch (ex) { toast(ex.message, true); b.disabled = false; b.textContent = label; }
    });
    $('#poolsBox').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-mx-act]'); if (!b) return;
      const name = b.closest('[data-mx]').dataset.mx, act = b.dataset.mxAct, url = `/api/mixed-pools/${encodeURIComponent(name)}`;
      try {
        if (act === 'remove') {
          if (!(await ask(t('Remove the pool {name}? The files stay on the disks, but /{name} and its parity go away. Shared folders, apps and VMs on it must be moved first.', { name }), t('Remove pool')))) return;
          b.disabled = true; b.textContent = t('Removing…');
          try { await api.del(url); } catch (ex) { b.disabled = false; b.textContent = t('Remove pool'); throw ex; }
          toast(t('Pool {name} was removed. The files are still on the disks.', { name })); loadOverview().catch(() => {}); storageWindow({ again: true }); return;
        }
        if (act === 'stop') { await api.post(url + '/stop'); toast(t('Stopping…')); }
        else { await api.post(url + '/' + act); toast(act === 'scrub' ? t('Checking the parity…') : t('Updating the parity…')); }
        follow(name);
      } catch (ex) { toast(ex.message, true); }
    });
    // Replacing a disk of a pool with mixed disks: choose the new disk in the card, type the name, go.
    const replaceForm = async (card, name, id) => {
      const box = $('[data-mx-form]', card);
      box.hidden = false;
      box.innerHTML = `<p class="muted small">${t('Loading…')}</p>`;
      let o;
      try { o = await api.get(`/api/mixed-pools/${encodeURIComponent(name)}/replace?disk=${encodeURIComponent(id)}`); }
      catch (ex) { box.innerHTML = `<p class="small temp-bad">${esc(ex.message)}</p>`; return; }
      const how = o.mode === 'copy' ? t('The old disk still works: its files are copied to the new disk. Then the parity is updated.')
        : t('The files come back from the parity, as they were at the last parity update. Then the parity is updated.');
      box.innerHTML = `<div class="sub-head">${esc(t('Replace {disk}', { disk: mxName(id) }))}</div>
        ${o.candidates.length ? `<ul class="rows mx-cands">${o.candidates.map((c) => `<li><label class="check${c.ok ? '' : ' muted'}">
          <input type="radio" name="mxWith-${esc(name)}" value="${esc(c.name)}"${c.ok ? '' : ' disabled'}>
          <span><b>${esc(c.name)}</b> ${esc([c.model, bytes(c.size)].filter(Boolean).join(' · '))}${c.reason ? `<br><span class="small temp-warn">${esc(tr(c.reason))}</span>` : ''}</span></label></li>`).join('')}</ul>`
          : `<p class="small temp-warn">${t('No free disk found. Put the new disk in the server and click Look for new disks.')}</p>`}
        <p class="small">${esc(how)}</p>
        <label class="fld"><span>${esc(t('The new disk will be erased. Type {name} to confirm.', { name }))}</span>
          <input class="field" data-mx-confirm autocomplete="off" spellcheck="false"></label>
        <div class="pool-acts"><button class="btn sm" type="button" data-mx-cancel>${t('Cancel')}</button>
          <button class="btn sm primary" type="button" data-mx-go disabled>${t('Replace disk')}</button></div>`;
      const go = $('[data-mx-go]', box), conf = $('[data-mx-confirm]', box);
      const pick = () => $('input[type=radio]:checked', box);
      const check = () => { go.disabled = !pick() || conf.value.trim() !== name; };
      box.addEventListener('input', check); box.addEventListener('change', check);
      $('[data-mx-cancel]', box).addEventListener('click', () => { box.hidden = true; box.innerHTML = ''; });
      go.addEventListener('click', async () => {
        go.disabled = true;
        try {
          await api.post(`/api/mixed-pools/${encodeURIComponent(name)}/replace`, { disk: id, with: pick().value, confirm: conf.value.trim() });
          toast(t('Replacing {disk}…', { disk: mxName(id) }));
          storageWindow({ again: true });
        } catch (ex) { toast(ex.message, true); check(); }
      });
    };
    $('#poolsBox').addEventListener('click', async (e) => {
      const rep = e.target.closest('[data-mx-replace]'), again = e.target.closest('[data-mx-retry]');
      if (!rep && !again) return;
      const card = e.target.closest('[data-mx]'), name = card.dataset.mx;
      if (rep) { replaceForm(card, name, rep.dataset.mxReplace); return; }
      try {
        await api.post(`/api/mixed-pools/${encodeURIComponent(name)}/replace`, { disk: again.dataset.mxRetry });
        toast(t('Replacing {disk}…', { disk: mxName(again.dataset.mxRetry) }));
        storageWindow({ again: true });
      } catch (ex) { toast(ex.message, true); }
    });
    $('#poolsBox').addEventListener('change', async (e) => {
      const sel = e.target.closest('[data-mx-sched]'); if (!sel) return;
      const name = sel.closest('[data-mx]').dataset.mx;
      try { await api.post(`/api/mixed-pools/${encodeURIComponent(name)}/schedule`, { sync: { every: sel.value, time: '03:00', day: 0 } }); toast(t('Saved.')); }
      catch (ex) { toast(ex.message, true); }
    });
  }

  /* --- VMs (own page at #vms) */
  const VM_ACTS = {
    start: { label: 'Start', noun: 'Start', done: 'Started' },
    // Start and open the console right away, e.g. to see the boot or reach the firmware's menu.
    'start-console': { label: 'Start with console', noun: 'Start', done: 'Started' },
    stop: { label: 'Shut down', noun: 'Shut down', done: 'Shutdown started', yes: 'Shut down',
      ask: (n) => t('Shut down {name}? The VM gets the signal to shut down cleanly.', { name: n }) },
    reboot: { label: 'Restart', noun: 'Restart', done: 'Restarted', yes: 'Restart',
      ask: (n) => t('Restart {name}? Whatever runs on it will be unavailable for a moment.', { name: n }) },
    pause: { label: 'Pause', noun: 'Pause', done: 'Paused' },
    resume: { label: 'Resume', noun: 'Resume', done: 'Resumed' },
    'force-stop': { label: 'Force off', noun: 'Forcing off', done: 'Turned off', yes: 'Force off',
      ask: (n) => t('Force off {name}? That is like pulling the plug. Anything not saved will be lost.', { name: n }) },
    reset: { label: 'Hard reset', noun: 'Hard reset', done: 'Hard reset done', yes: 'Hard reset',
      ask: (n) => t('Hard reset {name}? Anything not saved will be lost.', { name: n }) },
    delete: { label: 'Remove', noun: 'Remove', done: 'Removed' },
  };
  const VM_HINT = {
    PAUSED: 'The memory stays in use until you resume.', PMSUSPENDED: 'The VM is suspended.',
    CRASHED: 'Start it again or force it off.', SHUTDOWN: 'Wait until it is off, or force it off.',
  };
  function vmKind(s) {
    s = String(s).toUpperCase();
    if (s === 'RUNNING' || s === 'IDLE') return 'on';
    if (s === 'PAUSED' || s === 'PMSUSPENDED') return 'paused';
    if (s === 'CRASHED') return 'bad';
    if (s === 'SHUTDOWN') return 'stopping';
    return 'off';
  }
  const VM_PILL = { on: 'ok', paused: 'warn', bad: 'bad', stopping: 'warn', off: '' };
  function vmMatches(v, filter) {
    const k = vmKind(v.state);
    if (filter === 'on') return k === 'on';
    if (filter === 'paused') return k === 'paused';
    if (filter === 'off') return k !== 'on' && k !== 'paused';
    return true;
  }
  function delayText(sec) {
    const m = Math.floor(sec / 60), s = sec % 60;
    return m ? (s ? t('{m} min {s} s', { m, s }) : t('{m} min', { m })) : t('{n} s', { n: s });
  }
  function vmPendingText(v) {
    if (!v.startsAt) return '';
    const left = Math.ceil((v.startsAt - Date.now()) / 1000);
    return left > 0 ? t('Starts automatically in {time}', { time: delayText(left) }) : t('Starting automatically…');
  }
  function vmSubText(v) {
    const busy = S.vmBusy[v.id];
    const hint = VM_HINT[String(v.state).toUpperCase()];
    return busy ? t(VM_ACTS[busy].noun) + '…' : vmPendingText(v) || (hint ? t(hint) : '');
  }
  function vmSpecs(v) {
    const parts = [];
    if (v.vcpus) parts.push(t(v.vcpus === 1 ? '{n} vCPU' : "{n} vCPUs", { n: v.vcpus }));
    if (v.memory) parts.push(bytes(v.memory) + ' RAM');
    if (v.autostart) parts.push(v.delay ? t('starts automatically after {time}', { time: delayText(v.delay) }) : t('starts automatically'));
    return parts.join(' · ');
  }
  const vmCpuPct = (v) => (v.cpu == null ? null : v.cpu);
  const vmRamPct = (v) => (v.memUsed != null && v.memory ? (v.memUsed / v.memory) * 100 : null);
  const vmCpuText = (v) => (v.cpu == null ? '–' : nf0.format(v.cpu) + '%');
  const vmRamText = (v) => (v.memUsed == null ? '–' : t('{used} of {total}', { used: bytes(v.memUsed), total: bytes(v.memory) }));

  function meterHtml(label, pct, text) {
    return `<div class="meter"><div class="meter-head"><span>${label}</span><b>${esc(text)}</b></div>
      <div class="bar"><span class="${level(pct || 0)}" style="width:${Math.min(100, pct || 0).toFixed(1)}%"></span></div></div>`;
  }
  function setMeter(el, pct, text) {
    el.querySelector('b').textContent = text;
    const bar = el.querySelector('.bar span');
    bar.style.width = Math.min(100, pct || 0).toFixed(1) + '%'; bar.className = level(pct || 0);
  }

  // The console opens in its own tab (one per VM), like in Unraid.
  // The console opens large in MajaOS; there you can move it to its own browser window with "Separate window".
  const consoleLink = (id, cls) => `<button class="${cls}" type="button" data-console="${esc(id)}">${t('Console')}</button>`;
  const conWin = $('#conWin'), conFrame = $('#conFrame');
  function openConsole(id) {
    if (win.open) win.close();
    conFrame.src = 'console.html#' + encodeURIComponent(id);
    if (!conWin.open) conWin.showModal();
    conFrame.focus();
  }
  // Terminal on the server: same window as the console, with terminal.html in it.
  function openTerminal() {
    if (win.open) win.close();
    conFrame.src = 'terminal.html';
    if (!conWin.open) conWin.showModal();
    conFrame.focus();
  }
  $('#termBtn').addEventListener('click', openTerminal);
  // The console (in the iframe) calls this on Close or Separate window. Emptying the iframe breaks the connection.
  window.TB_closeConsole = () => { conFrame.src = 'about:blank'; if (conWin.open) conWin.close(); };
  conWin.addEventListener('close', () => { conFrame.src = 'about:blank'; });
  conWin.addEventListener('click', (e) => { if (e.target === conWin) window.TB_closeConsole(); });
  // IP addresses (click to copy). Without an address: an explanation why.
  function vmIpHtml(v) {
    if (!v.ips || !v.ips.length) return `<span title="${esc(t('Install qemu-guest-agent in the VM, or wait until it gets an address from your router.'))}">${t('IP address not known yet')}</span>`;
    return `${t('IP')} ${v.ips.map((ip) => `<button class="linkish" type="button" data-copy="${esc(ip)}" title="${esc(t('Click to copy'))}"><b>${esc(ip)}</b></button>`).join(', ')}`;
  }
  function vmCardHtml(v) {
    const kind = vmKind(v.state), busy = S.vmBusy[v.id];
    const live = kind === 'on' || kind === 'paused';
    const btn = (act, cls = '') => `<button class="btn ${cls}" type="button" data-vm="${esc(v.id)}" data-do="${act}"${busy ? ' disabled' : ''}>${t(VM_ACTS[act].label)}</button>`;
    // Two even rows: what changes the VM's state, then the tools. Every button in a row is equally wide.
    const power = kind === 'on' ? btn('pause') + btn('reboot') + btn('stop', 'danger')
      : kind === 'paused' ? btn('resume', 'primary')
      : kind === 'stopping' ? ''
      : btn('start', 'primary') + btn('start-console');
    const tools = (live ? consoleLink(v.id, 'btn') : '') +
      `<button class="btn" type="button" data-vm-snaps="${esc(v.id)}"${busy ? ' disabled' : ''}>${t('Snapshots')}</button>` +
      `<button class="btn" type="button" data-vm-edit="${esc(v.id)}"${busy ? ' disabled' : ''}>${t('Edit')}</button>`;
    const force = kind === 'on' ? btn('force-stop', 'sm danger') + btn('reset', 'sm danger') : kind === 'off' ? '' : btn('force-stop', 'sm danger');
    const foot = kind === 'off' ? `<span class="row-sub">${t('No longer needed?')}</span>${btn('delete', 'sm danger')}`
      : `<span class="row-sub">${t('Not responding?')}</span>${force}`;
    const web = live && v.webuiUrl
      ? `<p class="vm-web"><span>${t('Web interface')}</span> <a href="${esc(v.webuiUrl)}" target="_blank" rel="noopener" data-vm-link="${esc(v.id)}">${esc(v.webuiUrl.replace(/\/$/, ''))}</a></p>` : '';
    return `<article class="widget vm-card ${kind}" data-card="${esc(v.id)}">
      <header class="vm-head">
        <span class="vm-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg></span>
        <div class="vm-title"><h2 title="${esc(v.name)}">${esc(v.name)}</h2><p class="row-sub vm-sub">${esc(vmSubText(v))}</p></div>
        <span class="pill ${VM_PILL[kind]}">${esc(vmStateText(v.state))}</span>
      </header>
      ${v.description ? `<p class="vm-desc">${esc(tr(v.description))}</p>` : ''}
      ${live ? `<div class="vm-meters">${meterHtml('CPU', vmCpuPct(v), vmCpuText(v))}${meterHtml('RAM', vmRamPct(v), vmRamText(v))}</div>` : ''}
      <p class="vm-specs">${esc(vmSpecs(v))}</p>
      ${live ? `<div class="vm-addr"><p class="vm-ip">${vmIpHtml(v)}</p>${web}</div>` : ''}
      <div class="vm-actions">
        ${power ? `<div class="vm-btns">${power}</div>` : ''}
        <div class="vm-btns">${tools}</div>
      </div>
      <div class="vm-force">${foot}</div>
    </article>`;
  }

  // New numbers every 3 s: only update the meters, so focus and animations stay.
  let vmSig = '';
  function patchVmCard(v) {
    const card = $(`[data-card="${CSS.escape(v.id)}"]`, $('#vmList')); if (!card) return;
    $('.vm-sub', card).textContent = vmSubText(v);
    const meters = $$('.meter', card);
    if (meters.length === 2) { setMeter(meters[0], vmCpuPct(v), vmCpuText(v)); setMeter(meters[1], vmRamPct(v), vmRamText(v)); }
  }

  // Hardware virtualization off in the BIOS (or KVM not loaded): VMs can't start. v = /api/virt.
  function virtWarning(v) {
    if (!v || v.enabled !== false) return '';
    const name = v.vendor === 'intel' ? t('Intel Virtualization Technology (VT-x)') : v.vendor === 'amd' ? t('SVM Mode (AMD-V)') : t('virtualization (AMD-V or VT-x)');
    const text = v.reason === 'module'
      ? t('Virtual machines can\'t start: the kernel module for virtualization isn\'t loaded. Restart the server. If this message stays, check that {name} is on in the BIOS.', { name })
      : t('Virtualization is off in the BIOS. Virtual machines can\'t start until you turn it on: restart the server, open the BIOS setup and turn on {name}. Apps work without it.', { name });
    return `<p class="notice warn"><span>${text}</span></p>`;
  }
  let virtChecked = false;
  async function loadVirt() {
    if (virtChecked) return;
    virtChecked = true;
    try { const v = await api.get('/api/virt'); const box = $('#vmVirt'); if (box) box.innerHTML = virtWarning(v); }
    catch (e) { virtChecked = false; }
  }

  function renderVmPage() {
    if ($('#vmPage').hidden) return;
    loadVirt();
    const all = S.vms;
    const running = all.filter((v) => vmKind(v.state) === 'on').length;
    $('#vmCount').textContent = all.length ? t('{n} of {total} running', { n: running, total: all.length }) : '';
    const names = { all: 'All', on: 'Active', paused: 'Paused', off: 'Off' };
    $$('#vmFilters button').forEach((b) => {
      const n = all.filter((v) => vmMatches(v, b.dataset.filter)).length;
      b.textContent = t(names[b.dataset.filter]) + (all.length ? ' ' + n : '');
    });

    const list = $('#vmList');
    const show = (html) => { vmSig = ''; list.innerHTML = html; };
    if (!S.vmsLoaded) return show(`<p class="empty">${t("Loading VMs…")}</p>`);
    if (S.vmError && !all.length) {
      return show(`<div class="empty"><p>${t("The VMs could not be loaded: {error}", { error: esc(S.vmError) })}</p>
        <button class="btn sm" type="button" data-vm-retry style="margin-top:12px">${t('Try again')}</button></div>`);
    }
    if (!all.length) return show(`<p class="empty">${t('There are no virtual machines yet. Create one with the New VM button.')}</p>`);

    const q = S.vmSearch.trim().toLowerCase();
    const shown = all.filter((v) => vmMatches(v, S.vmFilter) && (!q || v.name.toLowerCase().includes(q)));
    if (!shown.length) return show(`<p class="empty">${t("No VMs match.")}</p>`);

    const sig = shown.map((v) => [v.id, v.state, S.vmBusy[v.id] || '', v.autostart, v.delay, !!v.startsAt, v.vcpus, v.memory, v.description, (v.ips || []).join(','), v.webuiUrl || ''].join('|')).join('\n');
    if (sig === vmSig) { shown.forEach(patchVmCard); return; }
    vmSig = sig;
    list.innerHTML = shown.map(vmCardHtml).join('');
  }

  // after: runs when the request worked, before the list is read again.
  async function vmRun(v, act, request, after) {
    S.vmBusy[v.id] = act; renderVmPage(); renderVmWidget();
    try { const r = await request(); toast(t(VM_ACTS[act].done) + ': ' + v.name + (r && r.kept && r.kept.length ? '. ' + t('These files were kept: {list}', { list: r.kept.join(', ') }) : '')); if (after) after(); }
    catch (err) { toast(t('{action} {name} failed: {error}', { action: t(VM_ACTS[act].noun), name: v.name, error: err.message }), true); }
    delete S.vmBusy[v.id];
    await loadVms().catch(() => { renderVmPage(); renderVmWidget(); });
  }
  async function vmCommand(v, act) {
    if (!v || S.vmBusy[v.id]) return;
    if (act === 'console') return openConsole(v.id);
    if (act === 'webui') return openVmUrl(v);
    if (act === 'start-console') return vmRun(v, 'start-console', () => api.post('/api/vms/' + encodeURIComponent(v.id) + '/start'), () => openConsole(v.id));
    if (act === 'edit') return vmEditWindow(v.id);
    if (act === 'snapshot') return vmEditWindow(v.id, 'snapshots', { snapNew: true });
    if (act === 'snapshots') return vmEditWindow(v.id, 'snapshots');
    if (act === 'snap-revert') {
      // Like VMware's Revert to current snapshot: the one the VM runs on now.
      let cur;
      try { cur = ((await api.get('/api/vms/' + encodeURIComponent(v.id) + '/snapshots')).snapshots || []).find((x) => x.current); }
      catch (ex) { toast(ex.message, true); return; }
      if (!cur) { toast(t('{vm} has no snapshot yet. Take one first.', { vm: v.name })); return; }
      if (!(await ask(t('Restore {vm} to {name}? Everything that changed in the VM since then is gone.', { vm: v.name, name: cur.name }), t('Restore')))) return;
      try { await api.post('/api/vms/' + encodeURIComponent(v.id) + '/snapshots/' + encodeURIComponent(cur.name) + '/revert', {}); toast(t('{vm} is back at {name}.', { vm: v.name, name: cur.name })); }
      catch (ex) { toast(ex.message, true); }
      loadVms().catch(() => {});
      return;
    }
    const def = VM_ACTS[act];
    if (!def || act === 'delete') return;
    if (def.ask && !(await ask(def.ask(v.name), t(def.yes)))) return;
    return vmRun(v, act, () => api.post('/api/vms/' + encodeURIComponent(v.id) + '/' + act));
  }

  $('#vmList').addEventListener('click', async (e) => {
    if (e.target.closest('[data-vm-retry]')) { loadVms().catch(() => {}); return; }
    const edit = e.target.closest('[data-vm-edit]');
    if (edit) { vmEditWindow(edit.dataset.vmEdit); return; }
    const snaps = e.target.closest('[data-vm-snaps]');
    if (snaps) { vmEditWindow(snaps.dataset.vmSnaps, 'snapshots'); return; }
    const b = e.target.closest('[data-vm]'); if (!b) return;
    const v = S.vms.find((x) => x.id === b.dataset.vm); const act = b.dataset.do;
    if (!v || !VM_ACTS[act] || S.vmBusy[v.id]) return;
    if (act === 'delete') {
      const r = await ask(t('Remove {name}? The VM disappears from the list. This cannot be undone.', { name: v.name }), t('Remove'), t('Also delete the disk files'));
      if (!r) return;
      return vmRun(v, act, () => api.del('/api/vms/' + encodeURIComponent(v.id) + (r.checked ? '?disks=1' : '')));
    }
    vmCommand(v, act);
  });
  $('#vmSearch').addEventListener('input', (e) => { S.vmSearch = e.target.value; renderVmPage(); });
  $('#vmFilters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]'); if (!b) return;
    S.vmFilter = b.dataset.filter;
    $$('#vmFilters button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    renderVmPage();
  });
  $('#vmNew').addEventListener('click', () => vmCreateWindow());

  /* --- VM forms (create and edit) */
  function vmNameField(d, off = true) {
    return `<label class="fld"><span>${t('Name')} ${hint(t('Turn the VM off to change its name.'))}</span>
        <input class="field" name="name" required maxlength="63" autocomplete="off" value="${esc(d.name || '')}"${off ? '' : ' disabled'}>
        ${off ? '' : ``}</label>`;
  }
  function vmSizeFields(d, opts, pinned = false) {
    const maxGb = Math.floor(opts.maxMemory / 1073741824);
    const gb = d.memory ? Math.round((d.memory / 1073741824) * 100) / 100 : '';
    return `<div class="fld-row">
        <label class="fld"><span>${t("vCPUs")}</span>
          <input class="field" name="vcpus" type="number" min="1" max="${opts.maxVcpus}" step="1" required value="${esc(d.vcpus || '')}"${pinned ? ' disabled' : ''}>
          <small>${pinned ? t('Follows from the cores chosen below.') : t('Your server has {n} threads.', { n: opts.maxVcpus })}</small></label>
        <label class="fld"><span>${t('Memory (GB)')}</span>
          <input class="field" name="memoryGb" type="number" min="0.25" max="${maxGb}" step="0.25" required value="${gb}">
          <small>${t('Your server has {size}.', { size: bytes(opts.maxMemory) })}</small></label>
        ${d.diskGb !== undefined ? `<label class="fld"><span>${t('Disk (GB)')} ${hint(t('Grows as needed, does not take everything at once.'))}</span>
          <input class="field" name="diskGb" type="number" min="4" max="16384" step="1" required value="${esc(d.diskGb)}">
          </label>` : ''}
      </div>`;
  }
  function vmDescAutoFields(d) {
    return `<label class="fld"><span>${t('Description')} <em class="muted">${t('(optional)')}</em></span>
        <textarea class="field" name="description" rows="2" maxlength="2000">${esc(d.description || '')}</textarea></label>
      ${vmWebuiField(d)}
      <fieldset class="fld autostart">
        <label class="check"><input type="checkbox" name="autostart"${d.autostart ? ' checked' : ''}> ${t('Start automatically when the server starts')}</label>
        <label class="fld"><span>${t('Start delay (seconds)')} ${hint(t('For example 60: the VM starts 1 minute after the server, so the server can start up calmly first.'))}</span>
          <input class="field" name="delay" type="number" min="0" max="3600" step="5" value="${esc(d.delay || 0)}"${d.autostart ? '' : ' disabled'}>
          </label>
      </fieldset>`;
  }
  // The VM's web interface: an address with [IP] for the VM's own address. Insert VM address puts [IP] where the cursor is.
  function vmWebuiField(d) {
    return `<div class="fld"><span>${t('Web interface')} <em class="muted">${t('(optional)')}</em>
        ${hint(t('The page that opens with Open on the VM, e.g. Home Assistant at http://[IP]:8123. [IP] becomes the VM\'s own address, so the link keeps working when the address changes.'))}</span>
        <div class="vm-webui-row"><input class="field" name="webui" value="${esc(d.webui || '')}" placeholder="http://[IP]:8123" maxlength="500"
          autocomplete="off" spellcheck="false" aria-label="${t('Web interface')}">
          <button class="btn" type="button" data-webui-ip>${t('Insert VM address')}</button></div>
        <small data-webui-preview></small></div>`;
  }
  function wireWebui(form, ips = []) {
    const input = form.elements.webui; if (!input) return;
    const preview = $('[data-webui-preview]', form);
    const ip = (ips || [])[0];
    const paint = () => {
      const v = input.value.trim();
      if (!v) { preview.textContent = t('Leave empty if the VM has no web page.'); return; }
      if (!/^https?:\/\//i.test(v)) { preview.textContent = t('Start the address with http:// or https://.'); return; }
      if (/\[IP\]/i.test(v) && !ip) { preview.textContent = t('[IP] becomes the VM\'s address as soon as it has one.'); return; }
      preview.textContent = t('Opens {url}', { url: v.replace(/\[IP\]/gi, ip || '') });
    };
    $('[data-webui-ip]', form).addEventListener('click', () => {
      const v = input.value;
      if (!v.trim()) input.value = 'http://[IP]';
      else {
        const a = input.selectionStart ?? v.length, b = input.selectionEnd ?? v.length;
        input.value = v.slice(0, a) + '[IP]' + v.slice(b);
        input.setSelectionRange(a + 4, a + 4);
      }
      input.focus(); paint();
    });
    input.addEventListener('input', paint);
    paint();
  }
  function openVmUrl(v) {
    if (!v || !v.webuiUrl) return;
    if (api !== realApi) { toast(t('In the demo this opens {name} at {url}', { name: v.name, url: v.webuiUrl })); return; }
    window.open(v.webuiUrl, '_blank', 'noopener');
  }
  // List of networks: "network:<name>" (libvirt) or "bridge:<name>" (a bridge of the server).
  const NET_MODE = { nat: 'NAT', isolated: 'Isolated', bridge: 'Bridge', route: 'Routed', open: 'Open' };
  function vmNetOptions(opts, selected) {
    const opt = (v, label) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(label)}</option>`;
    const known = [...opts.networks.map((n) => 'network:' + n.name), ...opts.bridges.map((b) => 'bridge:' + b.name)];
    return (opts.bridges.length ? `<optgroup label="${t('Home network (server bridge)')}">${opts.bridges.map((b) =>
        opt('bridge:' + b.name, [b.name, b.address].filter(Boolean).join(' · '))).join('')}</optgroup>` : '') +
      `<optgroup label="${t('VM networks')}">${opts.networks.map((n) =>
        opt('network:' + n.name, [n.name, t(NET_MODE[n.mode] || n.mode), n.subnet, n.active ? null : t('not active')].filter(Boolean).join(' · '))).join('')}</optgroup>` +
      (selected && !known.includes(selected) ? opt(selected, selected.replace(':', ': ') + ' (' + t('no longer exists') + ')') : '');
  }
  const VM_NET_HELP = 'Bridge (e.g. br0): the VM gets its own address in your home network, needed for Home Assistant. NAT: the VM can reach the internet, but you cannot reach it from your network.';
  function readForm(form) {
    const out = {};
    for (const el of form.elements) {
      if (!el.name || (el.disabled && el.name !== 'delay')) continue; // keep the delay, also when automatic start is off
      out[el.name] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
    }
    return out;
  }
  function wireAutostart(form) {
    const box = form.elements.autostart, delay = form.elements.delay;
    box.addEventListener('change', () => { delay.disabled = !box.checked; });
  }
  function vncHtml(vnc) {
    if (!vnc) return `<p class="muted small">${t('This VM has no VNC screen.')}</p>`;
    const host = location.hostname || 'your-server';
    const addr = vnc.port ? host + ':' + vnc.port : null;
    return `<dl class="kv">
        <dt>${t('Address')}</dt><dd>${addr ? `<a href="vnc://${esc(addr)}" target="_blank" rel="noopener">${esc(addr)}</a>` : t('Start the VM to see the address')}</dd>
        <dt>${t('Password')}</dt><dd>${vnc.password ? `<code>${esc(vnc.password)}</code>` : t('None')}</dd>
      </dl>
      <p class="muted small">${t('On your Mac the link opens Screen Sharing. There you install the operating system or see the VM\'s screen.')}</p>`;
  }
  const vmOptions = () => api.get('/api/vm-options'); // always fresh: USB devices and ISOs change

  const GIB = 1073741824;
  const NIC_MODELS = [['virtio', 'virtio (fastest: Linux, Home Assistant)'], ['e1000e', 'e1000e (Windows without extra drivers)'], ['rtl8139', 'rtl8139 (old systems)']];
  const VM_TABS = [['general', 'General'], ['cpu', 'CPU and memory'], ['net', 'Network'], ['storage', 'Storage'], ['devices', 'Devices'], ['snapshots', 'Snapshots'], ['screen', 'Screen']];

  async function vmEditWindow(id, tab = 'general', vmOpts = {}) {
    openWindow(t('Edit VM'), `<p class="lead">${t('Loading…')}</p>`);
    let d, opts;
    try { [d, opts] = await Promise.all([api.get('/api/vms/' + encodeURIComponent(id)), vmOptions()]); }
    catch (e) { $('#winBody').innerHTML = `<p class="lead">${t('The VM could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    $('#winTitle').textContent = d.name;
    const off = vmKind(d.state) === 'off';
    // What changes in the form but isn't a normal input field.
    const st = {
      nics: d.nics.map((n) => ({ id: n.mac, locked: n.locked, type: n.type, source: n.source, model: n.model || 'virtio', mac: n.mac || '' })),
      disks: d.disks.map((k) => ({ target: k.target, source: k.source, size: k.size, sizeGb: k.size ? Math.ceil(k.size / GIB) : '', remove: false, bus: k.bus, bus0: k.bus })),
      add: [], hostdevs: new Set(d.hostdevs), pins: new Set(d.cpuPins),
    };
    const body = $('#winBody');
    body.innerHTML = `
      ${off ? '' : `<p class="lead">${t('The VM is running. Changes to CPU, memory, network and devices apply after you shut it down and start it again. Swapping an ISO and growing disks happen right away.')}</p>`}
      <div class="seg vm-tabs" role="tablist" aria-label="${t('Sections')}">${VM_TABS.map(([k, label]) =>
        `<button type="button" role="tab" id="vt-${k}" aria-controls="vp-${k}" aria-selected="${k === tab}" data-vtab="${k}">${t(label)}</button>`).join('')}</div>
      <form class="form" id="vmForm" novalidate>
        <section class="form" role="tabpanel" id="vp-general" aria-labelledby="vt-general" data-vpane="general">${vmNameField(d, off)}${vmDescAutoFields(d)}</section>
        <section class="form" role="tabpanel" id="vp-cpu" aria-labelledby="vt-cpu" data-vpane="cpu"><div class="form" data-cpu-main></div>
          <div class="form" data-firmware>
            <div class="fld-row">
              <label class="fld"><span>${t('Firmware')} ${hint(t('How the VM starts. A system installed with UEFI usually doesn\'t start with BIOS, and the other way round: switch before you install, or when the system supports both. Switching resets the VM\'s UEFI settings; the disk stays as it is.'))}</span>
                <select class="field" name="firmware"${off ? '' : ' disabled'}><option value="uefi"${d.firmware !== 'bios' ? ' selected' : ''}>UEFI</option><option value="bios"${d.firmware === 'bios' ? ' selected' : ''}>${t('BIOS (older systems)')}</option></select></label>
            </div>
            <label class="check" data-sb${d.firmware === 'bios' ? ' hidden' : ''}><input type="checkbox" name="secureBoot"${d.secureBoot ? ' checked' : ''}${off ? '' : ' disabled'}> ${t('Secure Boot')}
              ${hint(t('Only systems signed for it start with Secure Boot, such as Windows and most big Linux distributions. Home Assistant OS, OPNsense and FreeBSD need it off. Changing it resets the VM\'s UEFI settings; the system on the disk stays.'))}</label>
            <label class="check"><input type="checkbox" name="tpm"${d.tpm ? ' checked' : ''}${off ? '' : ' disabled'}> ${t('TPM 2.0 (needed for Windows 11)')}</label>
            ${off ? '' : `<p class="muted small">${t('Shut the VM down to change the firmware, Secure Boot or the TPM.')}</p>`}
          </div></section>
        <section class="form" role="tabpanel" id="vp-net" aria-labelledby="vt-net" data-vpane="net"></section>
        <section class="form" role="tabpanel" id="vp-storage" aria-labelledby="vt-storage" data-vpane="storage"></section>
        <section class="form" role="tabpanel" id="vp-devices" aria-labelledby="vt-devices" data-vpane="devices"></section>
        <section class="form" role="tabpanel" id="vp-snapshots" aria-labelledby="vt-snapshots" data-vpane="snapshots"></section>
        <section role="tabpanel" id="vp-screen" aria-labelledby="vt-screen" data-vpane="screen">
          <div class="btn-row" style="margin-bottom:14px">${vmKind(d.state) === 'off' ? `<button class="btn primary" type="button" data-start-console="${esc(d.id)}">${t('Start with console')}</button>` : consoleLink(d.id, 'btn primary')}</div>
          <p class="muted small" style="margin-bottom:10px">${t('The console shows the VM\'s screen, with keyboard and mouse. Pop out puts it in its own browser window. Pasting (Cmd/Ctrl+V) types your clipboard text into the VM.')}</p>
          <label class="check" style="margin-bottom:4px"><input type="checkbox" name="clipboard"${d.clipboard ? ' checked' : ''}> ${t('Share the clipboard with this VM')}</label>
          <p class="muted small" style="margin-bottom:14px">${t('Needed to get text you copy in the VM onto your PC. Install spice-vdagent (Linux) or the SPICE guest tools (Windows) in the VM and restart the VM afterwards.')}</p>
          <p class="muted small" style="margin-bottom:10px">${t('Prefer your own VNC app? Use this address and password.')}</p>
          ${vncHtml(d.vnc)}</section>
        <p class="form-error" role="alert"></p>
        <div class="btn-row" data-vsave><button class="btn primary" type="submit">${t('Save')}</button><button class="btn" type="button" data-close>${t('Cancel')}</button></div>
      </form>`;
    const form = $('#vmForm', body);
    const pane = (k) => $(`[data-vpane="${k}"]`, form);

    /* CPU and memory, with pinned cores */
    const cores = [];
    opts.cpus.forEach((c) => { let g = cores.find((x) => x.core === c.core && x.siblings.join() === c.siblings.join()); if (!g) cores.push(g = { core: c.core, siblings: c.siblings, ids: [] }); g.ids.push(c.id); });
    const drawCpu = () => {
      const memory = form.elements.memoryGb ? Number(form.elements.memoryGb.value) * GIB : d.memory;
      const vcpus = st.pins.size || (form.elements.vcpus ? Number(form.elements.vcpus.value) : d.vcpus);
      $('[data-cpu-main]', pane('cpu')).innerHTML = vmSizeFields({ ...d, vcpus, memory }, opts, st.pins.size > 0) + `
        <fieldset class="fld"><span>${t('Pinned cores (optional)')}</span>
          <div class="pin-grid">${cores.map((c, i) => `<div class="pin-core"><span class="muted small">${t('Core {n}', { n: i })}</span><div>${c.ids.map((cpu) =>
            `<label class="pin"><input type="checkbox" data-pin="${cpu}"${st.pins.has(cpu) ? ' checked' : ''}><span>${cpu}</span></label>`).join('')}</div></div>`).join('')}</div>
          <small>${t('Choose cores to always run the VM on them, like in Unraid. Take both threads of a core and keep core 0 free for the server. Nothing chosen = the server spreads the load itself.')}</small>
          ${st.pins.size ? `<button class="btn sm" type="button" data-pin-clear style="justify-self:start">${t('No pinned cores')}</button>` : ''}</fieldset>`;
    };

    /* Network */
    const drawNet = () => {
      pane('net').innerHTML = `<div class="cf-list">${st.nics.map((n, i) => n.locked
        ? `<div class="cf-row cf-locked"><span class="cf-lock">🔒</span><span class="cf-text">${esc(n.type + (n.source ? ' (' + n.source + ')' : '') + ' · ' + (n.mac || ''))}
            <span class="muted">· ${t('advanced, change with virsh edit')}</span></span>
            <button class="cf-del" type="button" data-nic-del="${i}" aria-label="${t('Remove')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`
        : `<div class="cf-row nic-row">
            <select class="field" data-nic="${i}:net" aria-label="${t('Network')}">${vmNetOptions(opts, n.type + ':' + n.source)}</select>
            <select class="field" data-nic="${i}:model" aria-label="${t('Card type')}">${NIC_MODELS.map(([v, label]) => `<option value="${v}"${n.model === v ? ' selected' : ''}>${esc(t(label))}</option>`).join('')}</select>
            <input class="field" data-nic="${i}:mac" value="${esc(n.mac)}" placeholder="${t('MAC: automatic')}" aria-label="${t('MAC address')}" spellcheck="false" autocomplete="off">
            <button class="cf-del" type="button" data-nic-del="${i}" aria-label="${t('Remove')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`).join('')
        || `<p class="muted">${t('This VM has no network card, so it cannot reach the network.')}</p>`}</div>
        <div class="btn-row"><button class="btn sm" type="button" data-nic-add${st.nics.length >= 8 ? ' disabled' : ''}>+ ${t('Network card')}</button></div>
        <p class="muted small">${t(VM_NET_HELP)} ${t('Create your own VM networks in')} <a href="#settings/vmnet">${t('Settings → VM networks')}</a>. ${hint(t('The MAC address decides which IP address your router gives the VM. Keep it if your router has a fixed address for the VM.'))}</p>`;
    };

    /* Storage: disks, cd-rom and boot */
    const drawStorage = () => {
      const cur = d.cdroms[0] || '';
      const curIso = cur && cur.startsWith(opts.isoDir + '/') ? cur.slice(opts.isoDir.length + 1) : null;
      const isoKnown = curIso && opts.isos.some((f) => f.name === curIso);
      pane('storage').innerHTML = `
        <div class="cf-list">${st.disks.map((k, i) => `<div class="cf-row disk-row${k.remove ? ' is-removed' : ''}">
            <div><div class="row-title">${esc(k.target || t('disk'))}</div><div class="row-sub">${esc(k.source || '')}</div></div>
            <label class="disk-size"><input class="field" type="number" min="${k.size ? Math.ceil(k.size / GIB) : 1}" max="16384" step="1" data-disk="${i}:sizeGb" value="${esc(k.sizeGb)}"${k.remove ? ' disabled' : ''} aria-label="${t('Size in GB')}"> GB</label>
            <div class="disk-new-side">${k.bus === 'virtio' || k.bus === 'sata' ? `<select class="field cf-small" data-disk="${i}:bus" aria-label="${t('Interface')}"${off && !k.remove ? '' : ' disabled'}>
                <option value="virtio"${k.bus === 'virtio' ? ' selected' : ''}>virtio</option><option value="sata"${k.bus === 'sata' ? ' selected' : ''}>SATA</option></select>`
              : k.bus ? `<span class="muted small">${esc(k.bus)}</span>` : ''}
            <label class="check small"><input type="checkbox" data-disk="${i}:remove"${k.remove ? ' checked' : ''}> ${t('Detach')}</label></div></div>`).join('')}
          ${st.add.map((k, i) => `<div class="cf-row disk-row is-new">
            <div><div class="row-title">${t('New disk')}</div><div class="row-sub">${t('Goes in {dir}', { dir: esc(opts.vmDir) })}${opts.vmDirMissing ? '' : dirLink(opts.vmDir)}</div></div>
            <label class="disk-size"><input class="field" type="number" min="1" max="16384" step="1" data-add="${i}:sizeGb" value="${esc(k.sizeGb)}" aria-label="${t('Size in GB')}"> GB</label>
            <div class="disk-new-side"><select class="field cf-small" data-add="${i}:bus" aria-label="${t('Interface')}"><option value="virtio"${k.bus !== 'sata' ? ' selected' : ''}>virtio</option><option value="sata"${k.bus === 'sata' ? ' selected' : ''}>SATA</option></select>
            <button class="cf-del" type="button" data-add-del="${i}" aria-label="${t('Remove')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div></div>`).join('')}</div>
        <div class="btn-row"><button class="btn sm" type="button" data-add-disk${st.add.length >= 4 ? ' disabled' : ''}>+ ${t('Disk')}</button>${hint(t('A disk can only grow. Afterwards, also grow the partition inside the VM. Detach removes the disk from the VM; the file stays.'))}</div>
        <div class="fld-row">
          <label class="fld"><span>${t('CD-ROM')}</span><select class="field" name="cdrom">
            <option value="">${t('Empty')}</option>
            ${cur && !isoKnown ? `<option value="=" selected>${esc(cur)}</option>` : ''}
            ${opts.isos.map((f) => `<option value="${esc(f.name)}"${f.name === curIso ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
            <small>${t('ISOs from {dir}', { dir: esc(opts.isoDir) })}${opts.isoDirMissing ? '' : dirLink(opts.isoDir)}</small></label>
          <label class="fld"><span>${t('Boot from')} ${hint(t('Choose the CD-ROM to install an operating system.'))}</span><select class="field" name="boot">
            <option value="disk"${d.boot !== 'cdrom' ? ' selected' : ''}>${t('Disk first')}</option>
            <option value="cdrom"${d.boot === 'cdrom' ? ' selected' : ''}>${t('CD-ROM first')}</option></select>
            </label>
        </div>
        <p class="muted small">${off ? t('VirtIO is the fastest, but Windows only starts from a VirtIO disk with the VirtIO drivers installed. If it doesn\'t start, choose SATA.')
          : t('Shut the VM down to change the interface of a disk.')}</p>`;
    };

    /* Devices: USB and PCI */
    const drawDevices = () => {
      const usb = [...opts.usb];
      [...st.hostdevs].filter((k) => k.startsWith('usb:') && !usb.some((u) => u.key === k)).forEach((k) => usb.push({ key: k, name: k.slice(4), missing: true }));
      const busy = (p) => p.driver && !/^vfio/.test(p.driver);
      const pciMissing = [...st.hostdevs].filter((k) => k.startsWith('pci:') && !opts.pci.some((p) => p.key === k));
      pane('devices').innerHTML = `
        <h3>${t('USB')}</h3>
        <div class="dev-list">${usb.map((u) => `<label class="check dev"><input type="checkbox" data-dev="${esc(u.key)}"${st.hostdevs.has(u.key) ? ' checked' : ''}>
            <span><b>${esc(u.name)}</b> <span class="muted small">${esc(u.vendor ? u.vendor + ':' + u.product : '')}${u.missing ? ' · ' + t('not plugged in') : ''}</span></span></label>`).join('')
          || `<p class="muted">${t('No USB devices found. Plug one in and open this window again.')}</p>`}</div>
        <p class="muted small">${t('For example a Zigbee or Z-Wave stick for Home Assistant. The VM gets the device to itself.')}</p>
        <h3>${t('PCI')}</h3>
        ${!opts.iommu ? `<p class="lead">${t('IOMMU is off. Turn on AMD-Vi (IOMMU) in the BIOS and restart the server to pass through PCI devices such as a GPU.')}</p>` : `
        <div class="dev-list">${opts.pci.map((p) => `<label class="check dev"><input type="checkbox" data-dev="${esc(p.key)}"${st.hostdevs.has(p.key) ? ' checked' : ''}>
            <span><b>${esc(p.name)}</b> <span class="muted small">${esc([t(p.kind), p.address, p.group != null ? t('group {n}', { n: p.group }) : null].filter(Boolean).join(' · '))}</span>
            ${busy(p) ? `<span class="small temp-warn">${t('Now in use by the server (driver {driver}).', { driver: esc(p.driver) })}${p.kind === 'Display' ? ' ' + t('If you pass it through, the server cannot use it while the VM runs (e.g. Ollama).') : ''}</span>` : ''}
            ${p.groupDevices.length ? `<span class="small muted">${t('Is in the same group as {list}. Pass them through together.', { list: esc(p.groupDevices.map((g) => g.name).join(', ')) })}</span>` : ''}</span></label>`).join('')}
          ${pciMissing.map((k) => `<label class="check dev"><input type="checkbox" data-dev="${esc(k)}" checked><span><b>${esc(k.slice(4))}</b> ${hint(t('not found'))}</span></label>`).join('')}</div>`}`;
    };

    drawCpu(); drawNet(); drawStorage(); drawDevices();
    /* Snapshots: carried out right away, not through Save */
    const snapPane = pane('snapshots');
    // Snapshot manager, like VMware's: the history as a tree (each snapshot under the one it was taken from), "You are
    // here" under the snapshot the VM runs on now, details of the chosen snapshot, and taking one right here.
    const snapSel = { name: null, making: !!vmOpts.snapNew };
    const SNAP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
    const HERE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.3-6-10a6 6 0 0 1 12 0c0 4.7-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/></svg>';
    const snapWhen = (iso, long) => (iso ? new Date(iso).toLocaleString(LOCALE, long ? { dateStyle: 'full', timeStyle: 'short', ...clockOpts() } : { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...clockOpts() }) : '');
    const snapKind = (x) => t(x.memory ? 'with memory' : x.state === 'shutoff' ? 'switched off' : 'disks only');
    let snapList = [];
    async function drawSnaps(keep) {
      if (!keep) snapPane.innerHTML = `<p class="muted">${t('Loading…')}</p>`;
      let r;
      try { r = await api.get('/api/vms/' + encodeURIComponent(id) + '/snapshots'); }
      catch (ex) { snapPane.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; return; }
      if (!snapPane.isConnected) return;
      snapList = r.snapshots || [];
      if (snapSel.name && !snapList.some((x) => x.name === snapSel.name)) snapSel.name = null;
      if (!snapSel.name) { const cur = snapList.find((x) => x.current); snapSel.name = cur ? cur.name : (snapList[snapList.length - 1] || {}).name || null; }
      paintSnaps();
    }
    function paintSnaps() {
      const on = vmKind(d.state) === 'on';
      const cur = snapList.find((x) => x.current);
      // Oldest first, like VMware; a snapshot whose parent is gone hangs at the top, so nothing gets lost.
      const known = new Set(snapList.map((x) => x.name));
      const up = (x) => (x.parent && known.has(x.parent) ? x.parent : null);
      const kids = (parent) => snapList.filter((x) => up(x) === parent).sort((a, b) => new Date(a.created) - new Date(b.created));
      // A node, its children, and "You are here" right under the current snapshot (or at the top without one).
      const node = (x) => `<li>
          <button type="button" class="snap-node${snapSel.name === x.name ? ' sel' : ''}${x.current ? ' current' : ''}" data-snap-pick="${esc(x.name)}" aria-pressed="${snapSel.name === x.name}">
            <span class="snap-ico${x.memory ? ' mem' : ''}" title="${esc(snapKind(x))}">${SNAP_ICON}</span>
            <span class="snap-txt"><b>${esc(x.name)}</b><small>${esc(snapWhen(x.created))}</small></span></button>
          ${kids(x.name).length || x.current ? `<ul>${kids(x.name).map(node).join('')}${x.current ? hereNode : ''}</ul>` : ''}</li>`;
      const hereNode = `<li><div class="snap-node here"><span class="snap-ico">${HERE_ICON}</span><span class="snap-txt"><b>${t('You are here')}</b><small>${esc(vmStateText(d.state))}</small></span></div></li>`;
      const tree = snapList.length ? `<ul class="snap-tree">${kids(null).map(node).join('')}${cur ? '' : hereNode}</ul>` : '';
      const sel = snapList.find((x) => x.name === snapSel.name);
      const parent = sel && sel.parent ? snapList.find((x) => x.name === sel.parent) : null;
      const details = sel ? `
          <div class="snap-detail-head"><span class="snap-ico big${sel.memory ? ' mem' : ''}">${SNAP_ICON}</span>
            <div><b>${esc(sel.name)}</b><small>${esc(snapWhen(sel.created, true))}</small></div></div>
          ${sel.description ? `<p class="snap-desc">${esc(sel.description)}</p>` : `<p class="muted small">${t('No description.')}</p>`}
          <dl class="kv">
            <dt>${t('Contains')}</dt><dd>${esc(snapKind(sel))}</dd>
            <dt>${t('Taken from')}</dt><dd>${parent ? esc(parent.name) : t('The start (no earlier snapshot)')}</dd>
            <dt>${t('Later snapshots')}</dt><dd>${nf0.format(kids(sel.name).length)}</dd>
          </dl>
          ${sel.current ? `<p class="notice"><span>${t('The VM runs on this snapshot now: changes since then belong to "You are here".')}</span></p>` : ''}
          <div class="btn-row" style="justify-content:flex-start">
            <button class="btn primary" type="button" data-snap-revert="${esc(sel.name)}">${t('Go back to this snapshot')}</button>
            <button class="btn danger" type="button" data-snap-del="${esc(sel.name)}">${t('Remove')}</button></div>`
        : `<p class="muted">${t('Choose a snapshot to see its details.')}</p>`;
      snapPane.innerHTML = `
        <div class="snap-bar">
          <button class="btn primary" type="button" data-snap-new aria-expanded="${snapSel.making}">${SNAP_ICON}${t('Take snapshot')}</button>
          ${cur ? `<button class="btn" type="button" data-snap-revert="${esc(cur.name)}" data-snap-current>${t('Back to the current snapshot')}</button>` : ''}
          <span class="muted small">${t(snapList.length === 1 ? '{n} snapshot' : '{n} snapshots', { n: snapList.length })}</span>
        </div>
        <div class="snap-make" ${snapSel.making ? '' : 'hidden'}>
          <div class="fld-row">
            <label class="fld"><span>${t('Name')} ${hint(t('Empty = the date and time.'))}</span><input class="field" data-snap="name" maxlength="48" spellcheck="false" autocomplete="off" placeholder="${t('e.g. before-update')}"></label>
            <label class="fld"><span>${t('Description')} <em class="muted">${t('(optional)')}</em></span><input class="field" data-snap="description" maxlength="200"></label>
          </div>
          ${on ? `<label class="check"><input type="checkbox" data-snap="diskOnly"> ${t('Disks only (faster, without memory)')}</label>
            <p class="muted small" style="margin-top:-6px">${t('With memory, the VM continues where it was after restoring. Without, it is as if the power failed at that moment.')}</p>` : ''}
          <div class="btn-row" style="justify-content:flex-start"><button class="btn primary" type="button" data-snap-make>${t('Create snapshot')}</button>
            <button class="btn" type="button" data-snap-cancel>${t('Cancel')}</button></div>
        </div>
        ${snapList.length ? `<div class="snap-manager">
            <div class="snap-tree-box" aria-label="${t('Snapshot history')}">${tree}</div>
            <div class="snap-detail">${details}</div></div>`
          : `<div class="empty snap-empty">${SNAP_ICON}<p>${t('No snapshots yet. Take one before an update or a big change, then you can always go back.')}</p></div>`}
        <p class="muted small">${t('A snapshot captures the VM as it is now. If you go back later, everything that changed afterwards is gone. A snapshot is not a backup: it is on the same disk.')}</p>`;
      if (snapSel.making) { const f = $('[data-snap="name"]', snapPane); if (f) f.focus(); }
    }
    snapPane.addEventListener('click', async (e) => {
      const pick = e.target.closest('[data-snap-pick]');
      if (pick) { snapSel.name = pick.dataset.snapPick; paintSnaps(); const again = $(`[data-snap-pick="${CSS.escape(snapSel.name)}"]`, snapPane); if (again) again.focus(); return; }
      const b = e.target.closest('button'); if (!b) return;
      const base = '/api/vms/' + encodeURIComponent(id) + '/snapshots';
      if (b.dataset.snapNew != null) { snapSel.making = !snapSel.making; paintSnaps(); return; }
      if (b.dataset.snapCancel != null) { snapSel.making = false; paintSnaps(); return; }
      if (b.dataset.snapMake != null) {
        const v = (k) => $(`[data-snap="${k}"]`, snapPane);
        const bodyS = { name: v('name').value.trim(), description: v('description').value, diskOnly: v('diskOnly') ? v('diskOnly').checked : false };
        return withBusy(b, async () => { const r = await api.post(base, bodyS); toast(t('Snapshot {name} created.', { name: r.name })); snapSel.making = false; snapSel.name = r.name; drawSnaps(true); });
      }
      if (b.dataset.snapRevert) {
        const n = b.dataset.snapRevert;
        if (!(await ask(t('Restore {vm} to {name}? Everything that changed in the VM since then is gone.', { vm: d.name, name: n }), t('Restore')))) return;
        return withBusy(b, async () => { await api.post(base + '/' + encodeURIComponent(n) + '/revert', {}); toast(t('{vm} is back at {name}.', { vm: d.name, name: n })); snapSel.name = n; drawSnaps(true); loadVms().catch(() => {}); });
      }
      if (b.dataset.snapDel) {
        const n = b.dataset.snapDel;
        if (!(await ask(t('Remove snapshot {name}? The VM itself doesn\'t change; you just can\'t go back to this moment anymore.', { name: n }), t('Remove')))) return;
        return withBusy(b, async () => { await api.del(base + '/' + encodeURIComponent(n)); toast(t('Snapshot {name} removed.', { name: n })); snapSel.name = null; drawSnaps(true); });
      }
    });
    // Enter in a snapshot field doesn't submit the VM's form, but creates the snapshot; arrows walk the tree.
    snapPane.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); const mk = $('[data-snap-make]', snapPane); if (mk && !mk.disabled) mk.click(); return; }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.matches('[data-snap-pick]')) {
        e.preventDefault();
        const nodes = $$('[data-snap-pick]', snapPane), i = nodes.indexOf(e.target);
        const next = nodes[i + (e.key === 'ArrowDown' ? 1 : -1)];
        if (next) next.click();
      }
    });
    let snapsLoaded = false;
    const showTab = (k) => {
      rememberWindow('vm', id, k); // a refresh comes back to this VM and this tab
      $$('[data-vtab]', body).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.vtab === k)));
      $$('[data-vpane]', body).forEach((p) => { p.hidden = p.dataset.vpane !== k; });
      $('[data-vsave]', form).hidden = k === 'snapshots';
      if (k === 'snapshots' && !snapsLoaded) { snapsLoaded = true; drawSnaps(); }
    };
    showTab(tab);
    wireAutostart(form);
    wireWebui(form, d.ips);

    body.addEventListener('click', (e) => {
      const tb = e.target.closest('[data-vtab]'); if (tb) { showTab(tb.dataset.vtab); return; }
      if (e.target.closest('a[href^="#settings"]')) { win.close(); return; }
      if (e.target.closest('[data-pin-clear]')) { st.pins.clear(); drawCpu(); return; }
      if (e.target.closest('[data-nic-add]')) {
        const [type, source] = opts.network.split(':');
        const first = { type, source };
        st.nics.push({ ...first, model: 'virtio', mac: '' }); drawNet(); return;
      }
      const nd = e.target.closest('[data-nic-del]'); if (nd) { st.nics.splice(Number(nd.dataset.nicDel), 1); drawNet(); return; }
      if (e.target.closest('[data-add-disk]')) { st.add.push({ sizeGb: 32, bus: 'virtio' }); drawStorage(); return; }
      const ad = e.target.closest('[data-add-del]'); if (ad) { st.add.splice(Number(ad.dataset.addDel), 1); drawStorage(); }
    });
    body.addEventListener('change', (e) => {
      const tg = e.target;
      if (tg.dataset.pin != null) { if (tg.checked) st.pins.add(Number(tg.dataset.pin)); else st.pins.delete(Number(tg.dataset.pin)); drawCpu(); return; }
      if (tg.dataset.dev) { if (tg.checked) st.hostdevs.add(tg.dataset.dev); else st.hostdevs.delete(tg.dataset.dev); return; }
      if (tg.dataset.disk) { const [i, k] = tg.dataset.disk.split(':'); st.disks[i][k] = k === 'remove' ? tg.checked : tg.value; if (k === 'remove') drawStorage(); return; }
      if (tg.name === 'firmware') { const sb = $('[data-sb]', form); if (sb) sb.hidden = tg.value === 'bios'; return; }
    });
    body.addEventListener('input', (e) => {
      const tg = e.target;
      if (tg.dataset.nic) {
        const [i, k] = tg.dataset.nic.split(':');
        if (k === 'net') { const [type, ...rest] = tg.value.split(':'); st.nics[i].type = type; st.nics[i].source = rest.join(':'); } else st.nics[i][k] = tg.value;
      } else if (tg.dataset.add) { const [i, k] = tg.dataset.add.split(':'); st.add[i][k] = tg.value; }
      else if (tg.dataset.disk) { const [i, k] = tg.dataset.disk.split(':'); if (k === 'sizeGb') st.disks[i].sizeGb = tg.value; }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('[type=submit]', form), err = $('.form-error', form);
      err.textContent = '';
      const badMac = st.nics.find((n) => !n.locked && n.mac && !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(n.mac.trim()));
      if (badMac) { showTab('net'); err.textContent = t('"{mac}" is not a valid MAC address, e.g. 52:54:00:12:34:56.', { mac: badMac.mac }); return; }
      const small = st.disks.find((k) => !k.remove && k.size && Number(k.sizeGb) * GIB < k.size);
      if (small) { showTab('storage'); err.textContent = t('A disk can only grow. {disk} is now {size} GB.', { disk: small.target, size: Math.ceil(small.size / GIB) }); return; }
      const out = readForm(form);
      Object.assign(out, {
        nics: st.nics.map((n) => (n.locked ? { id: n.id, locked: true } : { id: n.id || null, type: n.type, source: n.source, model: n.model, mac: n.mac.trim() })),
        hostdevs: [...st.hostdevs], cpuPins: [...st.pins].sort((a, b) => a - b),
        removeDisks: st.disks.filter((k) => k.remove).map((k) => k.target),
        resizeDisks: st.disks.filter((k) => !k.remove && k.sizeGb && (!k.size || Number(k.sizeGb) * GIB > k.size)).map((k) => ({ target: k.target, sizeGb: Number(k.sizeGb) })),
        addDisks: st.add.map((k) => ({ sizeGb: Number(k.sizeGb), bus: k.bus })),
      });
      // Only while the VM is off (the fields are disabled otherwise and readForm leaves them out).
      if (off) out.diskBus = st.disks.filter((k) => !k.remove && k.bus !== k.bus0).map((k) => ({ target: k.target, bus: k.bus }));
      if (out.firmware && out.firmware !== d.firmware && !(await ask(t(out.firmware === 'bios'
        ? 'Switch {name} to BIOS? A system installed with UEFI usually doesn\'t start anymore. The VM\'s UEFI settings are removed.'
        : 'Switch {name} to UEFI? A system installed with BIOS usually doesn\'t start anymore.', { name: d.name }), t('Switch')))) return;
      if (out.removeDisks.length && !(await ask(t('Detach {n} disk(s) from {name}? The files stay, but the VM no longer sees them.', { n: out.removeDisks.length, name: d.name }), t('Detach')))) return;
      btn.disabled = true;
      try {
        const r = await api.post('/api/vms/' + encodeURIComponent(d.id) + '/settings', out);
        toast(t('Saved: {name}', { name: r.name }) + (r.restartNeeded ? '. ' + t('Shut the VM down and start it again to use the new settings.') : ''));
        win.close();
        await loadVms().catch(() => {});
      } catch (ex) { err.textContent = t('Saving failed: {error}', { error: ex.message }); btn.disabled = false; }
    });
  }

  // Operating systems for a new VM, with sizes to start from. The server (lib/vms.js, OS) knows the same ids and picks
  // the hardware; Advanced changes it. family: the defaults under Advanced (same as FAMILY in lib/vms.js).
  const VM_OS = [
    { group: 'Linux', items: [
      { id: 'debian', label: 'Debian', family: 'linux', vcpus: 2, memoryGb: 2, diskGb: 32 },
      { id: 'ubuntu', label: 'Ubuntu', family: 'linux', vcpus: 2, memoryGb: 4, diskGb: 32 },
      { id: 'fedora', label: 'Fedora', family: 'linux', vcpus: 2, memoryGb: 4, diskGb: 32 },
      { id: 'linux', label: 'Linux (other)', family: 'linux', vcpus: 2, memoryGb: 4, diskGb: 32, help: 'Any other Linux distribution, from its ISO.' },
    ] },
    { group: 'Appliances', items: [
      { id: 'haos', label: 'Home Assistant OS', family: 'linux', media: 'disk', vcpus: 2, memoryGb: 4, webui: 'http://[IP]:8123', help: 'Use an existing disk file, such as the qcow2 file of Home Assistant OS. MajaOS makes a copy of it.' },
      { id: 'truenas', label: 'TrueNAS SCALE', family: 'linux', vcpus: 2, memoryGb: 8, diskGb: 32, webui: 'http://[IP]' },
      { id: 'opnsense', label: 'OPNsense / pfSense', family: 'bsd', vcpus: 2, memoryGb: 4, diskGb: 32, webui: 'https://[IP]', help: 'A firewall or router. Add a second network card in Edit for your internet connection.' },
    ] },
    { group: 'Windows', items: [
      { id: 'windows11', label: 'Windows 11', family: 'windows', tpm: true, vcpus: 4, memoryGb: 8, diskGb: 64, help: 'Windows 11 with TPM and UEFI. The disk uses SATA so the installer sees it right away.' },
      { id: 'windows10', label: 'Windows 10', family: 'windows', vcpus: 4, memoryGb: 8, diskGb: 64, help: 'Windows 10 with UEFI. The disk uses SATA so the installer sees it right away.' },
      { id: 'winserver', label: 'Windows Server', family: 'windows', tpm: true, vcpus: 4, memoryGb: 8, diskGb: 80, help: 'Windows Server 2022 or 2025 with TPM and UEFI. The disk uses SATA so the installer sees it right away.' },
    ] },
    { group: 'Other', items: [
      { id: 'freebsd', label: 'FreeBSD', family: 'bsd', vcpus: 2, memoryGb: 2, diskGb: 32 },
      { id: 'other', label: 'Other operating system', family: 'other', vcpus: 2, memoryGb: 4, diskGb: 32, help: 'Any other system. MajaOS uses hardware almost every installer knows (a SATA disk and an Intel network card). Change it under Advanced.' },
    ] },
  ];
  const VM_FAMILY = { linux: { bus: 'virtio', nic: 'virtio' }, bsd: { bus: 'virtio', nic: 'virtio' }, windows: { bus: 'sata', nic: 'e1000e' }, other: { bus: 'sata', nic: 'e1000e' } };
  const vmOs = (id) => VM_OS.flatMap((g) => g.items).find((x) => x.id === id) || VM_OS[0].items[0];
  async function vmCreateWindow() {
    openWindow(t('New VM'), `<p class="lead">${t('Loading…')}</p>`);
    let opts;
    try { opts = await vmOptions(); } catch (e) { $('#winBody').innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    let osId = 'debian', media = 'iso';
    // The file can also come from an upload, a link (a job on the server) or anywhere on a pool (pick = {path, name, size, kind}).
    let pick = null, srcJob = null, inPlace = false;
    const draw = (keep) => {
      const k = vmOs(osId), fam = VM_FAMILY[k.family];
      const files = media === 'disk' ? opts.images : opts.isos;
      const fileLabel = t(media === 'disk' ? 'Disk file' : 'Installation ISO');
      if (pick && pick.kind !== media) pick = null;
      const blocked = opts.vmDirMissing || (!files.length && !pick);
      const want = pick ? pick.path : keep && keep.source;
      const usable = files.filter((f) => !f.usedBy);
      const selected = files.some((f) => f.name === want && !f.usedBy) ? want : usable[0] && usable[0].name;
      const sel = (name, list, cur) => `<select class="field" name="${name}">${list.map(([v, label]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
      $('#winBody').innerHTML = `
        ${opts.vmDirMissing ? `<p class="lead temp-bad">${t('The folder for VM disks ({dir}) does not exist. Create a pool in Storage first, or choose a folder in Settings → Storage.', { dir: esc(opts.vmDir) })}</p>` : ''}
        <form class="form" id="vmForm" novalidate>
          <label class="fld"><span>${t('Operating system')}</span>
            <select class="field" name="os">${VM_OS.map((g) => `<optgroup label="${esc(t(g.group))}">${g.items.map((x) =>
              `<option value="${x.id}"${x.id === osId ? ' selected' : ''}>${esc(t(x.label))}</option>`).join('')}</optgroup>`).join('')}</select>
            <small>${esc(k.help ? t(k.help) : t('Install {os} from its ISO.', { os: k.label }))}</small></label>
          <input type="hidden" name="media" value="${media}">
          <div class="fld"><span>${t('Install from')}</span>
            <div class="seg kind-seg" role="radiogroup" aria-label="${t('Install from')}">${[['iso', t('Installation ISO')], ['disk', t('Existing disk')]].map(([v, label]) =>
              `<button type="button" role="radio" aria-checked="${v === media}" data-media="${v}">${esc(label)}</button>`).join('')}</div></div>
          <div class="fld vm-src"><span>${fileLabel}</span>
            ${pick ? `<div class="vm-pick"><span class="vm-pick-path" title="${esc(pick.path)}">${esc(pick.path)}</span> <span class="muted small">${bytes(pick.size)}</span>
                <button class="btn sm" type="button" data-src-clear>${t('Choose another')}</button><input type="hidden" name="source" value="${esc(pick.path)}"></div>`
            : files.length ? `<select class="field" name="source" required aria-label="${esc(fileLabel)}">${files.map((f) =>
              `<option value="${esc(f.name)}"${f.name === selected ? ' selected' : ''}${f.usedBy ? ' disabled' : ''}>${esc(f.name)} (${bytes(f.size)})${f.usedBy ? ' · ' + esc(t('disk of {vm}', { vm: f.usedBy })) : ''}</option>`).join('')}</select>`
            : `<p class="muted small">${t(media === 'disk' ? 'There are no disk files (.qcow2, .img, .raw) in {dir} yet.' : 'There are no ISO files in {dir} yet.', { dir: esc(opts.isoDir) })}
                ${t('Upload one, download it from a link, or choose a file on the server.')}</p>`}
            <div class="btn-row vm-src-btns">
              <button class="btn sm" type="button" data-src-upload${opts.isoDirMissing || srcJob ? ' disabled' : ''}>${t('Upload…')}</button>
              <button class="btn sm" type="button" data-src-link${opts.isoDirMissing || srcJob ? ' disabled' : ''}>${t('From a link…')}</button>
              <button class="btn sm" type="button" data-src-browse${srcJob ? ' disabled' : ''}>${t('Choose on the server…')}</button>
              <input type="file" data-src-file hidden accept="${media === 'disk' ? '.qcow2,.img,.raw,.vmdk,.vhdx,.vdi,.xz,.gz,.zip' : '.iso,.xz,.gz,.zip'}">
            </div>
            <div class="vm-src-link" data-src-linkform hidden>
              <input class="field" type="url" data-src-url placeholder="https://…" aria-label="${t('Link to the file')}" spellcheck="false" autocomplete="off">
              <button class="btn sm primary" type="button" data-src-get>${t('Download')}</button>
              <button class="btn sm" type="button" data-src-linkcancel>${t('Cancel')}</button>
            </div>
            <div data-src-job></div>
            <div class="vm-browse" data-src-browser hidden></div>
            <small>${pick ? t('On the server') + dirLink(pick.path.slice(0, pick.path.lastIndexOf('/'))) : t('From {dir}', { dir: esc(opts.isoDir) }) + (opts.isoDirMissing ? '' : dirLink(opts.isoDir))}
              ${hint(t('Upload and From a link put the file in {dir}. Packed files (.xz, .gz, .zip) are unpacked there.', { dir: opts.isoDir }))}</small></div>
          ${media === 'disk' ? `<label class="check"><input type="checkbox" name="inPlace"${inPlace ? ' checked' : ''}> ${t('Use the file as it is (no copy)')}
            ${hint(t('The file itself becomes the VM\'s disk: no copy and no extra space, but the VM changes it. Removing the VM keeps the file. Only qcow2 and raw files. Without this, MajaOS makes a qcow2 copy and leaves the file untouched.'))}</label>` : ''}
          ${(() => { const v = { name: keep ? keep.name : '', vcpus: k.vcpus, memory: k.memoryGb * 1073741824, diskGb: media === 'disk' ? undefined : (k.diskGb || 32),
            autostart: false, delay: 0, description: keep ? keep.description : '', webui: keep && keep.webui != null ? keep.webui : k.webui || '' }; return vmNameField(v) + vmSizeFields(v, opts) + `
          <label class="fld"><span>${t('Network')}</span><select class="field" name="network">${vmNetOptions(opts, keep && keep.network || opts.network)}</select>
            <small>${t(VM_NET_HELP)}</small></label>` + vmDescAutoFields(v); })()}
          <details class="adv"><summary>${t('Advanced')}</summary><div class="form" style="margin-top:10px">
            <div class="fld-row">
              <label class="fld"><span>${t('Firmware')}${media === 'disk' ? ' ' + hint(t('Automatic looks at the disk: UEFI when it has an EFI partition, otherwise BIOS.')) : ''}</span>${sel('firmware',
                [...(media === 'disk' ? [['auto', t('Automatic (from the disk)')]] : []), ['uefi', 'UEFI'], ['bios', t('BIOS (older systems)')]], media === 'disk' ? 'auto' : 'uefi')}</label>
              <label class="fld"><span>${t('Disk bus')}</span>${sel('bus', [['virtio', t('VirtIO (fastest)')], ['sata', t('SATA (works everywhere)')]], fam.bus)}</label>
              <label class="fld"><span>${t('Network card')}</span>${sel('nic', [['virtio', t('VirtIO (fastest)')], ['e1000e', t('Intel e1000e (works everywhere)')], ['rtl8139', t('Realtek RTL8139 (very old systems)')]], fam.nic)}</label>
            </div>
            <label class="check"><input type="checkbox" name="tpm"${k.tpm ? ' checked' : ''}> ${t('TPM 2.0 (needed for Windows 11)')}</label>
            <p class="muted small">${t('VirtIO is the fastest, but Windows and some other installers need extra drivers for it. SATA and Intel work right away.')}</p>
          </div></details>
          <p class="muted small">${t('The VM starts right after it is created. Change network cards, disks and devices afterwards in Edit.')}</p>
          <p class="form-error" role="alert"></p>
          <div class="btn-row"><button class="btn primary" type="submit"${blocked || srcJob ? ' disabled' : ''}>${t('Create')}</button><button class="btn" type="button" data-close>${t('Cancel')}</button></div>
        </form>`;
      wireAutostart($('#vmForm'));
      wireWebui($('#vmForm'));
      paintJob();
    };
    // The upload or download that is running: a bar under the buttons, with Stop. Drawn again after every draw().
    const paintJob = () => {
      const box = $('[data-src-job]'); if (!box) return;
      if (!srcJob) { box.innerHTML = ''; return; }
      const j = srcJob;
      box.innerHTML = `<div class="deb-job" role="status"><p class="small"><b>${esc(j.label)}</b>${j.percent != null ? ` <span class="muted">${j.percent}%</span>` : ''}
          ${j.detail ? ` · <span class="muted">${esc(j.detail)}</span>` : ''}</p>
        <div class="bar${j.percent == null ? ' busy' : ''}"><span style="width:${j.percent == null ? '' : j.percent + '%'}"></span></div>
        <button class="btn sm" type="button" data-src-stop>${t('Stop')}</button></div>`;
    };
    draw();
    const body = $('#winBody');
    const keepOf = (f) => ({ name: f.elements.name.value, description: f.elements.description.value, source: f.elements.source && f.elements.source.value, network: f.elements.network.value,
      webui: f.elements.webui ? f.elements.webui.value : null });
    const redraw = (source) => { const f = $('#vmForm'); if (!f) return; const keep = keepOf(f); if (source !== undefined) keep.source = source; inPlace = !!(f.elements.inPlace && f.elements.inPlace.checked); draw(keep); };
    const sizeText = (done, total) => total ? t('{done} of {total}', { done: bytes(done), total: bytes(total) }) : bytes(done);
    // After an upload or download: read the folder again and choose the new file.
    const arrived = async (name) => {
      srcJob = null; pick = null;
      try { opts = await vmOptions(); } catch (e) { toast(e.message, true); }
      if (!$('#vmForm')) return;
      if (/\.iso$/i.test(name) !== (media === 'iso')) media = /\.iso$/i.test(name) ? 'iso' : 'disk';
      redraw(name);
      toast(t('Ready: {name}', { name }));
    };
    // Follow a job on the server (downloading and/or unpacking) until it is done.
    const followJob = async (id) => {
      let j;
      try { j = await api.get('/api/vm-media/jobs/' + id); }
      catch (e) { srcJob = null; if ($('#vmForm')) { redraw(); toast(e.message, true); } return; }
      if (!$('#vmForm')) return;
      if (j.running) {
        srcJob = { id, label: j.phase === 'unpack' ? t('Unpacking {name}…', { name: j.name }) : t('Downloading {name}…', { name: j.name || t('the file') }),
          percent: j.percent, detail: sizeText(j.bytes, j.total) };
        paintJob(); setTimeout(() => followJob(id), 1000); return;
      }
      if (j.state === 'done') return arrived(j.name);
      srcJob = null; redraw();
      if (j.state === 'failed') toast(tr(j.error) || t('Failed.'), true);
    };
    const startUpload = async (file) => {
      const ctl = new AbortController();
      srcJob = { label: t('Uploading {name}…', { name: file.name }), percent: 0, detail: sizeText(0, file.size), abort: ctl }; redraw();
      try {
        const r = await api.upload('/api/vm-media/upload?name=' + encodeURIComponent(file.name), file, { signal: ctl.signal, onProgress: (sent, total) => {
          if (!srcJob || srcJob.abort !== ctl) return;
          srcJob.percent = total ? Math.min(99, Math.floor(sent / total * 100)) : null; srcJob.detail = sizeText(sent, total); paintJob();
        } });
        if (r.job) { srcJob = { id: r.job.id, label: t('Unpacking {name}…', { name: r.job.name }), percent: null }; paintJob(); followJob(r.job.id); }
        else arrived(r.name);
      } catch (ex) { srcJob = null; redraw(); if (ex.status !== 499) toast(ex.message, true); }
    };
    // Browse the pools for a disk file or ISO (only the kind the form needs).
    const browseTo = async (dir) => {
      const box = $('[data-src-browser]'); if (!box) return;
      box.hidden = false; box.innerHTML = `<p class="muted small">${t('Loading…')}</p>`;
      let d;
      try { d = await api.get('/api/vm-media/browse' + (dir ? '?path=' + encodeURIComponent(dir) : '')); }
      catch (e) { box.innerHTML = `<p class="small temp-bad">${esc(e.message)}</p><button class="btn sm" type="button" data-browse-close>${t('Close')}</button>`; return; }
      const files = d.files.filter((f) => f.kind === media);
      const row = (attr, icon, label, extra = '') => `<li><button type="button" ${attr}><span class="vm-browse-icon" aria-hidden="true">${icon}</span><span>${esc(label)}</span>${extra}</button></li>`;
      box.innerHTML = `<div class="vm-browse-head"><b>${esc(d.path || t('Pools'))}</b><button class="btn sm" type="button" data-browse-close>${t('Close')}</button></div>
        <ul>${d.path ? row(`data-browse-dir="${esc(d.parent || '')}"`, '↑', d.parent ? t('Up one folder') : t('Pools')) : ''}
          ${(d.path ? d.dirs.map((n) => row(`data-browse-dir="${esc(d.path + '/' + n)}"`, fileGlyph('dir'), n)) : d.roots.map((r) => row(`data-browse-dir="${esc(r.path)}"`, fileGlyph('dir'), r.name, ` <span class="muted small">${esc(r.path)}</span>`))).join('')}
          ${files.map((f) => row(`data-browse-file="${esc(f.path)}" data-size="${f.size}"`, fileGlyph('file', f.name), f.name, ` <span class="muted small">${bytes(f.size)}</span>`)).join('')}</ul>
        ${d.path && !files.length && !d.dirs.length ? `<p class="muted small">${t(media === 'iso' ? 'No ISO files in this folder.' : 'No disk files in this folder.')}</p>` : ''}
        ${!d.path && !d.roots.length ? `<p class="muted small">${t('There are no pools yet.')}</p>` : ''}`;
    };
    body.addEventListener('change', (e) => {
      if (e.target.matches('[data-src-file]')) { const f = e.target.files[0]; e.target.value = ''; if (f) startUpload(f); return; }
      if (e.target.name === 'inPlace') { inPlace = e.target.checked; return; }
      if (e.target.name !== 'os') return;
      const keep = keepOf($('#vmForm'));
      // The web interface follows the system as long as it is still the previous system's suggestion.
      if ((keep.webui || '') === (vmOs(osId).webui || '')) keep.webui = null;
      osId = e.target.value; media = vmOs(osId).media || 'iso'; draw(keep);
      $('#vmForm').elements.os.focus();
    });
    body.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('[data-src-url]')) { e.preventDefault(); $('[data-src-get]').click(); }
    });
    body.addEventListener('click', async (e) => {
      const linkForm = $('[data-src-linkform]');
      if (e.target.closest('[data-src-upload]')) return $('[data-src-file]').click();
      if (e.target.closest('[data-src-link]')) { linkForm.hidden = false; $('[data-src-url]').focus(); return; }
      if (e.target.closest('[data-src-linkcancel]')) { linkForm.hidden = true; return; }
      if (e.target.closest('[data-src-get]')) {
        const url = $('[data-src-url]').value.trim();
        if (!url) { $('[data-src-url]').focus(); return; }
        try {
          const j = await api.post('/api/vm-media/download', { url });
          srcJob = { id: j.id, label: t('Downloading {name}…', { name: j.name || t('the file') }), percent: null }; redraw(); followJob(j.id);
        } catch (ex) { toast(ex.message, true); }
        return;
      }
      if (e.target.closest('[data-src-stop]')) {
        if (!srcJob) return;
        if (srcJob.abort) srcJob.abort.abort();
        else if (srcJob.id) await api.del('/api/vm-media/jobs/' + srcJob.id).catch(() => {});
        srcJob = null; redraw(); return;
      }
      if (e.target.closest('[data-src-browse]')) return browseTo('');
      if (e.target.closest('[data-browse-close]')) { $('[data-src-browser]').hidden = true; return; }
      const dir = e.target.closest('[data-browse-dir]');
      if (dir) return browseTo(dir.dataset.browseDir);
      const file = e.target.closest('[data-browse-file]');
      if (file) {
        const p = file.dataset.browseFile;
        pick = { path: p, name: p.split('/').pop(), size: Number(file.dataset.size) || 0, kind: media };
        return redraw();
      }
      if (e.target.closest('[data-src-clear]')) { pick = null; return redraw(); }
      const b = e.target.closest('[data-media]'); if (!b || b.dataset.media === media) return;
      const keep = keepOf($('#vmForm'));
      media = b.dataset.media; draw(keep);
    });
    body.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target, btn = $('[type=submit]', form), err = $('.form-error', form);
      err.textContent = ''; btn.disabled = true; btn.textContent = t('Creating…');
      try {
        const r = await api.post('/api/vms', readForm(form));
        srcJob = null;
        toast(t('Created and started: {name}', { name: r.name }) + (r.firmwareDetected === 'bios' ? '. ' + t('The disk has no EFI partition, so the VM starts with BIOS.') : ''));
        await loadVms().catch(() => {});
        vmEditWindow(r.name, 'screen'); // straight to the console to do the installation
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = t('Create'); }
    });
  }

  /* --- app store (popup at #store): Discover is laid out like the Mac App Store */
  const STORE_PAGE = 48;
  let storeLoading = null;
  function applyStore(c) {
    S.store = c;
    const cats = [{ id: 'featured', name: t('Discover') }, { id: 'all', name: t('All apps') }]
      .concat(c.categories.map((k) => ({ id: k.id, name: t(k.name) })));
    if (!cats.some((k) => k.id === S.storeCat)) S.storeCat = 'featured';
    $('#storeCats').innerHTML = cats.map((k) =>
      `<button type="button" role="tab" aria-selected="${k.id === S.storeCat ? 'true' : 'false'}" data-store-cat="${esc(k.id)}">${esc(k.name)}</button>`).join('');
    renderStore();
  }
  function loadStore(refresh) {
    if (S.store && !refresh) { applyStore(S.store); return Promise.resolve(); }
    if (storeLoading) return storeLoading;
    $('#storeMore').hidden = true;
    $('#storeGrid').innerHTML = `<p class="empty">${t(refresh ? 'Refreshing the catalogue…' : 'Loading the catalogue…')}</p>`;
    storeLoading = api.get('/api/store' + (refresh ? '?refresh=1' : ''))
      .then((c) => { applyStore(c); })
      .catch((e) => {
        $('#storeGrid').innerHTML = `<div class="empty"><p>${esc(e.message)}</p>
          <button class="btn sm" type="button" data-store-retry style="margin-top:12px">${t('Try again')}</button></div>`;
      })
      .finally(() => { storeLoading = null; });
    return storeLoading;
  }
  function ensureStoreCatalog() {
    if (S.store) return Promise.resolve();
    if (storeLoading) return storeLoading;
    storeLoading = api.get('/api/store').then((c) => { S.store = c; }).catch(() => {}).finally(() => { storeLoading = null; });
    return storeLoading;
  }

  function storeIconHtml(a) {
    const letter = esc(prettyName(a.name).charAt(0).toUpperCase());
    if (a.icon) return `<span class="app-icon store-icon" data-letter="${letter}" data-color="${colorFor(a.name)}"><img src="${esc(a.icon)}" alt="" loading="lazy"></span>`;
    return `<span class="app-icon store-icon" style="background:${colorFor(a.name)}">${letter}</span>`;
  }

  function storeResults() {
    const c = S.store; const q = S.storeQuery.trim().toLowerCase(); const cat = S.storeCat;
    // A search looks through the whole catalogue. A category only narrows the list when the search box is empty.
    let list = c.apps.filter((a) => (q || cat === 'all' ? true : cat === 'featured' ? a.featured : a.categories.includes(cat)));
    if (!q) return list.sort((a, b) => (b.featured - a.featured) || (b.popularity - a.popularity) || a.name.localeCompare(b.name));
    const score = (a) => {
      const n = a.name.toLowerCase(), p = prettyName(a.name).toLowerCase();
      if (n === q || p === q) return 0;
      if (n.startsWith(q) || p.startsWith(q)) return 1;
      if (n.includes(q) || p.includes(q)) return 2;
      return 9;
    };
    return list.map((a) => [score(a), a]).filter(([s]) => s < 9)
      .sort((x, y) => (x[0] - y[0]) || (y[1].featured - x[1].featured) || (y[1].popularity - x[1].popularity)).map(([, a]) => a);
  }

  const storeRank = (a, b) => (b.featured - a.featured) || (b.popularity - a.popularity) || a.name.localeCompare(b.name);
  function storeGet(a) {
    return `<span class="store-get${a.installed ? ' is-in' : ''}">${esc(a.installed ? t('Installed') : t('Get'))}</span>`;
  }
  function storeSub(a) {
    return [a.maintainer, a.official ? t('official') : null, a.beta ? 'Beta' : null].filter(Boolean).join(' · ');
  }
  function storeTile(a) {
    return `<button class="store-tile" type="button" data-store="${esc(a.id)}"${a.installed ? ' data-installed="1"' : ''}>
      ${storeIconHtml(a)}<span class="store-tile-text"><span class="store-tile-name">${esc(prettyName(a.name))}</span>
      <span class="store-by">${esc(storeSub(a))}</span></span></button>`;
  }
  function storeRow(a, rank) {
    return `<button class="store-row${rank ? ' has-rank' : ''}" type="button" data-store="${esc(a.id)}">
      ${rank ? `<span class="store-rank">${rank}</span>` : ''}
      ${storeIconHtml(a)}
      <span class="store-row-text">
        <span class="store-name">${esc(prettyName(a.name))}</span>
        <span class="store-by">${esc(storeSub(a))}</span>
        <span class="store-sum">${esc(tr(a.summary))}</span>
      </span>
      ${storeGet(a)}</button>`;
  }
  function storeShelf(title, apps, catId) {
    return `<section class="store-shelf"><header><h3>${esc(title)}</h3>
      <button class="linkish" type="button" data-store-cat="${esc(catId)}">${t('See all')}</button></header>
      <div class="store-rail">${apps.map(storeTile).join('')}</div></section>`;
  }
  function storeHero(a) {
    return `<button class="store-hero" type="button" data-store="${esc(a.id)}" style="--hero:${colorFor(a.name)}">
      <span class="store-kicker">${t('Featured')}</span>
      ${storeIconHtml(a)}
      <span class="store-hero-name">${esc(prettyName(a.name))}</span>
      <span class="store-hero-sum">${esc(tr(a.summary))}</span>
      ${storeGet(a)}</button>`;
  }
  function storeCharts(apps) {
    const mid = Math.ceil(apps.length / 2);
    const col = (list, start) => `<div class="store-list">${list.map((a, i) => storeRow(a, start + i)).join('')}</div>`;
    return `<div class="store-charts">${col(apps.slice(0, mid), 1)}${mid < apps.length ? col(apps.slice(mid), mid + 1) : ''}</div>`;
  }
  function storeHome(c) {
    const featured = c.apps.filter((a) => a.featured).sort(storeRank);
    const lead = featured[0];
    const pair = featured.slice(1, 3);
    const top = c.apps.slice().sort((a, b) => (b.popularity - a.popularity) || a.name.localeCompare(b.name)).slice(0, 8);
    const shelves = c.categories.map((cat) => {
      const apps = c.apps.filter((a) => a.categories.includes(cat.id)).sort(storeRank).slice(0, 18);
      return apps.length ? storeShelf(t(cat.name), apps, cat.id) : '';
    }).join('');
    return (lead ? `<div class="store-feature">${storeHero(lead)}${pair.length ? `<div class="store-feature-pair">${pair.map(storeHero).join('')}</div>` : ''}</div>` : '')
      + (top.length ? `<section class="store-shelf"><header><h3>${t('Top charts')}</h3>
          <button class="linkish" type="button" data-store-cat="all">${t('See all')}</button></header>
          ${storeCharts(top)}</section>` : '')
      + shelves;
  }
  function syncStoreCats() {
    const bar = $('#storeCats');
    const side = bar.closest('.store-side') || bar;
    $$('[data-store-cat]', bar).forEach((b) => b.setAttribute('aria-selected', b.dataset.storeCat === S.storeCat ? 'true' : 'false'));
    const on = $('[aria-selected="true"]', bar);
    if (!on) return;
    const horizontal = getComputedStyle(bar).flexDirection === 'row';
    if (horizontal) {
      if (on.offsetLeft < side.scrollLeft || on.offsetLeft + on.offsetWidth > side.scrollLeft + side.clientWidth)
        side.scrollLeft = Math.max(0, on.offsetLeft - 12);
    } else if (on.offsetTop < side.scrollTop || on.offsetTop + on.offsetHeight > side.scrollTop + side.clientHeight) {
      side.scrollTop = Math.max(0, on.offsetTop - 12);
    }
  }
  function renderStore() {
    const c = S.store; if (!c || $('#storePage').hidden) return;
    const when = new Date(c.updated).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
    $('#storeCount').textContent = t('{n} apps', { n: nf0.format(c.count) });
    $('#storeSource').innerHTML = `${t('Catalogue from {source}, updated on {when}. The templates come from their own maintainers.', { source: esc(tr(c.source)), when: esc(when) })}
      ${c.error ? `<span class="temp-warn">${t('Refreshing failed ({error}); this is the previous version.', { error: esc(tr(c.error)) })}</span>` : ''}
      <button class="linkish" type="button" data-store-refresh>${t('Refresh now')}</button>`;
    syncStoreCats();
    const q = S.storeQuery.trim();
    const more = $('#storeMore');
    if (!q && S.storeCat === 'featured') { $('#storeGrid').innerHTML = storeHome(c); more.hidden = true; return; }
    const list = storeResults();
    const shown = list.slice(0, S.storeShown);
    $('#storeGrid').innerHTML = shown.length
      ? (q ? `<div class="store-list">${shown.map((a) => storeRow(a)).join('')}</div>` : `<div class="store-mosaic">${shown.map(storeTile).join('')}</div>`)
      : `<p class="empty">${q ? t('No apps found for "{q}".', { q: esc(S.storeQuery) }) : t('No apps in this category.')}</p>`;
    more.hidden = list.length <= shown.length;
    more.textContent = t('Show more ({n} left)', { n: nf0.format(list.length - shown.length) });
  }

  $('#storeSearch').addEventListener('input', (e) => { S.storeQuery = e.target.value; S.storeShown = STORE_PAGE; renderStore(); });
  $('#storeMore').addEventListener('click', () => { S.storeShown += STORE_PAGE; renderStore(); });
  $('#storePage').addEventListener('click', (e) => {
    if (e.target.closest('[data-store-retry]')) return loadStore();
    if (e.target.closest('[data-store-refresh]')) return loadStore(true);
    const cat = e.target.closest('[data-store-cat]');
    if (cat && !e.target.closest('[data-store]')) {
      S.storeCat = cat.dataset.storeCat; S.storeShown = STORE_PAGE; renderStore();
      const main = $('.store-main'); if (main) main.scrollTop = 0; return;
    }
    const card = e.target.closest('[data-store]');
    if (card) storeWindow(card.dataset.store);
  });

  const FIELD_GROUPS = [['Port', 'Ports'], ['Path', 'Folders'], ['Device', 'Devices'], ['Variable', 'Settings'], ['Label', 'Labels']];
  function storeFieldHtml(f, d) {
    const ro = /^ro\b|^r$/.test(f.mode);
    const where = f.type === 'Port' ? t('Port in the app: {port}', { port: f.target + '/' + (f.mode || 'tcp') })
      : f.type === 'Path' ? t(ro ? 'In the app: {path} (read only)' : 'In the app: {path}', { path: f.target })
      : f.type === 'Variable' || f.type === 'Label' ? f.target : t('Device on the server');
    const attrs = `name="${esc(f.key)}"${f.required ? ' required' : ''}${f.auto ? ' data-auto="1"' : ''}${f.type === 'Port' ? ' data-port="1"' : ''}${f.type === 'Path' ? ' data-path="1"' : ''}`;
    const input = f.options
      ? `<select class="field" ${attrs}>${f.options.map((o) => `<option${o === f.value ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
      : `<input class="field" ${attrs} type="${f.type === 'Port' ? 'number' : f.mask ? 'password' : 'text'}" value="${esc(f.value)}" autocomplete="off"${f.type === 'Path' ? ' list="appFolders" spellcheck="false"' : ''}
          ${f.type === 'Port' ? 'min="1" max="65535"' : ''}${f.type === 'Path' && !f.value ? ` placeholder="${t('e.g. {path}', { path: esc(d.sharesDir) + '/media' })}"` : ''}>`;
    // A field that isn't required can be left out of the compose file (× → data-field-del, undone under the section).
    const del = f.required ? '' : `<button class="cf-del fld-del" type="button" data-field-del="${esc(f.key)}" aria-label="${esc(t('Remove {name}', { name: tr(f.name) }))}" title="${t('Leave this out')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
    return `<label class="fld" data-field="${esc(f.key)}"><span class="fld-head"><span>${esc(tr(f.name))}${f.required ? ' <em class="req">*</em>' : ''}</span>${del}</span>${input}
      <small>${esc([tr(f.description), where].filter(Boolean).join(' · '))}</small></label>`;
  }
  // Does the app get ports on the server? Not with host, no network or its own address (macvlan/ipvlan).
  function storeNetPorts(d, value) {
    const n = (d.networks || []).find((x) => x.name === value);
    return !['host', 'none', LAN_CHOICE].includes(value) && !ownNet(n);
  }
  // The address of an app in a network that has addresses: Automatic (Docker picks a free one) or Fixed (typed in).
  // Docker can't ask the router for an address (there is no DHCP for containers), so Automatic means: a free one from
  // the network's range. The placeholder shows an example in the right subnet.
  let lanInfoP = null;
  const lanInfo = () => (lanInfoP ||= api.get('/api/docker-networks/lan').catch((e) => { lanInfoP = null; throw e; }));
  const exampleIp = (subnet) => {
    const [ip, pre] = String(subnet).split('/'), o = ip.split('.');
    return Number(pre) >= 24 ? `${o[0]}.${o[1]}.${o[2]}.200` : `${o[0]}.${o[1]}.0.10`;
  };
  const majaSubnet = (nets) => ((nets || []).find((n) => (n.name === 'maja' || n.name === 'homebase') && n.subnet) || {}).subnet || '172.30.0.0/16';
  function ipFieldHtml(attr, value) {
    return `<div class="fld ip-box" data-ipbox><span>${t('IP address')}</span>
      <div class="seg" role="radiogroup" aria-label="${t('IP address')}">
        <button type="button" role="radio" aria-checked="true" data-ipmode="auto">${t('Automatic')}</button>
        <button type="button" role="radio" aria-checked="false" data-ipmode="fixed">${t('Fixed address')}</button></div>
      <input class="field" ${attr} value="${esc(value || '')}" spellcheck="false" autocomplete="off" inputmode="decimal" aria-label="${t('Fixed IP address')}">
      <small></small></div>`;
  }
  // kind: 'lan' (own address in the home network), 'maja' (the default network: an address puts the app in the maja
  // network) or 'net' (a network of its own; subnet null when MajaOS doesn't know it, e.g. a network of the compose file).
  // onFill(ip): called when MajaOS fills in the suggested address (own address in the home network, Fixed, empty field).
  async function paintIpField(box, mode, kind, subnet, onFill = null) {
    const input = $('input', box), small = $('small', box), run = String(Number(box.dataset.paint || 0) + 1);
    box.dataset.paint = run;
    $$('[data-ipmode]', box).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.ipmode === mode)));
    input.hidden = mode !== 'fixed';
    let info = null;
    if (kind === 'lan') {
      small.textContent = t('Looking for a free address…');
      try { info = await lanInfo(); } catch (e) { if (box.dataset.paint === run) small.textContent = tr(e.message); return; }
      if (box.dataset.paint !== run) return;
      if (!info.home) { small.textContent = t('MajaOS can\'t find your home network. Create a macvlan network in Settings → Docker networks.'); return; }
      subnet = info.home.subnet;
    }
    if (kind === 'maja') subnet = subnet || '172.30.0.0/16';
    input.placeholder = subnet ? t('e.g. {ip} (subnet {subnet})', { ip: info && info.suggestion ? info.suggestion : exampleIp(subnet), subnet }) : '';
    const range = info && info.range;
    if (kind === 'lan' && mode === 'fixed' && !input.value.trim() && info.suggestion) {
      input.value = info.suggestion;
      if (onFill) onFill(info.suggestion);
    }
    // Outside the addresses for apps: allowed, with a warning while typing.
    const outside = () => {
      const v = input.value.trim();
      return kind === 'lan' && mode === 'fixed' && range && /^\d{1,3}(\.\d{1,3}){3}$/.test(v) && (ipToNum(v) < ipToNum(range.from) || ipToNum(v) > ipToNum(range.to));
    };
    const normal = () => small.textContent = mode === 'fixed'
      ? kind === 'lan' ? range ? t('A free address from {from} to {to} (Settings → Docker networks). You can change it.', range)
        : t('An address in {subnet} (through {card}) that no other device uses. Reserve it in your router, so it doesn\'t give it to another device.', { subnet, card: info.home.name })
        : kind === 'maja' ? t('With an address the app joins the MajaOS network maja ({subnet}), where apps also find each other by name.', { subnet })
        : subnet ? t('An address in {subnet}.', { subnet }) : t('A fixed address only works in a network with its own subnet.')
      : kind === 'lan' ? range ? t('MajaOS gives the app a free address from {from} to {to} when it is installed.', range)
        : t('Docker gives the app a free address from {range} in your home network ({subnet}). Not from your router: Docker can\'t use its DHCP. The address can change when the app is made again.', { range: info.ipRange || subnet, subnet })
        : t('Docker picks a free address.');
    const show = () => {
      const out = outside();
      small.classList.toggle('temp-warn', out);
      if (out) small.textContent = t('{ip} is outside the addresses for apps ({from} to {to}). That works, but make sure your router doesn\'t hand it to another device.', { ip: input.value.trim(), ...range });
      else normal();
    };
    show();
    input.oninput = show;
  }
  const ipToNum = (ip) => ip.split('.').reduce((x, o) => x * 256 + Number(o), 0);
  // "Own address in my home network": an existing macvlan/ipvlan network, or LAN_CHOICE (MajaOS creates it on install).
  const LAN_CHOICE = '@lan';
  const ownNet = (n) => n && /^(macvlan|ipvlan)$/.test(n.driver);
  const netLabel = (n) => (ownNet(n) ? n.parent === 'br0'
    ? t('Own address via br0 ({name})', { name: n.name })
    : t('Own address in my home network ({name})', { name: n.name }) : [n.name, n.driver, n.subnet].filter(Boolean).join(' · '));
  function storeNetHtml(d) {
    const nets = d.networks || [];
    const opts = [['bridge', t('Default (bridge)')], ['host', t('Host (the server\'s network)')],
      [LAN_CHOICE, t('Own address in my home network')],
      ...nets.map((n) => [n.name, netLabel(n)])];
    return `<h3>${t('Network')}</h3><div class="form">
      <label class="fld"><span>${t('Network')}</span><select class="field" name="__network">${opts.map(([v, label]) =>
        `<option value="${esc(v)}"${v === d.networkDefault ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>
        <small id="storeNetHelp"></small></label>
      <div data-store-ip>${ipFieldHtml('name="__ip"', '')}</div></div>`;
  }
  function storeSections(fields, d) {
    return FIELD_GROUPS.map(([type, title]) => {
      const list = fields.filter((f) => f.type === type);
      return list.length ? `<h3>${t(title)}</h3><div class="form">${list.map((f) => storeFieldHtml(f, d)).join('')}</div>` : '';
    }).join('');
  }

  /* --- installing apps: folder for the data, and advanced (all fields or the code) */
  // A path under `from` moves to `to` (the rest of the path stays): /fast/appdata/x/config → /tank/apps/x/config.
  const rebasePath = (p, from, to) => (from && to && (p === from || String(p).startsWith(from + '/')) ? to + String(p).slice(from.length) : p);
  function dataDirHtml(d, name) {
    return `<label class="fld" data-datadir><span>${t('Data folder')} ${hint(t('Where the app keeps its settings and data. All folders below that are inside this folder move along. You can also change each folder separately.'))}</span>
      <input class="field" name="__datadir" list="appFolders" value="${esc(d.appdataDir + '/' + name)}" spellcheck="false" autocomplete="off">
      <datalist id="appFolders">${(d.folders || []).map((f) => `<option value="${esc(f)}">`).join('')}</datalist>
      </label>`;
  }
  const advToggleHtml = () => `<label class="check adv-switch"><input type="checkbox" name="__adv">
      <span><b>${t('Edit the compose file')}</b> ${hint(t('Set every option yourself: image, restart, network, and add your own ports, folders, variables, devices and labels. Or edit the compose file as code.'))}</span></label>`;

  // The Advanced switch in the title bar of the window: a fresh input each time, so old listeners go away.
  function winAdvSwitch() {
    const box = $('#winAdv'), old = $('input', box), sw = old.cloneNode(false);
    old.replaceWith(sw); box.hidden = false;
    return sw;
  }
  // A folder with the user's own files: a Path outside the app's own data and not a system path (docker.sock, /dev, …).
  const SYSTEM_PATH = /^\/$|^\/(dev|sys|proc|run|var|etc|usr|lib|lib64|boot|tmp|opt|root|bin|sbin)(\/|$)/;
  function storeUserFolder(f, d) {
    if (f.type !== 'Path' || f.auto) return false;
    const v = String(f.value || '').trim();
    if (!v) return true;
    return !SYSTEM_PATH.test(v) && !(d.appdataDir && (v === d.appdataDir || v.startsWith(d.appdataDir + '/')));
  }
  function storeInstallFormInner(d, { adv, ask, rest }) {
    // Simple (Advanced off): only what MajaOS can't choose itself, plus one line on what to do.
    // Advanced (the switch in the window's title bar): everything else too.
    const askBlock = ask.length ? `<div class="form" data-ask>${ask.map((f) => storeFieldHtml(f, d)).join('')}</div>` : '';
    const empty = ask.filter((f) => f.required && !String(f.value).trim()).length;
    return `<p class="store-todo" data-simple>${empty === 1 ? t('Fill in the field marked with * and click Install. MajaOS chooses the rest.')
        : empty ? t('Fill in the fields marked with * and click Install. MajaOS chooses the rest.')
        : ask.length ? t('Check the folders below and click Install. MajaOS chooses the rest.')
        : t('Nothing to fill in. Click Install: MajaOS chooses the folder, network and ports.')}</p>
        ${askBlock}
        <p class="muted small" data-install-note data-simple></p>
        <div class="form" data-full hidden>
        <h3>${t('General')}</h3>
        <label class="fld"><span>${t('Name')} <em class="req">*</em></span>
          <input class="field" name="__name" required maxlength="63" autocomplete="off" value="${esc(d.suggestedName)}">
          <small>${t('Lowercase letters, digits, - and _. Becomes the name of the container and of the folder {dir}/name.', { dir: esc(d.stacksDir) })}${dirLink(d.stacksDir)}</small></label>
        ${dataDirHtml(d, d.suggestedName)}
        ${advToggleHtml()}
        <div class="form" data-basic>
        ${storeNetHtml(d)}
        ${storeSections(rest, d)}
        <p class="muted small" id="storeRemoved" hidden></p>
        <div class="cf-list" id="storeExtra"></div>
        <div class="btn-row"><button class="btn sm" type="button" data-xport-add>+ ${t('Port')}</button></div>
        ${adv.length ? `<details class="adv" data-more open><summary>${t('More settings ({n})', { n: adv.length })}</summary>${storeSections(adv, d)}</details>` : ''}
        </div>
        <div data-advanced hidden></div>
        <p class="muted small">${t('Image: {image}. MajaOS turns it into a compose file that you can later open in Dockge too.', { image: esc(d.image) })}</p>
        </div>`;
  }

  // The full container form (like in an app's settings) or the code. The draft goes back and forth
  // through the server (/api/apps/draft), so fields and code are always the same file and nothing gets lost.
  async function advancedEditor(box, name, start) {
    box.innerHTML = `<p class="muted">${t('Loading…')}</p>`;
    const r = await api.post('/api/apps/draft', { name, ...start });
    let text = r.text, form = r.form, mode = form ? 'fields' : 'code';
    box.innerHTML = `
      <div class="adv-bar"><div class="seg" role="radiogroup" aria-label="${t('View')}">
        <button type="button" role="radio" aria-checked="${mode === 'fields'}" data-advmode="fields"${form ? '' : ' disabled'}>${t('Fields')}</button>
        <button type="button" role="radio" aria-checked="${mode === 'code'}" data-advmode="code">${t('Code')}</button></div>
        <span class="muted small" data-adv-note></span></div>
      <div data-adv-fields></div>
      <div data-adv-code hidden><textarea class="field code" rows="22" spellcheck="false" aria-label="${t('Compose file')}"></textarea>
        <small class="muted">${t('Exactly this file is installed. Docker Compose checks it first.')}</small></div>
      <p class="form-error" data-adv-err role="alert"></p>`;
    const area = $('textarea', box), err = $('[data-adv-err]', box);
    const mountFields = () => {
      // A new element: composeFormMount attaches its listeners to the element itself.
      const old = $('[data-adv-fields]', box), el = old.cloneNode(false);
      old.replaceWith(el);
      if (form) composeFormMount(el, form, r.dockerNetworks || []);
    };
    const show = () => {
      $('[data-adv-fields]', box).hidden = mode !== 'fields'; $('[data-adv-code]', box).hidden = mode !== 'code';
      $$('[data-advmode]', box).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.advmode === mode)));
      $('[data-adv-note]', box).textContent = form ? '' : t('This file doesn\'t fit the form ({error}); you can still edit it as code.', { error: tr(r.formError || '') });
      box.dispatchEvent(new CustomEvent('advmode', { bubbles: true, detail: mode }));
    };
    area.value = text; mountFields(); show();
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-advmode]'); if (!b || b.dataset.advmode === mode || b.disabled) return;
      err.textContent = '';
      try {
        if (b.dataset.advmode === 'code') {
          const problem = composeFormCheck(form); if (problem) { err.textContent = problem; return; }
          text = (await api.post('/api/apps/draft', { name, text, form })).text; area.value = text; mode = 'code';
        } else {
          const x = await api.post('/api/apps/draft', { name, text: area.value });
          if (!x.form) { err.textContent = t('This code doesn\'t fit the form ({error}). Stay in the code, or change it.', { error: tr(x.formError || '') }); return; }
          text = x.text; form = x.form; mountFields(); mode = 'fields';
        }
        show();
      } catch (ex) { err.textContent = ex.message; }
    });
    return {
      mode: () => mode,
      // Move the data folder in the fields (in the code you change it yourself).
      rebase(from, to) {
        if (!form) return;
        form.volumes.forEach((v, i) => {
          if (v.locked) return;
          const h = rebasePath(v.host, from, to);
          if (h !== v.host) { v.host = h; const inp = $(`[data-cf="volumes:${i}:host"]`, box); if (inp) inp.value = h; }
        });
      },
      // The file to install.
      async finalText() {
        if (mode === 'code') return area.value;
        const problem = composeFormCheck(form); if (problem) throw new Error(problem);
        return (await api.post('/api/apps/draft', { name, text, form })).text;
      },
    };
  }

  // An app's description (plain text with some Markdown from the catalogue) with structure: bullets (•, -item) become
  // lists, a short line on its own ("Features:", "Note") becomes a heading. Returns the first paragraph as a summary and
  // the rest, so the window can fold the long part away.
  function storeOverview(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.trim()
      .replace(/^[•·▪◦–—]\s*/, '- ').replace(/^-(?=[A-Za-z0-9])/, '- '));
    const paras = lines.join('\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p, i, all) => {
      const one = !p.includes('\n'), plain = p.replace(/^\*\*(.*)\*\*$/, '$1');
      const heading = one && !/^(-|#|\d+[.)]\s)/.test(p) && !/https?:/.test(p) && i < all.length - 1
        && (/^[^.!?]{2,48}:$/.test(plain) || (plain.length <= 40 && !/[.!?,;)]$/.test(plain)));
      if (heading) return '# ' + plain.replace(/:$/, '');
      // "Features:" followed directly by its list (no empty line): heading + list.
      const m = p.match(/^([^\n.!?]{2,48}):\n(- [\s\S]*)$/);
      return m ? '# ' + m[1].replace(/^\*\*|\*\*$/g, '') + '\n\n' + m[2] : p;
    }).reduce((out, p) => {
      // List items with empty lines between them: one list.
      const isList = (x) => x.split('\n').every((l) => /^- /.test(l));
      if (out.length && isList(p) && isList(out[out.length - 1])) out[out.length - 1] += '\n' + p; else out.push(p);
      return out;
    }, []);
    const at = paras.findIndex((p) => !/^(#|- |\d+[.)]\s)/.test(p));
    if (at < 0) return { summary: '', more: mdToHtml(paras.join('\n\n')) };
    const rest = paras.filter((_, i) => i !== at);
    // Short descriptions stay whole; folding away two lines helps nobody.
    if (paras.join(' ').length <= 420) return { summary: mdToHtml(paras.join('\n\n')), more: '' };
    // A long first paragraph: the first sentences as the summary, the rest of it goes on top of the folded part.
    let first = paras[at];
    if (first.length > 300 && !first.includes('\n')) {
      const parts = first.split(/(?<=[.!?])\s+(?=[A-Z])/);
      let head = parts.shift();
      while (parts.length && head.length + parts[0].length < 220) head += ' ' + parts.shift();
      if (parts.length) { first = head; rest.splice(at, 0, parts.join(' ')); }
    }
    return { summary: mdToHtml(first), more: rest.length ? mdToHtml(rest.join('\n\n')) : '' };
  }

  async function storeWindow(id) {
    openWindow(t('App'), `<p class="lead">${t('Loading…')}</p>`);
    let d;
    try { d = await api.get('/api/store/apps/' + encodeURIComponent(id)); }
    catch (e) { $('#winBody').innerHTML = `<p class="lead">${t('The app could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    $('#winTitle').textContent = prettyName(d.name);
    // Always show required fields without a value, even if the template calls them "advanced".
    const basic = d.fields.filter((f) => !f.advanced || (f.required && !f.value));
    const adv = d.fields.filter((f) => !basic.includes(f));
    // Simple by default, like an app store: only ask for what has no default (a folder or a password the app can't guess),
    // and always the folders with your own files (films, series, photos, downloads): only you know where those are.
    // Name, data folder, network, ports and the other fields wait under Advanced.
    const needed = basic.filter((f) => (f.required && !String(f.value).trim() && f.type !== 'Device') || storeUserFolder(f, d));
    const rest = basic.filter((f) => !needed.includes(f));
    const links = [d.project && `<a href="${esc(d.project)}" target="_blank" rel="noopener">${t('Website')}</a>`,
      d.support && `<a href="${esc(d.support)}" target="_blank" rel="noopener">${t('Support')}</a>`].filter(Boolean).join(' · ');
    const body = $('#winBody'), about = storeOverview(String(d.overview || '').split(/\n{2,}/).map(tr).join('\n\n'));
    body.innerHTML = `
      <div class="store-head">${storeIconHtml(d)}
        <div><p class="store-by">${esc([d.maintainer, d.official ? t('official') : null].filter(Boolean).join(' · '))}</p>
          ${links ? `<p class="small">${links}</p>` : ''}</div>
      </div>
      ${about.summary ? `<div class="md store-summary">${about.summary}</div>` : ''}
      ${about.more ? `<details class="store-about"><summary>${t('More about this app')}</summary><div class="md">${about.more}</div></details>` : ''}
      ${d.installed ? `<p class="lead temp-ok">${t('This app is already on your server. You can install it again under another name.')}</p>` : ''}
      ${d.requires || d.warnings.length ? `<section class="store-notes"><h3>${t('Before you install')}</h3>
        ${d.requires ? `<p><b>${t('Requires:')}</b> ${esc(tr(d.requires))}</p>` : ''}
        ${d.warnings.length ? `<ul>${d.warnings.map((w) => `<li>${esc(tr(w))}</li>`).join('')}</ul>` : ''}</section>` : ''}
      ${d.appdataMissing ? `<p class="lead temp-bad">${t('There is no folder for app data yet ({dir}). Create a pool in Storage first, or choose a folder in Settings → Storage.', { dir: esc(d.appdataDir) }) + ` <a href="#settings/storage">${t('Open Settings → Storage')}</a>`}</p>` : ''}
      <form class="form" id="storeForm" novalidate>
        ${storeInstallFormInner(d, { adv, ask: needed, rest })}
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit"${d.appdataMissing ? ' disabled' : ''}>${t('Install')}</button>
          <button class="btn" type="button" data-close>${t('Cancel')}</button></div>
      </form>
      ${jobHtml()}`;
    const form = $('#storeForm', body);
    const syncNet = () => {
      const v = form.elements.__network.value, n = (d.networks || []).find((x) => x.name === v), ports = storeNetPorts(d, v);
      // A fixed address: in a network with its own subnet, or on the default network (then the app joins the shared maja network).
      const lan = v === LAN_CHOICE || ownNet(n);
      const ipOk = v === 'bridge' || lan || !!(n && n.subnet);
      $('[data-store-ip]', form).hidden = !ipOk;
      // An own address in the home network: a fixed address MajaOS suggests (you can change it), unless you chose yourself.
      if (!ipChosen) {
        if (lan) ipMode = 'fixed';
        else if (ipMode === 'fixed') { ipMode = 'auto'; form.elements.__ip.value = ''; }
      }
      if (!ipOk) { form.elements.__ip.value = ''; ipMode = 'auto'; }
      else paintIpField($('[data-ipbox]', form), ipMode, lan ? 'lan' : v === 'bridge' ? 'maja' : 'net', lan ? null : n && n.subnet ? n.subnet : majaSubnet(d.networks));
      $('#storeNetHelp', form).textContent = switched && v === 'bridge' ? t('You added an extra port, so the app now uses the default network (bridge): only there Docker can publish extra ports.')
        : v === 'host' ? t('The app uses the server\'s own address and listens on its own ports, so it has no address of its own. For that, choose Own address in my home network. If you change a port below, MajaOS sets the app\'s own port setting (when the template has one) and the WebUI follows.')
        : v === LAN_CHOICE ? t('The app gets its own address in your home network, like a separate device, and is reachable there on its own ports. MajaOS sets up the network the first time, with a link so the server and its other apps can reach it too (Settings → Docker networks).')
        : !ports ? t('The app gets its own address in your home network and is reachable there on the app\'s own ports. If you change a port below, MajaOS sets the app\'s own port setting (when the template has one).')
        : n ? t('Apps in the same network find each other by name.') : t('Create new networks in Settings → Docker networks.');
    };
    let switched = false, ipMode = 'auto', ipChosen = false;
    lanInfoP = null; // a fresh suggestion for every install
    form.elements.__network.addEventListener('change', () => { switched = false; syncNet(); });
    form.elements.__ip.addEventListener('input', () => { ipChosen = true; });
    form.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ipmode]'); if (!b) return;
      ipMode = b.dataset.ipmode; ipChosen = true;
      if (ipMode === 'auto') { form.elements.__ip.value = ''; form.dispatchEvent(new Event('input', { bubbles: true })); }
      syncNet();
      if (ipMode === 'fixed') form.elements.__ip.focus();
    });
    // Extra ports can only be published by Docker on a network with ports: then switch to the default network.
    // Changing a template port doesn't switch: with host or an own address it becomes the app's own port (see buildCompose).
    const needPorts = () => {
      if (storeNetPorts(d, form.elements.__network.value)) return;
      form.elements.__network.value = 'bridge'; switched = true; syncNet();
    };
    syncNet();
    // Template fields the user left out: hidden and disabled (so they aren't sent), listed with a way back.
    const removed = new Set();
    const drawRemoved = () => {
      const box = $('#storeRemoved', form);
      box.hidden = !removed.size;
      box.innerHTML = removed.size ? t('Left out:') + ' ' + [...removed].map((k) => {
        const f = d.fields.find((x) => x.key === k);
        return `<button class="linkish" type="button" data-field-back="${esc(k)}" title="${t('Put it back')}">${esc(tr(f ? f.name : k))} ↺</button>`;
      }).join(', ') : '';
    };
    const setRemoved = (key, gone) => {
      $$(`[data-field="${CSS.escape(key)}"]`, form).forEach((fld) => {
        fld.hidden = gone;
        $$('input, select', fld).forEach((x) => { x.disabled = gone; });
      });
      if (gone) removed.add(key); else removed.delete(key);
      drawRemoved();
      form.dispatchEvent(new Event('input', { bubbles: true }));
    };
    form.addEventListener('click', (e) => {
      const del = e.target.closest('[data-field-del]');
      if (del) { e.preventDefault(); setRemoved(del.dataset.fieldDel, true); return; }
      const back = e.target.closest('[data-field-back]');
      if (back) { setRemoved(back.dataset.fieldBack, false); const x = $(`[data-field="${CSS.escape(back.dataset.fieldBack)}"] .field`, form); if (x) x.focus(); }
    });
    // Extra ports that aren't in the template.
    const extra = [];
    const drawExtra = (focus) => {
      $('#storeExtra', form).innerHTML = extra.length ? `<h3>${t('Extra ports')}</h3>` + extra.map((p, i) => `<div class="cf-row cf-pair">
          <input class="field" data-xport="${i}:host" value="${esc(p.host)}" inputmode="numeric" placeholder="${t('on the server')}" aria-label="${t('Port on the server')}"><span class="cf-sep">→</span>
          <input class="field" data-xport="${i}:container" value="${esc(p.container)}" inputmode="numeric" placeholder="${t('in the app')}" aria-label="${t('Port in the app')}">
          <select class="field cf-small" data-xport="${i}:protocol" aria-label="Protocol"><option${p.protocol !== 'udp' ? ' selected' : ''}>tcp</option><option${p.protocol === 'udp' ? ' selected' : ''}>udp</option></select>
          <button class="cf-del" type="button" data-xport-del="${i}" aria-label="${t('Remove')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`).join('') : '';
      if (focus) { const x = $(`[data-xport="${focus}:host"]`, form); if (x) x.focus(); }
    };
    form.addEventListener('click', (e) => {
      if (e.target.closest('[data-xport-add]')) { needPorts(); extra.push({ host: '', container: '', protocol: 'tcp' }); drawExtra(extra.length - 1); return; }
      const del = e.target.closest('[data-xport-del]'); if (del) { extra.splice(Number(del.dataset.xportDel), 1); drawExtra(); }
    });
    form.addEventListener('input', (e) => { if (!e.target.dataset.xport) return; const [i, k] = e.target.dataset.xport.split(':'); extra[i][k] = e.target.value; });
    form.addEventListener('change', (e) => { if (e.target.dataset.xport) e.target.dispatchEvent(new Event('input', { bubbles: true })); });
    // The data folder follows the name (as long as you didn't choose it yourself), and all folders below follow the data folder.
    let lastName = d.suggestedName, curDir = form.elements.__datadir.value.trim(), editor = null;
    const sw = winAdvSwitch();
    function setFull(on) {
      sw.checked = on; sw.setAttribute('aria-checked', String(on));
      $('[data-full]', form).hidden = !on;
      $$('[data-simple]', form).forEach((el) => { el.hidden = on; });
      if (!on) drawNote();
    }
    // Back from the compose editor to the fields: what was changed there is lost.
    async function leaveEditor() {
      if (!(await ask(t('Back to the simple fields? What you changed in the compose file will be lost.'), t('Back')))) return false;
      const box = $('[data-advanced]', form);
      editor = null; box.hidden = true; box.innerHTML = ''; form.elements.__adv.checked = false;
      $('[data-basic]', form).hidden = false; form.elements.__name.readOnly = false; $('[data-datadir]', form).hidden = false;
      return true;
    }
    const moveData = (to) => {
      if (!to.startsWith('/') || to === curDir) return;
      $$('[data-path]', form).forEach((el) => { el.value = rebasePath(el.value, curDir, to); });
      if (editor) editor.rebase(curDir, to);
      curDir = to;
    };
    form.elements.__name.addEventListener('input', (e) => {
      const n = e.target.value.trim();
      if (form.elements.__datadir.value.trim() === d.appdataDir + '/' + lastName && n) { form.elements.__datadir.value = d.appdataDir + '/' + n; moveData(d.appdataDir + '/' + n); }
      lastName = n;
    });
    form.elements.__datadir.addEventListener('input', (e) => moveData(e.target.value.trim().replace(/(.)\/+$/, '$1')));
    // The one-line summary of where the app goes, so you can install without opening Customize.
    const note = $('[data-install-note]', form);
    const drawNote = () => {
      if (!note) return;
      const dir = form.elements.__datadir.value.trim(), v = form.elements.__network.value;
      note.textContent = v === 'host' ? t('Installs in {dir} and uses the server\'s network. Turn on Advanced to change this.', { dir })
        : t('Installs in {dir} on the network {network}. Turn on Advanced to change this.', { dir, network: form.elements.__network.selectedOptions[0].textContent });
    };
    if (note) { form.addEventListener('input', drawNote); form.elements.__network.addEventListener('change', drawNote); drawNote(); }
    // What the simple form would install now (also the starting point for Advanced).
    const basicBody = () => {
      const values = {};
      for (const el of form.elements) if (el.name && !el.name.startsWith('__') && !el.disabled) values[el.name] = el.value;
      return { name: form.elements.__name.value.trim(), values, network: form.elements.__network.value, ip: form.elements.__ip.value.trim(),
        extraPorts: extra.filter((p) => String(p.host).trim() || String(p.container).trim()), removed: [...removed] };
    };
    // The first required field that is still empty: expand, focus and message.
    const missingField = (msg) => {
      const missing = [...form.elements].find((el) => el.required && !el.disabled && !el.value.trim());
      if (!missing) return false;
      if (missing.closest('[data-full]')) setFull(true);
      const det = missing.closest('details'); if (det) det.open = true;
      $('.form-error', form).textContent = t(msg, { field: missing.closest('.fld').querySelector('span').textContent.replace('*', '').trim() });
      missing.focus(); return true;
    };
    // Advanced: the full container form or the code, starting from what you already filled in.
    form.elements.__adv.addEventListener('change', async (e) => {
      const err = $('.form-error', form); err.textContent = '';
      const on = e.target.checked, box = $('[data-advanced]', form);
      if (on && missingField('Fill in {field} first. Then you can edit the compose file.')) { e.target.checked = false; return; }
      if (!on) {
        if (!(await leaveEditor())) e.target.checked = true;
        return;
      }
      try {
        const b = basicBody();
        editor = await advancedEditor(box, b.name, { store: d.id, ...b });
        box.hidden = false; $('[data-basic]', form).hidden = true; form.elements.__name.readOnly = true;
      } catch (ex) { e.target.checked = false; box.hidden = true; err.textContent = ex.message; }
    });
    form.addEventListener('advmode', (e) => { $('[data-datadir]', form).hidden = e.detail === 'code'; });
    // Advanced off = only the fields MajaOS can't fill in; on = everything. Experts start with it on.
    setFull(experienceLevel() === 'expert');
    sw.addEventListener('change', async () => {
      if (!sw.checked && editor && !(await leaveEditor())) { sw.checked = true; return; }
      setFull(sw.checked);
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', form), btn = $('[type=submit]', form);
      err.textContent = '';
      if (editor) {
        btn.disabled = true;
        let r;
        try { r = await api.post('/api/apps/compose', { name: form.elements.__name.value.trim(), text: await editor.finalText() }); }
        catch (ex) { err.textContent = ex.message; btn.disabled = false; return; }
        form.hidden = true; $('#storeJob', body).hidden = false;
        followJob(r.job, prettyName(d.name), body, d.id);
        return;
      }
      if (missingField('Fill in {field}.')) return;
      if (ipMode === 'fixed' && !$('[data-store-ip]', form).hidden && !form.elements.__ip.value.trim()) {
        err.textContent = t('Fill in an IP address, or choose Automatic.'); form.elements.__ip.focus(); return;
      }
      const badX = extra.find((p) => (String(p.host).trim() || String(p.container).trim()) && !(/^\d{1,5}$/.test(String(p.host).trim()) && /^\d{1,5}$/.test(String(p.container).trim())));
      if (badX) { err.textContent = t('Enter two ports between 1 and 65535 for each extra port.'); return; }
      const values = {};
      for (const el of form.elements) if (el.name && !el.name.startsWith('__') && !el.disabled) values[el.name] = el.value;
      btn.disabled = true;
      let r;
      try {
        r = await api.post('/api/store/apps/' + encodeURIComponent(d.id) + '/install',
          { name: form.elements.__name.value.trim(), values, network: form.elements.__network.value, ip: form.elements.__ip.value.trim(),
            extraPorts: extra.filter((p) => String(p.host).trim() || String(p.container).trim()), removed: [...removed] });
      }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; return; }
      form.hidden = true; $('#storeJob', body).hidden = false;
      followJob(r.job, prettyName(d.name), body, d.id);
    });
  }

  /* --- own app: an image or a link to Docker Hub, GitHub or Quay */
  function customAppWindow(prefill = '') {
    openWindow(t('Add your own app'), `
      <div class="seg" role="radiogroup" aria-label="${t('Install from')}" style="margin-bottom:14px">
        <button type="button" role="radio" aria-checked="true" data-csrc="image">${t('An image')}</button>
        <button type="button" role="radio" aria-checked="false" data-csrc="compose">${t('A Docker Compose file')}</button></div>
      <div data-csrc-pane="image">
      <p class="lead">${t('Paste the name of an image or a link to its page. MajaOS reads from the registry which ports and folders the app uses and fills in the form for you.')}</p>
      <form class="inline-form" id="customImgForm">
        <input class="field" name="image" value="${esc(prefill)}" placeholder="${t('e.g. louislam/uptime-kuma or https://hub.docker.com/r/linuxserver/jellyfin')}" spellcheck="false" autocomplete="off" aria-label="${t('Image or link')}" required>
        <button class="btn primary" type="submit">${t('Fetch')}</button>
      </form>
      <p class="muted small" style="margin-top:8px">${t('Works with Docker Hub, ghcr.io, lscr.io, quay.io and other registries. Private images are not supported yet.')}</p>
      <p class="form-error" role="alert" id="customImgErr"></p>
      <div id="customForm"></div></div>
      <div data-csrc-pane="compose" hidden></div>`, (body) => {
      const imgForm = $('#customImgForm', body);
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-csrc]'); if (!b) return;
        const src = b.dataset.csrc;
        $$('[data-csrc]', body).forEach((x) => x.setAttribute('aria-checked', String(x.dataset.csrc === src)));
        $$('[data-csrc-pane]', body).forEach((x) => { x.hidden = x.dataset.csrcPane !== src; });
        const pane = $('[data-csrc-pane="compose"]', body);
        if (src === 'compose' && !pane.firstChild) composeAppForm(pane);
        if (src === 'compose') pane.querySelector('textarea').focus(); else imgForm.elements.image.focus();
      });
      imgForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('[type=submit]', imgForm), err = $('#customImgErr', body); err.textContent = '';
        btn.disabled = true; btn.textContent = t('Fetching…');
        try { customAppForm(body, await api.post('/api/apps/custom/inspect', { image: imgForm.elements.image.value })); }
        catch (ex) { err.textContent = ex.message; }
        btn.disabled = false; btn.textContent = t('Fetch');
      });
      if (prefill) imgForm.requestSubmit(); else imgForm.elements.image.focus();
    });
  }
  function customAppForm(body, d) {
    // Same shape as the compose form, so we simply reuse that form.
    const f = { image: d.image, restart: 'unless-stopped', privileged: false, network: d.networkDefault === 'bridge' ? '' : d.networkDefault, ip: '', networkOther: null,
      networks: [], projectNetworks: [], build: false, otherServices: [],
      ports: d.ports.map((p) => ({ ...p, ip: '' })), volumes: d.volumes.map((v) => ({ ...v, kind: 'bind', locked: false })),
      env: d.env.map((e) => ({ ...e })), devices: [], labels: [] };
    $('#customForm', body).innerHTML = `
      ${d.storeMatch ? `<p class="lead">${t('This app is also in the app store, with a ready-made form.')} <button class="linkish" type="button" data-store-match="${esc(d.storeMatch.id)}">${t('View {name} in the app store', { name: esc(prettyName(d.storeMatch.name)) })}</button></p>` : ''}
      ${d.warnings.length ? `<ul class="warn-list">${d.warnings.map((w) => `<li>${esc(tr(w))}</li>`).join('')}</ul>` : ''}
      ${d.appdataMissing ? `<p class="lead temp-bad">${t('There is no folder for app data yet ({dir}). Create a pool in Storage first, or choose a folder in Settings → Storage.', { dir: esc(d.appdataDir) }) + ` <a href="#settings/storage">${t('Open Settings → Storage')}</a>`}</p>` : ''}
      <form class="form" id="storeForm" novalidate>
        ${experienceLevel() === 'expert' ? '' : `<p class="muted" data-install-note></p>
        <details class="adv" data-custom><summary>${t('Customize')} <span class="muted small">${t('Name, folder, network, ports and more')}</span></summary>
        <div class="form">`}
        <div class="fld-row">
          <label class="fld"><span>${t('Name')} <em class="req">*</em></span><input class="field" name="__name" required maxlength="63" autocomplete="off" value="${esc(d.name)}">
            <small>${t('Lowercase letters, digits, - and _. Becomes the name of the container and of the folder {dir}/name.', { dir: esc(d.stacksDir) })}${dirLink(d.stacksDir)}</small></label>
          <label class="fld"><span>${t('Icon')} <em class="muted">${t('(optional)')}</em></span><input class="field" name="__icon" value="${esc(d.icon)}" placeholder="https://…" spellcheck="false" autocomplete="off"></label>
        </div>
        <label class="fld"><span>${t('Web interface address (WebUI)')} <em class="muted">${t('(optional)')}</em> ${hint(t('[IP] becomes your server\'s address, [PORT:80] the server port linked to port 80 in the app.'))}</span><input class="field" name="__webui" value="${esc(d.webui)}" placeholder="http://[IP]:[PORT:8080]/" spellcheck="false" autocomplete="off">
          </label>
        ${dataDirHtml(d, d.name)}
        <div class="adv-bar"><div class="seg" role="radiogroup" aria-label="${t('View')}">
          <button type="button" role="radio" aria-checked="true" data-cmode="fields">${t('Fields')}</button>
          <button type="button" role="radio" aria-checked="false" data-cmode="code">${t('Code')}</button></div></div>
        <div id="customCf"></div>
        <div data-ccode${experienceLevel() === 'expert' ? '' : ' hidden'}><textarea class="field code" rows="22" spellcheck="false" aria-label="${t('Compose file')}"></textarea>
          <small class="muted">${t('Exactly this file is installed. Docker Compose checks it first.')}</small></div>
        ${experienceLevel() === 'expert' ? '' : '</div></details>'}
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit"${d.appdataMissing ? ' disabled' : ''}>${t('Install')}</button>
          <button class="btn" type="button" data-close>${t('Cancel')}</button></div>
      </form>
      ${jobHtml()}`;
    const form = $('#storeForm', body);
    const mountCf = () => { const old = $('#customCf', form), el = old.cloneNode(false); old.replaceWith(el); composeFormMount(el, f, d.networks); };
    mountCf();
    // The data folder follows the name (as long as you didn't choose it yourself), and all folders below follow the data folder.
    let lastName = d.name, curDir = form.elements.__datadir.value.trim(), mode = 'fields';
    const moveData = (to) => {
      if (!to.startsWith('/') || to === curDir) return;
      f.volumes.forEach((v, i) => {
        const h = rebasePath(v.host, curDir, to);
        if (h !== v.host) { v.host = h; const inp = $(`[data-cf="volumes:${i}:host"]`, form); if (inp) inp.value = h; }
      });
      curDir = to;
    };
    form.elements.__name.addEventListener('input', (e) => {
      const n = e.target.value.trim();
      if (form.elements.__datadir.value.trim() === d.appdataDir + '/' + lastName && n) { form.elements.__datadir.value = d.appdataDir + '/' + n; moveData(d.appdataDir + '/' + n); }
      lastName = n;
    });
    form.elements.__datadir.addEventListener('input', (e) => moveData(e.target.value.trim().replace(/(.)\/+$/, '$1')));
    // The one-line summary of where the app goes, so you can install without opening Customize.
    const note = $('[data-install-note]', form);
    const drawNote = () => {
      if (!note) return;
      const dir = form.elements.__datadir.value.trim();
      note.textContent = f.network === 'host' ? t('Installs in {dir} and uses the server\'s network. Change this under Customize.', { dir })
        : t('Installs in {dir} on the network {network}. Change this under Customize.', { dir, network: f.network || t('Default (bridge)') });
    };
    if (note) { form.addEventListener('input', drawNote); form.addEventListener('change', drawNote); drawNote(); }
    const customBody = () => ({
      image: f.image, restart: f.restart, privileged: f.privileged, network: f.network || 'bridge', ip: (f.ip || '').trim(),
      ports: f.ports, volumes: f.volumes, env: f.env, devices: f.devices, labels: f.labels,
      webui: form.elements.__webui.value.trim(), icon: form.elements.__icon.value.trim(),
    });
    // Fields or code: the draft goes through the server, so they are always the same file.
    const area = $('[data-ccode] textarea', form);
    form.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-cmode]'); if (!b || b.dataset.cmode === mode) return;
      const err = $('.form-error', form); err.textContent = '';
      const name = form.elements.__name.value.trim();
      try {
        if (b.dataset.cmode === 'code') {
          const problem = composeFormCheck(f); if (problem) { err.textContent = problem; return; }
          area.value = (await api.post('/api/apps/draft', { name, custom: customBody() })).text;
        } else {
          const x = await api.post('/api/apps/draft', { name, text: area.value });
          if (!x.form) { err.textContent = t('This code doesn\'t fit the form ({error}). Stay in the code, or change it.', { error: tr(x.formError || '') }); return; }
          Object.assign(f, x.form, { labels: x.form.labels.filter((l) => !String(l.name).startsWith('majaos.')) });
          mountCf();
        }
        mode = b.dataset.cmode;
        $('#customCf', form).hidden = mode !== 'fields'; $('[data-ccode]', form).hidden = mode !== 'code'; $('[data-datadir]', form).hidden = mode === 'code';
        $$('[data-cmode]', form).forEach((x) => x.setAttribute('aria-checked', String(x.dataset.cmode === mode)));
      } catch (ex) { err.textContent = ex.message; }
    });
    body.addEventListener('click', (e) => { const m = e.target.closest('[data-store-match]'); if (m) storeWindow(m.dataset.storeMatch); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', form), btn = $('[type=submit]', form); err.textContent = '';
      const name = form.elements.__name.value.trim();
      if (!name) { err.textContent = t('Fill in {field}.', { field: t('Name') }); form.elements.__name.focus(); return; }
      if (mode === 'fields') { const problem = composeFormCheck(f); if (problem) { err.textContent = problem; return; } }
      btn.disabled = true;
      let r;
      try {
        r = mode === 'code' ? await api.post('/api/apps/compose', { name, text: area.value }) : await api.post('/api/apps/custom', { name, ...customBody() });
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; return; }
      form.hidden = true; $('#storeJob', body).hidden = false;
      $('#customImgForm', body).hidden = true;
      followJob(r.job, prettyName(name), body, null);
    });
  }
  // Own app from a compose file: pasted or opened, with an optional .env. Exactly that file is installed (/api/apps/compose).
  function composeAppForm(pane) {
    pane.innerHTML = `
      <p class="lead">${t('Paste a compose file (compose.yaml or docker-compose.yml). MajaOS installs exactly that file, so apps with several containers work too.')}</p>
      <form class="form" id="storeForm" novalidate>
        <label class="fld"><span>${t('Name')} <em class="req">*</em></span><input class="field" name="__name" required maxlength="63" autocomplete="off" spellcheck="false">
          <small>${t('Lowercase letters, digits, - and _. Becomes the name of the app and of its folder.')}</small></label>
        <div class="fld"><span class="compose-head">${t('Compose file')} <button class="btn" type="button" data-compose-open>${t('Open a file…')}</button></span>
          <textarea class="field code" name="text" rows="18" spellcheck="false" aria-label="${t('Compose file')}" placeholder="services:
  app:
    image: louislam/uptime-kuma:1
    ports:
      - &quot;3001:3001&quot;
    volumes:
      - ./data:/app/data
    restart: unless-stopped"></textarea>
          <small class="muted">${t('Exactly this file is installed. Docker Compose checks it first.')} ${t('A relative folder like ./data ends up in the app\'s own folder.')}</small></div>
        <details class="adv"><summary>${t('Environment file (.env)')} <span class="muted small">${t('(optional)')}</span></summary>
          <div class="form"><textarea class="field code" name="env" rows="6" spellcheck="false" aria-label="${t('Environment file (.env)')}" placeholder="PASSWORD=…"></textarea>
          <small class="muted">${t('For variables like ${PASSWORD} in the compose file. Stored next to it, readable only by the server.')}</small></div></details>
        <input type="file" accept=".yml,.yaml,.env,text/yaml,text/plain" data-compose-file hidden>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Install')}</button>
          <button class="btn" type="button" data-close>${t('Cancel')}</button></div>
      </form>
      ${jobHtml()}`;
    const form = $('#storeForm', pane), area = form.elements.text, nameInp = form.elements.__name;
    // A name from the file (container_name, else the first service) until you type one yourself.
    let ownName = false;
    const suggest = () => {
      if (ownName) return;
      const txt = area.value;
      const m = txt.match(/^\s*container_name:\s*["']?([A-Za-z0-9_.-]+)/m) || txt.match(/^services:[ \t]*\n(?:[ \t]*(?:#.*)?\n)*[ \t]+["']?([A-Za-z0-9_.-]+)["']?:/m);
      nameInp.value = m ? m[1].toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 63) : '';
    };
    area.addEventListener('input', suggest);
    nameInp.addEventListener('input', () => { ownName = nameInp.value.trim() !== ''; });
    const picker = $('[data-compose-file]', form);
    $('[data-compose-open]', form).addEventListener('click', () => picker.click());
    picker.addEventListener('change', async () => {
      const file = picker.files[0]; picker.value = ''; if (!file) return;
      const err = $('.form-error', form); err.textContent = '';
      if (file.size > 200000) { err.textContent = t('The compose file is too large.'); return; }
      const txt = await file.text();
      if (/\.env$/i.test(file.name) && !/^services:/m.test(txt)) { form.elements.env.value = txt; $('details', form).open = true; return; }
      area.value = txt; suggest();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', form), btn = $('[type=submit]', form); err.textContent = '';
      const name = nameInp.value.trim();
      if (!area.value.trim()) { err.textContent = t('Paste a compose file first.'); area.focus(); return; }
      if (!name) { err.textContent = t('Fill in {field}.', { field: t('Name') }); nameInp.focus(); return; }
      btn.disabled = true;
      let r;
      try { r = await api.post('/api/apps/compose', { name, text: area.value, env: form.elements.env.value }); }
      catch (ex) { err.textContent = tr(ex.message); btn.disabled = false; return; }
      if (r.wrapped) toast(t('services: was missing above {names}. MajaOS added it.', { names: r.wrapped.join(', ') }));
      form.hidden = true; $('#storeJob', pane).hidden = false;
      followJob(r.job, prettyName(name), pane, null);
    });
  }
  $('#customAppBtn').addEventListener('click', () => customAppWindow());

  // Progress of an installation: bar, what is happening now, and Docker's output to expand.
  const jobHtml = () => `
      <div id="storeJob" class="job" hidden>
        <p class="lead" id="jobState">${t('Installing…')}</p>
        <div class="bar job-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="${t('Progress')}"><span id="jobBar"></span></div>
        <p class="progress-note" id="jobNote"></p>
        <details class="job-log"><summary>${t('Details')}</summary><pre class="logs" id="jobLog"></pre></details>
        <div class="btn-row" id="jobBtns"></div>
      </div>`;
  function drawJob(body, j) {
    const bar = $('#jobBar', body), log = $('#jobLog', body);
    bar.style.width = (j.percent || 0) + '%'; bar.className = j.done && !j.ok ? 'bad' : '';
    bar.parentElement.setAttribute('aria-valuenow', String(j.percent || 0));
    if (!j.done) {
      $('#jobState', body).textContent = j.phase === 'start' ? t('Starting the app…') : t('Downloading the image…');
      $('#jobNote', body).textContent = j.phase === 'start' ? ''
        : j.layers ? t('{done} of {total} layers', { done: j.layersDone, total: j.layers }) + (j.size ? ' · ' + t('{done} of {total}', { done: bytes(j.downloaded), total: bytes(j.size) }) : '')
        : t('Connecting to the registry…');
    } else $('#jobNote', body).textContent = '';
    const end = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
    log.textContent = j.lines.map(tr).join('\n');
    if (end) log.scrollTop = log.scrollHeight;
  }
  // Follow the installation. If you close the window, it just carries on and you get a notification at the end.
  async function followJob(jobId, label, body, storeId) {
    let j;
    try { j = await api.get('/api/store/jobs/' + jobId); } catch (e) { setTimeout(() => followJob(jobId, label, body, storeId), 2000); return; }
    const visible = body.isConnected;
    if (visible) drawJob(body, j);
    if (!j.done) { setTimeout(() => followJob(jobId, label, body, storeId), 1000); return; }
    if (j.ok) {
      toast(t('Installed: {name}', { name: label }));
      await loadApps().catch(() => {});
      if (S.store) { const s = S.store.apps.find((x) => x.id === storeId); if (s) s.installed = true; renderStore(); }
      if (!visible) return;
      const a = S.apps.find((x) => x.name === j.name);
      const url = a && webuiUrl(a.webui);
      $('#jobState', body).textContent = t('Done: {name} is installed and started.', { name: label });
      $('#jobBtns', body).innerHTML = (url ? `<a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">${t('Open')}</a>` : '') +
        `<button class="btn" type="button" data-close>${t('Close')}</button>`;
    } else {
      toast(t('Installing {name} failed: {error}', { name: label, error: tr(j.error) }), true);
      if (!visible) return;
      $('#jobState', body).innerHTML = `<span class="temp-bad">${t('Installation failed: {error}', { error: esc(tr(j.error)) })}</span>`;
      $('.job-log', body).open = true;
      $('#jobBtns', body).innerHTML = `<button class="btn primary" type="button" data-job-back>${t('Back to the form')}</button><button class="btn" type="button" data-close>${t('Close')}</button>`;
      $('[data-job-back]', body).addEventListener('click', () => {
        $('#storeJob', body).hidden = true; const f = $('#storeForm', body); f.hidden = false; $('[type=submit]', f).disabled = false;
      });
    }
  }

  /* --- settings (own page at #settings, #settings/network, #settings/docker, #settings/about) */
  // Settings → Logs: Activity (who did what: lib/activity.js) and System (journalctl per service).
  const LOG_KINDS = { signin: 'Sign-in', files: 'Files', apps: 'Apps', vms: 'Virtual machines', storage: 'Storage', shares: 'Shared folders',
    users: 'Users', backup: 'Backups', network: 'Network', settings: 'Settings', system: 'System', ai: 'AI', other: 'Other' };
  const LOG_VIA = { web: 'Web page', smb: 'Shared folder (SMB)', ai: 'AI', mcp: 'MCP' };
  const LOG_SOURCES = { majaos: 'MajaOS', docker: 'Docker', samba: 'Shared folders (Samba)', vms: 'Virtual machines', zfs: 'ZFS', ups: 'UPS',
    network: 'Network', ssh: 'SSH', updates: 'Updates', kernel: 'Kernel', all: 'Everything' };
  const logState = { tab: 'activity', who: '', kind: '', via: '', q: '', source: 'majaos', level: 'all', sq: '' };
  let logRun = 0;
  async function logsPane(el) {
    const run = ++logRun;
    const st = logState;
    const day = (ms) => { const d = new Date(ms).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }); return d.charAt(0).toUpperCase() + d.slice(1); };
    const time = (ms) => new Date(ms).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit', ...clockOpts() });
    const opts = (map, cur, all) => `<option value="">${esc(all)}</option>` + Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(t(v))}</option>`).join('');
    el.innerHTML = `
      <div class="seg vm-tabs" role="tablist" aria-label="${t('Sections')}">
        <button type="button" role="tab" aria-selected="${st.tab === 'activity'}" data-ltab="activity">${t('Activity')}</button>
        <button type="button" role="tab" aria-selected="${st.tab === 'system'}" data-ltab="system">${t('System logs')}</button></div>
      <div id="logBody"><p class="lead">${t('Loading…')}</p></div>`;
    el.onclick = (e) => { const b = e.target.closest('[data-ltab]'); if (b && b.dataset.ltab !== st.tab) { st.tab = b.dataset.ltab; logsPane(el); } };
    el.onchange = null;
    const body = $('#logBody', el);
    const fail = (e) => { if (run === logRun) body.innerHTML = `<p class="notice bad"><span>${esc(tr(e.message))}</span></p>`; };
    // Rows grouped per day, newest first; "Show more" fetches what came before the last one.
    const paint = (box, entries, more, rowHtml, onMore) => {
      let last = '';
      box.innerHTML = entries.length ? `<ol class="log-list">${entries.map((e) => {
        const d = day(e.at), head = d !== last ? `<li class="log-day">${esc(d)}</li>` : '';
        last = d;
        return head + rowHtml(e);
      }).join('')}</ol>${more ? `<button class="btn sm log-more" type="button">${t('Show more')}</button>` : ''}`
        : `<p class="muted">${t('Nothing found.')}</p>`;
      const b = $('.log-more', box); if (b) b.addEventListener('click', onMore);
    };

    if (st.tab === 'activity') {
      body.innerHTML = `
        <div class="log-tools">
          <select class="field" data-lf="who" aria-label="${t('Person')}"><option value="">${t('Everyone')}</option></select>
          <select class="field" data-lf="kind" aria-label="${t('What')}">${opts(LOG_KINDS, st.kind, t('Everything'))}</select>
          <select class="field" data-lf="via" aria-label="${t('Through')}">${opts(LOG_VIA, st.via, t('Everywhere'))}</select>
          <input class="field log-search" type="search" data-lf="q" value="${esc(st.q)}" placeholder="${t('Search a file, app or address')}" aria-label="${t('Search')}">
          ${hint(t('Changes through this page, the AI and MCP, sign-ins, and what users save, rename or delete in the shared folders (not Time Machine). Kept up to about 16 MB of entries.'))}
        </div>
        <div id="actList"><p class="lead">${t('Loading…')}</p></div>`;
      const list = $('#actList', body);
      let shown = [];
      const row = (e) => `<li class="log-row${e.ok ? '' : ' failed'}">
          <span class="log-time">${esc(time(e.at))}</span>
          <span class="log-who" title="${esc(e.ip || '')}">${esc(e.who || t('Unknown'))}</span>
          <span class="log-what"><b>${esc(tr(e.action))}</b>${e.target ? ` <span class="log-target">${esc(e.target)}</span>` : ''}${e.ok ? '' : ` <span class="pill bad">${t('Failed')}</span>${e.error ? ` <span class="muted small">${esc(tr(e.error))}</span>` : ''}`}</span>
          <span class="log-via">${esc(t(LOG_VIA[e.via] || e.via))}</span></li>`;
      const load = async (before) => {
        const q = new URLSearchParams({ who: st.who, kind: st.kind, via: st.via, q: st.q, limit: '200', ...(before ? { before: String(before) } : {}) });
        let d;
        try { d = await api.get('/api/activity?' + q); } catch (e) { fail(e); return; }
        if (run !== logRun) return;
        const sel = $('[data-lf="who"]', body);
        if (sel && sel.options.length === 1) sel.insertAdjacentHTML('beforeend', d.people.map((p) => `<option value="${esc(p)}"${p === st.who ? ' selected' : ''}>${esc(p)}</option>`).join(''));
        shown = before ? [...shown, ...d.entries] : d.entries;
        paint(list, shown, d.more, row, () => load(shown[shown.length - 1].at));
      };
      let typing = null;
      body.addEventListener('change', (e) => { const f = e.target.closest('[data-lf]'); if (f && f.tagName === 'SELECT') { st[f.dataset.lf] = f.value; load(); } });
      body.addEventListener('input', (e) => { const f = e.target.closest('[data-lf="q"]'); if (!f) return; clearTimeout(typing); typing = setTimeout(() => { st.q = f.value.trim(); load(); }, 300); });
      load();
      return;
    }

    body.innerHTML = `
      <div class="log-tools">
        <select class="field" data-sf="source" aria-label="${t('Service')}">${Object.entries(LOG_SOURCES).map(([k, v]) => `<option value="${k}"${k === st.source ? ' selected' : ''}>${esc(t(v))}</option>`).join('')}</select>
        <div class="seg" role="radiogroup" aria-label="${t('Level')}">${[['all', 'All'], ['warning', 'Warnings'], ['error', 'Errors']].map(([k, v]) => `<button type="button" role="radio" aria-checked="${st.level === k}" data-level="${k}">${t(v)}</button>`).join('')}</div>
        <input class="field log-search" type="search" data-sf="sq" value="${esc(st.sq)}" placeholder="${t('Search')}" aria-label="${t('Search')}">
        <button class="btn sm" type="button" data-sys-refresh>${t('Refresh')}</button>
      </div>
      <div id="sysList"><p class="lead">${t('Loading…')}</p></div>`;
    const list = $('#sysList', body);
    let shown = [];
    const row = (e) => `<li class="log-row sys ${e.level}">
        <span class="log-time">${esc(time(e.at))}</span>
        <span class="log-unit">${esc(e.unit)}</span>
        <span class="log-text">${esc(e.text)}</span></li>`;
    const load = async (before) => {
      const q = new URLSearchParams({ source: st.source, level: st.level, q: st.sq, lines: '300', ...(before ? { before: String(before) } : {}) });
      if (!before) list.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
      let d;
      try { d = await api.get('/api/logs/system?' + q); } catch (e) { fail(e); return; }
      if (run !== logRun) return;
      shown = before ? [...shown, ...d.entries] : d.entries;
      paint(list, shown, d.more, row, () => load(shown[shown.length - 1].at));
    };
    let typing = null;
    body.addEventListener('change', (e) => { const f = e.target.closest('[data-sf="source"]'); if (f) { st.source = f.value; load(); } });
    body.addEventListener('click', (e) => {
      const lv = e.target.closest('[data-level]');
      if (lv) { st.level = lv.dataset.level; $$('[data-level]', body).forEach((b) => b.setAttribute('aria-checked', String(b === lv))); load(); }
      if (e.target.closest('[data-sys-refresh]')) load();
    });
    body.addEventListener('input', (e) => { const f = e.target.closest('[data-sf="sq"]'); if (!f) return; clearTimeout(typing); typing = setTimeout(() => { st.sq = f.value.trim(); load(); }, 400); });
    load();
  }
  const settingsTab = () => ({ '#settings/logs': 'logs', '#settings/general': 'general', '#settings/storage': 'storage', '#settings/hardware': 'hardware', '#settings/network': 'network', '#settings/docker': 'docker', '#settings/vmnet': 'vmnet', '#settings/security': 'security', '#settings/users': 'users', '#settings/ai': 'ai', '#settings/mcp': 'mcp', '#settings/update': 'update', '#settings/cooling': 'cooling', '#settings/ups': 'ups', '#settings/migration': 'migration', '#settings/about': 'about' })[location.hash] || 'general';
  let netTimer = null;
  function showSettings(keepScroll) {
    if (setWin.classList.contains('window-minimized')) { setWin.classList.remove('window-minimized'); if (setTaskItem) { setTaskItem.remove(); forgetTask(setTaskItem.dataset.windowId); setTaskItem = null; } hideMinimizedBarIfEmpty(); }
    mountTaskbar(setWin);
    // On a phone, like iOS and Android: #settings is the list of categories, a category opens full screen with a back button.
    const list = mqPhone.matches && location.hash === '#settings';
    setWin.classList.toggle('set-list', list);
    if (list) {
      $$('#setTabs [role="tab"]').forEach((a) => { a.setAttribute('aria-selected', 'false'); a.setAttribute('aria-checked', 'false'); });
      $('#setWinTitle').textContent = t('Settings');
      $('#setExplain').innerHTML = '';
      clearInterval(netTimer); netTimer = null;
      $('#setPane').innerHTML = '';
      return;
    }
    const tab = settingsTab();
    $$('#setTabs [role="tab"]').forEach((a) => { a.setAttribute('aria-selected', String(a.dataset.tab === tab)); a.setAttribute('aria-checked', String(a.dataset.tab === tab)); });
    $('#setPane').setAttribute('aria-labelledby', 'tab-' + tab);
    $('#setWinTitle').textContent = t({ general: 'General', storage: 'Storage', hardware: 'Hardware', network: 'Network', docker: 'Docker networks', vmnet: 'VM networks', security: 'Security', users: 'Users', ai: 'AI', mcp: 'MCP', update: 'Software update', cooling: 'Cooling', ups: 'UPS', logs: 'Logs', migration: 'Migration', about: 'About' }[tab]);
    if (!keepScroll) $('#setPane').scrollTop = 0;
    clearInterval(netTimer); netTimer = null;
    $('#setPane').onclick = null; $('#setPane').onchange = null; $('#setPane').oninput = null; $('#setPane').onsubmit = null;
    setPaneExplain(t(PANE_EXPLAIN[tab] || '', { hot: 85 }), tab);
    ({ general: generalPane, storage: storagePane, hardware: hardwarePane, network: networkPane, docker: dockerNetPane, vmnet: vmNetPane, security: securityPane, users: usersPane, ai: aiPane, mcp: mcpPane, update: updatePane, cooling: coolingPane, ups: upsPane, logs: logsPane, migration: migrationPane, about: aboutPane })[tab]($('#setPane'));
  }

  // Settings and the wizard only offer a language once its dictionary covers the interface.
  // The current language stays in the list, so an installer choice (French, …) can still be changed.
  function uiLangEntries() {
    const list = Object.entries(LANG_INFO).filter(([, info]) => info.ui);
    if (LANG_INFO[LANG] && !LANG_INFO[LANG].ui) list.push([LANG, LANG_INFO[LANG]]);
    return list;
  }
  function langSelect() {
    return `<label class="fld lang-fld"><select class="field" name="lang" aria-label="${t('Language')}">${uiLangEntries().map(([k, info]) =>
      `<option value="${esc(k)}"${k === LANG ? ' selected' : ''}>${esc(info.name)}</option>`).join('')}</select></label>`;
  }
  // Redraw what is on screen. A reload would flash the whole page, including windows that were open.
  function applyLanguage() {
    tickClock();
    noteSig = '';
    if (S.overview) renderOverview();
    if (S.apps) renderApps();
    renderSharesWidget();
    renderBackupWidget();
    renderAiWidget();
    if (S.vms) { vmWidgetSig = ''; renderVmWidget(); }
    renderNotes();
    if (setWin.open) {
      const top = $('#setPane').scrollTop;
      showSettings(true);
      const pane = $('#setPane');
      const pin = () => { pane.scrollTop = top; };
      pin();
      const box = $('#dtBox', pane);
      if (box) {
        const obs = new MutationObserver(pin);
        obs.observe(box, { childList: true });
        setTimeout(() => obs.disconnect(), 3000);
      }
      const sel = pane.querySelector('select[name="lang"]');
      if (sel) sel.focus({ preventScroll: true });
    }
    if (onbWin.open) { ONB.steps = onbSteps(); onbRender(); }
    if (currentView() === 'vms') { vmSig = ''; renderVmPage(); }
    if (pop.open && popKindNow === 'store' && S.store) applyStore(S.store);
    if (pop.open && popKindNow === 'files') renderFiles();
  }
  // Wizard language: save when possible, switch dictionary, redraw the open step (no full page reload).
  async function onbSetLanguage(lang) {
    if (!LANGS[lang] || lang === LANG) return;
    if (!ONB.setup) {
      try { await api.post('/api/settings', { language: lang }); }
      catch (e) { throw new Error(t('Saving the language failed: {error}', { error: e.message })); }
    }
    if (S.config) S.config.language = lang;
    setLang(lang);
    applyLanguage();
  }

  function generalPane(el) {
    const clock = S.config.clock || 'auto';
    const sample = (c) => new Date(2026, 0, 1, 14, 30).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit', ...clockOpts(c) });
    el.innerHTML = `
      <h2 class="pane-title">${t('Language')} ${hint(t('Applies to everyone who uses MajaOS on this server.'))}</h2>
      ${langSelect()}
      <h2 class="pane-title">${t('Experience level')} ${hint(t('Applies to everyone who uses MajaOS on this server.'))}</h2>
      <div class="experience-choices" role="radiogroup" aria-label="${t('Experience level')}">${experienceChoiceHtml(S.config.experience)}</div>
      ${experienceLevel() === 'beginner' && explainHidden().length ? `<p><button class="btn sm" type="button" data-explain-reset>${t('Show all explanations again')}</button></p>` : ''}
      ${themeChoicesHtml()}
      <h2 class="pane-title">${t('Time format')} ${hint(t('Applies to everyone who uses MajaOS on this server.'))}</h2>
      <div class="choice-row" role="radiogroup" aria-label="${t('Time format')}">${[['auto', t('Follow the language')], ['24', t('24-hour')], ['12', t('12-hour')]].map(([k, name]) => `
        <label class="choice"><input type="radio" name="clock" value="${k}"${k === clock ? ' checked' : ''}><span>${esc(name)} · ${esc(sample(k))}</span></label>`).join('')}
      </div>
      <h2 class="pane-title">${t('Web interface port')} ${hint(t('This is the port of MajaOS in your browser. 80 is the default, so you can open the server address without a port.'))}</h2>
      <form class="inline-form" data-port-form>
        <input class="field sm" name="port" inputmode="numeric" value="${esc(S.config.port || 80)}" aria-label="${t('Web interface port')}" autocomplete="off">
        <button class="btn sm primary" type="submit">${t('Save')}</button>
      </form>
      <div id="dtBox"><h2 class="pane-title">${t('Date and time')} ${hint(t('Loading…'))}</h2></div>
      <div id="kbdBox"></div>
      <h2 class="pane-title">${t('Welcome wizard')} ${hint(t('Go through the basic settings again: account, name, time zone, storage and two-step verification.'))}</h2>
      <div class="btn-row"><button class="btn" type="button" data-onb-open>${t('Open welcome wizard')}</button></div>`;
    el.onclick = (e) => { if (e.target.closest('[data-onb-open]')) { closeSettings(); openOnboarding(0); } };
    const portForm = $('[data-port-form]', el);
    if (portForm) portForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const n = Number(portForm.elements.port.value);
      if (!Number.isInteger(n) || n < 1 || n > 65535) { toast(t('Choose a port from 1 to 65535.'), true); return; }
      if (n === Number(S.config.port)) return;
      if (!await ask(t('Open MajaOS on port {port} from now on? This page will reload there.', { port: n }), t('Save'))) return;
      await withBusy(portForm.querySelector('button'), async () => {
        const r = await api.post('/api/settings', { port: n });
        S.config.port = r.port;
        if (S.config.demo) { toast(t('Saved. On the server, open {url}.', { url: pageOnPort(n) })); return; }
        location.replace(pageOnPort(r.port));
      });
    });
    el.onchange = async (e) => {
      if (e.target.name === 'theme') { setTheme(e.target.value); return; }
      if (e.target.name === 'uistyle') { setStyle(e.target.value); renderSimpleDash(); return; }
      if (e.target.name === 'experience') {
        try {
          const r = await api.post('/api/settings', { experience: e.target.value });
          S.config.experience = r.experience || e.target.value;
          applyExperienceLevel();
          toast(t('Experience level saved.'));
          showSettings(true);
        } catch (ex) { toast(ex.message, true); }
        return;
      }
      if (e.target.name === 'clock') {
        try {
          const r = await api.post('/api/settings', { clock: e.target.value });
          S.config.clock = r.clock || e.target.value; tickClock(); toast(t('Time format saved.'));
        } catch (ex) { toast(ex.message, true); }
        return;
      }
      if (e.target.name !== 'lang' || e.target.value === LANG) return;
      try {
        await api.post('/api/settings', { language: e.target.value });
        if (S.config) S.config.language = e.target.value;
        setLang(e.target.value);
        applyLanguage();
      } catch (ex) { toast(t('Saving the language failed: {error}', { error: ex.message }), true); }
    };
    dateTimeSection($('#dtBox', el));
    keyboardSection($('#kbdBox', el));
  }

  /* --- Settings > General > the keyboard of the server's own screen (lib/keyboard.js) */
  async function keyboardSection(box) {
    let k;
    try { k = await api.get('/api/keyboard'); } catch (e) { box.innerHTML = ''; return; }
    if (!box.isConnected || !k.editable) { box.innerHTML = ''; return; }
    const known = k.layouts.some((l) => l.id === k.layout);
    box.innerHTML = `<h2 class="pane-title">${t('Keyboard')} ${hint(t('The keyboard of a screen and keyboard connected to the server itself. Your own computer keeps its own.'))}</h2>
      <div class="form dt-form"><label class="fld"><span>${t('Keyboard on the server\'s screen')}</span>
        <select class="field" name="kbd">${known ? '' : `<option value="" selected>${esc(k.layout || t('Unknown'))}</option>`}${k.layouts.map((l) =>
          `<option value="${esc(l.id)}"${l.id === k.layout ? ' selected' : ''}>${esc(t(l.name))}</option>`).join('')}</select></label></div>`;
    $('select', box).onchange = async (e) => {
      if (!e.target.value) return;
      e.target.disabled = true;
      try { await api.post('/api/keyboard', { layout: e.target.value }); toast(t('Keyboard saved.')); }
      catch (ex) { toast(ex.message, true); }
      keyboardSection(box);
    };
  }

  // One block per program. The token is a session, so the password itself never goes into the file.
  const MCP_CLIENTS = [
    { id: 'claude', name: 'Claude', fileLabel: 'Address', kind: 'url', steps: [
      'Open Settings, then Connectors, then Add custom connector.',
      'Name it MajaOS. Paste the address below as the MCP server URL.',
      'Choose Connect and sign in to MajaOS.',
    ] },
    { id: 'claude-code', name: 'Claude Code', fileLabel: 'Command', kind: 'claude-code', steps: [
      'Run the command below.',
      'Then run claude mcp login majaos and sign in.',
    ] },
    { id: 'cursor', name: 'Cursor', file: 'mcp.json', kind: 'url-json', steps: [
      'Open Cursor Settings, search for MCP, and open mcp.json.',
      'Paste the configuration below. Cursor asks you to sign in.',
    ] },
    { id: 'vscode', name: 'VS Code', file: 'mcp.json', kind: 'vscode', steps: [
      'In VS Code, open the Command Palette and run MCP: Open User Configuration.',
      'Paste the configuration below, then sign in when VS Code asks.',
    ] },
    { id: 'windsurf', name: 'Windsurf', file: 'mcp_config.json', kind: 'url-json', steps: [
      'In Windsurf, open Settings, search for MCP, and open mcp_config.json.',
      'Paste the configuration below, then sign in when Windsurf asks.',
    ] },
    { id: 'zed', name: 'Zed', file: 'settings.json', kind: 'zed', steps: [
      'In Zed, open settings.json.',
      'Paste the configuration below. If context_servers already exists, add majaos next to the other servers.',
    ] },
    { id: 'codex', name: 'Codex', file: 'config.toml', kind: 'codex', steps: [
      'Open the Codex config file ~/.codex/config.toml.',
      'Paste the configuration below. If the file already has other servers, add this block next to them.',
    ] },
    { id: 'other', nameKey: 'Other program', fileLabel: 'Address', kind: 'url', steps: [
      'Add a custom connector, or the place where the program asks for an MCP server URL.',
      'Paste the address below and sign in when the program asks.',
    ] },
  ];

  function mcpSnippet(client, mcpUrl) {
    if (client.kind === 'claude-code') return 'claude mcp add --transport http majaos ' + mcpUrl;
    if (client.kind === 'vscode') return JSON.stringify({ servers: { majaos: { type: 'http', url: mcpUrl } } }, null, 2);
    if (client.kind === 'zed') return JSON.stringify({ context_servers: { majaos: { url: mcpUrl } } }, null, 2);
    if (client.kind === 'codex') return '[mcp_servers.majaos]\nurl = ' + JSON.stringify(mcpUrl) + '\n';
    if (client.kind === 'url-json') return JSON.stringify({ mcpServers: { majaos: { url: mcpUrl } } }, null, 2);
    return mcpUrl;
  }

  async function mcpPane(el) {
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let info;
    try { info = await api.get('/api/mcp'); } catch (e) { el.innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    if (settingsTab() !== 'mcp') return;
    // The public address from Settings → Network → Remote access, so the instructions work from the internet.
    const publicUrl = info.publicUrl || '';
    const mcpUrl = (publicUrl || location.origin) + '/mcp';
    const netLink = `<a href="#settings/network">${t('Network')}</a>`;
    const security = `<a href="#settings/security">${t('Security')}</a>`;
    const on = info.enabled !== false;
    const needsPw = !S.config.demo && S.config.passwordEnabled;
    el.innerHTML = `
      <label class="toggle">
        <input type="checkbox" role="switch" name="mcp"${on ? ' checked' : ''} aria-checked="${on ? 'true' : 'false'}">
        <span class="toggle-ui" aria-hidden="true"></span>
        <span><b>${t('Allow programs to connect')}</b><span class="muted small">${t('A program can manage this server after it signs in. Turn this off to refuse every connection.')}</span></span>
      </label>
      <p class="form-error" role="alert" data-mcp-err></p>
      <form class="inline-form" id="mcpPw" hidden>
        <p class="muted small">${t('This makes security less strict. Type your password to confirm.')}</p>
        <input class="field" type="password" name="password" autocomplete="current-password" placeholder="${t('MajaOS password')}" aria-label="${t('MajaOS password')}">
        <button class="btn primary" type="submit">${t('Confirm')}</button>
        <button class="btn" type="button" data-mcp-cancel>${t('Cancel')}</button>
      </form>
      <div data-mcp-rest${on ? '' : ' hidden'}>
      <h2 class="pane-title">${t('Connect a program')} ${hint(t('A program on your computer can manage this server: apps, virtual machines, files and everything else you can do here.'))}</h2>
      <label class="fld" style="max-width:280px;margin:14px 0">
        <span>${t('Program')}</span>
        <select class="field" id="mcpClient" aria-label="${t('Program')}">${MCP_CLIENTS.map((c) => `<option value="${esc(c.id)}">${esc(c.nameKey ? t(c.nameKey) : c.name)}</option>`).join('')}</select>
      </label>
      <ol class="bk-steps" id="mcpSteps"></ol>
      ${publicUrl
    ? `<p class="notice"><span>${publicUrl === location.origin ? t('This is the public address from Remote access in {link}.', { link: netLink })
      : t('This is the public address from Remote access in {link}. In your home network {url} works too.', { link: netLink, url: `<code>${esc(location.origin + '/mcp')}</code>` })}</span></p>`
    : `<p class="notice"><span>${t('Claude connects from the internet, so that address has to be reachable there. On your own network the other programs can use it directly.')} ${t('Behind a tunnel or reverse proxy, set its address under Remote access in {link}.', { link: netLink })}</span></p>`}
      ${info.terminal ? '' : `<p class="notice warn">${t('The terminal is off, so shell commands are refused. Turn it on in {link}.', { link: security })}</p>`}
      <div class="code-view" id="mcpCodeView">
        <div class="code-view-bar"><span id="mcpFile">${t('Address')}</span><button class="btn sm" type="button" data-mcp-copy>${t('Copy')}</button></div>
        <pre class="logs" id="mcpCode" aria-label="${t('MCP configuration')}"></pre>
      </div>
      </div>`;
    const code = $('#mcpCode', el);
    const clientSelect = $('#mcpClient', el);
    const clientOf = () => MCP_CLIENTS.find((c) => c.id === clientSelect.value) || MCP_CLIENTS[0];
    const paint = () => {
      const client = clientOf();
      $('#mcpSteps', el).innerHTML = [
        ...client.steps.map((step) => t(step)),
        t('Shell commands use the terminal. Turn it on under {link} if you want them.', { link: security }),
      ].map((step) => `<li>${step}</li>`).join('');
      $('#mcpFile', el).textContent = client.fileLabel ? t(client.fileLabel) : client.file;
      code.textContent = mcpSnippet(client, mcpUrl);
    };
    clientSelect.addEventListener('change', paint);
    paint();
    const box = $('[name="mcp"]', el);
    const rest = $('[data-mcp-rest]', el);
    const pwForm = $('#mcpPw', el);
    const err = $('[data-mcp-err]', el);
    const apply = async (enabled, password) => {
      err.textContent = '';
      const r = await api.post('/api/settings', { mcp: enabled, password });
      info.enabled = r.mcp !== false;
      box.checked = info.enabled;
      box.setAttribute('aria-checked', info.enabled ? 'true' : 'false');
      rest.hidden = !info.enabled;
      pwForm.hidden = true;
      if (pwForm.elements.password) pwForm.elements.password.value = '';
    };
    box.addEventListener('change', async () => {
      box.setAttribute('aria-checked', box.checked ? 'true' : 'false');
      if (box.checked && needsPw && info.enabled === false) { pwForm.hidden = false; pwForm.elements.password.focus(); return; }
      try { await apply(box.checked); }
      catch (ex) { box.checked = info.enabled !== false; box.setAttribute('aria-checked', box.checked ? 'true' : 'false'); err.textContent = ex.message; }
    });
    pwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await apply(true, pwForm.elements.password.value); }
      catch (ex) { err.textContent = ex.message; }
    });
    el.onclick = async (e) => {
      if (e.target.closest('[data-mcp-cancel]')) { box.checked = false; box.setAttribute('aria-checked', 'false'); pwForm.hidden = true; err.textContent = ''; return; }
      const btn = e.target.closest('[data-mcp-copy]');
      if (!btn) return;
      if (await copyText(code.textContent)) toast(t('Copied.'));
      else toast(t('Copying did not work in this browser.'), true);
    };
  }

  /* --- Storage: where app data, VM disks, ISOs and shared folders are, and moving app data to another pool */
  const MIGRATE_STEPS = { prepare: 'Preparing', stop: 'Stopping apps', copy: 'Copy', compose: 'Updating compose files', start: 'Starting apps', done: 'Ready' };
  // Disk sleep (lib/spindown.js): hard disks without reads or writes for a while go to standby. A time per pool (the
  // disks of a ZFS pool sleep together), per disk outside a ZFS pool, and what keeps a pool awake.
  let scrollToSleep = false;
  async function sleepSection(box) {
    let d;
    try { d = await api.get('/api/spindown'); } catch (e) { box.innerHTML = `<p class="notice bad"><span>${esc(tr(e.message))}</span></p>`; return; }
    if (!box.isConnected) return;
    const label = (m) => (!m ? t('Never') : m % 60 ? duration(m * 60) : m === 60 ? t('1 hour') : t('{n} hours', { n: m / 60 }));
    const opts = (cur, dflt) => (dflt != null ? `<option value=""${cur == null ? ' selected' : ''}>${esc(t('Default ({time})', { time: label(dflt) }))}</option>` : '') +
      d.choices.map((m) => `<option value="${m}"${cur === m ? ' selected' : ''}>${esc(label(m))}</option>`).join('');
    const pill = (st) => st === 'standby' ? `<span class="pill ok">${t('Asleep')}</span>`
      : st === 'active' ? `<span class="pill">${t('Spinning')}</span>` : `<span class="pill">${t('Unknown')}</span>`;
    const sub = (x) => [bytes(x.size), x.name, x.state === 'active' && x.idle != null ? t('Not used for {time}', { time: duration(x.idle) }) : '',
      x.error ? t('Could not put it to sleep: {error}', { error: tr(x.error) }) : ''].filter(Boolean).map(esc).join(' · ');
    const can = d.available !== false;
    const diskRow = (x, own, dflt) => `<li class="${x.pool ? 'sleep-disk' : ''}"><div><div class="row-title">${esc(x.model || x.name)} ${pill(x.state)}</div><div class="row-sub">${sub(x)}</div></div>
      <div class="row-side btn-row">${own ? `<select class="field sm" data-sleep-disk="${esc(x.key)}" aria-label="${esc(t('Sleep after') + ': ' + (x.model || x.name))}">${opts(x.minutes, dflt)}</select>` : ''}
        ${x.state !== 'standby' && can && own ? `<button class="btn sm" type="button" data-sleep-now="${esc(x.name)}">${t('Sleep now')}</button>` : ''}</div></li>`;
    const poolRow = (p) => {
      const ds = d.disks.filter((x) => x.pool === p.name);
      const st = ds.every((x) => x.state === 'standby') ? 'standby' : ds.some((x) => x.state === 'active') ? 'active' : 'unknown';
      const how = p.together ? t('The disks sleep together') : t('Each disk sleeps on its own');
      return `<li class="sleep-pool"><div><div class="row-title">${esc(t('Pool {name}', { name: p.name }))} ${pill(st)}</div>
          <div class="row-sub">${esc(t(ds.length === 1 ? '{n} hard disk' : '{n} hard disks', { n: ds.length }))} · ${esc(how)}</div>
          ${p.awake.length && p.effective ? `<div class="row-sub">${esc(t('Can wake the disks: {list}', { list: p.awake.map(tr).join(', ') }))} ${hint(t('These apps and VMs use a folder on this pool. The disks still go to sleep when nothing reads or writes for the chosen time, but each time one of them uses the pool, the disks wake up. An app that works on the pool all the time (e.g. torrents that seed) keeps them awake.'))}</div>` : ''}</div>
        <div class="row-side btn-row"><select class="field sm" data-sleep-pool="${esc(p.name)}" aria-label="${esc(t('Sleep after') + ': ' + p.name)}">${opts(p.minutes, d.minutes)}</select>
          ${st !== 'standby' && can ? `<button class="btn sm" type="button" data-sleep-pool-now="${esc(p.name)}">${t('Sleep now')}</button>` : ''}</div></li>
        ${ds.map((x) => diskRow(x, !p.together, p.effective)).join('')}`;
    };
    const loose = d.disks.filter((x) => !x.pool || !(d.pools || []).some((p) => p.name === x.pool));
    box.innerHTML = `<h2 class="pane-title">${t('Disk sleep')} ${hint(t('A hard disk that isn\'t read or written for this long goes to sleep: quieter, cooler and less power. The first file you open after that takes about 10 seconds while it spins up. Apps or VMs on a pool keep its disks awake. SSDs are left alone.'))}</h2>
      ${!can ? `<p class="notice bad"><span>${t('hdparm is not installed on the server. Install it with: apt install hdparm')}</span></p>` : ''}
      ${d.disks.length ? `<ul class="rows">
        <li><div><div class="row-title">${t('Every hard disk')}</div><div class="row-sub">${t('Unless a pool or a disk has its own time below.')}</div></div>
          <div class="row-side"><select class="field sm" data-sleep-default aria-label="${t('Sleep after')}">${opts(d.minutes, null)}</select></div></li>
        ${(d.pools || []).map(poolRow).join('')}
        ${loose.length && (d.pools || []).length ? `<li class="sleep-pool"><div><div class="row-title">${t('Not in a pool')}</div></div></li>` : ''}
        ${loose.map((x) => diskRow(x, true, d.minutes)).join('')}
      </ul>` : `<p class="muted">${t('There are no hard disks in this server.')}</p>`}`;
    if (scrollToSleep) { scrollToSleep = false; box.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    box.onchange = async (e) => {
      const def = e.target.closest('[data-sleep-default]'), one = e.target.closest('[data-sleep-disk]'), pool = e.target.closest('[data-sleep-pool]');
      if (!def && !one && !pool) return;
      const v = (el) => (el.value === '' ? null : Number(el.value));
      try {
        await api.post('/api/spindown', def ? { minutes: Number(def.value) } : pool ? { pools: { [pool.dataset.sleepPool]: v(pool) } } : { disks: { [one.dataset.sleepDisk]: v(one) } });
        toast(t('Saved.'));
        sleepSection(box);
      } catch (ex) { toast(tr(ex.message), true); }
    };
    box.onclick = async (e) => {
      const b = e.target.closest('[data-sleep-now], [data-sleep-pool-now]'); if (!b) return;
      b.disabled = true;
      try {
        if (b.dataset.sleepPoolNow) { await api.post('/api/spindown/pools/' + encodeURIComponent(b.dataset.sleepPoolNow) + '/sleep', {}); toast(t('The disks of {name} are going to sleep.', { name: b.dataset.sleepPoolNow })); }
        else { await api.post('/api/spindown/' + encodeURIComponent(b.dataset.sleepNow) + '/sleep', {}); toast(t('{name} is going to sleep.', { name: b.dataset.sleepNow })); }
        sleepSection(box);
      } catch (ex) { toast(tr(ex.message), true); b.disabled = false; }
    };
  }
  // A failed disk replaced by a new one: rebuild right away (lib/replace.js), or wait for *Start rebuild* in Storage.
  async function rebuildSection(box) {
    let cur;
    try { cur = await api.get('/api/settings'); } catch (e) { box.innerHTML = ''; return; }
    if (!box.isConnected) return;
    box.innerHTML = `<h2 class="pane-title">${t('Replacing a disk')} ${hint(t('When a disk of a pool is gone and you put a new one in, MajaOS can use the new disk right away. Everything on it is erased. Off: Storage shows the new disk and the rebuild starts when you click Start rebuild, so you can test the disk first.'))}</h2>
      <ul class="rows"><li><div><label class="check"><input type="checkbox" data-auto-rebuild${cur.autoRebuild ? ' checked' : ''}> ${t('Rebuild automatically with a new disk')}</label></div></li></ul>`;
    $('[data-auto-rebuild]', box).addEventListener('change', async (e) => {
      try { await api.post('/api/settings', { autoRebuild: e.target.checked }); toast(t('Saved.')); }
      catch (ex) { toast(tr(ex.message), true); e.target.checked = !e.target.checked; }
    });
  }
  async function storagePane(el) {
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let d;
    try { d = await api.get('/api/storage-paths'); }
    catch (e) { el.innerHTML = `<p class="lead">${t('The storage locations could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    if (settingsTab() !== 'storage') return;
    const poolOf = (dir) => (dir ? d.pools.find((p) => dir === p.mountpoint || dir.startsWith(p.mountpoint + '/')) : null);
    const where = (k) => (d.paths[k] ? `<code>${esc(d.paths[k])}</code>${d.exists[k] ? dirLink(d.paths[k]) : ` <span class="pill warn">${t('does not exist')}</span>`}` : `<span class="muted">${t('Not set yet')}</span>`);
    const select = (k) => {
      const cur = poolOf(d.paths[k]);
      return `<select class="field sm" data-sp-pool="${k}" aria-label="${t('Pool')}">${d.pools.map((p) => `<option value="${esc(p.name)}"${cur && cur.name === p.name ? ' selected' : ''}>${esc(p.name)} · ${esc(t('{size} free', { size: bytes(p.free) }))}</option>`).join('')}</select>`;
    };
    const busy = d.migration && d.migration.state === 'running';
    // help: what is visible (e.g. which apps use it); tip: the explanation behind the ?.
    const row = (k, title, help, btn, tip) => `<li>
        <div><div class="row-title">${title}${tip ? ' ' + hint(tip) : ''}</div><div class="row-sub">${where(k)}</div>${help ? `<div class="row-sub">${help}</div>` : ''}</div>
        <div class="row-side btn-row">${d.pools.length ? select(k) + `<button class="btn sm${k === 'appdata' ? ' primary' : ''}" type="button" data-sp-save="${k}"${busy ? ' disabled' : ''}>${btn}</button>` : ''}
          <button class="btn sm" type="button" data-sp-own="${k}"${busy ? ' disabled' : ''}>${t('Existing folder…')}</button></div>
        <form class="inline-form user-edit" data-sp-form="${k}" hidden>
          <input class="field" name="path" spellcheck="false" autocomplete="off" value="${esc(d.paths[k] || '')}" placeholder="/tank/${esc(d.folders[k] || '')}" aria-label="${t('Folder on the server')}">
          <button class="btn sm primary" type="submit">${t('Use this folder')}</button>
          ${hint(t('Nothing moves: MajaOS uses this folder from now on.'))}</form></li>`;
    const appsText = d.apps.length ? t('Used by: {list}', { list: esc(d.apps.map((a) => a.project).join(', ')) }) : t('No apps yet.');
    el.innerHTML = `
      ${paneHint(t('Where MajaOS keeps your data. A new pool gets the folders appdata, media, backups, vms and isos.'))}
      ${d.pools.length ? '' : `<p class="lead">${t('There is no pool yet. Create one in Storage.')} <button class="btn sm" type="button" data-open="storage">${t('Open storage')}</button></p>`}
      <ul class="rows">
        ${row('appdata', t('App data'), appsText + (d.manual.length ? ' · ' + t('Not moved (no compose file on the server): {list}', { list: esc(d.manual.join(', ')) }) : ''), t('Move'))}
        ${row('vms', t('VM disks'), '', t('Save'), t('New VMs go here. Existing VM disks stay where they are.'))}
        ${row('isos', t('ISOs and disk images'), '', t('Save'), t('Put installation ISOs here, e.g. through a shared folder.'))}
        ${row('shares', t('Shared folders for apps'), '', t('Save'), t('/mnt/user/… from the app store becomes this folder.'))}
      </ul>
      <div id="spMig"></div>
      <div id="spRebuild"></div>
      <div id="spSleep"></div>`;
    rebuildSection($('#spRebuild', el));
    sleepSection($('#spSleep', el));
    const mig = $('#spMig', el);
    const drawMig = (m) => {
      if (!m) { mig.innerHTML = ''; return; }
      const pct = m.step === 'copy' ? m.percent : m.state === 'done' ? 100 : null;
      mig.innerHTML = `<h2 class="pane-title">${t('Moving app data')}</h2>
        <p class="${m.state === 'failed' ? 'temp-bad' : m.state === 'done' ? 'temp-ok' : ''}">${esc(m.state === 'failed' ? t('Failed: {error}', { error: tr(m.error) }) : m.state === 'done' ? t('Done: the app data is now in {dir}.', { dir: m.to }) : t(MIGRATE_STEPS[m.step] || m.step) + '…')}</p>
        ${pct != null ? `<div class="bar"><span style="width:${pct}%"></span></div>` : ''}
        <pre class="logs">${esc((m.lines || []).map(tr).join('\n'))}</pre>`;
    };
    drawMig(d.migration);
    // Follow the progress while a move is running.
    const follow = async () => {
      while (settingsTab() === 'storage' && setWin.open) {
        let r; try { r = await api.get('/api/storage-paths/migration'); } catch (e) { await new Promise((ok) => setTimeout(ok, 3000)); continue; }
        if (!mig.isConnected) return;
        drawMig(r.migration);
        if (!r.migration || r.migration.state !== 'running') { if (r.migration && r.migration.state === 'done') { toast(t('The app data has been moved.')); loadApps().catch(() => {}); } storagePaneKeep(el); return; }
        await new Promise((ok) => setTimeout(ok, 1500));
      }
    };
    // Afterwards refresh the list, but keep the report.
    const storagePaneKeep = async (box) => {
      const keep = mig.innerHTML; await storagePane(box); const m2 = $('#spMig', box); if (m2 && !m2.innerHTML) m2.innerHTML = keep;
    };
    if (busy) follow();
    // Point to an existing folder (e.g. where your app data already is): nothing moves.
    $$('[data-sp-form]', el).forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const kind = f.dataset.spForm, dir = f.elements.path.value.trim();
      await withBusy($('[type=submit]', f), async () => {
        try { await api.post('/api/storage-paths', { kind, path: dir }); toast(t('MajaOS now uses {dir}.', { dir })); storagePane(el); }
        catch (ex) { toast(ex.message, true); }
      });
    }));
    el.onclick = async (e) => {
      const own = e.target.closest('[data-sp-own]');
      if (own) { const f = $(`[data-sp-form="${own.dataset.spOwn}"]`, el); f.hidden = !f.hidden; if (!f.hidden) f.elements.path.focus(); return; }
      const b = e.target.closest('[data-sp-save]'); if (!b) return;
      const kind = b.dataset.spSave, pool = $(`[data-sp-pool="${kind}"]`, el).value, p = d.pools.find((x) => x.name === pool);
      const cur = poolOf(d.paths[kind]);
      if (cur && cur.name === pool && d.exists[kind]) { toast(t('This is already on {pool}.', { pool })); return; }
      if (kind === 'appdata') {
        const to = p.mountpoint + '/appdata';
        const ok = d.paths.appdata && d.exists.appdata ? await ask(t('Move app data from {from} to {to}? {apps}Everything is copied; the old folder stays until you remove it yourself.', {
          from: d.paths.appdata, to, apps: d.apps.length ? t('These apps stop until copying is done: {list}. ', { list: d.apps.map((a) => a.project).join(', ') }) : '' }), t('Move')) : true;
        if (!ok) return;
        await withBusy(b, async () => {
          try {
            const r = await api.post('/api/storage-paths', { kind, pool });
            if (r.started) { drawMig(r.migration); $$('[data-sp-save]', el).forEach((x) => { x.disabled = true; }); follow(); }
            else { toast(t('App data now goes to {dir}.', { dir: to })); storagePane(el); }
          } catch (ex) { toast(ex.message, true); }
        });
        return;
      }
      await withBusy(b, async () => {
        try { await api.post('/api/storage-paths', { kind, pool }); toast(t('Saved.')); storagePane(el); }
        catch (ex) { toast(ex.message, true); }
      });
    };
  }

  // Time zones for a <select>, grouped per continent (Europe/Brussels → Europe).
  function zoneOptions(zones, selected) {
    const groups = {};
    zones.forEach((z) => { const g = z.includes('/') ? z.split('/')[0] : t('Other'); (groups[g] = groups[g] || []).push(z); });
    return Object.entries(groups).map(([g, list]) => `<optgroup label="${esc(g)}">${list.map((z) =>
      `<option value="${esc(z)}"${z === selected ? ' selected' : ''}>${esc(z.replace(/_/g, ' '))}</option>`).join('')}</optgroup>`).join('');
  }

  /* --- General: date, time and time zone of the server */
  async function dateTimeSection(box) {
    let d;
    try { d = await api.get('/api/datetime'); }
    catch (e) { box.innerHTML = `<h2 class="pane-title">${t('Date and time')}</h2><p class="form-error">${esc(e.message)}</p>`; return; }
    if (!box.isConnected) return;
    const offset = d.now - Date.now(); // difference between the server's clock and this computer's
    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const zoneOpts = zoneOptions(d.timezones, d.timezone);
    const pad = (n) => String(n).padStart(2, '0');
    // Value for <input type="datetime-local"> in the server's time zone.
    const localValue = (ms, tz) => {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
      return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
    };
    const sync = d.ntp == null ? '' : d.ntp
      ? (d.synced ? `<span class="pill ok">${d.server ? t('In sync with {server}', { server: esc(d.server) }) : t('Synchronized')}</span>` : `<span class="pill warn">${t('Not synchronized yet')}</span>`)
      : `<span class="pill">${t('Set manually')}</span>`;
    const skew = Math.abs(offset) > 120000 ? `<p class="small" style="color:var(--warn)">${t('The clocks of the server and this computer differ by {n} minutes.', { n: Math.round(Math.abs(offset) / 60000) })}</p>` : '';
    box.innerHTML = `
      <h2 class="pane-title">${t('Date and time')} ${hint(t('The server\'s clock. Apps from the app store get the same time zone (TZ).'))}</h2>
      <div class="dt-now"><div><div class="dt-clock" id="dtClock"></div><div class="muted small" id="dtDate"></div></div>${sync}</div>
      ${skew}
      <form class="form dt-form" id="dtForm">
        <label class="fld"><span>${t('Time zone')}</span>
          <select class="field" name="timezone"${d.editable ? '' : ' disabled'}>${zoneOpts}</select></label>
        ${browserTz && browserTz !== d.timezone && d.timezones.includes(browserTz) ? `<p class="small" style="margin-top:-4px"><button class="link-btn" type="button" data-tz="${esc(browserTz)}">${t('Use {zone}, the time zone of this computer', { zone: esc(browserTz.replace(/_/g, ' ')) })}</button></p>` : ''}
        <label class="check"><input type="checkbox" name="ntp"${d.ntp ? ' checked' : ''}${d.editable ? '' : ' disabled'}> ${t('Set time automatically over the internet (NTP)')}</label>
        <div data-dt="ntp"${d.ntp ? '' : ' hidden'}>
          <label class="fld"><span>${t('Time servers')} ${hint(t('Leave empty for the Debian default. Or use e.g. be.pool.ntp.org or your router\'s address. Separate multiple servers with a space.'))}</span>
            <input class="field" name="servers" value="${esc(d.servers.join(' '))}" spellcheck="false" autocomplete="off"
              placeholder="${esc(d.defaultServers.length ? t('Default: {list}', { list: d.defaultServers.slice(0, 2).join(', ') + (d.defaultServers.length > 2 ? ', …' : '') }) : t('Debian default'))}"></label>
        </div>
        <div data-dt="manual"${d.ntp ? ' hidden' : ''}>
          <label class="fld"><span>${t('Date and time')}</span>
            <input class="field" type="datetime-local" name="time" value="${localValue(d.now, d.timezone)}"></label>
          <p class="small"><button class="link-btn" type="button" data-dt-now>${t('Use this computer\'s time')}</button></p>
        </div>
        ${d.editable ? '' : `<p class="muted small">${t('timedatectl is not available on this server.')}</p>`}
        <p class="form-error" role="alert" id="dtErr"></p>
        <div class="btn-row"><button class="btn primary" type="submit"${d.editable ? '' : ' disabled'}>${t('Save')}</button></div>
      </form>`;
    const F = $('#dtForm', box).elements;
    let timeTouched = false;
    const tick = () => {
      if (!box.isConnected) return;
      const now = new Date(Date.now() + offset), tz = d.timezone;
      $('#dtClock', box).textContent = now.toLocaleTimeString(LOCALE, { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', ...clockOpts() });
      const ds = now.toLocaleDateString(LOCALE, { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      $('#dtDate', box).textContent = ds.charAt(0).toUpperCase() + ds.slice(1) + ' · ' + tz.replace(/_/g, ' ');
    };
    clearInterval(netTimer); tick(); netTimer = setInterval(tick, 1000);
    box.onchange = (e) => {
      if (e.target.name === 'ntp') { $('[data-dt="ntp"]', box).hidden = !F.ntp.checked; $('[data-dt="manual"]', box).hidden = F.ntp.checked; }
      if (e.target.name === 'time') timeTouched = true;
      if (e.target.name === 'timezone' && !timeTouched) F.time.value = localValue(Date.now() + offset, F.timezone.value);
    };
    box.onclick = (e) => {
      const tz = e.target.closest('[data-tz]');
      if (tz) { F.timezone.value = tz.dataset.tz; F.timezone.dispatchEvent(new Event('change', { bubbles: true })); tz.parentNode.remove(); return; }
      if (e.target.closest('[data-dt-now]')) { F.time.value = localValue(Date.now(), F.timezone.value); timeTouched = true; }
    };
    $('#dtForm', box).addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button[type="submit"]', e.target), err = $('#dtErr', box);
      const body = { timezone: F.timezone.value, ntp: F.ntp.checked };
      if (F.ntp.checked) body.servers = F.servers.value;
      else if (timeTouched || !d.ntp) body.time = F.time.value;
      err.textContent = ''; btn.disabled = true;
      try { await api.post('/api/datetime', body); toast(t('Date and time saved.')); dateTimeSection(box); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
  }

  // Remote access: a temporary Cloudflare address, a Cloudflare tunnel token, or an own tunnel or reverse proxy
  // (only the public address). Share links and the MCP instructions use that address.
  async function remoteSection(box) {
    let r;
    try { r = await api.get('/api/remote'); } catch (e) { box.innerHTML = `<p class="muted small">${esc(e.message)}</p>`; return; }
    const port = Number(S.config.port) || 80;
    const local = `http://127.0.0.1:${port}`;
    const code = (x) => `<code>${esc(x)}</code>`;
    const draw = (mode) => {
      const linked = r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a>` : '';
      const state = r.mode === 'off' ? ''
        : r.mode === 'quick' && !r.url ? `<p class="notice">${t('Waiting for the address…')}</p>`
        : `<p class="notice${r.mode !== 'proxy' && !r.running ? ' warn' : ''}"><span>${r.mode !== 'proxy' && !r.running ? t('The tunnel is not running. Check the token and the address, then save again.') : t('Public address: {url}', { url: linked })}</span></p>`;
      box.innerHTML = `
        <h2 class="pane-title">${t('Remote access')}</h2>
        <p class="muted small" style="margin-bottom:12px">${t('Open MajaOS from the internet without forwarding a port on your router. Share links use this address.')}</p>
        ${state}
        <form class="form" id="remoteForm" novalidate>
          <label class="fld" style="max-width:420px"><span>${t('How')}</span><select class="field" name="mode">
            <option value="off"${mode === 'off' ? ' selected' : ''}>${t('Off')}</option>
            <option value="quick"${mode === 'quick' ? ' selected' : ''}${r.installed ? '' : ' disabled'}>${t('Temporary address (Cloudflare, no account)')}</option>
            <option value="token"${mode === 'token' ? ' selected' : ''}${r.installed ? '' : ' disabled'}>${t('Cloudflare tunnel with a token')}</option>
            <option value="proxy"${mode === 'proxy' ? ' selected' : ''}>${t('My own tunnel or reverse proxy')}</option>
          </select></label>
          ${r.installed ? '' : `<p class="muted small">${t('Remote access is not installed yet. Update MajaOS, or run the installer again.')}</p>`}
          ${mode === 'quick' ? `<p class="muted small">${t('A temporary address is free and needs no account. It changes when you turn it off or when the server restarts, so a link you already sent stops working.')}</p>` : ''}
          ${mode === 'token' ? `
            <p class="muted small">${t('Create a tunnel at Cloudflare and paste the token here. Then type the address you gave that tunnel, for example https://home.example.com.')}</p>
            <p class="muted small">${t('At Cloudflare, set the service of the route to {url} (HTTP, not HTTPS).', { url: code(local) })}</p>
            <label class="fld"><span>${t('Tunnel token')}</span><input class="field" type="password" name="token" autocomplete="off" spellcheck="false"
              placeholder="${r.hasToken ? t('Saved. Paste a new one to replace it.') : ''}"></label>` : ''}
          ${mode === 'proxy' ? `
            <p class="muted small">${t('MajaOS starts nothing itself. Type the address people use from the internet; share links and the MCP instructions use it.')}</p>
            <p class="muted small">${t('Point the proxy at {local} when it runs on this server. From another machine use {remote} and turn off its certificate check, because MajaOS has its own certificate.', { local: code(local), remote: code('https://' + location.hostname) })}</p>` : ''}
          ${mode === 'token' || mode === 'proxy' ? `
            <label class="fld" style="max-width:420px"><span>${t('Public address')}</span><input class="field" name="address" value="${esc(r.address || '')}" placeholder="https://home.example.com" autocomplete="off" spellcheck="false"></label>` : ''}
          <p class="form-error" role="alert"></p>
          <div class="btn-row"><button class="btn primary" type="submit">${mode === 'off' ? t('Save') : t('Save and turn on')}</button></div>
        </form>`;
      const form = $('#remoteForm', box);
      form.elements.mode.addEventListener('change', () => draw(form.elements.mode.value));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('button[type="submit"]', form); btn.disabled = true;
        const f = form.elements;
        try {
          r = await api.post('/api/remote', { mode: f.mode.value, token: f.token ? f.token.value : undefined, address: f.address ? f.address.value : undefined });
          toast(t('Saved.'));
          draw(r.mode || 'off');
        } catch (ex) { $('.form-error', form).textContent = ex.message; btn.disabled = false; }
      });
    };
    draw(r.mode || 'off');
  }

  // Settings → Network, like ZimaOS: the server on top, then a card per network card with what it has now, and its
  // settings to change right there. Reset sits apart at the bottom.
  const NET_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="13" rx="2"/><path d="M8 17v3M16 17v3M8 9h1M11 9h2M15 9h1M8 12h8"/></svg>';
  const SERVER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/></svg>';
  const speedText = (s) => (s ? (s >= 1000 ? nf.format(s / 1000) + ' Gbit/s' : s + ' Mbit/s') : null);
  async function networkPane(el) {
    el.onchange = null;
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let n;
    try { n = await api.get('/api/network'); }
    catch (e) { el.innerHTML = `<p class="lead">${t('The network settings could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    if (settingsTab() !== 'network') return;
    const linkOf = (name) => n.links.find((l) => l.name === name) || null;
    // What a card has now: its own addresses, or those of the bridge it is in.
    const now = (card) => {
      const l = linkOf(card) || { name: card };
      // Up the chain: card → bond → bridge.
      let br = null;
      for (let m = l.master, i = 0; m && i < 3; i++) { const x = linkOf(m); if (!x) break; br = x; m = x.master; }
      const src = br || l;
      return { link: l, bridge: br, ipv4: src.ipv4 || [], gateway: src.gateway || null };
    };
    const bond = n.bond;
    const gwCard = n.physical.find((p) => now(p).gateway);
    const row = (k, v) => (v ? `<div class="net-kv"><span>${esc(k)}</span><b>${v}</b></div>` : '');
    const cardHtml = (card) => {
      const c = n.cards ? n.cards[card] : null, x = now(card), l = x.link;
      // A card in the bond: its own cable counts (the bond is up as long as one of its cards has one).
      const connected = c && c.bond ? l.up : l.up || (x.bridge && x.bridge.up);
      const ip = x.ipv4.map((a) => esc(a.address)).join('<br>');
      const how = c ? (c.mode === 'static' ? t('Fixed address') : t('Automatic (DHCP)')) : t('Not used');
      return `<article class="net-card${connected ? ' on' : ''}" data-card="${esc(card)}">
        <header class="net-head">
          <span class="net-ico">${NET_ICON}</span>
          <div class="net-title"><h3>${esc(card)}${card === gwCard ? ` <span class="pill ok">${t('Internet')}</span>` : ''}</h3>
            <p class="row-sub">${esc([speedText(l.speed), l.mac].filter(Boolean).join(' · '))}</p></div>
          <span class="pill ${connected ? 'ok' : ''}">${connected ? t('Connected') : t('No cable')}</span>
        </header>
        <div class="net-body">
          ${row(t('IP address'), ip || '–')}
          ${row(t('Gets its address'), esc(how))}
          ${row(t('Gateway'), x.gateway ? esc(x.gateway) : '')}
          ${c ? row(t('DNS servers'), c.dns.length ? esc(c.dns.join(', ')) : c.mode === 'dhcp' ? esc(t('From your router')) : '') : ''}
          ${c && c.bridge ? row(t('For VMs'), esc(t('Bridge {name}', { name: c.bridgeName }))) : ''}
          ${c && c.bond ? row(t('Ports together'), esc(bond && bond.active === card ? t('Carries the traffic now') : t('Standby: takes over when the other port loses its cable'))) : ''}
        </div>
        ${n.editable ? `<div class="btn-row net-actions"><button class="btn" type="button" data-net-edit="${esc(card)}"${n.pending ? ' disabled' : ''}>${t('Change')}</button></div>` : ''}
        <div class="net-edit" hidden></div>
      </article>`;
    };
    el.innerHTML = `
      <div id="netPending"></div>
      <section class="net-card net-server">
        <header class="net-head">
          <span class="net-ico">${SERVER_ICON}</span>
          <div class="net-title"><h3>${t('This server')}</h3><p class="row-sub">${esc(t('DNS servers: {list}', { list: n.dns.join(', ') || '–' }))}</p></div>
        </header>
        <form class="inline-form" id="hostForm">
          <label class="fld" style="flex:1"><span>${t('Hostname')} ${hint(t('The name of the server in your network. The connection keeps working.'))}</span>
            <input class="field" name="hostname" value="${esc(n.hostname)}" maxlength="63" autocomplete="off" spellcheck="false"></label>
          <button class="btn" type="submit">${t('Save')}</button>
        </form>
      </section>
      <div class="section-head"><h2>${t('Network cards')}</h2></div>
      ${!n.editable ? `<p class="notice">${t('This network is managed by {who}. MajaOS can only change it when Debian uses ifupdown (/etc/network/interfaces), the default for a server without a desktop.', { who: esc(n.manager || t('another program')) })}</p>` : ''}
      <div class="net-cards">${n.physical.map(cardHtml).join('') || `<p class="muted">${t('No network cards found.')}</p>`}</div>
      ${n.editable && n.physical.length > 1 ? `<section class="net-card net-bond" id="netBond">
        <div><h3>${t('Use the ports together')} ${hint(t('All chosen ports become one connection to your home network. Plug the cable into any of them, or into several: the server keeps the same MAC address and so the same address from your router, and VMs and apps with their own address keep their network. One port carries the traffic; when its cable goes, another takes over within a second. Two cables to the same switch never make a loop.'))}</h3>
          ${bond ? `<p class="row-sub">${esc(t('{cards} are used together. {active} carries the traffic now.', { cards: bond.cards.join(', '), active: bond.active || t('none') }))}</p>`
            : `<div class="bond-picks">${n.physical.map((p) => `<label class="check"><input type="checkbox" data-bond-card="${esc(p)}" checked> ${esc(p)}</label>`).join('')}</div>
              ${n.canBond ? '' : `<p class="notice">${t('The package ifenslave is missing. Update MajaOS (Settings → Software update), or run on the server: apt install ifenslave')}</p>`}`}</div>
        <button class="btn" type="button" id="bondBtn"${n.pending || (!bond && !n.canBond) ? ' disabled' : ''}>${bond ? t('Stop using them together') : t('Use together')}</button>
      </section>` : ''}
      <div id="remoteBox"></div>
      ${n.editable ? `<section class="net-card net-reset">
        <div><h3>${t('Reset network settings')} ${hint(t('Can\'t reach the page at all? On the server\'s own screen: node /opt/majaos/lib/network.js --reset'))}</h3>
          <p class="row-sub">${t('Back to how a new installation starts: the card to your home network in bridge br0 with DHCP, every other card with DHCP. Fixed addresses go.')}</p></div>
        <button class="btn danger" type="button" id="netReset"${n.pending ? ' disabled' : ''}>${t('Reset')}</button>
      </section>` : ''}`;
    remoteSection($('#remoteBox', el));

    const hostForm = $('#hostForm', el);
    hostForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button', hostForm); btn.disabled = true;
      try {
        const r = await api.post('/api/network/hostname', { hostname: hostForm.elements.hostname.value });
        toast(t('The hostname is now {name}.', { name: r.hostname })); loadOverview().catch(() => {});
        // The certificate has the new name: reload, so the browser doesn't mix the old and the new one.
        if (r.certRenewed) { toast(t('The certificate now has the new name. The page reloads.')); setTimeout(() => location.reload(), 2000); }
      }
      catch (ex) { toast(ex.message, true); }
      btn.disabled = false;
    });

    // Changing a card: in the card itself, one at a time.
    const closeEdit = (art) => { const box = $('.net-edit', art); box.hidden = true; box.innerHTML = ''; $('.net-actions', art).hidden = false; art.classList.remove('editing'); };
    const openEdit = (art) => {
      $$('.net-card.editing', el).forEach(closeEdit);
      const card = art.dataset.card;
      const c = (n.cards && n.cards[card]) || { mode: 'dhcp', address: '', gateway: '', dns: [], bridge: false };
      // A fixed address starts from what DHCP gave, so you only change what you want.
      const x = now(card), cur = x.ipv4[0] ? x.ipv4[0].address : '';
      const box = $('.net-edit', art);
      art.classList.add('editing'); $('.net-actions', art).hidden = true; box.hidden = false;
      box.innerHTML = `<form class="form" novalidate>
        <div class="seg kind-seg" role="radiogroup" aria-label="${t('Gets its address')}">
          <button type="button" role="radio" data-mode="dhcp" aria-checked="${c.mode !== 'static'}">${t('Automatic (DHCP)')}</button>
          <button type="button" role="radio" data-mode="static" aria-checked="${c.mode === 'static'}">${t('Fixed address')}</button></div>
        <p class="muted small" data-dhcp>${t('Your router gives the address. Reserve one for this card\'s MAC address in your router to keep it the same.')}</p>
        <div class="fld-row" data-static>
          <label class="fld"><span>${t('IP address and netmask')} ${hint(t('/24 means netmask 255.255.255.0, which fits most home networks.'))}</span>
            <input class="field" name="address" value="${esc(c.address || cur)}" placeholder="192.168.1.10/24" spellcheck="false"></label>
          <label class="fld"><span>${t('Gateway')} ${hint(t('Usually the address of your router.'))}</span>
            <input class="field" name="gateway" value="${esc(c.gateway || x.gateway || '')}" placeholder="192.168.1.1" spellcheck="false"></label>
        </div>
        <label class="toggle" data-dhcp>
          <input type="checkbox" role="switch" name="ownDns"${c.mode === 'dhcp' && c.dns.length ? ' checked' : ''}>
          <span class="toggle-ui" aria-hidden="true"></span>
          <span><b>${t('Own DNS servers')}</b><span class="muted small">${t('The address still comes from your router; the DNS servers are the ones you fill in, e.g. a Pi-hole or 1.1.1.1.')}</span></span>
        </label>
        <label class="fld" data-dns><span>${t('DNS servers')} ${hint(t('Separated by commas.'))}</span>
          <input class="field" name="dns" value="${esc((c.dns.length ? c.dns : n.dns).join(', '))}" placeholder="192.168.1.1, 1.1.1.1" spellcheck="false"></label>
        <label class="toggle"${c.bond ? ' hidden' : ''}>
          <input type="checkbox" role="switch" name="bridge"${c.bridge ? ' checked' : ''}>
          <span class="toggle-ui" aria-hidden="true"></span>
          <span><b>${t('VMs in your home network')}</b><span class="muted small">${t('Puts this card in bridge br0. New VMs use it and get an address from your router.')}</span></span>
        </label>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Apply')}</button><button class="btn" type="button" data-net-cancel>${t('Cancel')}</button>
          ${hint(t('After applying you have 2 minutes to confirm. If you do not confirm, e.g. because the server became unreachable, MajaOS restores the old settings by itself.'))}</div>
      </form>`;
      const form = $('form', box);
      let mode = c.mode === 'static' ? 'static' : 'dhcp';
      const sync = () => {
        $$('[data-mode]', form).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
        $$('[data-static]', form).forEach((x2) => { x2.hidden = mode !== 'static'; });
        $$('[data-dhcp]', form).forEach((x2) => { x2.hidden = mode === 'static'; });
        $('[data-dns]', form).hidden = mode !== 'static' && !form.elements.ownDns.checked;
      };
      sync();
      $$('[data-mode]', form).forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; sync(); }));
      form.elements.ownDns.addEventListener('change', () => { sync(); if (form.elements.ownDns.checked) form.elements.dns.focus(); });
      $('[data-net-cancel]', form).addEventListener('click', () => closeEdit(art));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = $('.form-error', form), btn = $('[type=submit]', form); err.textContent = '';
        const ownDns = mode === 'static' || form.elements.ownDns.checked;
        if (mode === 'dhcp' && ownDns && !form.elements.dns.value.trim()) { err.textContent = t('Fill in at least one DNS server, e.g. your router or 1.1.1.1.'); form.elements.dns.focus(); return; }
        const body = { interface: card, mode, address: form.elements.address.value.trim(), gateway: form.elements.gateway.value.trim(),
          dns: ownDns ? form.elements.dns.value : '', bridge: form.elements.bridge.checked };
        if (!(await ask(t('Apply the network settings? The connection drops for a moment. Then confirm within 2 minutes, or the old settings come back.'), t('Apply')))) return;
        btn.disabled = true;
        try {
          const r = await api.post('/api/network', body);
          const newUrl = r.address && r.address !== location.hostname ? location.protocol + '//' + r.address + (location.port ? ':' + location.port : '') + '/#settings/network' : null;
          closeEdit(art);
          renderPending(el, r.pending, newUrl, body.mode === 'dhcp');
        } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
      });
      const first = $('[aria-checked="true"]', form); if (first) first.focus();
    };
    $$('[data-net-edit]', el).forEach((b) => b.addEventListener('click', () => openEdit(b.closest('.net-card'))));

    const bondBtn = $('#bondBtn', el);
    if (bondBtn) bondBtn.addEventListener('click', async () => {
      let body;
      if (bond) {
        if (!(await ask(t('Stop using the ports together? br0 goes back on the port that carries the traffic now; the other ports get their own address via DHCP. The connection drops for a moment; then confirm within 2 minutes, or the old settings come back.'), t('Stop')))) return;
        body = { enabled: false };
      } else {
        const cards = $$('[data-bond-card]', el).filter((x) => x.checked).map((x) => x.dataset.bondCard);
        if (cards.length < 2) { toast(t('Choose at least two network cards to use together.'), true); return; }
        if (!(await ask(t('Use {cards} together? Their own settings go: they all carry br0, with the address the server has now. The connection drops for a moment; then confirm within 2 minutes, or the old settings come back.', { cards: cards.join(', ') }), t('Use together')))) return;
        body = { enabled: true, cards };
      }
      bondBtn.disabled = true;
      try { const r = await api.post('/api/network/bond', body); renderPending(el, r.pending, null, true); }
      catch (ex) { toast(tr(ex.message), true); bondBtn.disabled = false; }
    });

    const resetBtn = $('#netReset', el);
    if (resetBtn) resetBtn.addEventListener('click', async () => {
      if (!(await ask(t('Reset the network settings? Every card gets its address from your router (DHCP) and fixed addresses go. The connection drops for a moment; then confirm within 2 minutes, or the old settings come back.'), t('Reset')))) return;
      resetBtn.disabled = true;
      try { const r = await api.post('/api/network/reset', {}); renderPending(el, r.pending, null, true); }
      catch (ex) { toast(ex.message, true); resetBtn.disabled = false; }
    });
    if (n.pending) renderPending(el, n.pending, null, false);
  }

  // Waiting for confirmation, with a countdown. Meanwhile the page asks for the state (also at a new address).
  function renderPending(el, p, newUrl, dhcp) {
    const box = $('#netPending', el); if (!box) return;
    $$('[data-net-edit], #netReset', el).forEach((b) => { b.disabled = true; });
    box.innerHTML = `<div class="notice warn">
      <p><b>${t('New network settings are active.')}</b> ${t('Does everything work? Then confirm them. Otherwise they are restored in')} <b id="netLeft"></b>.</p>
      ${newUrl ? `<p>${t('The server\'s address changes. Open')} <a href="${esc(newUrl)}">${esc(newUrl)}</a> ${t('and confirm there (you may have to sign in again).')}</p>` : ''}
      ${dhcp ? `<p>${t('With DHCP your router picks the address. Look it up in your router if this page is no longer reachable.')}</p>` : ''}
      <div class="btn-row"><button class="btn primary" type="button" id="netConfirm">${t('Confirm')}</button><button class="btn" type="button" id="netRevert">${t('Restore now')}</button></div></div>`;
    const tick = () => {
      const left = Math.max(0, Math.ceil((p.until - Date.now()) / 1000));
      const lbl = $('#netLeft', box); if (lbl) lbl.textContent = t('{n} s', { n: left });
      if (!left) { clearInterval(netTimer); setTimeout(() => location.hash === '#settings/network' && showSettings(), 4000); }
    };
    clearInterval(netTimer); tick(); netTimer = setInterval(tick, 1000);
    $('#netConfirm', box).addEventListener('click', async () => {
      try { await api.post('/api/network/confirm'); clearInterval(netTimer); toast(t('Network settings confirmed.')); showSettings(); }
      catch (ex) { toast(ex.message, true); }
    });
    $('#netRevert', box).addEventListener('click', async () => {
      try { await api.post('/api/network/revert'); clearInterval(netTimer); toast(t('The old network settings have been restored.')); showSettings(); }
      catch (ex) { toast(ex.message, true); }
    });
  }

  /* --- Docker networks: custom bridges and networks with their own address in your home network (macvlan/ipvlan) */
  const ipNum = (ip) => ip.split('.').reduce((x, o) => x * 256 + Number(o), 0);
  const numIp = (n) => [16777216, 65536, 256, 1].map((d) => Math.floor(n / d) % 256).join('.');
  // Proposal for the IP range: the second-to-last eighth of the subnet, e.g. 192.168.1.192/27 in a /24.
  function suggestRange(subnet) {
    const m = String(subnet || '').match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/);
    if (!m || Number(m[2]) > 27) return '';
    const size = 2 ** (32 - Number(m[2])), rs = size / 8, base = ipNum(m[1]) - (ipNum(m[1]) % size);
    return numIp(base + size - 2 * rs) + '/' + (Number(m[2]) + 3);
  }
  const NET_HELP = {
    bridge: 'Apps in the same network find each other by name, e.g. http://database:5432. You can leave subnet and gateway empty; Docker then picks them.',
    macvlan: 'Each app gets its own IP and MAC address in your home network, like br0 in Unraid. Note: the server itself cannot reach apps in this network.',
    ipvlan: 'Like macvlan, but all apps share the server\'s MAC address. Choose this if your router or switch has trouble with many MAC addresses. Here too, the server itself cannot reach the apps.',
  };
  const BUILTIN_NET = { bridge: 'For apps without their own network', host: 'The server\'s own network', none: 'No network' };
  // Why the card of an own-address network is wrong (parentIssue in lib/dockernet.js).
  const PARENT_ISSUE = {
    missing: (card) => t('The network card {card} doesn\'t exist anymore, so the apps in this network can\'t be reached.', { card }),
    port: (card, to) => t('{card} is part of {bridge} now, so the apps in this network can\'t be reached.', { card, bridge: to || '?' }),
    nocable: (card) => t('{card} has no cable, so the apps in this network can\'t be reached.', { card }),
  };
  async function dockerNetPane(el) {
    el.onchange = null;
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let d;
    try { d = await api.get('/api/docker-networks'); }
    catch (e) { el.innerHTML = `<p class="lead">${t('The Docker networks could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    if (settingsTab() !== 'docker') return;
    // Three kinds: own addresses in the home network (macvlan/ipvlan), networks you (or MajaOS) made, and networks Docker
    // Compose made for an app's own containers.
    const builtin = d.networks.filter((n) => n.builtin), custom = d.networks.filter((n) => !n.builtin);
    const ownAddr = custom.filter((n) => /^(macvlan|ipvlan)$/.test(n.driver));
    const appNets = custom.filter((n) => !ownAddr.includes(n) && n.compose);
    const mine = custom.filter((n) => !ownAddr.includes(n) && !n.compose);
    const lan = d.parents.find((p) => p.gateway) || d.parents[0] || null;
    const row = (n) => {
      const sub = [n.subnet, n.gateway && t('gateway {ip}', { ip: n.gateway }), n.ipRange && t('addresses from {range}', { range: n.ipRange }),
        n.parent && t('via {name}', { name: n.parent }), n.internal && t('no internet'), n.compose && t('from compose project {name}', { name: n.compose }),
        n.builtin && t(BUILTIN_NET[n.name] || '')].filter(Boolean).join(' · ');
      const apps = n.containers.map((c) => esc(c.name) + (c.ip && n.driver !== 'bridge' ? ' <span class="muted">(' + esc(c.ip) + ')</span>' : '')).join(', ');
      return `<li>
        <div><div class="row-title">${esc(n.name)} <span class="pill">${esc(n.driver || '–')}</span></div>
          <div class="row-sub">${esc(sub)}</div>
          <div class="row-sub">${n.containers.length ? t('Apps: {list}', { list: apps }) : t('No apps yet')}</div>
          ${n.parentIssue ? `<div class="notice warn net-move"><span>${esc(PARENT_ISSUE[n.parentIssue.reason](n.parent, n.parentIssue.moveTo))}</span>
            ${n.parentIssue.moveTo ? `<button class="btn sm primary" type="button" data-net-move="${esc(n.name)}" data-to="${esc(n.parentIssue.moveTo)}">${esc(t('Move to {card}', { card: n.parentIssue.moveTo }))}</button>` : ''}</div>` : ''}
          ${n.shim ? `<label class="check net-shim"><input type="checkbox" data-net-shim="${esc(n.name)}"${n.shim.enabled ? ' checked' : ''}> ${t('The server and its other apps can reach these apps')}
            ${hint(t('Linux never lets a card talk to its own macvlan or ipvlan apps. With this on, the server gets an address of its own in this network (a shim) and routes the apps\' addresses through it, so the server, apps on the host network and apps on other Docker networks can reach them.'))}</label>
            ${n.shim.enabled ? `<div class="row-sub ${n.shim.up ? '' : 'temp-bad'}">${n.shim.up ? esc(n.shim.server ? t('Through {dev} with the server\'s own address {ip}', { dev: n.shim.dev, ip: n.shim.address })
              : t('Through {dev} with the address {ip}', { dev: n.shim.dev, ip: n.shim.address }))
              + (n.shim.mac ? ` · ${t('MAC address')} <code>${esc(n.shim.mac)}</code> ${hint(t('To give this address a reservation in your router (static DHCP), so it never hands it to another device.'))}` : '')
              : esc(t('Not working: {error}', { error: tr(n.shim.error || t('Waiting for the first check…')) }))}</div>` : ''}` : ''}</div>
        <div class="row-side">${n.builtin ? `<span class="muted">${t('built-in')}</span>`
          : `<button class="btn sm danger" type="button" data-net-del="${esc(n.name)}"${n.containers.length ? ` disabled title="${t('Move the apps out of this network first.')}"` : ''}>${t('Remove')}</button>`}</div></li>`;
    };
    el.innerHTML = `
      ${paneHint(t('Choose a network in an app\'s settings (compose form) or when installing from the app store.'))}
      <h2 class="pane-title">${t('Own address in your home network')} ${hint(t('Apps in these networks get an address of their own in your home network, like a separate device (macvlan or ipvlan).'))}</h2>
      <ul class="rows">${ownAddr.map(row).join('') || `<li><span class="muted">${t('None yet. MajaOS creates one when you install an app with Own address in my home network, or create one below.')}</span></li>`}</ul>
      ${d.lanRange ? `<h3 class="pane-sub">${t('Addresses for apps in your home network')} ${hint(t('Apps with their own address in your home network get a fixed address from this range. MajaOS suggests a free one when you install an app, and you can change it. Choose addresses your router doesn\'t hand out via DHCP, so no other device gets them.'))}</h3>
      <form class="form" id="lanRangeForm" novalidate>
        <div class="fld-row">
          <label class="fld"><span>${t('From')}</span><input class="field" name="from" value="${esc(d.lanRange.from)}" spellcheck="false" autocomplete="off" inputmode="decimal"></label>
          <label class="fld"><span>${t('To')}</span><input class="field" name="to" value="${esc(d.lanRange.to)}" spellcheck="false" autocomplete="off" inputmode="decimal"></label>
        </div>
        <p class="muted small">${esc(t('In your home network {subnet}.', { subnet: d.lanRange.subnet }))}${d.lanRange.custom ? '' : ' ' + esc(t('This is the default; change it to fit your router.'))}</p>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Save')}</button>
          ${d.lanRange.custom ? `<button class="btn" type="button" data-range-reset>${t('Use the default')}</button>` : ''}</div>
      </form>` : ''}
      <h2 class="pane-title">${t('Your networks')} ${hint(t('Networks you made here (or MajaOS made, like maja for apps with a fixed address). Apps in the same network find each other by name.'))}</h2>
      <ul class="rows">${mine.map(row).join('') || `<li><span class="muted">${t('No networks of your own yet. Create one below.')}</span></li>`}</ul>
      ${appNets.length ? `<h2 class="pane-title">${t('Networks of apps')} ${hint(t('Docker Compose makes these for the containers of one app. They come and go with the app; change them in the app\'s compose file.'))}</h2>
      <ul class="rows">${appNets.map(row).join('')}</ul>` : ''}
      <h2 class="pane-title">${t('Create network')}</h2>
      <form class="form" id="dnForm" novalidate>
        <div class="fld-row">
          <label class="fld"><span>${t('Name')}</span><input class="field" name="name" maxlength="63" placeholder="${t('e.g. homenet')}" autocomplete="off" spellcheck="false"></label>
          <label class="fld"><span>${t('Type')}</span><select class="field" name="driver">
            <option value="bridge">${t('Bridge (private network between apps)')}</option>
            <option value="macvlan"${d.parents.length ? '' : ' disabled'}>${t('macvlan (own address in your home network)')}</option>
            <option value="ipvlan"${d.parents.length ? '' : ' disabled'}>${t('ipvlan (own address, same MAC address)')}</option></select></label>
        </div>
        <p class="muted small" id="dnHelp"></p>
        <label class="fld" data-own><span>${t('Network card')} ${hint(t('The network card (or bridge br0) connected to your home network.'))}</span><select class="field" name="parent">${d.parents.map((p) =>
          `<option value="${esc(p.name)}"${lan && lan.name === p.name ? ' selected' : ''}>${esc(p.name + (p.subnet ? ' · ' + p.subnet : ''))}</option>`).join('')}</select>
          </label>
        <div class="fld-row">
          <label class="fld"><span>${t('Subnet')}</span><input class="field" name="subnet" spellcheck="false" autocomplete="off">
            <small data-bridge>${t('Empty = Docker picks one.')}</small><small data-own>${t('The subnet of your home network.')}</small></label>
          <label class="fld"><span>${t('Gateway')}</span><input class="field" name="gateway" spellcheck="false" autocomplete="off">
            <small data-bridge>${t('Empty = Docker picks one.')}</small><small data-own>${t('Usually the address of your router.')}</small></label>
        </div>
        <label class="fld" data-own><span>${t('IP range for apps')} ${hint(t('Docker hands out addresses from this range. Pick a part your router does not hand out via DHCP, otherwise addresses can clash.'))}</span><input class="field" name="ipRange" spellcheck="false" autocomplete="off">
          </label>
        <label class="check" data-bridge><input type="checkbox" name="internal"> ${t('No internet (only traffic between the apps in this network)')}</label>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Create')}</button></div>
      </form>
      <h2 class="pane-title">${t('Built-in')}</h2>
      <ul class="rows">${builtin.map(row).join('')}</ul>`;

    el.onchange = async (e) => {
      const box = e.target.closest('[data-net-shim]'); if (!box) return;
      const name = box.dataset.netShim, n = d.networks.find((x) => x.name === name);
      box.checked = !box.checked; // only changes after a yes
      let address = null, server = false;
      if (!n.shim.enabled) {
        const r = await ask(t('Give the server an address of its own in {name}, so it can reach the apps there? Choose an address no other device uses.', { name })
          + (n.shim.mac ? ' ' + t('Its MAC address is {mac}: reserve the address for it in your router.', { mac: n.shim.mac }) : ''), t('Turn on'),
          n.shim.serverAddress ? t('Use the server\'s own address ({ip}) instead (some routers then warn about a duplicate address)', { ip: n.shim.serverAddress }) : null,
          { value: n.shim.address || '', label: t('Address of the server in {name}', { name }), placeholder: n.subnet || '' });
        if (!r) return;
        address = String(r.value || '').trim(); server = !!r.checked;
      } else if (!(await ask(t('Turn this off? The server and its other apps can no longer reach the apps in {name}.', { name }), t('Turn off')))) return;
      box.disabled = true;
      try {
        await api.post('/api/docker-networks/' + encodeURIComponent(name) + '/shim', { enabled: !n.shim.enabled, address, server });
        toast(n.shim.enabled ? t('Turned off for {name}.', { name }) : t('The server can now reach the apps in {name}.', { name }));
        dockerNetPane(el);
      } catch (ex) { toast(tr(ex.message), true); box.disabled = false; }
    };
    const rangeForm = $('#lanRangeForm', el);
    if (rangeForm) {
      const saveRange = async (body, btn) => {
        const errEl = $('.form-error', rangeForm); errEl.textContent = '';
        btn.disabled = true;
        try {
          await api.post('/api/docker-networks/lan-range', body);
          lanInfoP = null; // a new suggestion when installing
          toast(t('Saved. New apps get an address from this range.'));
          dockerNetPane(el);
        } catch (ex) { errEl.textContent = tr(ex.message); btn.disabled = false; }
      };
      rangeForm.addEventListener('submit', (e) => {
        e.preventDefault();
        saveRange({ from: rangeForm.elements.from.value, to: rangeForm.elements.to.value }, $('[type=submit]', rangeForm));
      });
      const reset = $('[data-range-reset]', rangeForm);
      if (reset) reset.addEventListener('click', () => saveRange({ from: '', to: '' }, reset));
    }
    const form = $('#dnForm', el), F = form.elements;
    const parentOf = () => d.parents.find((p) => p.name === F.parent.value) || null;
    let filled = null; // what we filled in ourselves, so we can remove it again with another choice
    const sync = () => {
      const ownIp = F.driver.value !== 'bridge';
      $$('[data-own]', form).forEach((x) => { x.hidden = !ownIp; });
      $$('[data-bridge]', form).forEach((x) => { x.hidden = ownIp; });
      $('#dnHelp', form).textContent = t(NET_HELP[F.driver.value]);
      const p = parentOf();
      const want = ownIp && p ? { subnet: p.subnet || '', gateway: p.gateway || '', ipRange: suggestRange(p.subnet) } : { subnet: '', gateway: '', ipRange: '' };
      for (const k of ['subnet', 'gateway', 'ipRange']) if (!F[k].value || (filled && F[k].value === filled[k])) F[k].value = want[k];
      filled = want;
      F.subnet.placeholder = ownIp ? '192.168.1.0/24' : '172.30.0.0/24';
      F.gateway.placeholder = ownIp ? '192.168.1.1' : '172.30.0.1';
      F.ipRange.placeholder = '192.168.1.192/27';
    };
    F.driver.addEventListener('change', sync); F.parent.addEventListener('change', sync); sync();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', form), btn = $('[type=submit]', form); err.textContent = '';
      if (!F.name.value.trim()) { err.textContent = t('Give the network a name.'); F.name.focus(); return; }
      const ownIp = F.driver.value !== 'bridge';
      const body = { name: F.name.value.trim(), driver: F.driver.value, subnet: F.subnet.value.trim(), gateway: F.gateway.value.trim(),
        ipRange: ownIp ? F.ipRange.value.trim() : '', parent: ownIp ? F.parent.value : '', internal: !ownIp && F.internal.checked };
      btn.disabled = true;
      try { await api.post('/api/docker-networks', body); toast(t('Network {name} created.', { name: body.name })); dockerNetPane(el); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    el.onclick = async (e) => {
      const mv = e.target.closest('[data-net-move]');
      if (mv) {
        const name = mv.dataset.netMove, card = mv.dataset.to;
        if (!(await ask(t('Move {name} to {card}? Docker makes the network again on {card}; the apps in it keep their addresses and lose their connection for a few seconds.', { name, card }), t('Move')))) return;
        mv.disabled = true;
        try { await api.post('/api/docker-networks/' + encodeURIComponent(name) + '/parent', { parent: card }); toast(t('Network {name} is on {card} now.', { name, card })); dockerNetPane(el); }
        catch (ex) { toast(ex.message, true); mv.disabled = false; dockerNetPane(el); }
        return;
      }
      const del = e.target.closest('[data-net-del]');
      if (!del) return;
      const name = del.dataset.netDel;
      if (!(await ask(t('Delete network {name}? No apps use it anymore, so nothing breaks.', { name }), t('Remove')))) return;
      del.disabled = true;
      try { await api.del('/api/docker-networks/' + encodeURIComponent(name)); toast(t('Network {name} deleted.', { name })); dockerNetPane(el); }
      catch (ex) { toast(ex.message, true); del.disabled = false; }
    };
  }

  /* --- VM networks: libvirt networks (NAT or isolated) and the bridges of the server */
  async function vmNetPane(el) {
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let d;
    try { d = await api.get('/api/vm-networks'); }
    catch (e) { el.innerHTML = `<p class="lead">${t('The VM networks could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    if (settingsTab() !== 'vmnet') return;
    const vmsText = (list) => (list.length ? t("VMs: {list}", { list: esc(list.join(', ')) }) : t("No VMs yet"));
    // First free 192.168.1xx.0/24 as a proposal.
    let suggest = '';
    for (let i = 150; i < 250 && !suggest; i++) { const c = '192.168.' + i + '.0/24'; if (!d.networks.some((n) => n.subnet === c)) suggest = c; }
    el.innerHTML = `
      ${paneHint(t('Choose a VM\'s network in Edit → Network, or when creating it.'))}
      <h2 class="pane-title">${t('Home network (bridges)')}</h2>
      <ul class="rows">${d.bridges.map((b) => `<li>
          <div><div class="row-title">${esc(b.name)} <span class="pill ${b.up ? 'ok' : ''}">${t('Bridge')}</span></div>
            <div class="row-sub">${esc(b.address || t('no IP address'))}</div><div class="row-sub">${vmsText(b.vms)}</div></div>
          <div class="row-side"></div></li>`).join('')
        || `<li><span class="muted">${t('No bridge yet. Create br0 in')} <a href="#settings/network">${t('Settings → Network')}</a> ${t("to give VMs their own address in your home network.")}</span></li>`}</ul>
      <p class="muted small" style="margin-top:8px">${t('A VM on a bridge is a normal device in your home network: your router gives it an address. Needed for Home Assistant.')}</p>
      <h2 class="pane-title">${t('VM networks')}</h2>
      <ul class="rows">${d.networks.map((n) => `<li>
          <div><div class="row-title">${esc(n.name)} <span class="pill">${esc(t(NET_MODE[n.mode] || n.mode))}</span>${n.active ? '' : ` <span class="pill warn">${t('not active')}</span>`}</div>
            <div class="row-sub">${esc([n.subnet, n.dhcp && t('DHCP {start} – {end}', n.dhcp), n.bridge && t('via {name}', { name: n.bridge })].filter(Boolean).join(' · '))}</div>
            <div class="row-sub">${vmsText(n.vms)}</div></div>
          <div class="row-side btn-row">${n.active ? '' : `<button class="btn sm" type="button" data-vmnet-start="${esc(n.name)}">${t('Start')}</button>`}
            ${n.builtin ? `<span class="muted">${t('default')}</span>` : `<button class="btn sm danger" type="button" data-vmnet-del="${esc(n.name)}"${n.vms.length ? ` disabled title="${t("Choose another network for these VMs first.")}"` : ''}>${t('Remove')}</button>`}</div></li>`).join('')
        || `<li><span class="muted">${t('No VM networks yet.')}</span></li>`}</ul>
      <h2 class="pane-title">${t('Create VM network')}</h2>
      <form class="form" id="vnForm" novalidate>
        <div class="fld-row">
          <label class="fld"><span>${t('Name')}</span><input class="field" name="name" maxlength="32" placeholder="${t('e.g. lab')}" autocomplete="off" spellcheck="false"></label>
          <label class="fld"><span>${t('Type')}</span><select class="field" name="mode">
            <option value="nat">${t('NAT (with internet)')}</option><option value="isolated">${t('Isolated (no internet)')}</option></select></label>
        </div>
        <p class="muted small" id="vnHelp"></p>
        <label class="fld"><span>${t('Subnet')} ${hint(t('A private subnet that is not used anywhere yet. The server gets the first address.'))}</span><input class="field" name="subnet" value="${esc(suggest)}" spellcheck="false" autocomplete="off">
          </label>
        <label class="check"><input type="checkbox" name="dhcp" checked> ${t("Hand out addresses with DHCP (VMs get an address automatically)")}</label>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Create')}</button></div>
      </form>`;
    const form = $('#vnForm', el), F = form.elements;
    const help = { nat: "The VMs can reach the internet and each other, but you cannot reach them from your home network. Handy for trying things out.",
      isolated: "The VMs can only reach each other and the server, not the internet. Handy for an isolated lab." };
    const sync = () => { $('#vnHelp', form).textContent = t(help[F.mode.value]); };
    F.mode.addEventListener('change', sync); sync();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', form), btn = $('[type=submit]', form); err.textContent = '';
      if (!F.name.value.trim()) { err.textContent = t('Give the network a name.'); F.name.focus(); return; }
      btn.disabled = true;
      try {
        const r = await api.post('/api/vm-networks', { name: F.name.value.trim(), mode: F.mode.value, subnet: F.subnet.value.trim(), dhcp: F.dhcp.checked });
        toast(t('Network {name} created.', { name: r.name })); vmNetPane(el);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    el.onclick = async (e) => {
      const st = e.target.closest('[data-vmnet-start]');
      if (st) {
        st.disabled = true;
        try { await api.post('/api/vm-networks/' + encodeURIComponent(st.dataset.vmnetStart) + '/start'); vmNetPane(el); }
        catch (ex) { toast(ex.message, true); st.disabled = false; }
        return;
      }
      const del = e.target.closest('[data-vmnet-del]');
      if (!del) return;
      const name = del.dataset.vmnetDel;
      if (!(await ask(t("Delete VM network {name}? No VM uses it anymore.", { name }), t('Remove')))) return;
      del.disabled = true;
      try { await api.del('/api/vm-networks/' + encodeURIComponent(name)); toast(t('Network {name} deleted.', { name })); vmNetPane(el); }
      catch (ex) { toast(ex.message, true); del.disabled = false; }
    };
  }

  /* --- Shared folders (Samba) and their users: a window of its own, in the menu at the top */
  function sharesWindow() {
    openWindow(t('Shared folders'), `<p class="lead">${t('Loading…')}</p>`, (body) => sharesPane(body));
    rememberWindow('shares');
    onWinClose = () => loadShares(); // update the widget after changes
  }
  function filesJoin(dir, name) { return [dir, name].filter(Boolean).join('/'); }
  function filesApi(share, rel, extra) {
    const q = new URLSearchParams();
    if (rel) q.set('path', rel);
    Object.entries(extra || {}).forEach(([k, v]) => { if (v) q.set(k, v === true ? '1' : String(v)); });
    const s = q.toString();
    return '/api/shares/' + encodeURIComponent(share) + '/files' + (s ? '?' + s : '');
  }
  function saveBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const ACCESS = { ro: 'Read', rw: 'Read and write' };
  async function sharesPane(el, editing) {
    el.onchange = null;
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let d;
    try { d = await api.get('/api/shares'); } catch (e) { el.innerHTML = `<p class="lead">${t('The shared folders could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    if (!el.isConnected) return; // window closed in the meantime or something else opened
    if (!d.installed) {
      el.innerHTML = `<p class="lead">${t('Samba is not installed yet. Run install.sh again, or on the server: sudo apt install samba')}</p>`;
      return;
    }
    if (editing !== undefined) return shareForm(el, d, editing);
    const host = d.hostname;
    el.innerHTML = `
      ${d.running ? '' : `<p class="lead temp-warn">${t('Samba is not running. Start it on the server with: sudo systemctl start smbd')}</p>`}
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${t('Folders')} ${hint(t('Windows can open an older copy of a file: right-click it, then Properties, then Previous Versions. A snapshot is taken every hour and kept for a day, then one per day for 2 weeks and one per week for 8 weeks.'))}</h2>
        <button class="btn sm primary" type="button" data-share-new>+ ${t('Shared folder')}</button></div>
      <ul class="rows">${d.shares.map((sh) => `<li>
          <div><div class="row-title">${esc(sh.name)}</div>
            <div class="row-sub">${esc(sh.path || '')}${dirLink(sh.path)}${sh.comment ? ' · ' + esc(sh.comment) : ''}</div>
            <div class="share-access">${Object.entries(sh.users).map(([u, a]) => `<span class="pill${a === 'rw' ? ' ok' : ''}">${esc(u)} · ${t(a === 'rw' ? 'write' : 'read')}</span>`).join('')}
              ${Object.entries(sh.groups || {}).map(([g, a]) => `<span class="pill${a === 'rw' ? ' ok' : ''}">${t('group {name}', { name: esc(g) })} · ${t(a === 'rw' ? 'write' : 'read')}</span>`).join('')}
              ${sh.guest ? `<span class="pill warn">${t('guests · read')}</span>` : ''}${sh.timemachine ? `<span class="pill">Time Machine</span>` : ''}</div>
            <div class="share-addr">smb://${esc(host)}.local/${esc(sh.name)} · \\\\${esc(host)}\\${esc(sh.name)}</div>
            ${sh.writable === false && [...Object.values(sh.users || {}), ...Object.values(sh.groups || {})].includes('rw') ? `<div class="share-warn"><p class="notice warn"><span>${t('Nobody can add or change files here: the folder belongs to {owner}, and the shared folders write as the app user ({app}).', { owner: esc(sh.owner || '?'), app: esc(d.appUser || 'app') })}
              ${sh.fixRefused ? esc(tr(sh.fixRefused)) : ''}</span></p>
              ${sh.fixRefused ? '' : `<button class="btn sm primary" type="button" data-share-fix="${esc(sh.name)}">${t('Make writable')}</button>`}</div>` : ''}</div>
          <div class="row-side btn-row"><button class="btn sm primary" type="button" data-share-files="${esc(sh.name)}">${t('Files')}</button>
            <button class="btn sm" type="button" data-share-edit="${esc(sh.name)}">${t('Edit')}</button>
            <button class="btn sm danger" type="button" data-share-del="${esc(sh.name)}">${t('Remove')}</button></div></li>`).join('')
        || `<li><span class="muted">${t(d.users.length ? 'No shared folders yet.' : 'No shared folders yet. First create a user under Settings → Users.')}</span></li>`}</ul>
      <p class="muted small" style="margin-top:8px">${t('On a Mac: Finder → Go → Connect to Server. On Windows: type the address with \\\\ in File Explorer.')}</p>

      <h2 class="pane-title">${t('Users and groups')}</h2>
      <p class="muted small">${t('{users} and {groups}. You manage users, passwords and who is in which group under Settings → Users.', { users: t(d.users.length === 1 ? '{n} user' : '{n} users', { n: d.users.length }), groups: t(d.groups.length === 1 ? '{n} group' : '{n} groups', { n: d.groups.length }) })}</p>
      <div class="btn-row" style="margin-top:8px"><a class="btn" href="#settings/users">${t('Manage users and groups')}</a></div>`;
    el.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.shareNew != null) return sharesPane(el, null);
      if (b.dataset.shareFiles) return filesOpen(b.dataset.shareFiles, '');
      if (b.dataset.shareEdit) return sharesPane(el, b.dataset.shareEdit);
      if (b.dataset.shareFix) {
        const name = b.dataset.shareFix, sh = d.shares.find((x) => x.name === name);
        if (!(await ask(t('Make {name} writable? Every file and folder in {path} gets the app user ({app}) as owner, so the users of this shared folder can add, change and remove files.', { name, path: sh ? sh.path : '', app: d.appUser || 'app' }), t('Make writable')))) return;
        b.disabled = true; b.textContent = t('Busy…');
        try { await api.post('/api/shares/' + encodeURIComponent(name) + '/fix-owner', {}); toast(t('{name} is writable now.', { name })); sharesPane(el); }
        catch (ex) { toast(ex.message, true); b.disabled = false; b.textContent = t('Make writable'); }
        return;
      }
      if (b.dataset.shareDel) {
        const name = b.dataset.shareDel;
        if (!(await ask(t('Stop sharing {name}? The files stay where they are; only the sharing stops.', { name }), t('Remove')))) return;
        try { await api.del('/api/shares/' + encodeURIComponent(name)); toast(t('{name} is no longer shared.', { name })); sharesPane(el); } catch (ex) { toast(ex.message, true); }
        return;
      }
    };
  }

  // New or existing shared folder: name, folder, who may do what, guests and Time Machine.
  function shareForm(el, d, editName) {
    const cur = editName ? d.shares.find((x) => x.name === editName) : null;
    const pools = d.roots.filter((r) => !r.name.includes('/'));
    const sh = cur || { name: '', path: '', comment: '', users: {}, groups: {}, guest: false, timemachine: false };
    el.onclick = null;
    el.innerHTML = `
      <h2 class="pane-title">${cur ? t('Edit {name}', { name: esc(cur.name) }) : t('New shared folder')}</h2>
      <form class="form" id="shareForm" novalidate>
        <label class="fld"><span>${t('Name')}</span><input class="field" name="name" maxlength="32" value="${esc(sh.name)}" autocomplete="off" spellcheck="false" placeholder="${t('e.g. media')}">
          <small>${t('This is the folder\'s name on your computer: smb://{host}.local/name', { host: esc(d.hostname) })}</small></label>
        ${cur ? `<input type="hidden" name="where" value="existing">` : `
        <fieldset class="fld"><span>${t('Folder')}</span><div class="radio-row">
          <label class="check"><input type="radio" name="where" value="new"${pools.length ? ' checked' : ' disabled'}> ${t('New folder on a pool')}</label>
          <label class="check"><input type="radio" name="where" value="existing"${pools.length ? '' : ' checked'}> ${t('Existing folder')}</label></div></fieldset>`}
        <label class="fld" data-where="new"><span>${t('Pool')} ${hint(t('MajaOS creates its own dataset, e.g. tank/media, owned by the app user.'))}</span><select class="field" name="parent">${pools.map((p) => `<option value="${esc(p.name)}">${esc(p.name)} (${esc(p.mountpoint)})</option>`).join('')}</select>
          </label>
        <label class="fld" data-where="existing"><span>${t('Folder on the server')}</span><input class="field" name="path" list="shareRoots" value="${esc(sh.path)}" spellcheck="false" autocomplete="off" placeholder="/tank/media">
          <datalist id="shareRoots">${d.roots.map((r) => `<option value="${esc(r.mountpoint)}">`).join('')}</datalist>
          <small>${t('A folder on one of your pools.')}${d.appUser ? ' ' + t('Files are written as {user}, like your Docker apps.', { user: esc(d.appUser) }) : ''}</small></label>
        <label class="fld"><span>${t('Description')} <em class="muted">${t('(optional)')}</em></span><input class="field" name="comment" maxlength="100" value="${esc(sh.comment)}"></label>
        <fieldset class="fld"><span>${t('Who has access?')}</span>
          <div class="access-table">${d.users.map((u) => `<div class="access-row"><b>${esc(u.name)}</b>
            <select class="field" name="u:${esc(u.name)}" aria-label="${esc(t('Access for {name}', { name: u.name }))}">
              <option value="">${t('No access')}</option>${Object.entries(ACCESS).map(([k, label]) => `<option value="${k}"${sh.users[u.name] === k ? ' selected' : ''}>${t(label)}</option>`).join('')}</select></div>`).join('')}
            ${d.groups.map((g) => `<div class="access-row"><b>${t('group {name}', { name: esc(g.name) })}</b>
            <select class="field" name="g:${esc(g.name)}" aria-label="${esc(t('Access for group {name}', { name: g.name }))}">
              <option value="">${t('No access')}</option>${Object.entries(ACCESS).map(([k, label]) => `<option value="${k}"${(sh.groups || {})[g.name] === k ? ' selected' : ''}>${t(label)}</option>`).join('')}</select></div>`).join('')}</div>
          ${d.users.length ? '' : `<small>${t('No users yet. Create them under Settings → Users.')}</small>`}</fieldset>
        <label class="check"><input type="checkbox" name="guest"${sh.guest ? ' checked' : ''}> ${t('Guests may read without a password')}</label>
        <p class="muted small" style="margin-top:-6px">${t('Handy for e.g. music or documents for everyone at home. Only those with Read and write above can write.')}</p>
        <label class="check"><input type="checkbox" name="timemachine"${sh.timemachine ? ' checked' : ''}> ${t('Use for Time Machine (Mac backups)')}</label>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t(cur ? 'Save' : 'Share')}</button><button class="btn" type="button" data-share-cancel>${t('Cancel')}</button></div>
      </form>`;
    const f = $('#shareForm', el), F = f.elements;
    const sync = () => { const w = (f.querySelector('[name=where]:checked') || F.where).value; $$('[data-where]', f).forEach((x) => { x.hidden = x.dataset.where !== w; }); };
    f.addEventListener('change', (e) => { if (e.target.name === 'where') sync(); }); sync();
    f.querySelector('[data-share-cancel]').addEventListener('click', () => sharesPane(el));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', f), btn = $('[type=submit]', f); err.textContent = '';
      const users = {};
      d.users.forEach((u) => { const v = F['u:' + u.name].value; if (v) users[u.name] = v; });
      const groups = {};
      d.groups.forEach((g) => { const v = F['g:' + g.name].value; if (v) groups[g.name] = v; });
      const where = (f.querySelector('[name=where]:checked') || F.where).value;
      const body = { name: F.name.value.trim(), comment: F.comment.value, users, groups, guest: F.guest.checked, timemachine: F.timemachine.checked,
        ...(where === 'new' ? { create: { parent: F.parent.value } } : { path: F.path.value.trim() }) };
      btn.disabled = true;
      try {
        await api.post('/api/shares' + (cur ? '/' + encodeURIComponent(cur.name) : ''), body);
        toast(t(cur ? '{name} saved.' : '{name} is now shared.', { name: body.name }));
        sharesPane(el);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    F.name.focus();
  }

  const fx = {
    gen: 0, stack: [], at: -1, nav: null, wired: false,
    view: (() => { try { return localStorage.getItem('tb-files-view') === 'list' ? 'list' : 'icons'; } catch (e) { return 'icons'; } })(),
    share: '', path: '', picked: new Set(), filter: '', data: null, shares: null, ptr: 'mouse', renameFrom: '',
  };
  function filesHash(share, rel) {
    if (!share) return 'files';
    const parts = ['files', encodeURIComponent(share)];
    String(rel || '').split('/').filter(Boolean).forEach((p) => parts.push(encodeURIComponent(p)));
    return parts.join('/');
  }
  function filesLoc() {
    const parts = location.hash.replace(/^#/, '').split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch (e) { return p; } });
    if (parts[0] !== 'files') return { share: '', path: '' };
    return { share: parts[1] || '', path: parts.slice(2).join('/') };
  }
  function filesOpen(share, rel, opt) {
    if (win.open && !$('#filesPage').contains(document.activeElement)) win.close();
    opt = opt || {};
    const hash = filesHash(share, rel || '');
    fx.nav = opt.nav || (opt.replace ? 'replace' : 'push');
    const onFiles = location.hash === '#files' || location.hash.startsWith('#files/');
    if (location.hash.replace(/^#/, '') === hash) { showPop('files'); renderFiles(); return; }
    if (opt.replace && onFiles) { history.replaceState(null, '', '#' + hash); pageHash = '#' + hash; showPop('files'); renderFiles(); return; }
    location.hash = hash;
  }
  function rememberLoc(loc) {
    if (fx.nav === 'back' || fx.nav === 'fwd') { fx.nav = null; return; }
    if (fx.nav === 'replace') {
      if (fx.at < 0) { fx.stack = [loc]; fx.at = 0; } else fx.stack[fx.at] = loc;
      fx.nav = null; return;
    }
    const prev = fx.stack[fx.at - 1], next = fx.stack[fx.at + 1];
    if (prev && prev.share === loc.share && prev.path === loc.path) { fx.at--; fx.nav = null; return; }
    if (next && next.share === loc.share && next.path === loc.path) { fx.at++; fx.nav = null; return; }
    const top = fx.stack[fx.at];
    if (!top || top.share !== loc.share || top.path !== loc.path) {
      fx.stack = fx.stack.slice(0, fx.at + 1);
      fx.stack.push(loc);
      fx.at = fx.stack.length - 1;
    }
    fx.nav = null;
  }
  function strokeIcon(inner) {
    return `<svg class="stroke" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
  }
  function diskGlyph(media) {
    if (media === 'sd') return strokeIcon('<path d="M7 3h7l4 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M9 8v3M12 8v3M15 8v3"/>');
    return strokeIcon('<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M3 12h18"/><circle cx="7.5" cy="15.2" r="1"/><circle cx="11" cy="15.2" r="1"/>');
  }
  // The kind of a file by its extension, for its icon: a coloured page with a symbol, or the extension as a label.
  const ICON_KINDS = {
    image: 'jpg jpeg png gif webp svg bmp avif heic heif tif tiff ico raw cr2 cr3 nef arw dng orf rw2 psd xcf',
    video: 'mp4 m4v webm ogv mov mkv avi wmv flv mpg mpeg ts m2ts mts 3gp vob',
    audio: 'mp3 flac wav aac m4a ogg oga opus wma aiff aif alac mid midi',
    archive: 'zip rar 7z tar gz tgz bz2 tbz2 xz txz zst lz4 lzma cab',
    pdf: 'pdf',
    doc: 'doc docx odt rtf pages epub mobi',
    sheet: 'xls xlsx xlsm ods csv tsv numbers',
    slides: 'ppt pptx odp key',
    code: 'js mjs cjs ts tsx jsx py sh bash zsh ps1 bat rb go rs php java kt c cc cpp h hpp cs swift css scss html htm vue json yaml yml xml toml sql ini conf env service dockerfile',
    text: 'txt md markdown log cfg properties gitignore srt sub nfo',
    disk: 'iso img qcow2 vmdk vdi vhd vhdx raw dmg',
    app: 'exe msi deb rpm apk appimage pkg run',
    font: 'ttf otf woff woff2',
  };
  const EXT_KIND = new Map(Object.entries(ICON_KINDS).flatMap(([k, list]) => list.split(' ').map((x) => [x, k])));
  const iconKind = (name) => EXT_KIND.get(fileExt(name)) || (/^(dockerfile|makefile|compose)$/i.test(String(name)) ? 'code' : 'file');
  // Symbols in the lower part of the page (viewBox 48 x 58), drawn in --ft-ink.
  const FILE_SYM = {
    image: '<path class="fill" d="M11 46l8.5-11 6 7 4-5 7.5 9z"/><circle class="fill" cx="31" cy="29" r="3"/>',
    video: '<path class="fill" d="M18 27.5v17l14-8.5z"/>',
    audio: '<path d="M28.5 41V26l7 2.5"/><circle class="fill" cx="24.5" cy="41.5" r="4"/>',
    archive: '<path d="M24 20v2m0 3v2m0 3v2m0 3v2"/><rect x="20.5" y="38" width="7" height="8" rx="1.5"/>',
    code: '<path d="M19 30l-6 6 6 6M29 30l6 6-6 6M26.5 27l-5 18"/>',
    text: '<path d="M13 29h22M13 35h22M13 41h14"/>',
    disk: '<circle cx="24" cy="37" r="9.5"/><circle class="fill" cx="24" cy="37" r="2.2"/>',
    app: '<path d="M14.5 31.5 24 26l9.5 5.5v10L24 47l-9.5-5.5zM14.5 31.5 24 37l9.5-5.5M24 37v10"/>',
    font: '<path d="M16 46l8-19 8 19M19 39h10"/>',
  };
  // A long name breaks after _ - . and before the extension, so ".pptx" stays in one piece.
  function fileNameHtml(name) {
    const n = String(name || ''), dot = n.lastIndexOf('.');
    const stem = dot > 0 ? n.slice(0, dot) : n, ext = dot > 0 ? n.slice(dot) : '';
    return esc(stem).replace(/([_\-.])/g, '$1<wbr>') + (ext ? '<wbr>' + esc(ext) : '');
  }
  function fileGlyph(kind, name) {
    if (kind === 'dir') return '<svg class="files-glyph dir" viewBox="0 0 64 52" aria-hidden="true"><path d="M2 14a6 6 0 0 1 6-6h16l6 6h26a6 6 0 0 1 6 6v22a6 6 0 0 1-6 6H8a6 6 0 0 1-6-6z"/></svg>';
    const k = name ? iconKind(name) : 'file';
    const ext = fileExt(name);
    const label = FILE_SYM[k] ? '' : ext && ext.length <= 4 ? `<text class="ft-label" x="24" y="44" text-anchor="middle">${esc(ext.toUpperCase())}</text>` : '';
    return `<svg class="files-glyph file ft-${k}" viewBox="0 0 48 58" aria-hidden="true"><path class="ft-page" d="M6 2h24l14 14v36a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4z"/><path class="ft-fold" d="M30 2v14h14"/><g class="ft-sym">${FILE_SYM[k] || ''}</g>${label}</svg>`;
  }
  function filesWhen(iso) {
    const dt = iso ? new Date(iso) : null;
    return dt && !Number.isNaN(dt.getTime()) ? dt.toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...clockOpts() }) : '';
  }
  function fileCheck(pth, name) {
    return `<input type="checkbox" class="files-check" data-files-check="${esc(pth)}" aria-label="${esc(t('Select {name}', { name }))}"${fx.picked.has(pth) ? ' checked' : ''}>`;
  }
  function pickedItems() {
    const items = (fx.data && fx.data.items) || [];
    return items.filter((it) => fx.picked.has(filesJoin(fx.data.path, it.name)));
  }
  function placeText(p) {
    if (!p) return '';
    const base = (p.kind === 'share' || p.kind === 'folder' || p.kind === 'pool' || (p.kind === 'disk' && !p.generic)) ? p.name : t(p.name);
    const extra = p.detail || (p.generic ? p.model : '');
    return extra ? base + ' · ' + extra : base;
  }
  function placeLabel(id) {
    const p = (fx.shares || []).find((s) => s.id === id);
    return p ? placeText(p) : id;
  }
  function paintSide(places) {
    const groups = [
      ['Folders', places.filter((p) => p.kind === 'share' || p.kind === 'folder')],
      ['System', places.filter((p) => p.kind === 'system')],
      ['Pools', places.filter((p) => p.kind === 'pool')],
      ['Disks', places.filter((p) => p.kind === 'disk')],
    ].filter(([, list]) => list.length);
    const side = $('#filesSide');
    if (!groups.length) {
      side.innerHTML = `<p class="files-side-title">${t('Folders')}</p><p class="muted small" style="padding:4px 10px">${t('No folders to browse yet.')}</p>`;
      return;
    }
    const row = (sh) => {
      const label = placeText(sh);
      const icon = sh.kind === 'disk' ? diskGlyph(sh.media) : fileGlyph('dir');
      const eject = sh.eject ? `<button type="button" class="files-eject" data-files-eject="${esc(sh.id)}" aria-label="${esc(t('Eject {name}', { name: label }))}">${strokeIcon('<path d="M7 14.5 12 8l5 6.5z"/><path d="M7 18h10"/>')}</button>` : '';
      return `<div class="files-side-row${sh.id === fx.share ? ' is-current' : ''}"><button type="button" data-files-share="${esc(sh.id)}"${sh.id === fx.share ? ' aria-current="page"' : ''}>${icon}<span>${esc(label)}</span></button>${eject}</div>`;
    };
    side.innerHTML = groups.map(([title, list]) => `<div class="files-side-group"><p class="files-side-title">${t(title)}</p>${list.map(row).join('')}</div>`).join('');
  }
  function paintChrome() {
    $('#filesBack').disabled = fx.at <= 0;
    $('#filesFwd').disabled = fx.at < 0 || fx.at >= fx.stack.length - 1;
    const parts = String(fx.path || '').split('/').filter(Boolean);
    $('#filesCrumb').innerHTML = [`<button type="button" data-files-go="">${esc(placeLabel(fx.share) || t('Files'))}</button>`]
      .concat(parts.map((p, i) => `<span aria-hidden="true">/</span><button type="button" data-files-go="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</button>`)).join('');
    $$('#filesView button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.view === fx.view)));
    $('#filesDel').hidden = fx.picked.size === 0;
    $('#filesShare').hidden = fx.picked.size !== 1;
    $$('[data-files-check]', $('#filesPage')).forEach((box) => { box.checked = fx.picked.has(box.dataset.filesCheck); });
    $$('[data-files-item]', $('#filesPage')).forEach((n) => n.classList.toggle('is-sel', fx.picked.has(n.dataset.filesItem)));
  }
  function paintItems() {
    const stage = $('#filesStage');
    const q = fx.filter.trim().toLowerCase();
    const items = ((fx.data && fx.data.items) || []).filter((it) => !q || it.name.toLowerCase().includes(q));
    if (!items.length) {
      stage.innerHTML = `<p class="files-empty">${esc(q ? t('Nothing matches.') : t('This folder is empty. Drop files here, or click Upload.'))}</p>`;
    } else if (fx.view === 'list') {
      stage.innerHTML = `<table class="files-table"><thead><tr><th></th><th></th><th>${t('Name')}</th><th class="files-meta">${t('Size')}</th><th class="files-meta">${t('Modified')}</th></tr></thead><tbody>${items.map((it) => {
        const pth = filesJoin(fx.data.path, it.name);
        return `<tr data-files-item="${esc(pth)}" data-files-kind="${esc(it.type)}" data-files-name="${esc(it.name)}" class="${fx.picked.has(pth) ? 'is-sel' : ''}"><td class="files-tick">${fileCheck(pth, it.name)}</td><td>${fileGlyph(it.type, it.name)}</td><td><button type="button" class="files-name-btn" title="${esc(it.name)}"><span class="files-name">${fileNameHtml(it.name)}</span></button></td><td class="files-meta">${it.type === 'file' && it.size != null ? esc(bytes(it.size)) : '—'}</td><td class="files-meta">${esc(filesWhen(it.mtime))}</td></tr>`;
      }).join('')}</tbody></table>`;
    } else {
      stage.innerHTML = `<div class="files-icons">${items.map((it) => {
        const pth = filesJoin(fx.data.path, it.name);
        return `<div class="files-icon${fx.picked.has(pth) ? ' is-sel' : ''}" data-files-item="${esc(pth)}" data-files-kind="${esc(it.type)}" data-files-name="${esc(it.name)}"><button type="button" class="files-hit" aria-label="${esc(it.name)}">${fileGlyph(it.type, it.name)}</button><span class="files-cap">${fileCheck(pth, it.name)}<button type="button" class="files-name-btn" title="${esc(it.name)}"><span class="files-name">${fileNameHtml(it.name)}</span></button></span></div>`;
      }).join('')}</div>`;
    }
    const shown = items.length, all = (fx.data && fx.data.items || []).length;
    $('#filesStatus').textContent = q && shown !== all ? t('{n} of {total}', { n: shown, total: all }) : t(shown === 1 ? '{n} item' : '{n} items', { n: shown });
    paintChrome();
  }
  const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'csv', 'json', 'js', 'mjs', 'cjs', 'css', 'html', 'htm', 'xml', 'yaml', 'yml', 'sh', 'conf', 'log', 'py', 'ini', 'toml', 'env', 'cfg', 'service', 'ts', 'tsx', 'jsx', 'vue', 'php', 'rb', 'go', 'rs', 'sql', 'gitignore', 'properties']);
  const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'heic']);
  const VIDEO_EXT = new Set(['mp4', 'webm', 'ogv', 'mov', 'mkv']);
  function fileExt(name) {
    const i = String(name || '').lastIndexOf('.');
    return i > 0 ? name.slice(i + 1).toLowerCase() : '';
  }
  function fileKindOf(name, type) {
    if (type === 'dir') return 'dir';
    const ext = fileExt(name);
    if (TEXT_EXT.has(ext)) return 'text';
    if (IMAGE_EXT.has(ext)) return 'image';
    if (VIDEO_EXT.has(ext)) return 'video';
    if (ext === 'pdf') return 'pdf';
    return 'file';
  }
  function fileSize(rel) {
    const it = ((fx.data && fx.data.items) || []).find((x) => filesJoin(fx.data.path, x.name) === rel);
    return it ? it.size : null;
  }
  function previewType(name, kind) {
    const ext = fileExt(name);
    if (kind === 'video') return ext === 'webm' ? 'video/webm' : ext === 'ogv' ? 'video/ogg' : 'video/mp4';
    if (ext === 'png') return 'image/png';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'svg') return 'image/svg+xml';
    return 'image/jpeg';
  }
  function openFileItem(item) {
    if (!item) return;
    const rel = item.dataset.filesItem, name = item.dataset.filesName, kind = item.dataset.filesKind;
    if (kind === 'dir') return filesOpen(fx.share, rel);
    const view = fileKindOf(name, kind);
    if (view === 'text') return filesEdit(rel, name);
    if (view === 'image' || view === 'video') return filesPreview(rel, name, view);
    if (view === 'pdf') return filesOpenPdf(rel);
    return filesDownload(rel);
  }
  async function filesEdit(rel, name) {
    const size = fileSize(rel);
    if (size != null && size > 1048576) { toast(t('This file is too big to edit here. Download it instead.'), true); return; }
    let data;
    try { data = await api.get(filesApi(fx.share, rel, { text: true })); }
    catch (e) { toast(e.message, true); return; }
    openWindow(t('Edit {name}', { name }), `<textarea class="file-edit" id="fileEdit" spellcheck="false" aria-label="${esc(name)}"></textarea>
      <div class="btn-row" style="margin-top:12px"><button type="button" class="btn primary" id="fileSave">${t('Save')}</button></div>`, (body) => {
      const area = body.querySelector('#fileEdit');
      area.value = data.text || '';
      const save = async () => {
        try {
          await api.put(filesApi(fx.share, rel, { overwrite: true }), area.value);
          toast(t('Saved.'));
          renderFiles();
        } catch (e) { toast(e.message, true); }
      };
      body.querySelector('#fileSave').onclick = save;
      area.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); save(); }
      });
    });
    win.classList.add('file-win');
  }
  function filesPreview(rel, name, kind) {
    const tag = kind === 'video' ? 'video' : 'img';
    openWindow(name, `<p class="lead" id="fileViewNote" hidden></p><${tag} class="file-view" id="fileView"${kind === 'video' ? ' controls playsinline' : ' alt=""'}>`, (body) => {
      const el = body.querySelector('#fileView');
      const note = body.querySelector('#fileViewNote');
      let url = '';
      onWinClose = () => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        win.classList.remove('file-win');
      };
      const show = (next) => {
        if (!win.open) {
          if (String(next).startsWith('blob:')) URL.revokeObjectURL(next);
          return;
        }
        url = next;
        el.src = url;
      };
      el.onerror = () => {
        note.hidden = false;
        note.textContent = t(kind === 'video'
          ? 'This video cannot be played in the browser. Download it instead.'
          : 'This photo cannot be shown in the browser. Download it instead.');
      };
      if (api === realApi) { show(filesApi(fx.share, rel, { inline: true })); return; }
      api.download(filesApi(fx.share, rel, { dl: true })).then(async (f) => {
        show(URL.createObjectURL(new Blob([await f.blob.arrayBuffer()], { type: previewType(name, kind) })));
      }).catch((e) => { toast(e.message, true); if (win.open) win.close(); });
    });
    win.classList.add('file-win');
  }
  function filesOpenPdf(rel) {
    const pop = window.open('', '_blank');
    const go = (url) => {
      if (pop) { pop.location = url; pop.opener = null; }
      else window.open(url, '_blank');
    };
    if (api === realApi) { go(filesApi(fx.share, rel, { inline: true })); return; }
    api.download(filesApi(fx.share, rel, { dl: true })).then(async (f) => {
      const url = URL.createObjectURL(new Blob([await f.blob.arrayBuffer()], { type: 'application/pdf' }));
      go(url);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }).catch((e) => { if (pop) pop.close(); toast(e.message, true); });
  }
  async function filesDownload(rel, opts) {
    try {
      const f = await api.download(filesApi(fx.share, rel, opts && opts.zip ? { zip: true } : { dl: true }));
      saveBlob(f.blob, f.name);
    } catch (e) { toast(e.message, true); }
  }
  async function filesCopy(rel) {
    try {
      const d = await api.post(filesApi(fx.share), { action: 'copy', path: rel });
      toast(t('Copied as {name}.', { name: d.name }));
      renderFiles();
    } catch (e) { toast(e.message, true); }
  }
  async function filesRemoveOne(rel, name, kind) {
    const r = await ask(t('Remove {name}?', { name }), t('Remove'), kind === 'dir' ? t('Also delete everything in this folder') : null);
    if (!r) return;
    try {
      await api.del(filesApi(fx.share, rel, kind === 'dir' && r.checked ? { recursive: true } : null));
      toast(t('Removed: {name}', { name }));
      fx.picked.delete(rel);
      renderFiles();
    } catch (e) { toast(e.message, true); }
  }
  function linkAddress(link, remote) {
    return link.url || ((remote && remote.url) || location.origin).replace(/\/$/, '') + link.path;
  }
  async function filesShare(rel, name) {
    openWindow(t('Share {name}', { name }), `
      <p class="muted">${t('How long should this link work?')}</p>
      <form id="shareForm"><label class="fld"><span>${t('Share')}</span><select class="field" name="days" aria-label="${t('How long should this link work?')}">
        <option value="1">${t('1 day')}</option><option value="7" selected>${t('7 days')}</option>
        <option value="30">${t('30 days')}</option><option value="0">${t('Until you remove it')}</option>
      </select></label>
      <div class="btn-row" style="margin-top:14px"><button class="btn primary" type="submit">${t('Create link')}</button></div></form>`, (body) => {
      body.querySelector('#shareForm').onsubmit = async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector('button');
        await withBusy(btn, async () => {
          const r = await api.post('/api/share-links', { place: fx.share, path: rel, days: Number(new FormData(e.target).get('days')) });
          const url = linkAddress(r);
          const note = S.config.demo
            ? t('In the demo this link is an example. On your server it opens the file.')
            : t('This link works in your home network.');
          body.innerHTML = `<p class="muted">${esc(note)}</p>
            <input class="field" id="shareUrl" readonly value="${esc(url)}" aria-label="${t('Copy link')}">
            <div class="btn-row" style="margin-top:14px"><button class="btn primary" type="button" id="shareCopy">${t('Copy link')}</button></div>`;
          body.querySelector('#shareCopy').onclick = async () => {
            try { await navigator.clipboard.writeText(url); toast(t('Copied.')); }
            catch (ex) { toast(t('Copying did not work in this browser.'), true); }
          };
          const field = body.querySelector('#shareUrl');
          field.focus(); field.select();
        });
      };
    });
  }
  let fileMenuOpener = null;
  function closeFileMenu(refocus) {
    const m = $('#fileMenu');
    if (!m || m.hidden) return;
    m.hidden = true;
    if (refocus && fileMenuOpener && fileMenuOpener.isConnected) fileMenuOpener.focus();
  }
  const FILE_ICONS = {
    newdir: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10.5v5M9.5 13h5"/>',
    upload: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>',
    selectall: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    path: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  };
  // The right-click menu of Files (also the menu key, Shift+F10 and a long press). Three kinds: one item, a selection of
  // several, or the empty space of the folder. It lives in the window's dialog: outside it, a modal dialog hides it.
  function openFileMenu(item, x, y, opener) {
    closeMenu(false);
    const m = $('#fileMenu');
    const host = $('#filesPage').closest('dialog[open]') || document.body;
    if (m.parentElement !== host) host.appendChild(m);
    const ro = document.body.classList.contains('files-ro');
    const rel = item ? item.dataset.filesItem : '';
    // Right-click on an item outside the selection: that item becomes the selection (like a file manager).
    if (item && !fx.picked.has(rel)) { fx.picked.clear(); fx.picked.add(rel); paintChrome(); }
    const many = item && fx.picked.size > 1;
    const btn = (id, label, icon, cls) => `<button type="button" role="menuitem" class="menu-item ${cls || ''}" data-file-act="${id}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${esc(label)}</button>`;
    let head, list;
    if (!item) {
      head = placeLabel(fx.share) + (fx.path ? ' / ' + fx.path.split('/').pop() : '');
      list = [!ro && ['newdir', t('New folder'), FILE_ICONS.newdir], !ro && ['upload', t('Upload files'), FILE_ICONS.upload], (!ro) && '-',
        ['refresh', t('Refresh'), FILE_ICONS.refresh], ['selectall', t('Select all'), FILE_ICONS.selectall]];
    } else if (many) {
      head = t('{n} items', { n: fx.picked.size });
      list = [['download-all', t('Download'), MENU_ICONS.download], !ro && '-', !ro && ['remove-all', t('Remove'), MENU_ICONS.remove, 'danger']];
    } else {
      head = item.dataset.filesName;
      list = [['open', t('Open'), MENU_ICONS.open], ['download', t('Download'), MENU_ICONS.download], ['share', t('Share'), MENU_ICONS.share],
        ['path', t('Copy location'), FILE_ICONS.path], !ro && '-', !ro && ['copy', t('Duplicate'), MENU_ICONS.copy], !ro && ['rename', t('Rename'), MENU_ICONS.rename],
        !ro && '-', !ro && ['remove', t('Remove'), MENU_ICONS.remove, 'danger']];
    }
    m.innerHTML = `<div class="menu-head"><b>${esc(head)}</b></div>` + list.filter(Boolean).map((x) => (x === '-' ? '<hr>' : btn(...x))).join('');
    m.setAttribute('aria-label', head);
    m.dataset.path = rel;
    m.dataset.kind = item ? item.dataset.filesKind : '';
    m.dataset.name = item ? item.dataset.filesName : '';
    m.hidden = false;
    // Position in the viewport; inside a dialog with a backdrop filter "fixed" is relative to the dialog: correct for that.
    const r = m.getBoundingClientRect();
    const wantX = Math.max(8, Math.min(x, innerWidth - r.width - 8)), wantY = Math.max(8, Math.min(y, innerHeight - r.height - 8));
    m.style.left = wantX + 'px'; m.style.top = wantY + 'px';
    const got = m.getBoundingClientRect();
    m.style.left = (wantX - (got.left - wantX)) + 'px'; m.style.top = (wantY - (got.top - wantY)) + 'px';
    fileMenuOpener = opener || null;
    if (opener) { const first = $('.menu-item', m); if (first) first.focus(); }
  }
  // Uploads: one at a time, with a panel at the bottom of Files (a bar for everything and one per file, Stop). Each
  // file shows up in the folder as soon as it is done. Files dropped while others upload join the queue.
  const up = { queue: [], busy: false, ctrl: null, hideTimer: null };
  async function uploadFiles(list) {
    const arr = [...list].filter((f) => f && f.name);
    if (!arr.length || !fx.share) return;
    const share = fx.share, folder = fx.path;
    if (!up.busy) { clearTimeout(up.hideTimer); up.queue = []; } // a new series: the finished one goes away
    const here = new Set(((fx.data && fx.data.path === folder && fx.data.items) || []).map((it) => it.name));
    for (const f of arr) {
      let overwrite = false;
      if (here.has(f.name) || up.queue.some((q) => q.share === share && q.folder === folder && q.file.name === f.name && q.state !== 'failed')) {
        if (!(await ask(t('A file named {name} already exists. Overwrite it?', { name: f.name }), t('Overwrite')))) continue;
        overwrite = true;
      }
      up.queue.push({ file: f, share, folder, overwrite, sent: 0, state: 'waiting', error: '' });
    }
    clearTimeout(up.hideTimer);
    drawUploads();
    if (!up.busy) runUploads();
  }
  async function runUploads() {
    up.busy = true;
    let job;
    while ((job = up.queue.find((q) => q.state === 'waiting'))) {
      job.state = 'uploading'; job.started = Date.now();
      up.ctrl = new AbortController();
      const send = (overwrite) => api.upload(filesApi(job.share, filesJoin(job.folder, job.file.name), overwrite ? { overwrite: true } : undefined), job.file, {
        signal: up.ctrl.signal, onProgress: (sent) => { job.sent = sent; drawUploads(); },
      });
      try {
        try { await send(job.overwrite); }
        catch (e) {
          // Someone else put a file with that name there in the meantime.
          if (e.status !== 409 || !(await ask(t('A file named {name} already exists. Overwrite it?', { name: job.file.name }), t('Overwrite')))) throw e;
          job.sent = 0; await send(true);
        }
        job.state = 'done'; job.sent = job.file.size;
        if (fx.share === job.share && fx.path === job.folder) reloadList();
      } catch (e) {
        job.state = e.status === 499 ? 'stopped' : 'failed'; job.error = e.message;
      }
      drawUploads();
    }
    up.busy = false; up.ctrl = null;
    const done = up.queue.filter((q) => q.state === 'done');
    if (done.length === 1) toast(t('Uploaded: {name}', { name: done[0].file.name }));
    else if (done.length > 1) toast(t('{n} files uploaded.', { n: done.length }));
    up.queue.filter((q) => q.state === 'failed').forEach((q) => toast(t('{name}: {error}', { name: q.file.name, error: q.error }), true));
    // Everything went well: the panel goes away by itself. Otherwise it stays until it is closed.
    if (up.queue.every((q) => q.state === 'done')) up.hideTimer = setTimeout(() => { up.queue = []; drawUploads(); }, 4000);
  }
  // The listing again, without "Loading…" in between.
  async function reloadList() {
    const gen = fx.gen, share = fx.share, path = fx.path;
    try {
      const d = await api.get(filesApi(share, path));
      if (gen !== fx.gen || share !== fx.share || path !== fx.path) return;
      fx.data = d; paintItems();
    } catch (e) { /* the next visit shows it */ }
  }
  function drawUploads() {
    const box = $('#filesUploads');
    if (!box) return;
    const q = up.queue;
    box.hidden = !q.length;
    window.onbeforeunload = up.busy || q.some((x) => x.state === 'waiting' || x.state === 'uploading') ? () => true : null;
    if (!q.length) { box.innerHTML = ''; return; }
    const total = q.reduce((a, x) => a + x.file.size, 0), sent = q.reduce((a, x) => a + (x.state === 'done' ? x.file.size : x.sent), 0);
    const cur = q.find((x) => x.state === 'uploading');
    const finished = q.filter((x) => x.state !== 'waiting' && x.state !== 'uploading').length;
    const pct = total ? Math.min(100, Math.round((sent / total) * 100)) : 100;
    const speed = cur && Date.now() - cur.started > 800 ? cur.sent / ((Date.now() - cur.started) / 1000) : 0;
    const STATE = { waiting: t('Waiting'), done: t('Uploaded'), failed: t('Failed'), stopped: t('Stopped') };
    // One bar: for one file that file, for several the total, with each file and its state (or %) below it.
    const one = q.length === 1 ? q[0] : null;
    const head = one ? one.file.name
      : cur ? t('Uploading {n} of {total}', { n: finished + 1, total: q.length })
        : q.every((x) => x.state === 'done') ? t('{n} files uploaded.', { n: q.length })
          : q.some((x) => x.state === 'failed') ? t('Upload finished with errors.') : t('Upload stopped.');
    const stateOf = (x) => (x.state === 'uploading' ? nf0.format(x.file.size ? Math.round((x.sent / x.file.size) * 100) : 0) + '%' : STATE[x.state] || '');
    const failed = q.some((x) => x.state === 'failed');
    box.innerHTML = `<div class="up-head"><b class="up-name" title="${esc(head)}">${esc(head)}</b>
        <span class="muted small">${one && one.state !== 'uploading' ? esc(stateOf(one))
          : esc(t('{done} of {total}', { done: bytes(sent), total: bytes(total) })) + (speed ? ' · ' + esc(bytes(speed)) + '/s' : '')}</span>
        ${cur ? `<button class="btn sm" type="button" data-up-stop>${t('Stop')}</button>` : `<button class="btn sm" type="button" data-up-close>${t('Close')}</button>`}</div>
      <div class="usage-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span class="${one && failed ? 'bad' : ''}" style="width:${pct}%"></span></div>
      ${one ? (one.state === 'failed' ? `<p class="up-err small">${esc(one.error)}</p>` : '')
        : `<ul class="up-list">${q.map((x) => `<li class="${x.state}"><span class="up-name" title="${esc(x.file.name)}">${esc(x.file.name)}</span>
          <span class="up-state small">${esc(stateOf(x))}</span>
          ${x.state === 'failed' ? `<span class="up-err small">${esc(x.error)}</span>` : ''}</li>`).join('')}</ul>`}`;
  }
  function showNameRow(mode, value) {
    const row = $('#filesNew'), field = $('#filesNewName');
    fx.renameFrom = mode === 'rename' ? value.path : '';
    field.value = mode === 'rename' ? value.name : '';
    $('#filesNewOk').textContent = t(mode === 'rename' ? 'Save' : 'Create');
    row.hidden = false;
    field.focus();
    if (mode === 'rename') field.select();
  }
  function wireFiles() {
    if (fx.wired) return;
    fx.wired = true;
    const page = $('#filesPage'), stage = $('#filesStage');
    page.addEventListener('pointerdown', (e) => { fx.ptr = e.pointerType || 'mouse'; });
    page.addEventListener('click', async (e) => {
      if (fx.menuAt && Date.now() - fx.menuAt < 500) return;
      const ejectBtn = e.target.closest('[data-files-eject]');
      if (ejectBtn) {
        const id = ejectBtn.dataset.filesEject;
        const name = placeLabel(id);
        if (!(await ask(t('Eject {name}? You can unplug it afterwards.', { name }), t('Eject')))) return;
        ejectBtn.disabled = true;
        try {
          await api.post('/api/files/eject', { id });
          toast(t('{name} ejected. You can unplug it.', { name }));
          fx.placeSig = '';
          if (fx.share === id) {
            const next = (fx.shares || []).find((p) => p.id !== id);
            filesOpen(next ? next.id : '', '', { replace: true });
          } else renderFiles();
        } catch (ex) { toast(ex.message, true); ejectBtn.disabled = false; }
        return;
      }
      const shareBtn = e.target.closest('[data-files-share]');
      if (shareBtn) return filesOpen(shareBtn.dataset.filesShare, '');
      const go = e.target.closest('[data-files-go]');
      if (go && page.contains(go)) return filesOpen(fx.share, go.dataset.filesGo || '');
      const box = e.target.closest('[data-files-check]');
      if (box) {
        if (box.checked) fx.picked.add(box.dataset.filesCheck); else fx.picked.delete(box.dataset.filesCheck);
        paintChrome();
        return;
      }
      const item = e.target.closest('[data-files-item]');
      if (item) return openFileItem(item);
      if (e.target === stage || e.target.classList.contains('files-empty') || e.target.classList.contains('files-icons')) { fx.picked.clear(); paintChrome(); }
    });
    $('#filesBack').addEventListener('click', () => {
      if (fx.at <= 0) return;
      fx.at--; const s = fx.stack[fx.at];
      filesOpen(s.share, s.path, { nav: 'back' });
    });
    $('#filesFwd').addEventListener('click', () => {
      if (fx.at >= fx.stack.length - 1) return;
      fx.at++; const s = fx.stack[fx.at];
      filesOpen(s.share, s.path, { nav: 'fwd' });
    });
    $('#filesView').addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]'); if (!b) return;
      fx.view = b.dataset.view;
      try { localStorage.setItem('tb-files-view', fx.view); } catch (err) { /* private window */ }
      paintItems();
    });
    $('#filesFilter').addEventListener('input', (e) => { fx.filter = e.target.value; if (fx.data) paintItems(); });
    $('#filesUpload').addEventListener('click', () => $('#filesInput').click());
    $('#filesInput').addEventListener('change', () => { uploadFiles($('#filesInput').files); $('#filesInput').value = ''; });
    $('#filesUploads').addEventListener('click', (e) => {
      if (e.target.closest('[data-up-stop]')) {
        up.queue.forEach((q) => { if (q.state === 'waiting') q.state = 'stopped'; });
        if (up.ctrl) up.ctrl.abort();
        drawUploads();
      }
      if (e.target.closest('[data-up-close]')) { clearTimeout(up.hideTimer); up.queue = []; drawUploads(); }
    });
    $('#filesMkdir').addEventListener('click', () => showNameRow('mkdir'));
    $('#filesNewCancel').addEventListener('click', () => { $('#filesNew').hidden = true; fx.renameFrom = ''; });
    $('#filesNewName').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { $('#filesNew').hidden = true; fx.renameFrom = ''; }
      if (e.key === 'Enter') { e.preventDefault(); $('#filesNewOk').click(); }
    });
    $('#filesNewOk').addEventListener('click', async () => {
      const name = $('#filesNewName').value.trim();
      if (!name || !fx.share) return;
      try {
        if (fx.renameFrom) {
          await api.post(filesApi(fx.share), { action: 'rename', path: fx.renameFrom, name });
          toast(t('Renamed to {name}.', { name }));
        } else {
          await api.post(filesApi(fx.share), { action: 'mkdir', path: filesJoin(fx.path, name) });
          toast(t('Folder created.'));
        }
        $('#filesNew').hidden = true; fx.renameFrom = '';
        renderFiles();
      } catch (e) { toast(e.message, true); }
    });
    $('#filesDel').addEventListener('click', async () => {
      const items = pickedItems(); if (!items.length) return;
      const hasDir = items.some((it) => it.type === 'dir');
      const r = await ask(items.length === 1 ? t('Remove {name}?', { name: items[0].name }) : t('Remove {n} items?', { n: items.length }), t('Remove'), hasDir ? t('Also delete everything in this folder') : null);
      if (!r) return;
      try {
        for (const it of items) await api.del(filesApi(fx.share, filesJoin(fx.data.path, it.name), hasDir && r.checked ? { recursive: true } : null));
        toast(items.length === 1 ? t('Removed: {name}', { name: items[0].name }) : t('{n} deleted', { n: items.length }));
        fx.picked.clear();
        renderFiles();
      } catch (e) { toast(e.message, true); renderFiles(); }
    });
    $('#filesShare').addEventListener('click', () => {
      if (fx.picked.size !== 1) return;
      const rel = [...fx.picked][0];
      const item = [...$$('[data-files-item]', page)].find((n) => n.dataset.filesItem === rel);
      if (item) filesShare(rel, item.dataset.filesName);
    });
    stage.addEventListener('contextmenu', (e) => {
      // The browser's own menu stays in text fields (e.g. renaming).
      if (e.target.closest('input, textarea')) return;
      const item = e.target.closest('[data-files-item]');
      if (!item && !fx.data) return;
      e.preventDefault();
      fx.menuAt = Date.now();
      openFileMenu(item, e.clientX, e.clientY);
    });
    // Keyboard: the menu key or Shift+F10 opens it for the selected item, or for the folder.
    stage.addEventListener('keydown', (e) => {
      if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) || e.target.closest('input, textarea')) return;
      e.preventDefault();
      const rel = fx.picked.size ? [...fx.picked][fx.picked.size - 1] : null;
      const item = rel ? [...$$('[data-files-item]', page)].find((n) => n.dataset.filesItem === rel) : null;
      const at = (item || stage).getBoundingClientRect();
      openFileMenu(item, at.left + Math.min(40, at.width / 2), at.top + Math.min(40, at.height / 2), item ? ($('.files-hit, button', item) || stage) : stage);
    });
    $('#fileMenu').addEventListener('keydown', (e) => {
      const m = $('#fileMenu'), items = $$('.menu-item', m), i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFileMenu(true); }
      else if (e.key === 'Tab') closeFileMenu(false);
    });
    $('#fileMenu').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-file-act]'); if (!b) return;
      const m = $('#fileMenu');
      const rel = m.dataset.path, kind = m.dataset.kind, name = m.dataset.name;
      closeFileMenu(false);
      const act = b.dataset.fileAct;
      if (act === 'newdir') return showNameRow('mkdir');
      if (act === 'upload') return $('#filesInput').click();
      if (act === 'refresh') return reloadList();
      if (act === 'selectall') { ((fx.data && fx.data.items) || []).forEach((it) => fx.picked.add(filesJoin(fx.data.path, it.name))); paintChrome(); return; }
      if (act === 'remove-all') return $('#filesDel').click();
      if (act === 'download-all') {
        for (const it of pickedItems()) await filesDownload(filesJoin(fx.data.path, it.name), { zip: it.type === 'dir' });
        return;
      }
      if (act === 'path') {
        // The folder on the server (e.g. for an app's folder setting); an account without that sees the place's name.
        const pl = (fx.shares || []).find((x) => x.id === fx.share) || {};
        const text = (pl.path ? pl.path.replace(/\/+$/, '') : placeLabel(fx.share)) + '/' + rel;
        try { await navigator.clipboard.writeText(text); toast(t('Copied: {text}', { text })); }
        catch (ex) { toast(text); }
        return;
      }
      if (act === 'open') return openFileItem({ dataset: { filesItem: rel, filesKind: kind, filesName: name } });
      if (b.dataset.fileAct === 'download') return filesDownload(rel, { zip: kind === 'dir' });
      if (b.dataset.fileAct === 'share') return filesShare(rel, name, kind);
      if (b.dataset.fileAct === 'copy') return filesCopy(rel);
      if (b.dataset.fileAct === 'rename') return showNameRow('rename', { path: rel, name });
      if (b.dataset.fileAct === 'remove') return filesRemoveOne(rel, name, kind);
    });
    document.addEventListener('pointerdown', (e) => {
      const m = $('#fileMenu');
      if (m && !m.hidden && !m.contains(e.target)) closeFileMenu();
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeFileMenu(false); });
    stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('is-over'); });
    stage.addEventListener('dragleave', (e) => { if (!stage.contains(e.relatedTarget)) stage.classList.remove('is-over'); });
    stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('is-over'); uploadFiles(e.dataTransfer.files); });
    stage.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && fx.picked.size === 1) {
        const only = [...fx.picked][0];
        openFileItem([...$$('[data-files-item]', page)].find((n) => n.dataset.filesItem === only));
      }
      if (e.key === 'Backspace' && !e.target.closest('input')) {
        const parts = fx.path.split('/').filter(Boolean);
        if (parts.length) filesOpen(fx.share, parts.slice(0, -1).join('/'));
      }
    });
    // A USB disk or SD card can be plugged in while Files is open.
    setInterval(async () => {
      if ($('#filesPage').hidden) return;
      try {
        const d = await api.get('/api/shares');
        const places = Array.isArray(d.places) ? d.places : [];
        const sig = places.map((p) => p.id).join('|');
        if (sig === fx.placeSig) return;
        fx.placeSig = sig;
        fx.shares = places;
        paintSide(places);
        if (fx.share && !places.some((p) => p.id === fx.share)) {
          const next = places[0];
          if (next) filesOpen(next.id, '', { replace: true });
        }
      } catch (e) { /* keep the list that is already on screen */ }
    }, 4000);
  }
  async function renderFiles() {
    wireFiles();
    const loc = filesLoc();
    const gen = ++fx.gen;
    const stage = $('#filesStage');
    $('#filesNew').hidden = true;
    fx.filter = '';
    const filter = $('#filesFilter');
    if (filter) filter.value = '';
    let shares = fx.shares;
    try {
      const d = await api.get('/api/shares');
      if (gen !== fx.gen) return;
      shares = Array.isArray(d.places) ? d.places : (d.shares || []).map((s) => ({ id: s.name, name: s.name, kind: 'share' }));
      fx.shares = shares;
      fx.placeSig = shares.map((p) => p.id).join('|');
      if (!shares.length && !d.installed) {
        paintSide([]);
        stage.innerHTML = `<p class="files-empty">${esc(t('Samba is not installed yet. Run install.sh again, or on the server: sudo apt install samba'))}</p>`;
        return;
      }
    } catch (e) {
      stage.innerHTML = `<p class="files-empty">${esc(t('The shared folders could not be loaded: {error}', { error: e.message }))}</p>`;
      return;
    }
    if (gen !== fx.gen) return;
    if (!loc.share) {
      paintSide(shares);
      if (shares[0]) return filesOpen(shares[0].id, '', { replace: true });
      stage.innerHTML = `<p class="files-empty">${esc(t('No folders to browse yet.'))}</p>`;
      $('#filesStatus').textContent = '';
      return;
    }
    fx.share = loc.share;
    fx.path = loc.path;
    fx.picked.clear();
    rememberLoc(loc);
    paintSide(shares);
    paintChrome();
    // A folder the account may only read (role user, lib/auth.js): no new folder, no upload. The server refuses it anyway.
    const ro = !!(shares.find((s0) => s0.id === loc.share) || {}).readOnly;
    $('#filesMkdir').hidden = ro; $('#filesUpload').hidden = ro;
    document.body.classList.toggle('files-ro', ro);
    if (!shares.some((s) => s.id === loc.share)) {
      stage.innerHTML = `<p class="files-empty">${esc(t('This folder no longer exists.'))}</p>`;
      return;
    }
    // A folder usually opens within a moment: keep the old listing (dimmed) instead of flashing "Loading…",
    // and only say it is loading when it takes longer.
    stage.setAttribute('aria-busy', 'true');
    const slow = setTimeout(() => { if (gen === fx.gen) stage.innerHTML = `<p class="files-empty">${esc(t('Loading…'))}</p>`; }, 400);
    const done = () => { clearTimeout(slow); stage.removeAttribute('aria-busy'); };
    try { fx.data = await api.get(filesApi(loc.share, loc.path)); }
    catch (e) {
      if (gen !== fx.gen) return;
      done();
      stage.innerHTML = `<p class="files-empty">${esc(e.message)}</p>`;
      return;
    }
    if (gen !== fx.gen) return;
    done();
    paintItems();
  }

  /* --- Backups: the NAS to the cloud or another NAS (rclone), and devices to the NAS (a shared folder per device) */
  const BK_TABS = [['jobs', 'Sync'], ['system', "Apps and VMs"], ['devices', 'Devices'], ['remotes', 'Connections']];
  const DEV_KINDS = { mac: 'Mac', windows: 'Windows PC', linux: 'Linux PC', phone: 'Phone or tablet' };
  const bk = { tab: 'jobs', timer: null, openDevice: null, secret: null }; // secret: a password you see only once
  function backupWindow(tab) {
    if (tab) bk.tab = tab;
    openWindow(t('Backups'), `<p class="lead">${t('Loading…')}</p>`, (body) => backupPane(body));
    rememberWindow('backup', bk.tab);
    onWinClose = () => { clearTimeout(bk.timer); bk.timer = null; loadBackups(); }; // update the widget after changes
  }
  function ago(ms) {
    const s = Math.round((ms - Date.now()) / 1000), a = Math.abs(s);
    const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
    if (a < 60) return rtf.format(0, 'second');
    if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
    if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
    return rtf.format(Math.round(s / 86400), 'day');
  }
  const hhmm = (v) => { const [h, m] = String(v || '03:00').split(':').map(Number); return new Date(2026, 0, 1, h, m).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', ...clockOpts() }); };
  const weekday = (n) => new Date(2026, 9, 18 + Number(n)).toLocaleDateString(LOCALE, { weekday: 'long' }); // 18 October 2026 is a Sunday
  const when = (ms) => new Date(ms).toLocaleString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...clockOpts() });
  function scheduleText(s) {
    if (!s || s.every === 'manual') return t('Manually only');
    if (s.every === 'hourly') return t('Every hour');
    if (s.every === 'daily') return t('Every day at {time}', { time: hhmm(s.time) });
    return t('Every {day} at {time}', { day: weekday(s.day), time: hhmm(s.time) });
  }
  const eta = (sec) => (sec == null ? '' : sec < 60 ? t('{s} s', { s: Math.max(1, Math.round(sec)) }) : duration(sec));
  function runSummary(x) {
    const parts = [t(x.files === 1 ? '{n} file transferred' : '{n} files transferred', { n: nf0.format(x.files || 0) }) + (x.bytes ? ' (' + bytes(x.bytes) + ')' : '')];
    if (x.deletes) parts.push(t('{n} deleted', { n: nf0.format(x.deletes) }));
    return parts.join(' · ');
  }
  function bkProgress(r) {
    const pct = r.percent == null ? 0 : r.percent;
    const line = r.totalBytes ? t('{done} of {total}', { done: bytes(r.bytes), total: bytes(r.totalBytes) }) : t('Comparing files…');
    return `<div class="bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
      <div class="row-sub">${esc(line)}${r.speed ? ' · ' + esc(bytes(r.speed)) + '/s' : ''}${r.eta ? ' · ' + esc(t('{time} left', { time: eta(r.eta) })) : ''}</div>`;
  }
  function runPill(j) {
    const r = j.running;
    if (r) return `<span class="pill">${t(r.kind === 'restore' ? 'Restore' : r.dryRun ? 'Dry run' : 'In progress')}${r.percent != null ? ' ' + Math.floor(r.percent) + '%' : '…'}</span>`;
    const l = j.lastRun;
    if (!l) return `<span class="pill">${t('Not done yet')}</span>`;
    return `<span class="pill ${l.state === 'ok' ? 'ok' : l.state === 'failed' ? 'bad' : 'warn'}">${t(l.state === 'ok' ? 'Succeeded' : l.state === 'failed' ? 'Failed' : 'Stopped')}</span>`;
  }

  async function backupPane(el, quiet) {
    clearTimeout(bk.timer); bk.timer = null;
    if (!quiet) el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let d;
    try { d = await api.get('/api/backup'); } catch (e) { if (!quiet) el.innerHTML = `<p class="lead">${t('The backups could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    if (!el.isConnected) return; // window closed in the meantime or something else opened
    S.backup = { installed: d.installed, jobs: d.jobs, devices: d.devices.length }; renderBackupWidget();
    const scroll = el.scrollTop;
    el.innerHTML = `
      <div class="seg vm-tabs" role="tablist" aria-label="${t('Sections')}">${BK_TABS.map(([k, label]) =>
        `<button type="button" role="tab" aria-selected="${k === bk.tab}" data-bktab="${k}">${t(label, null, 'backup')}</button>`).join('')}</div>
      <div id="bkBody"></div>`;
    el.onclick = (e) => { const b = e.target.closest('[data-bktab]'); if (b) { bk.tab = b.dataset.bktab; rememberWindow('backup', bk.tab); backupPane(el); } };
    const box = $('#bkBody', el);
    ({ jobs: bkJobs, system: bkSystem, devices: bkDevices, remotes: bkRemotes })[bk.tab](box, d, el);
    if (quiet) el.scrollTop = scroll;
    if (bk.tab === 'jobs' && d.jobs.some((j) => j.running)) bk.timer = setTimeout(() => { if (el.isConnected && $('#bkJobList', el)) backupPane(el, true); }, 2000);
  }

  /* tasks: sync with the cloud or another NAS */
  function bkJobs(box, d, el) {
    if (!d.installed) {
      box.innerHTML = `<div class="notice warn">${t('rclone is not installed on the server. Run install.sh again, or on the server: sudo apt install rclone')}</div>`;
      return;
    }
    const remote = (n) => d.remotes.find((r) => r.name === n);
    const row = (j) => {
      const dest = j.remote + ':' + (j.remotePath || '/');
      const here = esc(j.localPath) + dirLink(j.localPath);
      const route = j.direction === 'pull' ? `${esc(dest)} → ${here}` : `${here} → ${esc(dest)}`;
      const r = remote(j.remote), l = j.lastRun;
      const tags = [t(j.mode === 'sync' ? 'Sync' : 'Copy'), j.encrypt ? t('Encrypted') : null, j.versions ? t('Versions {n} days', { n: j.keepDays }) : null].filter(Boolean);
      return `<li>
        <div><div class="row-title">${esc(j.name)} ${runPill(j)}</div>
          <div class="row-sub">${route}${r ? ' · ' + esc(tr(r.label)) : ''}</div>
          <div class="row-sub">${esc(scheduleText(j.schedule))}${j.next ? ' · ' + esc(t('next: {when}', { when: when(j.next) })) : ''} · ${esc(tags.join(' · '))}</div>
          ${!j.running && l ? `<div class="row-sub">${esc(t('Last: {when}', { when: ago(l.ended) }))}${l.state === 'ok' ? ' · ' + esc(runSummary(l)) : ''}</div>` : ''}
          ${!j.running && l && l.state === 'failed' && l.error ? `<div class="row-sub temp-bad">${esc(tr(l.error))}</div>` : ''}</div>
        <div class="row-side btn-row">
          ${j.running ? `<button class="btn sm" type="button" data-bk-stop="${esc(j.id)}">${t('Stop')}</button>` : `<button class="btn sm primary" type="button" data-bk-run="${esc(j.id)}">${t('Start now')}</button>`}
          <button class="btn sm" type="button" data-bk-log="${esc(j.id)}">${t('Logs')}</button>
          <button class="btn sm" type="button" data-bk-edit="${esc(j.id)}"${j.running ? ' disabled' : ''}>${t('Edit')}</button></div>
        ${j.running ? `<div class="row-bar">${bkProgress(j.running)}</div>` : ''}</li>`;
    };
    box.innerHTML = `
      ${d.remotes.length ? '' : `<div class="notice">${t('First create a connection to your cloud or your other NAS.')}<div><button class="btn sm primary" type="button" data-bktab="remotes">${t('Add connection')}</button></div></div>`}
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${t('Tasks')} ${hint(t('Put files from your NAS in the cloud (Google Drive, OneDrive, Dropbox, S3) or on another NAS, on a schedule. Or fetch them from there.'))}</h2>
        <button class="btn sm primary" type="button" data-bk-new${d.remotes.length ? '' : ' disabled'}>+ ${t('Task')}</button></div>
      <ul class="rows bk-rows" id="bkJobList">${d.jobs.map(row).join('') || `<li><span class="muted">${t('No tasks yet.')}</span></li>`}</ul>`;
    const job = (id) => d.jobs.find((j) => j.id === id);
    box.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b || b.dataset.bktab) return;
      if (b.dataset.bkNew != null) return bkJobForm(box, d, el, null);
      if (b.dataset.bkEdit) return bkJobForm(box, d, el, job(b.dataset.bkEdit));
      if (b.dataset.bkLog) return bkLog(box, el, job(b.dataset.bkLog));
      if (b.dataset.bkRun) {
        const j = job(b.dataset.bkRun);
        return withBusy(b, async () => { await api.post('/api/backup/jobs/' + j.id + '/run', {}); toast(t('{name} started.', { name: j.name })); backupPane(el, true); });
      }
      if (b.dataset.bkStop) {
        const j = job(b.dataset.bkStop);
        if (!(await ask(t('Stop {name}? What has already been transferred stays.', { name: j.name }), t('Stop')))) return;
        return withBusy(b, async () => { await api.post('/api/backup/jobs/' + j.id + '/stop', {}); toast(t('{name} is stopping.', { name: j.name })); backupPane(el, true); });
      }
    };
  }

  function bkJobForm(box, d, el, job) {
    clearTimeout(bk.timer);
    const j = job || { name: '', direction: 'push', mode: 'copy', remote: d.remotes[0].name, remotePath: '', localPath: '', schedule: { every: 'daily', time: '03:00', day: 0 },
      versions: false, keepDays: 30, excludes: [], bwlimit: '', encrypt: false };
    const opt = (v, cur, label) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(label)}</option>`;
    const radio = (name, v, cur, title, help) => `<label class="check dev"><input type="radio" name="${name}" value="${v}"${v === cur ? ' checked' : ''}><span><b>${title}</b><small class="muted">${help}</small></span></label>`;
    box.innerHTML = `
      <h2 class="pane-title">${job ? t('Edit {name}', { name: esc(job.name) }) : t('New task')}</h2>
      <form class="form" id="bkJobForm" novalidate>
        <label class="fld"><span>${t('Name')}</span><input class="field" name="name" maxlength="60" value="${esc(j.name)}" autocomplete="off" placeholder="${t("e.g. Photos to Google Drive")}"></label>
        <fieldset class="fld"><span>${t('Direction')}</span><div class="form" style="gap:8px">
          ${radio('direction', 'push', j.direction, t('From the NAS to the cloud or another NAS'), t('A backup of your files outside the house.'))}
          ${radio('direction', 'pull', j.direction, t('From the cloud or another NAS to the NAS'), t('E.g. also keep your Google Drive or OneDrive at home.'))}</div></fieldset>
        <label class="fld"><span>${t('Folder on the NAS')}</span><input class="field" name="localPath" list="bkFolders" value="${esc(j.localPath)}" spellcheck="false" autocomplete="off" placeholder="/tank/photos">
          <datalist id="bkFolders">${d.folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist><small data-local-help></small></label>
        <label class="fld"><span>${t('Connection')}</span><select class="field" name="remote">${d.remotes.map((r) => opt(r.name, j.remote, r.name + ' (' + tr(r.label) + ')')).join('')}</select></label>
        <label class="fld"><span>${t('Folder on the destination')} ${hint(t('Empty = the top folder.'))}</span><span class="inline-form"><input class="field" name="remotePath" value="${esc(j.remotePath)}" spellcheck="false" autocomplete="off" placeholder="${t('e.g. Backups/Freddy')}">
          <button class="btn" type="button" data-browse>${t('Browse')}</button></span></label>
        <div class="bk-browse" id="bkBrowse" hidden></div>
        <fieldset class="fld"><span>${t('How')}</span><div class="form" style="gap:8px">
          ${radio('mode', 'copy', j.mode, t('Copy'), t('Transfer new and changed files. What you delete stays on the other side.'))}
          ${radio('mode', 'sync', j.mode, t('Sync'), t('The destination becomes an exact copy: what you delete disappears there too.'))}</div></fieldset>
        <fieldset class="fld"><span>${t('When')}</span><span class="inline-form">
          <select class="field" name="every">${[['manual', 'Manually only'], ['hourly', 'Every hour'], ['daily', 'Every day'], ['weekly', 'Every week']].map(([v, l]) => opt(v, j.schedule.every, t(l))).join('')}</select>
          <select class="field" name="day" data-sched="weekly" aria-label="${t('Day')}">${[1, 2, 3, 4, 5, 6, 0].map((n) => opt(n, j.schedule.day, weekday(n))).join('')}</select>
          <input class="field" type="time" name="time" data-sched="time" value="${esc(j.schedule.time)}" aria-label="${t('Time')}"></span>
          <small data-sched-help>${t('At a fixed time, e.g. at night. If the server was off, it catches up as soon as it is back on.')}</small></fieldset>
        <div class="form" data-push>
          ${job ? (j.encrypt ? `<p class="muted small">${t('This task is encrypted. The password can no longer be changed.')}</p>` : '') : `
          <label class="check"><input type="checkbox" name="encrypt"> ${t('Encrypt')}</label>
          <div class="form" data-encrypt hidden>
            <p class="muted small">${t('Files and folder names are encrypted before they leave the NAS. Without this password nobody gets them back, not even you. Keep it safe, e.g. in your password manager.')}</p>
            <div class="fld-row">
              <label class="fld"><span>${t('Password')} ${hint(t('At least 10 characters.'))}</span><input class="field" type="password" name="password" autocomplete="new-password"></label>
              <label class="fld"><span>${t('Repeat password')}</span><input class="field" type="password" name="password2" autocomplete="new-password"></label></div></div>`}
          <label class="check"><input type="checkbox" name="versions"${j.versions ? ' checked' : ''}> ${t('Keep old versions')} ${hint(t('What gets overwritten or deleted first goes to a folder next to it ("… (old versions)"). After the number of days below it disappears.'))}</label>
          <div class="form" data-versions hidden>
            <label class="fld" style="max-width:220px"><span>${t('Days to keep')}</span><input class="field" type="number" name="keepDays" min="1" max="3650" value="${esc(j.keepDays)}"></label></div>
        </div>
        <details class="adv"><summary>${t('Advanced')}</summary><div class="form" style="margin-top:10px">
          <label class="fld"><span>${t('Exclude')} ${hint(t('One pattern per line, as in rclone.'))}</span><textarea class="field" name="excludes" rows="3" spellcheck="false" placeholder="*.tmp&#10;.DS_Store&#10;cache/**">${esc((j.excludes || []).join('\n'))}</textarea>
            </label>
          <label class="fld" style="max-width:260px"><span>${t('Maximum speed')} ${hint(t('In bytes per second, with K, M or G. Empty = as fast as possible.'))}</span><input class="field" name="bwlimit" value="${esc(j.bwlimit)}" placeholder="${t('e.g. 10M')}">
            </label></div></details>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t(job ? 'Save' : 'Create')}</button><button class="btn" type="button" data-cancel>${t('Cancel')}</button></div>
      </form>
      ${job ? `<h2 class="pane-title">${t('More')}</h2>
        <div class="btn-row"><button class="btn" type="button" data-bk-dry>${t('Dry run')}</button>
          ${job.direction === 'push' ? `<button class="btn" type="button" data-bk-restore>${t('Restore…')}</button>` : ''}
          <button class="btn danger" type="button" data-bk-del>${t('Remove')}</button></div>
        <p class="muted small" style="margin-top:8px">${t('A dry run shows in the log what the task would do, without changing anything.')}</p>` : ''}`;
    const f = $('#bkJobForm', box), F = f.elements, err = $('.form-error', f);
    const val = (n) => (f.querySelector(`[name=${n}]:checked`) || {}).value;
    const sync = () => {
      const push = val('direction') === 'push';
      $('[data-push]', f).hidden = !push;
      $('[data-local-help]', f).textContent = push ? t('The folder you want to keep safe.') : t('The files go here. MajaOS creates the folder if it doesn\'t exist yet.');
      $$('[data-sched]', f).forEach((x) => { x.hidden = x.dataset.sched === 'weekly' ? F.every.value !== 'weekly' : F.every.value === 'manual'; });
      $('[data-sched-help]', f).hidden = F.every.value === 'manual';
      if ($('[data-encrypt]', f)) $('[data-encrypt]', f).hidden = !F.encrypt.checked;
      $('[data-versions]', f).hidden = !F.versions.checked;
    };
    f.addEventListener('change', sync); sync();
    $('[data-cancel]', f).addEventListener('click', () => backupPane(el));

    wireRemoteBrowse(f, $('#bkBrowse', box));

    f.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const body = {
        name: F.name.value, direction: val('direction'), mode: val('mode'), remote: F.remote.value, remotePath: F.remotePath.value, localPath: F.localPath.value.trim(),
        schedule: { every: F.every.value, time: F.time.value || '03:00', day: Number(F.day.value) },
        versions: F.versions.checked, keepDays: Number(F.keepDays.value), excludes: F.excludes.value, bwlimit: F.bwlimit.value,
      };
      if (F.encrypt && F.encrypt.checked && body.direction === 'push') {
        if (F.password.value.length < 10) { err.textContent = t('Choose an encryption password of at least 10 characters.'); return; }
        if (F.password.value !== F.password2.value) { err.textContent = t('The two passwords do not match.'); return; }
        body.encrypt = true; body.password = F.password.value;
      }
      if (body.mode === 'sync' && (!job || job.mode !== 'sync' || job.direction !== body.direction)) {
        const dest = body.remote + ':' + (body.remotePath || '/');
        const [src, dst] = body.direction === 'push' ? [body.localPath, dest] : [dest, body.localPath];
        if (!(await ask(t('Syncing makes {dest} an exact copy of {src}: what is in {dest} and not in {src} gets deleted. Continue?', { src, dest: dst }), t('Sync')))) return;
      }
      const btn = $('[type=submit]', f); btn.disabled = true;
      try {
        await api.post('/api/backup/jobs' + (job ? '/' + job.id : ''), body);
        toast(t(job ? '{name} saved.' : 'Task {name} created.', { name: body.name.trim() }));
        backupPane(el);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    if (!job) { F.name.focus(); return; }
    box.querySelector('[data-bk-dry]').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      await api.post('/api/backup/jobs/' + job.id + '/run', { dryRun: true });
      bkLog(box, el, job);
    }));
    const rs = box.querySelector('[data-bk-restore]');
    if (rs) rs.addEventListener('click', () => bkRestore(box, el, job));
    box.querySelector('[data-bk-del]').addEventListener('click', async (e) => {
      const msg = t('Remove task {name}? The files on the NAS and on the destination stay.', { name: job.name })
        + (job.encrypt ? ' ' + t('Note: the encryption key is removed too. Without your password you can then no longer read the encrypted files.') : '');
      if (!(await ask(msg, t('Remove')))) return;
      withBusy(e.target, async () => { await api.del('/api/backup/jobs/' + job.id); toast(t('Task {name} removed.', { name: job.name })); backupPane(el); });
    });
  }

  // Restore: everything from the destination back to a folder on the NAS (by default a new folder next to the original).
  function bkRestore(box, el, job) {
    clearTimeout(bk.timer);
    box.innerHTML = `
      <h2 class="pane-title">${t('Restore {name}', { name: esc(job.name) })}</h2>
      <p class="lead">${t('MajaOS fetches everything from {dest} and puts it in the folder below. Existing files with the same name are overwritten.', { dest: esc(job.remote + ':' + (job.remotePath || '/')) })}${job.encrypt ? ' ' + t('The files are decrypted right away.') : ''}</p>
      <form class="form" id="bkRestoreForm" novalidate>
        <label class="fld"><span>${t('Restore to')}</span><input class="field" name="target" value="${esc(job.localPath.replace(/\/$/, '') + '-teruggezet')}" spellcheck="false" autocomplete="off">
          <small>${t('A new folder is safest: you then choose yourself what to put back. Choose {path} to top up the original folder.', { path: esc(job.localPath) })}</small></label>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Restore')}</button><button class="btn" type="button" data-cancel>${t('Cancel')}</button></div>
      </form>`;
    const f = $('#bkRestoreForm', box);
    $('[data-cancel]', f).addEventListener('click', () => backupPane(el));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const target = f.elements.target.value.trim().replace(/\/+$/, '');
      if (target === job.localPath && !(await ask(t('Restore into {path}? Files with the same name are overwritten by the version from the destination.', { path: target }), t('Restore')))) return;
      const btn = $('[type=submit]', f); btn.disabled = true;
      try { await api.post('/api/backup/jobs/' + job.id + '/restore', { target }); toast(t('Restore started.')); bkLog(box, el, job); }
      catch (ex) { $('.form-error', f).textContent = ex.message; btn.disabled = false; }
    });
  }

  // Browse the folders of a connection: a form with the fields remote and remotePath, a [data-browse] button and an empty panel.
  function wireRemoteBrowse(f, br) {
    const F = f.elements;
    async function browseTo(p) {
      br.hidden = false; br.innerHTML = `<p class="muted small">${t('Loading…')}</p>`;
      let r;
      try { r = await api.get('/api/backup/remotes/' + encodeURIComponent(F.remote.value) + '/browse?path=' + encodeURIComponent(p)); }
      catch (ex) { br.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; return; }
      F.remotePath.value = r.path;
      const up = r.path.replace(/\/?[^/]*$/, '');
      br.innerHTML = `<div class="bk-browse-head"><b>${esc(F.remote.value)}:${esc(r.path || '/')}</b>
          ${r.path && r.path !== '/' ? `<button class="btn sm" type="button" data-dir-up="${esc(up)}">${t('Up one folder')}</button>` : ''}
          <button class="btn sm primary" type="button" data-dir-close>${t('Choose this folder')}</button></div>
        <div class="bk-dirs">${r.dirs.map((x) => `<button class="btn sm" type="button" data-dir="${esc(x)}">${esc(x)}</button>`).join('') || `<span class="muted small">${t('No folders.')}</span>`}</div>`;
      br.onclick = (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.dirClose != null) { br.hidden = true; return; }
        if (b.dataset.dirUp != null) return browseTo(b.dataset.dirUp);
        if (b.dataset.dir) return browseTo((r.path && r.path !== '/' ? r.path.replace(/\/$/, '') + '/' : r.path) + b.dataset.dir);
      };
    }
    $('[data-browse]', f).addEventListener('click', () => browseTo(F.remotePath.value));
    F.remote.addEventListener('change', () => { if (!br.hidden) browseTo(''); });
  }

  // base: /api/backup/jobs/ (sync) or /api/sysbackups/ (apps and VMs).
  async function bkLog(box, el, job, base = '/api/backup/jobs/') {
    clearTimeout(bk.timer);
    const sys = base.includes('sysbackups');
    let l;
    try { l = await api.get(base + job.id + '/log'); } catch (e) { toast(e.message, true); return; }
    if (!box.isConnected) return;
    const old = $('.logs', box), atEnd = !old || old.scrollTop + old.clientHeight >= old.scrollHeight - 20;
    const r = l.running, x = l.last;
    const time = (s) => (s ? new Date(s).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit', ...clockOpts() }) : '');
    box.innerHTML = `
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${esc(job.name)}</h2>
        <span class="btn-row">${r ? `<button class="btn sm" type="button" data-log-stop>${t('Stop')}</button>` : ''}<button class="btn sm" type="button" data-log-back>${t('Back')}</button></span></div>
      ${r ? `<p class="lead">${t(r.kind === 'restore' ? 'Restoring…' : r.dryRun ? 'Dry run in progress: nothing changes.' : 'Working…')}</p><div style="margin-bottom:14px">${sys ? sysProgress(r) : bkProgress(r)}</div>`
        : x ? `<p class="lead"><span class="pill ${x.state === 'ok' ? 'ok' : x.state === 'failed' ? 'bad' : 'warn'}">${t(x.state === 'ok' ? 'Succeeded' : x.state === 'failed' ? 'Failed' : 'Stopped')}</span>
            ${esc(t(x.kind === 'restore' ? 'Restore' : x.dryRun ? 'Dry run' : 'Backup'))} · ${esc(ago(x.ended))} · ${esc(sys ? sysSummary(x) : runSummary(x))}${x.error ? `<br><span class="temp-bad">${esc(tr(x.error))}</span>` : ''}</p>` : ''}
      <pre class="logs logs-big">${l.lines.map((z) => `<span class="ts">${esc(time(z.time))}</span> ${['error', 'critical', 'fatal'].includes(z.level) ? `<span class="err">${esc(tr(z.text))}</span>` : esc(tr(z.text))}`).join('\n') || esc(t('No log yet. Start the task to create one.'))}</pre>`;
    const pre = $('.logs', box);
    if (atEnd) pre.scrollTop = pre.scrollHeight;
    $('[data-log-back]', box).addEventListener('click', () => backupPane(el));
    const stop = $('[data-log-stop]', box);
    if (stop) stop.addEventListener('click', async () => {
      if (!(await ask(t('Stop {name}? What has already been transferred stays.', { name: job.name }), t('Stop')))) return;
      withBusy(stop, () => api.post(base + job.id + '/stop', {}));
    });
    if (r) bk.timer = setTimeout(() => { if (box.isConnected && $('.logs', box)) bkLog(box, el, job, base); }, 2000);
  }

  /* apps and VMs: a copy of the chosen apps (Docker) and VMs in a folder on the NAS (lib/sysbackup.js) */
  const sysProgress = (r) => `<div class="bar" aria-hidden="true"><span style="width:${r.total ? Math.round(((r.done + (r.percent || 0) / 100) / r.total) * 100) : 0}%"></span></div>
    <div class="row-sub">${esc(t('{done} of {total} done', { done: r.done, total: r.total }))}${r.current ? ' · ' + esc(t(r.phase === 'upload' ? 'now: {name}, sending' : 'now: {name}', { name: r.current })) : ''}${r.percent != null ? ' (' + Math.floor(r.percent) + '%)' : ''}</div>`;
  const sysSummary = (x) => [t(x.items === 1 ? '{n} item' : '{n} items', { n: x.items || 0 }), x.size ? bytes(x.size) : null, x.errors ? t('{n} errors', { n: x.errors }) : null].filter(Boolean).join(' · ');

  async function bkSystem(box, d, el) {
    box.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let s;
    try { s = await api.get('/api/sysbackups'); } catch (e) { box.innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    if (!box.isConnected) return;
    const label = (id) => { const a = s.apps.find((x) => x.id === id); return prettyName(a ? a.name : id.split(':')[1]); };
    const row = (j) => {
      const l = j.lastRun;
      const what = [...j.apps.map(label), ...j.vms].join(', ');
      return `<li>
        <div><div class="row-title">${esc(j.name)} ${runPill(j)}</div>
          <div class="row-sub">${esc(what)} → ${esc(j.where || j.dest)}${j.target !== 'remote' && !j.encrypt ? dirLink(j.dest) : ''}${j.encrypt ? ` <span class="pill">${t('Encrypted')}</span>` : ''}</div>
          <div class="row-sub">${esc(scheduleText(j.schedule))}${j.next ? ' · ' + esc(t('next: {when}', { when: when(j.next) })) : ''} · ${esc(t('keep the last {n}', { n: j.keep }))}</div>
          ${!j.running && l ? `<div class="row-sub">${esc(t('Last: {when}', { when: ago(l.ended) }))} · ${esc(sysSummary(l))}</div>` : ''}
          ${!j.running && l && l.state === 'failed' && l.error ? `<div class="row-sub temp-bad">${esc(tr(l.error))}</div>` : ''}</div>
        <div class="row-side btn-row">
          ${j.running ? `<button class="btn sm" type="button" data-sys-stop="${esc(j.id)}">${t('Stop')}</button>` : `<button class="btn sm primary" type="button" data-sys-run="${esc(j.id)}">${t('Start now')}</button>`}
          <button class="btn sm" type="button" data-sys-log="${esc(j.id)}">${t('Logs')}</button>
          <button class="btn sm" type="button" data-sys-restore="${esc(j.id)}"${j.running ? ' disabled' : ''}>${t('Restore…')}</button>
          <button class="btn sm" type="button" data-sys-edit="${esc(j.id)}"${j.running ? ' disabled' : ''}>${t('Edit')}</button></div>
        ${j.running ? `<div class="row-bar">${sysProgress(j.running)}</div>` : ''}</li>`;
    };
    box.innerHTML = `
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${t('Tasks')} ${hint(t('A copy of your apps (settings and data) and VMs (disks and settings): in a folder on the NAS, or through a connection somewhere else, e.g. in the cloud or on another NAS. Encrypt it when it leaves the house.'))}</h2>
        <button class="btn sm primary" type="button" data-sys-new>+ ${t('Task')}</button></div>
      <ul class="rows bk-rows" id="sysList">${s.jobs.map(row).join('') || `<li><span class="muted">${t('No tasks yet.')}</span></li>`}</ul>`;
    const job = (id) => s.jobs.find((j) => j.id === id);
    box.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b || b.dataset.bktab) return;
      if (b.dataset.sysNew != null) return sysJobForm(box, s, el, null);
      if (b.dataset.sysEdit) return sysJobForm(box, s, el, job(b.dataset.sysEdit));
      if (b.dataset.sysLog) return bkLog(box, el, job(b.dataset.sysLog), '/api/sysbackups/');
      if (b.dataset.sysRestore) return sysRestore(box, el, job(b.dataset.sysRestore), s);
      if (b.dataset.sysRun) {
        const j = job(b.dataset.sysRun);
        return withBusy(b, async () => { await api.post('/api/sysbackups/' + j.id + '/run', {}); toast(t('{name} started.', { name: j.name })); bkSystem(box, d, el); });
      }
      if (b.dataset.sysStop) {
        const j = job(b.dataset.sysStop);
        if (!(await ask(t('Stop {name}? What has been saved stays; the apps and VMs start again.', { name: j.name }), t('Stop')))) return;
        return withBusy(b, async () => { await api.post('/api/sysbackups/' + j.id + '/stop', {}); toast(t('{name} is stopping.', { name: j.name })); });
      }
    };
    clearTimeout(bk.timer);
    if (s.jobs.some((j) => j.running)) bk.timer = setTimeout(() => { if (box.isConnected && $('#sysList', box)) bkSystem(box, d, el); }, 3000);
  }

  function sysJobForm(box, s, el, job) {
    clearTimeout(bk.timer);
    const remotes = s.remotes || [];
    const j = job || { name: '', target: 'folder', dest: s.defaultDest || '', remote: remotes.length ? remotes[0].name : '', remotePath: '', encrypt: false,
      apps: [], vms: [], stopApps: true, vmMode: 'live', keep: 7, schedule: { every: 'daily', time: '02:00', day: 0 } };
    const tgt = j.target === 'remote' ? 'remote' : 'folder';
    const opt = (v, cur, l) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`;
    const appRow = (a) => {
      const on = a.containers.some((c) => c.state === 'running');
      const extra = [t(a.containers.length === 1 ? '{n} container' : '{n} containers', { n: a.containers.length }), a.paths.length ? t('{n} folders', { n: a.paths.length }) : t('no data')];
      return `<label class="check dev"><input type="checkbox" name="app" value="${esc(a.id)}"${j.apps.includes(a.id) ? ' checked' : ''}>
        <span><span><b>${esc(prettyName(a.name))}</b> <span class="pill${on ? ' ok' : ''}">${t(on ? 'running' : 'stopped')}</span></span>
          <small class="muted">${esc(extra.join(' · '))}${a.paths.length ? ': ' + esc(a.paths.join(', ')) : ''}</small>
          ${a.skipped.length ? `<small class="muted">${esc(t('Not included: {list}', { list: a.skipped.map((x) => x.path + ' (' + t(x.reason) + ')').join(', ') }))}</small>` : ''}</span></label>`;
    };
    box.innerHTML = `
      <h2 class="pane-title">${job ? t('Edit {name}', { name: esc(job.name) }) : t('New task')}</h2>
      <form class="form" id="sysForm" novalidate>
        <label class="fld"><span>${t('Name')}</span><input class="field" name="name" maxlength="60" value="${esc(j.name)}" autocomplete="off" placeholder="${t('e.g. Apps and Home Assistant')}"></label>
        <fieldset class="fld"><span>${t('Where to')}</span><div class="form" style="gap:8px">
          <label class="check dev"><input type="radio" name="target" value="folder"${tgt === 'folder' ? ' checked' : ''}><span><b>${t('A folder on the NAS')}</b><small class="muted">${t('Fast to restore. But if the NAS itself breaks, burns or is stolen, this copy is gone too.')}</small></span></label>
          <label class="check dev"><input type="radio" name="target" value="remote"${tgt === 'remote' ? ' checked' : ''}${remotes.length ? '' : ' disabled'}><span><b>${t('Somewhere else, through a connection')}</b><small class="muted">${remotes.length ? t('In the cloud (Google Drive, OneDrive, S3…) or on another NAS. Safe when something happens to this one.')
            : t('First add a connection under Connections, e.g. Google Drive or another NAS.')}</small></span></label></div></fieldset>
        <label class="fld" data-target="folder"><span>${t('Folder on the NAS')} ${hint(t('Each time a folder with the date is created here. Preferably choose a different pool than that of your apps and VMs.'))}</span><input class="field" name="dest" list="sysFolders" value="${esc(j.dest || s.defaultDest || '')}" spellcheck="false" autocomplete="off" placeholder="/tank/backups/systeem">
          <datalist id="sysFolders">${s.folders.map((f) => `<option value="${esc(f)}">`).join('')}</datalist>
          </label>
        <div class="form" data-target="remote">
          <label class="fld"><span>${t('Connection')}</span><select class="field" name="remote">${remotes.map((r) => opt(r.name, j.remote, r.name + ' (' + tr(r.label) + ')')).join('')}</select></label>
          <label class="fld"><span>${t('Folder on the destination')} ${hint(t('Empty = the top folder.'))}</span><span class="inline-form"><input class="field" name="remotePath" value="${esc(j.remotePath || '')}" spellcheck="false" autocomplete="off" placeholder="${t('e.g. Backups/Freddy')}">
            <button class="btn" type="button" data-browse>${t('Browse')}</button></span></label>
          <div class="bk-browse" id="sysBrowse" hidden></div>
          <small class="muted">${t('Each item is first prepared on a pool of this NAS, then sent. That pool needs room for the largest app or VM.')}</small></div>
        ${job ? (j.encrypt ? `<p class="muted small">${t('This task is encrypted. The password can no longer be changed.')}</p>` : '') : `
        <label class="check"><input type="checkbox" name="encrypt"> ${t('Encrypt')} ${hint(t('Recommended when the copy leaves the house: whoever gets the files, can\'t read them without your password.'))}</label>
        <div class="form" data-encrypt hidden>
          <p class="muted small">${t('Everything is encrypted before it is stored, also the file names. Without this password nobody gets it back, not even you. Keep it safe, e.g. in your password manager.')}</p>
          <div class="fld-row">
            <label class="fld"><span>${t('Password')} ${hint(t('At least 10 characters.'))}</span><input class="field" type="password" name="password" autocomplete="new-password"></label>
            <label class="fld"><span>${t('Repeat password')}</span><input class="field" type="password" name="password2" autocomplete="new-password"></label></div></div>`}
        <fieldset class="fld"><span>${t('Apps')}</span>
          ${s.apps.length ? `<div class="form" style="gap:6px">${s.apps.map(appRow).join('')}</div>` : `<span class="muted small">${t('No apps found.')}</span>`}
          <small>${t('Included: the compose files, folders in the app data and Docker volumes. Other mounted folders, such as your media, are not: keep those safe with Sync.')}</small></fieldset>
        <label class="check"><input type="checkbox" name="stopApps"${j.stopApps ? ' checked' : ''}> ${t('Stop apps briefly during the copy (recommended for databases)')}</label>
        <fieldset class="fld"><span>${t('VMs')}</span>
          ${s.vms.length ? `<div class="check-grid">${s.vms.map((v) => `<label class="check"><input type="checkbox" name="vm" value="${esc(v.name)}"${j.vms.includes(v.name) ? ' checked' : ''}> ${esc(v.name)} <span class="pill${vmKind(v.state) === 'on' ? ' ok' : ''}">${t(vmKind(v.state) === 'on' ? 'on' : 'off')}</span></label>`).join('')}</div>`
            : `<span class="muted small">${t('No VMs found.')}</span>`}</fieldset>
        <fieldset class="fld"><span>${t('VMs that are on')}</span><div class="form" style="gap:8px">
          <label class="check dev"><input type="radio" name="vmMode" value="live"${j.vmMode !== 'shutdown' ? ' checked' : ''}><span><b>${t('Copy while they run')}</b><small class="muted">${t('No interruption. Like a power failure at that moment: usually fine, but not for every database.')}</small></span></label>
          <label class="check dev"><input type="radio" name="vmMode" value="shutdown"${j.vmMode === 'shutdown' ? ' checked' : ''}><span><b>${t('Shut down briefly')}</b><small class="muted">${t('The VM shuts down properly, is copied and starts again. Certainly consistent, but unreachable for a few minutes.')}</small></span></label></div></fieldset>
        <div class="fld-row">
          <label class="fld"><span>${t('When')}</span><select class="field" name="every">${[['manual', 'Manually only'], ['daily', 'Every day'], ['weekly', 'Every week']].map(([v, l]) => opt(v, j.schedule.every, t(l))).join('')}</select></label>
          <label class="fld" data-sched="weekly"><span>${t('Day')}</span><select class="field" name="day">${[1, 2, 3, 4, 5, 6, 0].map((n) => opt(n, j.schedule.day, weekday(n))).join('')}</select></label>
          <label class="fld" data-sched="time"><span>${t('Time')}</span><input class="field" type="time" name="time" value="${esc(j.schedule.time)}"></label>
          <label class="fld"><span>${t('How many to keep')}</span><input class="field" type="number" name="keep" min="1" max="365" value="${esc(j.keep)}"></label>
        </div>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t(job ? 'Save' : 'Create')}</button><button class="btn" type="button" data-cancel>${t('Cancel')}</button>
          ${job ? `<button class="btn danger" type="button" data-sys-del>${t('Remove')}</button>` : ''}</div>
      </form>`;
    const f = $('#sysForm', box), F = f.elements, err = $('.form-error', f);
    const target = () => (f.querySelector('[name=target]:checked') || {}).value || 'folder';
    const sync = () => {
      $$('[data-sched]', f).forEach((x) => { x.hidden = x.dataset.sched === 'weekly' ? F.every.value !== 'weekly' : F.every.value === 'manual'; });
      $$('[data-target]', f).forEach((x) => { x.hidden = x.dataset.target !== target(); });
      if ($('[data-encrypt]', f)) $('[data-encrypt]', f).hidden = !F.encrypt.checked;
    };
    f.addEventListener('change', sync); sync();
    if (remotes.length) wireRemoteBrowse(f, $('#sysBrowse', box));
    $('[data-cancel]', f).addEventListener('click', () => backupPane(el));
    const del = $('[data-sys-del]', f);
    if (del) del.addEventListener('click', async () => {
      const q = t('Remove task {name}? The backups in {dir} stay.', { name: job.name, dir: job.where || job.dest })
        + (job.encrypt ? ' ' + t('Note: the encryption key is removed too. Without your password you can then no longer read the encrypted files.') : '');
      if (!(await ask(q, t('Remove')))) return;
      withBusy(del, async () => { await api.del('/api/sysbackups/' + job.id); toast(t('Task {name} removed.', { name: job.name })); backupPane(el); });
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const body = { name: F.name.value, target: target(), dest: F.dest.value.trim(), remote: F.remote.value, remotePath: F.remotePath.value, apps: $$('[name=app]:checked', f).map((x) => x.value), vms: $$('[name=vm]:checked', f).map((x) => x.value),
        stopApps: F.stopApps.checked, vmMode: (f.querySelector('[name=vmMode]:checked') || {}).value, keep: Number(F.keep.value),
        schedule: { every: F.every.value, time: F.time.value || '02:00', day: Number(F.day.value) } };
      if (F.encrypt && F.encrypt.checked) {
        if (F.password.value.length < 10) { err.textContent = t('Choose an encryption password of at least 10 characters.'); return; }
        if (F.password.value !== F.password2.value) { err.textContent = t('The two passwords do not match.'); return; }
        body.encrypt = true; body.password = F.password.value;
      }
      const btn = $('[type=submit]', f); btn.disabled = true;
      try { await api.post('/api/sysbackups' + (job ? '/' + job.id : ''), body); toast(t(job ? '{name} saved.' : 'Task {name} created.', { name: body.name.trim() })); backupPane(el); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    if (!job) F.name.focus();
  }

  // Restore: per backup (date) an app or VM. What is there now moves aside (.before-restore-<date>), not away.
  async function sysRestore(box, el, job, s) {
    clearTimeout(bk.timer);
    box.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let r;
    try { r = await api.get('/api/sysbackups/' + job.id + '/runs'); } catch (e) { box.innerHTML = `<p class="form-error">${esc(e.message)}</p>`; return; }
    if (!box.isConnected) return;
    const item = (stamp, kind, x) => `<div class="access-row"><span><b>${esc(kind === 'app' ? prettyName(x.name) : x.name)}</b> <span class="muted small">${esc(t(kind === 'app' ? 'app' : 'VM'))}${x.size ? ' · ' + esc(bytes(x.size)) : ''}</span>
        ${x.error ? `<span class="small temp-bad">${esc(tr(x.error))}</span>` : ''}</span>
      ${x.error || (kind === 'app' && !x.file) ? '' : `<button class="btn sm" type="button" data-rs="${esc(stamp)}" data-rs-${kind}="${esc(kind === 'app' ? x.id : x.name)}" data-rs-name="${esc(x.name)}">${t('Restore')}</button>`}</div>`;
    box.innerHTML = `
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${t('Restore {name}', { name: esc(job.name) })}</h2><button class="btn sm" type="button" data-rs-back>${t('Back')}</button></div>
      <p class="lead">${esc(t('Choose a backup and what you want to restore. What is there now is first moved aside (name + .before-restore-<date>) and stays until you remove it yourself.'))}${job.target === 'remote' || job.encrypt ? ' ' + t(job.encrypt ? 'The backup is fetched and decrypted first. With a large VM that takes a while.' : 'The backup is fetched first. With a large VM that takes a while.') : ''}</p>
      ${r.runs.length ? r.runs.map((x, i) => `<details class="adv" style="margin-bottom:8px"${i === 0 ? ' open' : ''}><summary>${esc(new Date(x.created).toLocaleString(LOCALE, { dateStyle: 'full', timeStyle: 'short', ...clockOpts() }))} · ${esc(bytes(x.size))}${x.errors.length ? ` · <span class="temp-bad">${t('{n} errors', { n: x.errors.length })}</span>` : ''}</summary>
          <div class="access-table" style="margin-top:8px">${x.apps.map((a) => item(x.stamp, 'app', a)).join('')}${x.vms.map((v) => item(x.stamp, 'vm', v)).join('')}</div></details>`).join('')
        : `<p class="muted">${t('No backups in {dir} yet.', { dir: esc(r.dest) })}</p>`}`;
    box.onclick = async (e) => {
      if (e.target.closest('[data-rs-back]')) return backupPane(el);
      const b = e.target.closest('[data-rs]'); if (!b) return;
      const app = b.dataset.rsApp, vm = b.dataset.rsVm, name = b.dataset.rsName;
      const q = app ? t('Restore {name} to this backup? The app stops briefly; the current data is moved aside.', { name: prettyName(name) })
        : t('Restore {name} to this backup? Turn the VM off first. The current disks are moved aside.', { name });
      if (!(await ask(q, t('Restore')))) return;
      withBusy(b, async () => {
        await api.post('/api/sysbackups/' + job.id + '/restore', { stamp: b.dataset.rs, ...(app ? { app } : { vm }) });
        toast(t('{name} has been restored.', { name: app ? prettyName(name) : name }));
      });
    };
  }

  /* devices: with the backup app (Kopia) or with a shared folder of their own on the NAS */
  function devHowTo(dev, d) {
    const host = d.hostname, smb = `smb://${host}.local/${dev.name}`, unc = `\\\\${host}\\${dev.name}`;
    const v = { name: '<b>' + esc(dev.name) + '</b>', host: esc(host), user: '<b>' + esc(dev.user) + '</b>', smb: '<code>' + esc(smb) + '</code>', unc: '<code>' + esc(unc) + '</code>' };
    const steps = {
      mac: ['Open System Settings → General → Time Machine.', 'Click + (Add Backup Disk) and choose {name} on {host}.', 'Sign in as {user} with that user\'s password. From now on Time Machine makes a backup every hour when your Mac is at home.'],
      windows: ['Open {unc} in File Explorer and sign in as {user}. Tick Remember my credentials.', 'Open Control Panel → File History → Select drive → Add network location, and choose {unc}.', 'Click Turn on. Another backup program works too: choose {unc} as the destination.'],
      linux: ['Open Backups (Déjà Dup) → Preferences → Storage location → Network server.', 'Type {smb} and sign in as {user}.', 'Turn on automatic backups.'],
      phone: ['Install an app that can back up to an SMB folder, e.g. PhotoSync (iPhone and Android) or FolderSync (Android).', 'Choose SMB (Windows share) as the destination: server {host}, folder {name}, user {user}.', 'Turn on automatic backups, e.g. at night while charging.'],
    }[dev.kind] || [];
    return `<ol class="bk-steps">${steps.map((s) => `<li>${t(s, v)}</li>`).join('')}</ol>
      ${dev.kind === 'mac' ? `<p class="muted small">${t('Don\'t see the folder? First connect to {smb} in the Finder (Go → Connect to Server).', v)}</p>` : ''}`;
  }
  const kopiaUrl = (k, d) => `https://${k.addresses[0] || d.hostname + '.local'}:${k.port}`;
  // Address of MajaOS as you use it in your browser now. Port 80 and 443 stay hidden.
  const nasAddress = () => location.hostname + (location.port && location.port !== '80' && location.port !== '443' ? ':' + location.port : '');
  const pageOnPort = (port) => location.protocol + '//' + location.hostname + ((location.protocol === 'https:' && Number(port) === 443) || (location.protocol === 'http:' && Number(port) === 80) ? '' : ':' + port) + location.pathname + location.hash;
  // On the device: the MajaOS Backup app (pair with a code), or the plain KopiaUI / command line.
  function kopiaHowTo(dev, d) {
    const k = d.kopia, url = kopiaUrl(k, d), name = dev.user.split('@')[0];
    const home = { windows: 'C:\\Users\\…', mac: '/Users/…', linux: '/home/…' }[dev.kind] || '';
    const v = { app: `<a href="${esc(k.appUrl)}" target="_blank" rel="noopener">MajaOS Backup</a>`, nas: '<code>' + esc(nasAddress()) + '</code>',
      link: '<a href="https://kopia.io/docs/installation/" target="_blank" rel="noopener">kopia.io</a>', url: '<code>' + esc(url) + '</code>',
      fp: '<code>' + esc(k.fingerprint || '') + '</code>', user: '<code>' + esc(name) + '</code>', home: '<code>' + esc(home) + '</code>' };
    const cli = `kopia repository connect server --url=${url} --server-cert-fingerprint=${k.fingerprint || ''} --override-username=${name} --override-hostname=${name}`;
    const steps = (list) => `<ol class="bk-steps">${list.map((x) => `<li>${t(x, v)}</li>`).join('')}</ol>`;
    return steps([
      'Download {app} for Windows, Mac or Linux and install the app on the device.',
      'Click Pairing code here. Open the app and type {nas} as the address, and the code.',
      'Choose what you want to keep safe, e.g. Documents and Pictures. From now on the app makes a backup every hour and keeps old versions.',
    ]) + `<details class="adv" style="margin-top:10px"><summary>${t('With the regular KopiaUI or the command line')}</summary>
      ${steps([
        'Download KopiaUI from {link} and install it on the device.',
        'Open KopiaUI and choose Kopia Repository Server.',
        'Fill in {url} as the Server Address, and {fp} as the fingerprint (Trusted server certificate fingerprint).',
        'Open the advanced options (Show Advanced Options) and fill in {user} as both the username and the computer name (Override Username and Override Hostname).',
        'Click Next and type the password of this device.',
        'Click New Snapshot and choose your user folder ({home}). From now on Kopia backs it up every hour while KopiaUI is running, and keeps old versions.',
      ])}
      <p class="muted small" style="margin-top:8px">${t('You restore in KopiaUI: choose a backup and click Restore, or open it as a folder (Mount).')}</p>
      <p class="muted small" style="margin:8px 0 4px">${t('Prefer the command line?')}</p><pre class="logs">${esc(cli)}</pre></details>`;
  }
  // A password you see only once (repository or device), at the top until you confirm you saved it.
  const secretBox = (s) => `<div class="notice warn bk-secret"><b>${esc(s.title)}</b><code class="bk-secret-val${s.code ? ' bk-code' : ''}">${esc(s.value)}</code>
    <span class="muted small">${esc(s.text)}</span>
    ${s.password ? `<details class="adv"><summary>${t('Password for KopiaUI or the command line')}</summary><code class="bk-secret-val" style="margin-top:8px;display:inline-block">${esc(s.password)}</code></details>` : ''}
    <div class="btn-row"><button class="btn sm" type="button" data-copy="${esc(s.value)}">${t('Copy')}</button>
      <button class="btn sm primary" type="button" data-secret-done>${t('I\'ve saved it')}</button></div></div>`;
  const pairSecret = (name, r) => ({ title: t('Pairing code for {name}', { name }), value: r.code, code: true, password: r.password,
    text: t('Open MajaOS Backup on {name}, type {nas} as the address and this code. The code works once and until {time}.', { name, nas: nasAddress(), time: new Date(r.expires).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', ...clockOpts() }) }) });
  function kopiaCard(d) {
    const k = d.kopia, head = `<b>${t('Backup app (Kopia)')}</b>`;
    if (!k.installed) return `<div class="notice">${head}<span>${t('Kopia is not installed on the server. Run install.sh again.')}</span></div>`;
    if (!k.enabled) {
      return `<div class="notice">${head}
        <span>${t('With the free Kopia app, your Windows PCs, Macs and Linux PCs make an encrypted backup to the NAS every hour. Old versions are kept: 24 hourly, 14 days, 8 weeks, 12 months and 3 years.')}</span>
        <form class="inline-form" id="kopiaOn">${k.pool ? '' : `<select class="field" name="pool" aria-label="${t('Pool')}">${d.pools.map((p) => `<option value="${esc(p.name)}">${esc(t('Archive on {pool} ({size} free)', { pool: p.name, size: bytes(p.free) }))}</option>`).join('')}</select>`}
          <button class="btn primary" type="submit"${k.pool || d.pools.length ? '' : ' disabled'}>${t('Turn on')}</button></form></div>`;
    }
    return `<div class="notice">${head} <span class="pill ${k.running ? 'ok' : 'bad'}" style="justify-self:start">${t(k.running ? 'Active' : 'Not running')}</span>
      <dl class="kv" style="margin:0"><dt>${t('Address')}</dt><dd><code>${esc(kopiaUrl(k, d))}</code></dd>
        <dt>${t('Fingerprint')}</dt><dd><code>${esc(k.fingerprint || '–')}</code></dd>
        <dt>${t('Archive')}</dt><dd>${esc(k.path)}${dirLink(k.path)}${k.used != null ? ' · ' + esc(bytes(k.used)) : ''}</dd></dl>
      <div class="btn-row"><button class="btn sm" type="button" data-kopia-off>${t('Turn off')}</button></div></div>`;
  }
  function bkDevices(box, d, el) {
    const k = d.kopia;
    const row = (x) => {
      const app = x.method === 'kopia';
      const pct = !app && x.quota ? Math.min(100, (x.used / x.quota) * 100) : null;
      const size = app ? (x.used ? bytes(x.used) : '') : x.used == null ? '' : x.quota ? t('{used} of {total}', { used: bytes(x.used), total: bytes(x.quota) }) : t('{used} used, no limit', { used: bytes(x.used) });
      const old = x.lastChange && Date.now() - x.lastChange > 3 * 86400000;
      const last = x.lastChange ? t(app ? 'last backup {when}' : 'last changed {when}', { when: ago(x.lastChange) }) : t('no backup yet');
      return `<li>
        <div><div class="row-title">${esc(x.name)} <span class="pill">${t(DEV_KINDS[x.kind] || x.kind)}</span> <span class="pill">${app ? 'Kopia' : t('Shared folder')}</span>${x.connected ? ` <span class="pill ok">${t('connected')}</span>` : ''}</div>
          <div class="row-sub"><span class="${old ? 'temp-warn' : ''}">${esc(last)}</span>${size ? ' · ' + esc(size) : ''}${app && x.folders && x.folders.length ? ' · ' + esc(t(x.folders.length === 1 ? '{n} folder' : '{n} folders', { n: x.folders.length })) : ''}</div>
          ${x.missing ? `<div class="row-sub temp-bad">${t('The dataset {name} is missing. Is the pool mounted?', { name: esc(x.dataset) })}</div>` : ''}
          ${app && !k.enabled ? `<div class="row-sub temp-warn">${t('The backup app is off: this device can\'t make backups.')}</div>` : ''}</div>
        <div class="row-side btn-row">${app ? `<button class="btn sm primary" type="button" data-dev-pair="${esc(x.name)}"${k.enabled ? '' : ' disabled'}>${t('Pairing code')}</button>
          <button class="btn sm" type="button" data-dev-pw="${esc(x.name)}"${k.enabled ? '' : ' disabled'}>${t('New password')}</button>` : ''}
          <button class="btn sm danger" type="button" data-dev-del="${esc(x.name)}">${t('Remove')}</button></div>
        <div class="row-bar">${pct != null ? `<div class="bar" aria-hidden="true"><span class="${level(pct, 80, 92)}" style="width:${pct.toFixed(1)}%"></span></div>` : ''}
          ${app && !k.enabled ? '' : `<details class="adv" style="margin-top:8px"${bk.openDevice === x.name ? ' open' : ''}><summary>${t('How to set it up')}</summary>${app ? kopiaHowTo(x, d) : devHowTo(x, d)}</details>`}</div></li>`;
    };
    const canAdd = d.pools.length && (k.enabled || d.samba);
    box.innerHTML = `
      ${bk.secret ? secretBox(bk.secret) : ''}
      ${kopiaCard(d)}
      ${d.samba ? '' : `<div class="notice warn">${t('Samba is not installed yet. Run install.sh again, or on the server: sudo apt install samba')}</div>`}
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${t('Devices', null, 'backup')} ${hint(t('Backups of your PCs, Macs and phones on the NAS. With the Kopia backup app (Windows, Mac and Linux), or with a shared folder of their own: for Time Machine on a Mac and apps on your phone.'))}</h2>
        <button class="btn sm primary" type="button" data-dev-new${canAdd ? '' : ` disabled title="${t('Create a pool first.')}"`}>+ ${t('Device', null, 'backup')}</button></div>
      <ul class="rows bk-rows">${d.devices.map(row).join('') || `<li><span class="muted">${t(d.pools.length ? 'No devices yet.' : 'No devices yet. First create a pool under Storage.')}</span></li>`}</ul>`;
    const on = $('#kopiaOn', box);
    if (on) on.addEventListener('submit', (e) => {
      e.preventDefault();
      withBusy($('[type=submit]', on), async () => {
        const r = await api.post('/api/backup/kopia', { enabled: true, pool: on.elements.pool ? on.elements.pool.value : undefined });
        if (r.repoPassword) bk.secret = { title: t('Archive password'), value: r.repoPassword, text: t('Keep it somewhere safe, e.g. in your password manager. Without this password nobody can open the archive, not even if the server breaks. It is also on the server in /var/lib/majaos/kopia/server.env.') };
        toast(t('The backup app is on.'));
        backupPane(el);
      });
    });
    box.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b || b.dataset.bktab) return;
      if (b.dataset.secretDone != null) { bk.secret = null; return backupPane(el); }
      if (b.dataset.devNew != null) return bkDeviceForm(box, d, el);
      if (b.dataset.kopiaOff != null) {
        if (!(await ask(t('Turn off the backup app? PCs and Macs with Kopia can then no longer make backups. The backups themselves stay.'), t('Turn off')))) return;
        return withBusy(b, async () => { await api.post('/api/backup/kopia', { enabled: false }); toast(t('The backup app is off.')); backupPane(el); });
      }
      if (b.dataset.devPair) {
        const name = b.dataset.devPair, x = d.devices.find((y) => y.name === name);
        if (x.lastChange && !(await ask(t('Create a pairing code for {name}? The device gets a new password: pair it again in the app afterwards.', { name }), t('Pairing code')))) return;
        return withBusy(b, async () => {
          const r = await api.post('/api/backup/devices/' + encodeURIComponent(name) + '/pair', {});
          bk.secret = pairSecret(name, r);
          bk.openDevice = name; backupPane(el);
        });
      }
      if (b.dataset.devPw) {
        const name = b.dataset.devPw;
        if (!(await ask(t('Create a new password for {name}? The old one stops working right away: type the new one in KopiaUI on the device.', { name }), t('New password')))) return;
        return withBusy(b, async () => {
          const r = await api.post('/api/backup/devices/' + encodeURIComponent(name) + '/password', {});
          bk.secret = { title: t('Password for {name}', { name }), value: r.password, text: t('Type this password in KopiaUI on the device. You only see it here once.') };
          bk.openDevice = name; backupPane(el);
        });
      }
      if (b.dataset.devDel) {
        const x = d.devices.find((y) => y.name === b.dataset.devDel), app = x.method === 'kopia';
        const r = await ask(t(app ? 'Remove {name}? The device can then no longer make backups.' : 'Remove {name}? The shared folder disappears; the device can no longer back up to it.', { name: x.name }), t('Remove'),
          t('Also erase all backups of this device ({size})', { size: bytes(x.used || 0) }));
        if (!r) return;
        withBusy(b, async () => {
          await api.del('/api/backup/devices/' + encodeURIComponent(x.name) + (r.checked ? '?data=1' : ''));
          toast(t(r.checked ? '{name} and its backups have been removed.' : app ? '{name} removed. The backups stay in the Kopia archive.' : '{name} removed. The backups are still in {path}.', { name: x.name, path: x.path }));
          backupPane(el);
        });
      }
    };
  }

  function bkDeviceForm(box, d, el) {
    const k = d.kopia;
    const radio = (v, title, help, off) => `<label class="check dev"><input type="radio" name="method" value="${v}"${off ? ' disabled' : ''}><span><b>${title}</b><small class="muted">${help}</small></span></label>`;
    box.innerHTML = `
      <h2 class="pane-title">${t('New device')}</h2>
      <form class="form" id="bkDevForm" novalidate>
        <fieldset class="fld"><span>${t('How does this device make backups?')}</span><div class="form" style="gap:8px">
          ${radio('kopia', t('With the MajaOS Backup app'), k.enabled ? t('For Windows, Mac and Linux. Pair with a code; encrypted, every hour, and old versions are kept.') : t('First turn on the backup app (under Devices, at the top).'), !k.enabled)}
          ${radio('share', t('With a shared folder of its own'), d.samba ? t('For Time Machine on a Mac, File History on Windows and apps on your phone.') : t('Samba is not installed yet.'), !d.samba)}</div></fieldset>
        <label class="fld"><span>${t('Name')}</span><input class="field" name="name" maxlength="32" autocomplete="off" spellcheck="false" placeholder="${t('e.g. MacBook-Lies')}">
          <small data-name-help></small></label>
        <fieldset class="fld"><span>${t('Kind of device')}</span><div class="choice-row">${Object.entries(DEV_KINDS).map(([kd, l]) =>
          `<label class="choice"><input type="radio" name="kind" value="${kd}"><span>${t(l)}</span></label>`).join('')}</div></fieldset>
        <div class="form" data-share>
          <div class="fld-row">
            <label class="fld"><span>${t('Pool')}</span><select class="field" name="pool">${d.pools.map((p) => `<option value="${esc(p.name)}">${esc(p.name)} (${esc(t('{size} free', { size: bytes(p.free) }))})</option>`).join('')}</select></label>
            <label class="fld"><span>${t('Maximum size (GB)')}</span><input class="field" type="number" name="quotaGb" min="1" step="1" placeholder="${t('no limit')}"></label>
          </div>
          <p class="muted small" style="margin-top:-6px" data-quota-help></p>
          <label class="fld"><span>${t('Who makes the backups?')} ${hint(t('The device signs in to the NAS with this user. Only that user can access the backups.'))}</span><select class="field" name="user">${d.users.map((u) => `<option value="${esc(u)}">${esc(u)}</option>`).join('')}
            <option value="">${t('New user…')}</option></select>
            </label>
          <div class="fld-row" data-new-user hidden>
            <label class="fld"><span>${t('User name')}</span><input class="field" name="newName" maxlength="32" autocomplete="off" spellcheck="false" placeholder="${t('e.g. lisa')}"></label>
            <label class="fld"><span>${t('Password')} ${hint(t('At least 8 characters.'))}</span><input class="field" type="password" name="newPw" autocomplete="new-password"></label>
            <label class="fld"><span>${t('Repeat password')}</span><input class="field" type="password" name="newPw2" autocomplete="new-password"></label>
          </div>
        </div>
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Create')}</button><button class="btn" type="button" data-cancel>${t('Cancel')}</button></div>
      </form>`;
    const f = $('#bkDevForm', box), F = f.elements, err = $('.form-error', f);
    const val = (n) => (f.querySelector(`[name=${n}]:checked`) || {}).value;
    const pick = (n, v) => { const x = f.querySelector(`[name=${n}][value=${v}]`); if (x && !x.disabled) x.checked = true; };
    pick('method', k.enabled ? 'kopia' : 'share'); pick('kind', 'windows');
    const sync = (e) => {
      // A Mac prefers Time Machine; the app doesn't exist for phones.
      if (e && e.target.name === 'kind' && e.target.value === 'mac' && d.samba) pick('method', 'share');
      const app = val('method') === 'kopia';
      f.querySelector('[name=kind][value=phone]').disabled = app;
      if (app && val('kind') === 'phone') pick('kind', 'windows');
      $('[data-share]', f).hidden = app;
      $('[data-new-user]', f).hidden = F.user.value !== '';
      $('[data-name-help]', f).textContent = app ? t('Letters, digits, - and _. You also fill this in on the device.') : t('Letters, digits, - and _. The shared folder gets the same name.');
      $('[data-quota-help]', f).textContent = val('kind') === 'mac' ? t('For Time Machine: about twice the disk of your Mac. Time Machine removes old backups itself when the folder is full.')
        : t('This way one device can\'t fill the whole pool. Empty = no limit.');
    };
    f.addEventListener('change', sync); sync();
    $('[data-cancel]', f).addEventListener('click', () => backupPane(el));
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const method = val('method');
      const body = { name: F.name.value.trim(), kind: val('kind'), method };
      if (method === 'share') {
        Object.assign(body, { pool: F.pool.value, quotaGb: F.quotaGb.value === '' ? '' : Number(F.quotaGb.value) });
        if (F.user.value) body.user = F.user.value;
        else {
          if (F.newPw.value !== F.newPw2.value) { err.textContent = t('The two passwords do not match.'); return; }
          body.newUser = { name: F.newName.value.trim(), password: F.newPw.value };
        }
      }
      const btn = $('[type=submit]', f); btn.disabled = true;
      try {
        const r = await api.post('/api/backup/devices', body);
        if (r.code) bk.secret = pairSecret(body.name, r);
        toast(t(r.code ? '{name} is ready. Install MajaOS Backup on the device and pair with the code.' : 'The folder for {name} is ready. Follow the steps to turn on backups.', { name: body.name }));
        bk.openDevice = body.name; backupPane(el);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    F.name.focus();
  }

  /* connections: cloud and other NAS (rclone) */
  function bkRemotes(box, d, el) {
    if (!d.installed) { bkJobs(box, d, el); return; }
    box.innerHTML = `
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${t('Connections')} ${hint(t('A connection is a place outside this NAS: your cloud or another NAS. Passwords and keys stay on the server.'))}</h2>
        <button class="btn sm primary" type="button" data-rm-new>+ ${t('Connection')}</button></div>
      <ul class="rows bk-rows">${d.remotes.map((r) => `<li>
          <div><div class="row-title">${esc(r.name)}</div>
            <div class="row-sub">${esc([tr(r.label), tr(r.detail)].filter(Boolean).join(' · '))}</div>
            <div class="row-sub">${r.usedBy.length ? esc(t('Used by: {list}', { list: r.usedBy.join(', ') })) : t('Not used by any task yet.')}</div>
            <div class="row-sub" data-rm-about="${esc(r.name)}"></div></div>
          <div class="row-side btn-row"><button class="btn sm" type="button" data-rm-test="${esc(r.name)}">${t('Test')}</button>
            ${(d.providers[r.type] || {}).oauth ? `<button class="btn sm" type="button" data-rm-reauth="${esc(r.name)}">${t('Sign in again')}</button>` : ''}
            <button class="btn sm danger" type="button" data-rm-del="${esc(r.name)}"${r.usedBy.length ? ` disabled title="${esc(t('Still used by a task.'))}"` : ''}>${t('Remove')}</button></div></li>`).join('')
        || `<li><span class="muted">${t('No connections yet.')}</span></li>`}</ul>`;
    box.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b || b.dataset.bktab) return;
      if (b.dataset.rmNew != null) return bkRemoteForm(box, d, el, null);
      if (b.dataset.rmReauth) return bkRemoteForm(box, d, el, d.remotes.find((r) => r.name === b.dataset.rmReauth).type, b.dataset.rmReauth);
      if (b.dataset.rmTest) {
        const name = b.dataset.rmTest, out = $(`[data-rm-about="${CSS.escape(name)}"]`, box);
        out.textContent = t('Connecting…'); out.className = 'row-sub';
        return withBusy(b, async () => {
          try {
            const r = await api.post('/api/backup/remotes/' + encodeURIComponent(name) + '/test', {});
            out.className = 'row-sub temp-ok';
            out.textContent = r.about && r.about.free != null ? t('Works. {free} free{total}.', { free: bytes(r.about.free), total: r.about.total ? ' ' + t('of {total}', { total: bytes(r.about.total) }) : '' }) : t('Works.');
          } catch (ex) { out.className = 'row-sub temp-bad'; out.textContent = ex.message; }
        });
      }
      if (b.dataset.rmDel) {
        const name = b.dataset.rmDel;
        if (!(await ask(t('Remove connection {name}? The files on the other side stay.', { name }), t('Remove')))) return;
        withBusy(b, async () => { await api.del('/api/backup/remotes/' + encodeURIComponent(name)); toast(t('Connection {name} removed.', { name })); backupPane(el); });
      }
    };
  }

  const RM_NAME = { drive: 'google', onedrive: 'onedrive', dropbox: 'dropbox', s3: 's3', sftp: 'nas', smb: 'nas', webdav: 'webdav' };
  // reconnect: the name of an existing connection that has to sign in again.
  function bkRemoteForm(box, d, el, type, reconnect) {
    const P = d.providers;
    if (!type) {
      const group = (g, title) => `<h3>${t(title)}</h3><div class="bk-providers">${Object.entries(P).filter(([, p]) => p.group === g).map(([k, p]) =>
        `<button class="store-card widget" type="button" data-rm-type="${esc(k)}"><span><b>${esc(tr(p.label))}</b>${p.hint ? `<small class="muted">${esc(tr(p.hint))}</small>` : ''}</span></button>`).join('')}</div>`;
      box.innerHTML = `<h2 class="pane-title">${t('New connection')}</h2>${group('cloud', 'Cloud')}${group('nas', 'Other NAS or server')}
        <div class="btn-row" style="margin-top:16px"><button class="btn" type="button" data-cancel>${t('Cancel')}</button></div>`;
      box.onclick = (e) => {
        const b = e.target.closest('button'); if (!b || b.dataset.bktab) return;
        if (b.dataset.rmType) bkRemoteForm(box, d, el, b.dataset.rmType);
        if (b.dataset.cancel != null) backupPane(el);
      };
      return;
    }
    box.onclick = null;
    const p = P[type], label = tr(p.label);
    const taken = (n) => d.remotes.some((r) => r.name.toLowerCase() === n.toLowerCase());
    let name = reconnect || RM_NAME[type] || type; for (let i = 2; !reconnect && taken(name); i++) name = (RM_NAME[type] || type) + '-' + i;
    const field = (x) => {
      const attrs = `class="field" name="f:${esc(x.key)}" ${x.placeholder ? `placeholder="${esc(x.placeholder)}"` : ''} autocomplete="${x.type === 'password' ? 'new-password' : 'off'}" spellcheck="false"`;
      const input = x.type === 'select'
        ? `<select class="field" name="f:${esc(x.key)}">${x.options.map(([v, l]) => `<option value="${esc(v)}"${v === x.default ? ' selected' : ''}>${esc(tr(l))}</option>`).join('')}</select>`
        : `<input ${attrs} type="${x.type === 'password' ? 'password' : x.type === 'number' ? 'number' : 'text'}" value="${esc(x.type === 'select' ? '' : x.default || '')}">`;
      return `<label class="fld"><span>${esc(tr(x.label))}${x.required ? '' : ` <em class="muted">${t('(optional)')}</em>`}</span>${input}${x.help ? `<small>${esc(tr(x.help))}</small>` : ''}</label>`;
    };
    box.innerHTML = `
      <h2 class="pane-title">${reconnect ? t('Sign in again: {name}', { name: esc(reconnect) }) : esc(label)}</h2>
      <form class="form" id="bkRmForm" novalidate>
        ${reconnect ? `<input type="hidden" name="name" value="${esc(name)}"><p class="lead">${t('The tasks keep using this connection. Sign in with the same account, otherwise the files end up somewhere else.')}</p>` : `
        <label class="fld"><span>${t('Connection name')} ${hint(t('Letters, digits, - and _. This is how you\'ll see it in the tasks.'))}</span><input class="field" name="name" maxlength="32" value="${esc(name)}" autocomplete="off" spellcheck="false">
          </label>`}
        ${p.oauth ? `
        <ol class="bk-steps">
          <li>${t('Click Sign in. A new {label} tab opens.', { label: esc(label) })}
            <div style="margin-top:8px"><button class="btn primary" type="button" data-auth>${t('Sign in to {label}', { label: esc(label) })}</button> <span class="small" data-auth-link></span></div></li>
          <li>${t('Sign in and click Allow. That tab then shows an error, such as "This site can\'t be reached". That is normal.')}</li>
          <li>${t('Copy the address from the address bar of that tab (it starts with http://127.0.0.1:53682/) and paste it here:')}
            <input class="field" name="url" style="margin-top:8px" spellcheck="false" autocomplete="off" placeholder="http://127.0.0.1:53682/?state=…&amp;code=…" aria-label="${t('Address from the address bar')}"></li>
        </ol>
        <details class="adv"><summary>${t('Doesn\'t it work?')}</summary>
          <p class="muted small" style="margin:8px 0">${t('Install rclone on your computer (rclone.org) and run this in a terminal. Sign in, then paste everything between ---> and <---End paste below.')}</p>
          <pre class="logs">rclone authorize "${esc(type)}"</pre>
          <textarea class="field" name="token" rows="3" spellcheck="false" style="margin-top:8px" aria-label="${t('Token')}"></textarea></details>`
        : p.fields.map(field).join('')}
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t(p.oauth ? 'Save' : 'Connect')}</button><button class="btn" type="button" data-cancel>${t('Cancel')}</button></div>
      </form>`;
    const f = $('#bkRmForm', box), F = f.elements, err = $('.form-error', f);
    $('[data-cancel]', f).addEventListener('click', () => (reconnect ? backupPane(el) : bkRemoteForm(box, d, el, null)));
    let session = null;
    const authBtn = $('[data-auth]', f);
    if (authBtn) authBtn.addEventListener('click', async () => {
      err.textContent = '';
      // Open the tab right away (otherwise the browser blocks it), and fill in the address as soon as the server gives it.
      const w = api === realApi ? window.open('', '_blank') : null;
      authBtn.disabled = true;
      try {
        const r = await api.post('/api/backup/auth', { type });
        session = r.session;
        $('[data-auth-link]', f).innerHTML = `<a href="${esc(r.url)}" target="_blank" rel="noopener">${t('Nothing opens? Click here.')}</a>`;
        if (w) { w.opener = null; w.location.href = r.url; }
        if (api !== realApi) { F.url.value = 'http://127.0.0.1:53682/?state=demo&code=demo'; toast(t('In the demo you don\'t really sign in. The address to paste is already filled in.')); }
        F.url.focus();
      } catch (ex) { if (w) w.close(); err.textContent = ex.message; }
      finally { authBtn.disabled = false; }
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const btn = $('[type=submit]', f); btn.disabled = true; btn.textContent = t('Connecting…');
      try {
        if (p.oauth) {
          const token = F.token.value.trim();
          if (!token && !session) throw new Error(t('First click Sign in to {label}.', { label }));
          await api.post('/api/backup/auth/finish', { name: F.name.value.trim(), type, reconnect: !!reconnect, ...(token ? { token } : { session, url: F.url.value.trim() }) });
        } else {
          const body = { name: F.name.value.trim(), type };
          p.fields.forEach((x) => { body[x.key] = F['f:' + x.key].value; });
          await api.post('/api/backup/remotes', body);
        }
        toast(t(reconnect ? 'Signed in again: {name}' : 'Connection {name} added.', { name: F.name.value.trim() }));
        backupPane(el);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = t(p.oauth ? 'Save' : 'Connect'); }
    });
    if (!reconnect) F.name.select();
  }

  /* --- Settings > Users: who may access which shared folder, directly or through a group */
  const LEVEL = { ro: 'Read', rw: 'Read and write' };
  let usersTab = 'users';
  // Like effectiveUsers in lib/shares.js: directly or through a group, the highest right counts.
  function accessOf(share, groups, user) {
    const via = [];
    let level = share.users[user] || null;
    if (level) via.push(t('directly'));
    for (const [g, l] of Object.entries(share.groups || {})) {
      const gr = groups.find((x) => x.name === g);
      if (!gr || !gr.members.includes(user)) continue;
      via.push(t('via {group}', { group: g }));
      if (level !== 'rw') level = l;
    }
    return { level, via };
  }
  const levelSelect = (name, cur, label) => `<select class="field" name="${esc(name)}" aria-label="${esc(label)}">
    <option value="">${t('None')}</option>${Object.entries(LEVEL).map(([k, l]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${t(l)}</option>`).join('')}</select>`;

  async function usersPane(el, opts = {}) {
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let d;
    try { d = await api.get('/api/shares'); } catch (e) { el.innerHTML = `<p class="lead">${t('The users could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    if (settingsTab() !== 'users') return;
    if (!d.installed) { el.innerHTML = `<p class="lead">${t('Samba is not installed yet. Run install.sh again, or on the server: sudo apt install samba')}</p>`; return; }
    el.innerHTML = `
      <div class="seg vm-tabs" role="tablist" aria-label="${t('Sections')}">
        <button type="button" role="tab" aria-selected="${usersTab === 'users'}" data-utab="users">${t('Users')} (${d.users.length})</button>
        <button type="button" role="tab" aria-selected="${usersTab === 'groups'}" data-utab="groups">${t('Groups')} (${d.groups.length})</button></div>
      <div id="usersBody"></div>`;
    el.onclick = (e) => { const b = e.target.closest('[data-utab]'); if (b) { usersTab = b.dataset.utab; usersPane(el); } };
    el.onchange = null;
    (usersTab === 'groups' ? groupsList : usersList)($('#usersBody', el), d, el, opts);
  }

  function usersList(box, d, el, opts) {
    const row = (u) => {
      const rights = d.shares.map((sh) => ({ sh, ...accessOf(sh, d.groups, u.name) })).filter((x) => x.level);
      const open = opts.open === u.name;
      return `<li>
        <div><div class="row-title">${esc(u.name)}${u.managed ? '' : ` <span class="pill">${t('already existed')}</span>`} ${u.groups.map((g) => `<span class="pill ok">${esc(g)}</span>`).join(' ')}
          ${u.dashboard ? `<span class="pill ${u.dashboard.role === 'admin' ? 'warn' : ''}">${esc(u.dashboard.role === 'admin' ? t('Administrator') : t('Signs in'))}</span>${u.dashboard.mfa ? ' <span class="pill ok">MFA</span>' : u.dashboard.mfaRequired ? ` <span class="pill">${t('MFA required')}</span>` : ''}${u.dashboard.mustChange ? ` <span class="pill">${t('new password at sign-in')}</span>` : ''}` : ''}</div>
          <div class="row-sub">${rights.length ? esc(rights.map((x) => x.sh.name + ' (' + t(x.level === 'rw' ? 'write' : 'read') + ')').join(', ')) : t('No access yet')}</div></div>
        <div class="row-side btn-row"><button class="btn sm" type="button" data-uedit="${esc(u.name)}" aria-expanded="${open}">${t('Permissions')}</button>
          <button class="btn sm" type="button" data-upw="${esc(u.name)}">${t('Password')}</button>
          ${u.managed ? `<button class="btn sm danger" type="button" data-udel="${esc(u.name)}">${t('Remove')}</button>` : ''}</div>
        <form class="inline-form user-edit" data-pw-form="${esc(u.name)}" hidden>
          <input class="field" type="password" name="password" autocomplete="new-password" placeholder="${u.dashboard ? t('New password (at least 10 characters)') : t('New password (at least 8 characters)')}" aria-label="${t('New password')}">
          ${u.dashboard ? `<label class="check"><input type="checkbox" name="mustChange" checked> ${t('Choose a new one at the next sign-in')}</label>` : ''}
          <button class="btn sm primary" type="submit">${t('Save')}</button></form>
        ${open ? userRightsForm(u, d) : ''}</li>`;
    };
    box.innerHTML = `
      ${d.admin ? `<div class="notice"><div><b>${esc(d.admin)}</b> <span class="pill">${t('Administrator')}</span></div>
        <span class="muted small">${t('Signs in to this dashboard and manages everything. You change the password and two-step verification under {link}.', { link: `<a href="#settings/security">${t('Security')}</a>` })}</span></div>` : ''}
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${t('Users')} ${hint(t('With these users and their password you sign in to a shared folder and make backups. Tick May sign in to MajaOS to also let someone sign in here, as User (only Files) or as Administrator.'))}</h2>
        <button class="btn sm primary" type="button" data-unew>+ ${t('User')}</button></div>
      <div id="userNew"></div>
      <ul class="rows">${d.users.map(row).join('') || `<li><span class="muted">${t('No users yet.')}</span></li>`}</ul>`;
    box.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b || b.dataset.utab) return;
      if (b.dataset.unew != null) return newUserForm($('#userNew', box), d, el);
      if (b.dataset.uedit) return usersPane(el, { open: opts.open === b.dataset.uedit ? null : b.dataset.uedit });
      if (b.dataset.upw) { const f = $(`[data-pw-form="${CSS.escape(b.dataset.upw)}"]`, box); f.hidden = !f.hidden; if (!f.hidden) f.elements.password.focus(); return; }
      if (b.dataset.udel) {
        const name = b.dataset.udel;
        if (!(await ask(t('Remove user {name}? They can then no longer access the shared folders, and no longer make backups.', { name }), t('Remove')))) return;
        withBusy(b, async () => { await api.del('/api/share-users/' + encodeURIComponent(name)); toast(t('User {name} deleted.', { name })); usersPane(el); });
      }
    };
    $$('[data-pw-form]', box).forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api.post('/api/share-users/' + encodeURIComponent(f.dataset.pwForm) + '/password', { password: f.elements.password.value, mustChange: !!(f.elements.mustChange && f.elements.mustChange.checked) }); toast(t('Password of {name} changed.', { name: f.dataset.pwForm })); f.hidden = true; f.reset(); usersPane(el); }
      catch (ex) { toast(ex.message, true); }
    }));
    const rf = $('[data-rights-form]', box);
    if (rf) wireDashboardFields(rf);
    if (rf) rf.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = rf.dataset.rightsForm, F = rf.elements, u = d.users.find((x) => x.name === name);
      const body = { groups: d.groups.filter((g) => F['g:' + g.name].checked).map((g) => g.name), access: {} };
      d.shares.forEach((sh) => { body.access[sh.name] = F['s:' + sh.name].value; });
      const btn = $('[type=submit]', rf); btn.disabled = true;
      try {
        await api.post('/api/share-users/' + encodeURIComponent(name), body);
        // Signing in: only when something changed.
        const want = F.dash.checked, had = !!(u && u.dashboard);
        const dash = { enabled: want, role: F.role.value, mustChange: F.mustChange.checked, mfaRequired: F.mfaRequired.checked, ...(F.dashPassword ? { password: F.dashPassword.value } : {}) };
        if (want !== had || (want && (dash.role !== u.dashboard.role || dash.mustChange !== u.dashboard.mustChange || dash.mfaRequired !== u.dashboard.mfaRequired))) {
          if (!want && !(await ask(t('Take away signing in to MajaOS from {name}? The shared folders stay as they are.', { name }), t('Take away')))) { btn.disabled = false; return; }
          await api.post('/api/share-users/' + encodeURIComponent(name) + '/dashboard', dash);
        }
        toast(t('Permissions of {name} saved.', { name })); usersPane(el, { open: name });
      } catch (ex) { $('.form-error', rf).textContent = ex.message; btn.disabled = false; }
    });
  }

  // Rights of one user: tick groups, direct rights per folder, and what that adds up to.
  function userRightsForm(u, d) {
    return `<form class="form user-edit" data-rights-form="${esc(u.name)}" novalidate>
      <fieldset class="fld"><span>${t('Groups')}</span>
        ${d.groups.length ? `<div class="check-grid">${d.groups.map((g) => `<label class="check"><input type="checkbox" name="g:${esc(g.name)}"${g.members.includes(u.name) ? ' checked' : ''}> ${esc(g.name)}</label>`).join('')}</div>`
          : `<span class="muted small">${t('No groups yet. Create one under Groups.')}</span>`}</fieldset>
      ${d.shares.length ? `<table class="rights"><thead><tr><th>${t('Shared folder')}</th><th>${t('Directly')}</th><th>${t('Together')}</th></tr></thead><tbody>
        ${d.shares.map((sh) => { const a = accessOf(sh, d.groups, u.name); return `<tr><td><b>${esc(sh.name)}</b>${sh.timemachine ? ' <span class="pill">Time Machine</span>' : ''}${sh.guest ? ` <span class="pill warn">${t('guests')}</span>` : ''}</td>
          <td>${levelSelect('s:' + sh.name, sh.users[u.name] || '', t('Direct permission on {name}', { name: sh.name }))}</td>
          <td>${a.level ? `${t(LEVEL[a.level])} <span class="via">${esc(a.via.join(', '))}</span>` : `<span class="via">${t('No access')}</span>`}</td></tr>`; }).join('')}</tbody></table>
        <p class="muted small" style="margin-top:-4px">${t('"Together" is what the user may really do: directly or via a group, the highest permission counts. What you change here shows after saving.')}</p>`
        : `<p class="muted small">${t('No shared folders yet.')}</p>`}
      ${dashboardFields(u.dashboard)}
      <p class="form-error" role="alert"></p>
      <div class="btn-row"><button class="btn primary" type="submit">${t('Save')}</button></div></form>`;
  }

  // Sign-in to MajaOS for a user: on/off, role, a new password at the first sign-in, two-step verification required.
  function dashboardFields(dash, { isNew = false } = {}) {
    const on = !!dash, role = (dash && dash.role) || 'user';
    return `<fieldset class="fld dash-fields"><span>${t('Signing in to MajaOS')} ${hint(t('Without this the user only reaches the shared folders (and backups). With it, the user also signs in here: as User only to Files, with the folders they may use; as Administrator to everything.'))}</span>
      <label class="check"><input type="checkbox" name="dash"${on ? ' checked' : ''}> ${t('May sign in to MajaOS')}</label>
      <div class="dash-more"${on ? '' : ' hidden'}>
        <div class="seg" role="radiogroup" aria-label="${esc(t('Role'))}">${[['user', t('User: only Files')], ['admin', t('Administrator: everything')]].map(([k, l]) =>
          `<button type="button" role="radio" aria-checked="${role === k ? 'true' : 'false'}" data-dash-role="${k}">${esc(l)}</button>`).join('')}</div>
        <input type="hidden" name="role" value="${esc(role)}">
        <label class="check"><input type="checkbox" name="mustChange"${(dash ? dash.mustChange : isNew) ? ' checked' : ''}> ${t('Choose a new password at the first sign-in')}</label>
        <label class="check"><input type="checkbox" name="mfaRequired"${dash && dash.mfaRequired ? ' checked' : ''}> ${t('Two-step verification required')}</label>
        ${!on && !isNew ? `<label class="fld"><span>${t('Password to sign in with')} ${hint(t('At least 10 characters. It becomes the password for the shared folders too.'))}</span><input class="field" type="password" name="dashPassword" autocomplete="new-password"></label>` : ''}
      </div></fieldset>`;
  }
  function wireDashboardFields(form) {
    form.addEventListener('change', (e) => { if (e.target.name === 'dash') $('.dash-more', form).hidden = !e.target.checked; });
    form.addEventListener('click', (e) => {
      const b = e.target.closest('[data-dash-role]'); if (!b) return;
      form.elements.role.value = b.dataset.dashRole;
      $$('[data-dash-role]', form).forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    });
  }
  function newUserForm(box, d, el) {
    box.innerHTML = `<form class="form" id="userForm" novalidate style="margin-bottom:14px">
        <div class="fld-row">
          <label class="fld"><span>${t('User name')} ${hint(t('Lowercase letters, digits, - and _.'))}</span><input class="field" name="name" maxlength="32" autocomplete="off" spellcheck="false" placeholder="${t('e.g. lisa')}">
            </label>
          <label class="fld"><span>${t('Password')} ${hint(t('At least 8 characters; at least 10 when the user may also sign in to MajaOS.'))}</span><input class="field" type="password" name="password" autocomplete="new-password"></label>
          <label class="fld"><span>${t('Repeat password')}</span><input class="field" type="password" name="password2" autocomplete="new-password"></label>
        </div>
        ${d.groups.length ? `<fieldset class="fld"><span>${t('Groups')}</span><div class="check-grid">${d.groups.map((g) => `<label class="check"><input type="checkbox" name="g:${esc(g.name)}"> ${esc(g.name)}</label>`).join('')}</div></fieldset>` : ''}
        ${d.shares.length ? `<fieldset class="fld"><span>${t('Permissions')} ${hint(t('Directly on a folder. Through a group comes on top of this: the highest permission counts.'))}</span>
          <table class="rights"><thead><tr><th>${t('Shared folder')}</th><th>${t('Directly')}</th></tr></thead><tbody>
          ${d.shares.map((sh) => `<tr><td><b>${esc(sh.name)}</b>${sh.guest ? ` <span class="pill warn">${t('guests')}</span>` : ''}</td><td>${levelSelect('s:' + sh.name, '', t('Direct permission on {name}', { name: sh.name }))}</td></tr>`).join('')}</tbody></table></fieldset>` : ''}
        ${dashboardFields(null, { isNew: true })}
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Add user')}</button><button class="btn" type="button" data-ucancel>${t('Cancel')}</button></div></form>`;
    const f = $('#userForm', box), F = f.elements;
    wireDashboardFields(f);
    $('[data-ucancel]', f).addEventListener('click', () => { box.innerHTML = ''; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', f); err.textContent = '';
      if (F.password.value !== F.password2.value) { err.textContent = t('The two passwords do not match.'); return; }
      const name = F.name.value.trim(), btn = $('[type=submit]', f); btn.disabled = true;
      const access = Object.fromEntries(d.shares.map((sh) => [sh.name, F['s:' + sh.name].value]).filter(([, v]) => v));
      const dashboard = F.dash.checked ? { role: F.role.value, mustChange: F.mustChange.checked, mfaRequired: F.mfaRequired.checked } : null;
      if (dashboard && F.password.value.length < 10) { err.textContent = t('Choose a password of at least 10 characters.'); btn.disabled = false; return; }
      try {
        await api.post('/api/share-users', { name, password: F.password.value, groups: d.groups.filter((g) => F['g:' + g.name].checked).map((g) => g.name), access, dashboard });
        toast(t('User {name} added.', { name })); usersPane(el);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    F.name.focus();
  }

  function groupsList(box, d, el, opts) {
    if (opts.editGroup !== undefined) return groupForm(box, d, el, opts.editGroup);
    const rightsOf = (g) => d.shares.filter((sh) => sh.groups && sh.groups[g.name]).map((sh) => sh.name + ' (' + t(sh.groups[g.name] === 'rw' ? 'write' : 'read') + ')');
    box.innerHTML = `
      <div class="bays-head"><h2 class="pane-title" style="margin:0">${t('Groups')} ${hint(t('A group gives all its members the same permissions on shared folders, e.g. Family may read media, Parents may write documents. Someone can be in several groups; the highest permission counts.'))}</h2>
        <button class="btn sm primary" type="button" data-gnew${d.users.length ? '' : ` disabled title="${t('Create a user first.')}"`}>+ ${t('Group')}</button></div>
      <ul class="rows">${d.groups.map((g) => `<li>
          <div><div class="row-title">${esc(g.name)}${g.comment ? ` <span class="muted small">${esc(g.comment)}</span>` : ''}</div>
            <div class="share-access">${g.members.map((m) => `<span class="pill">${esc(m)}</span>`).join('') || `<span class="muted small">${t('No members yet')}</span>`}</div>
            <div class="row-sub">${rightsOf(g).length ? esc(t('Permissions: {list}', { list: rightsOf(g).join(', ') })) : t('No permissions on shared folders yet')}</div></div>
          <div class="row-side btn-row"><button class="btn sm" type="button" data-gedit="${esc(g.name)}">${t('Edit')}</button>
            <button class="btn sm danger" type="button" data-gdel="${esc(g.name)}">${t('Remove')}</button></div></li>`).join('')
        || `<li><span class="muted">${t('No groups yet.')}</span></li>`}</ul>`;
    box.onclick = async (e) => {
      const b = e.target.closest('button'); if (!b || b.dataset.utab) return;
      if (b.dataset.gnew != null) return groupForm(box, d, el, null);
      if (b.dataset.gedit) return groupForm(box, d, el, b.dataset.gedit);
      if (b.dataset.gdel) {
        const name = b.dataset.gdel;
        if (!(await ask(t('Remove group {name}? The members lose the permissions they had through this group. The users themselves stay.', { name }), t('Remove')))) return;
        withBusy(b, async () => { await api.del('/api/share-groups/' + encodeURIComponent(name)); toast(t('Group {name} removed.', { name })); usersPane(el); });
      }
    };
  }

  function groupForm(box, d, el, editName) {
    const g = editName ? d.groups.find((x) => x.name === editName) : { name: '', comment: '', members: [] };
    box.onclick = null;
    box.innerHTML = `<h2 class="pane-title">${editName ? t('Edit {name}', { name: esc(editName) }) : t('New group')}</h2>
      <form class="form" id="groupForm" novalidate>
        <div class="fld-row">
          <label class="fld"><span>${t('Name')} ${hint(t('Letters, digits, -, _ and .'))}</span><input class="field" name="name" maxlength="32" value="${esc(g.name)}" autocomplete="off" spellcheck="false" placeholder="${t('e.g. Family')}">
            </label>
          <label class="fld"><span>${t('Description')} <em class="muted">${t('(optional)')}</em></span><input class="field" name="comment" maxlength="100" value="${esc(g.comment)}"></label>
        </div>
        <fieldset class="fld"><span>${t('Members')}</span>
          <div class="check-grid">${d.users.map((u) => `<label class="check"><input type="checkbox" name="m:${esc(u.name)}"${g.members.includes(u.name) ? ' checked' : ''}> ${esc(u.name)}</label>`).join('') || `<span class="muted small">${t('No users yet.')}</span>`}</div></fieldset>
        ${d.shares.length ? `<fieldset class="fld"><span>${t('Permissions on shared folders')}</span>
          <table class="rights"><tbody>${d.shares.map((sh) => `<tr><td><b>${esc(sh.name)}</b>${sh.comment ? ` <span class="via">${esc(sh.comment)}</span>` : ''}</td>
            <td style="width:45%">${levelSelect('s:' + sh.name, editName && sh.groups ? sh.groups[editName] || '' : '', t('Group permission on {name}', { name: sh.name }))}</td></tr>`).join('')}</tbody></table></fieldset>` : ''}
        <p class="form-error" role="alert"></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t(editName ? 'Save' : 'Create')}</button><button class="btn" type="button" data-gcancel>${t('Cancel')}</button></div>
      </form>`;
    const f = $('#groupForm', box), F = f.elements;
    $('[data-gcancel]', f).addEventListener('click', () => usersPane(el));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('.form-error', f); err.textContent = '';
      const body = { name: F.name.value.trim(), comment: F.comment.value, members: d.users.filter((u) => F['m:' + u.name].checked).map((u) => u.name), shares: {} };
      d.shares.forEach((sh) => { body.shares[sh.name] = F['s:' + sh.name].value; });
      const btn = $('[type=submit]', f); btn.disabled = true;
      try {
        await api.post('/api/share-groups' + (editName ? '/' + encodeURIComponent(editName) : ''), body);
        toast(t(editName ? '{name} saved.' : 'Group {name} created.', { name: body.name })); usersPane(el);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    F.name.focus();
  }

  /* --- Security: the terminal on the server */
  function sshNote(cur) {
    const st = cur.sshState || { installed: true, active: !!cur.ssh };
    if (st.installed === false) return t('OpenSSH is not installed on the server, so SSH stays off.');
    if (cur.ssh && st.active) return t('On. Sign in from another computer with an account on this server.');
    if (cur.ssh) return t('SSH is turned on, but the service is not running. Turn it off and on again.');
    return t('Off. Nobody can sign in to this server with SSH.');
  }

  async function securityPane(el) {
    if (isUserRole()) {
      el.innerHTML = `<div id="mfaBox"><p class="lead">${t('Loading…')}</p></div>
        <h2 class="pane-title">${t('Password')} ${hint(t('The same password works for the shared folders.'))}</h2><p class="muted small" id="pwChanged"></p>
        <form class="form" id="pwForm" style="max-width:440px">${passwordFields()}<p class="form-error" role="alert" data-pw-err></p>
          <div class="btn-row"><button class="btn primary" type="submit">${t('Change password')}</button></div></form>`;
      mfaSection($('#mfaBox', el));
      const pwForm = $('#pwForm', el);
      wirePasswordMeter(pwForm);
      api.get('/api/mfa').then((m) => { if ($('#pwChanged', el) && m.passwordChanged) $('#pwChanged', el).textContent = t('Last changed on {date}.', { date: longDate(m.passwordChanged) }); }, () => {});
      pwForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('button[type="submit"]', pwForm); btn.disabled = true;
        try { await submitPassword(pwForm); toast(t('Your new password is set. Other browsers were signed out.')); securityPane(el); }
        catch (ex) { $('[data-pw-err]', pwForm).textContent = ex.message; btn.disabled = false; }
      });
      return;
    }
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let cur;
    try { cur = await api.get('/api/settings'); } catch (e) { el.innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    if (settingsTab() !== 'security') return;
    const needsPw = !S.config.demo && S.config.passwordEnabled;
    el.innerHTML = `
      <div id="mfaBox"><p class="lead">${t('Loading…')}</p></div>
      ${S.config.passwordEnabled ? `<h2 class="pane-title">${t('Password')}</h2>
      <p class="muted small" id="pwChanged"></p>
      <form class="form" id="pwForm" style="max-width:440px">${passwordFields()}
        <p class="form-error" role="alert" data-pw-err></p>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Change password')}</button></div></form>` : ''}
      <div id="httpsBox"></div>
      <h2 class="pane-title">${t('Terminal on the server')} ${hint(t('The terminal icon at the top right opens a root shell on the server. Whoever can open the terminal can do anything on the server: delete files, format disks, read passwords.'))}</h2>
      <div class="form" style="margin-top:12px">
        <label class="check"><input type="checkbox" name="terminal"${cur.terminal ? ' checked' : ''}> ${t('Allow the terminal on the server')}</label>
        <label class="check"><input type="checkbox" name="terminalPassword"${cur.terminalPassword ? ' checked' : ''}${cur.terminal ? '' : ' disabled'}> ${t('Ask for the password again when opening the terminal')}</label>
        <p class="muted small" style="margin-top:-4px">${t('Recommended. That way someone using a signed-in browser (e.g. a shared PC) cannot run root commands right away.')}</p>
      </div>
      <h2 class="pane-title">${t('SSH')} ${hint(t('SSH lets someone sign in to this server from another computer. Leave it off unless you need it.'))}</h2>
      <div class="form" style="margin-top:12px">
        <label class="check"><input type="checkbox" name="ssh"${cur.ssh && (cur.sshState || {}).installed !== false ? ' checked' : ''}${(cur.sshState || {}).installed === false ? ' disabled' : ''}> ${t('Allow SSH')}</label>
        <p class="muted small" style="margin-top:-4px">${esc(sshNote(cur))}</p>
      </div>
      <form class="inline-form sec-confirm" id="secConfirm" hidden>
        <input class="field" type="password" name="password" autocomplete="current-password" placeholder="${t('MajaOS password')}" aria-label="${t('MajaOS password')}">
        <button class="btn primary" type="submit">${t('Confirm')}</button><button class="btn" type="button" data-sec-cancel>${t('Cancel')}</button>
      </form>
      <p class="muted small" id="secHint" hidden>${t('This makes security less strict. Type your password to confirm.')}</p>
      <p class="form-error" role="alert" id="secErr"></p>
      <p class="muted small">${t('Every time someone opens or closes the terminal, it is written to the system log (journalctl -u majaos).')}</p>`;
    mfaSection($('#mfaBox', el));
    httpsSection($('#httpsBox', el), cur);
    const pwForm = $('#pwForm', el);
    if (pwForm) {
      wirePasswordMeter(pwForm);
      api.get('/api/mfa').then((m) => { if ($('#pwChanged', el)) $('#pwChanged', el).textContent = m.passwordChanged ? t('Last changed on {date}.', { date: longDate(m.passwordChanged) }) : t('You\'re still using the password from the installation (in /etc/majaos/majaos.env).'); }, () => {});
      pwForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('button[type="submit"]', pwForm); btn.disabled = true;
        try { await submitPassword(pwForm); pwForm.reset(); wirePasswordMeter(pwForm); toast(t('Your new password is set. Other browsers were signed out.')); securityPane(el); }
        catch (ex) { $('[data-pw-err]', pwForm).textContent = ex.message; }
        finally { btn.disabled = false; }
      });
    }
    const box = (n) => $(`[name="${n}"]`, el), confirmForm = $('#secConfirm', el);
    let pending = null;
    const save = async (body) => {
      $('#secErr', el).textContent = '';
      try {
        const r = await api.post('/api/settings', body);
        S.config.terminal = r.terminal; S.config.terminalPassword = r.terminalPassword && !!S.config.passwordEnabled;
        $('#termBtn').hidden = !r.terminal;
        toast(t('Security saved.'));
        // HTTPS on or off: the server switches in a moment, so go to the other address.
        if (body.https != null && body.https !== (cur.https !== false) && !S.config.demo) {
          const to = r.https !== false ? 'https://' + location.hostname + (r.httpsPort === 443 ? '' : ':' + r.httpsPort)
            : 'http://' + location.hostname + (r.port === 80 ? '' : ':' + r.port);
          setTimeout(() => { location.href = to + location.pathname + location.hash; }, 1500);
          return;
        }
        securityPane(el);
      } catch (e) { $('#secErr', el).textContent = e.message; }
    };
    el.onchange = (e) => {
      const n = e.target.name; if (n !== 'terminal' && n !== 'terminalPassword' && n !== 'ssh' && n !== 'https') return;
      const body = { terminal: box('terminal').checked, terminalPassword: box('terminalPassword').checked };
      if (box('ssh') && !box('ssh').disabled) body.ssh = box('ssh').checked;
      if (box('https')) body.https = box('https').checked;
      const looser = (body.terminal && !cur.terminal) || (!body.terminalPassword && cur.terminalPassword) || (body.ssh && !cur.ssh)
        || (body.https === false && cur.https !== false);
      if (looser && needsPw) {
        pending = body; confirmForm.hidden = false; $('#secHint', el).hidden = false;
        confirmForm.elements.password.focus();
      } else save(body);
    };
    confirmForm.addEventListener('submit', (e) => { e.preventDefault(); if (pending) save({ ...pending, password: confirmForm.elements.password.value }); });
    el.onclick = (e) => { if (e.target.closest('[data-sec-cancel]')) securityPane(el); };
  }

  /* --- Security: HTTPS with the server's own certificate (lib/tls.js) */
  async function httpsSection(box, cur) {
    let st;
    try { st = await api.get('/api/tls'); } catch (e) { box.innerHTML = `<p class="form-error">${esc(e.message)}</p>`; return; }
    const on = cur.https !== false;
    const state = !on ? t('HTTPS is off. Passwords go over the network unencrypted.')
      : !st.listening ? t('HTTPS is not running. Only http works now.')
      : location.protocol === 'https:' ? t('This connection is encrypted.') : t('Open the dashboard with https:// to use the encrypted connection.');
    const steps = [
      t('Mac: open the file. In Keychain Access, double-click the MajaOS certificate, open Trust and choose Always Trust.'),
      t('Windows: open the file, choose Install Certificate, then Local Machine, and put it in Trusted Root Certification Authorities.'),
      t('iPhone and iPad: open the file in Safari and install the profile in Settings. Then turn it on under General → About → Certificate Trust Settings.'),
      t('Android: Settings → Security → Encryption & credentials → Install a certificate → CA certificate.'),
      t('Firefox has its own list: Settings → Privacy & Security → View Certificates → Authorities → Import.'),
    ];
    box.innerHTML = `<h2 class="pane-title">${t('HTTPS')} ${hint(t('The dashboard uses an encrypted connection with its own certificate. Browsers warn about it until you trust that certificate once on each device.'))}</h2>
      <div class="form" style="margin-top:12px">
        <label class="check"><input type="checkbox" name="https"${on ? ' checked' : ''}> ${t('Use HTTPS')}</label>
        <p class="muted small" style="margin-top:-4px">${esc(state)}</p>
        ${st.names ? `<p class="muted small">${esc(t('Valid for: {names}', { names: st.names.join(', ') }))}</p>
        <p class="muted small" style="overflow-wrap:anywhere">${t('Fingerprint: {fp}', { fp: `<code>${esc(st.caFingerprint || '')}</code>` })}</p>` : ''}
        <div class="btn-row">${S.config.demo || !st.caFingerprint ? `<button class="btn" type="button" disabled>${t('Download certificate')}</button>`
          : `<a class="btn" href="/api/tls/ca.crt" download="majaos-ca.crt">${t('Download certificate')}</a>`}</div>
        <details><summary>${t('How do I trust the certificate?')}</summary>
          <ul class="muted small">${steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>
      </div>`;
  }

  /* --- Security: two-step verification (TOTP with an authenticator app) */
  async function mfaSection(box) {
    let st;
    try { st = await api.get('/api/mfa'); } catch (e) { box.innerHTML = `<p class="form-error">${esc(e.message)}</p>`; return; }
    if (!box.isConnected) return;
    const head = box.dataset.noHead ? '' : `<h2 class="pane-title">${t('Two-step verification')} ${hint(t('Besides your password, MajaOS then asks for a 6-digit code from an authenticator app on your phone (e.g. Google Authenticator, Microsoft Authenticator, 1Password or Aegis). Someone who only knows your password can\'t sign in.'))}</h2>`;
    if (!st.available) { box.innerHTML = head + `<p class="muted small">${t('Set a password (APP_PASSWORD) first to use two-step verification.')}</p>`; return; }
    const demoHint = S.config.demo ? `<p class="muted small">${t('Demo: the password is {pw}.', { pw: '<b>demo</b>' })}</p>` : '';
    const since = st.since ? new Date(st.since).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    box.innerHTML = head + (st.enabled ? `
      <div class="mfa-state on"><span class="dot"></span><div><b>${t('On')}</b>
        <div class="muted small">${since ? t('Since {date}.', { date: esc(since) }) + ' ' : ''}${t('{n} recovery codes left.', { n: st.recoveryLeft })}</div></div></div>
      ${st.recoveryLeft < 3 ? `<p class="small" style="color:var(--warn)">${t('You\'re almost out of recovery codes. Create new ones.')}</p>` : ''}
      <div class="btn-row"><button class="btn" type="button" data-mfa="recovery">${t('New recovery codes')}</button>
        <button class="btn danger" type="button" data-mfa="disable">${t('Turn off')}</button></div>` : `
      <div class="mfa-state"><span class="dot"></span><div><b>${t('Off')}</b><div class="muted small">${t('Signing in only asks for your password.')}</div></div>
        <button class="btn primary" type="button" data-mfa="start">${t('Turn on')}</button></div>`) +
      `<div id="mfaStep"></div><p class="form-error" role="alert" id="mfaErr"></p>`;
    const step = $('#mfaStep', box), errEl = $('#mfaErr', box);
    const pwForm = (label, withCode) => `${demoHint}
      <form class="inline-form" data-mfa-form>
        <input class="field" type="password" name="password" autocomplete="current-password" required placeholder="${t('MajaOS password')}" aria-label="${t('MajaOS password')}">
        ${withCode ? `<input class="field mfa-code" name="code" required autocomplete="one-time-code" maxlength="11" placeholder="${t('Code')}" aria-label="${t('Code from the app or a recovery code')}">` : ''}
        <button class="btn primary" type="submit">${esc(label)}</button><button class="btn" type="button" data-mfa-cancel>${t('Cancel')}</button>
      </form>`;
    let action = null;
    const showStep = (html, act) => {
      action = act; errEl.textContent = ''; step.innerHTML = html;
      $$('[data-mfa]', box).forEach((b) => { b.disabled = true; });
      const first = $('input', step); if (first) first.focus();
    };
    const group = (sec) => sec.replace(/(.{4})/g, '$1 ').trim();
    function showSetup(r) {
      showStep(`
        <div class="mfa-setup">
          <div class="mfa-qr">${window.TBQR.svg(r.uri, { size: 180 })}</div>
          <ol class="mfa-steps">
            <li>${t('Open your authenticator app and scan this QR code.')}</li>
            <li>${t('Can\'t scan? Type this key into the app instead:')}<br>
              <button class="mfa-secret" type="button" data-copy="${esc(r.secret)}" title="${t('Copy')}">${esc(group(r.secret))}</button><br>
              <a class="small" href="${esc(r.uri)}">${t('Or open the key directly in an app on this device')}</a></li>
            <li>${t('Type the 6-digit code the app shows now:')}
              <form class="inline-form" data-mfa-form style="margin-top:6px">
                <input class="field mfa-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required aria-label="${t('Code from your authenticator app')}">
                <button class="btn primary" type="submit">${t('Confirm')}</button><button class="btn" type="button" data-mfa-cancel>${t('Cancel')}</button>
              </form></li>
          </ol>
        </div>`, 'enable');
      $('.mfa-code', step).focus();
    }
    function showRecovery(codes, fresh) {
      const text = t('Recovery codes for MajaOS') + '\n\n' + codes.join('\n') + '\n\n' + t('Each code works only once.') + '\n';
      box.innerHTML = head + `
        <div class="mfa-state on"><span class="dot"></span><div><b>${fresh ? t('Two-step verification is on') : t('New recovery codes')}</b>
          <div class="muted small">${t('Keep these recovery codes somewhere safe, e.g. in your password manager. If you lose your phone, sign in with one of these codes. Each code works only once, and you only see them here once.')}</div></div></div>
        <ul class="recovery-list">${codes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
        <div class="btn-row"><button class="btn" type="button" data-rc="copy">${t('Copy')}</button>
          <button class="btn" type="button" data-rc="download">${t('Download')}</button>
          <button class="btn primary" type="button" data-rc="done">${t('I\'ve saved them')}</button></div>`;
      box.onclick = async (e) => {
        const b = e.target.closest('[data-rc]'); if (!b) return;
        if (b.dataset.rc === 'copy') {
          try { await navigator.clipboard.writeText(text); toast(t('Copied.')); } catch (ex) { toast(t('Copying did not work in this browser.'), true); }
        } else if (b.dataset.rc === 'download') {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = 'majaos-herstelcodes.txt';
          document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        } else mfaSection(box);
      };
      box.onsubmit = null;
    }
    box.onclick = async (e) => {
      if (e.target.closest('[data-mfa-cancel]')) { mfaSection(box); return; }
      const b = e.target.closest('[data-mfa]'); if (!b) return;
      if (b.dataset.mfa === 'start') showStep(`<p class="small">${t('Type your password to start.')}</p>` + pwForm(t('Continue')), 'setup');
      if (b.dataset.mfa === 'recovery') showStep(`<p class="small">${t('Type your password and a code from the app. Your old recovery codes stop working.')}</p>` + pwForm(t('Create new codes'), true), 'recovery');
      if (b.dataset.mfa === 'disable') {
        if (!(await ask(t('Turn off two-step verification? Your password alone will be enough to sign in again.'), t('Turn off')))) return;
        showStep(`<p class="small">${t('Type your password and a code from the app to turn off two-step verification.')}</p>` + pwForm(t('Turn off'), true), 'disable');
      }
    };
    box.onsubmit = async (e) => {
      const f = e.target.closest('[data-mfa-form]'); if (!f) return;
      e.preventDefault();
      const btn = $('button[type="submit"]', f), body = {};
      if (f.elements.password) body.password = f.elements.password.value;
      if (f.elements.code) body.code = f.elements.code.value;
      errEl.textContent = ''; btn.disabled = true;
      try {
        const r = await api.post('/api/mfa/' + action, body);
        if (action === 'setup') return showSetup(r);
        if (action === 'enable') {
          if (!S.config.demo) toast(t('Other browsers were signed out. They need to sign in again, now with a code.'));
          return showRecovery(r.recovery, true);
        }
        if (action === 'recovery') return showRecovery(r.recovery, false);
        toast(t('Two-step verification is off.'));
        mfaSection(box);
      } catch (ex) {
        errEl.textContent = ex.message; btn.disabled = false;
        const inp = f.elements.code || f.elements.password; if (inp) inp.select();
        if (ex.status === 410) mfaSection(box).then(() => { $('#mfaErr', box).textContent = ex.message; });
      }
    };
  }

  /* --- Software update: new versions of MajaOS itself (GitHub releases) */
  // Small Markdown reader for release notes. Everything through esc() first, only then formatting: no HTML from GitHub ever gets through.
  function mdToHtml(src) {
    const inline = (x) => esc(x)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<b>$1</b>')
      .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/(^|[\s(])_([^_\s][^_]*)_(?=[\s).,!?]|$)/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
    const out = []; let list = null, para = [], code = null;
    const flush = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } if (list) { out.push(`</${list}>`); list = null; } };
    for (const line of String(src || '').replace(/\r/g, '').split('\n')) {
      if (code != null) { if (/^\s*```/.test(line)) { out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>'); code = null; } else code.push(line); continue; }
      if (/^\s*```/.test(line)) { flush(); code = []; continue; }
      let m;
      if (!line.trim()) { flush(); continue; }
      if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/))) { flush(); out.push(`<h${Math.min(6, m[1].length + 3)}>${inline(m[2])}</h${Math.min(6, m[1].length + 3)}>`); continue; }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }
      if ((m = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/))) {
        const kind = /\d/.test(m[1]) ? 'ol' : 'ul';
        if (para.length) flush();
        if (list !== kind) { if (list) out.push(`</${list}>`); out.push(`<${kind}>`); list = kind; }
        out.push('<li>' + inline(m[2]) + '</li>'); continue;
      }
      if (list) { flush(); }
      para.push(line.trim());
    }
    if (code != null) out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
    flush();
    return out.join('');
  }
  const longDate = (iso) => (iso ? new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '');

  // Notification: red dot on Settings and on the tab, and once per version a notification (per browser).
  S.update = null;
  async function loadUpdate() {
    try { S.update = await api.get('/api/update'); } catch (e) { return; }
    const u = S.update, on = !!(u && u.updateAvailable);
    $('#updDot').hidden = !on; $('#updTabBadge').hidden = !on;
    $('#updTabBadge').textContent = on ? String(u.newer.length) : '';
    renderNotes();
    if (!on) return;
    let seen = null;
    try { seen = localStorage.getItem('tb-update-seen'); } catch (e) { /* private window */ }
    if (seen === u.latest.version) return;
    try { localStorage.setItem('tb-update-seen', u.latest.version); } catch (e) { /* private window */ }
    toast(t('MajaOS {version} is available. See what\'s new in Settings → Software update.', { version: u.latest.version }));
  }

  // Progress of "Update now". During the restart the server is briefly gone: then we just keep asking.
  const UPD_STEPS = [['download', 'Download'], ['extract', 'Unpack'], ['verify', 'Verify'], ['backup', 'Backup'],
    ['install', 'Install'], ['restart', 'Restart'], ['check', 'Test']];
  const UPD_ORDER = ['start', 'download', 'extract', 'verify', 'handover', 'backup', 'install', 'packages', 'restart', 'check', 'rollback', 'done'];
  function updateProgress(el) {
    el.onclick = null; el.onchange = null;
    el.innerHTML = `<div class="upd-run" aria-live="polite">
        <div class="upd-run-head"><b id="updTitle">${t('Updating…')}</b><span class="muted small" id="updPct">0%</span></div>
        <div class="upd-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-labelledby="updTitle"><span id="updFill"></span></div>
        <p class="small" id="updMsg">${t('Starting the update…')}</p>
        <ol class="upd-steps">${UPD_STEPS.map(([k, label]) => `<li data-step="${k}">${t(label)}</li>`).join('')}</ol>
        <p class="muted small" id="updNote">${t('Keep this window open. MajaOS will restart briefly; your apps and VMs keep running.')}</p>
        <div class="btn-row" id="updBtns"></div></div>`;
    let lost = 0, shown = 0;
    const started = Date.now();
    const draw = (p) => {
      const pct = Math.max(shown, Math.min(100, Math.round(p.percent || 0))); shown = pct;
      $('#updFill', el).style.width = pct + '%';
      $('.upd-bar', el).setAttribute('aria-valuenow', String(pct));
      $('#updPct', el).textContent = pct + '%';
      let msg = tr(p.message || '');
      if (p.step === 'download' && p.bytes) msg = t('Downloading version {version}… {done}', { version: p.version, done: bytes(p.bytes) + (p.total ? ' / ' + bytes(p.total) : '') });
      $('#updMsg', el).textContent = msg;
      if (p.step === 'rollback') return; // when rolling back the steps stay as they were
      const at = UPD_ORDER.indexOf(p.step);
      $$('.upd-steps li', el).forEach((li) => {
        const i = UPD_ORDER.indexOf(li.dataset.step);
        li.className = p.state === 'done' || i < at ? 'done' : i === at || (li.dataset.step === 'install' && p.step === 'packages') ? 'now' : '';
      });
    };
    const finish = (p) => {
      const ok = p.state === 'done';
      $('.upd-run', el).classList.add(ok ? 'ok' : 'bad');
      $('#updTitle', el).textContent = ok ? t('Updated to version {version}', { version: p.version }) : p.state === 'rolledback' ? t('Update failed: previous version restored') : t('Update failed');
      $('#updMsg', el).textContent = tr(p.message || '') + (p.reason ? ' ' + tr(p.reason) : '');
      $('#updNote', el).textContent = ok ? t('The page will reload with the new version in a moment.') : t('Your settings, apps and VMs were not touched.');
      $('#updBtns', el).innerHTML = ok ? `<button class="btn primary" type="button" data-upd-reload>${t('Refresh now')}</button>`
        : `<button class="btn" type="button" data-upd-back>${t('Back')}</button>`;
      el.onclick = (e) => {
        if (e.target.closest('[data-upd-reload]')) { if (S.config.demo) updatePane(el); else location.reload(); }
        if (e.target.closest('[data-upd-back]')) updatePane(el);
      };
      $('#updDot').hidden = ok; $('#updTabBadge').hidden = ok;
      if (ok) { toast(t('Updated to version {version}', { version: p.version })); if (!S.config.demo) setTimeout(() => location.reload(), 4000); }
    };
    const poll = async () => {
      if (!el.isConnected || settingsTab() !== 'update') return; // window closed: it continues when opened again
      let p;
      try { p = await api.get('/api/update/progress'); lost = 0; }
      catch (e) {
        // Server restarting: no answer for a while. Give up after 3 minutes.
        if (++lost === 1) $('#updMsg', el).textContent = t('MajaOS is restarting… please wait.');
        if (Date.now() - started > 180000) { finish({ state: 'failed', message: t('MajaOS is not responding. Check on the server: journalctl -u majaos') }); return; }
        setTimeout(poll, 1500); return;
      }
      if (p.state === 'idle') { updatePane(el); return; }
      draw(p);
      if (p.state === 'running') { setTimeout(poll, 700); return; }
      finish(p);
    };
    poll();
  }

  async function updatePane(el) {
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let u;
    try { u = await api.get('/api/update'); } catch (e) { el.innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    if (settingsTab() !== 'update') return;
    S.update = u;
    // A development build: the version plus the commit it was built from.
    const cur = u.build ? `${u.current} (${u.build.branch} · ${String(u.build.commit).slice(0, 7)})` : u.current;
    const mark = '<span class="upd-logo" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M5 15.5 16 6l11 9.5V27H19.5v-7.5h-7V27H5z"/></svg></span>';
    const checked = u.checked ? t('Last checked: {when}', { when: esc(new Date(u.checked).toLocaleString(LOCALE, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', ...clockOpts() })) }) : t('Not checked for updates yet.');
    const notes = (r) => `<article class="notes">
        <div class="notes-head"><h3>${t('Version {version}', { version: esc(r.version) })}${r.name && r.name.replace(/^v/, '') !== r.version ? ' · ' + esc(r.name) : ''}
          ${r.dev ? ` <span class="pill warn">${t('Development')}</span>` : r.prerelease ? ` <span class="pill warn">${t('Beta')}</span>` : ''}</h3>
          <span class="muted small">${esc(longDate(r.published))}${r.url ? ` · <a href="${esc(r.url)}" target="_blank" rel="noopener">${t('On GitHub')}</a>` : ''}</span></div>
        <div class="md">${r.notes.trim() ? mdToHtml(r.notes) : `<p class="muted">${t('No release notes for this version.')}</p>`}</div></article>`;
    // The installed version's notes are always shown; the older ones stay folded.
    const older = u.history.filter((r) => !u.installed || r.version !== u.installed.version);
    const card = u.updateAvailable ? `
      <div class="upd-card new">${mark}<div class="upd-text"><b>${t('MajaOS {version} is available', { version: esc(u.latest.version) })}</b>
        <div class="muted small">${t('You have version {current}.', { current: esc(cur) })} ${u.newer.length > 1 ? t('There are {n} new versions.', { n: u.newer.length }) : ''}</div>
        <div class="muted small">${checked}</div></div>
        <div class="btn-row"><button class="btn" type="button" data-sw="check">${t('Check now')}</button>
          <button class="btn primary" type="button" data-sw="install"${u.install && u.install.ok ? '' : ' disabled'}>${t('Update now')}</button></div></div>
      ${u.install && !u.install.ok ? `<p class="muted small" style="margin-top:-6px">${esc(tr(u.install.reason))}</p>` : ''}` : `
      <div class="upd-card">${mark}<div class="upd-text"><b>${t('MajaOS is up to date')}</b>
        <div class="muted small">${t('Version {current}', { current: esc(cur) })}</div><div class="muted small">${checked}</div></div>
        <button class="btn" type="button" data-sw="check">${t('Check now')}</button></div>`;
    el.innerHTML = card +
      (u.error ? `<div class="upd-error" role="alert">${esc(tr(u.error))}</div>` : '') +
      (u.updateAvailable ? `
        <h2 class="pane-title">${t('What\'s new')}</h2>${u.newer.map(notes).join('')}
        ${u.install && u.install.ok ? '' : `<h2 class="pane-title">${t('Update')}</h2>
        <div class="upd-how"><p class="muted small">${t('Get the new version in the folder with the MajaOS code on the server, and run the install script again. Your settings, apps and VMs stay as they are.')}</p>
          <pre>cd ~/majaos
git pull
sudo ./install.sh</pre></div>`}` : '') +
      (u.installed ? `<h2 class="pane-title">${t('Installed version')}</h2>${notes(u.installed)}` : '') +
      (older.length ? `<details class="upd-older"><summary>${t('Earlier versions')}</summary>${older.map(notes).join('')}</details>` : '') + `
      <section id="debianBox" class="debian-box"><h2 class="pane-title">${t('Debian (the system)')} ${hint(t('Loading…'))}</h2></section>
      <h2 class="pane-title">${t('Settings')}</h2>
      <div class="form">
        <label class="check"><input type="checkbox" name="updateCheck"${u.auto ? ' checked' : ''}> ${t('Check for updates automatically (every 12 hours)')}</label>
        <div class="choice-row" role="radiogroup" aria-label="${t('Kind of versions')}">${[['stable', t('Stable versions only')], ['beta', t('Include beta versions')], ['dev', t('Dev versions (branch {branch})', { branch: u.branch || 'dev' })]].map(([k, name]) => `
          <label class="choice"><input type="radio" name="updateChannel" value="${k}"${k === u.channel ? ' checked' : ''}><span>${esc(name)}</span></label>`).join('')}</div>
        ${u.channel === 'dev' ? `<div class="dev-warn" role="note">
          <h3>${t('Development build')}</h3>
          <p>${t('Every new commit on the {branch} branch is an update. These versions are not tested yet and can contain bugs. Use them only on a test server.', { branch: esc(u.branch || 'dev') })}</p></div>
        <details class="upd-how"><summary>${t('Install from a terminal')}</summary>
          <p class="muted small">${t('Update now installs the newest code of {branch}. In a terminal (SSH, or the terminal at the top right) it works too:', { branch: esc(u.branch || 'dev') })}</p>
          <pre>sudo bash /opt/majaos/deploy/install-branch.sh ${esc(u.branch || 'dev')}</pre>
          <p class="muted small">${t('Back to official versions: the same command with main.')}</p></details>` : ''}
      </div>`;
    debianSection($('#debianBox', el));
    if (u.running) { updateProgress(el); return; } // an update is already running (e.g. after refreshing the page)
    el.onclick = async (e) => {
      if (e.target.closest('[data-sw="install"]')) {
        const v = u.latest.version;
        if (!(await ask(t('Update MajaOS to version {version}? MajaOS will restart briefly; your apps and VMs keep running.', { version: v }), t('Update now')))) return;
        try { await api.post('/api/update/install', { version: v }); updateProgress(el); }
        catch (ex) { toast(ex.message, true); }
        return;
      }
      const b = e.target.closest('[data-sw="check"]'); if (!b) return;
      b.disabled = true; b.textContent = t('Checking…');
      try { await api.post('/api/update/check'); } catch (ex) { toast(ex.message, true); }
      await loadUpdate(); updatePane(el);
    };
    el.onchange = async (e) => {
      const n = e.target.name; if (n !== 'updateCheck' && n !== 'updateChannel') return;
      try {
        await api.post('/api/settings', n === 'updateCheck' ? { updateCheck: e.target.checked } : { updateChannel: e.target.value });
        if (n === 'updateChannel') await api.post('/api/update/check').catch(() => {}); // another channel: look right away
        toast(t('Saved.'));
        await loadUpdate(); updatePane(el);
      } catch (ex) { toast(ex.message, true); }
    };
  }

  /* --- Software update > Debian: what is waiting, automatic security updates, restart needed (lib/debian.js) */
  // The NVIDIA driver: only when there is an NVIDIA card (or its driver). Installing goes through apt-helper (action nvidia).
  function nvidiaCard(nv, busy) {
    if (!nv || (!nv.cards.length && !nv.installed)) return '';
    const name = nv.cards.join(', ') || t('No NVIDIA card found');
    const ok = nv.loaded && nv.toolkit && nv.docker;
    const state = !nv.installed ? t('No driver yet: apps and VMs can\'t use the GPU.')
      : !nv.loaded ? t('Driver installed. Restart the server to load it.')
      : !(nv.toolkit && nv.docker) ? t('Driver {v} works, but Docker can\'t use the GPU yet.', { v: nv.version })
      : t('Driver {v} works; apps can use the GPU.', { v: nv.version });
    const btn = !nv.installed ? t('Install driver') : nv.loaded && !(nv.toolkit && nv.docker) ? t('Install GPU support for Docker') : null;
    return `<div class="upd-card nv-card${ok ? '' : ' new'}"><span class="nv-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="10" rx="2"/><circle cx="9" cy="12" r="2.5"/><circle cx="16" cy="12" r="2.5"/><path d="M5 17v3M19 17v3"/></svg></span>
      <div class="upd-text"><b>NVIDIA · ${esc(name)}</b><div class="muted small">${esc(state)}</div>
        ${nv.secureBoot && !nv.loaded ? `<div class="small temp-warn">${t('Secure Boot is on: the driver won\'t load. Turn Secure Boot off in the BIOS.')}</div>` : ''}</div>
      ${btn ? `<div class="btn-row"><button class="btn primary" type="button" data-deb="nvidia"${busy ? ' disabled' : ''}>${esc(btn)}</button></div>` : ''}</div>`;
  }
  // A planned Debian update: once (date and time) or every day/week, optionally with a restart afterwards (lib/debian.js).
  const debWhen = (ms) => new Date(ms).toLocaleString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', ...clockOpts() });
  function debScheduleHtml(sc) {
    if (!sc) return '';
    const opt = (v, cur, l) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`;
    const pad = (x) => String(x).padStart(2, '0');
    const tomorrow = new Date(Date.now() + 86400000), dflt = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
    const lastAt = sc.last ? debWhen(Date.parse(sc.last.at)) : '';
    const last = !sc.last ? '' : sc.last.ok
      ? t('Last planned update: {when}, done', { when: lastAt }) + (sc.last.restarted ? ' · ' + t('restarted') : '') + (sc.last.note ? ' · ' + tr(sc.last.note) : '')
      : t('Last planned update: {when}', { when: lastAt }) + ' · ' + tr(sc.last.note || 'Failed.');
    return `<details class="upd-older deb-sched-wrap"${sc.every === 'daily' || sc.every === 'weekly' ? ' open' : ''}><summary>${t('Update at a fixed time')}</summary>
      <form class="upd-card deb-sched" id="debSched" novalidate>
      <div class="upd-text"><b>${t('Plan an update')} ${hint(t('Install all waiting Debian updates at a time that suits you, e.g. at night. If the server is off at that time, the update is skipped.'))}</b>
        <div class="muted small">${sc.next ? esc(t('Next update: {when}', { when: debWhen(sc.next) })) : t('No update planned.')}</div>
        ${last ? `<div class="muted small">${esc(last)}</div>` : ''}</div>
      <div class="fld-row">
        <label class="fld"><span>${t('When')}</span><select class="field" name="every">${[['off', 'Not planned'], ['once', 'Once'], ['daily', 'Every day'], ['weekly', 'Every week']].map(([v, l]) => opt(v, sc.every, t(l))).join('')}</select></label>
        <label class="fld" data-when="once"><span>${t('Date')}</span><input class="field" type="date" name="date" value="${esc(sc.date || dflt)}"></label>
        <label class="fld" data-when="weekly"><span>${t('Day')}</span><select class="field" name="day">${[1, 2, 3, 4, 5, 6, 0].map((x) => opt(x, sc.day, weekday(x))).join('')}</select></label>
        <label class="fld" data-when="once daily weekly"><span>${t('Time')}</span><input class="field" type="time" name="time" value="${esc(sc.time || '03:00')}"></label>
      </div>
      <label class="check" data-when="once daily weekly"><input type="checkbox" name="reboot"${sc.reboot ? ' checked' : ''}> ${t('Restart afterwards when an update needs it')} ${hint(t('Only when the update asks for it, e.g. a new kernel. Never when the ZFS module isn\'t ready for the new kernel. Apps and VMs stop during the restart.'))}</label>
      <p class="form-error" role="alert"></p>
      <div class="btn-row"><button class="btn" type="submit">${t('Save')}</button></div>
    </form></details>`;
  }
  // Later…: pick a moment (tonight at 03:00 by default) for the waiting updates.
  async function planDebianUpdate(d, box) {
    const pad = (x) => String(x).padStart(2, '0');
    const local = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
    const night = new Date(); night.setHours(3, 0, 0, 0);
    if (night.getTime() <= Date.now() + 10 * 60000) night.setDate(night.getDate() + 1);
    const recurring = d.schedule && (d.schedule.every === 'daily' || d.schedule.every === 'weekly');
    const text = t('When should the {n} updates for Debian be installed? Apps and VMs keep running; some services restart briefly.', { n: d.updates.length })
      + (recurring ? ' ' + t('This replaces the update at a fixed time.') : '');
    const r = await ask(text, t('Plan'), t('Restart afterwards when an update needs it'), { type: 'datetime-local', value: local(night), min: local(new Date()), label: t('Date and time') });
    if (!r || !r.value) return;
    const [date, time] = r.value.split('T');
    try {
      const sc = await api.post('/api/system-updates/schedule', { every: 'once', date, time: time.slice(0, 5), reboot: r.checked });
      toast(t('Update planned: {when}', { when: debWhen(sc.next) }));
      debianSection(box);
    } catch (ex) { toast(tr(ex.message), true); }
  }
  async function debianSection(box, { lastJob = false } = {}) {
    let d;
    try { d = await api.get('/api/system-updates'); }
    catch (e) { box.innerHTML = `<h2 class="pane-title">${t('Debian (the system)')}</h2><p class="muted small">${esc(e.message)}</p>`; return; }
    S.debian = d; renderNotes(); renderGpuBar();
    if (!box.isConnected) return;
    const busy = d.job && d.job.running;
    const sec = d.security, n = d.updates.length, plan = d.schedule && d.schedule.every !== 'off' ? d.schedule : null;
    const title = n ? t(n === 1 ? '{n} update for Debian' : '{n} updates for Debian', { n }) + (sec ? ' · ' + t(sec === 1 ? '{n} security update' : '{n} security updates', { n: sec }) : '')
      : t('Debian is up to date');
    const when = (iso) => esc(new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', ...clockOpts() }));
    const last = d.auto.last;
    const lastText = !d.auto.installed ? t('Automatic updates are not installed yet.')
      : last ? t('Last automatic run: {when}', { when: when(last.at) }) + ' · ' + (last.nothing ? t('nothing to install') : last.packages.length ? t('{n} packages updated', { n: last.packages.length }) : t('done')) + (last.ok ? '' : ' · ' + t('with errors'))
      : t('Automatic updates haven\'t run yet.');
    const reboot = d.reboot.required ? `<div class="upd-error deb-reboot" role="status">
        <b>${t('A restart is needed to finish the updates.')}</b>
        <div class="muted small">${d.newestKernel && d.newestKernel !== d.kernel ? t('New kernel {new} (now {old}).', { new: esc(d.newestKernel), old: esc(d.kernel) }) + ' ' : ''}${d.reboot.packages.length ? t('Updated: {list}.', { list: esc(d.reboot.packages.join(', ')) }) : ''}</div>
        ${d.reboot.zfsReady === false ? `<p class="small temp-bad">${t('Don\'t restart yet: the ZFS module isn\'t built for the new kernel, so your pools wouldn\'t come online. Run Update Debian now again, or check dkms status in the terminal.')}</p>`
          : `<div class="btn-row"><button class="btn" type="button" data-deb="reboot">${t('Restart now')}</button></div>`}</div>` : '';
    box.innerHTML = `<h2 class="pane-title">${t('Debian (the system)')}</h2>
      <div class="upd-card${n ? ' new' : ''}"><div class="upd-text"><b>${title}</b>
        <div class="muted small">${esc([d.os, d.kernel && t('kernel {k}', { k: d.kernel })].filter(Boolean).join(' · '))}</div>
        <div class="muted small">${d.listsAt ? t('Package lists: {when}', { when: when(d.listsAt) }) : ''}</div>
        ${plan && plan.next ? `<div class="small deb-planned"><b>${esc(t('Planned: {when}', { when: debWhen(plan.next) }))}</b>${plan.reboot ? ' · ' + t('restarts afterwards when needed') : ''}
          ${plan.every === 'once' ? `<button class="linkish" type="button" data-deb="unplan">${t('Cancel')}</button>` : ''}</div>` : ''}</div>
        <div class="btn-row"><button class="btn" type="button" data-deb="check"${busy ? ' disabled' : ''}>${t('Check now')}</button>
          ${n && !(plan && plan.every === 'once') ? `<button class="btn" type="button" data-deb="later"${busy ? ' disabled' : ''}>${t('Later…')}</button>` : ''}
          ${n ? `<button class="btn primary" type="button" data-deb="upgrade"${busy ? ' disabled' : ''}>${t('Update Debian now')}</button>` : ''}</div></div>
      <div data-deb-job></div>
      ${reboot}
      ${nvidiaCard(d.nvidia, busy)}
      <label class="check"><input type="checkbox" data-deb-auto${d.auto.enabled ? ' checked' : ''}${busy ? ' disabled' : ''}> ${t('Install security updates automatically (every day, without restarting by itself)')}</label>
      <p class="muted small">${lastText}</p>
      ${debScheduleHtml(d.schedule)}
      ${n ? `<details class="upd-older"><summary>${t('Waiting updates ({n})', { n })}</summary><ul class="deb-list">${d.updates.map((x) =>
        `<li><b>${esc(x.name)}</b> <span class="muted small">${esc(x.from)} → ${esc(x.version)}</span>${x.security ? ` <span class="pill warn">${t('Security')}</span>` : ''}</li>`).join('')}</ul></details>` : ''}`;
    const jobBox = $('[data-deb-job]', box);
    const jobShell = `<div class="deb-job" role="status"><p class="small"></p><div class="bar"><span></span></div><details><summary>${t('Details')}</summary><pre class="logs"></pre></details></div>`;
    const follow = async () => {
      let p;
      try { p = await api.get('/api/system-updates/progress'); } catch (e) { if (box.isConnected) setTimeout(follow, 2000); return; } // MajaOS restarting (needrestart)
      if (!box.isConnected) return;
      const label = { check: t('Checking for updates'), upgrade: t('Updating Debian'), 'auto-on': t('Turning on automatic updates'), 'auto-off': t('Turning off automatic updates'), nvidia: t('Installing the NVIDIA driver') }[p.action] || '';
      // Only the text changes while it runs: Details stays open (or closed) as the user left it, and the log keeps its
      // place unless it was at the bottom.
      if (p.state === 'idle') { jobBox.innerHTML = ''; }
      else {
        if (!$('.deb-job', jobBox)) jobBox.innerHTML = jobShell;
        $('.deb-job p', jobBox).innerHTML = `<b>${esc(label)}</b> · ${p.running ? esc(tr(p.message || '…')) : p.state === 'done' ? t('Done.') : `<span class="temp-bad">${esc(tr(p.message || t('Failed.')))}</span>`}${p.running && p.percent != null ? ` <span class="muted">${p.percent}%</span>` : ''}`;
        // A percent when apt's output tells it (Update Debian now), otherwise a bar that keeps moving while it runs.
        const bar = $('.deb-job .bar', jobBox), fill = $('span', bar);
        bar.classList.toggle('busy', !!p.running && p.percent == null);
        fill.className = p.state === 'failed' ? 'bad' : '';
        fill.style.width = !p.running ? '100%' : p.percent != null ? p.percent + '%' : '';
        if (p.state === 'failed') $('details', jobBox).open = true;
        const pre = $('pre', jobBox), atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24;
        const text = p.lines.join('\n');
        if (pre.textContent !== text) { pre.textContent = text; if (atEnd) pre.scrollTop = pre.scrollHeight; }
      }
      if (p.running) setTimeout(follow, 1500);
      // Finished: draw the section again (new state), but keep the result of this run in view.
      else if (busy || jobBox.dataset.waiting) { delete jobBox.dataset.waiting; debianSection(box, { lastJob: true }); }
    };
    if (busy || lastJob || (d.job && d.job.state !== 'done')) follow();
    const startJob = async (action) => {
      try {
        await api.post('/api/system-updates/' + action); jobBox.dataset.waiting = '1';
        $$('[data-deb], [data-deb-auto]', box).forEach((b) => { b.disabled = true; });
        jobBox.innerHTML = jobShell; $('.deb-job p', jobBox).textContent = t('Starting…'); $('.deb-job .bar', jobBox).classList.add('busy');
        jobBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        follow();
      }
      catch (ex) { toast(ex.message, true); }
    };
    box.onclick = async (e) => {
      const b = e.target.closest('[data-deb]'); if (!b) return;
      if (b.dataset.deb === 'reboot') return powerAction('reboot');
      if (b.dataset.deb === 'later') return planDebianUpdate(d, box);
      if (b.dataset.deb === 'unplan') {
        try { await api.post('/api/system-updates/schedule', { every: 'off' }); toast(t('No update planned.')); debianSection(box); }
        catch (ex) { toast(tr(ex.message), true); }
        return;
      }
      if (b.dataset.deb === 'upgrade' && !(await ask(t('Install {n} updates for Debian now? Apps and VMs keep running; some services restart briefly.', { n }), t('Update Debian now')))) return;
      if (b.dataset.deb === 'nvidia' && !(await ask(t('Install the NVIDIA driver and GPU support for Docker? This takes a few minutes and downloads about 500 MB. At the end Docker restarts (your apps stop for a moment), and the server needs a restart to load the driver.'), t('Install driver')))) return;
      startJob(b.dataset.deb);
    };
    const sf = $('#debSched', box);
    if (sf) {
      const F = sf.elements;
      const sync = () => { $$('[data-when]', sf).forEach((x) => { x.hidden = !x.dataset.when.split(' ').includes(F.every.value); }); };
      sf.addEventListener('change', sync); sync();
      sf.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = $('button[type=submit]', sf), err = $('.form-error', sf);
        err.textContent = ''; btn.disabled = true;
        try {
          const r = await api.post('/api/system-updates/schedule', { every: F.every.value, date: F.date.value, time: F.time.value, day: F.day.value, reboot: F.reboot.checked });
          toast(r.every === 'off' ? t('No update planned.') : t('Update planned: {when}', { when: debWhen(r.next) }));
          debianSection(box);
        } catch (ex) { err.textContent = tr(ex.message); btn.disabled = false; }
      });
    }
    box.onchange = async (e) => {
      if (!e.target.matches('[data-deb-auto]')) return;
      if (!e.target.checked && !(await ask(t('Turn off automatic security updates? Then you have to install them yourself.'), t('Turn off')))) { e.target.checked = true; return; }
      startJob(e.target.checked ? 'auto-on' : 'auto-off');
    };
  }

  /* --- Hardware: a read-only inventory, with the existing NVIDIA install action when needed. */
  async function hardwarePane(el) {
    const request = String(Number(el.dataset.hwRequest || 0) + 1);
    el.dataset.hwRequest = request;
    el.innerHTML = `<h2 class="pane-title">${t('Hardware')}</h2><p class="muted">${t('Loading…')}</p>`;
    const urls = ['/api/about', '/api/hardware', '/api/storage/disks', '/api/system-updates'];
    const results = await Promise.allSettled(urls.map((url) => api.get(url)));
    if (settingsTab() !== 'hardware' || !el.isConnected || el.dataset.hwRequest !== request) return;
    const value = (i) => results[i].status === 'fulfilled' ? results[i].value : null;
    const error = (i) => results[i].status === 'rejected' ? `<p class="muted small">${esc(results[i].reason.message)}</p>` : '';
    const a = value(0), hw = value(1), disks = value(2), updates = value(3);
    if (hw) S.hardware = hw;
    if (disks) S.hardwareDisks = disks.disks || [];
    const pci = hw && hw.pci || [];
    const grouped = {
      display: pci.filter((d) => d.kind === 'Display'),
      network: pci.filter((d) => d.kind === 'Network'),
      storage: pci.filter((d) => d.kind === 'Storage'),
      other: pci.filter((d) => !['Display', 'Network', 'Storage'].includes(d.kind)),
    };
    const device = (d, usb = false) => {
      const drivers = usb ? d.drivers || [] : d.driver ? [d.driver] : [];
      const meta = usb ? `USB ${d.vendor}:${d.product}` : `${d.kind} · ${d.address}`;
      return `<li class="hw-device"><div><b>${esc(d.name || d.address || d.key)}</b><span class="muted small">${esc(meta)}</span></div>
        <span class="hw-driver ${drivers.length ? 'ready' : ''}">${drivers.length ? `${t('Driver')}: ${esc(drivers.join(', '))}` : usb ? t('Driver not reported') : t('No kernel driver')}</span></li>`;
    };
    const devices = (list, usb = false) => list.length ? `<ul class="hw-devices">${list.map((d) => device(d, usb)).join('')}</ul>` : `<p class="muted small">${t('No devices found.')}</p>`;
    const diskList = (list) => list.length ? `<ul class="hw-devices">${list.map((d) => `<li class="hw-device"><div><b>${esc(d.model || d.name)}</b>
      <span class="muted small">${esc([d.name, d.serial].filter(Boolean).join(' · '))}</span></div><span class="hw-driver ready">${esc(bytes(d.size || 0))}</span></li>`).join('')}</ul>` : `<p class="muted small">${t('No devices found.')}</p>`;
    const section = (title, content) => `<section class="hw-section"><h2 class="pane-title">${t(title)}</h2>${content}</section>`;
    const board = a && a.board || {};
    const overview = a ? `<dl class="kv about-kv hw-overview">
      <dt>${t('Motherboard')}</dt><dd>${esc([board.boardVendor, board.board].filter(Boolean).join(' ') || '–')}</dd>
      <dt>${t('BIOS')}</dt><dd>${esc([board.bios, board.biosDate].filter(Boolean).join(' · ') || '–')}</dd>
      <dt>${t('Processor')}</dt><dd>${esc(a.cpu && a.cpu.brand || '–')}</dd>
      <dt>${t('Cores')}</dt><dd>${esc(a.cpu ? t('{cores} cores, {threads} threads', { cores: a.cpu.cores || '?', threads: a.cpu.threads || '?' }) : '–')}</dd>
      <dt>${t('Memory')}</dt><dd>${a.memory ? esc(bytes(a.memory)) : '–'}</dd>
      <dt>${t('ECC')}</dt><dd>${a.ecc ? (a.ecc.active ? t('Active') + (a.ecc.mode ? ' · ' + esc(a.ecc.mode) : '') : t('Not active')) : t('Unknown')}</dd>
      <dt>${t('Operating system')}</dt><dd>${esc(a.os || '–')}</dd>
      <dt>${t('Kernel')}</dt><dd>${esc(a.kernel || '–')}</dd></dl>` : error(0);
    const nv = updates && updates.nvidia;
    const driverStatus = `${nvidiaCard(nv, !!(updates && updates.job && updates.job.running))}
      <p class="muted small">${t('Kernel drivers for PCI and USB devices are listed below. MajaOS can install NVIDIA GPU support here.')}</p>
      ${error(3)}<div data-hw-job></div>`;
    el.innerHTML = `<div class="hw-head"><div><h2 class="pane-title">${t('Hardware')}</h2><p class="muted small">${t('Devices detected by this server and the drivers currently in use.')}</p></div>
      <button class="btn" type="button" data-hw-refresh>${t('Refresh')}</button></div>
      ${section('System', overview)}
      ${section('Drivers', driverStatus)}
      ${section('Graphics cards', error(1) || devices(grouped.display))}
      ${section('Storage devices', disks ? diskList(disks.disks || []) : error(2))}
      ${section('Network adapters', error(1) || devices(grouped.network))}
      ${section('USB devices', error(1) || devices(hw.usb || [], true))}
      ${section('Storage controllers', error(1) || devices(grouped.storage))}
      ${section('Other PCI devices', error(1) || devices(grouped.other))}`;
    const jobBox = $('[data-hw-job]', el);
    const busy = !!(updates && updates.job && updates.job.running);
    const follow = async () => {
      let p;
      try { p = await api.get('/api/system-updates/progress'); } catch { if (el.isConnected && settingsTab() === 'hardware') setTimeout(follow, 2000); return; }
      if (!jobBox.isConnected || settingsTab() !== 'hardware' || el.dataset.hwRequest !== request) return;
      if (p.state !== 'idle') {
        if (!$('.deb-job', jobBox)) jobBox.innerHTML = `<div class="deb-job"><p class="small"></p><details><summary>${t('Details')}</summary><pre class="logs"></pre></details></div>`;
        const label = { check: t('Checking for updates'), upgrade: t('Updating Debian'), 'auto-on': t('Turning on automatic updates'), 'auto-off': t('Turning off automatic updates'), nvidia: t('Installing the NVIDIA driver') }[p.action] || t('Driver status');
        $('.deb-job p', jobBox).innerHTML = `<b>${esc(label)}</b> · ${p.running ? esc(tr(p.message || '…')) : p.state === 'done' ? t('Done.') : `<span class="temp-bad">${esc(tr(p.message || t('Failed.')))}</span>`}`;
        if (p.state === 'failed') $('details', jobBox).open = true;
        const pre = $('pre', jobBox), atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 24;
        const log = (p.lines || []).join('\n');
        if (pre.textContent !== log) { pre.textContent = log; if (atEnd) pre.scrollTop = pre.scrollHeight; }
      }
      if (p.running) setTimeout(follow, 1500);
      else if (busy || jobBox.dataset.waiting) hardwarePane(el);
    };
    if (busy || (updates && updates.job && updates.job.action === 'nvidia' && updates.job.state === 'failed')) follow();
    el.onclick = async (e) => {
      if (e.target.closest('[data-hw-refresh]')) { hardwarePane(el); return; }
      const b = e.target.closest('[data-deb="nvidia"]'); if (!b) return;
      if (!(await ask(t('Install the NVIDIA driver and GPU support for Docker? This takes a few minutes and downloads about 500 MB. At the end Docker restarts (your apps stop for a moment), and the server needs a restart to load the driver.'), t('Install driver')))) return;
      try {
        b.disabled = true;
        await api.post('/api/system-updates/nvidia');
        jobBox.dataset.waiting = '1';
        follow();
      } catch (ex) { b.disabled = false; toast(ex.message, true); }
    };
  }

  async function aboutPane(el) {
    el.onchange = null;
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let a;
    try { a = await api.get('/api/about'); }
    catch (e) { el.innerHTML = `<p class="lead">${t('The details could not be loaded: {error}', { error: esc(e.message) })}</p>`; return; }
    if (settingsTab() !== 'about') return;
    const b = a.board || {};
    const groups = [
      [t('Server'), [[t('Hostname'), a.hostname], [t('System'), [b.vendor, b.product].filter(Boolean).join(' ')],
        [t('Motherboard'), [b.boardVendor, b.board].filter(Boolean).join(' ')], [t('BIOS'), [b.bios, b.biosDate].filter(Boolean).join(' · ')]]],
      [t('Hardware'), [[t('Processor'), a.cpu && a.cpu.brand], [t('Cores'), a.cpu && a.cpu.threads ? t('{cores} cores, {threads} threads', { cores: a.cpu.cores || '?', threads: a.cpu.threads }) : null],
        [t('Memory'), bytes(a.memory)],
        [t('ECC'), a.ecc ? (a.ecc.active ? t('Active') + (a.ecc.mode ? ' (' + a.ecc.mode + ')' : '') + (a.ecc.corrected ? ' · ' + t('{n} errors corrected', { n: a.ecc.corrected }) : '') : t('Not active')) : t('Unknown')],
        [t('Graphics card'), (a.gpus || []).join(', ')]]],
      [t('Operating system'), [[t('System'), a.os], [t('Kernel'), a.kernel], [t('Architecture'), a.arch], [t('Time zone'), a.timezone],
        [t('Up for'), a.uptime != null ? duration(a.uptime) : null], [t('IP addresses'), (a.addresses || []).map((x) => x.address + ' (' + x.interface + ')').join(', ')]]],
      [t('Versions'), Object.entries({ MajaOS: a.versions.majaos, 'Node.js': a.versions.node, Docker: a.versions.docker, 'Docker Compose': a.versions.compose,
        ZFS: a.versions.zfs, libvirt: a.versions.libvirt, [t('Hypervisor')]: a.versions.hypervisor })],
    ];
    const plain = groups.map(([title, rows]) => title + '\n' + rows.map(([k, v]) => '  ' + k + ': ' + (v || '–')).join('\n')).join('\n\n');
    el.innerHTML = groups.map(([title, rows]) => `<h2 class="pane-title">${esc(title)}</h2>
      <dl class="kv about-kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v ? esc(v) : '<span class="muted">' + t('not found') + '</span>'}</dd>`).join('')}</dl>`).join('') +
      `<div class="btn-row" style="margin-top:18px"><button class="btn" type="button" id="aboutCopy">${t('Copy everything')}</button></div>
      <p class="muted small" style="margin-top:8px">${t('Handy when you ask for help somewhere.')}</p>`;
    $('#aboutCopy', el).addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(plain); toast(t('Copied.')); } catch (e) { toast(t('Copying did not work in this browser.'), true); }
    });
  }

  /* --- AI */
  const AI_NAMES = { off: 'None', ollama: 'Ollama', lmstudio: 'LM Studio', llamacpp: 'llama.cpp', localai: 'LocalAI', claude: 'Claude' };
  const AI_HELP = {
    off: 'Chat shows a message until you choose an AI.',
    ollama: 'Ollama runs on this server. Install the Ollama app, then type its address. The usual address is http://127.0.0.1:11434.',
    lmstudio: 'LM Studio can run on this server or on another computer. Turn on its local server. The usual address is http://127.0.0.1:1234/v1.',
    llamacpp: 'The llama.cpp server speaks the same language as LM Studio. The usual address is http://127.0.0.1:8080/v1.',
    localai: 'LocalAI speaks the same language as LM Studio. The usual address is http://127.0.0.1:8080/v1.',
    claude: 'Claude runs at Anthropic. Paste an API key from console.anthropic.com. The key stays on this server.',
  };
  // Ollama runs, but without the graphics card: every answer goes through the CPU.
  function aiGpuBanner(ai) {
    const g = ai && ai.gpuMissing;
    if (!g) return '';
    return `<div class="ai-gpu"><div><b>${t('Ollama does not use the graphics card.')}</b>
      <span>${t('Answers come from the processor: slow, and the CPU runs at 100%. Give {app} the {card}.', { app: esc(g.name), card: esc(g.card || 'GPU') })}</span></div>
      ${g.driver ? `<button class="btn primary sm" type="button" data-ai-gpu>${t('Use the GPU')}</button>` : `<a class="btn sm" href="#settings/hardware">${t('Install the driver')}</a>`}</div>`;
  }
  async function aiUseGpu(btn, after) {
    if (!(await ask(t('Give Ollama the graphics card? Ollama restarts, which takes a moment.'), t('Use the GPU')))) return;
    await withBusy(btn, async () => {
      const r = await api.post('/api/ai/use-gpu');
      toast(r.already ? t('Ollama already uses the graphics card.') : t('Ollama now uses the graphics card.'));
      await loadAi(true).catch(() => {});
      after();
    });
  }
  function aiNotice(ai) {
    if (!ai || ai.provider === 'off') return `<div class="chat-empty"><p class="lead">${t('No AI is connected yet.')}</p><p class="muted">${t('Choose Ollama, LM Studio, llama.cpp, LocalAI or Claude in Settings.')}</p><a class="btn primary" href="#settings/ai">${t('Open AI settings')}</a></div>`;
    if (!ai.reachable) return `<div class="chat-empty"><p class="lead">${esc(tr(ai.error || t('The AI is not reachable.')))}</p><a class="btn primary" href="#settings/ai">${t('Open AI settings')}</a></div>`;
    if (!(ai.models || []).length) return `<div class="chat-empty"><p class="lead">${t('This AI has no model yet.')}</p><p class="muted">${t(ai.provider === 'ollama' ? 'Download a model in AI settings.' : 'Start the AI and check the address in Settings.')}</p><a class="btn primary" href="#settings/ai">${t('Open AI settings')}</a></div>`;
    return '';
  }
  // The AI window: saved chats on the left (like other chat apps), the conversation on the right, and the model choice
  // inside the box you type in. A chat keeps its context on the server (lib/chats.js); a new chat is only saved at its first question.
  const chatUi = { id: null };
  const CHAT_ICONS = {
    send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    side: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M9.5 5v14"/></svg>',
  };
  const TOO_MANY_STEPS = 'I stopped after too many steps. Ask again for what is still left.';
  function chatMsgHtml(m) {
    if (m.role === 'user') return `<div class="msg user">${esc(m.content)}</div>`;
    const answer = m.content === TOO_MANY_STEPS ? tr(m.content) : m.content;
    return (m.thinking ? `<details class="msg think" data-done="1"><summary>${m.secs ? t('Thought for {secs} s', { secs: m.secs }) : t('Thought')}</summary><div class="think-text">${esc(m.thinking)}</div></details>` : '')
      + (m.tools || []).map((name) => `<div class="msg tool">${esc(t('Used {name}', { name }))}</div>`).join('')
      + (answer ? `<div class="msg assistant md">${mdToHtml(answer)}</div>` : '')
      + (m.error ? `<div class="msg assistant chat-err">${esc(t('No answer: {error}', { error: tr(m.error) }))}</div>` : '')
      + (m.stopped ? `<div class="msg tool">${t('Stopped.')}</div>` : '');
  }
  async function aiWindow() {
    openWindow(t('AI'), `<p class="lead">${t('Loading…')}</p>`);
    rememberWindow('ai');
    win.classList.add('chat-win');
    const gear = $('#winGear'); if (gear) gear.hidden = false;
    try { await loadAi(true); } catch (e) { /* the message below uses S.ai */ }
    const notice = aiNotice(S.ai);
    const body = $('#winBody');
    if (notice) { body.innerHTML = `<div class="chat">${notice}</div>`; return; }
    const list = (S.ai.models || []).filter((m) => !/embed/i.test(m.name));
    const models = list.length ? list : S.ai.models;
    const lastModel = (() => { try { return localStorage.getItem('tb-chat-model'); } catch (e) { return null; } })();
    const fallback = [lastModel, S.ai.model].find((x) => x && models.some((m) => m.name === x)) || models[0].name;
    const narrow = () => window.matchMedia('(max-width: 720px)').matches;
    body.innerHTML = `<div class="chat-app${narrow() ? '' : ' side-open'}">
      <aside class="chat-side" aria-label="${t('Chats')}">
        <button class="btn chat-new" type="button" data-chat-new>${CHAT_ICONS.plus}<span>${t('New chat')}</span></button>
        <ul class="chat-list" data-chat-list></ul>
      </aside>
      <section class="chat-main">
        <div class="chat-top"><button class="chat-ico" type="button" data-chat-side aria-label="${t('Chats')}" title="${t('Chats')}">${CHAT_ICONS.side}</button>
          <h3 class="chat-title" data-chat-title></h3></div>
        ${aiGpuBanner(S.ai)}
        <div class="chat-log" id="chatLog" aria-live="polite"></div>
        <form class="composer" id="chatForm">
          <textarea id="chatInput" rows="1" placeholder="${t('Ask your own model a question')}" aria-label="${t('Message')}"></textarea>
          <div class="composer-bar">
            <select id="chatModel" class="model-pick" aria-label="${t('Model')}">${models.map((m) => `<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('')}</select>
            <span class="composer-note muted">${S.ai.tools === false ? '' : t('Can manage this server')}</span>
            <button class="composer-btn" type="submit" data-chat-send aria-label="${t('Send')}" title="${t('Send')}">${CHAT_ICONS.send}</button>
            <button class="composer-btn stop" type="button" data-chat-stop hidden aria-label="${t('Stop')}" title="${t('Stop')}">${CHAT_ICONS.stop}</button>
          </div>
        </form>
      </section></div>`;
    const app = $('.chat-app', body), log = $('#chatLog', body), form = $('#chatForm', body), input = $('#chatInput', body);
    const pick = $('#chatModel', body), listEl = $('[data-chat-list]', body), titleEl = $('[data-chat-title]', body);
    let chatsList = [], running = null;

    const gpuBtn = $('[data-ai-gpu]', body);
    if (gpuBtn) gpuBtn.addEventListener('click', () => aiUseGpu(gpuBtn, () => { const b = $('.ai-gpu', body); if (b && !(S.ai && S.ai.gpuMissing)) b.remove(); }));

    const setModel = (name) => { pick.value = models.some((m) => m.name === name) ? name : fallback; };
    const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 200) + 'px'; };
    const emptyHtml = () => `<div class="chat-hello"><h2>${t('What can I help with?')}</h2>
      <p class="muted">${S.ai.tools === false ? t('Ask anything. The chat remembers what you said before in this chat.') : t('Ask anything, or let it check and manage this server. The chat remembers what you said before in this chat.')}</p></div>`;
    const drawList = () => {
      listEl.innerHTML = chatsList.length ? chatsList.map((c) => `<li class="${c.id === chatUi.id ? 'active' : ''}">
        <button class="chat-item" type="button" data-chat-open="${esc(c.id)}"${c.id === chatUi.id ? ' aria-current="true"' : ''}><span>${esc(c.title || t('New chat'))}</span>
          <small>${esc(ago(new Date(c.updated).getTime()))}</small></button>
        <button class="chat-ico chat-del" type="button" data-chat-del="${esc(c.id)}" aria-label="${esc(t('Delete {name}', { name: c.title || t('New chat') }))}" title="${t('Delete')}">${CHAT_ICONS.trash}</button></li>`).join('')
        : `<li class="chat-none muted small">${t('No chats yet.')}</li>`;
    };
    const loadList = async () => {
      try { chatsList = (await api.get('/api/ai/chats')).chats || []; } catch (e) { toast(e.message, true); }
      drawList();
    };
    const openChat = async (id) => {
      if (running) running.abort();
      chatUi.id = id || null;
      drawList();
      if (narrow()) app.classList.remove('side-open');
      if (!id) { titleEl.textContent = t('New chat'); log.innerHTML = emptyHtml(); setModel(fallback); input.focus(); return; }
      log.innerHTML = `<p class="muted">${t('Loading…')}</p>`;
      let c;
      try { c = await api.get('/api/ai/chats/' + encodeURIComponent(id)); }
      catch (e) { toast(e.message, true); chatUi.id = null; await loadList(); openChat(null); return; }
      if (chatUi.id !== id) return;
      titleEl.textContent = c.title || t('New chat');
      log.innerHTML = c.messages.length ? c.messages.map(chatMsgHtml).join('') : emptyHtml();
      setModel(c.model);
      log.scrollTop = log.scrollHeight;
      input.focus();
    };

    $('[data-chat-side]', body).addEventListener('click', (e) => { e.stopPropagation(); app.classList.toggle('side-open'); });
    // On a phone the list lies over the conversation: a tap next to it closes it.
    $('.chat-main', body).addEventListener('click', () => { if (narrow()) app.classList.remove('side-open'); });
    $('[data-chat-new]', body).addEventListener('click', () => openChat(null));
    listEl.addEventListener('click', async (e) => {
      const del = e.target.closest('[data-chat-del]');
      if (del) {
        const c = chatsList.find((x) => x.id === del.dataset.chatDel);
        if (!c || !(await ask(t('Delete the chat "{name}"? This can\'t be undone.', { name: c.title || t('New chat') }), t('Delete')))) return;
        try {
          if (running && chatUi.id === c.id) running.abort();
          await api.del('/api/ai/chats/' + encodeURIComponent(c.id));
          toast(t('Chat deleted.'));
        } catch (ex) { toast(ex.message, true); }
        await loadList();
        if (chatUi.id === c.id) openChat(chatsList[0] ? chatsList[0].id : null);
        return;
      }
      const open = e.target.closest('[data-chat-open]');
      if (open && open.dataset.chatOpen !== chatUi.id) openChat(open.dataset.chatOpen);
    });
    pick.addEventListener('change', () => {
      try { localStorage.setItem('tb-chat-model', pick.value); } catch (e) { /* only a convenience */ }
      if (chatUi.id) api.post('/api/ai/chats/' + encodeURIComponent(chatUi.id), { model: pick.value }).catch(() => {});
    });
    input.addEventListener('input', grow);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
    });
    $('[data-chat-stop]', body).addEventListener('click', () => { if (running) running.abort(); });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (running) return;
      const text = input.value.trim(); if (!text) return;
      const model = pick.value;
      const sendBtn = $('[data-chat-send]', body), stopBtn = $('[data-chat-stop]', body);
      // A new chat is saved at its first question.
      if (!chatUi.id) {
        try { chatUi.id = (await api.post('/api/ai/chats', { model })).id; }
        catch (ex) { toast(ex.message, true); return; }
      }
      const id = chatUi.id;
      sendBtn.hidden = true; stopBtn.hidden = false; input.value = ''; grow();
      const hello = $('.chat-hello', log); if (hello) hello.remove();
      log.insertAdjacentHTML('beforeend', `<div class="msg user">${esc(text)}</div>`);
      // Until the first word: three dots and, after a few seconds, how long it has been (loading a model can take a while).
      const started = Date.now();
      const wait = document.createElement('div'); wait.className = 'msg assistant typing';
      wait.innerHTML = `<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="typing-note"></span>`;
      log.appendChild(wait);
      const tick = setInterval(() => {
        const secs = Math.round((Date.now() - started) / 1000);
        if (secs >= 5 && wait.parentNode) $('.typing-note', wait).textContent = t('Waiting for the model… {secs} s', { secs });
      }, 1000);
      log.scrollTop = log.scrollHeight;
      let answer = '', shown = 0, out = null, think = null, thinkText = '', thinkStart = 0;
      const here = () => chatUi.id === id && log.isConnected;
      const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 40;
      const dropWait = () => { if (wait.parentNode) wait.remove(); };
      // A thinking model shows its reasoning live, folded away as soon as the answer starts.
      const endThink = () => {
        if (!think || think.dataset.done) return;
        think.dataset.done = '1'; think.open = false;
        $('summary', think).textContent = t('Thought for {secs} s', { secs: Math.max(1, Math.round((Date.now() - thinkStart) / 1000)) });
      };
      running = new AbortController();
      try {
        await api.stream('/api/ai/chat', { chat: id, model, content: text }, (l) => {
          if (!here()) return;
          const follow = atEnd();
          if (l.thinking) {
            dropWait();
            if (!think || think.dataset.done) {
              thinkText = ''; thinkStart = Date.now();
              think = document.createElement('details'); think.className = 'msg think'; think.open = true;
              think.innerHTML = `<summary>${t('Thinking…')}</summary><div class="think-text"></div>`;
              log.appendChild(think);
            }
            thinkText += l.thinking; $('.think-text', think).textContent = thinkText;
          }
          if (l.tool && l.tool.name) {
            dropWait(); endThink(); shown = answer.length; out = null;
            log.insertAdjacentHTML('beforeend', `<div class="msg tool">${esc(t('Using {name}', { name: l.tool.name }))}</div>`);
          }
          if (l.message && l.message.content) {
            dropWait(); endThink();
            if (!out) { out = document.createElement('div'); out.className = 'msg assistant md'; log.appendChild(out); }
            answer += l.message.content;
            const part = answer.slice(shown);
            out.innerHTML = mdToHtml(part === TOO_MANY_STEPS ? tr(part) : part);
          }
          if (follow) log.scrollTop = log.scrollHeight;
        }, { signal: running.signal });
        if (here()) {
          dropWait(); endThink();
          if (!answer && !think) log.insertAdjacentHTML('beforeend', `<div class="msg tool">${t('The model gave no answer.')}</div>`);
        }
      } catch (err) {
        if (here()) {
          dropWait(); endThink();
          if (err && err.name === 'AbortError') log.insertAdjacentHTML('beforeend', `<div class="msg tool">${t('Stopped.')}</div>`);
          else log.insertAdjacentHTML('beforeend', `<div class="msg assistant chat-err">${esc(t('No answer: {error}', { error: err.message }))}</div>`);
        }
      }
      clearInterval(tick); running = null;
      sendBtn.hidden = false; stopBtn.hidden = true;
      if (here()) { log.scrollTop = log.scrollHeight; input.focus(); }
      // The server saved the turn and gave a new chat its title.
      await loadList();
      const c = chatsList.find((x) => x.id === chatUi.id);
      if (c && here()) titleEl.textContent = c.title || t('New chat');
    });

    await loadList();
    const keep = chatUi.id && chatsList.some((c) => c.id === chatUi.id) ? chatUi.id : null;
    openChat(keep);
  }

  async function aiPane(el) {
    el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
    let ai;
    try { ai = await api.get('/api/ai'); } catch (e) { if (settingsTab() === 'ai') el.innerHTML = `<p class="lead">${esc(e.message)}</p>`; return; }
    if (settingsTab() !== 'ai') return;
    const choices = [['off', 'None']].concat((ai.choices || []).map((c) => [c.id, AI_NAMES[c.id] || c.id]));
    const defaults = Object.fromEntries((ai.choices || []).map((c) => [c.id, c.url]));
    const aiOn = ai.enabled !== false;
    const toolsOn = ai.tools !== false;
    el.innerHTML = `
      <h2 class="pane-title">${t('AI')}</h2>
      <form id="aiSet">
        <label class="toggle">
          <input type="checkbox" role="switch" name="enabled"${aiOn ? ' checked' : ''} aria-checked="${aiOn ? 'true' : 'false'}">
          <span class="toggle-ui" aria-hidden="true"></span>
          <span><b>${t('Use AI')}</b><span class="muted small">${t('Turn this off to hide the AI button.')}</span></span>
        </label>
        <div data-ai-rest>
        <label class="toggle" data-ai="tools">
          <input type="checkbox" role="switch" name="tools"${toolsOn ? ' checked' : ''} aria-checked="${toolsOn ? 'true' : 'false'}">
          <span class="toggle-ui" aria-hidden="true"></span>
          <span><b>${t('Let the chat manage this server')}</b><span class="muted small">${t('The chat can start apps, change files and the rest. Turn this off for answers only.')}</span></span>
        </label>
        <p class="muted small">${t('Choose where the chat runs.')}</p>
        <label class="fld">${t('Which AI')}<select class="field" name="provider">${choices.map(([id, name]) => `<option value="${esc(id)}"${id === ai.provider ? ' selected' : ''}>${esc(t(name))}</option>`).join('')}</select></label>
        <p class="muted small" id="aiHelp"></p>
        <label class="fld" data-ai="url">${t('Address')}<input class="field" name="url" value="${esc(ai.url || '')}" autocomplete="off" spellcheck="false"></label>
        <label class="fld" data-ai="key">${t('API key')}<input class="field" name="key" type="password" autocomplete="off" placeholder="${ai.hasKey ? esc(t('A key is saved. Paste a new one to replace it.')) : ''}"></label>
        <label class="fld" data-ai="model">${t('Model')}<input class="field" name="model" value="${esc(ai.model || '')}" autocomplete="off" spellcheck="false" placeholder="${esc(t('Leave this empty to choose a model in the chat.'))}"></label>
        <div class="btn-row"><button class="btn primary" type="submit">${t('Save')}</button></div>
        </div>
      </form>
      <div id="aiExtra"></div>`;
    const form = $('#aiSet', el);
    const paint = () => {
      const on = form.enabled.checked;
      $('[data-ai-rest]', form).hidden = !on;
      const p = form.provider.value;
      $('#aiHelp', el).textContent = t(AI_HELP[p] || '');
      $('[data-ai=url]', form).hidden = p === 'off' || p === 'claude';
      $('[data-ai=key]', form).hidden = p !== 'claude';
      $('[data-ai=model]', form).hidden = p === 'off';
      $('[data-ai=tools]', form).hidden = p === 'off';
    };
    const payload = () => ({ enabled: form.enabled.checked, tools: form.tools.checked, provider: form.provider.value, url: form.url.value, key: form.key.value, model: form.model.value });
    form.enabled.addEventListener('change', async () => {
      form.enabled.setAttribute('aria-checked', form.enabled.checked ? 'true' : 'false');
      paint();
      try {
        await api.post('/api/ai/settings', payload());
        await loadAi();
      } catch (err) {
        toast(err.message, true);
        form.enabled.checked = !form.enabled.checked;
        form.enabled.setAttribute('aria-checked', form.enabled.checked ? 'true' : 'false');
        paint();
      }
    });
    form.tools.addEventListener('change', async () => {
      form.tools.setAttribute('aria-checked', form.tools.checked ? 'true' : 'false');
      try {
        await api.post('/api/ai/settings', payload());
        await loadAi();
      } catch (err) {
        toast(err.message, true);
        form.tools.checked = !form.tools.checked;
        form.tools.setAttribute('aria-checked', form.tools.checked ? 'true' : 'false');
      }
    });
    form.provider.addEventListener('change', () => {
      if (defaults[form.provider.value]) form.url.value = defaults[form.provider.value];
      paint();
    });
    paint();
    if (ai.provider === 'ollama' && ai.reachable) {
      $('#aiExtra', el).innerHTML = `${aiGpuBanner(ai)}
        <h2 class="pane-title">${t('Models')}</h2>
        <ul class="rows">${(ai.models || []).map((m) => `<li>
          <div><div class="row-title">${esc(m.name)}</div>
            <div class="row-sub">${esc([m.params, m.quant, m.size ? bytes(m.size) : null].filter(Boolean).join(' · '))}</div></div>
          <div class="btn-row">
            ${m.loaded ? `<button class="btn sm" type="button" data-model="${esc(m.name)}" data-do="unload">${t('Unload')}</button>`
                       : `<button class="btn sm" type="button" data-model="${esc(m.name)}" data-do="load">${t('Load')}</button>`}
            <button class="btn sm danger" type="button" data-model="${esc(m.name)}" data-do="delete">${t('Remove')}</button>
          </div></li>`).join('') || `<li><span class="muted">${t('No models yet. Download one below.')}</span></li>`}</ul>
        <h2 class="pane-title">${t('Download a model')}</h2>
        <form class="inline-form" id="pullForm">
          <input class="field" id="pullName" placeholder="${t('for example qwen3:8b')}" autocomplete="off" required>
          <button class="btn primary" type="submit">${t('Download')}</button>
        </form>
        <div class="bar" style="margin-top:10px" hidden id="pullBarWrap"><span id="pullBar"></span></div>
        <p class="progress-note" id="pullNote"></p>`;
    }
    el.onclick = async (e) => {
      const g = e.target.closest('[data-ai-gpu]');
      if (g) { aiUseGpu(g, () => { if (settingsTab() === 'ai') aiPane(el); }); return; }
      const b = e.target.closest('[data-model]'); if (!b || !el.contains(b)) return;
      const name = b.dataset.model, act = b.dataset.do;
      if (act === 'delete' && !(await ask(t('Remove {name}?', { name }), t('Remove')))) return;
      withBusy(b, async () => {
        if (act === 'delete') await api.del('/api/ai/models/' + encodeURIComponent(name));
        else await api.post('/api/ai/models/' + encodeURIComponent(name) + '/' + act);
        toast(t({ delete: 'Removed', load: 'Loaded', unload: 'Unload' }[act]) + ': ' + name);
        await loadAi(); aiPane(el);
      });
    };
    el.onsubmit = async (e) => {
      e.preventDefault();
      if (e.target.id === 'pullForm') {
        const name = $('#pullName', el).value.trim(); if (!name) return;
        const btn = e.target.querySelector('button'); btn.disabled = true;
        $('#pullBarWrap', el).hidden = false;
        try {
          await api.stream('/api/ai/pull', { name }, (l) => {
            if (l.total && l.completed != null) {
              $('#pullBar', el).style.width = ((l.completed / l.total) * 100).toFixed(1) + '%';
              $('#pullNote', el).textContent = t('Downloading: {done} of {total}', { done: bytes(l.completed), total: bytes(l.total) });
            } else if (l.status) $('#pullNote', el).textContent = l.status === 'success' ? t('Ready') : l.status;
          });
          toast(t('Downloaded: {name}', { name }));
          await loadAi(); aiPane(el);
        } catch (err) { $('#pullNote', el).textContent = t('Download failed: {error}', { error: err.message }); btn.disabled = false; }
        return;
      }
      if (e.target.id !== 'aiSet') return;
      const btn = e.target.querySelector('button'); btn.disabled = true;
      try {
        await api.post('/api/ai/settings', payload());
        toast(t('Saved'));
        await loadAi();
        aiPane(el);
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    };
  }

  /* ------------------------------------------------------------ loading */
  async function loadOverview() { S.overview = await api.get('/api/overview'); renderOverview(); renderSmartTests(); renderRepairPill(); renderMobileHome(); diskEventToasts(S.overview.diskEvents); smartTestToasts(S.overview.smartTests); }
  // The UPS's power in watts; "≈" when it is estimated from the VA (UPSes like the Eaton Ellipse ECO report no watts); '' when unknown.
  const upsWatts = (u) => (u.power != null ? (u.powerEstimated ? '≈ ' : '') + nf0.format(u.power) + ' W' : '');
  // Time left on the UPS battery: "31 min", "1 h 5 min".
  const upsTime = (sec) => {
    const m = Math.max(0, Math.round(sec / 60));
    return m < 60 ? t('{n} min', { n: nf0.format(m) }) : t('{h} h {m} min', { h: nf0.format(Math.floor(m / 60)), m: nf0.format(m % 60) });
  };
  // A disk plugged in or taken out while the server runs (lib/storage.js watchDisks): a message, once per event. What
  // happened before this page was opened isn't shown again.
  const diskSeen = { boot: null, seq: 0 };
  function diskEventToasts(ev) {
    if (!ev || !Array.isArray(ev.list)) return;
    const max = ev.list.reduce((n, e) => Math.max(n, e.seq), 0);
    if (diskSeen.boot !== ev.boot) {
      const first = diskSeen.boot === null;
      diskSeen.boot = ev.boot; diskSeen.seq = first ? max : 0;
      if (first) return;
    }
    for (const e of ev.list.filter((x) => x.seq > diskSeen.seq)) {
      const what = [e.name, e.model, e.size ? bytes(e.size) : null].filter(Boolean).join(' · ');
      const open = { label: t('Open storage'), run: () => storageWindow() };
      if (e.kind === 'added') toast(t('New disk found: {name}', { name: what }), false, { action: open });
      else toast(t('Disk {name} is no longer connected.', { name: what }), true, { action: open });
    }
    diskSeen.seq = Math.max(diskSeen.seq, max);
  }
  async function loadApps() { S.apps = await api.get('/api/apps'); appLabels = Object.fromEntries(S.apps.filter((x) => x.label).map((x) => [x.name, x.label])); renderApps(); renderMobileHome(); if (S.apps.some(updating)) watchUpdates(); }
  async function loadVms() {
    try { S.vms = await api.get('/api/vms'); S.vmError = null; }
    catch (e) { S.vmError = e.message; throw e; }
    finally { S.vmsLoaded = true; renderVmWidget(); renderVmPage(); renderNotes(); renderMobileHome(); }
  }
  async function loadAi() {
    try { S.ai = await api.get('/api/ai'); S.aiError = null; S.aiDown = false; }
    catch (e) { S.aiError = e.message; S.aiDown = !!(e.data && e.data.notRunning); }
    renderAiWidget(); renderMobileHome();
    applyAiChrome();
  }

  let failures = 0;
  async function refresh(all) {
    // The overview (CPU, memory, UPS power) has its own faster timer; here only at the start.
    const jobs = [all ? loadOverview() : null, loadApps()].filter(Boolean);
    // On the VM page a separate, faster timer fetches the VMs.
    if (all || currentView() !== 'vms') jobs.push(loadVms().catch(() => {}));
    if (all) jobs.push(loadAi(true), loadShares(), loadBackups());
    const results = await Promise.allSettled(jobs);
    const bad = results.find((r) => r.status === 'rejected');
    if (bad) {
      if (bad.reason && bad.reason.status === 401) return showLogin();
      // Unreachable: the bar at the top says so (connectionLost) once it lasts; no toast every 10 s.
      if (++failures === 1 && !bad.reason.offline) toast(t('Server not reachable: {error}', { error: bad.reason.message }), true);
    } else failures = 0;
    renderNotes();
  }

  /* ------------------------------------------------------------ screens */
  // Settings is a window above the page you're on (like System Settings on macOS).
  // pageHash remembers that page; #settings/... in the address bar only opens the window.
  let pageHash = location.hash.startsWith('#settings') ? '' : location.hash;
  const settingsHash = () => location.hash.startsWith('#settings');
  // The page under the store or Files (they open on top): what was there before, not the dashboard.
  // Kept in sessionStorage too, so after a refresh on #store the page under it is still known.
  let underHash = popKindOf(location.hash) ? (() => { try { return sessionStorage.getItem('tb-under') || ''; } catch (e) { return ''; } })()
    : location.hash.startsWith('#settings') ? '' : location.hash;
  let lastHash = ''; // the address route() handled before: back from the store or Files to the VM page, it isn't rebuilt
  function currentView() {
    let h = (settingsHash() ? pageHash : location.hash) || '';
    if (popKindOf(h)) h = underHash;
    if (h === '#vms') return 'vms';
    return 'home';
  }
  // The menu bar: the settings, the store or Files on top, the VM page, or the dashboard.
  function markSysBar() {
    const winPage = glassPaged() && win.open && win.classList.contains('paged');
    const on = winPage ? railWin || '' : settingsHash() ? 'settings' : popKindOf(location.hash) || (currentView() === 'vms' ? 'vms' : 'home');
    $$('#sysBar [data-sys]').forEach((b) => { if (b.dataset.sys === on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    slidePage(on, winPage ? win : { settings: setWin, store: pop, files: pop, vms: $('#vmPage'), home: $('#desk') }[on]);
  }
  // Glass: moving to a page lower in the rail scrolls the new page up into view, a page higher up scrolls it down,
  // so the rail reads as one long column of pages.
  const RAIL = ['home', 'storage', 'shares', 'files', 'vms', 'store', 'backup', 'settings'];
  let railAt = 'home', railWin = null, railEl = null;
  function slidePage(to, el) {
    const same = to === railAt && el === railEl;
    const a = RAIL.indexOf(railAt), b = RAIL.indexOf(to);
    railAt = to; railEl = el;
    if (same || !el || !glassPaged() || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.style.setProperty('--slide', a < 0 || b < 0 || a === b ? 1 : b > a ? 1 : -1);
    el.classList.remove('slide-in'); void el.offsetWidth; el.classList.add('slide-in');
  }
  // When the menu bar shows only icons: the name in a label under the button, right away on hover or keyboard focus
  // (not the browser's tooltip, which waits). Fixed in the page, because the bar itself scrolls and would clip it.
  (function wireBarTips() {
    const bar = $('#sysBar'), tip = $('#barTip');
    if (!bar || !tip) return;
    let owner = null;
    const labelOf = (b) => $('span:not(.nav-dot)', b);
    const hide = () => { tip.hidden = true; tip.classList.remove('show'); owner = null; };
    const show = (b) => {
      const l = labelOf(b);
      // Only when the label isn't visible on the button itself.
      if (!l || l.getBoundingClientRect().width > 2) { hide(); return; }
      owner = b;
      tip.textContent = l.textContent;
      tip.hidden = false;
      const r = b.getBoundingClientRect(), w = tip.offsetWidth;
      // A bar standing upright (the rail of the Glass style) gets its names beside it, else under it.
      const side = getComputedStyle(bar).flexDirection === 'column';
      tip.classList.toggle('side', side);
      if (side) {
        const h = tip.offsetHeight;
        tip.style.left = (r.right + 12) + 'px';
        tip.style.top = Math.max(8, r.top + r.height / 2 - h / 2) + 'px';
        tip.style.setProperty('--arrow', (r.top + r.height / 2 - parseFloat(tip.style.top)) + 'px');
      } else {
        tip.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
        tip.style.top = (r.bottom + 8) + 'px';
        tip.style.setProperty('--arrow', (r.left + r.width / 2 - parseFloat(tip.style.left)) + 'px');
      }
      tip.classList.remove('show'); void tip.offsetWidth; tip.classList.add('show');
    };
    bar.addEventListener('pointerover', (e) => { const b = e.target.closest('.sys-btn'); if (b && b !== owner && e.pointerType !== 'touch') show(b); });
    bar.addEventListener('pointerleave', hide);
    bar.addEventListener('focusin', (e) => { const b = e.target.closest('.sys-btn'); if (b && b.matches(':focus-visible')) show(b); });
    bar.addEventListener('focusout', hide);
    bar.addEventListener('click', hide);
    bar.addEventListener('scroll', hide, { passive: true });
    window.addEventListener('resize', hide);
  })();
  function popKindOf(h) {
    h = h || '';
    if (h === '#store') return 'store';
    if (h === '#files' || h.startsWith('#files/')) return 'files';
    return '';
  }
  const pop = $('#pop');
  let popKindNow = '';
  let popMinimizing = false;
  const popTasks = new Map();
  function showPop(kind) {
    const task = popTasks.get(kind);
    if (task) { task.remove(); forgetTask(task.dataset.windowId); popTasks.delete(kind); hideMinimizedBarIfEmpty(); }
    pop.classList.remove('window-minimized');
    $('#storePage').hidden = kind !== 'store';
    $('#filesPage').hidden = kind !== 'files';
    $('#popTitleText').textContent = t(kind === 'store' ? 'App store' : 'Files');
    $('#storeCount').hidden = kind !== 'store';
    if (!pop.open) pop.showModal();
  }
  $('#popMinimize').addEventListener('click', () => {
    const kind = popKindNow || popKindOf(location.hash), title = $('#popTitleText').textContent, address = location.hash;
    if (!popTasks.has(kind)) popTasks.set(kind, addMinimizedTask(title, windowGlyph(title), () => {
      popTasks.delete(kind);
      if (location.hash !== address) location.hash = address;
      else showPop(kind);
    }, { kind: 'pop', page: kind, address }));
    popMinimizing = true; pop.close(); pop.classList.add('window-minimized');
  });
  function closePop() {
    $('#storePage').hidden = true;
    $('#filesPage').hidden = true;
    popKindNow = '';
    if (pop.open) pop.close();
  }
  let pageLoaded = false;
  function route() {
    // A user account: Files and its own Security, nothing else.
    if (isUserRole()) {
      if (settingsHash() && location.hash !== '#settings/security') { location.replace('#settings/security'); return; }
      if (!settingsHash() && !location.hash.startsWith('#files')) { location.replace('#files'); return; }
    }
    const inSettings = settingsHash();
    if (glassPaged() && win.open && win.classList.contains('paged')) win.close();
    if (!inSettings && !popKindOf(location.hash)) { underHash = location.hash; try { sessionStorage.setItem('tb-under', underHash); } catch (e) { /* private mode */ } }
    document.body.classList.toggle('m-apps', location.hash === '#apps'); // the Apps tile on a phone
    const view = currentView();
    const popKind = popKindOf(location.hash);
    if (S.folder && (view !== 'home' || popKind || inSettings)) closeFolder();
    $('#desk').hidden = view !== 'home';
    $('#vmPage').hidden = view !== 'vms';
    $$('.nav-btn[data-open]').forEach((b) => {
      if (b.dataset.open === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $$('.nav-btn[data-nav="settings"]').forEach((b) => { if (inSettings) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    markSysBar();
    if (inSettings) { if (setWin.classList.contains('window-minimized')) { setWin.classList.remove('window-minimized'); if (setTaskItem) { setTaskItem.remove(); forgetTask(setTaskItem.dataset.windowId); setTaskItem = null; } hideMinimizedBarIfEmpty(); } if (!setWin.open) setWin.showModal(); showSettings(); return; }
    // Always load the first time (also when the page opens right on #vms).
    const pageChanged = location.hash !== pageHash || !pageLoaded;
    pageHash = location.hash; pageLoaded = true;
    if (setWin.open) closeSettings();
    const kind = popKind;
    if (kind !== popKindNow && win.open) win.close();
    // The VM page, unless the store or Files opens on top of it (then it stays below, see underHash).
    if (view === 'vms' && !kind) { closePop(); if (pageChanged && !popKindOf(lastHash)) { window.scrollTo(0, 0); renderVmPage(); loadVms().catch(() => {}); } lastHash = location.hash; return; }
    lastHash = location.hash;
    if (kind === 'store') { showPop('store'); popKindNow = kind; loadStore(); return; }
    if (kind === 'files') { showPop('files'); popKindNow = kind; if (pageChanged) renderFiles(); return; }
    closePop();
    if (!pageChanged && view !== 'home') return;
  }
  // Closing the store or Files: back to the page that was under it (e.g. the VM page), not always the dashboard.
  $('#popClose').addEventListener('click', () => { location.hash = underHash || ''; });
  pop.addEventListener('click', (e) => { if (e.target === pop) location.hash = underHash || ''; });
  pop.addEventListener('close', () => {
    if (pop.dataset.restyle) return;
    if (popMinimizing) { popMinimizing = false; return; }
    const h = location.hash;
    if (h === '#store' || h.startsWith('#files')) location.hash = underHash || '';
  });
  const setWin = $('#setWin');
  let setTaskItem = null;
  // Close: straight back to the address of the page below, without rebuilding it.
  // (Not in the close event: that comes asynchronously and can lag behind a next click.)
  function closeSettings() {
    clearInterval(netTimer); netTimer = null;
    if (settingsHash()) history.replaceState(null, '', pageHash || location.pathname + location.search);
    $$('.nav-btn[data-nav="settings"]').forEach((b) => b.removeAttribute('aria-current'));
    markSysBar(); // replaceState gives no hashchange: light up the page below again
    if (setWin.open) setWin.close();
  }
  $('#setMinimize').addEventListener('click', () => {
    const y = window.scrollY;
    setTaskItem = addMinimizedTask(t('Settings'), windowGlyph(t('Settings')), () => { setTaskItem = null; mountTaskbar(setWin); setWin.close(); setWin.classList.remove('window-minimized'); setWin.showModal(); window.scrollTo(0, y); requestAnimationFrame(() => window.scrollTo(0, y)); }, { kind: 'settings', address: location.hash });
    setWin.close(); setWin.classList.add('window-minimized'); requestAnimationFrame(() => window.scrollTo(0, y));
  });
  $('#setClose').addEventListener('click', closeSettings);
  $('#setBack').addEventListener('click', () => { location.hash = 'settings'; }); // on a phone: back to the list
  mqPhone.addEventListener('change', () => { if (setWin.open && settingsHash()) showSettings(true); });
  setWin.addEventListener('click', (e) => { if (e.target === setWin) closeSettings(); });
  setWin.addEventListener('cancel', (e) => { e.preventDefault(); closeSettings(); }); // Escape
  // Glass: a page window isn't modal, so Escape doesn't close it by itself. It goes back like its close button,
  // unless a dialog or a menu above it takes the key.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !glassPaged()) return;
    if (modalStack.some((d) => d.open) || document.querySelector('.menu:not([hidden])')) return;
    if (win.open && win.classList.contains('paged')) $('#winClose').click();
    else if (setWin.open && setWin.classList.contains('paged')) closeSettings();
    else if (pop.open && pop.classList.contains('paged')) $('#popClose').click();
  });
  // The page windows start under the header, whatever its height (it wraps onto two rows on a phone).
  (function trackTopbar() {
    const bar = $('.topbar');
    if (!bar || !window.ResizeObserver) return;
    new ResizeObserver(() => document.documentElement.style.setProperty('--page-top', bar.offsetHeight + 'px')).observe(bar);
  })();
  window.addEventListener('hashchange', () => { if (!$('.topnav').hidden) route(); });

  function setChrome(on) {
    $('#sysBar').hidden = !on || document.body.classList.contains('role-user');
    $('.topnav').hidden = !on;
    $('#topActions').hidden = !on;
    $('#spot').hidden = !on;
    if (!on && typeof closeSpot === 'function') closeSpot(true);
  }
  function showDesk() {
    $('#loginScreen').hidden = true; setChrome(true); route();
  }
  function showLogin() {
    if (typeof closeNotes === 'function') closeNotes(false);
    if (setWin.open) closeSettings();
    if (win.open) win.close();
    timers.forEach(clearInterval); timers = []; // stop refreshing (and don't empty the form) while signing in
    const wasHidden = $('#loginScreen').hidden;
    $('#desk').hidden = true; $('#vmPage').hidden = true; $('#storePage').hidden = true; $('#filesPage').hidden = true; $('#loginScreen').hidden = false; setChrome(false);
    if (pop.open) pop.close();
    const demoInfo = S.config && S.config.demo;
    $('#loginDemo').hidden = !demoInfo;
    if (demoInfo) $('#loginDemo').innerHTML = t('Demo: sign in as {user} with the password {pw}.', { user: '<b>' + esc(window.MajaOSDemo.user()) + '</b>', pw: '<b>demo</b>' });
    if (wasHidden) loginStep('password');
  }

  let timers = [];
  // An account with the role user (lib/auth.js): only Files, with the shared folders it may use, and its own password
  // and two-step verification (Settings → Security). The rest of the dashboard isn't loaded.
  const isUserRole = () => !!(S.config && S.config.role === 'user');
  function userDesk() {
    document.body.classList.add('role-user');
    $('#sysBar').hidden = true; // users only have Files and their own security
    $('#loginScreen').hidden = true; setChrome(true);
    $('#logoutBtn').hidden = false;
    ['#powerBtn', '#feedbackBtn', '#termBtn', '#noteBtn', '#spot'].forEach((x) => { const e = $(x); if (e) e.hidden = true; });
    timers.forEach(clearInterval); timers = [];
    if (setWin.open) setWin.close();
    if (!location.hash.startsWith('#files')) location.replace('#files'); // always starts in Files
    route();
  }
  function startDesk() {
    if (isUserRole()) return userDesk();
    document.body.classList.remove('role-user');
    applyExperienceLevel();
    showDesk();
    restoreMinimizedTasks();
    $('#demoBadge').hidden = api === realApi;
    $('#logoutBtn').hidden = !S.config.passwordEnabled;
    $('#powerBtn').hidden = false;
    $('#feedbackBtn').hidden = false;
    $('#termBtn').hidden = !S.config.terminal;
    if (S.config.onboarding && !onbWin.open) openOnboarding();
    refresh(true);
    loadLayout();
    reopenWindow(); // the window that was open before a refresh
    loadUpdate();
    watchMigration(); // a migration from Unraid that runs (or finished) while this page was closed
    loadDebianNote();
    timers.forEach(clearInterval);
    timers = [
      setInterval(() => { if (!document.hidden) refresh(false); }, 10000),
      setInterval(() => { if (!document.hidden) loadOverview().catch(() => {}); }, 5000), // live: CPU, memory, the UPS's power
      setInterval(() => { if (!document.hidden && currentView() === 'vms') loadVms().catch(() => {}); }, 3000), // live CPU/RAM
      setInterval(() => { if (!document.hidden) { loadAi(true); loadShares(); loadBackups(); loadUpdate(); loadDebianNote(); } }, 30000),
    ];
  }

  /* --- notifications: a bell in the top bar, a sidebar with what needs attention now */
  let noteSig = '', noteActions = new Map();
  function collectNotes() {
    const out = [];
    const s = S.overview && S.overview.storage;
    const diskNotes = (s && s.alerts) || [];
    diskNotes.forEach((a, i) => {
      const v = diskAlertView(a);
      out.push({ id: 'disk:' + (a.serial || a.name || a.bay || i), level: 'bad', title: v.title, detail: v.detail, go: () => storageWindow() });
    });
    const fix = s && s.repair && repairLine(s.repair);
    if (!diskNotes.length && fix) out.push({ id: 'repair', level: s.repair.state === 'rebuilding' || s.repair.state === 'replacing' ? 'warn' : 'bad', title: fix, detail: t('Storage'), go: () => storageWindow() });
    else if (!diskNotes.length && s && s.pools && s.health && s.health !== 'ONLINE') {
      const [label] = poolHealth(s.health);
      out.push({ id: 'pool', level: s.health === 'DEGRADED' ? 'warn' : 'bad', title: t('Storage is {state}', { state: label }), detail: t('Storage'), go: () => storageWindow() });
    }
    (S.vms || []).filter((v) => vmKind(v.state) === 'bad').forEach((v) => {
      out.push({ id: 'vm:' + v.id, level: 'bad', title: t('{name} crashed', { name: v.name }), detail: t('Virtual machines'), go: () => { location.hash = 'vms'; } });
    });
    ((S.backup && S.backup.jobs) || []).filter((j) => !j.running && j.lastRun && j.lastRun.state === 'failed').forEach((j) => {
      const errText = j.lastRun.error ? tr(j.lastRun.error) : '';
      out.push({ id: 'bk:' + j.id, level: 'bad', title: t('Backup {name} failed', { name: j.name }), detail: [ago(j.lastRun.ended), errText].filter(Boolean).join(' · '), go: () => backupWindow() });
    });
    (S.apps || []).filter((a) => a.update).forEach((a) => {
      out.push({ id: 'app:' + a.id, level: 'warn', title: t('{name} has an update', { name: prettyName(a.name) }), detail: t('Apps'), go: () => {
        S.filter = 'update'; S.search = '';
        const search = $('#search'); if (search) search.value = '';
        $$('#filters button').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.filter === 'update')));
        if (location.hash && location.hash !== '#') location.hash = '';
        renderApps();
      } });
    });
    if (S.update && S.update.updateAvailable && S.update.latest) {
      out.push({ id: 'sw', level: 'info', title: t('MajaOS {version} is available', { version: S.update.latest.version }), detail: t('Software update'), go: () => { location.hash = '#settings/update'; } });
    }
    if (S.debian && S.debian.updates && S.debian.updates.length) {
      const n = S.debian.updates.length, sec = S.debian.security;
      const title = t(n === 1 ? '{n} update for Debian' : '{n} updates for Debian', { n })
        + (sec ? ' · ' + t(sec === 1 ? '{n} security update' : '{n} security updates', { n: sec }) : '');
      out.push({ id: 'deb', level: sec ? 'bad' : 'warn', title, detail: t('Debian (the system)'), go: () => { location.hash = '#settings/update'; } });
    }
    const nv = S.debian && S.debian.nvidia;
    if (nv && nv.cards.length && !nv.installed) {
      out.push({ id: 'nvidia', level: 'info', title: t('NVIDIA graphics card found: install its driver'), detail: nv.cards[0], go: () => { location.hash = '#settings/update'; } });
    }
    if (S.debian && S.debian.reboot && S.debian.reboot.required) {
      out.push({ id: 'reboot', level: 'warn', title: t('A restart is needed to finish the updates.'), detail: t('Debian (the system)'), go: () => { location.hash = '#settings/update'; } });
    }
    const rank = { bad: 0, warn: 1, info: 2 };
    out.sort((a, b) => rank[a.level] - rank[b.level]);
    return out;
  }
  function renderNotes() {
    const list = collectNotes();
    const dot = $('#noteDot');
    if (dot) { dot.hidden = !list.length; dot.textContent = list.length > 9 ? '9+' : String(list.length); }
    const sig = list.map((n) => [n.id, n.level, n.title, n.detail].join('|')).join('\n');
    if (sig === noteSig) return;
    noteSig = sig;
    noteActions = new Map(list.map((n) => [n.id, n.go]));
    const box = $('#noteList'); if (!box) return;
    box.innerHTML = list.length ? list.map((n) => `<button type="button" class="note-item ${n.level}" data-note="${esc(n.id)}">
        <span class="note-mark" aria-hidden="true"></span><b>${esc(n.title)}</b>${n.detail ? `<span class="note-detail">${esc(n.detail)}</span>` : ''}</button>`).join('')
      : `<p class="empty">${t('No notifications.')}</p>`;
  }
  function openNotes() {
    renderNotes();
    $('#noteBackdrop').hidden = false; $('#noteSide').hidden = false;
    $('#noteBtn').setAttribute('aria-expanded', 'true');
    $('#noteClose').focus();
  }
  function closeNotes(focus) {
    if ($('#noteSide').hidden) return;
    $('#noteBackdrop').hidden = true; $('#noteSide').hidden = true;
    $('#noteBtn').setAttribute('aria-expanded', 'false');
    if (focus) $('#noteBtn').focus();
  }
  $('#noteBtn').addEventListener('click', () => { if ($('#noteSide').hidden) openNotes(); else closeNotes(false); });
  $('#noteClose').addEventListener('click', () => closeNotes(true));
  $('#noteBackdrop').addEventListener('click', () => closeNotes(false));
  $('#noteList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-note]'); if (!b) return;
    const go = noteActions.get(b.dataset.note);
    closeNotes(false);
    if (go) go();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#noteSide').hidden) { e.preventDefault(); closeNotes(true); } });
  async function loadDebianNote() {
    try { S.debian = await api.get('/api/system-updates'); renderNotes(); renderGpuBar(); }
    catch (e) { /* keep the last Debian status */ }
  }
  // An NVIDIA card without a driver: a bar at the top of the dashboard with Install driver (until it is installed, or
  // closed on this device for this card). While it installs, the bar says so and leads to the progress.
  const NV_ICON = '<span class="nv-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="2" y="7" width="20" height="10" rx="2"/><circle cx="9" cy="12" r="2.5"/><circle cx="16" cy="12" r="2.5"/><path d="M5 17v3M19 17v3"/></svg></span>';
  function renderGpuBar() {
    const bar = $('#gpuBar'); if (!bar) return;
    const nv = S.debian && S.debian.nvidia, job = S.debian && S.debian.job;
    const card = nv && nv.cards[0];
    let closed = '';
    try { closed = localStorage.getItem('tb-gpu-bar-closed') || ''; } catch (e) { /* no storage */ }
    const installing = job && job.running && job.action === 'nvidia';
    if (!card || nv.installed || (closed === card && !installing)) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    bar.innerHTML = `${NV_ICON}<div class="gpu-bar-text"><b>${esc(t('NVIDIA {card} found, without a driver', { card }))}</b>
        <span>${esc(installing ? t('The driver is being installed…') : t('Apps and VMs can\'t use the GPU until its driver is installed.'))}</span></div>
      <button class="btn ${installing ? '' : 'primary'}" type="button" data-gpu="${installing ? 'show' : 'install'}">${esc(installing ? t('Show progress') : t('Install driver'))}</button>
      ${installing ? '' : `<button class="toast-x" type="button" data-gpu="close" aria-label="${esc(t('Close'))}" title="${esc(t('Close'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`}`;
  }
  $('#gpuBar').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-gpu]'); if (!b) return;
    const card = S.debian && S.debian.nvidia && S.debian.nvidia.cards[0];
    if (b.dataset.gpu === 'close') { try { localStorage.setItem('tb-gpu-bar-closed', card || ''); } catch (x) { /* no storage */ } renderGpuBar(); return; }
    if (b.dataset.gpu === 'show') { location.hash = '#settings/update'; return; }
    if (!(await ask(t('Install the NVIDIA driver and GPU support for Docker? This takes a few minutes and downloads about 500 MB. At the end Docker restarts (your apps stop for a moment), and the server needs a restart to load the driver.'), t('Install driver')))) return;
    b.disabled = true;
    try {
      await api.post('/api/system-updates/nvidia');
      toast(t('The NVIDIA driver is being installed. Follow it in Software update.'));
      await loadDebianNote();
      location.hash = '#settings/update';
    } catch (ex) { toast(ex.message, true); b.disabled = false; }
  });

  /* --- small menus under a button at the top (power, feedback): arrows, Escape, click elsewhere closes */
  function topMenu(btn, menu, attr, pick) {
    const close = (focus) => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (focus) btn.focus(); };
    btn.addEventListener('click', () => {
      if (!menu.hidden) { close(false); return; }
      menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
      const b = btn.getBoundingClientRect(), r = menu.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(b.right - r.width, innerWidth - r.width - 8)) + 'px';
      menu.style.top = (b.bottom + 6) + 'px';
      $('.menu-item', menu).focus();
    });
    menu.addEventListener('keydown', (e) => {
      const items = $$('.menu-item', menu), i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(true); }
      else if (e.key === 'Tab') close(false);
    });
    document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) close(false); }, true);
    menu.addEventListener('click', (e) => { const b = e.target.closest('[' + attr + ']'); if (b) { close(false); pick(b.getAttribute(attr)); } });
  }

  /* --- feedback: the issue forms on GitHub, with the version filled in (nothing about the server itself) */
  const FEEDBACK_REPO = 'https://github.com/lennertvh1/MajaOS';
  const FEEDBACK_FORMS = { bug: 'bug_report.yml', test: 'test_report.yml', idea: 'feature_request.yml' };
  async function sendFeedback(kind) {
    let version = 'Demo';
    if (!S.config.demo) {
      try { version = (await api.get('/api/about')).versions.majaos || ''; } catch (e) { version = ''; }
    }
    const q = new URLSearchParams({ template: FEEDBACK_FORMS[kind] });
    if (kind !== 'idea' && version) q.set('version', version);
    window.open(FEEDBACK_REPO + '/issues/new?' + q, '_blank', 'noopener');
  }
  topMenu($('#feedbackBtn'), $('#feedbackMenu'), 'data-feedback', sendFeedback);

  /* --- power: restart or shut down the server (button at the top) */
  const powerWin = $('#powerWin');
  topMenu($('#powerBtn'), $('#powerMenu'), 'data-power', (act) => powerAction(act));

  function showPower(title, text, spinning, buttons = '') {
    $('#powerTitle').textContent = title; $('#powerText').textContent = text;
    $('#powerSpin').hidden = !spinning; $('#powerBtns').innerHTML = buttons;
    if (!powerWin.open) powerWin.showModal();
  }
  powerWin.addEventListener('cancel', (e) => e.preventDefault()); // no clicking away while the server is gone
  powerWin.addEventListener('click', (e) => { if (e.target.closest('[data-power-reload]')) location.reload(); });

  async function powerAction(act) {
    const reboot = act === 'reboot';
    const vms = S.vms.filter((v) => vmKind(v.state) === 'on').length;
    const backups = S.backup ? S.backup.jobs.filter((j) => j.running).length : 0;
    const extra = [vms ? t(vms === 1 ? '{n} VM is shut down properly.' : '{n} VMs are shut down properly.', { n: vms }) : '',
      backups ? t('A backup that is running now stops.') : ''].filter(Boolean).join(' ');
    const q = reboot ? t('Restart the server? Apps, VMs and shared folders are unreachable for a few minutes.')
      : t('Shut down the server? Apps, VMs and shared folders stay unreachable until you turn it back on with the power button.');
    if (!(await ask(q + (extra ? ' ' + extra : ''), t(reboot ? 'Restart' : 'Shut down')))) return;
    try { await api.post('/api/system/power', { action: act }); } catch (e) { toast(e.message, true); return; }
    if (api !== realApi) { toast(t(reboot ? 'In the demo nothing restarts.' : 'In the demo nothing shuts down.')); return; }
    timers.forEach(clearInterval); timers = [];
    if (!reboot) {
      showPower(t('The server is shutting down'), t('Turn it back on with the power button. Then refresh this page.'), false,
        `<button class="btn" type="button" data-power-reload>${t('Refresh page')}</button>`);
      return;
    }
    showPower(t('The server is restarting…'), t('This usually takes a few minutes. This page comes back by itself.'), true);
    const start = Date.now();
    await new Promise((r) => setTimeout(r, 15000)); // let it really go away first
    for (;;) {
      try { await realApi.get('/api/config'); location.reload(); return; } catch (e) { /* not back yet */ }
      if (Date.now() - start > 6 * 60000) {
        showPower(t('The server doesn\'t come back'), t('Check whether it is on and whether the network works. Then refresh this page.'), false,
          `<button class="btn primary" type="button" data-power-reload>${t('Refresh page')}</button>`);
        return;
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  // Overview: back to the dashboard, and close whatever is still open.
  function goHome() {
    if (win.open) win.close();
    if (conWin.open) window.TB_closeConsole();
    closeFolder();
    if (location.hash && location.hash !== '#') location.hash = ''; else window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ------------------------------------------------------------ header search (Spotlight-style) */
  const spotEl = $('#spot'), spotQ = $('#spotQ'), spotPanel = $('#spotPanel'), spotList = $('#spotList');
  const macKbd = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  $('#spotKbd').textContent = macKbd ? '⌘K' : 'Ctrl+K';
  const SPOT_ICO = {
    home: '<path d="M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z"/>',
    store: '<path d="M5 8h14l-1.2 11.1a2 2 0 0 1-2 1.9H8.2a2 2 0 0 1-2-1.9z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
    storage: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/>',
    shares: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    backup: '<path d="M7 18.5a4.5 4.5 0 0 1-.7-8.9A6 6 0 0 1 17.8 8a4.3 4.3 0 0 1-.3 8.5"/><path d="M12 20.5v-8M8.8 15.5 12 12.3l3.2 3.2"/>',
    vms: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    ai: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>',
    term: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 9l3 3-3 3M12.5 15H17"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    files: '<path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H10l2 2h6.5A2.5 2.5 0 0 1 21 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M7 12.5h10M7 16h6"/>',
  };
  const spotIco = (k) => `<span class="spot-ico" aria-hidden="true"><svg viewBox="0 0 24 24">${SPOT_ICO[k] || SPOT_ICO.settings}</svg></span>`;
  const SPOT_GROUPS = { apps: 'Apps', vms: 'Virtual machines', folders: 'Folders', pages: 'Places', settings: 'Settings', hardware: 'Hardware', shares: 'Shared folders', backups: 'Backups', store: 'App store', ai: 'AI', shortcuts: 'Shortcuts' };
  let spotHits = [], spotSel = 0;

  function spotMark(text, q) {
    const toks = (window.TB_search.tokens(q) || []).slice().sort((a, b) => b.length - a.length);
    let s = esc(text);
    toks.forEach((tok) => {
      if (!tok) return;
      const re = new RegExp('(' + tok.replace(/[.*+?^$()|[\]\\]/g, '\\$&') + ')', 'ig');
      s = s.replace(re, '<mark>$1</mark>');
    });
    return s;
  }
  function goSettings(hash) {
    if (win.open) win.close();
    if (conWin.open) window.TB_closeConsole();
    closeFolder();
    location.hash = hash.replace(/^#/, '');
  }
  function buildSpotItems() {
    const item = (x) => ({ keys: [], order: 0, ...x, keys: (x.keys || []).filter(Boolean) });
    const pages = [
      { id: 'p:home', group: 'pages', title: t('Overview'), keys: ['home', 'dashboard', 'overview', t('Overview')], ico: spotIco('home'), run: goHome },
      { id: 'p:store', group: 'pages', title: t('App store'), keys: ['store', 'catalogue', 'install', t('App store')], ico: spotIco('store'), run: () => { goSettings('store'); } },
      { id: 'p:storage', group: 'pages', title: t('Storage'), keys: ['storage', 'disks', 'zfs', 'pool', 'bays', t('Storage')], ico: spotIco('storage'), run: () => storageWindow() },
      { id: 'p:shares', group: 'pages', title: t('Shared folders'), keys: ['shares', 'samba', 'smb', t('Shared folders')], ico: spotIco('shares'), run: () => sharesWindow() },
      { id: 'p:files', group: 'pages', title: t('Files'), keys: ['files', 'explorer', 'finder', 'upload', t('Files')], ico: spotIco('files'), run: () => filesOpen('', '') },
      { id: 'p:backup', group: 'pages', title: t('Backups'), keys: ['backup', 'rclone', 'kopia', t('Backups')], ico: spotIco('backup'), run: () => backupWindow() },
      { id: 'p:vms', group: 'pages', title: t('Virtual machines'), keys: ['vms', 'kvm', 'libvirt', t('VMs'), t('Virtual machines')], ico: spotIco('vms'), run: () => { goSettings('vms'); } },
      { id: 'p:settings', group: 'pages', title: t('Settings'), keys: ['settings', 'preferences', t('Settings')], ico: spotIco('settings'), run: () => goSettings('settings') },
    ];
    if (!S.ai || S.ai.enabled !== false) pages.splice(pages.length - 1, 0, { id: 'p:ai', group: 'pages', title: t('AI'), keys: ['ai', 'ollama', 'llm'], ico: spotIco('ai'), run: () => aiWindow() });
    if (S.config.terminal) pages.push({ id: 'p:term', group: 'pages', title: t('Terminal on the server'), keys: ['terminal', 'shell', 'bash', t('Terminal')], ico: spotIco('term'), run: openTerminal });
    pages.forEach((p, i) => { p.order = i; });
    const settings = [
      ['settings', 'General', ['language', 'theme', 'clock', 'port', 'timezone', 'ntp', 'wizard', t('Language'), t('Theme'), t('Web interface port')]],
      ['settings/storage', 'Storage', ['appdata', 'paths', 'migrate', t('Storage')]],
      ['settings/hardware', 'Hardware', ['cpu', 'gpu', 'pci', 'usb', 'drivers', 'motherboard', t('Hardware')]],
      ['settings/network', 'Network', ['hostname', 'dhcp', 'dns', 'bridge', 'ip', t('Network')]],
      ['settings/docker', 'Docker networks', ['macvlan', 'ipvlan', 'bridge', t('Docker networks')]],
      ['settings/vmnet', 'VM networks', ['nat', 'isolated', t('VM networks')]],
      ['settings/security', 'Security', ['password', 'mfa', 'totp', '2fa', 'terminal', t('Security')]],
      ['settings/users', 'Users', ['samba', 'groups', t('Users')]],
      ['settings/ai', 'AI', ['ollama', 'claude', 'lm studio', 'llama', t('AI')]],
      ['settings/mcp', 'MCP', ['mcp', 'cursor', 'claude', 'vscode', 'codex', 'token', t('MCP')]],
      ['settings/update', 'Software update', ['debian', 'apt', 'github', t('Software update')]],
      ['settings/cooling', 'Cooling', ['fans', 'fan', 'pwm', 'temperature', 'rpm', t('Cooling'), t('Fans')]],
      ['settings/ups', 'UPS', ['ups', 'nut', 'battery', 'power', 'apc', 'eaton', 'cyberpower', t('Battery')]],
      ['settings/logs', 'Logs', ['log', 'logs', 'activity', 'audit', 'journal', 'who', t('Logs'), t('Activity')]],
      ['settings/migration', 'Migration', ['unraid', 'migrate', 'import', t('Migration'), t('Move from Unraid')]],
      ['settings/about', 'About', ['version', 'hardware', 'ecc', t('About')]],
    ].map(([hash, title, keys], i) => item({ id: 's:' + hash, group: 'settings', title: t(title), keys, hint: t('Settings'), order: i, ico: spotIco('settings'), run: () => goSettings(hash) }));
    const hardware = S.hardware || {};
    const devices = (hardware.pci || []).map((d) => item({
      id: 'hw:' + d.key, group: 'hardware', title: d.name || d.address,
      keys: [d.kind, d.address, d.driver, 'pci', t('Hardware')], hint: [t('Hardware'), d.driver].filter(Boolean).join(' · '),
      ico: spotIco('settings'), run: () => goSettings('settings/hardware'),
    })).concat((hardware.usb || []).map((d) => item({
      id: 'hw:' + d.key + ':' + d.bus + ':' + d.device, group: 'hardware', title: d.name,
      keys: [d.vendor + ':' + d.product, ...(d.drivers || []), 'usb', t('Hardware')], hint: t('USB devices'),
      ico: spotIco('settings'), run: () => goSettings('settings/hardware'),
    })), (S.hardwareDisks || []).map((d) => item({
      id: 'hw:disk:' + d.name, group: 'hardware', title: d.model || d.name,
      keys: [d.name, d.serial, 'disk', t('Storage devices')], hint: t('Storage devices'),
      ico: spotIco('storage'), run: () => goSettings('settings/hardware'),
    })));
    const apps = S.apps.map((a) => {
      const open = appUrl(a);
      return item({
        id: 'app:' + a.id, group: 'apps', title: prettyName(a.name),
        keys: [a.name, a.image, a.webui], hint: open ? t('Open') : (a.status || a.state || ''),
        ico: iconHtml(a),
        run: () => { if (open) openAppUrl(a); else { goHome(); appSettingsWindow(a); } },
      });
    });
    const vms = S.vms.map((v) => item({
      id: 'vm:' + v.id, group: 'vms', title: v.name,
      keys: [v.description].concat(v.ips || []), hint: vmStateText(v.state), ico: spotIco('vms'),
      run: () => { goSettings('vms'); vmEditWindow(v.id); },
    }));
    const folders = homeItems().filter((it) => it && it.folder).map((it) => item({
      id: 'folder:' + it.folder, group: 'folders', title: folderLabel(it.name), keys: it.apps.map((n) => (n && n.page && PAGE_META[n.page] ? t(PAGE_META[n.page].name) : n)), hint: t('Folder'), ico: spotIco('folder'),
      run: () => { goHome(); openFolder(it.folder); },
    }));
    const shares = ((S.shares && S.shares.shares) || []).map((sh) => item({
      id: 'share:' + sh.name, group: 'shares', title: sh.name, keys: [sh.comment, sh.path], hint: t('Shared folders'), ico: spotIco('shares'),
      run: () => filesOpen(sh.name, ''),
    }));
    const backups = ((S.backup && S.backup.jobs) || []).map((j) => item({
      id: 'bk:' + (j.id || j.name), group: 'backups', title: j.name, keys: [], hint: t('Backups'), ico: spotIco('backup'),
      run: () => backupWindow(),
    }));
    const installed = new Set(S.apps.map((a) => a.storeId).filter(Boolean));
    const store = ((S.store && S.store.apps) || []).filter((a) => !a.installed && !installed.has(a.id)).map((a) => item({
      id: 'store:' + a.id, group: 'store', title: prettyName(a.name),
      keys: [a.name, a.image, a.summary, a.maintainer], hint: t('App store'), ico: storeIconHtml(a),
      run: () => { goSettings('store'); storeWindow(a.id); },
    }));
    const models = ((S.ai && S.ai.models) || []).map((m) => item({
      id: 'ai:' + m.name, group: 'ai', title: m.name, keys: [m.params, m.quant], hint: t('AI'), ico: spotIco('ai'),
      run: () => aiWindow(),
    }));
    const cuts = (S.shortcuts || []).map((s) => item({
      id: 'cut:' + s.id, group: 'shortcuts', title: s.name, keys: [s.url, shortcutHost(s.url)], hint: t('Shortcut'), ico: shortcutIconHtml(s),
      run: () => window.open(s.url, '_blank', 'noopener,noreferrer'),
    }));
    return pages.map(item).concat(settings, devices, apps, vms, folders, shares, backups, store, models, cuts);
  }
  let hardwareSearchLoading = null;
  function refreshHardwareSearch() {
    if (hardwareSearchLoading) return hardwareSearchLoading;
    hardwareSearchLoading = Promise.allSettled([api.get('/api/hardware'), api.get('/api/storage/disks')]).then(([hw, disks]) => {
      if (hw.status === 'fulfilled') S.hardware = hw.value;
      if (disks.status === 'fulfilled') S.hardwareDisks = disks.value.disks || [];
    }).finally(() => { hardwareSearchLoading = null; });
    return hardwareSearchLoading;
  }
  function hitsForQuery(q) {
    const items = buildSpotItems();
    if (!q.trim()) return items.filter((x) => x.group === 'pages');
    return window.TB_search.rankHits(items, q);
  }
  function renderSpot() {
    const q = spotQ.value;
    spotHits = hitsForQuery(q);
    if (!spotHits.length) {
      spotSel = 0;
      spotList.innerHTML = `<p class="spot-empty">${q.trim() ? t('No results for "{q}".', { q: esc(q.trim()) }) : t('Jump to a page, app, VM or setting.')}</p>`;
      return;
    }
    if (spotSel >= spotHits.length) spotSel = 0;
    let html = '', last = '';
    spotHits.forEach((hit, i) => {
      if (hit.group !== last) { last = hit.group; html += `<div class="spot-group">${esc(t(SPOT_GROUPS[hit.group] || hit.group))}</div>`; }
      html += `<button type="button" class="spot-hit" role="option" id="spotOpt${i}" data-i="${i}" aria-selected="${i === spotSel}">
        ${hit.ico || ''}<span class="spot-text"><b>${spotMark(hit.title, q)}</b>${hit.hint ? `<span>${esc(tr(hit.hint))}</span>` : ''}</span></button>`;
    });
    spotList.innerHTML = html;
    const cur = $('#spotOpt' + spotSel, spotList); if (cur) cur.scrollIntoView({ block: 'nearest' });
    spotQ.setAttribute('aria-activedescendant', 'spotOpt' + spotSel);
  }
  function closeSpot(clear) {
    spotPanel.hidden = true; spotEl.classList.remove('open');
    spotQ.setAttribute('aria-expanded', 'false');
    spotQ.removeAttribute('aria-activedescendant');
    if (clear) spotQ.value = '';
  }
  function openSpot() {
    if (spotEl.hidden) return;
    spotPanel.hidden = false; spotEl.classList.add('open');
    spotQ.setAttribute('aria-expanded', 'true');
    spotQ.focus();
    renderSpot();
    ensureStoreCatalog().then(() => { if (!spotPanel.hidden) renderSpot(); });
    refreshHardwareSearch().then(() => { if (!spotPanel.hidden) renderSpot(); });
  }
  function runSpot(i) {
    const hit = spotHits[i]; if (!hit) return;
    closeSpot(true);
    if (setWin.open && hit.group !== 'settings') closeSettings();
    hit.run();
  }
  spotEl.addEventListener('pointerdown', (e) => { if (!e.target.closest('.spot-hit')) openSpot(); });
  spotQ.addEventListener('focus', () => openSpot());
  spotQ.addEventListener('input', () => { spotSel = 0; if (spotPanel.hidden) openSpot(); else renderSpot(); });
  spotQ.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (spotHits.length) { spotSel = (spotSel + 1) % spotHits.length; renderSpot(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (spotHits.length) { spotSel = (spotSel - 1 + spotHits.length) % spotHits.length; renderSpot(); } }
    else if (e.key === 'Enter') { e.preventDefault(); runSpot(spotSel); }
    else if (e.key === 'Escape') { e.preventDefault(); closeSpot(false); spotQ.blur(); }
  });
  spotList.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    e.preventDefault();
    runSpot(Number(b.dataset.i));
  });
  document.addEventListener('pointerdown', (e) => { if (!spotPanel.hidden && !spotEl.contains(e.target)) closeSpot(false); }, true);
  document.addEventListener('keydown', (e) => {
    if (spotEl.hidden || document.body.classList.contains('onb-open')) return;
    if (e.key === 'Escape' && !spotPanel.hidden) { e.preventDefault(); e.stopPropagation(); closeSpot(false); spotQ.blur(); return; }
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && k === 'k') {
      if (document.activeElement && document.activeElement.tagName === 'IFRAME') return;
      e.preventDefault();
      openSpot();
    }
  }, true);

  /* ------------------------------------------------------------ choosing a password (wizard and Security) */
  function passwordFields(currentLabel) {
    return `<label class="fld"><span>${esc(currentLabel || t('Current password'))}</span>
        <input class="field" type="password" name="current" autocomplete="current-password"></label>
      <label class="fld"><span>${t('New password')}</span>
        <input class="field" type="password" name="password" autocomplete="new-password" minlength="10">
        <div class="pw-meter" data-score="0" aria-hidden="true"><span></span></div>
        <span class="muted small" data-pw-hint>${t('At least 10 characters. A sentence of a few words is strong and easy to remember.')}</span></label>
      <label class="fld"><span>${t('Repeat the new password')}</span>
        <input class="field" type="password" name="repeat" autocomplete="new-password"></label>`;
  }
  // 0–4: length counts most, variety (lower/upper case, digits, symbols) a bit.
  function pwScore(v) {
    if (v.length < 10) return v ? 1 : 0;
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(v)).length;
    return Math.min(4, 1 + (v.length >= 14) + (v.length >= 20) + (kinds >= 3));
  }
  function wirePasswordMeter(root) {
    const inp = $('input[name="password"]', root), meter = $('.pw-meter', root), hint = $('[data-pw-hint]', root);
    const words = ['', t('Too short'), t('Fair'), t('Good'), t('Strong')];
    const upd = () => {
      const sc = pwScore(inp.value);
      meter.dataset.score = String(sc); $('span', meter).style.width = (sc * 25) + '%';
      hint.textContent = inp.value ? words[sc] + (sc === 1 ? ' · ' + t('{n} more characters', { n: Math.max(0, 10 - inp.value.length) }) : '') : t('At least 10 characters. A sentence of a few words is strong and easy to remember.');
    };
    inp.oninput = upd; upd();
  }
  async function submitPassword(root) {
    const f = (n) => $(`input[name="${n}"]`, root).value;
    if (f('password').length < 10) throw new Error(t('Choose a password of at least 10 characters.'));
    if (f('password') !== f('repeat')) throw new Error(t('The two new passwords don\'t match.'));
    return api.post('/api/password', { current: f('current'), password: f('password') });
  }

  /* ------------------------------------------------------------ welcome wizard (first time: create an account; afterwards after the first sign-in) */
  const onbWin = $('#onbWin');
  const ONB = { steps: [], i: 0, dir: 1, data: null, setup: false, pool: null, experience: 'beginner' };
  const HOUSE = '<svg viewBox="0 0 32 32"><path d="M5 15.5 16 6l11 9.5V27H19.5v-7.5h-7V27H5z"/></svg>';
  const hero = (svg, line) => `<div class="onb-hero${line ? ' line' : ''}" aria-hidden="true">${svg}</div>`;
  const LOCK = '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/></svg>';
  function onbSteps() {
    const d = () => ONB.data;
    const pwOn = S.config.passwordEnabled || S.config.demo;
    // First time (no account yet): create an account. Otherwise (older installs): replace the password from the installation.
    const account = { id: 'account',
      render(el) {
        if (!ONB.setup) {
          el.innerHTML = hero('<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/></svg>', true) +
            `<h1 id="onbTitle">${t('Your account')}</h1>
            <p class="lead">${t('Your account {user} has been created. You use it to sign in on every device.', { user: `<b>${esc(d().user || '')}</b>` })}</p>`;
          return;
        }
        el.innerHTML = hero('<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/></svg>', true) +
          `<h1 id="onbTitle">${t('Create your account')}</h1>
          <p class="lead">${t('You use this to sign in to MajaOS. Choose a password you can remember, or keep it in your password manager.')}</p>
          <form class="form" data-onb-form>
            <label class="fld"><span>${t('User name')}</span>
              <input class="field" name="user" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" value="admin">
              <span class="muted small">${t('Lowercase letters, digits, dot, - or _.')}</span></label>
            <label class="fld"><span>${t('Password')}</span>
              <input class="field" type="password" name="password" autocomplete="new-password" minlength="10">
              <div class="pw-meter" data-score="0" aria-hidden="true"><span></span></div>
              <span class="muted small" data-pw-hint></span></label>
            <label class="fld"><span>${t('Repeat the password')}</span>
              <input class="field" type="password" name="repeat" autocomplete="new-password"></label>
            ${S.config.demo ? `<p class="muted small">${t('Demo: the account only stays in this browser. Afterwards you can also sign in with the password {pw}.', { pw: '<b>demo</b>' })}</p>` : ''}
            <p class="form-error onb-err" role="alert"></p></form>`;
        wirePasswordMeter(el);
        $('input[name="user"]', el).select();
      },
      async next(el) {
        if (!ONB.setup) return true;
        const val = (n) => $(`input[name="${n}"]`, el).value;
        if (val('password').length < 10) throw new Error(t('Choose a password of at least 10 characters.'));
        if (val('password') !== val('repeat')) throw new Error(t('The two passwords do not match.'));
        const r = await api.post('/api/setup', { user: val('user'), password: val('password'), repeat: val('repeat'), language: LANG, experience: ONB.experience || 'beginner' });
        S.config.experience = ONB.experience || 'beginner';
        applyExperienceLevel();
        ONB.setup = false;
        S.config = { ...S.config, setup: false, passwordEnabled: true, needsLogin: false, loginUser: true };
        ONB.data = await api.get('/api/onboarding');
        ONB.steps = onbSteps(); // now with the server's data
        toast(t('Account {user} created.', { user: r.user }));
        return true;
      } };
    const password = { id: 'password', skip: true,
      render(el) {
        const ch = d().passwordChanged;
        el.innerHTML = hero(LOCK, true) +
          `<h1 id="onbTitle">${t('Choose your own password')}</h1>
          <p class="lead">${ch ? t('You already have your own password (since {date}). Only fill this in if you want to change it.', { date: esc(longDate(ch)) })
            : t('The installation gave you a random password. Choose one you can remember now, or keep it in your password manager.')}</p>` +
          (pwOn ? `<form class="form" data-onb-form>${passwordFields(t('Current password (from the installation)'))}
            ${S.config.demo ? `<p class="muted small">${t('Demo: the current password is {pw}. Signing in keeps working with demo.', { pw: '<b>demo</b>' })}</p>` : ''}
            <p class="form-error onb-err" role="alert"></p></form>`
            : `<p class="muted">${t('MajaOS runs without a password.')}</p>`);
        if (pwOn) wirePasswordMeter(el);
      },
      async next(el) {
        if (!pwOn) return true;
        const val = (n) => $(`input[name="${n}"]`, el).value;
        if (!val('current') && !val('password') && !val('repeat')) {
          if (d().passwordChanged) return true;
          throw new Error(t('Enter a new password, or click Skip.'));
        }
        const r = await submitPassword(el);
        d().passwordChanged = r.changed;
        toast(t('Your new password is set. Other browsers were signed out.'));
        return true;
      } };
    // Whoever has an account (created now or earlier) sees that step; older installs choose an own password.
    const second = ONB.setup || (d() && d().user) ? account : password;
    return [
      { id: 'welcome',
        render(el) {
          el.innerHTML = hero(HOUSE) + `<h1 id="onbTitle">${t('Welcome to MajaOS')}</h1>
            <p class="lead">${ONB.setup ? t('In a few steps your server is ready: an account, a name, storage and extra security. You can change everything later in Settings.')
              : t('In a few steps your server is ready: your own password, a name, storage and extra security. You can change everything later in Settings.')}</p>
            <h2 class="pane-title">${t('Language')}</h2>
            ${langSelect()}
            ${themeChoicesHtml(false)}`;
          el.onchange = async (e) => {
            if (e.target.name === 'theme') { setTheme(e.target.value); return; }
            if (e.target.name === 'uistyle') { setStyle(e.target.value); renderSimpleDash(); return; }
            if (e.target.name !== 'lang') return;
            const sel = e.target, prev = LANG;
            try { await onbSetLanguage(sel.value); }
            catch (err) { toast(err.message, true); sel.value = prev; }
          };
        },
        async next(el) {
          try { await onbSetLanguage($('select[name="lang"]', el).value); }
          catch (e) { throw e; }
          return true;
        },
        focus: false },
      { id: 'experience', skip: true,
        render(el) {
          el.innerHTML = hero('<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h6"/><circle cx="19" cy="17" r="3"/></svg>', true) +
            `<h1 id="onbTitle">${t('How do you want to use MajaOS?')}</h1>
            <p class="lead">${t('Choose how much detail MajaOS shows. You can change this later in Settings → General.')}</p>
            <div class="experience-choices" role="radiogroup" aria-label="${t('Experience level')}">${experienceChoiceHtml(ONB.experience || S.config.experience)}</div>`;
        },
        async next(el) {
          const v = $('input[name="experience"]:checked', el).value;
          ONB.experience = v;
          if (!ONB.setup) {
            const r = await api.post('/api/settings', { experience: v });
            S.config.experience = r.experience || v;
          } else S.config.experience = v;
          applyExperienceLevel();
          return true;
        },
        focus: false },
      second,
      { id: 'server', skip: true,
        async render(el) {
          el.innerHTML = `<p class="lead">${t('Loading…')}</p>`;
          let dt;
          try { dt = await api.get('/api/datetime'); } catch (e) { dt = { timezones: [d().timezone], timezone: d().timezone }; }
          if (!el.isConnected) return;
          const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          const suggest = /^(Etc\/)?UTC$/.test(d().timezone) && dt.timezones.includes(browserTz) ? browserTz : null;
          el.innerHTML = hero('<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></svg>', true) +
            `<h1 id="onbTitle">${t('Your server')}</h1>
            <p class="lead">${t('Give your server a name and choose the time zone. Apps from the app store get the same time zone.')}</p>
            ${virtWarning(d().virt)}
            <form class="form" data-onb-form>
              <label class="fld"><span>${t('Server name')}</span>
                <input class="field" name="hostname" value="${esc(d().hostname)}" spellcheck="false" autocomplete="off" maxlength="63">
                <span class="muted small">${t('Lowercase letters, digits and -. This is how you find it on your network, e.g. {name}.local.', { name: esc(d().hostname) })}</span></label>
              <label class="fld"><span>${t('Time zone')}</span>
                <select class="field" name="timezone">${zoneOptions(dt.timezones, suggest || d().timezone)}</select>
                ${suggest ? `<span class="muted small">${t('Suggested based on this computer.')}</span>` : ''}</label>
              <p class="form-error onb-err" role="alert"></p></form>`;
          const hn = $('input[name="hostname"]', el);
          hn.oninput = () => { $('.fld .muted', el).textContent = t('Lowercase letters, digits and -. This is how you find it on your network, e.g. {name}.local.', { name: hn.value.trim().toLowerCase() || '…' }); };
        },
        async next(el) {
          const hn = $('input[name="hostname"]', el), tz = $('select[name="timezone"]', el);
          if (!hn) return true; // still loading
          const name = hn.value.trim().toLowerCase();
          if (tz.value !== d().timezone) { await api.post('/api/datetime', { timezone: tz.value }); d().timezone = tz.value; }
          if (name !== d().hostname) {
            const r = await api.post('/api/network/hostname', { hostname: name }); d().hostname = r.hostname; loadOverview().catch(() => {});
            // A new certificate with the new name: reload now and go on at the next step (the browser may ask once more).
            if (r.certRenewed) {
              try { sessionStorage.setItem('tb-onb-step', String(ONB.i + 1)); } catch (e) { /* private window: starts at the first step */ }
              location.reload();
              return false;
            }
          }
          return true;
        } },
      { id: 'storage', skip: true,
        render(el) {
          const pools = d().pools, free = d().freeDisks;
          ONB.pool = null;
          el.innerHTML = hero('<svg viewBox="0 0 24 24"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>', true) +
            `<h1 id="onbTitle">${t('Storage')}</h1>
            <p class="lead">${pools.length ? t('MajaOS found these storage pools. Your apps, VMs and shared folders go there.')
              : t('Tap the disks you want to use together, then choose how to protect your files. Or skip this step for now.')}</p>
            ${pools.length ? `<ul class="onb-list">${pools.map((x) => `<li><span class="ok-mark">✓</span><span class="grow"><b>${esc(x.name)}</b></span>
              <span class="muted small">${x.total ? esc(bytes(x.total)) : ''}</span><span class="pill ${x.health === 'ONLINE' ? 'ok' : 'warn'}">${esc(tr(x.health || ''))}</span></li>`).join('')}</ul>
              ${d().appdata ? `<p class="muted small">${t('App data: {dir}', { dir: `<code>${esc(d().appdata)}</code>` })}</p>` : ''}` : ''}
            ${free.length ? (pools.length ? `<div class="btn-row" data-onb-more><button class="btn" type="button" data-onb-pool>${t('Create another pool')}</button></div>` : '') +
                `<div class="onb-pool" data-onb-poolbox${pools.length ? ' hidden' : ''}><p class="muted">${t('Looking for disks…')}</p></div>`
              : `<p class="muted small">${pools.length ? t('There are no free disks left.') : t('MajaOS found no free disks. Insert one and open Storage again later.')}</p>`}`;
          const box = $('[data-onb-poolbox]', el);
          if (!box) return;
          const mount = async () => {
            let o;
            try { o = await api.get('/api/pools/options'); } catch (e) { box.innerHTML = `<p class="muted">${t('The disks could not be read: {error}', { error: esc(e.message) })}</p>`; return; }
            if (!el.isConnected) return;
            box.innerHTML = (pools.length ? `<h2 class="pane-title">${t('Create another pool')}</h2>` : '') + '<div></div>';
            ONB.pool = poolForm(box.lastElementChild, o, null, {
              inline: true,
              onPick: (any) => { $('#onbNext').textContent = any ? t('Create pool') : t('Next'); },
              onCreated: async () => {
                try { ONB.data = await api.get('/api/onboarding'); } catch (e) { /* show what we know */ }
                if (ONB.steps[ONB.i] && ONB.steps[ONB.i].id === 'storage') onbRender();
              },
            });
          };
          if (!pools.length) mount();
          el.onclick = (e) => {
            if (!e.target.closest('[data-onb-pool]')) return;
            $('[data-onb-more]', el).hidden = true; box.hidden = false; mount();
          };
        },
        // Disks ticked? Then Next creates the pool (and the step stays to show the result).
        async next() {
          if (ONB.pool && ONB.pool.picked()) { await ONB.pool.submit(); return false; }
          return true;
        },
        focus: false },
      { id: 'security', skip: true,
        render(el) {
          el.innerHTML = hero('<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>', true) +
            `<h1 id="onbTitle">${t('Two-step verification')}</h1>
            <p class="lead">${t('When signing in, MajaOS then also asks for a code from an app on your phone. Someone who only knows your password can\'t get in. Recommended, especially if you use MajaOS from outside your home.')}</p>
            <div id="onbMfa"><p class="muted">${t('Loading…')}</p></div>`;
          const box = $('#onbMfa', el); box.dataset.noHead = '1';
          mfaSection(box);
        },
        focus: false },
      { id: 'done', nextLabel: t('Go to the dashboard'),
        async render(el) {
          try { ONB.data = await api.get('/api/onboarding'); } catch (e) { /* show what we know */ }
          if (!el.isConnected) return;
          const row = (ok, label, value) => `<li><span class="${ok ? 'ok-mark' : 'no-mark'}">${ok ? '✓' : '–'}</span><span class="grow">${esc(label)}</span><span class="muted small">${esc(value)}</span></li>`;
          el.innerHTML = hero('<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>', true) +
            `<h1 id="onbTitle">${t('Done!')}</h1>
            <p class="lead">${t('MajaOS is ready to use. This is what\'s set up:')}</p>
            <ul class="onb-list">
              ${d().user ? row(true, t('Account'), d().user) : row(!!d().passwordChanged, t('Password'), d().passwordChanged ? t('Own password') : t('Still the one from the installation'))}
              ${row(true, t('Server name'), d().hostname)}
              ${row(true, t('Time zone'), d().timezone.replace(/_/g, ' '))}
              ${row(d().pools.length > 0, t('Storage'), d().pools.length ? d().pools.map((x) => x.name).join(', ') : t('No pool yet'))}
              ${row(!!d().appdata, t('App data'), d().appdata || t('No place yet'))}
              ${row(d().mfa, t('Two-step verification'), d().mfa ? t('On') : t('Off'))}
              ${row(true, t('Experience level'), experienceLevel() === 'expert' ? t('Expert') : t('Beginner'))}
            </ul>
            <h2 class="pane-title">${t('What\'s next?')}</h2>
            <div class="onb-next-links">
              <button type="button" data-onb-go="store"><b>${t('App store')}</b><span>${t('Install your first apps.')}</span></button>
              <button type="button" data-onb-go="vms"><b>${t('VMs')}</b><span>${t('E.g. Home Assistant OS.')}</span></button>
              <button type="button" data-onb-go="shares"><b>${t('Shared folders')}</b><span>${t('Share files with your computers.')}</span></button>
            </div>`;
          el.onclick = async (e) => {
            const b = e.target.closest('[data-onb-go]'); if (!b) return;
            await onbFinish(false);
            ({ store: () => { location.hash = 'store'; }, vms: () => { location.hash = 'vms'; }, shares: sharesWindow })[b.dataset.onbGo]();
          };
        },
        next: async () => { await onbFinish(false); return false; },
        focus: false },
    ];
  }
  async function openOnboarding(startAt = 0) {
    ONB.setup = !!S.config.setup;
    ONB.experience = (S.config && S.config.experience) || ONB.experience || 'beginner';
    // Hide the dashboard right away, not after the data below: otherwise it flashes before the wizard.
    document.body.classList.add('onb-open');
    // Without an account the server reveals nothing yet: the data comes after the "account" step.
    if (ONB.setup) ONB.data = null;
    else { try { ONB.data = await api.get('/api/onboarding'); } catch (e) { document.body.classList.remove('onb-open'); toast(e.message, true); return; } }
    ONB.steps = onbSteps();
    let resume = null;
    try { resume = sessionStorage.getItem('tb-onb-step'); sessionStorage.removeItem('tb-onb-step'); } catch (e) { /* private window */ }
    ONB.i = Math.min(ONB.steps.length - 1, resume != null ? Number(resume) || 0 : startAt);
    if (ONB.setup) ONB.i = Math.min(ONB.i, 2); // welcome and experience before the account
    ONB.dir = 1;
    document.body.classList.add('onb-open'); // only the wizard, without the dashboard behind it
    if (!onbWin.open) onbWin.showModal();
    onbRender();
  }
  function onbRender() {
    const st = ONB.steps[ONB.i], body = $('#onbBody');
    $('#onbDots').innerHTML = ONB.steps.map((_, k) => `<li class="${k < ONB.i ? 'done' : k === ONB.i ? 'now' : ''}"></li>`).join('');
    $('#onbDots').setAttribute('aria-label', t('Step {n} of {total}', { n: ONB.i + 1, total: ONB.steps.length }));
    body.innerHTML = `<div class="onb-step${ONB.dir < 0 ? ' back' : ''}"></div>`;
    body.scrollTop = 0;
    const el = $('.onb-step', body);
    $('#onbBack').style.visibility = ONB.i === 0 ? 'hidden' : '';
    $('#onbBack').textContent = t('Previous');
    $('#onbSkip').hidden = !st.skip;
    $('#onbSkip').textContent = t('Skip');
    $('#onbLater').textContent = t('Set up later');
    $('#onbNext').textContent = st.nextLabel || t('Next');
    // Without an account you can't postpone the wizard: without an account you get in nowhere.
    $('#onbLater').hidden = ONB.i === ONB.steps.length - 1 || ONB.setup;
    Promise.resolve(st.render(el)).then(() => {
      const f = st.focus === false ? null : $('input:not([type=radio]):not([type=checkbox]), select', el);
      (f || $('#onbNext')).focus();
    });
  }
  async function onbGo(delta, run = true) {
    const st = ONB.steps[ONB.i], btn = $('#onbNext'), el = $('#onbBody .onb-step');
    if (delta > 0 && run && st.next) {
      btn.disabled = true;
      try { if ((await st.next(el)) === false) return; }
      catch (e) { const er = $('.onb-err', el); if (er) er.textContent = e.message; else toast(e.message, true); return; }
      finally { btn.disabled = false; }
    }
    const to = ONB.i + delta;
    if (to >= ONB.steps.length) { await onbFinish(false); return; }
    ONB.dir = delta; ONB.i = Math.max(0, to); onbRender();
  }
  async function onbFinish(skipped) {
    try { await api.post('/api/onboarding/finish', { skipped }); } catch (e) { toast(e.message, true); return; }
    S.config.onboarding = false;
    if (onbWin.open) onbWin.close();
    if (skipped) toast(t('You\'ll find the welcome wizard again in Settings → General.'));
    if (!timers.length) startDesk(); // the first time (account just created) the dashboard isn't ready yet
  }
  onbWin.addEventListener('close', () => document.body.classList.remove('onb-open'));
  $('#onbNext').addEventListener('click', () => onbGo(1));
  $('#onbBack').addEventListener('click', () => onbGo(-1, false));
  $('#onbSkip').addEventListener('click', () => onbGo(1, false));
  $('#onbLater').addEventListener('click', () => onbFinish(true));
  onbWin.addEventListener('cancel', (e) => e.preventDefault()); // Escape doesn't close the wizard by accident
  // Enter in a field of the wizard = Next (not in the two-step verification forms).
  $('#onbBody').addEventListener('submit', (e) => { if (!e.target.closest('[data-onb-form]')) return; e.preventDefault(); onbGo(1); });

  function demoOnboarded() { try { return localStorage.getItem('tb-onboarded') !== '0'; } catch (e) { return true; } }
  function demoClock() { try { return localStorage.getItem('tb-clock') || 'auto'; } catch (e) { return 'auto'; } }
  function demoExperience() {
    try { const v = localStorage.getItem('tb-experience'); return EXPERIENCE_LEVELS.has(v) ? v : 'beginner'; } catch (e) { return 'beginner'; }
  }
  function demoWebPort() { try { const n = Number(localStorage.getItem('tb-port')); if (Number.isInteger(n) && n >= 1 && n <= 65535) return n; } catch (e) { /* private window */ } return 80; }
  // Open the demo dashboard directly; the welcome wizard can still be opened from Settings.
  function useDemo() {
    api = translatedApi(window.MajaOSDemo);
    S.config = { demo: true, ollama: true, terminal: true, passwordEnabled: true, loginUser: true, clock: demoClock(), experience: demoExperience(), port: demoWebPort(), onboarding: !demoOnboarded(), setup: !demoOnboarded(), serverIp: '192.168.1.10' };
    applyExperienceLevel();
    startDesk();
  }

  /* ------------------------------------------------------------ events */
  document.addEventListener('click', (e) => {
    const cp = e.target.closest('[data-copy]');
    if (cp) {
      const text = cp.dataset.copy;
      copyText(text).then((copied) => (copied ? toast(t('Copied: {text}', { text })) : toast(t('Copying did not work in this browser.'), true)));
      return;
    }
    const con = e.target.closest('[data-console]');
    if (con) { openConsole(con.dataset.console); return; }
    const sc = e.target.closest('[data-start-console]');
    if (sc) { const v = (S.vms || []).find((x) => x.id === sc.dataset.startConsole); if (v) vmCommand(v, 'start-console'); return; }
    const ext = e.target.closest('a[target="_blank"]');
    if (ext && api !== realApi) {
      e.preventDefault();
      if (ext.dataset.vmLink) { openVmUrl((S.vms || []).find((x) => x.id === ext.dataset.vmLink)); return; }
      toast(t(ext.href.startsWith('vnc:') ? 'In the demo this opens the VM\'s screen on your own server.' : 'In the demo this opens the app on your own server.'));
      return;
    }
    const cut = e.target.closest('[data-shortcut]');
    if (cut && !menu.contains(cut)) {
      const s = shortcutById(cut.dataset.shortcut); if (!s) return;
      if (cut.dataset.action === 'menu') return shortcutWindow(s.id);
      window.open(s.url, '_blank', 'noopener,noreferrer');
      return;
    }
    const vmBtn = e.target.closest('[data-vm-menu]');
    if (vmBtn && !menu.contains(vmBtn)) {
      e.preventDefault();
      hideVmTip();
      const v = S.vms.find((x) => x.id === vmBtn.dataset.vmMenu); if (!v) return;
      const r = vmBtn.getBoundingClientRect();
      openVmMenu(v, r.left + 8, r.bottom + 4, vmBtn);
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open) {
      if (open.dataset.open === 'ai' && S.ai && S.ai.enabled === false) return;
      closeFolder();
      railWin = RAIL.includes(open.dataset.open) ? open.dataset.open : null;
      if (glassPaged() && open.dataset.open === 'home' && setWin.open) closeSettings();
      ({ home: goHome, system: systemWindow, storage: storageWindow, shares: sharesWindow, files: () => filesOpen('', ''), backup: () => backupWindow(), vms: () => { location.hash = 'vms'; }, store: () => { if (location.hash !== '#store') location.hash = 'store'; else showPop('store'); }, ai: aiWindow })[open.dataset.open]();
      return;
    }
    const fo = e.target.closest('[data-folder-open]');
    if (fo) { openFolder(fo.dataset.folderOpen); return; }
    const fm = e.target.closest('[data-folder-menu]');
    if (fm) { const r = fm.getBoundingClientRect(); openFolderMenu(fm.dataset.folderMenu, r.right - 8, r.bottom + 4, fm); return; }
    if (e.target.closest('[data-list-newfolder]')) { newFolderWindow(); return; }
    if (e.target.closest('[data-sort-reset]')) { setSort('own', 1); return; }
    const ls = e.target.closest('[data-list-sort]');
    if (ls) { const by = ls.dataset.listSort; setSort(by, S.sort.by === by ? -S.sort.dir : 1); return; }
    // A folder in the list view folds open and shut.
    const lf = e.target.closest('[data-list-fold]');
    if (lf) {
      const set = listFolded(), id = lf.dataset.listFold, fold = !set.has(id);
      if (fold) set.add(id); else set.delete(id);
      try { localStorage.setItem('tb-list-folded', JSON.stringify([...set])); } catch (ex) { /* private mode */ }
      lf.closest('.list-folder').classList.toggle('folded', fold);
      lf.setAttribute('aria-expanded', String(!fold));
      return;
    }
    // The folded port list of an app in the list view.
    const pt = e.target.closest('[data-ports-toggle]');
    if (pt) {
      const set = portsOpen(), name = pt.dataset.portsToggle, open = !set.has(name);
      if (open) set.add(name); else set.delete(name);
      try { localStorage.setItem('tb-ports-open', JSON.stringify([...set])); } catch (ex) { /* private mode */ }
      pt.closest('.row-ports').classList.toggle('open', open);
      pt.setAttribute('aria-expanded', String(open));
      return;
    }
    // An address in the list view: a real link (copy, middle click), a plain click opens it like the Open button.
    const al = e.target.closest('[data-app-link]');
    if (al && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const a = S.apps.find((x) => x.id === al.dataset.appLink);
      if (a) { e.preventDefault(); openAppUrl(a, al.getAttribute('href')); }
      return;
    }
    // A left click opens the web interface (like in Unraid). No address or is the app off? Then the menu.
    const app = e.target.closest('[data-app]');
    if (app && !menu.contains(app)) {
      const a = S.apps.find((x) => x.id === app.dataset.app); if (!a) return;
      if (['start', 'restart', 'autostart', 'update'].includes(app.dataset.action)) return appCommand(a, app.dataset.action); // buttons in the list view
      if (app.dataset.action === 'open' && updating(a)) return updateLogWindow(a);
      if (app.dataset.action === 'open' && appUrl(a)) return openAppUrl(a);
      const r = app.getBoundingClientRect();
      openAppMenu(a, app.dataset.action === 'menu' ? r.right - 8 : r.left + 8, r.bottom + 4, app);
    }
  });
  // Icon can't load → show the first letter on a coloured tile (apps, app store and windows).
  document.addEventListener('error', (e) => {
    const img = e.target; if (img.tagName !== 'IMG' || !(img.parentNode.classList.contains('app-icon') || img.parentNode.classList.contains('mini'))) return;
    const box = img.parentNode; box.style.background = box.dataset.color;
    img.replaceWith(document.createTextNode(box.dataset.letter || '?'));
  }, true);
  $('#appGrid').addEventListener('contextmenu', (e) => {
    const cut = e.target.closest('[data-shortcut]');
    if (cut) { e.preventDefault(); shortcutWindow(cut.dataset.shortcut); return; }
    const fo = e.target.closest('[data-folder-open], [data-folder-menu]');
    if (fo) { e.preventDefault(); openFolderMenu(fo.dataset.folderOpen || fo.dataset.folderMenu, e.clientX, e.clientY, fo); return; }
    const t = e.target.closest('[data-app]'); if (!t) return;
    const a = S.apps.find((x) => x.id === t.dataset.app); if (!a) return;
    e.preventDefault();
    openAppMenu(a, e.clientX, e.clientY, t);
  });
  $('#search').addEventListener('input', (e) => { S.search = e.target.value; renderApps(); });
  // Grid or list, remembered per device.
  $('#viewSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]'); if (!b || b.dataset.view === S.view) return;
    S.view = b.dataset.view;
    try { localStorage.setItem('tb-app-view', S.view); } catch (err) { /* private window */ }
    renderApps();
  });
  $('#appSort').value = S.sort.by;
  $('#appSort').addEventListener('change', (e) => setSort(e.target.value, 1));
  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]'); if (!b) return;
    S.filter = b.dataset.filter;
    $$('#filters button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    renderApps();
  });
  $('#logoutBtn').addEventListener('click', async () => {
    await api.post('/api/logout').catch(() => {});
    if (S.config.demo) showLogin(); else location.reload(); // the demo shows the sign-in screen
  });

  /* --- sign-in: first the password, then (if it is on) a code from the authenticator app or a recovery code */
  const loginApi = () => (S.config && S.config.demo ? api : realApi);
  let mfaPending = null, mfaRecovery = false;
  function loginStep(step) {
    const two = step === 'mfa';
    $('#loginForm').hidden = two; $('#mfaForm').hidden = !two; $('#loginExtra').hidden = true; $('#loginExtra').innerHTML = '';
    $('#loginTitle').textContent = two ? t('Two-step verification') : t('Welcome back');
    $('#loginSub').textContent = two ? t('Type the 6-digit code from your authenticator app.') : t('Sign in to manage your server.');
    $('#loginError').textContent = ''; $('#mfaError').textContent = '';
    if (two) setRecoveryMode(false);
    else {
      mfaPending = null; $('#pw').value = '';
      (!$('#user').value ? $('#user') : $('#pw')).focus();
    }
  }
  function setRecoveryMode(on) {
    mfaRecovery = on;
    const c = $('#mfaCode');
    c.value = ''; c.classList.toggle('recovery', on);
    c.inputMode = on ? 'text' : 'numeric'; c.maxLength = on ? 11 : 7; c.autocomplete = on ? 'off' : 'one-time-code';
    c.pattern = on ? '[A-Za-z0-9 \\-]*' : '[0-9 ]*'; c.placeholder = on ? 'xxxxx-xxxxx' : '';
    $('#mfaLabel').textContent = on ? t('Recovery code') : t('Code from your authenticator app');
    $('#loginSub').textContent = on ? t('Type one of the recovery codes you saved. Each code works only once.') : t('Type the 6-digit code from your authenticator app.');
    $('#mfaToggle').textContent = on ? t('Use the app') : t('Use a recovery code');
    $('#mfaError').textContent = '';
    c.focus();
  }
  function shake() { const c = $('.login-card'); c.classList.remove('login-shake'); void c.offsetWidth; c.classList.add('login-shake'); }
  // The extra steps of an account an administrator made: choose an own password, link an authenticator app (with the
  // recovery codes after it). Each answer of the server says what comes next (nextLogin).
  function loginExtra(kind, r) {
    const box = $('#loginExtra');
    $('#loginForm').hidden = true; $('#mfaForm').hidden = true; box.hidden = false;
    const expired = (err) => { loginStep('password'); $('#loginError').textContent = err.message; };
    if (kind === 'password') {
      $('#loginTitle').textContent = t('Choose your own password');
      $('#loginSub').textContent = t('Your administrator gave you a first password. Choose one only you know, of at least 10 characters.');
      box.innerHTML = `<label for="newPw1">${t('New password')}</label><input id="newPw1" class="field" type="password" autocomplete="new-password" required>
        <label for="newPw2">${t('Repeat password')}</label><input id="newPw2" class="field" type="password" autocomplete="new-password" required>
        <p class="form-error" role="alert"></p><button class="btn primary login-go" type="button" data-login-next>${t('Save and continue')}</button>`;
      $('#newPw1', box).focus();
      const go = async () => {
        const btn = $('[data-login-next]', box), err = $('.form-error', box); err.textContent = '';
        if ($('#newPw1', box).value !== $('#newPw2', box).value) { err.textContent = t('The two passwords do not match.'); return; }
        btn.disabled = true;
        try { nextLogin(await loginApi().post('/api/login/password', { pending: r.pending, password: $('#newPw1', box).value, repeat: $('#newPw2', box).value, remember: $('#remember').checked })); }
        catch (ex) { if (ex.data && ex.data.expired) return expired(ex); err.textContent = ex.message; shake(); btn.disabled = false; }
      };
      $('[data-login-next]', box).addEventListener('click', go);
      box.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      return;
    }
    if (kind === 'setup') {
      $('#loginTitle').textContent = t('Turn on two-step verification');
      $('#loginSub').textContent = t('Your account needs it. Scan the QR code with an authenticator app, then type the code it shows.');
      box.innerHTML = `<div class="mfa-qr login-qr">${window.TBQR.svg(r.uri, { size: 170 })}</div>
        <p class="muted small">${t('Can\'t scan? Type this key into the app instead:')} <code class="mfa-secret">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</code></p>
        <label for="setupCode">${t('Code from your authenticator app')}</label>
        <input id="setupCode" class="otp-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required spellcheck="false">
        <p class="form-error" role="alert"></p><button class="btn primary login-go" type="button" data-login-next>${t('Confirm')}</button>`;
      $('#setupCode', box).focus();
      const go = async () => {
        const btn = $('[data-login-next]', box), err = $('.form-error', box); err.textContent = ''; btn.disabled = true;
        try { const out = await loginApi().post('/api/login/mfa-setup', { pending: r.pending, code: $('#setupCode', box).value, remember: $('#remember').checked }); loginExtra('codes', out); }
        catch (ex) { if (ex.data && ex.data.expired) return expired(ex); err.textContent = ex.message; shake(); btn.disabled = false; $('#setupCode', box).select(); }
      };
      $('[data-login-next]', box).addEventListener('click', go);
      $('#setupCode', box).addEventListener('input', (e) => { if (/^\d{6}$/.test(e.target.value.replace(/\s/g, ''))) go(); });
      box.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
      return;
    }
    // The recovery codes, once: then the dashboard.
    $('#loginTitle').textContent = t('Two-step verification is on');
    $('#loginSub').textContent = t('Keep these recovery codes somewhere safe. If you lose your phone, sign in with one of them. Each works once.');
    box.innerHTML = `<ul class="recovery-list">${(r.recovery || []).map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
      <button class="btn primary login-go" type="button" data-login-next>${t('I\'ve saved them')}</button>`;
    $('[data-login-next]', box).addEventListener('click', () => loggedIn({ ok: true }));
    box.onkeydown = null;
  }
  // What the server answered after a step: the next step, or signed in.
  function nextLogin(r) {
    if (r.mfa) { mfaPending = r.pending; loginStep('mfa'); return; }
    if (r.changePassword) return loginExtra('password', r);
    if (r.setupMfa) return loginExtra('setup', r);
    loggedIn(r);
  }
  function loggedIn(r) {
    if (r && r.recovery) toast(t('Signed in with a recovery code. You have {n} left.', { n: r.recoveryLeft }), r.recoveryLeft < 3);
    // The demo asks its config again: who signed in decides what the dashboard shows (role).
    if (S.config.demo) { $('#pw').value = ''; api.get('/api/config').then((c) => { S.config = c; startDesk(); }, () => startDesk()); } else boot();
  }
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault(); $('#loginError').textContent = '';
    const btn = $('#loginForm .login-go'); btn.disabled = true;
    try {
      nextLogin(await loginApi().post('/api/login', { user: $('#user').value.trim(), password: $('#pw').value, remember: $('#remember').checked }));
    } catch (err) { $('#loginError').textContent = err.message; shake(); $('#pw').select(); }
    finally { btn.disabled = false; }
  });
  $('#mfaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#mfaForm .login-go'); if (btn.disabled) return;
    $('#mfaError').textContent = ''; btn.disabled = true;
    try { nextLogin(await loginApi().post('/api/login/mfa', { pending: mfaPending, code: $('#mfaCode').value, remember: $('#remember').checked })); }
    catch (err) {
      if (err.expired || (err.data && err.data.expired)) { loginStep('password'); $('#loginError').textContent = err.message; return; }
      $('#mfaError').textContent = err.message; shake(); $('#mfaCode').select();
    } finally { btn.disabled = false; }
  });
  // Six digits typed, pasted or filled in by the phone? Confirm right away.
  $('#mfaCode').addEventListener('input', (e) => {
    if (!mfaRecovery && /^\d{6}$/.test(e.target.value.replace(/\s/g, ''))) $('#mfaForm').requestSubmit();
  });
  $('#mfaToggle').addEventListener('click', () => setRecoveryMode(!mfaRecovery));
  $('#mfaBack').addEventListener('click', () => loginStep('password'));
  $('#pwShow').addEventListener('click', (e) => {
    const b = e.currentTarget, show = $('#pw').type === 'password';
    $('#pw').type = show ? 'text' : 'password'; b.setAttribute('aria-pressed', String(show));
    const label = show ? t('Hide password') : t('Show password');
    b.setAttribute('aria-label', label); b.title = label;
    $('#pw').focus();
  });

  /* stars for the evening sky */
  (function stars() {
    const g = $('.wallpaper .stars'); let s = 7; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    let html = '';
    for (let i = 0; i < 90; i++) html += `<circle cx="${(r() * 1600).toFixed(0)}" cy="${(r() * 560).toFixed(0)}" r="${(r() * 1.3 + .3).toFixed(2)}" opacity="${(r() * .7 + .2).toFixed(2)}"/>`;
    g.innerHTML = html;
  })();

  /* ------------------------------------------------------------ start */
  async function boot() {
    if (window.MAJAOS_FORCE_DEMO) return useDemo();
    let cfg;
    try { cfg = await realApi.get('/api/config'); } catch (e) { return useDemo(); } // no server: static demo
    S.config = cfg;
    applyExperienceLevel();
    if (cfg.demo) return useDemo(); // in the demo the browser keeps the language itself
    // No account yet: only the welcome wizard (you choose the language there; the server's applies only afterwards).
    if (cfg.setup) { setChrome(false); return openOnboarding(0); }
    if (cfg.language && cfg.language !== LANG) setLang(cfg.language); // the server's language applies to everyone
    if (cfg.needsLogin) return showLogin();
    startDesk();
  }
  // The tooltip of the ? buttons (hint()): one element, placed in the open window (a <dialog> lies above everything else).
  (function hintTips() {
    const tip = document.createElement('div');
    tip.className = 'tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
    let owner = null, pinned = false;
    const show = (el, pin = false) => {
      owner = el; pinned = pin;
      tip.textContent = el.dataset.tip;
      tip.classList.toggle('tip-explain', el.matches('.hint'));
      tip.classList.toggle('pinned', pin);
      if (pin) tip.insertAdjacentHTML('beforeend', `<button class="tip-close" type="button" aria-label="${esc(t('Close'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`);
      (el.closest('dialog') || document.body).appendChild(tip);
      tip.hidden = false;
      const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, m = 8;
      const x = Math.min(window.innerWidth - w - m, Math.max(m, r.left + r.width / 2 - w / 2));
      const y = r.top - h - 8 >= m ? r.top - h - 8 : r.bottom + 8;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
      // In a window with a filter, position: fixed counts from the window: correct by how far off it landed.
      const got = tip.getBoundingClientRect();
      tip.style.left = (2 * x - got.left) + 'px'; tip.style.top = (2 * y - got.top) + 'px';
    };
    const hide = () => { owner = null; pinned = false; tip.hidden = true; };
    const TIPPED = '.hint, .dir-link';
    document.addEventListener('pointerover', (e) => { const el = e.target.closest && e.target.closest(TIPPED); if (el && e.pointerType === 'mouse' && !pinned) show(el); });
    document.addEventListener('pointerout', (e) => { const el = e.target.closest && e.target.closest(TIPPED); if (el && e.pointerType === 'mouse' && owner === el && !pinned) hide(); });
    document.addEventListener('focusin', (e) => { if (e.target.matches && e.target.matches(TIPPED) && !pinned) show(e.target); });
    document.addEventListener('focusout', (e) => { if (owner === e.target && !pinned) hide(); });
    // A click or tap pins it (with a close button) until you click elsewhere; it never ticks a checkbox or submits a
    // form it sits in.
    document.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('.tip-close')) { hide(); return; }
      if (e.target.closest && e.target.closest('.tip')) return;
      const el = e.target.closest && e.target.closest('.hint');
      if (!el) { if (!tip.hidden) hide(); return; }
      if (el.dataset.explainTab && experienceLevel() === 'beginner') return; // brings the page's explanation card back
      e.preventDefault(); e.stopPropagation();
      if (owner === el && pinned) hide(); else show(el, true);
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
    document.addEventListener('scroll', () => { if (!tip.hidden) hide(); }, true);
  })();
  // A folder button anywhere: close the window or settings it sits in, then show that folder in Files.
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest && e.target.closest('[data-open-dir]');
    if (!btn) return;
    e.preventDefault(); e.stopPropagation();
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const at = await api.get('/api/files/locate?path=' + encodeURIComponent(btn.dataset.openDir));
      if (setWin.open) closeSettings();
      if (win.open) win.close();
      filesOpen(at.place, at.rel);
    } catch (ex) { toast(ex.message, true); }
    finally { btn.disabled = false; }
  });
  $('#connLost button').addEventListener('click', () => location.reload());
  tickClock(); setInterval(tickClock, 1000 * 15);
  // The dashboard stays hidden (body.booting) until boot() has chosen: wizard, sign-in or dashboard.
  // The wizard hides it itself before this runs, so nothing flashes.
  boot().finally(() => document.body.classList.remove('booting'));
})();

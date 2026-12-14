'use strict';
/*
 * App store: the catalogue of Unraid Community Apps (applicationFeed.json), converted to Docker Compose.
 * The templates were made for Unraid. That's why we translate Unraid paths (/mnt/user/...), the Unraid user
 * (99:100) and networks, and warn about what we can't take over.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { run, runStream, httpError, readText, dockerNvidia } = require('./system');
const docker = require('./docker');
const dockernet = require('./dockernet');
const registry = require('./registry');
const { toYaml } = require('./yaml');
const composeForm = require('./composeform');

const FEED_URL = process.env.STORE_FEED_URL || 'https://raw.githubusercontent.com/Squidly271/AppFeed/master/applicationFeed.json';
const DATA_DIR = process.env.DATA_DIR || '/var/lib/majaos';
const CACHE_FILE = path.join(DATA_DIR, 'appstore.json');
const paths = require('./paths');
const { listenPort, httpsPort } = require('./settings');
// App data and the base for Unraid shares: set in Settings → Storage (or automatically with a new pool).
const APPDATA_DIR = () => paths.shown('appdata');
const SHARES_DIR = () => paths.shown('shares');
// If the app data folder is missing, look again first (e.g. a folder that only exists since recently).
const ensureAppdata = () => (paths.exists('appdata') ? null : paths.detect().catch(() => {}));
const APPDATA_MISSING = () => `There is no folder for app data yet (${APPDATA_DIR()}). Create a pool in Storage first, or choose a folder in Settings → Storage.`;
const STACKS_DIR = path.resolve(process.env.STACKS_DIR || '/opt/stacks');
const APP_UID = String(process.env.APP_UID || '1000');
const APP_GID = String(process.env.APP_GID || '1000');
const MAX_AGE = 24 * 3600 * 1000;

const CATS = {
  AI: 'AI', Backup: 'Backup', Cloud: 'Cloud', Crypto: 'Crypto', Downloaders: 'Downloaders', GameServers: 'Game servers',
  HomeAutomation: 'Home automation', MediaApp: 'Media apps', MediaServer: 'Media servers', Network: 'Network',
  Productivity: 'Productivity', Security: 'Security', Tools: 'Tools', Other: 'Other',
};
const NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;
// Downloading an image: large images (Ollama with CUDA is several GB) take long on a slow line, so only a download
// that shows no progress for 10 minutes is stopped, and anything still going after 4 hours.
const PULL_LIMITS = { timeout: 4 * 3600000, idle: 10 * 60000 };
// Well-known home apps: shown at the top as "Recommended" (normalised template name).
const FEATURED = new Set(('jellyfin plex plexmediaserver immich nextcloud vaultwarden homeassistant homeassistantcontainer paperlessngx ' +
  'sonarr radarr prowlarr lidarr bazarr jellyseerr overseerr adguardhome pihole nginxproxymanager uptimekuma syncthing frigate ' +
  'mealie audiobookshelf homepage ollama openwebui tailscale duplicati qbittorrent photoprism navidrome gitea grafana mosquitto ' +
  'zigbee2mqtt nodered esphome wgeasy portainer kavita calibreweb freshrss stirlingpdf actualbudget dockge mariadb postgresql17').split(' '));
const normName = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

/* ---------------------------------------------------------------- catalogue */

// Descriptions contain BBCode like [br] and [b]. We leave [IP] and [PORT:80] alone.
// With `md` (the app's description) bold, headings, links and list items become Markdown, so the browser can show
// them with some structure; lines lose their indentation and the stray `#xD;` of XML line endings goes away.
function cleanText(s, md = false) {
  let x = String(s || '').replace(/\r/g, '').replace(/&?#xD;/gi, '')
    .replace(/\[br\s*\/?\]|\[\/br\]/gi, '\n');
  if (md) {
    x = x.replace(/\[h\d\]([^[\n]+)\[\/h\d\]/gi, '\n\n### $1\n\n')
      .replace(/\[b\]([^[\n]+?)\[\/b\]/gi, (m, v) => (v.trim() ? `**${v.trim()}**` : v))
      .replace(/\[i\]([^[\n]+?)\[\/i\]/gi, (m, v) => (v.trim() ? `*${v.trim()}*` : v))
      .replace(/\[url=(https?:\/\/[^\]\s]+)\]([^[\n]+?)\[\/url\]/gi, '[$2]($1)')
      .replace(/\[\*\]/g, '\n- ').replace(/\[\/?list(?:=[^\]]*)?\]/gi, '\n');
  }
  x = x.replace(/\[\/?(b|i|u|s|span|center|color|size|font|url|h\d)(?:[=\s][^\]]*)?\]/gi, '');
  if (md) x = x.split('\n').map((l) => l.trim()).join('\n');
  return x.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// The description as one plain line (tiles and search).
const plainText = (s) => String(s).replace(/\*\*|^#+\s*|^- /gm, '').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1').replace(/\s+/g, ' ').trim();

function normConfig(list) {
  return [].concat(list || []).map((c, i) => {
    const a = c['@attributes'] || {};
    const type = a.Type === 'Textarea' ? 'Variable' : a.Type;
    const def = a.Default == null ? '' : String(a.Default);
    const options = /\|/.test(def) && type === 'Variable' ? def.split('|') : null;
    const raw = c.value != null && String(c.value) !== '' ? String(c.value) : options ? options[0] : def;
    return {
      key: 'c' + i, type, name: String(a.Name || a.Target || '').trim(), target: String(a.Target || '').trim(), value: raw,
      mode: String(a.Mode || '').trim(), description: cleanText(a.Description).slice(0, 600),
      required: a.Required === 'true', mask: a.Mask === 'true', advanced: !/^always/.test(a.Display || 'always'), options,
    };
  }).filter((c) => ['Variable', 'Path', 'Port', 'Device', 'Label'].includes(c.type));
}

function topCategories(list) {
  const out = new Set();
  [].concat(list || []).forEach((c) => { const t = String(c).split(/[-:]/)[0]; out.add(CATS[t] ? t : 'Other'); });
  return out.size ? [...out] : ['Other'];
}

const imageBase = (img) => String(img).replace(/@.*$/, '').replace(/:[^/:]+$/, '').replace(/^(docker\.io\/|registry\.hub\.docker\.com\/)/, '').replace(/^library\//, '').toLowerCase();

function normalizeFeed(feed) {
  const apps = (feed.applist || []).filter((x) => !x.Plugin && !x.Deprecated && !x.Blacklist && x.Repository && x.Name && x.TemplatePath)
    .filter((x) => !([].concat(x.CategoryList || []).every((c) => /^Drivers/.test(c)) && x.CategoryList && x.CategoryList.length))
    .map((x) => {
      const overview = cleanText(x.Overview || x.Description, true);
      return {
        id: crypto.createHash('sha1').update(x.TemplatePath).digest('hex').slice(0, 12),
        name: String(x.Name).trim(), image: String(x.Repository).trim(), icon: /^https?:\/\//.test(x.Icon || '') ? x.Icon : null,
        overview, summary: plainText(overview).slice(0, 220),
        categories: topCategories(x.CategoryList), maintainer: String(x.Repo || x.Maintainer || x.Author || '').replace(/'s Repository$/i, '').trim(),
        downloads: Number(x.downloads) || 0, official: !!x.Official, beta: x.Beta === 'true' || x.Beta === true,
        project: x.Project || null, support: x.Support || null, requires: cleanText(x.Requires) || null,
        webui: x.WebUI || null, network: x.Network || 'bridge', privileged: x.Privileged === 'true',
        extraParams: String(x.ExtraParams || '').trim(), postArgs: String(x.PostArgs || '').trim(),
        templateUrl: x.TemplateURL || null, config: normConfig(x.Config),
      };
    });
  // Popularity: downloads are pulls per image. Count only one template per image (preferably the official one).
  const best = new Map();
  apps.forEach((a) => {
    const k = imageBase(a.image), cur = best.get(k);
    if (!cur || (a.official && !cur.official) || (a.official === cur.official && a.name.toLowerCase() === k.split('/').pop() && cur.name.toLowerCase() !== k.split('/').pop())) best.set(k, a);
  });
  apps.forEach((a) => {
    const leader = best.get(imageBase(a.image)) === a;
    const n = normName(a.name), img = normName(imageBase(a.image).split('/').pop());
    // Only count it if the name fits the image: otherwise "EasyPXE-Nginx" inherits all of nginx's pulls.
    a.popularity = leader && (n.startsWith(img) || img.startsWith(n)) ? a.downloads : 0;
    a.featured = leader && FEATURED.has(n);
  });
  return { updated: feed.last_updated_timestamp ? feed.last_updated_timestamp * 1000 : Date.now(), apps };
}

let cache = null; // { updated, fetched, format, apps, byId, error }
// Bump when normalizeFeed changes what it keeps, so a cached catalogue is fetched again (and still used if that fails).
const CACHE_FORMAT = 2;
function indexCache(c) { c.byId = new Map(c.apps.map((a) => [a.id, a])); return c; }

async function loadCatalog(force) {
  if (!cache) { try { cache = indexCache(JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'))); } catch { /* no cache yet */ } }
  if (cache && !force && cache.format === CACHE_FORMAT && Date.now() - cache.fetched < MAX_AGE) return cache;
  try {
    const res = await fetch(FEED_URL, { signal: AbortSignal.timeout(90000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const c = { ...normalizeFeed(await res.json()), fetched: Date.now(), format: CACHE_FORMAT };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CACHE_FILE + '.tmp', JSON.stringify(c));
    fs.renameSync(CACHE_FILE + '.tmp', CACHE_FILE);
    cache = indexCache(c);
    return cache;
  } catch (e) {
    if (cache) { cache.error = e.message; return cache; } // an old catalogue is better than nothing
    throw httpError('The app catalogue could not be loaded (' + e.message + '). Does the server have internet access?', 502);
  }
}

// The web port and the HTTPS port of MajaOS itself.
const ownPorts = () => [listenPort(), httpsPort()].filter(Boolean).map((port) => ({ port, type: 'TCP', app: 'MajaOS' }));

async function installedInfo() {
  try {
    const apps = await docker.listApps();
    return { names: new Set(apps.map((a) => a.name.toLowerCase())), images: new Set(apps.map((a) => imageBase(a.image))),
      storeIds: new Set(apps.map((a) => a.storeId).filter(Boolean)),
      // Published ports, the ports of apps on the host network (label majaos.listen) and MajaOS itself.
      ports: [...apps.flatMap((a) => [...a.ports.map((p) => ({ port: p.public, type: p.type, app: a.name })),
        ...(a.hostPorts || []).map((p) => ({ port: p, type: 'TCP', app: a.name }))]), ...ownPorts()] };
  } catch { return { names: new Set(), images: new Set(), storeIds: new Set(), ports: ownPorts() }; }
}

async function catalog(force) {
  const [c, inst] = await Promise.all([loadCatalog(force), installedInfo()]);
  const used = new Set(c.apps.flatMap((a) => a.categories));
  return {
    updated: c.updated, fetched: c.fetched, error: c.error || null, source: 'Unraid Community Apps', count: c.apps.length,
    categories: Object.entries(CATS).filter(([k]) => used.has(k)).map(([id, name]) => ({ id, name })),
    apps: c.apps.map((a) => ({
      id: a.id, name: a.name, image: a.image, icon: a.icon, summary: a.summary, categories: a.categories, maintainer: a.maintainer,
      popularity: a.popularity, featured: a.featured, official: a.official, beta: a.beta,
      installed: inst.storeIds.has(a.id) || inst.images.has(imageBase(a.image)),
    })),
  };
}

/* ---------------------------------------------------------------- icons for your own apps */

// Apps without the label majaos.icon: first the icon from the catalogue (same image),
// otherwise the open dashboard-icons collection by name. We check the latter once and remember it.
const ICON_CDN = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/';
const ICON_FILE = path.join(DATA_DIR, 'icons.json');
let iconIdx = null, iconIdxOf = null, checked = null;
const probing = new Set();

function catalogIcons() {
  if (!cache) { try { cache = indexCache(JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'))); } catch { return new Map(); } }
  if (iconIdxOf !== cache) {
    iconIdx = new Map();
    // The most popular template per image first, so its icon wins.
    cache.apps.filter((a) => a.icon).sort((a, b) => b.popularity - a.popularity)
      .forEach((a) => { const k = imageBase(a.image); if (!iconIdx.has(k)) iconIdx.set(k, a.icon); });
    iconIdxOf = cache;
  }
  return iconIdx;
}

async function probeIcon(key) {
  if (probing.has(key)) return;
  probing.add(key);
  try {
    const res = await fetch(ICON_CDN + key + '.png', { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    checked[key] = res.ok ? ICON_CDN + key + '.png' : null;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(ICON_FILE, JSON.stringify(checked));
  } catch { /* no internet: try again later */ } finally { probing.delete(key); }
}

function iconFor(image, name) {
  const fromCatalog = catalogIcons().get(imageBase(image));
  if (fromCatalog) return fromCatalog;
  if (!checked) { try { checked = JSON.parse(fs.readFileSync(ICON_FILE, 'utf8')); } catch { checked = {}; } }
  const keys = [...new Set([name, imageBase(image).split('/').pop()].map((s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean))];
  const hit = keys.find((k) => checked[k]);
  if (hit) return checked[hit];
  keys.filter((k) => !(k in checked)).forEach((k) => probeIcon(k)); // in the background; next time it's there
  return null;
}

/* ---------------------------------------------------------------- translating to this server */

const PATH_MAP = () => [['/mnt/user/appdata', APPDATA_DIR()], ['/mnt/cache/appdata', APPDATA_DIR()], ['/mnt/user', SHARES_DIR()], ['/mnt/cache', SHARES_DIR()]];
function mapHostPath(p) {
  const v = String(p || '').trim();
  for (const [from, to] of PATH_MAP()) if (v === from || v.startsWith(from + '/')) return to + v.slice(from.length);
  if (/^\/mnt\/(disk\d+|user0)(\/|$)/.test(v)) return v.replace(/^\/mnt\/(disk\d+|user0)/, SHARES_DIR());
  return v;
}
const UNRAID_ONLY = /^\/(usr\/local\/emhttp|boot|var\/local\/emhttp|usr\/local\/sbin)(\/|$)/;

const { hostTimezone } = require('./datetime');

function slugify(name) { return String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 63) || 'app'; }

// Fill in the fields for this server: paths, user, time zone.
// An empty appdata path (like /config with linuxserver) is filled in by Community Apps on Unraid itself; we do the same.
// Such fields get auto: true, so the form updates them when you change the name.
function prepareFields(config, slug = 'app', tz = hostTimezone()) {
  return config.map((c) => {
    let value = c.value, auto = false;
    if (c.type === 'Path') value = mapHostPath(value);
    if (c.type === 'Path' && !value && (/^\/config$/i.test(c.target) || /\b(app ?data|config)\b/i.test(c.name))) {
      value = path.join(APPDATA_DIR(), slug); auto = true;
    }
    if (c.type === 'Variable') {
      if (c.target === 'PUID' && value === '99') value = APP_UID;
      if (c.target === 'PGID' && value === '100') value = APP_GID;
      if (c.target === 'TZ') value = tz;
    }
    if (c.type === 'Device' && /^\/dev\/?$/.test(value)) value = '';
    return { ...c, value, auto };
  });
}

// Shell-like splitting with quotes, without ever using a shell.
function shellSplit(s) {
  const out = []; let cur = '', quote = null, any = false;
  for (const ch of String(s || '')) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; any = true; continue; }
    if (/\s/.test(ch)) { if (cur || any) out.push(cur); cur = ''; any = false; continue; }
    cur += ch;
  }
  if (cur || any) out.push(cur);
  return out;
}

function parseExtraParams(str) {
  const t = shellSplit(str);
  const o = { capAdd: [], capDrop: [], devices: [], env: {}, hosts: [], sysctls: [], securityOpt: [], tmpfs: [], labels: {}, ulimits: [], groupAdd: [], dns: [], dnsSearch: [], unknown: [] };
  for (let i = 0; i < t.length; i++) {
    const tok = t[i];
    const eq = tok.startsWith('--') ? tok.indexOf('=') : -1;
    const flag = eq > 0 ? tok.slice(0, eq) : tok;
    const inline = eq > 0 ? tok.slice(eq + 1) : undefined;
    const take = () => (inline !== undefined ? inline : t[++i] || '');
    const kv = (s) => { const j = s.indexOf('='); return j > 0 ? [s.slice(0, j), s.slice(j + 1)] : [s, '']; };
    switch (flag) {
      case '--restart': o.restart = take(); break;
      case '--shm-size': o.shm = take(); break;
      case '--runtime': if (take() === 'nvidia') o.gpu = true; break;
      case '--gpus': take(); o.gpu = true; break;
      case '--cap-add': o.capAdd.push(take()); break;
      case '--cap-drop': o.capDrop.push(take()); break;
      case '--init': o.init = true; break;
      case '--privileged': o.privileged = true; break;
      case '-u': case '--user': o.user = take(); break;
      case '--device': o.devices.push(take()); break;
      case '-e': case '--env': { const [k, v] = kv(take()); if (k) o.env[k] = v; break; }
      case '-l': case '--label': { const [k, v] = kv(take()); if (k) o.labels[k] = v; break; }
      case '--add-host': o.hosts.push(take()); break;
      case '--sysctl': o.sysctls.push(take()); break;
      case '--security-opt': o.securityOpt.push(take()); break;
      case '--tmpfs': o.tmpfs.push(take()); break;
      case '--ulimit': o.ulimits.push(take()); break;
      case '-h': case '--hostname': o.hostname = take(); break;
      case '-m': case '--memory': o.memLimit = take(); break;
      case '--cpus': o.cpus = take(); break;
      case '--pid': o.pid = take(); break;
      case '--ipc': o.ipc = take(); break;
      case '--network': case '--net': o.network = take(); break;
      case '--entrypoint': o.entrypoint = take(); break;
      case '--stop-timeout': o.stopTimeout = take(); break;
      case '--stop-signal': o.stopSignal = take(); break;
      case '--cgroupns': o.cgroup = take(); break;
      case '--group-add': o.groupAdd.push(take()); break;
      case '--dns': o.dns.push(take()); break;
      case '--dns-search': o.dnsSearch.push(take()); break;
      case '--mac-address': o.mac = take(); break;
      case '-w': case '--workdir': o.workdir = take(); break;
      case '--read-only': o.readOnly = true; break;
      case '--memory-swap': o.memSwap = take(); break;
      case '--pids-limit': o.pidsLimit = take(); break;
      case '--log-opt': case '--log-driver': case '--name': take(); break; // Docker default or already handled
      default: o.unknown.push(tok);
    }
  }
  return o;
}

// --ulimit nofile=1024:4096 → { nofile: { soft: 1024, hard: 4096 } }, --ulimit nproc=65535 → { nproc: 65535 }.
function parseUlimits(list) {
  const ok = {}, bad = [];
  for (const u of list) {
    const m = String(u).match(/^([a-z]+)=(-?\d+)(?::(-?\d+))?$/);
    if (!m) { bad.push(u); continue; }
    ok[m[1]] = m[3] != null ? { soft: Number(m[2]), hard: Number(m[3]) } : Number(m[2]);
  }
  return { ok, bad };
}

const isPort = (v) => /^\d+$/.test(String(v)) && Number(v) >= 1 && Number(v) <= 65535;
const appdataRoot = (p) => { const r = path.resolve(p), a = APPDATA_DIR(); return r.startsWith(a + path.sep) ? path.join(a, r.slice(a.length + 1).split(path.sep)[0]) : null; };

// Build the compose file. Also returns the warnings and the folders with app data.
// The network from the template: host, none, bridge or the name of a custom network (e.g. br0 in Unraid).
function templateNetwork(app) {
  const n = String(parseExtraParams(app.extraParams).network || app.network || 'bridge');
  return /^(undefined|bridge|)$/i.test(n) ? 'bridge' : /^(host|none)$/i.test(n) ? n.toLowerCase() : n;
}

// network: what the user chose (see dockernet.resolveNetwork). Without a choice: what the template says, or the default network.
// defaults: the template's own values per field key. With the host network a port that still has its template value isn't a change
// (the host port in a template often differs from the app's own port, but the app listens on its own anyway).
// Apps that use an NVIDIA card when the server has one: Ollama, and templates made for it (NVIDIA_VISIBLE_DEVICES, e.g. Jellyfin, Plex).
const GPU_IMAGES = /^ollama\/ollama$/;
function wantsGpu(app, fields) {
  return GPU_IMAGES.test(imageBase(app.image)) || (fields || []).some((f) => f.type === 'Variable' && f.target === 'NVIDIA_VISIBLE_DEVICES');
}
// nvidia: Docker can use the NVIDIA card (true), not (false), or unknown (undefined: only what the template asks).
function buildCompose(app, slug, fields, { tz = hostTimezone(), network = null, extraPorts = [], defaults = null, nvidia } = {}) {
  const warnings = [];
  const extra = parseExtraParams(app.extraParams);
  const tpl = templateNetwork(app);
  const chosen = network || { mode: tpl === 'host' || tpl === 'none' ? tpl : 'bridge', name: null, ownIp: false };
  const host = chosen.mode === 'host', none = chosen.mode === 'none', ownIp = chosen.mode === 'custom' && chosen.ownIp;
  if (!network && !['bridge', 'host', 'none'].includes(tpl)) warnings.push(`The template uses the network "${tpl}". Choose a network below, or create it in Settings → Docker networks.`);
  const svc = { image: app.image, container_name: slug, restart: extra.restart || 'unless-stopped' };
  if (host) svc.network_mode = 'host';
  if (none) svc.network_mode = 'none';
  if (chosen.mode === 'custom') svc.networks = { [chosen.name]: chosen.ip ? { ipv4_address: chosen.ip } : null };
  if (app.privileged || extra.privileged) svc.privileged = true;

  // Host network or an own address: Docker can't remap ports, the app listens on its own. A port you changed goes to the
  // app's own port setting in the template (a variable with "port" in its name and the same value, like WEBUI_PORT=8080),
  // and the WebUI follows it. Without such a setting the app keeps its port (with a warning).
  let webuiTpl = app.webui;
  const listens = []; // the ports the app listens on (host network): { port, proto }
  if (host || none || ownIp) {
    fields = fields.map((f) => ({ ...f }));
    for (const p of fields.filter((f) => f.type === 'Port' && f.target)) {
      const want = String(p.value == null ? '' : p.value).trim(), own = p.target.replace(/\/(tcp|udp)$/i, '');
      const proto = /udp/i.test(p.mode) && !/tcp/i.test(p.mode) ? 'udp' : 'tcp';
      let port = own;
      const untouched = defaults && String(defaults.get(p.key) == null ? '' : defaults.get(p.key)).trim() === want;
      if (want && want !== own && !untouched) {
        const setting = fields.find((f) => f.type === 'Variable' && /port/i.test(`${f.target} ${f.name}`) && String(f.value).trim() === own);
        if (setting) { setting.value = want; port = want; if (webuiTpl) webuiTpl = webuiTpl.split(`[PORT:${own}]`).join(`[PORT:${want}]`); }
        else warnings.push(`The app keeps listening on its own port ${own}: with this network Docker can't change it, and the template has no setting for the port.`);
      }
      listens.push({ port: Number(port), proto });
    }
    // A template without a WebUI address: take the port of the web interface, like the default network would show.
    if (host && !webuiTpl) {
      const tcp = listens.filter((l) => l.proto === 'tcp' && l.port);
      const web = tcp.find((l) => WEB_PORTS.includes(l.port)) || (tcp.length === 1 ? tcp[0] : null);
      if (web) webuiTpl = `http://[IP]:[PORT:${web.port}]/`;
    }
  }
  const hostPorts = host ? listens.filter((l) => l.proto === 'tcp' && l.port) : [];

  const ports = [], volumes = [], devices = [], environment = {}, labels = {}, data = new Set(), binds = new Set();
  for (const f of fields) {
    const v = String(f.value == null ? '' : f.value).trim();
    if (f.type === 'Port') {
      if (!v || host || none || ownIp || !f.target) continue; // with its own address the app is reachable directly
      const proto = /udp/i.test(f.mode) && !/tcp/i.test(f.mode) ? 'udp' : 'tcp';
      ports.push(`${v}:${f.target.replace(/\/(tcp|udp)$/i, '')}/${proto}`);
      if (/tcp/i.test(f.mode) && /udp/i.test(f.mode)) ports.push(`${v}:${f.target}/udp`);
    } else if (f.type === 'Path') {
      if (!v || !f.target) continue;
      if (UNRAID_ONLY.test(v)) { warnings.push(`The Unraid folder ${v} does not exist here and was left out.`); continue; }
      const ro = /^ro\b|^r$/.test(f.mode);
      if (/slave|shared/.test(f.mode)) warnings.push(ro ? `The mount ${v} uses "${f.mode}". MajaOS mounts it normally, as read-only.` : `The mount ${v} uses "${f.mode}". MajaOS mounts it normally.`);
      volumes.push(`${v}:${f.target}${ro ? ':ro' : ''}`);
      binds.add(v);
      const root = appdataRoot(v); if (root) data.add(root);
    } else if (f.type === 'Device') {
      if (!v || /^\/dev\/?$/.test(v)) continue;
      devices.push(`${v}:${f.target || v}`);
    } else if (f.type === 'Variable') {
      if (!f.target || (v === '' && !f.required)) continue;
      environment[f.target] = v;
    } else if (f.type === 'Label') {
      if (f.target) labels[f.target] = v;
    }
  }
  // Ports you added yourself (not in the template).
  if (!host && !none && !ownIp) extraPorts.forEach((p) => ports.push(`${p.host}:${p.container}/${p.protocol}`));
  if (!('TZ' in environment)) environment.TZ = tz;
  Object.assign(environment, extra.env);
  if (extra.user) svc.user = extra.user.replace(/^99:100$/, `${APP_UID}:${APP_GID}`);
  if (ports.length) svc.ports = ports;
  if (volumes.length) svc.volumes = volumes;
  devices.push(...extra.devices.map((d) => (d.includes(':') ? d : `${d}:${d}`)));
  if (devices.length) svc.devices = devices;
  svc.environment = environment;
  if (extra.shm) svc.shm_size = extra.shm;
  if (extra.init) svc.init = true;
  if (extra.capAdd.length) svc.cap_add = extra.capAdd;
  if (extra.capDrop.length) svc.cap_drop = extra.capDrop;
  if (extra.hosts.length) svc.extra_hosts = extra.hosts;
  if (extra.sysctls.length) svc.sysctls = extra.sysctls;
  if (extra.securityOpt.length) svc.security_opt = extra.securityOpt;
  if (extra.tmpfs.length) svc.tmpfs = extra.tmpfs;
  if (extra.hostname && !host) svc.hostname = extra.hostname;
  if (extra.memLimit) svc.mem_limit = extra.memLimit;
  if (extra.cpus) svc.cpus = Number(extra.cpus) || extra.cpus;
  if (extra.pid) svc.pid = extra.pid;
  if (extra.ipc) svc.ipc = extra.ipc;
  if (extra.entrypoint) svc.entrypoint = extra.entrypoint;
  if (extra.stopTimeout) svc.stop_grace_period = extra.stopTimeout + 's';
  if (extra.stopSignal) svc.stop_signal = extra.stopSignal;
  if (extra.cgroup) svc.cgroup = extra.cgroup;
  if (extra.groupAdd.length) svc.group_add = extra.groupAdd;
  if (extra.dns.length) svc.dns = extra.dns;
  if (extra.dnsSearch.length) svc.dns_search = extra.dnsSearch;
  if (extra.mac && !host) svc.mac_address = extra.mac;
  if (extra.workdir) svc.working_dir = extra.workdir;
  if (extra.readOnly) svc.read_only = true;
  if (extra.memSwap) svc.memswap_limit = extra.memSwap;
  if (extra.pidsLimit && /^-?\d+$/.test(extra.pidsLimit)) svc.pids_limit = Number(extra.pidsLimit);
  if (extra.ulimits.length) {
    const lim = parseUlimits(extra.ulimits);
    if (Object.keys(lim.ok).length) svc.ulimits = lim.ok;
    if (lim.bad.length) warnings.push('The ulimit settings (' + lim.bad.join(', ') + ') were not taken over.');
  }
  if (nvidia === false && extra.gpu) {
    warnings.push('This app wants an NVIDIA GPU, but its driver is not installed. It runs without the GPU. Install the driver in Settings → Hardware.');
  } else if (extra.gpu || (nvidia && wantsGpu(app, fields))) {
    svc.deploy = { resources: { reservations: { devices: [{ driver: 'nvidia', count: 'all', capabilities: ['gpu'] }] } } };
    warnings.push('This app uses the NVIDIA GPU.');
  }
  if (extra.unknown.length) warnings.push('MajaOS does not take over these extra Docker options: ' + (extra.unknown.join(' ')));
  const cmd = shellSplit(app.postArgs);
  if (cmd.length) svc.command = cmd;
  Object.assign(labels, extra.labels, {
    ...(app.id ? { 'majaos.store': app.id } : {}), // not for an app taken over from Unraid without a match in the catalogue
    'majaos.data': [...data].join(','),
  });
  if (app.icon) labels['majaos.icon'] = app.icon;
  // [Config:NAME] in the template's address: the field's value (a port field on the default network: its mapped port).
  if (webuiTpl && /\[Config:/i.test(webuiTpl)) {
    webuiTpl = docker.resolveConfigRefs(webuiTpl, (n) => {
      const f = fields.find((x) => [x.name, x.target, x.key].some((k) => k && String(k).toLowerCase() === n.toLowerCase()));
      if (!f) return null;
      return f.type === 'Port' && !host && !ownIp ? `[PORT:${String(f.target).replace(/\/(tcp|udp)$/i, '')}]` : f.value;
    });
  }
  if (webuiTpl) labels['majaos.webui'] = webuiTpl;
  if (hostPorts.length) labels['majaos.listen'] = hostPorts.map((l) => l.port).join(','); // so the next install can see the port is taken
  svc.labels = labels;

  if (svc.privileged) warnings.push('This app runs privileged: it gets almost full access to your server.');
  if (volumes.some((v) => v.startsWith('/var/run/docker.sock:'))) warnings.push('This app gets access to Docker and can therefore manage all your containers.');
  if (ownIp) warnings.push('This app gets its own address in your home network. The ports are then the app\'s own; the server itself cannot reach the app at this address.');

  const header = `# Created by MajaOS from the Community Apps template "${app.name}"` +
    (app.maintainer ? ` by ${app.maintainer}` : '') + (app.templateUrl ? `\n# Source: ${app.templateUrl}` : '') + '\n';
  const project = { name: slug, services: { [slug]: svc } };
  if (chosen.mode === 'custom') project.networks = { [chosen.name]: { external: true } };
  const text = header + toYaml(project) + '\n';
  return { text, warnings, data: [...data], binds: [...binds], hostPorts, webui: webuiTpl || '' };
}

// Ports an app on the host network wants that another app (or MajaOS itself) already uses.
function hostClashes(hostPorts, inst) {
  const out = [];
  for (const p of hostPorts || []) {
    const c = inst.ports.find((x) => String(x.port) === String(p.port) && x.type === 'TCP');
    if (c && !out.some((o) => o.port === p.port)) out.push({ port: p.port, app: c.app });
  }
  return out;
}
const CLASH = (c) => `Port ${c.port} is already used by ${c.app}. Change the port under Customize, or choose another network.`;

/* ---------------------------------------------------------------- details, install, remove */

async function getApp(id) {
  const c = await loadCatalog();
  const app = c.byId.get(id);
  if (!app) throw httpError('This app is not (or no longer) in the catalogue. Refresh the app store.', 404);
  return app;
}

// Folders to choose from for an app's data: the mount points of your datasets.
const folderList = () => paths.datasets().then((l) => l.map((d) => d.mountpoint).sort(), () => []);
// Suggestions for a folder field while typing: the folders in `dir` (also ones another app made deeper down), as the
// path the user typed (not the real path). Without a folder, or one that isn't on a pool: the datasets.
async function folderSuggestions(dir) {
  const d = String(dir || '').replace(/\/+$/, '');
  if (!d || !path.isAbsolute(d)) return { path: null, dirs: await folderList() };
  try {
    const r = await require('./vmmedia').browse(d);
    return { path: d, dirs: r.dirs.map((n) => d + '/' + n) };
  } catch { return { path: d, dirs: [] }; } // not there (yet), or not on a pool
}

async function details(id) {
  await ensureAppdata();
  const [app, inst] = await Promise.all([getApp(id), installedInfo()]);
  let name = slugify(app.name);
  for (let n = 2; inst.names.has(name) || fs.existsSync(path.join(STACKS_DIR, name)); n++) name = slugify(app.name) + '-' + n;
  const fields = prepareFields(app.config, name);
  // Custom Docker networks to choose from. If the template's network exists (e.g. br0), it is already selected.
  const networks = await dockernet.listNetworks().then((r) => r.networks.filter((n) => !n.builtin)
    .map((n) => ({ name: n.name, driver: n.driver, subnet: n.subnet, gateway: n.gateway, ipRange: n.ipRange, parent: n.parent })), () => []);
  const tpl = templateNetwork(app);
  // Simple by default: every app uses the server's own network, whatever the template says. Change it under Customize.
  // Only when one of its ports is already taken (MajaOS itself listens on port 80), the app starts on the default network instead:
  // there Docker publishes it on the port from the template, so the WebUI works without a question.
  const clash = hostClashes(buildCompose(app, name, fields, { network: { mode: 'host' } }).hostPorts, inst).length > 0;
  const networkDefault = clash ? 'bridge' : 'host';
  const { warnings } = buildCompose(app, name, fields, { network: { mode: networkDefault }, nvidia: dockerNvidia() });
  const { config, ...rest } = app;
  return {
    ...rest, fields, warnings, networks, networkDefault, templateNetwork: tpl, suggestedName: name, appdataDir: APPDATA_DIR(), sharesDir: SHARES_DIR(), stacksDir: STACKS_DIR,
    installed: inst.storeIds.has(app.id) || inst.images.has(imageBase(app.image)),
    appdataMissing: !paths.exists('appdata'), folders: await folderList(),
  };
}

const jobs = new Map(); // id → { lines, done, ok, error, name, webui, started }
// Output of `docker compose --progress plain`: each layer, container or network gets one line that is updated
// in place, the way `docker pull` shows it in a terminal. The download progress follows from the layers.
const LAYER_LINE = /^([0-9a-f]{12})\s+(Pulling fs layer|Waiting|Downloading|Verifying Checksum|Download complete|Extracting|Pull complete|Already exists)\b\s*(.*)$/;
const OBJECT_LINE = /^((?:Container|Network|Volume)\s+\S+)\s+\S/;
const SERVICE_LINE = /^(\S+)\s+(?:Pulling|Pulled|Skipped|Interrupted|Error)\b/;
const UNIT = { B: 1, kB: 1e3, KB: 1e3, MB: 1e6, GB: 1e9 };
function layerState(status, rest) {
  const m = rest.match(/([\d.]+)\s*([kKMG]?B)\s*\/\s*([\d.]+)\s*([kKMG]?B)/);
  const cur = m ? Number(m[1]) * UNIT[m[2]] : 0, total = m ? Number(m[3]) * UNIT[m[4]] : 0;
  const part = total ? Math.min(1, cur / total) : 0;
  if (status === 'Downloading') return { done: 0.75 * part, cur, total };
  if (status === 'Verifying Checksum' || status === 'Download complete') return { done: 0.75 };
  if (status === 'Extracting') return { done: 0.75 + 0.25 * part, total };
  if (status === 'Pull complete' || status === 'Already exists') return { done: 1 };
  return { done: 0 };
}
function jobLog(job, raw) {
  const line = String(raw).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
  if (!line) return;
  let key = null, m;
  if ((m = line.match(LAYER_LINE))) {
    key = m[1];
    const prev = job.layers[key] || {}, st = layerState(m[2], m[3]);
    job.layers[key] = { ...st, total: st.total || prev.total || 0, cur: st.cur != null ? st.cur : (st.done >= 0.75 ? prev.total || 0 : 0) };
  } else if ((m = line.match(OBJECT_LINE)) || (m = line.match(SERVICE_LINE))) key = m[1];
  if (key && job.keys.has(key)) { job.lines[job.keys.get(key)] = line; return; }
  job.lines.push(line);
  if (key) job.keys.set(key, job.lines.length - 1);
  if (job.lines.length > 400) {
    const n = job.lines.length - 400; job.lines.splice(0, n);
    for (const [k, i] of job.keys) if (i < n) job.keys.delete(k); else job.keys.set(k, i - n);
  }
}
// Progress in percent: downloading 3–85 %, starting 85–99 %.
function jobProgress(job) {
  const layers = Object.values(job.layers);
  const done = layers.filter((l) => l.done >= 1).length;
  const size = layers.reduce((a, l) => a + (l.total || 0), 0), downloaded = layers.reduce((a, l) => a + Math.min(l.cur || 0, l.total || 0), 0);
  let percent = job.done ? 100 : job.phase === 'start' ? 90 : 3;
  if (job.phase === 'pull' && layers.length) percent = 3 + Math.round(82 * layers.reduce((a, l) => a + l.done, 0) / layers.length);
  return { phase: job.done ? 'done' : job.phase, percent, layers: layers.length, layersDone: done, downloaded, size };
}

// The checks and the compose file of an app store app, as installing would write it (also for the draft).
async function storeCompose(id, body) {
  await ensureAppdata();
  const app = await getApp(id);
  const name = String(body.name || '').trim();
  if (!NAME.test(name)) throw httpError('Choose a name with lowercase letters, digits, - or _ (at most 63 characters).', 400);
  if (!paths.exists('appdata')) throw httpError(APPDATA_MISSING(), 503);
  const inst = await installedInfo();
  const dir = path.join(STACKS_DIR, name);
  if (inst.names.has(name) || fs.existsSync(dir)) throw httpError('An app named ' + name + ' already exists. Choose another name.', 409);

  const values = body.values || {};
  // Fields of the template the user removed (× in the form): left out of the compose file. Required fields stay.
  const removed = new Set(Array.isArray(body.removed) ? body.removed.map(String) : []);
  const fields = prepareFields(app.config, name).filter((f) => f.required || !removed.has(f.key))
    .map((f) => (f.key in values ? { ...f, value: String(values[f.key] == null ? '' : values[f.key]) } : f));
  // A fixed address on the default network puts the app in the shared maja network.
  const network = await dockernet.networkFor(body.network || 'host', body.ip);
  const host = network.mode === 'host' || network.mode === 'none' || network.ownIp; // no ports on the server
  const seen = new Set();
  for (const f of fields) {
    const v = f.value.trim();
    if (/[\n\r\0]/.test(f.value) && f.type !== 'Variable') throw httpError(`${f.name} may not contain a line break.`, 400);
    if (f.required && !v && f.type !== 'Device') throw httpError(`Fill in ${f.name}.`, 400);
    if (f.type === 'Path' && v && !path.isAbsolute(v)) throw httpError(`${f.name} must be a full path, e.g. ${APPDATA_DIR()}/${name}.`, 400);
    if (f.type === 'Port' && v && !host) {
      if (!isPort(v)) throw httpError(`${f.name}: choose a port between 1 and 65535.`, 400);
      const proto = /udp/i.test(f.mode) && !/tcp/i.test(f.mode) ? 'UDP' : 'TCP';
      const k = v + '/' + proto;
      if (seen.has(k)) throw httpError(`Port ${v} appears twice in the form.`, 400);
      seen.add(k);
      const clash = inst.ports.find((p) => String(p.port) === v && p.type === proto);
      if (clash) throw httpError(`Port ${v} is already used by ${clash.app}. Choose another port.`, 409);
    }
  }
  // Extra ports from the form (+ Port).
  const extraPorts = (Array.isArray(body.extraPorts) ? body.extraPorts : []).slice(0, 20).map((p) => {
    const h = String(p.host || '').trim(), c = String(p.container || '').trim(), protocol = p.protocol === 'udp' ? 'udp' : 'tcp';
    if (!isPort(h) || !isPort(c)) throw httpError('Enter two ports between 1 and 65535 for each extra port.', 400);
    return { host: h, container: c, protocol };
  }).filter(Boolean);
  if (extraPorts.length && host) throw httpError('With the host network the app listens on its own ports. Choose the default network (bridge) to add ports.', 400);
  for (const p of extraPorts) {
    const k = p.host + '/' + p.protocol.toUpperCase();
    if (seen.has(k)) throw httpError(`Port ${p.host} appears twice in the form.`, 400);
    seen.add(k);
    const clash = inst.ports.find((x) => String(x.port) === p.host && x.type === p.protocol.toUpperCase());
    if (clash) throw httpError(`Port ${p.host} is already used by ${clash.app}. Choose another port.`, 409);
  }
  const defaults = new Map(prepareFields(app.config, name).map((f) => [f.key, f.value]));
  const compose = buildCompose(app, name, fields, { network, extraPorts, defaults, nvidia: dockerNvidia() });
  // On the host network the app can't move to another port: if it is taken, say so now instead of a WebUI that doesn't work.
  const clash = network.mode === 'host' ? hostClashes(compose.hostPorts, inst)[0] : null;
  if (clash) throw httpError(CLASH(clash), 409);
  return { app, name, dir, compose };
}

// Folders an app mounts that don't exist yet: made beforehand and given to the app user, also outside the app data
// (e.g. /tank/media/movies), because Docker would make them as root and an app running as PUID 1000 couldn't write in them.
// Only inside the app data, the stacks folder or a pool's datasets; never elsewhere (/etc, /dev …). One level at a
// time: a folder we just made is ours, so lchown on it is safe; an existing folder keeps its owner.
function bindFolderPlan(sources, roots, { exists = fs.existsSync, real = fs.realpathSync } = {}) {
  const inside = (p, r) => p === r || p.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
  const plan = [];
  for (const raw of new Set(sources)) {
    const src = String(raw || '');
    if (!path.isAbsolute(src) || src.split('/').includes('..')) continue;
    const target = path.resolve(src);
    if (exists(target)) continue;
    const root = roots.filter((r) => r && inside(target, r) && target !== r).sort((a, b) => b.length - a.length)[0];
    if (!root || !exists(root)) continue;
    // The deepest folder that exists must (also through symlinks) still be inside that root.
    let base = path.dirname(target);
    while (!exists(base)) base = path.dirname(base);
    let realBase; try { realBase = real(base); } catch { continue; }
    let realRoot; try { realRoot = real(root); } catch { continue; }
    if (!inside(realBase, realRoot)) continue;
    const rest = path.relative(base, target).split(path.sep).filter(Boolean);
    plan.push({ base, rest });
  }
  return plan;
}
async function makeBindFolders(sources) {
  const roots = [APPDATA_DIR(), STACKS_DIR, ...(await paths.datasets().catch(() => [])).map((d) => d.mountpoint)].filter(Boolean).map((r) => path.resolve(r));
  for (const { base, rest } of bindFolderPlan(sources, roots)) {
    let at = base;
    for (const part of rest) {
      at = path.join(at, part);
      try { fs.mkdirSync(at, { mode: 0o775 }); } catch (e) { if (e.code === 'EEXIST' && fs.lstatSync(at).isDirectory()) continue; break; }
      try { fs.lchownSync(at, Number(APP_UID), Number(APP_GID)); } catch { /* not root */ }
    }
  }
}

async function install(id, body) {
  const { app, name, dir, compose } = await storeCompose(id, body);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'compose.yaml');
  fs.writeFileSync(file, compose.text);
  // Create the app's folders beforehand with the right owner (otherwise Docker creates them as root).
  await makeBindFolders([...compose.data, ...(compose.binds || [])]);

  return { job: startJob(name, file, dir, app.image, compose.webui || app.webui), name, file, warnings: compose.warnings };
}

// Why docker compose stopped, from its own output: "exit code 1" says nothing. A port that is taken gets a plain
// message with the app that has it; otherwise Docker's own error line. fallback: the message of the exit code.
async function composeFailure(lines, fallback, taken = null) {
  const text = (lines || []).slice(-60).join('\n');
  if (/port is already allocated|address already in use/i.test(text)) {
    const m = text.match(/(?:Bind for|host port for)\s+\S*?:(\d+)(?!\d)/i) || text.match(/:(\d+): bind: address already in use/i);
    if (m) {
      const list = taken || [...(await installedInfo()).ports, ...listeningPorts()];
      const who = list.find((p) => String(p.port) === m[1] && p.app !== 'another program on this server');
      return who ? `Port ${m[1]} is already used by ${who.app}. Choose another port.` : `Port ${m[1]} is already in use on this server. Choose another port.`;
    }
  }
  const err = [...(lines || [])].reverse().find((l) => /error|failed|denied|not found|no such|invalid/i.test(l) && !/^Failed: /.test(l));
  return err ? err.replace(/^.*?Error response from daemon:\s*/i, '').replace(/^Error:?\s*/i, '').slice(0, 300) : fallback;
}

// Ports programs on this server listen on, also outside Docker (SSH, Samba, MajaOS…), from /proc/net. TCP: listening
// sockets (state 0A); UDP: bound sockets (state 07). read: for tests.
function listeningPorts(read = readText) {
  const out = [];
  for (const [file, type, state] of [['tcp', 'TCP', '0A'], ['tcp6', 'TCP', '0A'], ['udp', 'UDP', '07'], ['udp6', 'UDP', '07']]) {
    for (const line of read('/proc/net/' + file).split('\n').slice(1)) {
      const c = line.trim().split(/\s+/);
      if (c.length < 4 || c[3] !== state) continue;
      const port = parseInt(String(c[1]).split(':').pop(), 16);
      if (port) out.push({ port, type, app: 'another program on this server' });
    }
  }
  return out;
}

// The host ports of an app's port fields that are already taken here, moved to the first free ones (a range moves as a
// whole, a field for TCP and UDP checks both). Only for the default network: on host or an own address the app keeps its
// own ports. fields: prepareFields(); taken: [{port, type, app}] (the first name for a port wins).
// → {fields, moved [{key, name, from, to, protocol, app}]}
function movePorts(fields, taken, chosen = {}) {
  const used = new Map();
  for (const p of taken || []) { const k = p.port + '/' + p.type; if (!used.has(k)) used.set(k, p.app); }
  const moved = [], clash = [];
  const parse = (v) => { const m = String(v == null ? '' : v).trim().match(/^(\d+)(?:-(\d+))?$/); return m ? { text: m[0], from: Number(m[1]), len: Number(m[2] || m[1]) - Number(m[1]) } : null; };
  const protosOf = (f) => [/tcp/i.test(f.mode) || !/udp/i.test(f.mode) ? 'TCP' : null, /udp/i.test(f.mode) ? 'UDP' : null].filter(Boolean);
  const busy = (a, len, protos) => { for (let p = a; p <= a + len; p++) for (const pr of protos) if (used.has(p + '/' + pr)) return used.get(p + '/' + pr); return null; };
  const take = (a, len, protos) => { for (let p = a; p <= a + len; p++) for (const pr of protos) used.set(p + '/' + pr, 'this app'); };
  const out = (fields || []).slice();
  // First the ports the user chose: they must be free, and the ports picked by themselves go around them.
  out.forEach((f, i) => {
    if (f.type !== 'Port' || !Object.prototype.hasOwnProperty.call(chosen || {}, f.key)) return;
    const was = parse(f.value), want = parse(chosen[f.key]), protos = protosOf(f);
    if (!was || !want || want.len < 0 || want.from < 1 || want.from + want.len > 65535 || want.len !== was.len) {
      clash.push({ key: f.key, name: f.name, port: String(chosen[f.key]), app: null });
      return;
    }
    const who = busy(want.from, want.len, protos);
    if (who) { clash.push({ key: f.key, name: f.name, port: want.text, app: who }); return; }
    const before = busy(was.from, was.len, protos);
    take(want.from, want.len, protos);
    out[i] = { ...f, value: want.text, chosen: true };
    if (want.text !== was.text) moved.push({ key: f.key, name: f.name, from: was.text, to: want.text, protocol: protos.join('/').toLowerCase(), app: before, chosen: true });
  });
  out.forEach((f, i) => {
    if (f.type !== 'Port' || f.chosen) return;
    const m = parse(f.value);
    if (!m || m.len < 0) return;
    const protos = protosOf(f), len = m.len;
    const who = busy(m.from, len, protos);
    let start = m.from;
    if (who) { start = m.from + 1; while (start + len <= 65535 && busy(start, len, protos)) start++; if (start + len > 65535) return; }
    take(start, len, protos);
    if (!who) return;
    const value = len ? `${start}-${start + len}` : String(start);
    moved.push({ key: f.key, name: f.name, from: m.text, to: value, protocol: protos.join('/').toLowerCase(), app: who });
    out[i] = { ...f, value };
  });
  return { fields: out.map((f) => { if (!f.chosen) return f; const { chosen: _c, ...rest } = f; return rest; }), moved, clash };
}

// Install job: pull the image and start it with docker compose. If it fails, we clean up the compose folder.
function startJob(name, file, dir, image, webui) {
  const job = { id: crypto.randomBytes(6).toString('hex'), lines: [], keys: new Map(), layers: {}, phase: 'pull', done: false, ok: false, error: null, name, webui, started: Date.now() };
  jobs.set(job.id, job);
  for (const [k, j] of jobs) if (Date.now() - j.started > 3600000) jobs.delete(k);
  const base = ['compose', '--ansi', 'never', '--progress', 'plain', '-p', name, '-f', file];
  (async () => {
    try {
      jobLog(job, 'Compose file written: ' + file);
      jobLog(job, 'Downloading image: ' + image);
      await runStream('docker', [...base, 'pull'], (l) => jobLog(job, l), PULL_LIMITS);
      job.phase = 'start';
      jobLog(job, 'Starting the app…');
      await runStream('docker', [...base, 'up', '-d'], (l) => jobLog(job, l), { timeout: 5 * 60000 });
      job.ok = true;
    } catch (e) {
      job.error = await composeFailure(job.lines, e.message);
      jobLog(job, 'Failed: ' + job.error);
      // Clean up, so you can try again with the same name. The (empty) app data stays.
      await run('docker', ['compose', '-p', name, '-f', file, 'down'], { timeout: 120000 }).catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    } finally { job.done = true; job.ended = Date.now(); }
  })();
  return job.id;
}

/* ---------------------------------------------------------------- own app: choose an image yourself */

const IMAGE = /^(?:[a-z0-9.-]+(?::\d+)?\/)?[a-z0-9][a-z0-9._\/-]*(?::[\w][\w.-]{0,127})?$/;
// What you paste (a link to Docker Hub, GitHub or Quay, `docker pull …`, or just a name) → "name:tag".
function normalizeImage(input) {
  let s = String(input || '').trim();
  const pull = s.match(/^docker\s+pull\s+(\S+)$/i);
  if (pull) s = pull[1];
  if (/\s/.test(s)) return null; // no commands or sentences
  if (/^https?:\/\//i.test(s)) {
    let u; try { u = new URL(s); } catch { return null; }
    const parts = u.pathname.split('/').filter(Boolean), host = u.hostname.toLowerCase();
    const tagQ = u.searchParams.get('name') || u.searchParams.get('tag');
    if (/(^|\.)hub\.docker\.com$/.test(host) || host === 'docker.com' || host === 'www.docker.com') {
      if (parts[0] === '_' && parts[1]) s = parts[1];
      else if (parts[0] === 'r' && parts[1] && parts[2]) s = parts[1] + '/' + parts[2];
      else if (parts[0] === 'layers' && parts[1] && parts[2]) s = (parts[1] === '_' ? '' : parts[1] + '/') + parts[2] + (parts[3] ? ':' + parts[3] : '');
      else return null;
    } else if (host === 'github.com') {
      // github.com/<owner>/<repo>/pkgs/container/<name> or github.com/orgs|users/<owner>/packages/container/package/<name>
      const i = parts.indexOf('container');
      const owner = parts[0] === 'orgs' || parts[0] === 'users' ? parts[1] : parts[0];
      const name = i >= 0 ? parts[parts[i + 1] === 'package' ? i + 2 : i + 1] : null;
      if (!owner || !name) return null;
      s = 'ghcr.io/' + owner + '/' + decodeURIComponent(name);
    } else if (host === 'quay.io' && parts[0] === 'repository') s = 'quay.io/' + parts.slice(1, 3).join('/');
    else if (parts.length) s = host + '/' + parts.join('/');
    else return null; // just a website, not an image
    if (tagQ && !/:[^/]+$/.test(s)) s += ':' + tagQ;
  }
  const colon = s.lastIndexOf(':'), slash = s.lastIndexOf('/');
  let repo = s, tag = 'latest';
  if (colon > slash) { repo = s.slice(0, colon); tag = s.slice(colon + 1); }
  const out = repo.toLowerCase() + ':' + tag;
  return IMAGE.test(out) && registry.parseRef(out) ? out : null;
}

const ENVNAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const URLISH = /^(https?:\/\/|\[IP\])/i;
const WEB_PORTS = [80, 443, 8080, 8443, 3000, 5000, 8000, 8096, 8123, 9000, 8081, 8888];
const serverArch = () => ({ x64: 'amd64', arm64: 'arm64', arm: 'arm' })[process.arch] || process.arch;

// Fetch what the image itself reports and turn it into a proposal: ports, folders in APPDATA_DIR, PUID/PGID/TZ, WebUI address.
async function inspectImage(input) {
  await ensureAppdata();
  const image = normalizeImage(input);
  if (!image) throw httpError('Paste the name of an image (e.g. nginx:latest or lscr.io/linuxserver/jellyfin) or a link to Docker Hub.', 400);
  let cfg;
  try { cfg = (await registry.imageConfig(image, { arch: serverArch() })).config; }
  catch (e) { throw httpError(`The image ${image} could not be read: ${e.message}.`, 404); }
  const [inst, cat, nets] = await Promise.all([installedInfo(), loadCatalog().catch(() => null),
    dockernet.listNetworks().then((r) => r.networks.filter((n) => !n.builtin).map((n) => ({ name: n.name, driver: n.driver, subnet: n.subnet, parent: n.parent })), () => [])]);
  const base = slugify(imageBase(image).split('/').pop());
  let name = base;
  for (let n = 2; inst.names.has(name) || fs.existsSync(path.join(STACKS_DIR, name)); n++) name = base + '-' + n;
  const used = new Set(inst.ports.map((p) => p.port + '/' + p.type));
  const ports = Object.keys(cfg.ExposedPorts || {}).map((k) => {
    const [port, proto = 'tcp'] = k.split('/');
    let host = Number(port);
    while (used.has(host + '/' + proto.toUpperCase()) && host < 65535) host++;
    used.add(host + '/' + proto.toUpperCase());
    return { host: String(host), container: port, protocol: proto === 'udp' ? 'udp' : 'tcp' };
  }).filter((p) => isPort(p.container));
  const volumes = Object.keys(cfg.Volumes || {}).filter((v) => v.startsWith('/')).map((v) => ({
    host: path.join(APPDATA_DIR(), name, v === '/config' ? '' : v.split('/').filter(Boolean).join('-')), container: v, mode: 'rw', auto: true }));
  const envNames = (cfg.Env || []).map((e) => e.split('=')[0]);
  const env = [];
  if (envNames.includes('PUID') || /linuxserver/.test(image)) env.push({ name: 'PUID', value: APP_UID }, { name: 'PGID', value: APP_GID });
  env.push({ name: 'TZ', value: hostTimezone() });
  const web = ports.filter((p) => p.protocol === 'tcp').sort((a, b) => (WEB_PORTS.includes(Number(b.container)) - WEB_PORTS.includes(Number(a.container))))[0];
  const match = cat && cat.apps.find((a) => imageBase(a.image) === imageBase(image));
  const warnings = [];
  if (!ports.length) warnings.push('The image reports no ports. If the app has a web interface, add a port yourself.');
  return {
    image, name, ports, volumes, env, webui: web ? `http://[IP]:[PORT:${web.container}]/` : '', icon: iconFor(image, name) || '',
    storeMatch: match ? { id: match.id, name: match.name } : null, warnings,
    networks: nets, networkDefault: hostClashes(ports.filter((p) => p.protocol === 'tcp').map((p) => ({ port: Number(p.container) })), inst).length ? 'bridge' : 'host', appdataDir: APPDATA_DIR(), stacksDir: STACKS_DIR, appdataMissing: !paths.exists('appdata'), folders: await folderList(),
  };
}

// Check the form and build the compose file of an own app.
function buildCustomCompose(body, { network, takenPorts = [] }) {
  const name = String(body.name || '').trim(), image = normalizeImage(body.image);
  if (!image) throw httpError('Paste the name of an image (e.g. nginx:latest or lscr.io/linuxserver/jellyfin) or a link to Docker Hub.', 400);
  const noPorts = network.mode === 'host' || network.mode === 'none' || network.ownIp;
  const restart = ['unless-stopped', 'always', 'on-failure', 'no'].includes(body.restart) ? body.restart : 'unless-stopped';
  const seen = new Set();
  const ports = noPorts ? [] : (body.ports || []).filter((p) => String(p.host || '').trim() || String(p.container || '').trim()).map((p) => {
    const h = String(p.host || '').trim(), c = String(p.container || '').trim(), proto = p.protocol === 'udp' ? 'udp' : 'tcp';
    if (!isPort(c)) throw httpError(`Port in the app "${c}" is not a valid port.`, 400);
    if (!isPort(h)) throw httpError(`Port on the server "${h}" is not a valid port.`, 400);
    const k = h + '/' + proto.toUpperCase();
    if (seen.has(k)) throw httpError(`Port ${h} appears twice in the form.`, 400);
    seen.add(k);
    const clash = takenPorts.find((x) => String(x.port) === h && x.type === proto.toUpperCase());
    if (clash) throw httpError(`Port ${h} is already used by ${clash.app}. Choose another port.`, 409);
    return `${h}:${c}/${proto}`;
  });
  const data = new Set(), binds = new Set();
  const volumes = (body.volumes || []).filter((v) => String(v.host || '').trim() || String(v.container || '').trim()).map((v) => {
    const h = String(v.host || '').trim(), c = String(v.container || '').trim();
    if (!c.startsWith('/')) throw httpError(`The folder in the app "${c}" must start with /.`, 400);
    if (!path.isAbsolute(h)) throw httpError(`Fill in the folder on the server for ${c} (a full path, e.g. ${APPDATA_DIR()}/${name}).`, 400);
    if (/[\n:]/.test(h + c)) throw httpError(`A folder may not contain : or a line break (${h}).`, 400);
    const root = appdataRoot(h); if (root) data.add(root);
    binds.add(h);
    return `${h}:${c}${v.mode === 'ro' ? ':ro' : ''}`;
  });
  const environment = {};
  for (const e of body.env || []) {
    const k = String(e.name || '').trim(); if (!k) continue;
    if (!ENVNAME.test(k)) throw httpError(`"${k}" is not a valid name for a variable.`, 400);
    if (k in environment) throw httpError(`The variable ${k} appears twice.`, 400);
    environment[k] = String(e.value == null ? '' : e.value);
  }
  const devices = (body.devices || []).filter((d) => String(d.host || '').trim()).map((d) => {
    const h = String(d.host).trim(), c = String(d.container || '').trim() || h;
    if (!/^\/dev\/\S+$/.test(h) || !/^\/dev\/\S+$/.test(c)) throw httpError(`A device starts with /dev/, e.g. /dev/dri (not "${h}").`, 400);
    return h + ':' + c;
  });
  const extraLabels = {};
  for (const l of body.labels || []) {
    const k = String(l.name || '').trim(); if (!k) continue;
    if (k.startsWith('majaos.')) continue; // MajaOS sets those itself
    extraLabels[k] = String(l.value == null ? '' : l.value);
  }
  const webui = String(body.webui || '').trim(), icon = String(body.icon || '').trim();
  if (webui && !URLISH.test(webui)) throw httpError('The web interface address must start with http:// or https://, e.g. http://[IP]:[PORT:8080]/', 400);
  if (icon && !/^https?:\/\//i.test(icon)) throw httpError('The icon must be an address that starts with http:// or https://.', 400);
  const svc = { image, container_name: name, restart };
  if (network.mode === 'host' || network.mode === 'none') svc.network_mode = network.mode;
  if (network.mode === 'custom') svc.networks = { [network.name]: network.ip ? { ipv4_address: network.ip } : null };
  if (ports.length) svc.ports = ports;
  if (volumes.length) svc.volumes = volumes;
  if (Object.keys(environment).length) svc.environment = environment;
  if (devices.length) svc.devices = devices;
  if (body.privileged) svc.privileged = true;
  // On the host network the app listens on its own (container) ports: remember them, and refuse a port that is taken.
  const hostPorts = network.mode === 'host' ? [...new Set((body.ports || []).filter((p) => p.protocol !== 'udp' && isPort(String(p.container || '').trim()))
    .map((p) => Number(String(p.container).trim())))] : [];
  const clash = hostClashes(hostPorts.map((port) => ({ port })), { ports: takenPorts })[0];
  if (clash) throw httpError(CLASH(clash), 409);
  svc.labels = { ...extraLabels, 'majaos.custom': '1', ...(hostPorts.length ? { 'majaos.listen': hostPorts.join(',') } : {}), 'majaos.data': [...data].join(','), ...(icon ? { 'majaos.icon': icon } : {}), ...(webui ? { 'majaos.webui': webui } : {}) };
  const project = { name, services: { [name]: svc } };
  if (network.mode === 'custom') project.networks = { [network.name]: { external: true } };
  return { text: '# Own app, created with MajaOS.\n' + toYaml(project) + '\n', data: [...data], binds: [...binds], image, webui };
}

async function installCustom(body) {
  await ensureAppdata();
  const name = String(body.name || '').trim();
  if (!NAME.test(name)) throw httpError('Choose a name with lowercase letters, digits, - or _ (at most 63 characters).', 400);
  if (!paths.exists('appdata')) throw httpError(APPDATA_MISSING(), 503);
  const inst = await installedInfo();
  const dir = path.join(STACKS_DIR, name);
  if (inst.names.has(name) || fs.existsSync(dir)) throw httpError('An app named ' + name + ' already exists. Choose another name.', 409);
  const network = await dockernet.networkFor(body.network || 'host', body.ip);
  const c = buildCustomCompose(body, { network, takenPorts: inst.ports });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'compose.yaml');
  fs.writeFileSync(file, c.text);
  await makeBindFolders([...c.data, ...(c.binds || [])]);
  return { job: startJob(name, file, dir, c.image, c.webui), name, file };
}

// Advanced install: a draft compose file that goes back and forth between the container form and the code.
//  { store: id, name, values, network, ip, extraPorts } → the app store file (with GPU, cap_add … from the template)
//  { custom: {…}, name }                               → the file of an own app
//  { text, name }                                      → read the code (to the form)
//  { text, name, form }                                → apply the form to the code (to the code)
// Answer: { text, form (or formError), dockerNetworks }. Everything the form doesn't know stays in the code.
async function draft(body) {
  const name = String(body.name || '').trim();
  if (!NAME.test(name)) throw httpError('Choose a name with lowercase letters, digits, - or _ (at most 63 characters).', 400);
  let text;
  if (body.store) text = (await storeCompose(String(body.store), body)).compose.text;
  else if (body.custom) text = buildCustomCompose({ ...body.custom, name }, { network: await dockernet.networkFor(body.custom.network || 'host', body.custom.ip) }).text;
  else text = String(body.text || '');
  if (!text.trim()) throw httpError('The compose file is empty.', 400);
  if (text.length > 200000) throw httpError('The compose file is too large.', 400);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'majaos-concept-'));
  const file = path.join(tmp, 'compose.yaml');
  fs.writeFileSync(file, text);
  try {
    let project;
    try { project = await composeForm.loadProject({ project: name, workingDir: tmp, file }); }
    catch (e) { throw httpError(composeForm.composeError(e.message), 400); }
    const services = Object.keys(project.services || {});
    const service = services.includes(name) ? name : services[0];
    if (!service) throw httpError('The compose file has no service (services).', 400);
    if (body.form && !body.store && !body.custom) {
      project = composeForm.applyServiceForm(project, { ...(await dockernet.formNetwork(body.form, name)), service });
      text = toYaml(project) + '\n';
    }
    let form = null, formError = null;
    try { form = composeForm.serviceForm(project, service); } catch (e) { formError = e.message; }
    const nets = await docker.docker('GET', '/networks').catch(() => []);
    const dockerNetworks = (nets || []).filter((n) => !['bridge', 'host', 'none'].includes(n.Name) && n.Scope === 'local')
      .map((n) => ({ name: n.Name, driver: n.Driver, subnet: ((n.IPAM && n.IPAM.Config) || []).map((x) => x.Subnet).find(Boolean) || null }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { text, form, formError, dockerNetworks };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// Install from code: the compose file as you wrote it. `docker compose config` checks it first.
// Mounted folders in the app data that don't exist yet are created for the app user (otherwise Docker creates them as root).
async function installCompose(body) {
  await ensureAppdata();
  const name = String(body.name || '').trim();
  if (!NAME.test(name)) throw httpError('Choose a name with lowercase letters, digits, - or _ (at most 63 characters).', 400);
  let text = String(body.text || '');
  if (!text.trim()) throw httpError('The compose file is empty.', 400);
  // Only the service block pasted: put services: above it (said in the answer, so the browser can tell).
  const wrapped = composeForm.wrapServices(text);
  if (wrapped) text = wrapped.text;
  if (text.length > 200000) throw httpError('The compose file is too large.', 400);
  // An optional .env next to it (variables like ${PASSWORD} in the compose file); only the owner can read it.
  const env = body.env == null ? '' : String(body.env);
  if (env.length > 50000) throw httpError('The .env file is too large.', 400);
  const inst = await installedInfo();
  const dir = path.join(STACKS_DIR, name);
  if (inst.names.has(name) || fs.existsSync(dir)) throw httpError('An app named ' + name + ' already exists. Choose another name.', 409);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'compose.yaml');
  fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n');
  if (env.trim()) fs.writeFileSync(path.join(dir, '.env'), env.endsWith('\n') ? env : env + '\n', { mode: 0o600 });
  let cfg;
  try { cfg = JSON.parse(await run('docker', ['compose', '-p', name, '-f', file, 'config', '--format', 'json'], { timeout: 30000 })); }
  catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw httpError(composeForm.composeError(e.message), 400); }
  const services = Object.values(cfg.services || {});
  if (!services.length) { fs.rmSync(dir, { recursive: true, force: true }); throw httpError('The compose file has no service (services).', 400); }
  await makeBindFolders(services.flatMap((svc) => (svc.volumes || []).filter((v) => v.type === 'bind' && v.source).map((v) => v.source)));
  const image = services.map((x) => x.image).filter(Boolean).join(', ') || name;
  return { job: startJob(name, file, dir, image, null), name, file, wrapped: wrapped ? wrapped.services : null };
}

// Updating an app: docker compose pull + up -d of its service, with the same progress and log as installing.
// Unlike installing, a failure removes nothing: if the pull fails, the old container just keeps running.
// The latest update job per app (by container name) stays an hour, so its log can still be opened.
const updateJobs = new Map(); // container name → job id
async function startUpdate(containerId) {
  const target = await docker.updateTarget(containerId);
  const prev = jobs.get(updateJobs.get(target.name));
  if (prev && !prev.done) throw httpError(`${target.name} is already being updated.`, 409);
  const job = { id: crypto.randomBytes(6).toString('hex'), kind: 'update', lines: [], keys: new Map(), layers: {}, phase: 'pull', done: false, ok: false, error: null,
    name: target.name, webui: null, started: Date.now() };
  jobs.set(job.id, job);
  for (const [k, j] of jobs) if (Date.now() - j.started > 3600000) jobs.delete(k);
  updateJobs.set(target.name, job.id);
  (async () => {
    try {
      jobLog(job, 'Downloading image: ' + target.image);
      await runStream('docker', [...target.base, 'pull', target.service], (l) => jobLog(job, l), PULL_LIMITS);
      job.phase = 'start';
      jobLog(job, 'Restarting the app with the new version…');
      await runStream('docker', [...target.base, 'up', '-d', target.service], (l) => jobLog(job, l), { timeout: 5 * 60000 });
      job.ok = true;
      docker.afterUpdate(target.image);
    } catch (e) {
      job.error = await composeFailure(job.lines, e.message);
      jobLog(job, 'Failed: ' + job.error);
    } finally { job.done = true; job.ended = Date.now(); }
  })();
  return { job: job.id, name: target.name };
}

// The latest update job per app, for the app list (progress bar on the tile, log in the menu).
function updateStates() {
  const out = {};
  for (const [name, id] of updateJobs) {
    const j = jobs.get(id);
    if (j) out[name] = { job: id, done: j.done, ok: j.ok, error: j.error, ...jobProgress(j) };
    else updateJobs.delete(name);
  }
  return out;
}

// Every install and update job still in memory (for the Jobs list in the header).
function allJobs() {
  return [...jobs.values()].map((j) => ({ id: j.id, kind: j.kind || 'install', name: j.name, done: j.done, ok: j.ok, error: j.error,
    started: j.started, ended: j.ended || null, ...jobProgress(j) }));
}

function jobStatus(id) {
  const j = jobs.get(id);
  if (!j) throw httpError('This installation is not (or no longer) known.', 404);
  return { kind: j.kind || 'install', done: j.done, ok: j.ok, error: j.error, name: j.name, webui: j.webui, lines: j.lines, ...jobProgress(j) };
}

// Delete an app's data folders: only folders inside the app data (or inside its own stack folder), never those
// folders themselves, and never a folder another container still mounts (it is kept).
function removeDataDirs(dirs, removeData, others, stackDir = null) {
  const removed = [], kept = [];
  if (!removeData) return { removed, kept };
  const appdata = paths.dir('appdata') ? path.resolve(paths.dir('appdata')) : null;
  const usedElsewhere = (r) => others.some((o) => (o.mounts || o.dataDirs || []).some((m) => {
    const p = path.resolve(typeof m === 'string' ? m : m.Source || '');
    return p === r || p.startsWith(r + path.sep) || r.startsWith(p + path.sep);
  }));
  for (const d of [...new Set(dirs.map((x) => path.resolve(x)))]) {
    const ok = (appdata && d.startsWith(appdata + path.sep)) || (stackDir && d.startsWith(stackDir + path.sep));
    if (ok && !usedElsewhere(d)) { fs.rmSync(d, { recursive: true, force: true }); removed.push(d); } else kept.push(d);
  }
  return { removed, kept };
}

// Remove an app from the app store: containers gone, compose folder gone, and the app data if you want.
async function uninstall(containerId, removeData) {
  const apps = await docker.listApps();
  const a = apps.find((x) => x.id === containerId);
  if (!a) throw httpError('This app does not exist (anymore).', 404);
  if ((!a.storeId && !a.custom) || !a.compose) {
    // Another container (docker run, Portainer, a compose file elsewhere): only the container, once it is stopped.
    // The image, its folders and a compose file elsewhere stay.
    if (/running|paused|restarting/i.test(a.state)) throw httpError('Stop ' + a.name + ' first. Then you can remove the container.', 409);
    await run('docker', ['rm', a.id], { timeout: 60000 });
    const { removed, kept } = removeDataDirs(a.dataDirs, removeData, apps.filter((x) => x.id !== a.id));
    return { removed, kept, container: true };
  }
  const dir = path.join(STACKS_DIR, a.compose);
  const file = path.join(dir, 'compose.yaml');
  if (fs.existsSync(file)) await run('docker', ['compose', '-p', a.compose, '-f', file, 'down'], { timeout: 5 * 60000 });
  else await run('docker', ['rm', '-f', a.id], { timeout: 60000 });
  // Every container of the stack shares the same folder; their data folders together.
  const all = [...new Set(apps.filter((x) => x.compose === a.compose).flatMap((x) => x.dataDirs))].map((d) => path.resolve(d));
  const { removed, kept } = removeDataDirs(all, removeData, apps.filter((x) => x.compose !== a.compose), dir);
  if (dir.startsWith(STACKS_DIR + path.sep) && fs.existsSync(dir)) {
    // Without "also delete the data", data folders inside the stack folder (./data of a pasted compose file) stay.
    const keep = removeData ? [] : all.filter((r) => r.startsWith(dir + path.sep));
    if (!keep.length) fs.rmSync(dir, { recursive: true, force: true });
    else {
      for (const e of fs.readdirSync(dir)) {
        const p = path.join(dir, e);
        if (!keep.some((r) => r === p || r.startsWith(p + path.sep))) fs.rmSync(p, { recursive: true, force: true });
      }
      kept.push(...keep);
    }
  }
  return { removed, kept };
}

module.exports = { composeFailure, listeningPorts, movePorts, installedInfo, bindFolderPlan, folderSuggestions,
  parseUlimits,
  startUpdate, updateStates, allJobs,
  catalog, details, install, jobStatus, jobLog, jobProgress, uninstall, removeDataDirs, iconFor, inspectImage, installCustom, draft, installCompose, normalizeImage, buildCustomCompose,
  normalizeFeed, normConfig, cleanText, prepareFields, hostClashes, templateNetwork, mapHostPath, shellSplit, parseExtraParams, buildCompose, toYaml, slugify, imageBase,
};

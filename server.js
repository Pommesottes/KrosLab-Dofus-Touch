// Labo de combat Dofus Touch — serveur
// Sert la page du labo (/labo) et le client Dofus Touch (/), émule l'authentification Ankama (webAuth + haapi)
// et le serveur de jeu (Primus/JSON) pour jouer les combats composés dans le labo.
// Les données statiques et les graphismes sont mis en cache au premier accès, puis servis hors ligne.
'use strict'

const http = require('http')
const fs = require('fs')
const path = require('path')
const { URL } = require('url')
const Primus = require('primus')
const crypto = require('crypto')
const { AsyncLocalStorage } = require('async_hooks')

const ROOT = __dirname
const PORT = Number(process.env.PORT || 8090)
const ANKAMA = 'https://dt-proxy-production-login.ankama-games.com'
const OFFLINE = process.argv.includes('--offline')
const CACHE = path.join(ROOT, 'cache')
const RAW = path.join(ROOT, 'donnees', 'raw')
const LOG = path.join(ROOT, 'labo.log')

// Premier lancement : on reprend le cache, les données et les personnages de l'ancien projet « DT Local » s'il est à côté
;(() => {
  const OLD = path.join(ROOT, '..', 'DT Local')
  const copy = (from, to, what) => {
    if (fs.existsSync(to) || !fs.existsSync(from)) return
    console.log(`Premier lancement : copie ${what} depuis « DT Local »… (peut prendre une minute)`)
    try { fs.cpSync(from, to, { recursive: true }) } catch (e) { console.log(`  copie impossible : ${e.message}`) }
  }
  copy(path.join(OLD, 'serveur', 'cache'), path.join(ROOT, 'cache'), 'du cache (cartes, graphismes, données)')
  copy(path.join(OLD, 'data', 'raw'), RAW, 'des données du jeu')
  copy(path.join(OLD, 'serveur', 'save'), path.join(ROOT, 'save'), 'des personnages et scénarios')
})()
let game = require('./game') // après la reprise : la sauvegarde des personnages doit déjà être en place


fs.mkdirSync(CACHE, { recursive: true })
fs.writeFileSync(LOG, '')
function log(...a) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ` + a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')
  console.log(line)
  try { fs.appendFileSync(LOG, line + '\n') } catch {} // fichier verrouillé un instant (lecture, antivirus) : ne pas faire échouer le traitement
}
game.setLogger(log)

// ------------------------------------------------------------------ utilitaires HTTP
// Tout est servi depuis la même origine : pas d'en-têtes CORS (une autre page ne peut pas lire nos réponses)
const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer' }
function send(res, code, body, type = 'application/json', extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  res.writeHead(code, { 'Content-Type': type, ...SECURITY_HEADERS, ...extra })
  res.end(buf)
}
// Corps de requête limité (8 Mo : import d'un scénario ou d'un stuff) : au-delà, la connexion est coupée
function readBody(req, max = 8 * 1024 * 1024) {
  return new Promise(r => {
    const c = []; let n = 0
    req.on('data', d => { n += d.length; if (n > max) { req.destroy(); return r('') } c.push(d) })
    req.on('end', () => r(Buffer.concat(c).toString()))
    req.on('error', () => r(''))
  })
}
// Chemin sous un dossier : refuse « .. » et tout ce qui sortirait du dossier (lecture ou écriture hors du cache)
function inside(dir, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) return null
  const f = path.resolve(dir, rel)
  return f.startsWith(path.resolve(dir) + path.sep) ? f : null
}
const SAFE_NAME = /^[A-Za-z0-9_]{1,64}$/ // noms de classes de données et de types (/data/<type>)
function parseBody(raw) {
  if (!raw) return {}
  try { return JSON.parse(raw) } catch { return Object.fromEntries(new URLSearchParams(raw)) }
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.atlas': 'text/plain' }
const mime = p => MIME[path.extname(p).toLowerCase()] || 'application/octet-stream'

async function fetchUpstream(url, opts = {}) {
  if (OFFLINE) throw new Error('hors ligne')
  const r = await fetch(url, { ...opts, headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13)', ...(opts.headers || {}) } })
  if (!r.ok) throw new Error(`${r.status} ${url}`)
  return Buffer.from(await r.arrayBuffer())
}

// Fichier en cache, sinon téléchargé puis mis en cache
async function cached(file, url, opts) {
  if (fs.existsSync(file)) return fs.readFileSync(file)
  const buf = await fetchUpstream(url, opts)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, buf)
  return buf
}

// ------------------------------------------------------------------ client
let upstreamConfig = null
async function getUpstreamConfig() {
  if (!upstreamConfig) upstreamConfig = JSON.parse(await cached(path.join(CACHE, 'config.upstream.json'), `${ANKAMA}/config.json?lang=fr`))
  return upstreamConfig
}
async function localConfig(ORIGIN) {
  const c = JSON.parse(JSON.stringify(await getUpstreamConfig()))
  // Les assets sont servis par nous (proxy + cache), sous le même chemin versionné
  c.assetsUrl = `${ORIGIN}/assets/` + c.assetsUrl.split('/assets/')[1]
  c.uiUrl = `${ORIGIN}/assets/` + c.uiUrl.split('/assets/')[1]
  c.dataUrl = ORIGIN
  c.language = 'fr'
  c.analytics = { debug: false, analog: false, mediatorUrl: `${ORIGIN}/logstash` }
  c.webAuth = { ...c.webAuth, authUrl: `${ORIGIN}/auth/`, browserLink: `${ORIGIN}/`, referer: ORIGIN,
    shortcuts: [] }
  c.recaptcha = { proxyUrl: ORIGIN, ankamaUrl: ORIGIN }
  c.megaShop = { hostname: new URL(ORIGIN).hostname, iapHostname: new URL(ORIGIN).hostname }
  c.isMegaShop = false
  c.logging.config = { console: ['warn', 'error', 'critical'], server: [] }
  c.sessionId = 'local'
  return c
}

let scriptCache = null
async function patchedScript() {
  if (scriptCache) return scriptCache
  let js = (await cached(path.join(CACHE, 'client', 'script.js'), `${ANKAMA}/build/script.js`)).toString('utf8')
  const patches = [
    // API haapi d'Ankama -> notre émulation
    [/(\w)\+"\:\/\/haapi\."\+this\._hostname\+"\/json"/g, 'window.LOCAL_SERVER+"/haapi/json"'],
    [/"https?:\/\/haapi\."\+this\._hostname\+"\/json"/g, 'window.LOCAL_SERVER+"/haapi/json"'],
    // Correctifs DofuEmu (client "android" sur PC)
    [/cdvfile:\/\/localhost\/persistent\/data\/assets/g, '../assets'],
    [/window\.Config\.analytics/g, 'null'],
    [/(\w{1,2}\.overrideConsole\s*=)\s*(function\(\))/g, '$1 function() {}; !1 && $2'],
    [/(\w{1,2}\.logUncaughtExceptions\s*=)\s*(function\()/g, '$1 function() {}; !1 && $2'],
    [/Math\.min\(Math\.max\((\w),\s*(\w)\),\s*this\.maxZoom\)/g, 'Math.max($1,$2)'],
    [/=\s*\w\.viewport(Width|Height)\s*\|\|/g, '='],
    [/new (\w)\(document\.getElementsByClassName\("dofusBody"\)\[0\]\)/g, 'new $1(document.getElementById("dofusBody"))'],
    // pas de déconnexion après 10 min sans clic dans le jeu : on prépare souvent le combat dans la page du labo
    [/window\.dofus\.disconnect\("INACTIVITY"\)/g, 'void 0'],
    // ni fenêtre « inactivité » ni statut absent
    [/this\._isInQueue\|\|(\w)\|\|this\._enterInactiveMode\(\)/g, 'void 0'],
    // téléportation hors d'un lancer de sort (édition d'un combattant, début de tour) : le client lisait U.rollback sans sort
    // en cours, l'exception bloquait sa file de messages de combat (fin de combat comprise)
    [/e\.targetId,e\.cellId,(\w)\.rollback\]/g, 'e.targetId,e.cellId,$1&&$1.rollback]'],
    // état permanent dans le journal : pas de « (Infini) »
    [/var S=u\[2\]\?"<\/b> \("\+u\[2\]\+"\)<b>":""/g, 'var S=u[2]&&!/^infini/i.test(u[2])?"</b> ("+u[2]+")<b>":""'],
    // grimoire : baisser le niveau d'un sort ne demande plus le pack élite
    [/var (\w)=window\.gui\.playerData\.isSubscriberAtMinLevel\((\w)\.ELITE\);return!\1&&t\.levelWanted<=t\.spell\.level\?void (\w)\.open\("BonusPackElitePopup"\):\(/g, 'return('],
    // pas de signal de suivi vers openfpcdn.io (FingerprintJS, 1 chargement sur 1000)
    [/window\.__fpjs_d_m\|\|Math\.random\(\)>=\.001/g, '!0'],
    // barre de sorts : 33 emplacements par page au lieu de 30 (la grille en montre 11 × 3) : 22 sorts de classe, 9 sorts
    // communs et l'arme tiennent sur la première page
    [/(=\w\.SHORTCUT_ICON_SIZE,\w)=30,(\w=3,\w=\w\.WEAPON_SPELL_ID)/g, '$1=33,$2'],
    // barre de menu : seulement ce qui sert au labo (caractéristiques, sorts, inventaire, bestiaire)
    [/(\w)=\["Carac","Spell","Bag","Book","Map","Help","BidHouse"[^\]]*"Labyrinth"\]/g, '$1=["Carac","Spell","Bag","Bestiary"]'],
  ]
  for (const [re, rep] of patches) {
    const before = js
    js = js.replace(re, rep)
    log(`patch ${re.source.slice(0, 40)}… ${before === js ? 'NON appliqué' : 'ok'}`)
  }
  const bv = js.match(/window\.buildVersion\s?=\s?"([\d.\-]+)"/)
  const av = js.match(/appVersion\s*[:=]\s*"(\d+\.\d+(?:\.\d+)*)"/)
  game.versions = { build: bv ? bv[1] : '1.0.0', app: av ? av[1] : '1.0.0' }
  scriptCache = js
  return js
}

// ------------------------------------------------------------------ données statiques (/data/*)
function loadClass(cls) {
  for (const dir of [path.join(CACHE, 'data', 'map'), path.join(RAW, 'fr')]) {
    const f = path.join(dir, `${cls}.json`)
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'))
  }
  return null
}
const classCache = {}
async function getClass(cls) {
  if (!SAFE_NAME.test(String(cls))) return {}
  if (Object.prototype.hasOwnProperty.call(classCache, cls)) return classCache[cls]
  let data = loadClass(cls)
  if (!data) {
    try {
      const buf = await fetchUpstream(`${ANKAMA}/data/map?lang=fr&v=${game.versions.app}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ class: cls }) })
      data = JSON.parse(buf)
      const f = path.join(CACHE, 'data', 'map', `${cls}.json`)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, buf)
      log(`data: classe ${cls} téléchargée et mise en cache`)
    } catch (e) {
      log(`data: classe ${cls} indisponible (${e.message})`)
      data = {}
    }
  }
  classCache[cls] = data
  return data
}
game.getClass = getClass

// Fichier de carte du client (maps/<id>.json), via le cache d'assets
async function loadMapFile(mapId) {
  const version = (await getUpstreamConfig()).assetsUrl.split('/assets/')[1]
  const rel = `${version}/maps/${mapId}.json`
  return JSON.parse(await cached(path.join(CACHE, 'assets', rel), `https://dofustouch.cdn.ankama.com/assets/${rel}`))
}
game.loadMapFile = loadMapFile

async function handleData(kind, body, query) {
  if (kind === 'map') {
    const all = await getClass(body.class)
    if (Array.isArray(body.ids)) {
      const out = {}
      for (const id of body.ids) if (all[id] !== undefined) out[id] = all[id]
      return out
    }
    if (body.match !== undefined && body.matchProp) {
      const out = {}
      const needle = String(body.match).toLowerCase()
      for (const [id, v] of Object.entries(all)) if (String(v[body.matchProp] ?? '').toLowerCase().includes(needle)) out[id] = v
      return out
    }
    return all
  }
  // dictionary / text / autres : proxy + cache par requête
  if (!SAFE_NAME.test(kind)) return {}
  const key = kind + '_' + Buffer.from(JSON.stringify({ body, lang: query.lang })).toString('base64url').slice(0, 120)
  const f = path.join(CACHE, 'data', kind, key + '.json')
  const buf = await cached(f, `${ANKAMA}/data/${kind}?${new URLSearchParams(query)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return buf
}

// ------------------------------------------------------------------ émulation webAuth / haapi
const ACCOUNT = { id: 1, login: 'local', nickname: 'Local', token: 'offline-token', key: 'offline-apikey' }
game.ACCOUNT = ACCOUNT

function haapi(route, body) {
  const now = Date.now()
  const exp = new Date(now + 365 * 864e5).toISOString()
  if (/CreateApiKey|RefreshApiKey/.test(route))
    return { key: ACCOUNT.key, refresh_token: 'offline-refresh', account_id: ACCOUNT.id, account_uuid: 'local-uuid',
      expiration_date: exp, ip: '127.0.0.1', added_date: new Date(now).toISOString(), meta: [], data: [], access: [] }
  if (/CreateToken/.test(route)) return { token: ACCOUNT.token }
  if (/Account\/Account/.test(route))
    return { id: ACCOUNT.id, type: 'ANKAMA', login: ACCOUNT.login, nickname: ACCOUNT.nickname, tag: '0000',
      security: [], lang: 'fr', community: 'fr', added_date: '2020-01-01T00:00:00+00:00', locked: '0',
      avatar: '', birth_date: '1990-01-01', is_minor: false }
  if (/Forum|Cms|Almanax/.test(route)) return []
  if (/DeleteApiKey|SendEvents/.test(route)) return {}
  return {}
}

// ------------------------------------------------------------------ accès des amis (code d'accès)
// Sur ce PC (localhost), rien ne change : c'est le compte « local ». Une requête venue d'ailleurs (tunnel Tailscale ou
// Cloudflare, autre machine du réseau) doit présenter le cookie obtenu avec le code d'accès ; chaque ami a ses
// personnages, scénarios et sauvegardes d'état (game.js et labo.js lisent le visiteur dans « visitor »).
const ACCESS_FILE = path.join(ROOT, 'save', 'acces.json')
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const newCode = () => Array.from(crypto.randomBytes(8), b => CODE_CHARS[b % CODE_CHARS.length]).join('')
let access = (() => { try { return JSON.parse(fs.readFileSync(ACCESS_FILE, 'utf8')) } catch { return null } })()
const saveAccess = () => { fs.mkdirSync(path.dirname(ACCESS_FILE), { recursive: true }); fs.writeFileSync(ACCESS_FILE, JSON.stringify(access, null, 1), { mode: 0o600 }) }
// Mode serveur (LABO_SERVEUR=1, posé par serveur/installer.sh) : personne n'est « local », tout le monde passe par un code
const SERVER_MODE = process.env.LABO_SERVEUR === '1'
// code administrateur : sur un serveur (tout le monde passe par Internet), il donne le labo « local » et le bouton Partager
if (!access || typeof access !== 'object') access = { code: newCode(), users: {} }
access.users = Object.assign(Object.create(null), access.users || {})
if (!access.adminCode) { access.adminCode = newCode(); saveAccess() }
const visitor = new AsyncLocalStorage()
const LOOPBACK = /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/
function isRemote(req) {
  const h = req.headers || {}
  if (h['x-forwarded-for'] || h['cf-connecting-ip'] || h['tailscale-funnel-request'] || h['x-forwarded-host']) return true
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(h.host || 'localhost')) return true
  const ip = req.socket && req.socket.remoteAddress
  return !!ip && !LOOPBACK.test(ip)
}
const cookies = req => Object.fromEntries(String((req.headers || {}).cookie || '').split(';').map(x => x.trim().split('='))
  .filter(x => x[0]).map(([k, ...v]) => { try { return [k, decodeURIComponent(v.join('='))] } catch { return [k, ''] } }))
// { owner, name } du visiteur, ou null s'il n'a pas (ou plus) d'accès
function who(req) {
  if (!SERVER_MODE && !isRemote(req)) return { owner: 'local', name: null }
  const id = cookies(req).labo_acces
  // identifiant de 24 caractères hexadécimaux, propriété propre (sinon « constructor » ou « __proto__ » passaient)
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || !Object.prototype.hasOwnProperty.call(access.users, id)) return null
  const u = access.users[id]
  if (Date.now() - (u.last || 0) > 6e4) { u.last = Date.now(); saveAccess() }
  return { owner: u.admin ? 'local' : id, name: u.admin ? null : u.name, id }
}
const originOf = req => {
  const h = req.headers || {}
  const proto = String(h['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http')).split(',')[0]
  return proto + '://' + (h['x-forwarded-host'] || h.host || 'localhost:' + PORT)
}
// Même site : en-tête Origin absent (navigation, client natif) ou égal à l'hôte de la requête
function sameSite(req) {
  const o = (req.headers || {}).origin
  if (!o || o === 'null') return !o
  try { const h = req.headers || {}; return new URL(o).host === (h['x-forwarded-host'] || h.host) } catch { return false }
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
// Essais de code ratés : 10 par adresse et 30 en tout par quart d'heure. L'adresse vue derrière un tunnel peut être
// falsifiée (X-Forwarded-For) : la limite totale suffit à rendre le code introuvable (8 caractères parmi 32 = 2^40).
const tries = new Map(), allTries = { n: 0, at: Date.now() }
const sameCode = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y) }
function accessPage(res, msg = '') {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Labo DT</title><style>
:root{--bg:#f4f1ea;--card:#fff;--ink:#2a2620;--mute:#6b645a;--accent:#9a6c17;--err:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#1c1a17;--card:#26231f;--ink:#ece6da;--mute:#a59d90;--accent:#c8922c;--err:#ff8a80}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif;padding:16px;box-sizing:border-box}
form{background:var(--card);padding:28px;border-radius:14px;max-width:360px;width:100%;box-shadow:0 6px 30px #0002}
h1{margin:0 0 4px;font-size:22px}p{margin:0 0 18px;color:var(--mute);font-size:14px}
label{display:block;font-size:13px;color:var(--mute);margin:12px 0 4px}
input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #8884;background:transparent;color:inherit;font-size:16px}
button{margin-top:18px;width:100%;padding:11px;border:0;border-radius:8px;background:var(--accent);color:#fff;font-weight:600;font-size:16px;cursor:pointer}
.err{color:var(--err);font-size:14px;margin-top:12px}</style></head><body>
<form method="post" action="/acces"><h1>Labo de combat</h1><p>Entre le code d'accès qu'on t'a donné et ton pseudo.</p>
<label for="code">Code d'accès</label><input id="code" name="code" autocomplete="off" autocapitalize="characters" required autofocus>
<label for="name">Pseudo</label><input id="name" name="name" maxlength="18" required>
<button>Entrer</button>${msg ? '<div class="err">' + esc(msg) + '</div>' : ''}</form></body></html>`
  return send(res, msg ? 403 : 200, html, MIME['.html'])
}
async function enter(req, res) {
  const ip = String(req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.socket.remoteAddress).split(',')[0].trim()
  if (!sameSite(req)) return accessPage(res, 'Requête refusée.')
  const t = tries.get(ip) || { n: 0, at: Date.now() }
  for (const x of [t, allTries]) if (Date.now() - x.at > 15 * 6e4) { x.n = 0; x.at = Date.now() }
  if (t.n >= 10 || allTries.n >= 30) return accessPage(res, "Trop d'essais. Réessaie dans un quart d'heure.")
  if (tries.size > 5000) tries.clear()
  const b = parseBody(await readBody(req, 4096))
  const code = String(b.code || '').toUpperCase().replace(/\s+/g, '').slice(0, 32)
  const name = String(b.name || '').replace(/[\u0000-\u001f<>"'&]/g, '').trim().slice(0, 18)
  const admin = sameCode(code, access.adminCode), friend = sameCode(code, access.code)
  if (!admin && !friend) { t.n++; allTries.n++; tries.set(ip, t); log('accès refusé (' + ip + ')'); return accessPage(res, 'Code incorrect.') }
  if (!name) return accessPage(res, 'Choisis un pseudo.')
  const id = crypto.randomBytes(12).toString('hex')
  access.users[id] = { name, created: Date.now(), last: Date.now(), ...(admin ? { admin: true } : {}) }
  saveAccess()
  log('accès accordé : ' + name + (admin ? ' (administrateur)' : ''))
  const secure = originOf(req).startsWith('https') ? '; Secure' : ''
  res.writeHead(302, { Location: '/labo', 'Set-Cookie': 'labo_acces=' + id + '; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly' + secure })
  return res.end()
}
// Adresse publique du labo si Tailscale est installé (affichée dans « Partager »)
const TAILSCALE = process.platform === 'win32' && fs.existsSync('C:\\Program Files\\Tailscale\\tailscale.exe') ? 'C:\\Program Files\\Tailscale\\tailscale.exe' : 'tailscale'
const tsJson = args => new Promise(r => require('child_process').execFile(TAILSCALE, args, { timeout: 4000, windowsHide: true }, (e, out) => {
  try { r(JSON.parse(out)) } catch { r(null) }
}))
// { url, funnel } : adresse du PC sur Tailscale, et Funnel (accès depuis Internet) ouvert ou non
async function tailscaleUrl() {
  const st = await tsJson(['status', '--json'])
  const name = st && st.Self && String(st.Self.DNSName || '').replace(/\.$/, '')
  if (!name) return { url: null, funnel: false, installed: !!st }
  const f = await tsJson(['funnel', 'status', '--json'])
  return { url: 'https://' + name, funnel: !!(f && f.AllowFunnel && Object.values(f.AllowFunnel).some(Boolean)), installed: true }
}
async function accessApi(method, arg, body) {
  if (method === 'POST' && arg === 'code') { access.code = newCode(); saveAccess(); log("nouveau code d'accès") }
  if (method === 'POST' && arg === 'admin') { access.adminCode = newCode(); saveAccess(); log('nouveau code administrateur') }
  if (method === 'DELETE' && arg && Object.prototype.hasOwnProperty.call(access.users, arg)) {
    log('accès retiré : ' + access.users[arg].name); delete access.users[arg]; saveAccess()
    for (const s of sessions) if (s.accessId === arg) try { s.spark.end() } catch {}
  }
  return { code: access.code, adminCode: access.adminCode, ...(await tailscaleUrl()),
    users: Object.entries(access.users).map(([id, u]) => ({ id, name: u.name, admin: !!u.admin, created: u.created, last: u.last,
      online: [...sessions].some(s => s.accessId === id && s.character) })).sort((a, b) => (b.last || 0) - (a.last || 0)) }
}

// ------------------------------------------------------------------ routeur HTTP
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost')
  let p = u.pathname
  try { p = decodeURIComponent(p) } catch {}
  if (req.method === 'POST' && p === '/acces') return enter(req, res)
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sameSite(req)) return send(res, 403, { error: 'Requête refusée' })
  const w = who(req)
  if (!w) {
    if (req.method === 'GET' && ['/', '/index.html', '/labo', '/labo/', '/acces'].includes(p)) return accessPage(res)
    return send(res, 401, { error: "Code d'accès requis" })
  }
  return visitor.run(w, () => route(req, res, u, p, originOf(req)))
})
async function route(req, res, u, p, ORIGIN) {
  const q = Object.fromEntries(u.searchParams)
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '')

    if (p === '/' || p === '/index.html') {
      await patchedScript()
      const html = fs.readFileSync(path.join(ROOT, 'client', 'index.html'), 'utf8')
        .replace('__BUILD_VERSION__', game.versions.build).replace('__APP_VERSION__', game.versions.app)
      return send(res, 200, html, MIME['.html'])
    }
    if (p === '/build/script.js') return send(res, 200, await patchedScript(), MIME['.js'])
    if (p === '/build/styles-native.css') {
      let css = (await cached(path.join(CACHE, 'client', 'styles-native.css'), `${ANKAMA}/build/styles-native.css`)).toString()
      const c = await localConfig(ORIGIN)
      css = css.replace(/cdvfile:\/\/localhost\/persistent\/data\/assets/g, c.assetsUrl)
      // images de l'interface : par notre cache (/assets/ui/…) plutôt que directement chez Ankama (hors ligne compris)
      css = css.split('https://dofustouch.cdn.ankama.com/assets/').join(`${ORIGIN}/assets/`)
      return send(res, 200, css, MIME['.css'])
    }
    if (p === '/build/primus.js') return send(res, 200, primus.library(), MIME['.js'])
    if (['/fixes.js', '/fixes.css', '/labo-auto.js'].includes(p))
      return send(res, 200, fs.readFileSync(path.join(ROOT, 'client', p.slice(1))), mime(p))

    if (p === '/config.json') return send(res, 200, await localConfig(ORIGIN))
    if (p === '/getLanguage.json') return send(res, 200, { language: 'fr' })
    if (p === '/assetsVersions.json')
      return send(res, 200, { assetsVersion: q.assetsVersion || '', staticDataVersion: q.staticDataVersion || '', changedFiles: [] })

    if (p.startsWith('/data/') && req.method === 'POST') {
      const body = parseBody(await readBody(req))
      return send(res, 200, await handleData(p.slice(6), body, q))
    }

    // Assets (graphismes, cartes, sons, UI) : cache local, sinon CDN Ankama
    if (p.startsWith('/assets/')) {
      const rel = p.slice('/assets/'.length)
      const file = inside(path.join(CACHE, 'assets'), rel)
      if (!file) return send(res, 404, '')
      try {
        const buf = await cached(file, `https://dofustouch.cdn.ankama.com/assets/${rel.split('/').map(encodeURIComponent).join('/')}`)
        // carte retouchée par le labo (murs/trous) : le client doit recevoir la version modifiée
        const m = /\/maps\/(\d+)\.json$/.exec(rel)
        if (m) {
          const patched = labo().patchMap(Number(m[1]), buf)
          return send(res, 200, patched || buf, mime(file), { 'Cache-Control': 'no-store' })
        }
        return send(res, 200, buf, mime(file))
      } catch (e) {
        log(`asset manquant : ${rel} (${e.message})`)
        return send(res, 404, '')
      }
    }

    // Authentification web : on « connecte » immédiatement le compte local
    if (p.startsWith('/auth/')) {
      const route = p.slice(6)
      if (req.method === 'GET') {
        log(`webAuth ${route} -> redirection avec code`)
        res.writeHead(302, { Location: `${ORIGIN}/?code=local-code` })
        return res.end()
      }
      await readBody(req)
      log(`webAuth POST ${route}`)
      if (route.startsWith('token/create-guest') || route.startsWith('token/validate-guest')) return send(res, 200, { token: ACCOUNT.token })
      return send(res, 200, { access_token: 'offline-access', refresh_token: 'offline-refresh', token_type: 'Bearer', expires_in: 31536000 })
    }
    if (p.startsWith('/haapi/')) {
      const body = parseBody(await readBody(req))
      const out = haapi(p, body)
      log(`haapi ${req.method} ${p}`)
      return send(res, 200, out)
    }
    if (p.startsWith('/logstash') || p === '/logger') { await readBody(req); return send(res, 200, {}) }

    // Labo de combat : page + API (module labo.js rechargé à chaud)
    if (p === '/labo' || p.startsWith('/labo/')) {
      if (p.startsWith('/labo/api/')) {
        const body = req.method === 'POST' || req.method === 'PUT' ? parseBody(await readBody(req)) : {}
        const out = await labo().api(req.method, p.slice('/labo/api/'.length), q, body)
        return send(res, out && out.error ? (out.status || 400) : 200, out)
      }
      const f = p === '/labo' || p === '/labo/' ? 'index.html' : p.slice('/labo/'.length)
      const file = inside(path.join(ROOT, 'labo'), f)
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: 'not found' })
      return send(res, 200, fs.readFileSync(file), mime(file), { 'Cache-Control': 'no-store' })
    }

    log(`HTTP non géré : ${req.method} ${p}`)
    return send(res, 404, { error: 'not found', path: p })
  } catch (e) {
    log(`ERREUR ${req.method} ${p} : ${e.stack || e.message}`)
    return send(res, 500, { error: e.message })
  }
}

// ------------------------------------------------------------------ Primus (connexion + jeu)
const primus = new Primus(server, { transformer: 'websockets', pathname: '/primus', maxLength: 1024 * 1024 })
const sessions = new Set() // sessions ouvertes (le labo lance le combat dans la plus récente du même visiteur)
primus.authorize((req, done) => sameSite(req) && who(req) ? done() : done({ statusCode: 401, message: "Code d'accès requis" }))
primus.on('connection', spark => {
  const session = game.newSession(spark)
  const w = who(spark.request) || { owner: '?', name: null }
  session.owner = w.owner; session.ownerName = w.name; session.accessId = w.id || null
  session.openedAt = Date.now()
  sessions.add(session)
  spark.on('data', msg => game.handle(session, msg))
  spark.on('end', () => { sessions.delete(session); log(`connexion fermée (${session.mode || '?'})`) })
})

// Module du labo, rechargé quand labo.js change
let laboMod = null, laboMtime = 0
function labo() {
  const f = path.join(ROOT, 'labo.js')
  const mt = fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0
  if (!laboMod || mt !== laboMtime) {
    delete require.cache[require.resolve('./labo')]
    laboMod = require('./labo')
    laboMtime = mt
    laboMod.init({ getGame: () => game, sessions, getClass, loadMapFile, log, ROOT, who: () => visitor.getStore(), access: accessApi,
      assetsVersion: async () => (await getUpstreamConfig()).assetsUrl.split('/assets/')[1] })
  }
  return laboMod
}

// Rechargement à chaud de game.js : les corrections s'appliquent sans redémarrer
let reloadTimer = null
function reloadGame(file) {
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => {
    try {
      const versions = game.versions
      delete require.cache[require.resolve('./game')]
      game = require('./game')
      game.setLogger(log); game.versions = versions; game.getClass = getClass; game.ACCOUNT = ACCOUNT; game.loadMapFile = loadMapFile
      log(`${file} modifié : logique de jeu rechargée`)
    } catch (e) { log(`rechargement impossible (${file}) : ${e.stack || e.message}`) }
  }, 300)
}
for (const f of ['game.js', 'fight.js']) {
  const p = path.join(ROOT, f)
  if (!fs.existsSync(p)) fs.writeFileSync(p, '')
  // Windows signale parfois un changement sans écriture (antivirus, indexation) : on compare la date de modification
  let mtime = fs.statSync(p).mtimeMs
  fs.watch(p, () => { let m = 0; try { m = fs.statSync(p).mtimeMs } catch {} if (m && m !== mtime) { mtime = m; reloadGame(f) } })
}

const ORIGIN = `http://localhost:${PORT}`
// Seulement cette machine : ni le réseau local ni Internet n'atteignent le port directement (LABO_HOTE pour changer)
server.listen(PORT, process.env.LABO_HOTE || '127.0.0.1', () => {
  log(`Labo de combat : ${ORIGIN}/labo   —   jeu : ${ORIGIN}/   (${OFFLINE ? 'hors ligne' : 'graphismes et données mis en cache au premier accès'})`)
  // ouvre le labo dans le navigateur par défaut (Windows), sauf si --sans-navigateur
  if (process.platform === 'win32' && !process.argv.includes('--sans-navigateur'))
    require('child_process').spawn('cmd.exe', ['/c', `start "" "${ORIGIN}/labo"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref()
})

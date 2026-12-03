// KrosLab — application Windows (Electron).
// Lance le serveur du labo dans ce processus (127.0.0.1 seulement), puis l'affiche dans une fenêtre.
// La fenêtre n'a pas accès à Node ; elle n'affiche que le labo ; tout lien extérieur s'ouvre dans le navigateur du PC.
'use strict'
const { app, BrowserWindow, Menu, shell, session, dialog } = require('electron')
const path = require('path')
const net = require('net')

const ROOT = path.join(__dirname, '..')
app.setName('KrosLab')
app.setPath('userData', path.join(app.getPath('appData'), 'KrosLab'))
// Une seule fenêtre : une deuxième ouverture (double-clic sur le raccourci) remet la première au premier plan
const FIRST = app.requestSingleInstanceLock()
if (!FIRST) app.exit(0)

// Port : 8090 de préférence (les réglages de la page sont rangés par adresse, port compris), sinon un port libre
function portFree(port) {
  return new Promise(resolve => {
    const s = net.createServer().once('error', () => resolve(false))
      .once('listening', () => s.close(() => resolve(true))).listen(port, '127.0.0.1')
  })
}
async function choosePort() {
  for (const p of [8090, 8091, 8092, 8093, 8094]) if (await portFree(p)) return p
  return 0 // laissé au système
}

let win = null
async function start() {
  process.env.LABO_APP = '1'
  process.env.LABO_DATA = app.getPath('userData') // %APPDATA%\KrosLab : save\ et labo.log
  process.env.PORT = String(await choosePort())
  const server = require(path.join(ROOT, 'server.js'))
  const port = await server.ready
  const origin = `http://localhost:${port}`
  const local = url => { try { const u = new URL(url); return u.origin === origin } catch { return false } }
  const external = url => { try { const u = new URL(url); if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.href) } catch {} }

  // Aucune autorisation (caméra, notifications, géolocalisation…)
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'clipboard-sanitized-write'))
  session.defaultSession.setPermissionCheckHandler((wc, perm) => perm === 'clipboard-sanitized-write')

  // Navigation : le labo seulement (page et iframe du jeu) ; un lien extérieur part dans le navigateur du PC,
  // une redirection ou une iframe vers un autre site est bloquée. Posé avant la création de la fenêtre.
  app.on('web-contents-created', (e, contents) => {
    contents.setWindowOpenHandler(({ url }) => { if (!local(url)) external(url); return { action: 'deny' } })
    contents.on('will-navigate', (ev, url) => { if (!local(url)) { ev.preventDefault(); external(url) } })
    contents.on('will-frame-navigate', ev => { if (!ev.isMainFrame && !local(ev.url) && ev.url !== 'about:blank') ev.preventDefault() })
    contents.on('will-redirect', (ev, url) => { if (!local(url)) ev.preventDefault() })
    contents.on('will-attach-webview', ev => ev.preventDefault())
  })

  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1000, minHeight: 640, show: false, backgroundColor: '#1d1f1a',
    title: 'KrosLab', icon: path.join(__dirname, 'icon.png'), autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
  })
  win.once('ready-to-show', () => { win.maximize(); win.show() })
  win.on('page-title-updated', e => e.preventDefault())

  // Raccourcis : F5 recharge, F11 plein écran, Ctrl+Maj+I outils de développement
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F5') { win.webContents.reload(); e.preventDefault() }
    else if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault() }
    else if (input.control && input.shift && input.key.toLowerCase() === 'i') { win.webContents.toggleDevTools(); e.preventDefault() }
  })

  await win.loadURL(`${origin}/labo`)
}

Menu.setApplicationMenu(null)
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
if (FIRST) app.whenReady().then(start).catch(e => {
  dialog.showErrorBox('KrosLab', 'Le labo n\'a pas pu démarrer :\n' + (e && (e.stack || e.message) || e))
  app.quit()
})
app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => { try { global.__laboStatesFlush && global.__laboStatesFlush() } catch {} })

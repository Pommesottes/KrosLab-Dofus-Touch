// Attribution automatique des peaux par ressemblance avec l'icône (à coller dans la console de http://localhost:8090/labo).
// Préalable : node outils/peaux_scan.js, puis écrire labo/_peaux_tmp.json = { free: {bouclier, cape, coiffe: [peaux libres]},
// missing: [[gid, iconId, cat, nom]], known: [[gid, iconId, cat, peau]] } (voir CLAUDE.md, « peaux vérifiées »), et le supprimer après.
// Méthode : histogramme teinte × saturation (+ gris) de l'icône et de la peau, similarité cosinus ; candidates limitées aux peaux
// dont le numéro est proche de celles des objets connus voisins (8 gid les plus proches, ±80) ; « évident » = 1re candidate
// au moins 3 fois plus proche que la 2e (ou 2 fois avec un écart ≤ 0,2). Calibré sur les paires connues : ~89 % de réussite,
// et une bonne part des « erreurs » sont des erreurs de DofusBook. Toujours vérifier à l'œil (THUMB : plus grande pièce de la peau).
(async () => {
  const V = (await (await fetch('/config.json')).json()).assetsUrl.split('/assets/')[1]
  const D = await (await fetch('/labo/_peaux_tmp.json?' + Date.now())).json()
  const feat = async url => {
    const im = new Image(); im.src = url; try { await im.decode() } catch { return null }
    const c = document.createElement('canvas'); c.width = im.width; c.height = im.height
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0)
    const d = x.getImageData(0, 0, c.width, c.height).data, h = new Float32Array(76); let t = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b)
      if (mx < 0.15) continue
      const s = (mx - mn) / mx; let hu = 0
      if (mx !== mn) { hu = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4; hu = (hu * 60 + 360) % 360 }
      if (s < 0.15) h[72 + Math.min(3, Math.floor(mx * 4))]++
      else { const f = hu / 15, b0 = Math.floor(f) % 24, w = f - Math.floor(f), sb = s < 0.45 ? 0 : s < 0.75 ? 1 : 2; h[b0 + 24 * sb] += 1 - w; h[(b0 + 1) % 24 + 24 * sb] += w }
      t++
    }
    if (!t) return null
    for (let i = 0; i < 76; i++) h[i] = Math.sqrt(h[i] / t)
    return h
  }
  const sim = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return 1 - s }
  const SK = {}, IC = {}
  const pool = async (list, fn) => { let i = 0; await Promise.all(Array.from({ length: 16 }, async () => { while (i < list.length) await fn(list[i++]) })) }
  await pool([...new Set(Object.values(D.free).flat())], async n => { SK[n] = await feat(`/assets/${V}/skins/characters/${n}.png`) })
  await pool([...new Set(D.missing.map(m => m[1]))], async n => { IC[n] = await feat(`/assets/${V}/gfx/items/${n}.png`) })
  const K = D.known.slice()
  const win = gid => { const near = K.map(x => [Math.abs(x[0] - gid), x[3]]).sort((a, b) => a[0] - b[0]).slice(0, 8).map(x => x[1]); return [Math.min(...near) - 80, Math.max(...near) + 80] }
  const props = []
  for (const [gid, icon, cat] of D.missing) {
    if (!IC[icon]) continue
    const [lo, hi] = win(gid)
    const sc = D.free[cat].filter(n => n >= lo && n <= hi && SK[n]).map(n => [n, sim(IC[icon], SK[n])]).sort((a, b) => a[1] - b[1])
    if (sc.length) props.push({ gid, icon, skin: sc[0][0], d1: sc[0][1], m: sc[1] ? (sc[1][1] + 1e-3) / (sc[0][1] + 1e-3) : 9 })
  }
  props.sort((a, b) => b.m - a.m)
  const taken = new Set(); window.ACC = []; window.DOUBT = []
  for (const p of props) ((p.m >= 3 || (p.m >= 2 && p.d1 <= 0.2)) && !taken.has(p.skin) ? (taken.add(p.skin), ACC) : DOUBT).push(p)
  window.THUMB = async n => {
    const j = await (await fetch(`/assets/${V}/skins/characters/${n}.json`)).json()
    const g = Object.values(j.symbols).filter(s => s.isGraphic && s.sw).sort((a, b) => b.sw * b.sh - a.sw * a.sh)[0]
    const im = new Image(); im.src = `/assets/${V}/skins/characters/${n}.png`; await im.decode()
    const c = document.createElement('canvas'); c.width = g.sw; c.height = g.sh
    c.getContext('2d').drawImage(im, g.sx, g.sy, g.sw, g.sh, 0, 0, g.sw, g.sh); return c.toDataURL()
  }
  console.log(ACC.length, 'évidentes,', DOUBT.length, 'douteuses')
})()

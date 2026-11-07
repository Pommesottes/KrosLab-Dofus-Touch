// 2. Relit ces fiches (copie dans pages/) et ne garde que la liste « Monstres présents » de chaque salle -> papycha_salles2.json
// relit les fiches avec salles, en ne gardant que la liste « Monstres présents » de chaque salle (noms + images)
const fs = require('fs'), path = require('path'); const H = { headers: { 'User-Agent': 'labo-local/1.0' } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const get = async u => { for (let i = 0; i < 4; i++) { try { const r = await fetch(u, H); if (r.status === 200) return await r.text() } catch (e) {} await sleep(3000) } return null }
const strip = s => s.replace(/<[^>]+>/g, '').replace(/&#8217;|&rsquo;/g, '’').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const dir = path.join(__dirname, 'pages'); fs.mkdirSync(dir, { recursive: true })
;(async () => {
  const prev = JSON.parse(fs.readFileSync(path.join(__dirname, 'papycha_salles.json'), 'utf8'))
  const out = [], failed = []
  for (const p of prev) {
    const file = path.join(dir, p.url.replace(/\/$/, '').split('/').pop() + '.html')
    let h = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    if (!h) { h = await get(p.url); await sleep(800); if (h) fs.writeFileSync(file, h) }
    if (!h) { failed.push(p.url); continue }
    const rooms = []
    for (const sec of h.split('<section class="pcd-room').slice(1)) {
      const body = sec.split('</section>')[0]
      const t = strip((body.match(/pcd-room__title">([\s\S]*?)<\/h3>/) || [])[1] || '')
      const ul = (body.match(/pcd-room__monsters[\s\S]*?<ul>([\s\S]*?)<\/ul>/) || [])[1] || ''
      const mons = [...ul.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => ({ id: Number((m[1].match(/monsters\/\d+\/(\d+)\.png/) || [])[1]) || null, name: strip((m[1].match(/<span>([\s\S]*?)<\/span>/) || [])[1] || '') }))
      if (mons.length) rooms.push({ title: t, monsters: mons })
    }
    out.push({ url: p.url, rooms }); process.stdout.write('.')
  }
  fs.writeFileSync(path.join(__dirname, 'papycha_salles2.json'), JSON.stringify(out, null, 1))
  console.log('\nOK', out.length, 'échecs', failed.join(' '))
})()

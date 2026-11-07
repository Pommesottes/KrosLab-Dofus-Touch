// 1. Parcourt papycha.fr et garde les fiches qui ont des salles (pcd-room) -> papycha_salles.json (à côté de ce script)
const fs=require('fs'),path=require('path');const H={headers:{'User-Agent':'labo-local/1.0'}}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const get=async u=>{for(let i=0;i<3;i++){try{const r=await fetch(u,H);if(r.status===200)return await r.text();if(r.status===404)return null}catch(e){}await sleep(2000)}return null}
const strip=s=>s.replace(/<[^>]+>/g,'').replace(/&#8217;|&rsquo;/g,'’').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim()
;(async()=>{
 const home=await get('https://papycha.fr/')
 const all=new Set([...home.matchAll(/href="(https:\/\/papycha\.fr\/[^"#?]+\/)"/g)].map(m=>m[1]))
 const index=[...all].filter(u=>/\/donjons?(-nv|-de)[^/]*\/$|\/donjons\/$/.test(u))
 const pages=new Set()
 for(const u of index){const h=await get(u);await sleep(500);if(!h)continue;for(const m of h.matchAll(/href="(https:\/\/papycha\.fr\/[^"#?]+\/)"/g))all.add(m[1])}
 for(const u of all){if(/\/quetes\/|succes|chemin-du|barre-de|concours|\/donjons?(-nv|-de)|\/donjons\/$|\/category\/|\/tag\/|\/author\//.test(u))continue;pages.add(u)}
 console.log('pages candidates',pages.size)
 const out=[]
 for(const u of pages){const h=await get(u);await sleep(700);if(!h||!h.includes('pcd-room'))continue
  const title=strip((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)||[])[1]||u)
  const rooms=[];for(const sec of h.split('<section class="pcd-room').slice(1)){const t=strip((sec.match(/pcd-room__title">([\s\S]*?)<\/h3>/)||[])[1]||'');const mons=[...sec.matchAll(/monsters\/200\/(\d+)\.png[\s\S]*?<span>([\s\S]*?)<\/span>/g)].map(m=>({id:Number(m[1]),name:strip(m[2])}));if(mons.length)rooms.push({title:t,monsters:mons})}
  const upd=strip((h.match(/Dernière mise à jour le ([^<]{4,40})/)||[])[1]||'')
  out.push({url:u,title,maj:upd,rooms});process.stdout.write('.')}
 fs.writeFileSync(path.join(__dirname,'papycha_salles.json'),JSON.stringify(out,null,1))
 console.log('\nfiches avec salles',out.length,'salles',out.reduce((n,d)=>n+d.rooms.length,0))
})().catch(e=>console.log('ERR',e.message))

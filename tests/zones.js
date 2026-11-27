const CELL_POS = []; { let sx = 0, sy = 0, cell = 0; for (let a = 0; a < 20; a++) { for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sx++; for (let b = 0; b < 14; b++) CELL_POS[cell++] = { x: sx + b, y: sy + b }; sy-- } }
const fight = require('../fight.js')
fight.init({ T: (t, o) => o, dist: () => 0, cellPos: c => CELL_POS[c], coordToCell: (x, y) => CELL_POS.findIndex(p => p && p.x === x && p.y === y), getClass: async () => ({}), log() {}, info() {}, statsMessage: async () => ({}), parseLook: () => ({}) })
const caster = { cell: 300 - 28 * 3 }, target = 300
for (const z of ['Q2', '+2', '#2', '*2', 'V3', 'U2', 'D2', 'W1', 'C3,2', '-2', '/3', 'l3', 'R1,2']) {
  const cells = fight._zoneCells({}, caster, target, z)
  const t = CELL_POS[target]
  const grid = []; for (let y = -3; y <= 3; y++) { let r = ''; for (let x = -3; x <= 3; x++) { const c = CELL_POS.findIndex(p => p && p.x === t.x + x && p.y === t.y + y); r += c === target ? (cells.includes(c) ? '@' : 'o') : cells.includes(c) ? '#' : '.' } grid.push(r) }
  console.log(z, cells.length, '(lanceur', JSON.stringify(CELL_POS[caster.cell]), 'cible', JSON.stringify(t) + ')\n' + grid.join('\n'))
}

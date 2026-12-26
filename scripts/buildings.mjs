// A contact sheet of every building, at each age it changes with, drawn through
// the same calls the game uses: its yard and shadow flat on the ground, then
// the building standing on it. `npm run buildings` writes shots/buildings.png.
// Architecture is much easier to judge on one sheet than one village at a time.
//
//   node scripts/buildings.mjs [out.png] [kinds,comma,separated] [zoom]
//
// `site` among the kinds adds buildings part-way up; GAME=path/to/index.html
// draws from another build, which is how a before-and-after pair is made.
import { chromium } from 'playwright'
import { resolve } from 'path'
import fs from 'fs'
const b = await chromium.launch(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : {})
const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
p.on('pageerror', e => console.log('PAGE EXCEPTION:', e.message))
await p.goto('file://' + resolve(process.env.GAME || 'dist/index.html') + '?map=classic')
await p.waitForFunction(() => !!window.__game)
const only = process.argv[3] ? process.argv[3].split(',') : null
const zoom = Number(process.argv[4] || 3)
const png = await p.evaluate(async ({ only, zoom }) => {
  const G = window.__game, S = G.sprites, B = G.BUILDINGS
  const TILT = 0.55
  // [kind, draw name, ages to show]
  const ALL = [
    ['house', 'drawHouse', [1, 2]], ['towncenter', 'drawTC', [1, 2, 3]], ['barracks', 'drawBarracks', [1, 2, 3]],
    ['mill', 'drawMill', [2]], ['lumbercamp', 'drawLumberCamp', [2]], ['miningcamp', 'drawMiningCamp', [2]],
    ['archeryrange', 'drawArcheryRange', [2]], ['stable', 'drawStable', [2]], ['watchtower', 'drawWatchtower', [2]],
    ['siegeworkshop', 'drawSiegeWorkshop', [3]], ['church', 'drawChurch', [3]], ['ministry', 'drawMinistry', [3]],
    ['abbeymill', 'drawAbbeyMill', [2]], ['kingsbarracks', 'drawKingsBarracks', [2]], ['guildhall', 'drawGuildhall', [3]],
    ['whitekeep', 'drawWhiteKeep', [3]], ['chamberofcommerce', 'drawChamberOfCommerce', [2]],
    ['cavalryschool', 'drawCavalrySchool', [2]], ['royalvineyard', 'drawRoyalVineyard', [3]], ['redpalace', 'drawRedPalace', [3]],
    ['farm', 'drawFarm', [2]], ['wall', 'drawWall', [2]], ['gate', 'drawGate', [2]],
  ]
  const cells = []
  for (const [kind, fn, ages] of ALL) {
    if (only && !only.includes(kind)) continue
    for (const age of ages) cells.push({ kind, fn, age })
  }
  // building sites, part-way up: `site` in the list of kinds asks for these
  if (!only || only.includes('site')) {
    for (const [kind, p] of [['house', 0.1], ['house', 0.45], ['house', 0.8], ['barracks', 0.3], ['barracks', 0.7], ['whitekeep', 0.5], ['wall', 0.5], ['gate', 0.6]]) {
      cells.push({ kind, fn: 'drawSite', age: 2, site: p })
    }
  }
  // some stand a good deal taller than others: each row is as tall as its tallest
  const TALL = { whitekeep: 185, redpalace: 205, church: 140, ministry: 128, kingsbarracks: 124, towncenter: 124, watchtower: 112 }
  const CW = 150 * zoom
  const cols = Math.min(cells.length, 5)
  const rows = Math.ceil(cells.length / cols)
  const rowH = [], rowY = [0]
  for (let r = 0; r < rows; r++) {
    rowH[r] = Math.max(...cells.slice(r * cols, r * cols + cols).map(cell => (cell.site === undefined && TALL[cell.kind]) || 104)) * zoom
    rowY[r + 1] = rowY[r] + rowH[r]
  }
  const c = document.createElement('canvas')
  c.width = cols * CW; c.height = rowY[rows]
  const x = c.getContext('2d')
  x.fillStyle = '#7B9052'
  x.fillRect(0, 0, c.width, c.height)
  cells.forEach((cell, i) => {
    const bd = B[cell.kind]
    const row = Math.floor(i / cols), CH = rowH[row]
    const cx = (i % cols) * CW + CW / 2 - 16 * zoom, cy = rowY[row] + CH - 16 * zoom
    const e = {
      id: 7 + i, kind: cell.kind, team: i % 5 === 4 ? 1 : 0, x: 0, y: 0, r: bd.r, hp: bd.hp, maxHp: bd.hp, seed: 12 + i * 7,
      complete: cell.site === undefined, progress: cell.site, garrison: cell.kind === 'watchtower' ? 2 : 0, queue: [], angle: 0, crop: 0.8,
    }
    x.save()
    x.translate(cx, cy)
    x.scale(zoom, zoom)
    // the ground under it, as the tiles bake it: flat in the tilted plane
    if (cell.kind !== 'wall' && cell.kind !== 'gate' && cell.kind !== 'farm' && cell.site === undefined) {
      x.save(); x.scale(1, TILT)
      if (S.yardDecal) S.yardDecal(x, e)
      else S.groundDecal(x, e, bd.foot * 0.62, 34 * (bd.art ? bd.foot / bd.art : 1)) // a build from before yardDecal
      x.restore()
    }
    if (cell.kind === 'farm') { x.save(); x.scale(1, TILT); S.drawFarm(x, e, 0.4); x.restore() }
    else {
      const k = bd.art ? bd.foot / bd.art : 1
      x.save(); x.scale(k, k)
      S.setDecals(false)
      if (cell.fn === 'drawSite') S.drawSite(x, e)
      else if (cell.fn === 'drawWall') {
        // a run of fence: along, then away up the slope, as it is laid in the game
        const run = []
        for (let j = -3; j <= 1; j++) run.push([j * 16, 0])
        for (let j = 1; j <= 3; j++) run.push([16 + j * 11, -j * 11 * TILT])
        run.sort((a, b) => a[1] - b[1])
        run.forEach(([wx, wy], j) => S.drawWall(x, { ...e, x: wx, y: wy, seed: e.seed + j * 5 }))
      } else if (cell.fn === 'drawGate') {
        S.drawGate(x, { ...e, x: -30, angle: 0 }, 0.4, false)
        S.drawGate(x, { ...e, x: 8, angle: Math.PI / 4 }, 0.4, false)
        S.drawGate(x, { ...e, x: 36, angle: Math.PI / 2 }, 0.4, true)
      } else if (['drawHouse', 'drawTC', 'drawBarracks', 'drawMill'].includes(cell.fn)) S[cell.fn](x, e, 0.4, cell.age)
      else S[cell.fn](x, e, 0.4)
      S.setDecals(true)
      if (S.baseSkirt && cell.kind !== 'wall' && cell.kind !== 'gate' && cell.site === undefined) S.baseSkirt(x, e, (bd.art ?? bd.foot) * 0.52)
      x.restore()
    }
    x.restore()
    x.font = `600 ${Math.round(4.6 * zoom)}px system-ui`
    x.fillStyle = 'rgba(30, 42, 24, 0.85)'
    x.fillText(`${bd.name}${cell.site !== undefined ? ' · ' + Math.round(cell.site * 100) + '% built' : cell.fn === 'drawHouse' || cell.fn === 'drawTC' || cell.fn === 'drawBarracks' ? ' · age ' + cell.age : ''}`, (i % cols) * CW + 8, rowY[row] + 6 * zoom)
    // a villager's height for scale
    x.fillStyle = 'rgba(30, 42, 24, 0.35)'
    x.fillRect((i % cols) * CW + 10, rowY[row] + CH - 12 - 22 * zoom, 2, 22 * zoom)
  })
  return c.toDataURL('image/png')
}, { only, zoom })
fs.writeFileSync(process.argv[2] ?? 'shots/buildings.png', Buffer.from(png.split(',')[1], 'base64'))
await b.close()

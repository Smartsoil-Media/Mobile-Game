// How long does a frame take, and a tick? Run against the built game:
//
//   npm run build && npm run perf            (PW_EXECUTABLE=/path/to/chromium if needed)
//
// Headless Chromium rasterises in software, so these are worst-case numbers —
// a phone's GPU copies sprites far faster — but they move the same way real
// ones do, and they are the same from one run to the next, which is what makes
// them useful for telling whether a change helped.
//
// It also checks the things the renderer and the simulation promise: that only
// what is on screen is drawn, that nearly all of it comes out of the atlas,
// that the caches stay inside their budgets, and that two runs of the same
// battle agree to the bit.
import { chromium } from '@playwright/test'
import { resolve } from 'node:path'

const GAME = 'file://' + resolve(process.env.GAME || 'dist/index.html')
const browser = await chromium.launch({
  ...(process.env.PW_EXECUTABLE ? { executablePath: process.env.PW_EXECUTABLE } : {}),
})
const fail = msg => { console.error('PERF CHECK FAILED: ' + msg); process.exitCode = 1 }

async function open(map) {
  const page = await browser.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true })
  page.on('pageerror', e => fail('page exception: ' + e.message))
  await page.goto(`${GAME}?map=${map}`)
  await page.waitForTimeout(300)
  return page
}

// ---- frames ----
const page = await open('classic')
await page.evaluate(() => { window.__game.pinScale(2); window.__game.start() })
await page.waitForTimeout(1200)

async function measure(label) {
  const r = await page.evaluate(() => {
    const G = window.__game
    const was = G.state.speed
    G.setSpeed(0)
    G.paintCost(40) // let the atlas and the ground fill before timing anything
    const ms = Math.min(G.paintCost(40), G.paintCost(40))
    G.setSpeed(was)
    return { ms, ents: G.state.ents.length, ...G.renderStats() }
  })
  console.log(`${label.padEnd(26)} ${r.ms.toFixed(1).padStart(5)} ms/frame   ` +
    `${String(r.drawn).padStart(3)} drawn of ${r.ents} (${r.baked} copied from a kept picture, ${r.live} painted)`)
  return r
}

const opening = await measure('opening view')
if (opening.culled < 1) fail('nothing was culled at the opening zoom')
if (opening.drawn >= opening.ents) fail('everything on the map was drawn')

await page.evaluate(() => {
  const s = window.__game.state
  for (const f of s.fog) f.explored.fill(1)
  s.camera.zoom = 0.4; s.camera.x = s.world.w / 2; s.camera.y = s.world.h / 2
})
await page.waitForTimeout(700)
await measure('whole map, zoomed out')

await page.evaluate(() => {
  const G = window.__game, s = G.state
  const tc = s.ents.find(e => e.kind === 'towncenter' && e.team === 0)
  const kinds = ['house', 'house', 'house', 'barracks', 'archeryrange', 'stable', 'mill', 'lumbercamp', 'miningcamp',
    'church', 'watchtower', 'house', 'house', 'siegeworkshop', 'house', 'house']
  let placed = 0
  for (let ring = 1; ring < 9 && placed < kinds.length * 2; ring++) {
    for (let a = 0; a < 14 && placed < kinds.length * 2; a++) {
      const k = kinds[placed % kinds.length]
      const x = Math.round((tc.x + Math.cos(a * 0.449) * ring * 70) / 16) * 16
      const y = Math.round((tc.y + Math.sin(a * 0.449) * ring * 70) / 16) * 16
      if (!G.canPlaceAt(k, x, y)) continue
      const e = s.byId.get(G.spawn(k, 0, x, y)); e.complete = true; e.hp = e.maxHp
      placed++
    }
  }
  const mix = ['swordsman', 'spearman', 'archer', 'knight', 'scout', 'villager', 'mangonel']
  const cx = s.world.w / 2, cy = s.world.h / 2
  for (let i = 0; i < 90; i++) {
    G.spawn(mix[i % mix.length], 0, cx - 120 + (i % 10) * 16, cy - 60 + Math.floor(i / 10) * 16)
    G.spawn(mix[i % mix.length], 1, cx + 60 + (i % 10) * 16, cy - 60 + Math.floor(i / 10) * 16)
  }
  s.camera.zoom = 1.0; s.camera.x = cx; s.camera.y = cy
})
await page.waitForTimeout(4000) // the armies meet, and every pose they strike gets baked
const battle = await measure('battle, 170 units')
if (battle.baked < battle.drawn * 0.8) fail(`only ${battle.baked} of ${battle.drawn} came out of the atlas`)
if (battle.atlas.thrift !== 1) fail('the atlas ran out of room in an ordinary battle')
if (battle.ground.pixels > 9.5e6) fail('the ground tiles are over budget: ' + battle.ground.pixels)

await page.evaluate(() => {
  const s = window.__game.state
  const tc = s.ents.find(e => e.kind === 'towncenter' && e.team === 0)
  s.camera.zoom = 1.3; s.camera.x = tc.x; s.camera.y = tc.y
})
await page.waitForTimeout(700)
const village = await measure('village, 30 buildings')
// a building's body is painted once and kept: a village at rest repaints none
if (village.halls.halls < 8) fail(`only ${village.halls.halls} buildings have a body kept`)
if (village.halls.painted !== 0) fail(`${village.halls.painted} buildings were repainted in a frame where nothing changed`)
if (village.halls.mp > 12.5) fail('the building bodies are over budget: ' + village.halls.mp + ' MP')
await page.close()

// ---- ticks, and whether they are still deterministic ----
async function march(map) {
  const pg = await open(map)
  const r = await pg.evaluate(() => {
    const G = window.__game, s = G.state
    G.setSpeed(0); G.start() // nothing runs but what is stepped by hand below
    const mix = ['swordsman', 'spearman', 'archer', 'knight', 'scout', 'villager', 'mangonel', 'monk', 'trebuchet']
    const a = s.ents.find(e => e.kind === 'towncenter' && e.team === 0)
    const b = s.ents.find(e => e.kind === 'towncenter' && e.team === 1)
    const mine = [], theirs = []
    for (let i = 0; i < 80; i++) {
      mine.push(s.byId.get(G.spawn(mix[i % mix.length], 0, a.x + 80 + (i % 10) * 16, a.y + 90 + Math.floor(i / 10) * 16)))
      theirs.push(s.byId.get(G.spawn(mix[i % mix.length], 1, b.x - 80 - (i % 10) * 16, b.y - 90 - Math.floor(i / 10) * 16)))
    }
    // two hosts marching at each other across the whole map, through the woods
    G.commandMove(mine, b.x, b.y)
    for (const u of theirs) { u.state = 'attackmove'; u.tx = a.x; u.ty = a.y }
    const sums = []
    const t0 = performance.now()
    for (let k = 0; k < 9; k++) { G.tickCost(100); sums.push(G.checksum()) }
    return { ms: (performance.now() - t0) / 900, ents: s.ents.length, sums }
  })
  await pg.close()
  return r
}
for (const map of ['classic', '7']) {
  const one = await march(map), two = await march(map)
  console.log(`${('tick, map ' + map).padEnd(26)} ${one.ms.toFixed(2).padStart(5)} ms/tick    160 units marching, ${one.ents} entities left`)
  if (one.sums.join() !== two.sums.join()) fail(`two runs of the same battle on map ${map} disagree`)
}

// ---- the resolution governor ----
// It can't be watched working here — headless holds its sixty frames — so it
// is fed frames at the pace a struggling phone would produce them instead.
{
  const pg = await open('classic')
  const g = await pg.evaluate(() => {
    const G = window.__game
    G.start()
    const native = G.renderStats().scale
    const struggling = G.governed(40, 900, true)   // 25 fps, and fewer pixels help
    const recovered = G.governed(12, 12000, true)  // then headroom, for long enough to trust it
    G.pinScale(0)
    const capped = G.governed(33.3, 900, false)    // low-power mode: 30 fps whatever is drawn
    return { native, struggling, recovered, capped }
  })
  await pg.close()
  console.log(`${'canvas scale'.padEnd(26)} ${g.native} native, ${g.struggling} when struggling, ` +
    `${g.recovered} once recovered, ${g.capped} when capped at 30 fps`)
  if (!(g.struggling < g.native)) fail('the governor did not give up sharpness for frame rate')
  if (g.recovered !== g.native) fail('the governor never climbed back to full sharpness')
  if (g.capped !== g.native) fail('the governor threw sharpness away on a device that is merely capped')
}

await browser.close()
if (!process.exitCode) console.log('PERF CHECKS PASSED')

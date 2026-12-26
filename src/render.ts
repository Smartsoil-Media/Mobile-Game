// Camera + world rendering.
//
// A frame is put together in layers, cheapest first:
//   ground     baked tiles (ground.ts) — the meadow, the stream bed, the shade
//   on it      building plots, fields, the shadows of things that move
//   standing   everything upright, back to front, mostly straight out of the
//              sprite atlas (atlas.ts / baked.ts)
//   over it    arrows, dust, fog, and the marks the player's own hand leaves
// Only what the camera can see is touched at all.
import { Game, Ent, CivId, BUILDINGS, BANNERS, PLACE_SNAP, TILE, TILT, dist, isUnit, isBuilding, len } from './data'
import { isVisibleToPlayer, canPlaceAt, placementCells, wallLinePoints, fogIndex } from './world'
import { inWater } from './nav'
import {
  drawTree, drawMine, drawBush, drawQuarry, drawDeer, drawSheep, drawCrag, drawCroc, drawTC, drawHouse, drawBarracks,
  drawLumberCamp, drawMiningCamp, drawMill, drawStable, drawFarm, drawWatchtower, drawArcheryRange, drawSite,
  drawWall, drawGate, setDecals, baseSkirt, lean, setLayer, lookOf,
  drawAbbeyMill, drawKingsBarracks, drawGuildhall, drawWhiteKeep,
  drawChamberOfCommerce, drawCavalrySchool, drawRoyalVineyard, drawRedPalace,
  drawVillager, drawSwordsman, drawSpearman, drawArcher, drawScout, drawKnight,
  drawRelic, drawChurch, drawMinistry, drawMonk,
  drawSiegeWorkshop, drawMangonel, drawTrebuchet, drawMuster,
} from './sprites'
import { Sprite, atlasFrame, atlasGeneration, atlasRes, atlasClear, stamp } from './atlas'
import { bakedSprite, stampBaked, leanOf, shadeSprite, reach } from './baked'
import { Hall, hallsFrame, hallBody, hallsClear, hallKept, hallsIdle, hallsSweep, hallSettle } from './halls'
import { drawGround, groundBusy, streamTangent, View, Lens } from './ground'
import { stirEffects, drawGroundEffects, drawAirEffects } from './effects'

// Profiling: phases named in `skip` are left out of the frame, so a harness can
// time a frame with and without one and read its cost off the difference.
// Empty in normal play, where the checks cost nothing worth measuring.
export const skip = new Set<string>()

/** What the last frame actually drew — for the debug readout and the playtest. */
export const frameStats = { drawn: 0, baked: 0, live: 0, culled: 0 }

// Which kit a soldier wears. The civs are settled at Begin, after the world is
// dealt, so this is read at draw time rather than stamped onto the unit.
function civOf(g: Game, e: Ent): CivId {
  return g.civs[e.team] ?? 'english'
}

// ---- fog of war ----
// A tiny image, one pixel per fog cell, stretched over the world so the
// browser's own filtering gives it soft cloudy edges. Each cell eases toward
// where it should be rather than snapping, so ground comes out of the dark as
// a scout rides in instead of being switched on a square at a time.
const DARK = 0.97   // never seen
const DIM = 0.44    // seen once, not watched now
let fogCanvas: HTMLCanvasElement | null = null
let fogImg: ImageData | null = null
let fogShown: Float32Array | null = null  // what is on screen now
let fogWant: Float32Array | null = null   // where it is easing to
let fogRaw: Float32Array | null = null
let fogOf: unknown = null
let fogSeenT = -1
let fogSettled = false
let fogClock = -1

function drawFog(ctx: CanvasRenderingContext2D, g: Game, time: number, view: View, lens: Lens): void {
  const fog = g.fog[g.me]
  const { w, h, explored, visible } = fog
  // one cell of border all round, solid dark, so the world's edge is fog too
  const W = w + 2, H = h + 2
  let fresh = false
  if (!fogCanvas || fogCanvas.width !== W || fogCanvas.height !== H) {
    fogCanvas = document.createElement('canvas')
    fogCanvas.width = W
    fogCanvas.height = H
    fogImg = null
  }
  const fctx = fogCanvas.getContext('2d')!
  if (!fogImg || !fogShown || !fogWant || !fogRaw || fogOf !== fog) {
    fogImg = fctx.createImageData(W, H)
    fogShown = new Float32Array(w * h)
    fogWant = new Float32Array(w * h)
    fogRaw = new Float32Array(w * h)
    fogOf = fog
    fresh = true
    const d = fogImg.data
    for (let i = 0; i < W * H; i++) { const o = i * 4; d[o] = 30; d[o + 1] = 42; d[o + 2] = 26; d[o + 3] = 255 }
  }
  const dt = fogClock < 0 ? 0 : Math.max(0, Math.min(0.1, time - fogClock))
  fogClock = time
  // g.visionT counts down and is reset on each recompute, so it going UP is the
  // tell that sight has moved and the cells have somewhere new to ease toward
  if (g.visionT > fogSeenT || fresh) {
    fogSettled = false
    for (let i = 0; i < w * h; i++) fogRaw[i] = explored[i] ? (visible[i] ? 0 : DIM) : DARK
    // Sight is worked out in squares, and squares stretched up to the screen
    // show their corners. Feathering each cell into its neighbours before the
    // stretch is what turns a staircase into a bank of cloud.
    for (let y = 0; y < h; y++) {
      const ya = y > 0 ? y - 1 : y, yb = y < h - 1 ? y + 1 : y
      for (let x = 0; x < w; x++) {
        const xa = x > 0 ? x - 1 : x, xb = x < w - 1 ? x + 1 : x
        fogWant[y * w + x] = y === 0 || y === h - 1 || x === 0 || x === w - 1 ? 1 // the rim stays dark
          : (fogRaw[ya * w + xa] + fogRaw[ya * w + xb] + fogRaw[yb * w + xa] + fogRaw[yb * w + xb] +
            2 * (fogRaw[ya * w + x] + fogRaw[yb * w + x] + fogRaw[y * w + xa] + fogRaw[y * w + xb]) +
            4 * fogRaw[y * w + x]) / 16
      }
    }
  }
  fogSeenT = g.visionT
  if (!fogSettled) {
    const d = fogImg.data
    const k = fresh ? 1 : Math.min(1, dt * 7)
    let moving = false
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        const want = fogWant[i]
        let a = fogShown[i]
        if (a !== want) {
          a += (want - a) * k
          if (Math.abs(want - a) < 0.004) a = want; else moving = true
          fogShown[i] = a
        }
        const o = ((y + 1) * W + x + 1) * 4
        // mottled, so the dark has weather in it rather than being a flat slab,
        // and sinking toward the colour of the world's edge as it deepens
        const n = ((i * 2654435761) >>> 24) / 255
        const deep = Math.max(0, (a - DIM) / (1 - DIM))
        d[o] = 46 + n * 8 - deep * 16
        d[o + 1] = 58 + n * 8 - deep * 14
        d[o + 2] = 56 + n * 6 - deep * 26
        d[o + 3] = Math.round(Math.min(1, a) * 255)
      }
    }
    fctx.putImageData(fogImg, 0, 0)
    fogSettled = !moving
  }
  // Stretching the fog over the screen is one of the dearest things in the
  // frame, and over a lit village most of what it paints is nothing at all. The
  // stretch blends each spot from the four cells around it, so wherever all
  // four are clear the result is clear and can be skipped: the fog is laid in
  // strips, row by row, only where there is some.
  const d = fogImg.data
  const C = 32
  const i0 = Math.max(0, Math.floor(view.x0 / C + 0.5)), i1 = Math.min(W - 2, Math.floor(view.x1 / C + 0.5))
  const j0 = Math.max(0, Math.floor(view.y0 / C + 0.5)), j1 = Math.min(H - 2, Math.floor(view.y1 / C + 0.5))
  ctx.imageSmoothingEnabled = true
  for (let j = j0; j <= j1; j++) {
    const Y0 = Math.round(lens.d * (j - 0.5) * C + lens.f), Y1 = Math.round(lens.d * (j + 0.5) * C + lens.f)
    let run = -1
    for (let i = i0; i <= i1 + 1; i++) {
      const o = (j * W + i) * 4 + 3
      const some = i <= i1 && (d[o] | d[o + 4] | d[o + W * 4] | d[o + W * 4 + 4]) !== 0
      if (some) { if (run < 0) run = i; continue }
      if (run < 0) continue
      // cells run..i-1 have fog in them: draw that strip, with a cell to spare
      // all round so the blend at its edges is the true one, and clip the spare off
      const X0 = Math.round(lens.a * (run - 0.5) * C + lens.e), X1 = Math.round(lens.a * (i - 0.5) * C + lens.e)
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.beginPath()
      ctx.rect(X0, Y0, X1 - X0, Y1 - Y0)
      ctx.clip()
      ctx.setTransform(lens.a, 0, 0, lens.d, lens.e, lens.f)
      ctx.drawImage(fogCanvas, run, j, i - run + 1, 2, (run - 1) * C, (j - 1) * C, (i - run + 1) * C, 2 * C)
      ctx.restore()
      run = -1
    }
  }
}

// ---- the stream's moving parts: glints on the current, reeds in the wind ----
// (its bed is part of the ground and is baked with it)
function drawStreams(ctx: CanvasRenderingContext2D, g: Game, time: number, view: View): void {
  if (!g.streams.length) return
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (const s of g.streams) {
    // only the reach of the stream that is on screen
    let i0 = 0, i1 = s.pts.length - 1
    while (i0 < i1 && s.pts[i0 + 1].y < view.y0 - 40) i0++
    while (i1 > i0 && s.pts[i1 - 1].y > view.y1 + 40) i1--
    if (i1 <= i0) continue
    let seen = false
    for (let i = i0; i <= i1; i++) {
      if (s.pts[i].x > view.x0 - s.w - 40 && s.pts[i].x < view.x1 + s.w + 40) { seen = true; break }
    }
    if (!seen) continue
    const path = (off: number): void => {
      ctx.beginPath()
      ctx.moveTo(s.pts[i0].x + off, s.pts[i0].y)
      for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(s.pts[i].x + off, s.pts[i].y)
    }
    // the dash pattern is measured from the head of the path, so its phase is
    // corrected for however much of the stream was skipped above the screen
    let skipped = 0
    for (let i = 1; i <= i0; i++) skipped += len(s.pts[i].x - s.pts[i - 1].x, s.pts[i].y - s.pts[i - 1].y)
    // glints riding the current: short bright dashes, each lane at its own
    // pace, so they read as light on moving water and not as marks on a road
    const lanes: [number, number, number, number, number, number][] = [
      // offset across, dash, gap, speed, phase, alpha
      [-0.26, 5, 83, 22, 0, 0.55], [-0.06, 7, 131, 31, 40, 0.5], [0.12, 4, 97, 26, 75, 0.45], [0.29, 6, 151, 19, 20, 0.5],
    ]
    ctx.lineWidth = 1.7
    for (const [off, dash, gap, speed, phase, alpha] of lanes) {
      ctx.strokeStyle = `rgba(240, 249, 253, ${alpha})`
      path(s.w * off)
      ctx.setLineDash([dash, gap]); ctx.lineDashOffset = skipped - time * speed + phase; ctx.stroke()
    }
    ctx.setLineDash([])
  }
  const inView = (x: number, y: number, m: number): boolean =>
    x > view.x0 - m && x < view.x1 + m && y > view.y0 - m && y < view.y1 + m
  // one clump of reeds with cattail heads (shared by banks and ford framing)
  const reedClump = (bx: number, by: number, seed: number, sc = 1) => {
    const sway = Math.sin(time * 1.1 + seed) * 1.6 * sc
    ctx.strokeStyle = '#5E8A4E'
    ctx.lineWidth = 1.6 * sc
    ctx.beginPath()
    ctx.moveTo(bx, by); ctx.quadraticCurveTo(bx - 2 * sc, by - 9 * sc, bx - 3 * sc + sway, by - 15 * sc)
    ctx.moveTo(bx + 3 * sc, by); ctx.quadraticCurveTo(bx + 3 * sc, by - 10 * sc, bx + 5 * sc + sway, by - 17 * sc)
    ctx.moveTo(bx - 3 * sc, by); ctx.quadraticCurveTo(bx - 5 * sc, by - 7 * sc, bx - 8 * sc + sway, by - 11 * sc)
    ctx.stroke()
    ctx.fillStyle = '#8B6A4A'
    ctx.beginPath(); ctx.ellipse(bx - 3 * sc + sway, by - 15 * sc, 1.6 * sc, 3.4 * sc, 0.15, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.ellipse(bx + 5 * sc + sway, by - 17 * sc, 1.4 * sc, 3 * sc, -0.1, 0, Math.PI * 2); ctx.fill()
  }
  for (const f of g.fords) {
    if (!inView(f.x, f.y, f.r * 2 + 40)) continue
    const { tx, ty } = streamTangent(g, f.x, f.y)
    const sw = g.streams[0]?.w ?? 46
    const nx = -ty, ny = tx
    // ripple feathers where the current meets the shallows
    ctx.strokeStyle = 'rgba(240, 248, 252, 0.5)'
    ctx.lineWidth = 1.3
    for (const dir of [-1, 1]) {
      const breathe = Math.sin(time * 1.7 + dir + f.x) * 2
      const cx = f.x + tx * dir * (f.r * 0.8 + breathe)
      const cy = f.y + ty * dir * (f.r * 0.8 + breathe)
      ctx.beginPath()
      ctx.moveTo(cx - nx * sw * 0.24, cy - ny * sw * 0.24)
      ctx.quadraticCurveTo(cx + tx * dir * 5, cy + ty * dir * 5, cx + nx * sw * 0.24, cy + ny * sw * 0.24)
      ctx.stroke()
    }
    // rich reed beds frame the crossing up- and downstream, where the
    // shallows meet deep water — the walking lane between stays open
    for (const dir of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const along = f.r * (0.72 + k * 0.3)
        const aside = (k - 1) * 14
        reedClump(
          f.x + tx * dir * along - ty * aside,
          f.y + ty * dir * along + tx * aside,
          f.x * 0.03 + dir * 7 + k, 1 + (k === 1 ? 0.25 : 0))
      }
      // a lily pad or two resting just off the shallows
      const lx = f.x + tx * dir * f.r * 1.15 + ty * dir * 6
      const ly = f.y + ty * dir * f.r * 1.15 - tx * dir * 6
      const bob = Math.sin(time * 0.9 + dir + f.x * 0.01) * 1.2
      ctx.fillStyle = '#6F9C55'
      ctx.beginPath()
      ctx.ellipse(lx + bob, ly, 6.5, 4.2, 0.3 * dir, 0.35, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#82AF66'
      ctx.beginPath()
      ctx.ellipse(lx + bob - 4, ly + 5, 4.6, 3, -0.2 * dir, 0.35, Math.PI * 2)
      ctx.fill()
      if (dir > 0) { // one shy blossom
        ctx.fillStyle = '#F0C9CF'
        ctx.beginPath(); ctx.arc(lx + bob + 2, ly - 2, 2, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = '#E9B44C'
        ctx.beginPath(); ctx.arc(lx + bob + 2, ly - 2, 0.9, 0, Math.PI * 2); ctx.fill()
      }
    }
  }
  // reeds and cattails scattered along the banks between crossings
  for (const s of g.streams) {
    for (let i = 2; i + 1 < s.pts.length; i += 3) {
      const p = s.pts[i], q = s.pts[i + 1]
      if (!inView(p.x, p.y, s.w + 50)) continue
      const dl = len(q.x - p.x, q.y - p.y) || 1
      const nx = -(q.y - p.y) / dl, ny = (q.x - p.x) / dl
      const side = i % 2 ? 1 : -1
      const bx = p.x + nx * side * (s.w / 2 + 10)
      const by = p.y + ny * side * (s.w / 2 + 10)
      if (g.fords.some(f => len(bx - f.x, by - f.y) < f.r + 30)) continue
      reedClump(bx, by, i)
    }
  }
}

// worn earth under the village: buildings press a ring of trodden dirt into
// the grass, so a settlement reads as lived-in rather than dropped-on
// a few butterflies looping lazily over the meadow — pure ambience
function drawButterflies(ctx: CanvasRenderingContext2D, g: Game, time: number): void {
  const anchors = [
    { fx: 0.29, fy: 0.65, c: '#F7F1DE' }, { fx: 0.51, fy: 0.44, c: '#F0C9CF' },
    { fx: 0.75, fy: 0.33, c: '#F7F1DE' }, { fx: 0.4, fy: 0.84, c: '#E9B44C' },
    { fx: 0.65, fy: 0.69, c: '#F0C9CF' }, { fx: 0.18, fy: 0.22, c: '#F7F1DE' },
    { fx: 0.86, fy: 0.8, c: '#F0C9CF' },
  ]
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i]
    const t = time * 0.5 + i * 2.1
    const x = a.fx * g.world.w + Math.sin(t) * 60 + Math.sin(t * 2.3) * 22
    const y = a.fy * g.world.h + Math.cos(t * 0.8) * 42 + Math.sin(t * 3.1) * 10
    if (g.fog[g.me].visible[fogIndex(g, x, y)] !== 1) continue // they live in the sunlight
    const flap = Math.abs(Math.sin(time * 10 + i))
    ctx.fillStyle = a.c
    ctx.beginPath()
    ctx.ellipse(x - 1.6, y, 2.6 * (0.35 + 0.65 * flap), 1.8, -0.4, 0, Math.PI * 2)
    ctx.ellipse(x + 1.6, y, 2.6 * (0.35 + 0.65 * flap), 1.8, 0.4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(90, 70, 50, 0.8)'
    ctx.fillRect(x - 0.5, y - 1.6, 1, 3.2)
  }
}

// ---- the draw list ----
// Rebuilt every frame from what the camera can see, and reused rather than
// reallocated: a frame should not leave anything behind for the collector.
const drawList: Ent[] = []
const drawSprite: (Sprite | null)[] = []
const drawHall: (Hall | null)[] = []
const fields: Ent[] = []
const shrined = new Map<number, number>()
const hurt: Ent[] = []
const byDepth = (a: Ent, b: Ent): number => (a.y + a.r) - (b.y + b.r)
// backing, healthy, wounded, grave (and every enemy), and the gloss along the top
const PARTICLE_CEILING = 220
const BAR_FILL = ['rgba(38, 30, 20, 0.7)', '#8FCB62', '#E3B54A', '#E0705C', 'rgba(255, 255, 255, 0.3)']

// Has the player seen any of the ground this thing's picture stands over? A
// tree's foot can be three cells inside the dark while its crown shows above
// the edge of it, so the test looks up the screen as far as the sprite reaches.
function glimpsed(g: Game, x: number, y: number, side: number, up: number): boolean {
  const fog = g.fog[g.me]
  const cx = Math.floor(x / 32), cy = Math.floor(y / 32)
  const sx = Math.ceil(side / 32), sy = Math.ceil(up / 32)
  for (let j = cy - sy; j <= cy + 1; j++) {
    if (j < 0 || j >= fog.h) continue
    for (let i = cx - sx; i <= cx + sx; i++) {
      if (i < 0 || i >= fog.w) continue
      if (fog.explored[j * fog.w + i] === 1) return true
    }
  }
  return false
}

function paintEntity(ctx: CanvasRenderingContext2D, g: Game, e: Ent, time: number): void {
  switch (e.kind) {
    case 'tree': drawTree(ctx, e, time); break
    case 'deer': drawDeer(ctx, e, time); break
    case 'sheep': drawSheep(ctx, e, time); break
    case 'croc': drawCroc(ctx, e, time, e.hp > 0 && inWater(g, e.x, e.y)); break
    case 'crag': drawCrag(ctx, e); break
    case 'goldmine': drawMine(ctx, e); break
    case 'berrybush': drawBush(ctx, e, time); break
    case 'stonequarry': drawQuarry(ctx, e); break
    case 'relic': drawRelic(ctx, e, time); break
    case 'church': e.complete ? drawChurch(ctx, e, time, shrined.get(e.id) ?? 0) : drawSite(ctx, e); break
    case 'ministry': e.complete ? drawMinistry(ctx, e, time, shrined.get(e.id) ?? 0) : drawSite(ctx, e); break
    case 'towncenter': e.complete ? drawTC(ctx, e, time, g.age[e.team] ?? 1) : drawSite(ctx, e); break
    case 'house': e.complete ? drawHouse(ctx, e, time, g.age[e.team] ?? 1) : drawSite(ctx, e); break
    case 'barracks': e.complete ? drawBarracks(ctx, e, time, g.age[e.team] ?? 1) : drawSite(ctx, e); break
    case 'watchtower': e.complete ? drawWatchtower(ctx, e, time) : drawSite(ctx, e); break
    case 'archeryrange': e.complete ? drawArcheryRange(ctx, e, time) : drawSite(ctx, e); break
    case 'lumbercamp': e.complete ? drawLumberCamp(ctx, e) : drawSite(ctx, e); break
    case 'miningcamp': e.complete ? drawMiningCamp(ctx, e) : drawSite(ctx, e); break
    case 'mill': e.complete ? drawMill(ctx, e, time, g.age[e.team] ?? 1) : drawSite(ctx, e); break
    case 'stable': e.complete ? drawStable(ctx, e, time) : drawSite(ctx, e); break
    case 'abbeymill': e.complete ? drawAbbeyMill(ctx, e, time) : drawSite(ctx, e); break
    case 'kingsbarracks': e.complete ? drawKingsBarracks(ctx, e, time) : drawSite(ctx, e); break
    case 'guildhall': e.complete ? drawGuildhall(ctx, e, time) : drawSite(ctx, e); break
    case 'whitekeep': e.complete ? drawWhiteKeep(ctx, e, time) : drawSite(ctx, e); break
    case 'chamberofcommerce': e.complete ? drawChamberOfCommerce(ctx, e, time) : drawSite(ctx, e); break
    case 'cavalryschool': e.complete ? drawCavalrySchool(ctx, e, time) : drawSite(ctx, e); break
    case 'royalvineyard': e.complete ? drawRoyalVineyard(ctx, e, time) : drawSite(ctx, e); break
    case 'redpalace': e.complete ? drawRedPalace(ctx, e, time) : drawSite(ctx, e); break
    case 'wall': e.complete ? drawWall(ctx, e) : drawSite(ctx, e); break
    case 'gate': e.complete
      ? drawGate(ctx, e, time, g.ents.some(u =>
          isUnit(u) && !u.hidden && u.team === e.team && dist(u.x, u.y, e.x, e.y) < 42))
      : drawSite(ctx, e)
      break
    case 'villager': drawVillager(ctx, e, time, civOf(g, e)); break
    case 'monk': drawMonk(ctx, e, time, e.relicId !== undefined); break
    case 'swordsman': drawSwordsman(ctx, e, time, g.champs[e.team]?.infantry, civOf(g, e)); break
    case 'spearman': drawSpearman(ctx, e, time, g.champs[e.team]?.infantry, civOf(g, e)); break
    case 'archer': drawArcher(ctx, e, time, g.champs[e.team]?.ranged, civOf(g, e)); break
    case 'scout': drawScout(ctx, e, time, civOf(g, e)); break
    case 'knight': drawKnight(ctx, e, time, g.champs[e.team]?.cavalry, civOf(g, e)); break
    case 'mangonel': drawMangonel(ctx, e, time); break
    case 'trebuchet': drawTrebuchet(ctx, e, time); break
    case 'siegeworkshop': e.complete ? drawSiegeWorkshop(ctx, e, time) : drawSite(ctx, e); break
  }
}

// A building that has taken a beating burns: flames along the roof and smoke
// trailing off east on the wind, more of both the worse it gets. It is the
// oldest signal in the genre and still the clearest — you can see which of
// your buildings is in trouble from across the map, without reading a bar.
function drawBurning(ctx: CanvasRenderingContext2D, e: Ent, time: number, foot: number): void {
  const hurt = 1 - e.hp / e.maxHp            // 0.45 .. 1
  const fires = hurt > 0.75 ? 4 : hurt > 0.6 ? 3 : 2
  const spots: [number, number][] = [[-0.26, 0.74], [0.24, 0.86], [0.0, 0.54], [-0.08, 1.0]] // on the roof
  // smoke first, so the flames sit in front of it
  for (let i = 0; i < fires; i++) {
    const fx = e.x + spots[i][0] * foot, fy = e.y - spots[i][1] * foot
    for (let k = 0; k < 4; k++) {
      const p = (time * 0.42 + k / 4 + i * 0.37 + (e.seed % 10) * 0.1) % 1
      ctx.globalAlpha = (1 - p) * 0.42
      ctx.fillStyle = k % 2 ? '#34332F' : '#4A4843'
      ctx.beginPath()
      ctx.arc(fx + p * 22 + Math.sin(time * 1.3 + k + i) * 2.4, fy - 8 - p * 46, 3.5 + p * 9, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.globalAlpha = 1
  const tongue = (x: number, y: number, w: number, h: number, tip: number): void => {
    ctx.beginPath()
    ctx.moveTo(x - w, y)
    ctx.quadraticCurveTo(x - w * 1.15, y - h * 0.5, x + tip, y - h)
    ctx.quadraticCurveTo(x + w * 1.15, y - h * 0.5, x + w, y)
    ctx.quadraticCurveTo(x, y + w * 0.7, x - w, y)
    ctx.fill()
  }
  for (let i = 0; i < fires; i++) {
    const fx = e.x + spots[i][0] * foot, fy = e.y - spots[i][1] * foot
    const a = Math.sin(time * 11 + i * 2.1 + e.seed), b = Math.sin(time * 17 + i * 1.3)
    const sz = (4.2 + hurt * 3.2) * (0.9 + i * 0.07)
    ctx.fillStyle = 'rgba(255, 170, 70, 0.22)' // the glow it throws on the thatch
    ctx.beginPath(); ctx.ellipse(fx, fy - sz * 0.6, sz * 2.4, sz * 1.8, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#D9562B'
    tongue(fx + b * 0.5, fy, sz * 0.82, sz * (2.0 + a * 0.3), 1.5 + b * 1.4)
    tongue(fx - sz * 0.7, fy + 0.6, sz * 0.5, sz * (1.2 - a * 0.2), -0.6)
    ctx.fillStyle = '#F29A3A'
    tongue(fx + b * 0.4, fy + 0.4, sz * 0.56, sz * (1.36 + b * 0.22), 1 + a)
    ctx.fillStyle = '#FBDD86'
    tongue(fx + a * 0.3, fy + 0.6, sz * 0.3, sz * (0.74 + a * 0.12), 0.5)
  }
}

// The part of a building that stands still, painted about the origin: what
// hallBody() is handed to keep. Whatever moves is drawn over it every frame.
let hall: Ent | null = null
let hallGame: Game | null = null
function paintHall(c: CanvasRenderingContext2D): void {
  const e = hall, g = hallGame
  if (!e || !g) return
  setLayer('still')
  c.save()
  c.translate(-e.x, -e.y)
  paintStanding(c, g, e, 0)
  c.restore()
  setLayer('all')
}

// Something painted the long way, in place: the picture, at the size its
// footprint calls for, with grass grown up round its foot.
function paintStanding(ctx: CanvasRenderingContext2D, g: Game, e: Ent, time: number): void {
  // A building's art was drawn for one footprint; `art` records which. When
  // the footprint changes the sprite scales about its ground point to match,
  // rather than every building being redrawn by hand at a new size.
  const bd = isBuilding(e) ? BUILDINGS[e.kind] : undefined
  ctx.save()
  if (bd?.art && bd.art !== bd.foot) {
    const sc = bd.foot / bd.art
    ctx.translate(e.x, e.y)
    ctx.scale(sc, sc)
    ctx.translate(-e.x, -e.y)
  }
  paintEntity(ctx, g, e, time)
  // grass over the foot of the building — after the walls, so it overlaps
  if (bd && e.kind !== 'wall' && e.kind !== 'gate' && e.complete !== false) {
    baseSkirt(ctx, e, (bd.art ?? bd.foot) * 0.52)
  }
  ctx.restore()
}

let worldSeen: unknown = null
let sweepIn = 0

export function render(g: Game, canvas: HTMLCanvasElement, time: number): void {
  const ctx = canvas.getContext('2d')!
  // the canvas may be backed at less than the device's own pixel ratio when
  // the frame rate has asked for it, so the scale is read off the canvas
  const dpr = canvas.clientWidth ? canvas.width / canvas.clientWidth : (window.devicePixelRatio || 1)
  const cam = g.camera

  // The lens: world to device pixels. Ground space squashes y by TILT; the
  // offsets are whole pixels so that nothing which stands still shimmers when
  // the camera glides past it.
  const A = cam.zoom * dpr, D = A * TILT
  const E = Math.round(canvas.width / 2 - A * cam.x), F = Math.round(canvas.height / 2 - D * cam.y)
  const lens: Lens = { a: A, d: D, e: E, f: F }
  const view: View = { x0: -E / A, x1: (canvas.width - E) / A, y0: -F / D, y1: (canvas.height - F) / D }
  const ground = (): void => ctx.setTransform(A, 0, 0, D, E, F)
  // Stand a sprite up out of the tilted ground at height y: undo the squash,
  // and shift so the sprite's own y still lands on the ground point it was
  // drawn for — which is why every sprite function could stay exactly as it was.
  const stand = (y: number): void => ctx.setTransform(A, 0, 0, A, E, F + A * y * (TILT - 1))

  atlasFrame(A)
  hallsFrame(A, groundBusy())
  // a new world has been dealt: every building picture belonged to the old one
  if (g.byId !== worldSeen) { if (worldSeen) { atlasClear(); hallsClear() } worldSeen = g.byId }
  if (++sweepIn >= 600) { sweepIn = 0; hallsSweep(id => g.byId.has(id)) }

  // ---- who is on stage ----
  hurt.length = 0
  drawList.length = 0
  fields.length = 0
  shrined.clear()
  const fog = g.fog[g.me]
  let culled = 0
  let next: Ent | null = null, nextAway = Infinity // the nearest building off screen with no body ready
  const midX = (view.x0 + view.x1) / 2, midY = (view.y0 + view.y1) / 2
  for (const e of g.ents) {
    if (e.kind === 'relic' && e.shrineId !== undefined) {
      // enshrined relics show as gold pips on their shrine (carried ones ride
      // with the monk), so count them per building before the paint
      shrined.set(e.shrineId, (shrined.get(e.shrineId) ?? 0) + 1)
      continue
    }
    if (e.hidden) continue
    const building = isBuilding(e)
    const foot = building ? BUILDINGS[e.kind].foot : 0
    const [side, up, down] = reach(e, foot)
    if (e.x + side < view.x0 || e.x - side > view.x1 ||
      e.y + down / TILT < view.y0 || e.y - up / TILT > view.y1) {
      culled++
      if (building && e.kind !== 'wall' && e.kind !== 'gate' && e.kind !== 'farm' && !hallKept(e.id)) {
        const away = Math.abs(e.x - midX) + Math.abs(e.y - midY)
        if (away < nextAway && fog.explored[fogIndex(g, e.x, e.y)] === 1) { next = e; nextAway = away }
      }
      continue
    }
    const unit = isUnit(e)
    if (unit) {
      if (e.team !== g.me && e.team >= 0 && !isVisibleToPlayer(g, e)) continue
    } else if (e.kind === 'deer' || e.kind === 'croc' || e.kind === 'sheep') {
      // anything that moves only exists in live sight
      if (fog.visible[fogIndex(g, e.x, e.y)] !== 1) continue
    } else if (e.kind === 'relic') {
      if (e.heldBy !== undefined || fog.explored[fogIndex(g, e.x, e.y)] !== 1) continue
    } else if (fog.explored[fogIndex(g, e.x, e.y)] !== 1 && !glimpsed(g, e.x, e.y, side, up / TILT)) {
      continue // never seen: it is under the dark, so don't pay to paint it
    }
    if (e.kind === 'farm') {
      fields.push(e)
      if (e.hp < e.maxHp && e.hp > 0 && e.complete !== false) hurt.push(e)
      continue
    }
    drawList.push(e)
  }
  drawList.sort(byDepth)
  frameStats.culled = culled
  frameStats.drawn = drawList.length
  if (!skip.has('fx')) stirEffects(g, time, drawList)

  // ---- fetch every picture before putting any down ----
  // Baking writes to the atlas pages and drawing reads them; a browser that
  // sees a page read and then written has to keep a copy of it. So all the
  // writing happens here, first, and the passes below only read.
  setDecals(false) // sprites cast no shadows of their own; see the shade pass below
  hallGame = g
  // buildings keep canvases of their own, and so are untouched by the atlas starting over
  for (let i = 0; i < drawList.length; i++) {
    const e = drawList[i]
    let h: Hall | null = null
    if (isBuilding(e) && e.kind !== 'wall' && e.kind !== 'gate' && !skip.has('bake') && !skip.has('halls')) {
      const look = lookOf(e, Math.max(1, Math.min(3, g.age[e.team] ?? 1)), shrined.get(e.id) ?? 0)
      hall = e
      h = hallBody(e.id, look, look + ':' + e.team, paintHall)
    }
    drawHall[i] = h
  }
  // With nothing else to paint this frame, get one building ready that is not
  // on screen yet: the nearest. Scrolled to, or jumped to from the minimap, a
  // village is then already there instead of being painted on arrival.
  if (next && hallsIdle() && !skip.has('bake') && !skip.has('halls')) {
    const look = lookOf(next, Math.max(1, Math.min(3, g.age[next.team] ?? 1)), shrined.get(next.id) ?? 0)
    hall = next
    const made = hallBody(next.id, look, look + ':' + next.team, paintHall)
    if (made) hallSettle(made)
  }
  let baked = 0
  for (let pass = 0; pass < 2; pass++) {
    const gen = atlasGeneration()
    baked = 0
    for (let i = 0; i < drawList.length; i++) {
      const e = drawList[i]
      const s = skip.has('bake') ? null : bakedSprite(g, e, time)
      drawSprite[i] = s
      if (s || drawHall[i]) baked++
      shadeSprite(e)
    }
    if (atlasGeneration() === gen) break // nothing was thrown out from under us
  }
  frameStats.baked = baked
  frameStats.live = drawList.length - baked

  // ---- the ground ----
  if (!skip.has('ground')) drawGround(ctx, g, lens, canvas.width, canvas.height)
  else { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#7B9052'; ctx.fillRect(0, 0, canvas.width, canvas.height) }
  ground()
  if (!skip.has('streams')) drawStreams(ctx, g, time, view)

  // Fields lie flat and are walked over, so they belong to the ground: drawn in
  // their own pass beneath everything, or a villager standing in the crop would
  // sort under the plot and vanish behind it.
  setDecals(true)
  for (const e of fields) {
    if (e.complete) drawFarm(ctx, e, time)
    else drawSite(ctx, e)
  }
  setDecals(false)

  // the shadows of everything that moves, flat on the ground under all of it
  // k: how far the screen's scale has drifted from the atlas's. Exactly 1 with
  // the zoom at rest, and then every sprite below is a straight copy of pixels.
  const k = A / atlasRes()
  if (!skip.has('shade')) {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.imageSmoothingEnabled = k !== 1
    for (const e of drawList) {
      const s = shadeSprite(e)
      if (s) stamp(ctx, s, Math.round(A * e.x + E), Math.round(D * e.y + F), k)
    }
    ctx.imageSmoothingEnabled = true
  }
  // dust, ripples, and what the fallen leave behind
  if (!skip.has('fx')) { ctx.setTransform(1, 0, 0, 1, 0, 0); drawGroundEffects(ctx, lens, time) }
  ground()

  // selection rings under everything standing
  for (const id of g.selection) {
    const e = g.byId.get(id)
    if (!e) continue
    const cy = e.y + (isBuilding(e) ? e.r * 0.45 : 5)
    const R = e.r + 7
    ctx.strokeStyle = 'rgba(30, 40, 24, 0.35)'
    ctx.lineWidth = 4.6
    ctx.beginPath(); ctx.ellipse(e.x, cy + 1.2, R, R, 0, 0, Math.PI * 2); ctx.stroke()
    ctx.strokeStyle = 'rgba(255, 252, 240, 0.96)'
    ctx.lineWidth = 2.6
    ctx.beginPath(); ctx.ellipse(e.x, cy, R, R, 0, 0, Math.PI * 2); ctx.stroke()
    ctx.strokeStyle = 'rgba(233, 180, 76, 0.9)'
    ctx.lineWidth = 1.3
    ctx.beginPath(); ctx.ellipse(e.x, cy, R + 3.2, R + 3.2, 0, 0, Math.PI * 2); ctx.stroke()
  }

  // ---- everything standing, back to front ----
  // The sprites cast no shadows of their own: every shadow in the frame has
  // already been laid on the ground, where shadows lie.
  let flat = false   // is the context untransformed right now?
  let smooth = true  // and is it smoothing images?
  for (let i = 0; i < drawList.length; i++) {
    const e = drawList[i]
    const unit = isUnit(e)
    const building = !unit && isBuilding(e)
    if (skip.size && skip.has(e.kind === 'tree' ? 'trees' : unit ? 'units' : building ? (e.kind === 'wall' ? 'walls' : 'bldgs') : 'res')) continue
    const s = drawSprite[i]
    const h = drawHall[i]
    const tip = s && unit ? leanOf(e) : null
    if (h) {
      // a building: its body copied from its own canvas, then whatever about
      // it moves drawn over the top, on the same pixel
      if (!flat) { ctx.setTransform(1, 0, 0, 1, 0, 0); flat = true }
      const X = Math.round(A * e.x + E), Y = Math.round(D * e.y + F)
      const kh = A / h.res
      if ((kh !== 1) !== smooth) { smooth = kh !== 1; ctx.imageSmoothingEnabled = smooth }
      if (kh === 1) ctx.drawImage(h.c, X - h.l, Y - h.u)
      else ctx.drawImage(h.c, X - h.l * kh, Y - h.u * kh, h.w * kh, h.h * kh)
      const bd = BUILDINGS[e.kind]
      const sc = A * (bd.art ? bd.foot / bd.art : 1)
      ctx.setTransform(sc, 0, 0, sc, X - sc * e.x, Y - sc * e.y); flat = false
      setLayer('moving')
      paintEntity(ctx, g, e, time)
      setLayer('all')
    } else if (s && tip) {
      // a rider leaning into the trot: the picture is turned about the hooves
      stand(e.y); flat = false
      if (!smooth) { ctx.imageSmoothingEnabled = true; smooth = true }
      lean(ctx, e, tip[0], tip[1])
      ctx.drawImage(s.page, s.sx, s.sy, s.sw, s.sh, e.x - s.ox, e.y - s.oy, s.w, s.h)
    } else if (s) {
      // the common case: a copy of pixels, with no transform to set up at all
      if (!flat) { ctx.setTransform(1, 0, 0, 1, 0, 0); flat = true }
      const soft = k !== 1 || (e.kind === 'tree' && (e.amount ?? 0) > 0)
      if (soft !== smooth) { ctx.imageSmoothingEnabled = soft; smooth = soft }
      stampBaked(ctx, e, s, Math.round(A * e.x + E), Math.round(D * e.y + F), k, A, time)
    } else {
      stand(e.y); flat = false
      if (!smooth) { ctx.imageSmoothingEnabled = true; smooth = true }
      paintStanding(ctx, g, e, time)
    }
    if (building && e.complete !== false && e.hp < e.maxHp * 0.55 && e.hp > 0 &&
      e.kind !== 'wall' && e.kind !== 'gate') {
      stand(e.y); flat = false
      drawBurning(ctx, e, time, BUILDINGS[e.kind].foot)
    }
    // hurt things get a bar (hunted wildlife shows its last strength too)
    if (e.hp < e.maxHp && e.hp > 0 && e.complete !== false &&
      (unit || building || e.kind === 'deer' || e.kind === 'croc')) hurt.push(e)
  }
  if (!smooth) ctx.imageSmoothingEnabled = true
  setDecals(true)
  if (!skip.has('fx')) { ctx.setTransform(1, 0, 0, 1, 0, 0); drawAirEffects(ctx, lens, time) }

  // Health bars, over the top of everyone so a bar is never hidden behind the
  // man in front — and all of one colour at a time, so a melee's worth of them
  // is five fills rather than five hundred.
  if (hurt.length) {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    for (let pass = 0; pass < 5; pass++) {
      ctx.fillStyle = BAR_FILL[pass]
      ctx.beginPath()
      for (const e of hurt) {
        const building = isBuilding(e)
        const w = (building ? 40 : 18) * A
        const X = A * e.x + E - w / 2
        // where the bar hangs, standing up out of the ground at the unit's feet
        // (a field lies flat, so its bar sits just past its far edge instead)
        const Y = D * e.y + F - (e.kind === 'farm' ? e.r * 1.8 * TILT : e.r + (building ? e.r * 0.8 : 22)) * A
        const frac = e.hp / e.maxHp
        if (pass === 0) ctx.rect(Math.round(X - 1.2 * A), Math.round(Y - 1.2 * A), Math.round(w + 2.4 * A), Math.round(5.4 * A))
        else if (pass === 4) ctx.rect(Math.round(X), Math.round(Y), Math.max(2, Math.round(w * frac)), Math.max(1, Math.round(A)))
        else {
          const tone = e.team !== g.me ? 3 : frac > 0.5 ? 1 : frac > 0.25 ? 2 : 3
          if (tone === pass) ctx.rect(Math.round(X), Math.round(Y), Math.max(2, Math.round(w * frac)), Math.round(3 * A))
        }
      }
      ctx.fill()
    }
  }

  // arrows and boulders
  for (const p of g.projectiles) {
    if (p.x < view.x0 - 40 || p.x > view.x1 + 40 || p.y < view.y0 - 40 || p.y > view.y1 + 160) continue
    stand(p.y)
    if (p.kind === 'boulder') {
      // a lobbed boulder: it rides an arc above the straight line of its flight
      const total = dist(p.sx ?? p.x, p.sy ?? p.y, p.tx, p.ty) || 1
      const u = Math.min(1, Math.max(0, 1 - dist(p.x, p.y, p.tx, p.ty) / total))
      const lift = (p.arcH ?? 50) * 4 * u * (1 - u)
      ctx.fillStyle = 'rgba(30, 40, 26, 0.26)' // its shadow tracks the ground
      ctx.beginPath(); ctx.ellipse(p.x + lift * 0.3, p.y + 3, 4.5, 2.2, 0, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#8E897C'
      ctx.beginPath(); ctx.arc(p.x, p.y - lift, 4.2, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#A8A395'
      ctx.beginPath(); ctx.arc(p.x - 0.6, p.y - lift - 0.6, 3.3, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#C5C0B2'
      ctx.beginPath(); ctx.arc(p.x - 1.3, p.y - lift - 1.3, 1.6, 0, Math.PI * 2); ctx.fill()
      continue
    }
    const dx = p.tx - p.x, dy = p.ty - p.y
    const d = len(dx, dy) || 1
    const nx = dx / d, ny = dy / d
    ctx.lineCap = 'round'
    ctx.strokeStyle = 'rgba(40, 30, 20, 0.5)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(p.x - nx * 6, p.y - ny * 6)
    ctx.lineTo(p.x + nx * 4, p.y + ny * 4)
    ctx.stroke()
    ctx.strokeStyle = '#8A6A45'
    ctx.lineWidth = 1.6
    ctx.stroke()
    ctx.fillStyle = '#FBF3E4'
    ctx.beginPath()
    ctx.arc(p.x + nx * 5, p.y + ny * 5, 1.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#E9E1CE' // fletching
    ctx.beginPath()
    ctx.arc(p.x - nx * 6, p.y - ny * 6, 1.3, 0, Math.PI * 2)
    ctx.fill()
  }

  // particles: drawn straight in device pixels, so there is no transform per puff
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  // A big melee throws up dust by the hundred, each puff a large translucent
  // disc laid over the last — several screens' worth of blending for a cloud
  // that reads the same at a third the density. Past a ceiling only a share of
  // them is drawn: the same ones every frame, picked by a number each particle
  // carries for life, so the thinned cloud doesn't flicker.
  let airborne = 0
  for (const p of g.particles) {
    if (p.x > view.x0 - 30 && p.x < view.x1 + 30 && p.y > view.y0 - 30 && p.y < view.y1 + 120) airborne++
  }
  const share = airborne > PARTICLE_CEILING ? PARTICLE_CEILING / airborne : 1
  for (const p of g.particles) {
    if (p.x < view.x0 - 30 || p.x > view.x1 + 30 || p.y < view.y0 - 30 || p.y > view.y1 + 120) continue
    if (share < 1 && (p.maxLife * 9973 + p.size * 7919) % 1 > share) continue
    // dust is thin stuff: a dozen puffs over a melee should veil it, not bury it
    const alpha = (1 - p.life / p.maxLife) * (p.kind === 'puff' ? 0.5 : 0.85)
    if (alpha < 0.03) continue
    const X = A * p.x + E, Y = D * p.y + F
    ctx.globalAlpha = alpha
    ctx.fillStyle = p.color
    ctx.beginPath()
    if (p.kind === 'leaf') {
      ctx.ellipse(X, Y, p.size * 0.8 * A, p.size * 0.45 * A, p.life * 4, 0, Math.PI * 2)
    } else {
      ctx.arc(X, Y, p.size * (p.kind === 'puff' ? 0.6 + p.life : 1) * A, 0, Math.PI * 2)
    }
    ctx.fill()
  }
  ctx.globalAlpha = 1
  ground()

  drawButterflies(ctx, g, time)

  drawBuildGrid(ctx, g, view)

  if (!skip.has('fog')) drawFog(ctx, g, time, view, lens)

  // tap feedback: a bright flash on whatever was touched, a settling ring on
  // bare ground — quick, quiet, and gone
  if (g.taps.length) {
    for (const tp of g.taps) {
      const age = time - tp.at
      if (tp.ent) {
        if (age > 0.35) continue
        const k = age / 0.35
        ctx.globalAlpha = (1 - k) * 0.9
        ctx.strokeStyle = '#FFFCF0'
        ctx.lineWidth = 2.6
        ctx.beginPath()
        ctx.ellipse(tp.x, tp.y + 4, tp.r + 7 + k * 14, tp.r + 7 + k * 14, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.globalAlpha = (1 - k) * 0.5
        ctx.lineWidth = 1.4
        ctx.beginPath()
        ctx.ellipse(tp.x, tp.y + 4, tp.r + 3 + k * 8, tp.r + 3 + k * 8, 0, 0, Math.PI * 2)
        ctx.stroke()
      } else {
        if (age > 0.45) continue
        const k = age / 0.45
        ctx.globalAlpha = (1 - k) * 0.85
        ctx.strokeStyle = '#E9B44C'
        ctx.lineWidth = 2.4
        ctx.beginPath()
        ctx.ellipse(tp.x, tp.y, 17 - k * 11, 17 - k * 11, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.globalAlpha = (1 - k) * 0.9
        ctx.fillStyle = '#FFFCF0'
        ctx.beginPath()
        ctx.arc(tp.x, tp.y, 2.2, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.globalAlpha = 1
    g.taps = g.taps.filter(tp => time - tp.at < 0.5)
  }

  // Every muster flag your companies have planted, above the fog so you can
  // always see where your recruits are headed. The banner you're looking at
  // stands full strength; the others hang back, pale.
  for (let i = 0; i < g.banners[g.me]; i++) {
    const m = g.muster[g.me][i]
    if (!m) continue
    const b = BANNERS[i]
    drawMuster(ctx, m.x, m.y, time, b.color, b.edge, i !== g.activeBanner)
  }

  // placement ghost rides above the fog so it's always legible
  if (g.placing === 'wall' && g.placePos && g.placeEnd) {
    // a dragged fence line: one little square per post, ends are grab handles
    const pts = wallLinePoints(g)
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      ctx.fillStyle = p.ok ? 'rgba(143, 191, 106, 0.3)' : 'rgba(201, 82, 94, 0.34)'
      rrFill(ctx, p.x - 8, p.y - 5, 16, 12, 3)
      if (p.ok) {
        ctx.globalAlpha = 0.55
        drawWall(ctx, { x: p.x, y: p.y, seed: i } as any)
        ctx.globalAlpha = 1
      }
    }
    ctx.strokeStyle = 'rgba(251, 243, 228, 0.95)'
    ctx.lineWidth = 2.4
    ctx.setLineDash([5, 4])
    for (const h of [g.placePos, g.placeEnd]) {
      ctx.beginPath(); ctx.arc(h.x, h.y, 16, 0, Math.PI * 2); ctx.stroke()
    }
    ctx.setLineDash([])
  } else if (g.placing && g.placePos) {
    const b = BUILDINGS[g.placing]
    const { x, y } = g.placePos
    const ok = canPlaceAt(g, g.placing, x, y)
    // the true footprint: exactly b.tiles square, edges on the grid lines, with
    // each tile it covers picked out so the size is countable at a glance
    const f = b.foot
    ctx.fillStyle = ok ? 'rgba(143, 191, 106, 0.26)' : 'rgba(201, 82, 94, 0.30)'
    for (let ty = 0; ty < b.tiles; ty++) {
      for (let tx = 0; tx < b.tiles; tx++) {
        ctx.fillRect(x - f + tx * TILE + 0.6, y - f + ty * TILE + 0.6, TILE - 1.2, TILE - 1.2)
      }
    }
    ctx.strokeStyle = ok ? 'rgba(251, 243, 228, 0.95)' : 'rgba(201, 82, 94, 0.95)'
    ctx.lineWidth = 2.4
    ctx.setLineDash([7, 6])
    ctx.beginPath()
    ctx.rect(x - f, y - f, f * 2, f * 2)
    ctx.stroke()
    ctx.setLineDash([])
    // Half-opacity preview of the building itself: the same body the finished
    // thing will have, kept like any other so that dragging it about the map
    // is a copy of pixels a frame and not the whole building laid again.
    ctx.globalAlpha = 0.55
    const ghost: any = {
      id: 0, kind: g.placing, team: g.me, x, y, r: b.r, hp: 1, maxHp: 1, seed: 7,
      complete: true, garrison: 0, queue: [], angle: g.placeAngle,
    }
    if (g.placing === 'farm') drawFarm(ctx, ghost, time) // a field lies flat, as the real one will
    else {
      let h: Hall | null = null
      if (g.placing !== 'gate' && g.placing !== 'wall') {
        const look = 'ghost:' + lookOf(ghost, Math.max(1, Math.min(3, g.age[g.me] ?? 1)), 0)
        hall = ghost
        hallGame = g
        h = hallBody(-1, look, look + ':' + g.me, paintHall, true)
      }
      if (h) {
        const X = Math.round(A * x + E), Y = Math.round(D * y + F), kh = A / h.res
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.drawImage(h.c, X - h.l * kh, Y - h.u * kh, h.w * kh, h.h * kh)
        const sc = A * (b.art ? b.foot / b.art : 1)
        ctx.setTransform(sc, 0, 0, sc, X - sc * x, Y - sc * y)
        setLayer('moving')
        paintEntity(ctx, g, ghost, time)
        setLayer('all')
      } else {
        stand(y)
        paintStanding(ctx, g, ghost, time)
      }
    }
    ctx.globalAlpha = 1
  }

  // (Atmosphere — the haze toward the horizon, the low sun, the darkened
  // corners — is not drawn here at all. It never changes, so it is a layer of
  // its own over the canvas, #light in the page, and the browser's compositor
  // lays it on for free instead of this loop paying for it every frame.)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
}

// AoE-style build grid: while a building is in hand, the meadow rules itself
// into the snap lattice so rows line up, and the squares you CAN'T build on
// are washed red around your thumb. Only ever drawn during placement.
function drawBuildGrid(ctx: CanvasRenderingContext2D, g: Game, view: View): void {
  if (!g.placing || !g.placePos) return
  const c = PLACE_SNAP
  const x0 = Math.floor(view.x0 / c) * c
  const x1 = Math.ceil(view.x1 / c) * c
  const y0 = Math.floor(view.y0 / c) * c
  const y1 = Math.ceil(view.y1 / c) * c
  // the fine lattice, with a heavier rule every fourth line to count by
  for (let pass = 0; pass < 2; pass++) {
    const major = pass === 1
    ctx.strokeStyle = major ? 'rgba(251, 243, 228, 0.26)' : 'rgba(251, 243, 228, 0.12)'
    ctx.lineWidth = major ? 1.2 : 0.7
    ctx.beginPath()
    for (let x = x0; x <= x1; x += c) {
      if ((Math.round(x / c) % 4 === 0) !== major) continue
      ctx.moveTo(x, y0); ctx.lineTo(x, y1)
    }
    for (let y = y0; y <= y1; y += c) {
      if ((Math.round(y / c) % 4 === 0) !== major) continue
      ctx.moveTo(x0, y); ctx.lineTo(x1, y)
    }
    ctx.stroke()
  }
  // and the neighbourhood readout: where this building simply will not go.
  // It fades out toward the edge of what we evaluate, so the wash reads as a
  // hint around your thumb rather than a hard border with clear ground beyond.
  if (g.placing === 'wall') return // a dragged fence shows its own per-post marks
  const R = 9
  const cells = placementCells(g, g.placing, g.placePos.x, g.placePos.y, R)
  for (const cell of cells) {
    if (cell.ok) continue
    const d = Math.max(
      Math.abs(cell.x - g.placePos.x), Math.abs(cell.y - g.placePos.y)) / c
    const a = 0.22 * Math.max(0, 1 - (d / R) ** 2)
    if (a < 0.012) continue
    ctx.fillStyle = `rgba(201, 82, 94, ${a.toFixed(3)})`
    ctx.fillRect(cell.x - c / 2, cell.y - c / 2, c, c)
  }
}

function rrFill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
  ctx.fill()
}

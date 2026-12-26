// The ground.
//
// Everything that lies on the earth and never moves — the grass itself, the
// drier and lusher stretches, the gloom under the woods, flowers, pebbles, the
// bed of the stream — is painted once into tiles and after that costs a
// handful of image draws a frame, however rich it is. That is the whole reason
// it can be rich: none of this could have been afforded live.
//
// Tiles are a fixed size on the land and are baked at whatever resolution the
// current zoom calls for. They are made as the camera comes to need them, a
// couple a frame, and forgotten again once the pixel budget is spent.
import { Game, Ent, BUILDINGS, isBuilding, len } from './data'
import { inWater } from './nav'
import { CANOPIES, yardDecal } from './sprites'
import { castShadow } from './baked'

const T = 512                       // a tile is this many device pixels a side
const BUDGET = 9e6                  // pixels of tile kept, at most
const BAKES_PER_FRAME = 2
const AHEAD = 96                    // bake this far beyond the screen edge, before it scrolls in
const SETTLE = 10                   // frames the zoom must hold still before we commit to it
const VOID = '#1E2A1A'              // beyond the edge of the world

export interface View { x0: number; y0: number; x1: number; y1: number }
/** World to device pixels: X = a * x + e, Y = d * y + f. */
export interface Lens { a: number; d: number; e: number; f: number }

// Tiles are cut in device pixels at one particular zoom, so that at that zoom
// they go down as straight copies. A Layer is one zoom's worth of them.
interface Tile { c: HTMLCanvasElement; i: number; j: number; used: number; shade: number }
interface Layer { a: number; d: number; tiles: Map<number, Tile> }
let cur: Layer | null = null  // the zoom we are at, or were last at rest at
let old: Layer | null = null  // the one before, shown stretched until `cur` has filled in
const spare: HTMLCanvasElement[] = []
let tilePixels = 0
let frameNo = 0
let landKey = ''
let lastA = 0
let still = 0

/**
 * Is the ground in the middle of repainting itself for a new zoom? Other work
 * that can wait a few frames (a building's body, say) does, rather than land
 * on the same frames.
 */
let busy = false
export function groundBusy(): boolean { return busy }

export function groundStats(): { tiles: number; pixels: number } {
  return { tiles: (cur?.tiles.size ?? 0) + (old?.tiles.size ?? 0), pixels: tilePixels }
}

// ---------------------------------------------------------------- the land
// A fixed, seeded description of the map's ground, worked out once per map.

interface Zone { x: number; y: number; r: number; kind: 'lush' | 'dry' | 'moss' | 'scree' | 'rise'; seed: number }
interface Root { x: number; y: number; seed: number; kind: 'tree' | 'gold' | 'stone' | 'berry' }
let zones: Zone[] = []
let roots: Root[] = []

function lcg(seed: number): () => number {
  let s = seed % 2147483647
  if (s <= 0) s += 2147483646
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
}

function surveyLand(g: Game): void {
  const rnd = lcg(91 + ((g.mapSeed >>> 0) % 1000000))
  zones = []
  const area = (g.world.w * g.world.h) / (1920 * 1280)
  const kinds: Zone['kind'][] = ['lush', 'lush', 'dry', 'dry', 'moss', 'scree', 'rise', 'rise', 'lush', 'dry']
  for (let i = 0; i < Math.round(44 * area); i++) {
    zones.push({
      x: 80 + rnd() * (g.world.w - 160),
      y: 80 + rnd() * (g.world.h - 160),
      r: 80 + rnd() * 150,
      kind: kinds[Math.floor(rnd() * kinds.length)],
      seed: Math.floor(rnd() * 1000),
    })
  }
  // where the woods and the diggings stood when the map was dealt — the ground
  // remembers them even after the axes have been through
  roots = []
  for (const e of g.ents) {
    if (e.kind === 'tree') roots.push({ x: e.x, y: e.y, seed: e.seed, kind: 'tree' })
    else if (e.kind === 'goldmine') roots.push({ x: e.x, y: e.y, seed: e.seed, kind: 'gold' })
    else if (e.kind === 'stonequarry') roots.push({ x: e.x, y: e.y, seed: e.seed, kind: 'stone' })
    else if (e.kind === 'berrybush') roots.push({ x: e.x, y: e.y, seed: e.seed, kind: 'berry' })
  }
}

// a cheap, stable hash of a grid cell — the dice for everything scattered
function hash(i: number, j: number, salt: number): number {
  let h = (i * 374761393 + j * 668265263 + salt * 2147483647) | 0
  h = (h ^ (h >>> 13)) * 1274126177
  h = h ^ (h >>> 16)
  return (h >>> 0) / 4294967296
}

// ------------------------------------------------------------- the painting

let meadow: CanvasPattern | null = null
function meadowPattern(ctx: CanvasRenderingContext2D): CanvasPattern {
  if (meadow) return meadow
  const S = 512
  const c = document.createElement('canvas')
  c.width = c.height = S
  const g = c.getContext('2d')!
  // A real meadow is not one green. It is a mid, slightly warm green broken up
  // by drier and lusher drifts, with a grain of blades all leaning one way.
  g.fillStyle = '#7B9052'
  g.fillRect(0, 0, S, S)
  const rnd = lcg(7)
  // everything is drawn wrapped, so the square tiles without a seam
  const wrap = (x: number, y: number, r: number, f: (x: number, y: number) => void): void => {
    const xs = x < r ? [x, x + S] : x > S - r ? [x, x - S] : [x]
    const ys = y < r ? [y, y + S] : y > S - r ? [y, y - S] : [y]
    for (const px of xs) for (const py of ys) f(px, py)
  }
  // broad drifts, soft-edged
  for (let i = 0; i < 40; i++) {
    const x = rnd() * S, y = rnd() * S, r = 34 + rnd() * 70
    const tone = i % 4 === 0 ? '168, 158, 96' : i % 4 === 1 ? '132, 158, 88' : i % 4 === 2 ? '98, 124, 66' : '142, 150, 84'
    const a = 0.16 + rnd() * 0.14
    wrap(x, y, r, (px, py) => {
      const gr = g.createRadialGradient(px, py, 0, px, py, r)
      gr.addColorStop(0, `rgba(${tone}, ${a})`)
      gr.addColorStop(0.6, `rgba(${tone}, ${a * 0.55})`)
      gr.addColorStop(1, `rgba(${tone}, 0)`)
      g.fillStyle = gr
      g.fillRect(px - r, py - r, r * 2, r * 2)
    })
  }
  // the blades: short strokes leaning east, darker ones underneath and sunlit
  // ones over the top, so the turf has a nap rather than a noise
  g.lineCap = 'round'
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < (pass ? 620 : 760); i++) {
      const x = rnd() * S, y = rnd() * S
      const h = 2.2 + rnd() * 3.6
      g.strokeStyle = pass
        ? `rgba(${166 + Math.floor(rnd() * 22)}, ${186 + Math.floor(rnd() * 14)}, 112, ${0.26 + rnd() * 0.22})`
        : `rgba(${70 + Math.floor(rnd() * 20)}, ${96 + Math.floor(rnd() * 16)}, 52, ${0.28 + rnd() * 0.2})`
      g.lineWidth = 0.7 + rnd() * 0.7
      const tip = 2 + rnd() * 1.2
      wrap(x, y, 8, (px, py) => {
        g.beginPath()
        g.moveTo(px, py)
        g.quadraticCurveTo(px + 0.9, py - h * 0.6, px + tip, py - h)
        g.stroke()
      })
    }
  }
  meadow = ctx.createPattern(c, 'repeat')!
  return meadow
}

function glow(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number,
              rot: number, rgb: string, a: number): void {
  c.save()
  c.translate(x, y)
  if (rot) c.rotate(rot)
  c.scale(1, ry / rx)
  const gr = c.createRadialGradient(0, 0, 0, 0, 0, rx)
  gr.addColorStop(0, `rgba(${rgb}, ${a})`)
  gr.addColorStop(0.5, `rgba(${rgb}, ${a * 0.62})`)
  gr.addColorStop(1, `rgba(${rgb}, 0)`)
  c.fillStyle = gr
  c.beginPath()
  c.arc(0, 0, rx, 0, Math.PI * 2)
  c.fill()
  c.restore()
}

// which kind of ground a spot is, for deciding what grows there
function groundAt(x: number, y: number): Zone['kind'] | null {
  let best: Zone['kind'] | null = null, bd = 1
  for (const z of zones) {
    const d = len(x - z.x, (y - z.y) * 1.3) / z.r
    if (d < bd && d < 0.8) { bd = d; best = z.kind }
  }
  return best
}

function tuft(c: CanvasRenderingContext2D, x: number, y: number, r: number, dry: boolean): void {
  // a low fan of blades, darkest at the root — a clump, not a sprig
  const n = 4 + Math.floor(r * 4)
  const h0 = 3.2 + r * 3.4
  c.lineCap = 'round'
  c.fillStyle = dry ? 'rgba(120, 108, 66, 0.22)' : 'rgba(58, 84, 44, 0.26)'
  c.beginPath(); c.ellipse(x + 0.6, y + 0.4, 3.4 + r * 2, 1.5, 0, 0, Math.PI * 2); c.fill()
  for (let k = 0; k < n; k++) {
    const u = (k / (n - 1) - 0.5) * 2
    const h = h0 * (1 - Math.abs(u) * 0.4) * (0.8 + ((k * 7 + Math.floor(r * 97)) % 5) * 0.08)
    c.strokeStyle = dry
      ? (k % 2 ? 'rgba(196, 180, 116, 0.78)' : 'rgba(160, 146, 92, 0.7)')
      : (k % 3 === 0 ? 'rgba(150, 174, 96, 0.82)' : k % 3 === 1 ? 'rgba(104, 134, 70, 0.8)' : 'rgba(84, 114, 60, 0.78)')
    c.lineWidth = 0.9
    c.beginPath()
    c.moveTo(x + u * 2, y)
    c.quadraticCurveTo(x + u * 2.6 + 0.4, y - h * 0.6, x + u * 3.6 + 1, y - h)
    c.stroke()
  }
}

function flower(c: CanvasRenderingContext2D, x: number, y: number, r: number, pick: number): void {
  const col = pick < 0.34 ? '#F2ECD8' : pick < 0.58 ? '#E7C65A' : pick < 0.8 ? '#D9A3B4' : '#A8B6DC'
  c.strokeStyle = 'rgba(88, 116, 62, 0.8)'
  c.lineWidth = 0.9
  c.beginPath(); c.moveTo(x, y); c.lineTo(x + 0.6, y - 3.4); c.stroke()
  c.fillStyle = col
  const s = 1.1 + r * 0.6
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + pick * 6
    c.beginPath()
    c.ellipse(x + 0.6 + Math.cos(a) * s, y - 3.6 + Math.sin(a) * s * 0.75, s * 0.75, s * 0.55, a, 0, Math.PI * 2)
    c.fill()
  }
  c.fillStyle = pick < 0.58 && pick >= 0.34 ? '#B8862E' : '#E9B44C'
  c.beginPath(); c.arc(x + 0.6, y - 3.6, s * 0.5, 0, Math.PI * 2); c.fill()
}

function pebbles(c: CanvasRenderingContext2D, x: number, y: number, seed: number): void {
  for (let i = 0; i < 3; i++) {
    const a = seed * 6.28 + i * 2.2
    const px = x + Math.cos(a) * 6, py = y + Math.sin(a) * 4
    const rx = 3.2 - i * 0.6, ry = 2.3 - i * 0.4
    c.fillStyle = 'rgba(70, 74, 60, 0.28)'
    c.beginPath(); c.ellipse(px + 1.2, py + 0.9, rx, ry, a, 0, Math.PI * 2); c.fill()
    c.fillStyle = i % 2 ? '#A49E8C' : '#B4AE9C'
    c.beginPath(); c.ellipse(px, py, rx, ry, a, 0, Math.PI * 2); c.fill()
    c.fillStyle = 'rgba(226, 220, 204, 0.8)'
    c.beginPath(); c.ellipse(px - rx * 0.25, py - ry * 0.3, rx * 0.5, ry * 0.4, a, 0, Math.PI * 2); c.fill()
  }
}

function mushrooms(c: CanvasRenderingContext2D, x: number, y: number, seed: number): void {
  for (let i = 0; i < 3; i++) {
    const mx = x + Math.cos(seed * 6 + i * 2.1) * 6
    const my = y + Math.sin(seed * 6 + i * 2.1) * 4
    c.fillStyle = '#EFE6D2'
    c.fillRect(mx - 1, my - 3, 2, 3.4)
    c.fillStyle = i % 2 ? '#C9525E' : '#D98E4A'
    c.beginPath(); c.ellipse(mx, my - 3.4, 3, 1.9, 0, Math.PI, 0); c.fill()
    c.fillStyle = 'rgba(251, 243, 228, 0.9)'
    c.beginPath(); c.arc(mx - 1, my - 4.2, 0.55, 0, Math.PI * 2); c.fill()
  }
}

function clover(c: CanvasRenderingContext2D, x: number, y: number, seed: number): void {
  c.fillStyle = 'rgba(104, 146, 78, 0.6)'
  for (let i = 0; i < 6; i++) {
    const a = seed * 6 + i * 1.3
    c.beginPath()
    c.ellipse(x + Math.cos(a) * 8, y + Math.sin(a) * 5, 2.8, 1.9, a, 0, Math.PI * 2)
    c.fill()
  }
  c.fillStyle = '#F7F1DE'
  c.beginPath(); c.arc(x + 3, y - 2, 1.3, 0, Math.PI * 2); c.fill()
  c.beginPath(); c.arc(x - 4, y + 1, 1.1, 0, Math.PI * 2); c.fill()
}

/** Paint the ground for a patch of the world. The context is in ground space. */
function paintGround(c: CanvasRenderingContext2D, g: Game, x0: number, y0: number, x1: number, y1: number): void {
  const W = g.world.w, H = g.world.h
  c.fillStyle = VOID
  c.fillRect(x0, y0, x1 - x0, y1 - y0)
  const ax = Math.max(x0, 0), ay = Math.max(y0, 0), bx = Math.min(x1, W), by = Math.min(y1, H)
  if (bx <= ax || by <= ay) return
  c.save()
  c.beginPath()
  c.rect(ax, ay, bx - ax, by - ay)
  c.clip()
  c.fillStyle = meadowPattern(c)
  c.fillRect(ax, ay, bx - ax, by - ay)
  const near = (x: number, y: number, r: number): boolean =>
    x + r > x0 && x - r < x1 && y + r > y0 && y - r < y1

  // ---- the lie of the land: broad soft fields of colour ----
  for (const z of zones) {
    if (!near(z.x, z.y, z.r * 1.5)) continue
    const o = (k: number): number => (((z.seed >> k) % 5) - 2) * z.r * 0.14
    const rot = (z.seed % 60) * 0.05
    if (z.kind === 'lush') {
      glow(c, z.x + o(0), z.y + o(1), z.r, z.r * 0.72, rot, '112, 154, 70', 0.34)
      glow(c, z.x + o(2) + z.r * 0.3, z.y + o(3), z.r * 0.6, z.r * 0.45, -rot, '132, 170, 84', 0.24)
    } else if (z.kind === 'dry') {
      glow(c, z.x + o(0), z.y + o(1), z.r, z.r * 0.68, rot, '186, 170, 102', 0.36)
      glow(c, z.x + o(2) - z.r * 0.25, z.y + o(3) + z.r * 0.15, z.r * 0.55, z.r * 0.4, -rot, '202, 184, 116', 0.24)
    } else if (z.kind === 'moss') {
      glow(c, z.x + o(0), z.y + o(1), z.r * 0.95, z.r * 0.66, rot, '70, 108, 70', 0.34)
      glow(c, z.x + o(2) + z.r * 0.2, z.y + o(3) + z.r * 0.1, z.r * 0.5, z.r * 0.38, 0, '58, 92, 62', 0.22)
    } else if (z.kind === 'scree') {
      glow(c, z.x + o(0), z.y + o(1), z.r * 0.8, z.r * 0.56, rot, '164, 156, 132', 0.36)
    } else {
      // a rise: the sun finds its western brow and leaves the eastern foot in shade
      glow(c, z.x + z.r * 0.22, z.y + z.r * 0.2, z.r, z.r * 0.7, 0.3, '52, 70, 38', 0.24)
      glow(c, z.x - z.r * 0.14, z.y - z.r * 0.14, z.r * 0.8, z.r * 0.56, 0.3, '226, 226, 160', 0.2)
    }
  }

  // ---- what the map's fixtures do to the earth around them ----
  for (const r of roots) {
    if (!near(r.x, r.y, 80)) continue
    if (r.kind === 'tree') {
      // the cool, mossy gloom of a wood floor, pooling where trees stand close
      glow(c, r.x + 6, r.y + 4, 40, 34, 0, '44, 68, 40', 0.2)
    } else if (r.kind === 'gold' || r.kind === 'stone') {
      // spoil and scree spilled round the digging
      const tone = r.kind === 'gold' ? '176, 158, 116' : '156, 152, 140'
      glow(c, r.x, r.y + 6, 62, 50, 0, tone, 0.5)
      glow(c, r.x + 14, r.y + 12, 38, 28, 0.4, '128, 116, 92', 0.28)
    } else {
      glow(c, r.x, r.y + 2, 30, 24, 0, '104, 150, 72', 0.3)
    }
  }

  // ---- the stream bed ----
  paintStreams(c, g)

  // ---- what has been built here ----
  const yards: Ent[] = []
  for (const e of g.ents) {
    if (hasYard(e) && near(e.x, e.y, yardReach(e))) yards.push(e)
  }
  const trodden = (x: number, y: number): boolean => {
    for (const e of yards) {
      const f = BUILDINGS[e.kind].foot
      if (Math.abs(x - e.x) < f * 1.05 && y > e.y - f * 1.5 && y < e.y + f * 0.75) return true
    }
    return false
  }

  // ---- everything small: sown on a jittered grid so no two patches match ----
  const CELL = 21
  const i0 = Math.floor((ax - 16) / CELL), i1 = Math.ceil((bx + 16) / CELL)
  const j0 = Math.floor((ay - 16) / CELL), j1 = Math.ceil((by + 16) / CELL)
  const salt = (g.mapSeed % 9973) + 1
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const pick = hash(i, j, salt)
      if (pick > 0.5) continue
      const x = (i + 0.15 + hash(i, j, salt + 1) * 0.7) * CELL
      const y = (j + 0.15 + hash(i, j, salt + 2) * 0.7) * CELL
      if (x < 6 || y < 6 || x > W - 6 || y > H - 6) continue
      if (g.streams.length && inWater(g, x, y, 10, true)) continue
      if (yards.length && trodden(x, y)) continue
      const r = hash(i, j, salt + 3)
      const where = groundAt(x, y)
      const dry = where === 'dry' || where === 'scree'
      if (pick < 0.2) { if (where !== null || r > 0.3) tuft(c, x, y, r, dry || (where !== 'lush' && r > 0.9)) }
      else if (pick < 0.3) { /* bare turf */ }
      else if (pick < 0.36) { if (where === 'scree' || r > 0.45) pebbles(c, x, y, r) }
      else if (pick < 0.44) { if (!dry) flower(c, x, y, r, hash(i, j, salt + 4)); else tuft(c, x, y, r, true) }
      else if (pick < 0.47) { if (where === 'moss' || where === 'lush' || r > 0.6) clover(c, x, y, r) }
      else if (pick < 0.485) { if (where === 'moss' || r > 0.7) mushrooms(c, x, y, r) }
      else if (where === 'lush') flower(c, x, y, r, hash(i, j, salt + 5))
    }
  }

  // ---- leaf litter and needles under the trees, over the grass ----
  for (const r of roots) {
    if (r.kind !== 'tree' || !near(r.x, r.y, 40)) continue
    const v = r.seed % 5
    const can = CANOPIES[r.seed % CANOPIES.length]
    const tint = v === 1 ? ['#6E5A3C', '#59492F'] : v === 3 ? [CANOPIES[2].lit, CANOPIES[2].mid] : [can.lit, can.mid]
    for (let k = 0; k < 9; k++) {
      const a = hash(r.seed, k, 11) * Math.PI * 2
      const d = 5 + hash(r.seed, k, 12) * 26
      const lx = r.x + 5 + Math.cos(a) * d, ly = r.y + 3 + Math.sin(a) * d * 0.85
      c.globalAlpha = v === 1 ? 0.5 : 0.62
      c.fillStyle = tint[k % 2]
      c.beginPath()
      c.ellipse(lx, ly, v === 1 ? 2.4 : 2, v === 1 ? 0.6 : 1.2, a, 0, Math.PI * 2)
      c.fill()
    }
    c.globalAlpha = 1
  }

  // ---- worn earth and a cast shadow under every building ----
  // Laid here, flat in the tilted plane, so they read as ground the building
  // stands on rather than a decal pasted under it.
  for (const e of yards) yardDecal(c, e)

  // ---- shade: what the trees and the rocks throw across all of that ----
  // One path, filled once, so the shadows of a wood run together into shade
  // instead of piling up darker wherever two overlap; and softened, because it
  // costs nothing here and no shadow outdoors has a drawn edge.
  c.save()
  const k = c.getTransform().a
  c.filter = `blur(${(1.1 * k).toFixed(1)}px)`
  c.fillStyle = 'rgba(26, 38, 26, 0.3)'
  c.beginPath()
  for (const e of g.ents) {
    if (!throwsShade(e) || !near(e.x + 20, e.y + 6, 90)) continue
    castShadow(c, e)
  }
  c.fill()
  c.restore()

  // ---- the rim: the meadow thins toward the edge of the world ----
  const F = 60
  const fade = (gx0: number, gy0: number, gx1: number, gy1: number, rx: number, ry: number, rw: number, rh: number): void => {
    const gr = c.createLinearGradient(gx0, gy0, gx1, gy1)
    gr.addColorStop(0, 'rgba(30, 42, 26, 0.9)')
    gr.addColorStop(1, 'rgba(30, 42, 26, 0)')
    c.fillStyle = gr
    c.fillRect(rx, ry, rw, rh)
  }
  if (ay < F) fade(0, 0, 0, F, ax, 0, bx - ax, F)
  if (by > H - F) fade(0, H, 0, H - F, ax, H - F, bx - ax, F)
  if (ax < F) fade(0, 0, F, 0, 0, ay, F, by - ay)
  if (bx > W - F) fade(W, 0, W - F, 0, W - F, ay, F, by - ay)
  c.restore()
}

// the fixtures whose shadows are part of the ground: they never move, and the
// tile is simply baked again on the rare day one of them is cut down or dug out
function throwsShade(e: Ent): boolean {
  return (e.kind === 'tree' || e.kind === 'goldmine' || e.kind === 'stonequarry' ||
    e.kind === 'berrybush') ? (e.amount ?? 1) > 0 : e.kind === 'crag'
}

// buildings wear the ground under them (fences and fields don't)
function hasYard(e: Ent): boolean {
  return isBuilding(e) && e.kind !== 'wall' && e.kind !== 'gate' && e.kind !== 'farm'
}
function yardReach(e: Ent): number {
  return BUILDINGS[e.kind].foot * 1.2 + 80
}

// the stream's direction where it passes a point (for framing the fords)
export function streamTangent(g: Game, x: number, y: number): { tx: number; ty: number } {
  let best = Infinity, tx = 0, ty = 1
  for (const s of g.streams) {
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const p = s.pts[i], q = s.pts[i + 1]
      const d = len(x - (p.x + q.x) / 2, y - (p.y + q.y) / 2)
      if (d < best) {
        best = d
        const dl = len(q.x - p.x, q.y - p.y) || 1
        tx = (q.x - p.x) / dl; ty = (q.y - p.y) / dl
      }
    }
  }
  return { tx, ty }
}

// the stream's bed, from its edge to its middle: [width relative to the
// stream's own, red, green, blue]
const DEPTHS: [number, number, number, number][] = [
  [0.5, 162, 203, 212], [-5, 134, 184, 204], [-12, 112, 167, 197],
  [-20, 94, 151, 188], [-29, 79, 138, 179], [-38, 71, 129, 171],
]

// Winding water: wet sand at the margin, pale shallows, and a darker channel
// down the middle, so it reads as having depth rather than being a blue road.
function paintStreams(c: CanvasRenderingContext2D, g: Game): void {
  if (!g.streams.length) return
  c.save()
  c.lineJoin = 'round'
  c.lineCap = 'round'
  for (const s of g.streams) {
    const path = (): void => {
      c.beginPath()
      c.moveTo(s.pts[0].x, s.pts[0].y - 40)
      for (let i = 0; i < s.pts.length; i++) c.lineTo(s.pts[i].x, s.pts[i].y)
      c.lineTo(s.pts[s.pts.length - 1].x, s.pts[s.pts.length - 1].y + 40)
    }
    const lay = (colour: string, width: number): void => {
      path(); c.strokeStyle = colour; c.lineWidth = Math.max(2, width); c.stroke()
    }
    const k = c.getTransform().a
    lay('rgba(96, 124, 70, 0.34)', s.w + 36)   // the lusher grass the water feeds
    lay('#AE9F74', s.w + 19)                   // damp earth
    lay('#CFC198', s.w + 12)                   // sand
    lay('rgba(240, 248, 250, 0.85)', s.w + 3)  // a line of foam where it laps
    // The water itself: bands from pale shallows to the dark of the channel,
    // run together with a blur so the bed shelves away instead of stepping.
    // Not every browser's canvas can blur; one that can't gets three times as
    // many bands, each a shade off the last, which comes to nearly the same.
    c.filter = `blur(${(1.5 * k).toFixed(1)}px)`
    const blurs = c.filter !== 'none'
    const bands = blurs ? DEPTHS.length : 18
    for (let i = 0; i < bands; i++) {
      // how far down the shelf this band is, 0 at the edge to 1 in the channel
      const u = bands === 1 ? 0 : i / (bands - 1)
      const at = u * (DEPTHS.length - 1)
      const lo = Math.min(DEPTHS.length - 2, Math.floor(at)), mix = at - lo
      const p = DEPTHS[lo], q = DEPTHS[lo + 1]
      const ch = (n: number): number => Math.round(p[n] + (q[n] - p[n]) * mix)
      lay(`rgb(${ch(1)}, ${ch(2)}, ${ch(3)})`, s.w + (p[0] + (q[0] - p[0]) * mix))
    }
    c.filter = 'none'
    // the current: faint streaks lying along the flow, each a little off the last
    c.lineCap = 'round'
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const p = s.pts[i], q = s.pts[i + 1]
      const dl = len(q.x - p.x, q.y - p.y) || 1
      const tx = (q.x - p.x) / dl, ty = (q.y - p.y) / dl
      const n = Math.max(2, Math.round(dl / 30))
      for (let m = 0; m < n; m++) {
        const u = hash(i, m, 31), side = (hash(i, m, 32) - 0.5) * (s.w - 14)
        const sx = p.x + (q.x - p.x) * u - ty * side, sy = p.y + (q.y - p.y) * u + tx * side
        const L = 7 + hash(i, m, 33) * 12
        c.strokeStyle = hash(i, m, 34) > 0.4 ? 'rgba(232, 244, 250, 0.2)' : 'rgba(30, 70, 110, 0.16)'
        c.lineWidth = 1.2
        c.beginPath()
        c.moveTo(sx, sy)
        c.quadraticCurveTo(sx + tx * L * 0.5 - ty * 1.6, sy + ty * L * 0.5 + tx * 1.6, sx + tx * L, sy + ty * L)
        c.stroke()
      }
    }
  }
  // fords: the bed comes up through clear water, and stepping stones cross it
  for (const f of g.fords) {
    const { tx: ftx, ty: fty } = streamTangent(g, f.x, f.y)
    const sw = g.streams[0]?.w ?? 46
    const seg = (half: number): void => {
      c.beginPath()
      c.moveTo(f.x - ftx * half, f.y - fty * half)
      c.lineTo(f.x + ftx * half, f.y + fty * half)
    }
    c.lineCap = 'round'
    c.strokeStyle = 'rgba(219, 205, 162, 0.35)'; c.lineWidth = sw - 2
    seg(f.r * 1.2); c.stroke()
    c.strokeStyle = 'rgba(219, 205, 162, 0.55)'
    seg(f.r * 0.95); c.stroke()
    c.strokeStyle = 'rgba(224, 211, 168, 0.65)'; c.lineWidth = sw - 6
    seg(f.r * 0.72); c.stroke()
    c.strokeStyle = 'rgba(168, 208, 228, 0.4)'; c.lineWidth = sw - 4
    seg(f.r * 1.05); c.stroke()
    const nx = -fty, ny = ftx
    for (let i = -2; i <= 2; i++) {
      const jig = Math.sin(f.x * 0.11 + i * 3.7)
      const sx = f.x + nx * i * sw * 0.18 + ftx * jig * 5
      const sy = f.y + ny * i * sw * 0.18 + fty * jig * 5
      c.fillStyle = 'rgba(40, 70, 96, 0.3)'
      c.beginPath(); c.ellipse(sx + 1.4, sy + 1.6, 5.8, 4.6, jig * 0.5, 0, Math.PI * 2); c.fill()
      c.fillStyle = (i + 2) % 2 ? '#B8B2A0' : '#CFC9B8'
      c.beginPath(); c.ellipse(sx, sy, 5.4, 4.4, jig * 0.5, 0, Math.PI * 2); c.fill()
      c.fillStyle = 'rgba(255, 255, 255, 0.35)'
      c.beginPath(); c.ellipse(sx - 1.2, sy - 1.3, 2, 1.3, jig * 0.5, 0, Math.PI * 2); c.fill()
    }
  }
  c.restore()
}

// ------------------------------------------------------------------ tiles

const slotOf = (i: number, j: number): number => (j + 4096) * 8192 + (i + 4096)

// What stands in or near each tile of the current layer and marks the ground —
// trees and rocks with their shade, buildings with their yards — summed every
// frame. A tile remembers the sum it was baked with; when the two disagree a
// tree has come down or a house has gone up, and the tile is stale.
let shadeCount = new Int32Array(0)
let gridW = 0, gridH = 0
function countShade(g: Game, L: Layer): void {
  gridW = Math.ceil(g.world.w * L.a / T) + 1
  gridH = Math.ceil(g.world.h * L.d / T) + 1
  if (shadeCount.length !== gridW * gridH) shadeCount = new Int32Array(gridW * gridH)
  else shadeCount.fill(0)
  for (const e of g.ents) {
    const yard = hasYard(e)
    if (!yard && !throwsShade(e)) continue
    // every tile this one's mark on the ground could reach into
    const rx0 = yard ? yardReach(e) : 70, rx1 = yard ? yardReach(e) : 110
    const ry0 = yard ? yardReach(e) : 84, ry1 = yard ? yardReach(e) : 96
    const i0 = Math.max(0, Math.floor((e.x - rx0) * L.a / T)), i1 = Math.min(gridW - 1, Math.floor((e.x + rx1) * L.a / T))
    const j0 = Math.max(0, Math.floor((e.y - ry0) * L.d / T)), j1 = Math.min(gridH - 1, Math.floor((e.y + ry1) * L.d / T))
    // weighted, so one thing going and another arriving doesn't cancel out —
    // and a building counts differently once its scaffolding is down
    const weight = 1 + (e.id % 61) + (yard && e.complete !== false ? 64 : 0)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) shadeCount[j * gridW + i] += weight
    }
  }
}
function shadeAt(i: number, j: number): number {
  return i < 0 || j < 0 || i >= gridW || j >= gridH ? 0 : shadeCount[j * gridW + i]
}

function paintTile(g: Game, L: Layer, t: Tile): void {
  const k = t.c.getContext('2d')
  if (!k) return
  k.setTransform(L.a, 0, 0, L.d, -t.i * T, -t.j * T)
  paintGround(k, g, t.i * T / L.a, t.j * T / L.d, (t.i + 1) * T / L.a, (t.j + 1) * T / L.d)
  t.shade = shadeAt(t.i, t.j)
}

function bake(g: Game, L: Layer, i: number, j: number): Tile {
  const c = spare.pop() ?? document.createElement('canvas')
  if (c.width !== T || c.height !== T) { c.width = T; c.height = T }
  const t: Tile = { c, i, j, used: frameNo, shade: 0 }
  paintTile(g, L, t)
  L.tiles.set(slotOf(i, j), t)
  tilePixels += T * T
  return t
}

function drop(L: Layer, key: number, t: Tile): void {
  L.tiles.delete(key)
  tilePixels -= T * T
  if (spare.length < 8) spare.push(t.c)
  else { t.c.width = 0; t.c.height = 0 } // hand the memory back now, not at the next GC
}
function dropLayer(L: Layer | null): void {
  if (L) for (const [k, t] of [...L.tiles]) drop(L, k, t)
}

// a tile that lies wholly off the map is just the dark; no need to keep one
function offMap(g: Game, L: Layer, i: number, j: number): boolean {
  return (i + 1) * T / L.a <= 0 || (j + 1) * T / L.d <= 0 || i * T / L.a >= g.world.w || j * T / L.d >= g.world.h
}

/**
 * Lay the ground under everything else. `lens` is the world-to-pixel mapping
 * the rest of the frame is using, and its offsets are whole pixels, so at the
 * zoom a layer was cut for its tiles land exactly on the pixel grid.
 */
export function drawGround(ctx: CanvasRenderingContext2D, g: Game, lens: Lens, pw: number, ph: number): void {
  frameNo++
  const key = `${g.mapSeed}:${g.world.w}x${g.world.h}`
  if (key !== landKey) {
    landKey = key
    dropLayer(cur); dropLayer(old)
    cur = old = null
    surveyLand(g)
  }
  if (lens.a === lastA) still++
  else { still = 0; lastA = lens.a }
  if (!cur) cur = { a: lens.a, d: lens.d, tiles: new Map() }
  else if (cur.a !== lens.a && (still >= SETTLE || lens.a > cur.a * 1.5 || lens.a < cur.a * 0.62)) {
    // The zoom has come to rest somewhere new (or a pinch has carried it so
    // far that stretching would show). Start a fresh layer at this scale and
    // keep the last one on screen underneath until the new one has filled in.
    dropLayer(old)
    old = cur
    cur = { a: lens.a, d: lens.d, tiles: new Map() }
  }
  countShade(g, cur)

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = VOID
  ctx.fillRect(0, 0, pw, ph)
  let bakes = BAKES_PER_FRAME
  // if there is no picture at all to hold while tiles trickle in (a new match,
  // a new map), make the whole screenful in one go
  if (!cur.tiles.size && !old) bakes = 1e9
  let complete = true
  for (const L of old ? [old, cur] : [cur]) {
    const k = lens.a / L.a
    ctx.imageSmoothingEnabled = k !== 1
    const i0 = Math.floor(-lens.e / k / T), i1 = Math.floor((pw - 1 - lens.e) / k / T)
    const j0 = Math.floor(-lens.f / k / T), j1 = Math.floor((ph - 1 - lens.f) / k / T)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (offMap(g, L, i, j)) continue
        let t = L.tiles.get(slotOf(i, j))
        if (L === cur) {
          if (!t && bakes > 0) { t = bake(g, L, i, j); bakes-- }
          // a tree has come down since this was painted: do it again, in place
          else if (t && t.shade !== shadeAt(i, j) && bakes > 0) { paintTile(g, L, t); bakes-- }
          if (!t) complete = false
        }
        if (!t) {
          if (!old) {
            ctx.fillStyle = '#7B9052'
            ctx.fillRect(Math.round(k * i * T + lens.e), Math.round(k * j * T + lens.f), Math.ceil(k * T), Math.ceil(k * T))
          }
          continue
        }
        t.used = frameNo
        if (k === 1) ctx.drawImage(t.c, i * T + lens.e, j * T + lens.f)
        else {
          const X0 = Math.round(k * i * T + lens.e), X1 = Math.round(k * (i + 1) * T + lens.e)
          const Y0 = Math.round(k * j * T + lens.f), Y1 = Math.round(k * (j + 1) * T + lens.f)
          ctx.drawImage(t.c, X0, Y0, X1 - X0, Y1 - Y0)
        }
      }
    }
  }
  ctx.restore()
  if (old && complete) { dropLayer(old); old = null }
  busy = old !== null || !complete

  // one tile of what is about to scroll into view, if there is time to spare
  if (bakes > 0 && lens.a === cur.a) {
    const i0 = Math.floor((-lens.e - AHEAD) / T), i1 = Math.floor((pw - 1 - lens.e + AHEAD) / T)
    const j0 = Math.floor((-lens.f - AHEAD) / T), j1 = Math.floor((ph - 1 - lens.f + AHEAD) / T)
    ahead: for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (offMap(g, cur, i, j)) continue
        const t = cur.tiles.get(slotOf(i, j))
        if (t) { t.used = frameNo; continue }
        bake(g, cur, i, j)
        break ahead
      }
    }
  }

  if (tilePixels > BUDGET) {
    const idle: [Layer, number, Tile][] = []
    for (const L of old ? [old, cur] : [cur]) {
      for (const [k, t] of L.tiles) if (t.used !== frameNo) idle.push([L, k, t])
    }
    idle.sort((p, q) => p[2].used - q[2].used)
    for (const [L, k, t] of idle) {
      if (tilePixels <= BUDGET * 0.85) break
      drop(L, k, t)
    }
  }
}

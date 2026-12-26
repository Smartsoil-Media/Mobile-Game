// Cosy storybook sprites, all drawn with canvas vector shapes.
import { Ent, CivId, TEAM_COLOR, TILT, BUILDINGS } from './data'

// the buildings have a file, and a kit, of their own
export {
  setLayer, drawHouse, drawTC, drawBarracks, drawArcheryRange, drawStable, drawWatchtower,
  drawLumberCamp, drawMiningCamp, drawMill, drawSiegeWorkshop, drawChurch, drawMinistry,
  drawAbbeyMill, drawKingsBarracks, drawGuildhall, drawWhiteKeep,
  drawChamberOfCommerce, drawCavalrySchool, drawRoyalVineyard, drawRedPalace,
  drawWall, drawGate, drawSite, lookOf,
} from './buildings'

// The palette for everything that isn't a building: people, animals, the
// things they carry and the things they gather.
const SKIN = '#E8BC8C'
const WOOD = '#6B5238'
const WOOD_DARK = '#4A3722'
const TIMBER = '#B79A76'
const TIMBER_EDGE = '#8A6C49'
const STONE_FOOT = '#A9A396'
const STONE_FOOT_DOT = '#948E82'

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// Tilt the sprite toward its direction of travel. Caller must save/restore.
// The heading is mirrored onto the facing side so the lean is symmetric.
export function lean(ctx: CanvasRenderingContext2D, e: Ent, factor: number, cap: number): void {
  if (!e.stepped || e.heading === undefined) return
  const f = (e.face ?? 1) >= 0 ? 1 : -1
  const h = e.heading
  const rel = Math.atan2(Math.sin(h), f * Math.cos(h))
  const tilt = f * Math.max(-cap, Math.min(cap, rel * factor))
  ctx.translate(e.x, e.y)
  ctx.rotate(tilt)
  ctx.translate(-e.x, -e.y)
}

// One sun for the whole meadow, sitting high in the upper left. Every shadow
// in the game leans the same way off it, which is most of why the world reads
// as lit rather than merely coloured.
// The sun sits low in the west, so shadows lie along the ground to the EAST —
// mostly sideways, only slightly toward the camera. A steeper sun throws the
// shadow straight out of the front of a building, which reads as a puddle under
// it rather than something the building is casting.
export const SUN_X = 0.44 // how far a shadow reaches east, per unit of height
export const SUN_Y = 0.13 // ...and how little it drifts toward the viewer

// Buildings draw their shadow and worn earth in the ground pass, where those
// things actually lie flat. While one is being painted this is switched off so
// they don't get a second, upright set on top.
let decals = true
export function setDecals(on: boolean): void { decals = on }

export function shadow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  if (!decals) return
  // two stacked ellipses: a wide soft penumbra and a tighter contact patch, so
  // the object looks planted instead of floating on a decal
  ctx.fillStyle = 'rgba(44, 54, 36, 0.22)'
  ctx.beginPath()
  ctx.ellipse(x + w * SUN_X * 0.3, y + h * SUN_Y * 0.5, w, h, 0, 0, Math.PI * 2)
  ctx.fill()
}



// Trees are the most numerous thing in the meadow, and sway aside each one is
// the same picture every frame — so the renderer bakes each distinct tree into
// the sprite atlas (see baked.ts) and this painter only runs when one is new.
export function drawTree(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  paintTree(ctx, e, t)
}

// The trodden earth a building sits in — softens the join to the grass so
// nothing looks pasted onto the meadow.
export function plot(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  if (!decals) return
  // kept for anything that still wants a quick scuff; buildings get the real
  // treatment from groundDecal(), drawn flat on the ground where it belongs
  ctx.fillStyle = 'rgba(112, 96, 70, 0.08)'
  ctx.beginPath(); ctx.ellipse(x, y + 1, w * 0.4, w * 0.14, 0, 0, Math.PI * 2); ctx.fill()
}

// Worn earth and a cast shadow, drawn in GROUND space so both lie flat in the
// tilted plane. Drawn inside the sprite they stood upright with the walls,
// which is exactly why they read as decals pasted under the building instead
// of ground the building is standing on.
//
// The dirt is a seeded wobbly ring rather than an ellipse: a clean oval repeated
// under every building is the most obviously artificial thing on the map.
function wobbleRing(ctx: CanvasRenderingContext2D, cx: number, cy: number,
                    r: number, seed: number, squash: number): void {
  ctx.beginPath()
  const N = 14
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2
    // three offset sines make a lumpy radius that never repeats around the ring
    const k = 1
      + Math.sin(a * 3 + seed) * 0.13
      + Math.sin(a * 5 - seed * 1.7) * 0.08
      + Math.sin(a * 2 + seed * 0.6) * 0.06
    const px = cx + Math.cos(a) * r * k
    const py = cy + Math.sin(a) * r * k * squash
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py)
  }
  ctx.closePath()
}

// Buildings don't move, so their shadow and worn earth are the same paths every
// frame — about fifty of them per building. Bake each distinct one once and blit
// it instead; identical buildings share a bake. This is the same trick as the
// tree cache, and for the same reason: the gesture tests start dropping drag
// samples once a frame goes much past twenty milliseconds.
const DECAL_CACHE = new Map<string, { c: HTMLCanvasElement; ox: number; oy: number }>()

export function groundDecal(ctx: CanvasRenderingContext2D, e: Ent, foot: number,
                            tall: number): void {
  const key = `${e.kind}:${e.seed % 12}:${Math.round(foot)}:${Math.round(tall)}`
  let hit = DECAL_CACHE.get(key)
  if (!hit) {
    if (DECAL_CACHE.size > 160) { paintDecal(ctx, e, foot, tall); return }
    const pad = Math.ceil(foot * 1.9 + tall * 1.5 + 24) // + room for the blur to spread
    const c = document.createElement('canvas')
    c.width = pad * 2
    c.height = pad * 2
    const g = c.getContext('2d')
    if (!g) { paintDecal(ctx, e, foot, tall); return }
    g.translate(pad, pad)
    paintDecal(g, { ...e, x: 0, y: 0 } as Ent, foot, tall)
    hit = { c, ox: pad, oy: pad }
    DECAL_CACHE.set(key, hit)
  }
  ctx.drawImage(hit.c, e.x - hit.ox, e.y - hit.oy)
}

// How tall each building stands for the purpose of its shadow, in its own
// art's units. Most come up about as high as a hall's ridge; a keep does not,
// and a tower's shadow should be the long one in the village.
const LOFT: Record<string, number> = {
  whitekeep: 58, redpalace: 60, church: 44, watchtower: 42, kingsbarracks: 42, ministry: 42, towncenter: 38,
}
/** The yard and shadow under building `e`, laid flat on the ground. */
export function yardDecal(ctx: CanvasRenderingContext2D, e: Ent): void {
  const bd = BUILDINGS[e.kind]
  const k = bd.art ? bd.foot / bd.art : 1
  groundDecal(ctx, e, bd.foot * 0.62, (e.complete === false ? 14 : LOFT[e.kind] ?? 34) * k)
}

function paintDecal(ctx: CanvasRenderingContext2D, e: Ent, foot: number,
                    tall: number): void {
  const seed = (e.seed % 1000) * 0.017
  const x = e.x, y = e.y
  // These are baked into an offscreen canvas once, so a real blur costs nothing
  // per frame. Hard-edged shapes are what made the shadow and the worn ground
  // read as decals stuck under the building — nothing outdoors has an outline
  // that crisp. Softness is doing most of the blending here.
  const soft = (px: number): boolean => {
    ctx.filter = `blur(${px.toFixed(1)}px)`
    return ctx.filter !== 'none'   // false on a context that can't blur
  }
  const sharp = (): void => { ctx.filter = 'none' }

  // ---- worn earth, softest of the three: it has no edge at all in life ----
  soft(Math.max(2.2, foot * 0.13))
  ctx.fillStyle = 'rgba(124, 101, 66, 0.38)'
  wobbleRing(ctx, x, y + foot * 0.12, foot * 0.78, seed, 0.70); ctx.fill()
  ctx.fillStyle = 'rgba(112, 92, 62, 0.30)'
  wobbleRing(ctx, x - foot * 0.14, y - foot * 0.04, foot * 0.55, seed * 2.3 + 1, 0.68); ctx.fill()
  ctx.fillStyle = 'rgba(136, 114, 78, 0.24)'
  wobbleRing(ctx, x + foot * 0.2, y + foot * 0.24, foot * 0.36, seed * 3.1 + 2, 0.66); ctx.fill()
  // the tramped threshold at the door, and the path trailing off it
  ctx.fillStyle = 'rgba(122, 100, 68, 0.42)'
  ctx.beginPath()
  ctx.ellipse(x, y + foot * 0.30, foot * 0.40, foot * 0.30, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(112, 92, 62, 0.26)'
  ctx.beginPath()
  ctx.ellipse(x + foot * 0.06, y + foot * 0.66, foot * 0.28, foot * 0.34, 0.15, 0, Math.PI * 2)
  ctx.fill()
  // loose scuffs further out, softer still, so the worn ground fades into grass
  soft(Math.max(3, foot * 0.2))
  for (let i = 0; i < 6; i++) {
    const a = seed * 4 + i * 2.39
    const d = foot * (0.66 + ((i * 37 + e.seed) % 45) / 100)
    ctx.fillStyle = i % 2 ? 'rgba(120, 98, 64, 0.15)' : 'rgba(104, 86, 58, 0.11)'
    ctx.beginPath()
    ctx.ellipse(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.64,
      foot * (0.13 + (i % 3) * 0.05), foot * 0.08, a, 0, Math.PI * 2)
    ctx.fill()
  }

  // ---- the shadow the building throws ----
  // Two passes. A long soft penumbra reaching away from the sun, then a shorter,
  // darker, tighter core near the wall: a shadow is sharpest where it meets the
  // thing casting it and loses its edge with distance, and drawing both is what
  // separates a shadow from a grey shape lying on the grass.
  // The footprint swept along the sun's direction: the shadow is the ground
  // between the building's base and where that base would land if you slid it
  // east. Sweeping it forward instead — which is what a quad hung off the front
  // edge does — puts the shadow in front of the door, where no shadow belongs.
  const sx = tall * SUN_X * 1.95, sy = tall * SUN_Y * 1.95
  const f = foot * 0.72
  const quad = (ex: number, ey: number, spread: number): void => {
    const g = f * (1 + spread * 0.08)
    // The footprint is SQUARE, and this is drawn in ground space, which already
    // squashes by TILT. Laying it out half as deep as it is wide flattens it a
    // second time — which is why the shadow never reached back to the rear wall
    // and sat as a band across the front instead. Same mistake the contact pool
    // had. Square here, flattened once by the view.
    const back = y - g * 1.55   // the rear wall's foot
    const front = y + g * 0.2   // just past the near wall
    ctx.beginPath()
    ctx.moveTo(x - g, back)                 // back-left corner of the building
    ctx.lineTo(x + g, back)                 // back-right
    ctx.lineTo(x + g + ex, back + ey)       // and the whole footprint slid east
    ctx.lineTo(x + g + ex, front + ey)
    ctx.lineTo(x - g + ex * 0.3, front + ey * 0.3)
    ctx.lineTo(x - g, front)
    ctx.closePath()
    ctx.fill()
  }
  soft(Math.max(1.5, tall * 0.05))
  ctx.fillStyle = 'rgba(38, 46, 32, 0.26)'
  quad(sx * 1.12, sy * 1.12, 1)
  soft(Math.max(0.6, tall * 0.018))
  ctx.fillStyle = 'rgba(34, 42, 28, 0.42)'
  quad(sx * 0.62, sy * 0.62, 0)

  // The contact patch. Laid out round because ground space squashes it by TILT
  // anyway, and tight and dark, because something touching the ground is
  // darkest exactly where it touches.
  soft(Math.max(1.0, foot * 0.04))
  ctx.fillStyle = 'rgba(30, 38, 26, 0.38)'
  ctx.beginPath()
  ctx.ellipse(x + f * 0.08, y, f * 1.02, f * 0.88, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(24, 31, 20, 0.34)'
  ctx.beginPath()
  ctx.ellipse(x + f * 0.04, y, f * 0.7, f * 0.58, 0, 0, Math.PI * 2)
  ctx.fill()
  sharp()
}

// Nothing in a meadow meets the ground along a clean straight line, but a wall
// drawn with fillRect does exactly that — and no amount of shadow fixes it,
// because the eye reads an uninterrupted horizontal edge as a card standing in
// FRONT of the ground rather than something sitting in it. So grass grows up
// over the foot of every building, drawn after the walls so it genuinely
// overlaps them and breaks that line. This is what actually plants them.
export function baseSkirt(ctx: CanvasRenderingContext2D, e: Ent, halfW: number): void {
  const y = e.y
  // Dense and short. Sparse tall blades read as chives standing about in the
  // field; what tucks a wall in is a close fringe that actually touches it.
  const n = Math.max(18, Math.round(halfW / 1.15))
  for (let i = 0; i < n; i++) {
    // seeded, so a building's own fringe never shimmers between frames
    const r1 = ((e.seed * 37 + i * 101) % 1000) / 1000
    const r2 = ((e.seed * 61 + i * 233) % 1000) / 1000
    const r3 = ((e.seed * 17 + i * 397) % 1000) / 1000
    const bx = e.x - halfW * 1.06 + (halfW * 2.12) * ((i + (r1 - 0.5) * 1.6) / n)
    // Grass doesn't grow where feet fall. The doorway is in the middle of the
    // front wall, so wear is heaviest there and eases off toward the corners,
    // where nothing walks and growth actually gathers. Same curve the trodden
    // earth uses underneath, so the bare ground and the bare fringe agree.
    const t = Math.min(1, Math.abs(bx - e.x) / halfW)
    const lush = Math.max(0, Math.min(1, (t - 0.09) * 1.9))
    if (lush < 0.18 || r3 * 0.7 > lush) continue // trodden bare at the threshold
    const by = y + (r2 - 0.4) * 3.2          // some in front of the wall, some behind
    const h = (1.5 + r3 * 2.2) * (0.55 + lush * 0.75)
    const lean = (r1 - 0.5) * 2.6
    ctx.strokeStyle = r3 > 0.58 ? 'rgba(134, 154, 96, 0.7)' : 'rgba(100, 120, 68, 0.72)'
    ctx.lineWidth = 0.7 + r2 * 0.5
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(bx, by + 1.2)
    ctx.quadraticCurveTo(bx + lean * 0.4, by - h * 0.55, bx + lean, by - h)
    ctx.stroke()
    if (r1 > 0.9) {
      ctx.fillStyle = r2 > 0.5 ? 'rgba(230, 222, 198, 0.9)' : 'rgba(216, 190, 104, 0.9)'
      ctx.beginPath(); ctx.arc(bx + lean, by - h, 1.1, 0, Math.PI * 2); ctx.fill()
    }
  }
  // fuller tufts at the two corners, where growth actually gathers against a wall
  for (const side of [-1, 1]) {
    const r = ((e.seed * 53 + (side + 2) * 191) % 1000) / 1000
    const bx = e.x + side * halfW * (0.94 + r * 0.1)
    ctx.strokeStyle = 'rgba(110, 132, 74, 0.75)'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    for (let k = -1; k <= 1; k++) {
      ctx.moveTo(bx + k * 1.5, y + 1.6)
      ctx.quadraticCurveTo(bx + k * 1.7, y - 2.2, bx + k * 2.1 + side * 0.7, y - 3.8 - r * 1.6)
    }
    ctx.stroke()
  }
}

// ---------- Resources ----------

// ---------------------------------------------------------------- woodland
// The meadow turns in autumn, so the canopy palette runs from held-on green
// through gold and rust to deep maple red. Each tree picks one family from its
// seed and keeps it, so the wood looks planted rather than randomised.
type Canopy = { shade: string; mid: string; lit: string }
export const CANOPIES: Canopy[] = [
  { shade: '#8E3526', mid: '#B4442E', lit: '#D26B44' }, // maple, turned hard
  { shade: '#9A5822', mid: '#C0762F', lit: '#DF9A4C' }, // orange
  { shade: '#94742A', mid: '#BE9C38', lit: '#DCC059' }, // gold
  { shade: '#4E6331', mid: '#6B8342', lit: '#8CA659' }, // still green
]
const BARK = '#4A3B2C'
const BARK_LIT = '#63503C'

// A canopy is built in three passes — shade offset away from the sun, mid
// tone, then a smaller lit cluster up toward the light. Overlapping circles
// read as foliage far better than one silhouette does.
// blend two #rrggbb colours: k = 0 is all `a`, 1 is all `b`
function mixHex(a: string, b: string, k: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16)
  const ch = (sh: number): number => Math.round(((pa >> sh) & 255) * (1 - k) + ((pb >> sh) & 255) * k)
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`
}
// a cheap stable dice roll off two integers, for scattering detail by seed
function dice(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0
  h = (h ^ (h >>> 13)) * 1274126177
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

// A crown of leaves. Built up the way the eye reads one: a dark mass first,
// the body of the foliage over it, then the light — which only ever falls on
// the upper left — and last the small stuff that makes it leaves and not
// balloons: a ragged edge, and flecks of sun and shadow through the middle.
function canopy(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number,
                c: Canopy, blobs: [number, number, number][], sway: number, seed = 0): void {
  const deep = mixHex(c.shade, '#1B2618', 0.42)
  const glint = mixHex(c.lit, '#FFF3C4', 0.4)
  const disc = (x: number, y: number, r: number): void => {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill()
  }
  // the dark underside, slipped down and away from the sun
  ctx.fillStyle = deep
  for (const [ox, oy, r] of blobs) disc(cx + (ox + 2.6) * s + sway * 0.3, cy + (oy + 2.8) * s, r * s)
  ctx.fillStyle = c.shade
  for (const [ox, oy, r] of blobs) disc(cx + (ox + 1.1) * s + sway * 0.4, cy + (oy + 1.0) * s, r * 0.98 * s)
  // a ragged outline: small clumps of leaf standing proud of each mass
  for (let i = 0; i < blobs.length; i++) {
    const [ox, oy, r] = blobs[i]
    const n = Math.round(r * 0.9)
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + dice(seed + i, k) * 0.7
      const lit = Math.cos(a + 2.3) > 0.2 // the side toward the sun
      ctx.fillStyle = lit ? c.mid : c.shade
      disc(cx + (ox + Math.cos(a) * r * 0.9) * s + sway * 0.5,
        cy + (oy + Math.sin(a) * r * 0.9) * s, (1.9 + dice(seed + k, i) * 1.5) * s)
    }
  }
  ctx.fillStyle = c.mid
  for (const [ox, oy, r] of blobs) disc(cx + ox * s + sway * 0.5, cy + oy * s, r * 0.9 * s)
  // where the sun lands
  ctx.fillStyle = c.lit
  for (const [ox, oy, r] of blobs) {
    if (r < 6.5) continue
    disc(cx + (ox - r * 0.24) * s + sway * 0.7, cy + (oy - r * 0.26) * s, r * 0.58 * s)
  }
  ctx.fillStyle = glint
  for (const [ox, oy, r] of blobs) {
    if (r < 8.5) continue
    disc(cx + (ox - r * 0.38) * s + sway * 0.8, cy + (oy - r * 0.42) * s, r * 0.27 * s)
  }
  // leaves: flecks of light scattered over the body and of shadow through the lit side
  for (let i = 0; i < blobs.length; i++) {
    const [ox, oy, r] = blobs[i]
    const n = Math.round(r * 1.1)
    for (let k = 0; k < n; k++) {
      const a = dice(seed + i * 7, k) * Math.PI * 2
      const d = Math.sqrt(dice(seed + k * 3, i + 11)) * r * 0.82
      const fx = ox + Math.cos(a) * d, fy = oy + Math.sin(a) * d
      const sunny = (fx - ox) + (fy - oy) < -r * 0.1
      ctx.fillStyle = sunny ? (k % 3 ? c.mid : c.shade) : (k % 3 ? c.lit : c.mid)
      ctx.globalAlpha = sunny ? 0.55 : 0.6
      ctx.beginPath()
      ctx.ellipse(cx + fx * s + sway * 0.6, cy + fy * s, 1.7 * s, 1.0 * s, a, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.globalAlpha = 1
}

// a tapering trunk, flared at the root, with a couple of branches reaching into the crown
function trunk(ctx: CanvasRenderingContext2D, x: number, y: number, h: number,
               w: number, s: number): void {
  ctx.fillStyle = BARK
  ctx.beginPath()
  ctx.moveTo(x - w * 1.5 * s, y + 0.6 * s)
  ctx.quadraticCurveTo(x - w * 0.6 * s, y - h * 0.12 * s, x - w * 0.5 * s, y - h * 0.4 * s)
  ctx.lineTo(x - w * 0.36 * s, y - h * s)
  ctx.lineTo(x + w * 0.36 * s, y - h * s)
  ctx.lineTo(x + w * 0.5 * s, y - h * 0.4 * s)
  ctx.quadraticCurveTo(x + w * 0.6 * s, y - h * 0.12 * s, x + w * 1.5 * s, y + 0.6 * s)
  ctx.quadraticCurveTo(x, y + 1.8 * s, x - w * 1.5 * s, y + 0.6 * s)
  ctx.closePath()
  ctx.fill()
  // the side away from the sun
  ctx.fillStyle = 'rgba(28, 20, 14, 0.34)'
  ctx.beginPath()
  ctx.moveTo(x + w * 0.05 * s, y - h * s)
  ctx.lineTo(x + w * 0.36 * s, y - h * s)
  ctx.lineTo(x + w * 0.5 * s, y - h * 0.4 * s)
  ctx.quadraticCurveTo(x + w * 0.6 * s, y - h * 0.12 * s, x + w * 1.5 * s, y + 0.6 * s)
  ctx.lineTo(x + w * 0.2 * s, y + 1.2 * s)
  ctx.closePath()
  ctx.fill()
  // sunlit edge down the left flank
  ctx.strokeStyle = BARK_LIT
  ctx.lineWidth = 1.2 * s
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x - w * 0.9 * s, y - h * 0.06 * s)
  ctx.quadraticCurveTo(x - w * 0.42 * s, y - h * 0.4 * s, x - w * 0.24 * s, y - h * 0.92 * s)
  ctx.stroke()
  // branches
  ctx.strokeStyle = BARK
  ctx.lineWidth = 1.7 * s
  ctx.beginPath()
  ctx.moveTo(x, y - h * 0.62 * s); ctx.lineTo(x - w * 2.1 * s, y - h * 0.98 * s)
  ctx.moveTo(x, y - h * 0.74 * s); ctx.lineTo(x + w * 2.1 * s, y - h * 1.04 * s)
  ctx.stroke()
}

// the three ways a broadleaf grows here, picked by the tree's seed: a round
// oak, a taller ash, and a wide lime that spreads into two heads
const CROWNS: [number, number, number][][] = [
  [[-10, 5, 10.5], [10, 4, 10], [0, -7, 12.5], [-4, 7, 10], [6, -3, 9], [-9, -5, 7.5]],
  [[-6.5, 7, 9], [6.5, 6, 8.5], [-2, -3, 10.5], [3, -12, 8.5], [-4, 9, 8], [5, -1, 7.5]],
  [[-12, 3, 9.5], [11, 2, 10], [-3, -5, 10], [6, -8, 8.5], [0, 7, 10.5], [-8, 8, 7]],
]

export function paintTree(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  if ((e.amount ?? 0) <= 0) {
    // felled: a raw stump, pale heartwood against the weathered bark
    shadow(ctx, e.x, e.y + 3, 9, 3.6)
    ctx.fillStyle = 'rgba(178, 150, 108, 0.5)' // sawdust round the base
    ctx.beginPath(); ctx.ellipse(e.x + 4, e.y + 3.4, 7.5, 2.6, 0.2, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = BARK
    rr(ctx, e.x - 6, e.y - 7, 12, 11, 2.5)
    ctx.fill()
    ctx.fillStyle = 'rgba(28, 20, 14, 0.34)'
    rr(ctx, e.x + 1, e.y - 7, 5, 11, 2.5)
    ctx.fill()
    ctx.fillStyle = '#C2A57E'
    ctx.beginPath(); ctx.ellipse(e.x, e.y - 7, 6, 3.2, 0, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = 'rgba(120, 96, 68, 0.75)'
    ctx.lineWidth = 0.8
    ctx.beginPath(); ctx.ellipse(e.x, e.y - 7, 4, 2.1, 0, 0, Math.PI * 2); ctx.stroke()
    ctx.beginPath(); ctx.ellipse(e.x - 0.4, e.y - 7, 2, 1, 0, 0, Math.PI * 2); ctx.stroke()
    return
  }
  const sway = Math.sin(t * 0.8 + e.seed) * 1.5
  const full = (e.amount ?? 60) / 60
  const s = 0.78 + 0.30 * full
  const variant = e.seed % 5
  const c = CANOPIES[e.seed % CANOPIES.length]

  if (variant === 1) {
    // conifer: holds its dark green all year, a spire among the turned crowns
    shadow(ctx, e.x, e.y + 3, 13 * s, 5 * s)
    ctx.fillStyle = BARK
    rr(ctx, e.x - 2.6 * s, e.y - 12 * s, 5.2 * s, 15 * s, 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(28, 20, 14, 0.34)'
    rr(ctx, e.x + 0.4 * s, e.y - 12 * s, 2.2 * s, 15 * s, 1.5)
    ctx.fill()
    // each skirt of boughs: a ragged hem, the sun on its left shoulder, and
    // the shadow of the skirt above lying across its top
    const tiers: [number, number][] = [[-6, 15.5], [-14, 13.5], [-21, 11.2], [-27.5, 8.8], [-33, 6]]
    for (let i = 0; i < tiers.length; i++) {
      const [oy, w] = tiers[i]
      const sk = sway * (0.15 + i * 0.2)
      const top = e.y + (oy - 12) * s, hem = e.y + oy * s
      const skirt = (x0: number, x1: number, fill: string): void => {
        ctx.fillStyle = fill
        ctx.beginPath()
        ctx.moveTo(e.x + sk, top)
        const teeth = 6
        for (let k = 0; k <= teeth; k++) {
          const u = k / teeth
          const x = x0 + (x1 - x0) * u
          // hem dips between the boughs
          ctx.lineTo(e.x + x * s, hem + (k % 2 ? -1.6 : 1.2) * s * (0.6 + dice(e.seed % 5 + i, k) * 0.8))
        }
        ctx.closePath(); ctx.fill()
      }
      skirt(-w, w, i % 2 ? '#35492F' : '#2C3F29')
      skirt(-w, -w * 0.18, 'rgba(120, 150, 92, 0.42)')  // sunlit shoulder
      skirt(w * 0.3, w, 'rgba(14, 24, 16, 0.3)')         // the far side
      if (i > 0) {                                        // shade from the skirt above
        ctx.fillStyle = 'rgba(14, 24, 16, 0.32)'
        ctx.beginPath()
        ctx.moveTo(e.x + sk, top)
        ctx.lineTo(e.x - w * 0.42 * s, top + 6.5 * s)
        ctx.lineTo(e.x + w * 0.5 * s, top + 6.5 * s)
        ctx.closePath(); ctx.fill()
      }
    }
    return
  }

  if (variant === 3) {
    // birch: slender pale trunk, an airy gold crown high up
    shadow(ctx, e.x, e.y + 3, 11 * s, 4.4 * s)
    ctx.fillStyle = '#DDD6C4'
    ctx.beginPath()
    ctx.moveTo(e.x - 3.4 * s, e.y + 0.6 * s)
    ctx.quadraticCurveTo(e.x - 1.7 * s, e.y - 12 * s, e.x - 1.5 * s, e.y - 24 * s)
    ctx.lineTo(e.x + 1.5 * s, e.y - 24 * s)
    ctx.quadraticCurveTo(e.x + 1.7 * s, e.y - 12 * s, e.x + 3.4 * s, e.y + 0.6 * s)
    ctx.closePath(); ctx.fill()
    ctx.fillStyle = 'rgba(96, 92, 82, 0.4)' // the side away from the sun
    ctx.beginPath()
    ctx.moveTo(e.x + 0.5 * s, e.y - 24 * s)
    ctx.lineTo(e.x + 1.5 * s, e.y - 24 * s)
    ctx.quadraticCurveTo(e.x + 1.7 * s, e.y - 12 * s, e.x + 3.4 * s, e.y + 0.6 * s)
    ctx.lineTo(e.x + 0.8 * s, e.y + 0.6 * s)
    ctx.closePath(); ctx.fill()
    ctx.strokeStyle = 'rgba(58, 50, 40, 0.75)'
    ctx.lineWidth = 1.1 * s
    ctx.lineCap = 'butt'
    ctx.beginPath()
    ctx.moveTo(e.x - 2.3 * s, e.y - 5 * s); ctx.lineTo(e.x - 0.2 * s, e.y - 5.4 * s)
    ctx.moveTo(e.x + 0.6 * s, e.y - 9 * s); ctx.lineTo(e.x + 2.2 * s, e.y - 9 * s)
    ctx.moveTo(e.x - 2 * s, e.y - 13 * s); ctx.lineTo(e.x - 0.4 * s, e.y - 13.4 * s)
    ctx.moveTo(e.x + 0.2 * s, e.y - 17 * s); ctx.lineTo(e.x + 1.6 * s, e.y - 17 * s)
    ctx.moveTo(e.x - 1.5 * s, e.y - 21 * s); ctx.lineTo(e.x - 0.2 * s, e.y - 21.2 * s)
    ctx.stroke()
    canopy(ctx, e.x, e.y - 29 * s, s, CANOPIES[2],
      [[-7, 3, 8], [7, 2, 7.5], [0, -4, 9], [-2, 6, 7], [5, -6, 6]], sway, 3)
    return
  }

  // broadleaf — the workhorse of the wood
  shadow(ctx, e.x, e.y + 4, 15 * s, 6 * s)
  trunk(ctx, e.x, e.y, 18, 3.6, s)
  canopy(ctx, e.x, e.y - 26 * s, s, c, CROWNS[variant >> 1], sway, variant * 13 + (e.seed % CANOPIES.length))
}

// a little fleur-de-lis, the French signature, at (x, y) roughly s tall
function fleur(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color = '#E9B44C'): void {
  ctx.fillStyle = color
  ctx.beginPath() // center petal
  ctx.moveTo(x, y - s)
  ctx.quadraticCurveTo(x + s * 0.34, y - s * 0.3, x, y + s * 0.28)
  ctx.quadraticCurveTo(x - s * 0.34, y - s * 0.3, x, y - s)
  ctx.fill()
  ctx.beginPath() // side petals curling out
  ctx.moveTo(x - s * 0.16, y - s * 0.1)
  ctx.quadraticCurveTo(x - s * 0.8, y - s * 0.55, x - s * 0.62, y + s * 0.16)
  ctx.quadraticCurveTo(x - s * 0.4, y + s * 0.3, x - s * 0.16, y + s * 0.12)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(x + s * 0.16, y - s * 0.1)
  ctx.quadraticCurveTo(x + s * 0.8, y - s * 0.55, x + s * 0.62, y + s * 0.16)
  ctx.quadraticCurveTo(x + s * 0.4, y + s * 0.3, x + s * 0.16, y + s * 0.12)
  ctx.fill()
  ctx.fillRect(x - s * 0.34, y + s * 0.3, s * 0.68, s * 0.2) // the band
}

export function drawCrag(ctx: CanvasRenderingContext2D, e: Ent): void {
  const R = e.r
  const tilt = ((e.seed % 5) - 2) * 0.06
  shadow(ctx, e.x, e.y + R * 0.42, R * 1.15, R * 0.42)
  // a cosy pile of rounded boulders, lit from the upper left
  const boulder = (ox: number, oy: number, rx: number, ry: number, base: string, lit: string) => {
    ctx.fillStyle = base
    ctx.beginPath()
    ctx.ellipse(e.x + ox * R, e.y + oy * R, rx * R, ry * R, tilt, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = lit
    ctx.beginPath()
    ctx.ellipse(e.x + (ox - rx * 0.24) * R, e.y + (oy - ry * 0.3) * R, rx * R * 0.62, ry * R * 0.55, tilt, 0, Math.PI * 2)
    ctx.fill()
  }
  boulder(0.02, 0.02, 1.0, 0.66, '#9A968A', '#ADA99B') // the broad base
  boulder(-0.42, -0.42, 0.55, 0.46, '#A8A395', '#BCB7A8') // left shoulder
  boulder(0.4, -0.52, 0.48, 0.42, '#B0AB9C', '#C5C0B1') // right shoulder
  boulder(-0.02, -0.78, 0.4, 0.34, '#BCB7A8', '#D3CEC1') // the crown
  // a couple of cracks so the stone reads as stone
  ctx.strokeStyle = 'rgba(110, 105, 92, 0.55)'
  ctx.lineWidth = Math.max(1.2, R * 0.045)
  ctx.beginPath()
  ctx.moveTo(e.x - R * 0.2, e.y - R * 0.45)
  ctx.quadraticCurveTo(e.x - R * 0.1, e.y - R * 0.2, e.x - R * 0.24, e.y + R * 0.05)
  ctx.moveTo(e.x + R * 0.35, e.y - R * 0.3)
  ctx.quadraticCurveTo(e.x + R * 0.44, e.y - R * 0.08, e.x + R * 0.32, e.y + R * 0.12)
  ctx.stroke()
  // grass tucked around the foot
  ctx.fillStyle = '#7AA058'
  for (const [ox, oy, rr] of [[-0.88, 0.34, 0.16], [-0.15, 0.46, 0.13], [0.55, 0.4, 0.15], [0.92, 0.26, 0.11]] as [number, number, number][]) {
    ctx.beginPath()
    ctx.ellipse(e.x + ox * R, e.y + oy * R, rr * R + 3, (rr * R + 3) * 0.55, 0, 0, Math.PI * 2)
    ctx.fill()
  }
}

// a crocodile: lurking mostly-submerged in the water (eyes, nostrils and a
// ridge of scutes above the ripples), hauled out long and low on the bank,
// and belly-up once three brave villagers have had their say
export function drawCroc(ctx: CanvasRenderingContext2D, e: Ent, t: number, submerged = false): void {
  const f = (e.face ?? 1) >= 0 ? 1 : -1
  const DARK = '#4E7434'
  const HIDE = '#6B8F53'
  const BELLY = '#C9C29B'
  if (e.hp <= 0) {
    // down: rolled over in the shallows, harvested gently
    const left = Math.max(0.45, (e.amount ?? 130) / 130)
    shadow(ctx, e.x, e.y + 4, 16 * left + 2, 4.5)
    ctx.fillStyle = BELLY
    ctx.beginPath(); ctx.ellipse(e.x, e.y - 3, 15 * left + 2, 6 * left + 1, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = HIDE
    ctx.beginPath(); ctx.ellipse(e.x + 12 * f * left, e.y - 3, 5.5, 3, 0.1 * f, 0, Math.PI * 2); ctx.fill()
    // stubby legs skyward
    ctx.strokeStyle = HIDE
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(e.x - 6 * f * left, e.y - 8); ctx.lineTo(e.x - 7 * f * left, e.y - 12)
    ctx.moveTo(e.x + 2 * f * left, e.y - 8); ctx.lineTo(e.x + 3 * f * left, e.y - 12)
    ctx.stroke()
    ctx.strokeStyle = '#3E5C2A'
    ctx.lineWidth = 1.1
    ctx.beginPath() // a peacefully closed eye
    ctx.moveTo(e.x + 11 * f * left, e.y - 4.5); ctx.lineTo(e.x + 13.5 * f * left, e.y - 4.5)
    ctx.stroke()
    return
  }
  const wag = Math.sin(t * 3 + (e.phase ?? 0)) * 3
  if (submerged) {
    // just the tell-tale bits above the waterline
    ctx.strokeStyle = 'rgba(240, 248, 252, 0.45)'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.ellipse(e.x, e.y, 20 + Math.sin(t * 1.6 + (e.phase ?? 0)) * 2.5, 7, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.ellipse(e.x, e.y, 28 + Math.sin(t * 1.6 + 1.4 + (e.phase ?? 0)) * 3, 10.5, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = HIDE
    // eye knobs + snout tip + a ridge of scutes trailing behind
    ctx.beginPath(); ctx.ellipse(e.x + 8 * f, e.y - 1.5, 3, 2.4, 0, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.ellipse(e.x + 3.5 * f, e.y - 1.8, 2.7, 2.2, 0, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.ellipse(e.x + 13.5 * f, e.y, 2.4, 1.7, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = DARK
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      ctx.ellipse(e.x - (3 + i * 6) * f + wag * i * 0.2, e.y + 0.5, 2.6, 1.6, 0, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = '#F6E7A0'
    ctx.beginPath(); ctx.arc(e.x + 7 * f, e.y - 2.6, 1, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(e.x + 4.5 * f, e.y - 2.8, 0.9, 0, Math.PI * 2); ctx.fill()
    return
  }
  // hauled out on the bank
  const biting = (e.cd ?? 0) > 1.2 * 0.6 // jaws still wide from the last snap
  shadow(ctx, e.x, e.y + 4, 20, 5)
  // tail, swishing
  ctx.fillStyle = HIDE
  ctx.beginPath()
  ctx.moveTo(e.x - 8 * f, e.y - 6)
  ctx.quadraticCurveTo(e.x - 20 * f, e.y - 7 + wag, e.x - 26 * f, e.y - 2 + wag)
  ctx.quadraticCurveTo(e.x - 19 * f, e.y + 1 + wag * 0.5, e.x - 8 * f, e.y + 1)
  ctx.closePath()
  ctx.fill()
  // body
  ctx.fillStyle = HIDE
  ctx.beginPath(); ctx.ellipse(e.x, e.y - 4, 13, 5.5, 0, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = BELLY
  ctx.beginPath(); ctx.ellipse(e.x, e.y - 1.5, 11, 2.8, 0, 0, Math.PI * 2); ctx.fill()
  // stubby legs
  ctx.strokeStyle = DARK
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(e.x - 7 * f, e.y - 2); ctx.lineTo(e.x - 9 * f, e.y + 3)
  ctx.moveTo(e.x + 5 * f, e.y - 2); ctx.lineTo(e.x + 3 * f, e.y + 3)
  ctx.stroke()
  // head and jaws
  if (biting) {
    ctx.fillStyle = HIDE
    ctx.beginPath() // upper jaw thrown open
    ctx.moveTo(e.x + 9 * f, e.y - 7)
    ctx.lineTo(e.x + 22 * f, e.y - 13)
    ctx.lineTo(e.x + 21 * f, e.y - 8)
    ctx.closePath()
    ctx.fill()
    ctx.beginPath() // lower jaw
    ctx.moveTo(e.x + 9 * f, e.y - 5)
    ctx.lineTo(e.x + 22 * f, e.y - 2)
    ctx.lineTo(e.x + 10 * f, e.y - 1)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = '#FBF3E4' // teeth
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      ctx.arc(e.x + (12 + i * 3.4) * f, e.y - 8.5 - i * 1.1, 0.9, 0, Math.PI * 2)
      ctx.fill()
    }
  } else {
    ctx.fillStyle = HIDE
    ctx.beginPath(); ctx.ellipse(e.x + 14 * f, e.y - 5, 7.5, 3, 0.05 * f, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = DARK
    ctx.lineWidth = 1
    ctx.beginPath() // the long smiling jaw line
    ctx.moveTo(e.x + 8 * f, e.y - 4)
    ctx.quadraticCurveTo(e.x + 15 * f, e.y - 3, e.x + 20.5 * f, e.y - 4.4)
    ctx.stroke()
    ctx.fillStyle = DARK // nostril
    ctx.beginPath(); ctx.arc(e.x + 20 * f, e.y - 6.4, 0.9, 0, Math.PI * 2); ctx.fill()
  }
  // eye
  ctx.fillStyle = '#F6E7A0'
  ctx.beginPath(); ctx.arc(e.x + 10.5 * f, e.y - 7.2, 1.6, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#2E2213'
  ctx.beginPath(); ctx.arc(e.x + 10.9 * f, e.y - 7.2, 0.8, 0, Math.PI * 2); ctx.fill()
  // scutes down the spine
  ctx.fillStyle = DARK
  for (let i = 0; i < 4; i++) {
    const sx = e.x + (4 - i * 5) * f
    ctx.beginPath()
    ctx.moveTo(sx - 1.6, e.y - 8)
    ctx.lineTo(sx, e.y - 10.6)
    ctx.lineTo(sx + 1.6, e.y - 8)
    ctx.closePath()
    ctx.fill()
  }
}

// a shy little deer — and, once brought down, a quiet bundle in the grass
// A sheep: a cloud on four dark legs. Deliberately paler and rounder than a
// deer, because the whole point is spotting one from across the meadow and
// riding over to collect it.
export function drawSheep(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  const f = (e.face ?? 1) >= 0 ? 1 : -1
  if (e.hp <= 0) {
    const left = Math.max(0.4, (e.amount ?? 100) / 100)
    shadow(ctx, e.x, e.y + 3, 11 * left + 2, 4)
    ctx.fillStyle = '#E8E2D4'
    ctx.beginPath(); ctx.ellipse(e.x, e.y - 3, 10 * left + 1, 6 * left + 0.5, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#4A4038'
    ctx.beginPath(); ctx.ellipse(e.x + 6 * f * left, e.y - 4, 3.4, 2.8, 0.2 * f, 0, Math.PI * 2); ctx.fill()
    return
  }
  const step = e.stepped ? Math.sin(t * 8 + (e.phase ?? 0)) : 0
  const bob = e.stepped ? Math.abs(Math.sin(t * 8 + (e.phase ?? 0))) * 1 : Math.sin(t * 1.4 + (e.phase ?? 0)) * 0.4
  shadow(ctx, e.x, e.y + 4, 10, 3.6)
  ctx.save()
  ctx.translate(0, -bob)
  // short dark legs
  ctx.strokeStyle = '#4A4038'
  ctx.lineWidth = 2.1
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(e.x - 4.5 * f, e.y - 5); ctx.lineTo(e.x - 4.5 * f + step * 1.6, e.y + 4)
  ctx.moveTo(e.x + 4 * f, e.y - 5); ctx.lineTo(e.x + 4 * f - step * 1.6, e.y + 4)
  ctx.stroke()
  // the fleece: three overlapping puffs so the outline reads as wool
  ctx.fillStyle = '#F2EDE1'
  ctx.beginPath(); ctx.ellipse(e.x, e.y - 8.5, 8.5, 6, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.arc(e.x - 5 * f, e.y - 10, 4.2, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.arc(e.x + 1.5 * f, e.y - 11.5, 4.6, 0, Math.PI * 2); ctx.fill()
  ctx.globalAlpha = 0.3
  ctx.fillStyle = '#C9C0AE'
  ctx.beginPath(); ctx.ellipse(e.x + 2 * f, e.y - 7, 6.4, 4, 0, 0, Math.PI * 2); ctx.fill()
  ctx.globalAlpha = 1
  // head, tucked low the way a grazing sheep holds it
  ctx.fillStyle = '#4A4038'
  ctx.beginPath(); ctx.ellipse(e.x + 8 * f, e.y - 6.5, 3.6, 3, 0.25 * f, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#F2EDE1' // a tuft between the ears
  ctx.beginPath(); ctx.arc(e.x + 6.6 * f, e.y - 8.6, 2.2, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#3A322C'
  ctx.beginPath(); ctx.ellipse(e.x + 9.6 * f, e.y - 8.4, 1.5, 1.1, 0.5 * f, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
}

export function drawDeer(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  const f = (e.face ?? 1) >= 0 ? 1 : -1
  if (e.hp <= 0) {
    // down: curled up asleep-forever, harvested gently
    const left = Math.max(0.4, (e.amount ?? 90) / 90)
    shadow(ctx, e.x, e.y + 3, 12 * left + 2, 4)
    ctx.fillStyle = '#C99B62'
    ctx.beginPath(); ctx.ellipse(e.x, e.y - 3, 11 * left + 1, 6.5 * left + 0.5, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#B8874E'
    ctx.beginPath(); ctx.ellipse(e.x + 6 * f * left, e.y - 4, 4.4, 3.6, 0.2 * f, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = '#8A6538'
    ctx.lineWidth = 1.1
    ctx.beginPath() // a closed, restful eye
    ctx.arc(e.x + 7 * f * left, e.y - 4.5, 1.6, f > 0 ? 0.2 : Math.PI - 1.2, f > 0 ? 1.2 : Math.PI - 0.2)
    ctx.stroke()
    ctx.fillStyle = '#F3E7CE'
    ctx.beginPath(); ctx.ellipse(e.x - 8 * f * left, e.y - 2, 2.6, 2, 0, 0, Math.PI * 2); ctx.fill()
    return
  }
  const step = e.stepped ? Math.sin(t * 9 + (e.phase ?? 0)) : 0
  const bob = e.stepped ? Math.abs(Math.sin(t * 9 + (e.phase ?? 0))) * 1.2 : Math.sin(t * 1.6 + (e.phase ?? 0)) * 0.5
  shadow(ctx, e.x, e.y + 4, 11, 4)
  ctx.save()
  ctx.translate(0, -bob)
  // slender legs, trotting when on the move
  ctx.strokeStyle = '#A57B45'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(e.x - 6 * f, e.y - 6); ctx.lineTo(e.x - 6 * f + step * 2, e.y + 4)
  ctx.moveTo(e.x - 2 * f, e.y - 6); ctx.lineTo(e.x - 2 * f - step * 2, e.y + 4)
  ctx.moveTo(e.x + 3 * f, e.y - 6); ctx.lineTo(e.x + 3 * f + step * 1.6, e.y + 4)
  ctx.moveTo(e.x + 6 * f, e.y - 6); ctx.lineTo(e.x + 6 * f - step * 1.6, e.y + 4)
  ctx.stroke()
  // body
  ctx.fillStyle = '#C99B62'
  ctx.beginPath(); ctx.ellipse(e.x, e.y - 9, 9.5, 6, 0, 0, Math.PI * 2); ctx.fill()
  // white rump patch + flick of tail
  ctx.fillStyle = '#F3E7CE'
  ctx.beginPath(); ctx.ellipse(e.x - 8 * f, e.y - 9, 3, 3.6, 0, 0, Math.PI * 2); ctx.fill()
  // neck and head
  ctx.fillStyle = '#C99B62'
  ctx.beginPath(); ctx.ellipse(e.x + 8 * f, e.y - 15, 3.4, 4.6, 0.5 * f, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(e.x + 10 * f, e.y - 19, 3.8, 3.2, 0.2 * f, 0, Math.PI * 2); ctx.fill()
  // muzzle, ear, eye
  ctx.fillStyle = '#B8874E'
  ctx.beginPath(); ctx.ellipse(e.x + 13.4 * f, e.y - 18, 1.8, 1.4, 0.2 * f, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#C99B62'
  ctx.beginPath(); ctx.ellipse(e.x + 7.6 * f, e.y - 22.5, 1.6, 2.6, -0.5 * f, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#F3E7CE'
  ctx.beginPath(); ctx.ellipse(e.x + 7.6 * f, e.y - 22.2, 0.8, 1.4, -0.5 * f, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#4A3413'
  ctx.beginPath(); ctx.arc(e.x + 10.6 * f, e.y - 19.5, 1.1, 0, Math.PI * 2); ctx.fill()
  // little antlers on the bucks
  if (e.seed % 2 === 0) {
    ctx.strokeStyle = '#8A6538'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(e.x + 9.5 * f, e.y - 22); ctx.lineTo(e.x + 8.5 * f, e.y - 26); ctx.lineTo(e.x + 6.5 * f, e.y - 27.5)
    ctx.moveTo(e.x + 8.5 * f, e.y - 26); ctx.lineTo(e.x + 10 * f, e.y - 28)
    ctx.stroke()
  }
  // dappled back
  ctx.fillStyle = 'rgba(243, 231, 206, 0.75)'
  for (const [ox, oy] of [[-3, -12], [1, -10.5], [-6, -10]]) {
    ctx.beginPath(); ctx.arc(e.x + ox * f, e.y + oy, 1, 0, Math.PI * 2); ctx.fill()
  }
  ctx.restore()
}

// A lump of rock with three faces: the top the sun sits on, the flank turned
// to it, and the flank turned away. `pts` is the outline, clockwise from the
// far left; `ridge` is the height of the crest above the middle, as a fraction.
function rock(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
              seed: number, tones: [string, string, string]): void {
  const j = (k: number): number => (dice(seed, k) - 0.5)
  const L = x - w, R = x + w
  const peak = x + j(1) * w * 0.5, top = y - h
  const sh = x - w * (0.5 + j(2) * 0.2), shy = y - h * (0.62 + j(3) * 0.2) // left shoulder
  const rs = x + w * (0.55 + j(4) * 0.2), rsy = y - h * (0.5 + j(5) * 0.2) // right shoulder
  const mid = x + j(6) * w * 0.3 // where the two flanks meet at the foot
  // the flank away from the sun
  ctx.fillStyle = tones[0]
  ctx.beginPath()
  ctx.moveTo(peak, top); ctx.lineTo(rs, rsy); ctx.lineTo(R, y - h * 0.08); ctx.lineTo(R - w * 0.12, y + h * 0.1)
  ctx.lineTo(mid, y + h * 0.14); ctx.closePath(); ctx.fill()
  // the flank toward it
  ctx.fillStyle = tones[1]
  ctx.beginPath()
  ctx.moveTo(peak, top); ctx.lineTo(sh, shy); ctx.lineTo(L, y - h * 0.1); ctx.lineTo(L + w * 0.14, y + h * 0.1)
  ctx.lineTo(mid, y + h * 0.14); ctx.closePath(); ctx.fill()
  // the crown, catching it full
  ctx.fillStyle = tones[2]
  ctx.beginPath()
  ctx.moveTo(peak, top); ctx.lineTo(sh, shy)
  ctx.lineTo(x - w * 0.08 + j(7) * w * 0.2, y - h * (0.5 + j(8) * 0.16))
  ctx.lineTo(rs - w * 0.34, rsy - h * 0.12); ctx.closePath(); ctx.fill()
}

// grass and weeds gathered round the foot of something heavy
function footTufts(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, seed: number, n: number): void {
  ctx.lineCap = 'round'
  for (let i = 0; i < n; i++) {
    const u = (i + dice(seed, i + 40) * 0.8) / n * 2 - 1
    const bx = x + u * w, by = y + (1 - u * u) * w * 0.16 + (dice(seed, i + 60) - 0.5) * 2
    for (let k = -1; k <= 1; k++) {
      ctx.strokeStyle = k ? 'rgba(96, 128, 66, 0.85)' : 'rgba(138, 166, 92, 0.9)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(bx + k * 1.2, by + 1)
      ctx.quadraticCurveTo(bx + k * 1.8, by - 2.4, bx + k * 2.8 + 0.6, by - 4.2 - dice(seed, i * 3 + k + 80) * 2)
      ctx.stroke()
    }
  }
}

const GOLD_ROCK: [string, string, string] = ['#7D705C', '#A39479', '#C4B595']
const GREY_ROCK: [string, string, string] = ['#7F7B71', '#A5A093', '#C9C4B7']

export function drawMine(ctx: CanvasRenderingContext2D, e: Ent): void {
  const left = Math.max(0, (e.amount ?? 500) / 500)
  if (left <= 0) {
    // mined out: a flat patch of spoil
    shadow(ctx, e.x, e.y + 6, 15, 5)
    ctx.fillStyle = 'rgba(120, 104, 78, 0.45)'
    ctx.beginPath(); ctx.ellipse(e.x, e.y + 3, 20, 8, 0, 0, Math.PI * 2); ctx.fill()
    for (const [ox, oy, r] of [[-8, 2, 5], [6, 4, 4.4], [0, -2, 5.5], [12, -1, 3.4], [-14, 4, 3]]) {
      rock(ctx, e.x + ox, e.y + oy + r * 0.5, r, r * 0.9, e.seed + ox, GOLD_ROCK)
    }
    return
  }
  // the outcrop shrinks as it's mined out
  const R = 34 * (0.55 + 0.45 * left)
  shadow(ctx, e.x, e.y + R * 0.55, R * 1.05, R * 0.4)
  // spoil trodden into the ground round it
  ctx.fillStyle = 'rgba(126, 108, 78, 0.5)'
  ctx.beginPath(); ctx.ellipse(e.x, e.y + R * 0.3, R * 1.08, R * 0.36, 0, 0, Math.PI * 2); ctx.fill()
  // boulders, far ones first
  const sd = e.seed * 7 + 1
  rock(ctx, e.x - R * 0.42, e.y + R * 0.02, R * 0.5, R * 0.62, sd, GOLD_ROCK)
  rock(ctx, e.x + R * 0.46, e.y + R * 0.04, R * 0.46, R * 0.54, sd + 1, GOLD_ROCK)
  rock(ctx, e.x + R * 0.02, e.y + R * 0.1, R * 0.62, R * 0.9, sd + 2, GOLD_ROCK)
  rock(ctx, e.x - R * 0.66, e.y + R * 0.36, R * 0.34, R * 0.34, sd + 3, GOLD_ROCK)
  rock(ctx, e.x + R * 0.6, e.y + R * 0.4, R * 0.36, R * 0.36, sd + 4, GOLD_ROCK)
  rock(ctx, e.x - R * 0.04, e.y + R * 0.5, R * 0.4, R * 0.4, sd + 5, GOLD_ROCK)
  // the gold: seams of it standing out of the stone, fewer as they are dug away
  const veins: [number, number, number][] = [
    [-0.06, -0.34, 1], [0.34, -0.12, 0.8], [-0.4, -0.2, 0.85], [0.1, 0.22, 0.9],
    [-0.62, 0.2, 0.7], [0.58, 0.2, 0.75], [-0.2, 0.42, 0.7], [0.22, -0.52, 0.7],
  ]
  const show = Math.max(2, Math.round(veins.length * left))
  for (let i = 0; i < show; i++) {
    const [ox, oy, k] = veins[i]
    const nx = e.x + ox * R, ny = e.y + oy * R, n = 3.6 * k * (0.8 + R / 90)
    ctx.fillStyle = '#B07E24'
    ctx.beginPath()
    ctx.moveTo(nx - n, ny + n * 0.3); ctx.lineTo(nx - n * 0.2, ny - n * 0.9); ctx.lineTo(nx + n, ny - n * 0.2)
    ctx.lineTo(nx + n * 0.5, ny + n * 0.8); ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#E9B44C'
    ctx.beginPath()
    ctx.moveTo(nx - n * 0.8, ny + n * 0.1); ctx.lineTo(nx - n * 0.2, ny - n * 0.9); ctx.lineTo(nx + n * 0.7, ny - n * 0.3)
    ctx.lineTo(nx + n * 0.1, ny + n * 0.4); ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#FBE38A'
    ctx.beginPath()
    ctx.moveTo(nx - n * 0.5, ny - n * 0.1); ctx.lineTo(nx - n * 0.2, ny - n * 0.8); ctx.lineTo(nx + n * 0.3, ny - n * 0.5)
    ctx.closePath(); ctx.fill()
  }
  // one hard glint, so it reads as metal and not as yellow paint
  ctx.fillStyle = '#FFFBE6'
  const gx = e.x - R * 0.1, gy = e.y - R * 0.44
  ctx.beginPath()
  ctx.moveTo(gx, gy - 3.2); ctx.lineTo(gx + 0.8, gy - 0.8); ctx.lineTo(gx + 3.2, gy); ctx.lineTo(gx + 0.8, gy + 0.8)
  ctx.lineTo(gx, gy + 3.2); ctx.lineTo(gx - 0.8, gy + 0.8); ctx.lineTo(gx - 3.2, gy); ctx.lineTo(gx - 0.8, gy - 0.8)
  ctx.closePath(); ctx.fill()
  footTufts(ctx, e.x, e.y + R * 0.5, R * 0.95, e.seed, 7)
}

export function drawBush(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  if ((e.amount ?? 0) <= 0) {
    // foraged out: bare twiggy shrub
    shadow(ctx, e.x, e.y + 3, 8, 3)
    ctx.strokeStyle = '#8A7458'
    ctx.lineWidth = 1.8
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(e.x, e.y + 3); ctx.lineTo(e.x - 4, e.y - 6)
    ctx.moveTo(e.x, e.y + 3); ctx.lineTo(e.x + 1, e.y - 8)
    ctx.moveTo(e.x, e.y + 3); ctx.lineTo(e.x + 5, e.y - 5)
    ctx.moveTo(e.x - 2, e.y - 2); ctx.lineTo(e.x - 7, e.y - 3)
    ctx.stroke()
    ctx.fillStyle = '#9CB37E'
    ctx.beginPath(); ctx.ellipse(e.x + 5, e.y - 5, 2, 1.2, 0.4, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.ellipse(e.x - 4, e.y - 6.4, 1.8, 1.1, -0.5, 0, Math.PI * 2); ctx.fill()
    return
  }
  const sway = Math.sin(t * 0.9 + e.seed) * 0.8
  shadow(ctx, e.x, e.y + 4, 13, 5)
  const disc = (x: number, y: number, r: number): void => {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill()
  }
  // a low dome of leaf: dark heart, body, and the sunlit shoulder
  const clumps: [number, number, number][] = [[-7, 0, 7.5], [7, 0.5, 7.5], [0, -4.5, 9], [0, 2, 8]]
  ctx.fillStyle = '#3C5E30'
  for (const [ox, oy, r] of clumps) disc(e.x + ox + 1.6 + sway * 0.3, e.y + oy + 1.8, r)
  ctx.fillStyle = '#5E8A46'
  for (const [ox, oy, r] of clumps) disc(e.x + ox + sway * 0.4, e.y + oy, r * 0.95)
  // leaves round the edge
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2 + dice(e.seed, k) * 0.5
    ctx.fillStyle = Math.cos(a + 2.3) > 0.1 ? '#7BA85A' : '#4A7238'
    disc(e.x + Math.cos(a) * 12.5 + sway * 0.5, e.y - 1.5 + Math.sin(a) * 8.6, 2.1 + dice(e.seed, k + 20) * 1.2)
  }
  ctx.fillStyle = '#7BA85A'
  disc(e.x - 3.5 + sway, e.y - 5, 6.4)
  disc(e.x + 5 + sway, e.y - 3, 4.2)
  ctx.fillStyle = '#9CC574'
  disc(e.x - 5 + sway, e.y - 6.6, 3)
  // berries, in clusters, thinning as the bush is picked
  const left = Math.min(1, (e.amount ?? 360) / 360)
  const spots: [number, number][] = [[-7, -1], [5, -4], [-1, 3], [8, 2], [-4, -7], [2, -1], [-10, 3]]
  const berries = Math.max(2, Math.round(spots.length * left))
  for (let i = 0; i < berries; i++) {
    const [bx, by] = spots[i]
    for (const [dx, dy] of [[0, 0], [2.6, 0.8], [1, 2.4]]) {
      const x = e.x + bx + dx + sway * 0.5, y = e.y + by + dy
      ctx.fillStyle = '#8E2F3C'
      disc(x + 0.4, y + 0.5, 1.9)
      ctx.fillStyle = '#CF4F5E'
      disc(x, y, 1.7)
      ctx.fillStyle = '#F2A3A8'
      disc(x - 0.6, y - 0.6, 0.6)
    }
  }
}

export function drawQuarry(ctx: CanvasRenderingContext2D, e: Ent): void {
  const left = Math.max(0, (e.amount ?? 350) / 350)
  if (left <= 0) {
    // quarried out: cool grey rubble
    shadow(ctx, e.x, e.y + 6, 14, 5)
    ctx.fillStyle = 'rgba(110, 108, 100, 0.4)'
    ctx.beginPath(); ctx.ellipse(e.x, e.y + 3, 18, 7, 0, 0, Math.PI * 2); ctx.fill()
    for (const [ox, oy, r] of [[-7, 2, 4.6], [5, 4, 4], [1, -2, 5], [11, 0, 3]]) {
      rock(ctx, e.x + ox, e.y + oy + r * 0.5, r, r * 0.85, e.seed + ox, GREY_ROCK)
    }
    return
  }
  const R = 30 * (0.55 + 0.45 * left)
  shadow(ctx, e.x, e.y + R * 0.55, R * 1.05, R * 0.4)
  ctx.fillStyle = 'rgba(112, 110, 100, 0.48)' // chippings underfoot
  ctx.beginPath(); ctx.ellipse(e.x, e.y + R * 0.3, R * 1.08, R * 0.36, 0, 0, Math.PI * 2); ctx.fill()
  const sd = e.seed * 11 + 3
  rock(ctx, e.x - R * 0.36, e.y + R * 0.02, R * 0.52, R * 0.74, sd, GREY_ROCK)
  rock(ctx, e.x + R * 0.4, e.y + R * 0.06, R * 0.54, R * 0.62, sd + 1, GREY_ROCK)
  rock(ctx, e.x + R * 0.02, e.y - R * 0.06, R * 0.44, R * 0.82, sd + 2, GREY_ROCK)
  // cut blocks stacked at the working face: square, so it reads as quarried
  const block = (bx: number, by: number, w: number, h: number): void => {
    ctx.fillStyle = GREY_ROCK[0]
    ctx.beginPath()
    ctx.moveTo(bx + w, by - h); ctx.lineTo(bx + w + h * 0.5, by - h * 1.3); ctx.lineTo(bx + w + h * 0.5, by - h * 0.3)
    ctx.lineTo(bx + w, by); ctx.closePath(); ctx.fill()
    ctx.fillStyle = GREY_ROCK[1]
    ctx.fillRect(bx, by - h, w, h)
    ctx.fillStyle = GREY_ROCK[2]
    ctx.beginPath()
    ctx.moveTo(bx, by - h); ctx.lineTo(bx + h * 0.5, by - h * 1.3); ctx.lineTo(bx + w + h * 0.5, by - h * 1.3)
    ctx.lineTo(bx + w, by - h); ctx.closePath(); ctx.fill()
  }
  const u = R / 30
  if (left > 0.2) block(e.x - R * 0.7, e.y + R * 0.42, 11 * u, 6.5 * u)
  if (left > 0.45) block(e.x - R * 0.1, e.y + R * 0.5, 12 * u, 7 * u)
  if (left > 0.7) block(e.x - R * 0.56, e.y + R * 0.2, 10 * u, 6 * u)
  rock(ctx, e.x + R * 0.62, e.y + R * 0.42, R * 0.3, R * 0.3, sd + 3, GREY_ROCK)
  // chisel marks
  ctx.strokeStyle = 'rgba(86, 82, 74, 0.7)'
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(e.x + R * 0.2, e.y - R * 0.3); ctx.lineTo(e.x + R * 0.34, e.y - R * 0.12)
  ctx.moveTo(e.x - R * 0.3, e.y - R * 0.34); ctx.lineTo(e.x - R * 0.2, e.y - R * 0.14)
  ctx.stroke()
  footTufts(ctx, e.x, e.y + R * 0.52, R * 0.95, e.seed + 5, 6)
}

// ---------- Buildings ----------

// Stand something up out of the tilted ground, the same way the renderer does
// for entity sprites. The muster flag is drawn outside that pass, so it undoes
// the squash itself.
function upright(ctx: CanvasRenderingContext2D, y: number): void {
  ctx.scale(1, 1 / TILT)
  ctx.translate(0, y * (TILT - 1))
}

// A company's muster flag, planted in the grass. This is the only flag on a
// pole left in the game — the companies themselves wear beasts — so a pennant
// standing in open ground reads as one thing: form up here.
export function drawMuster(ctx: CanvasRenderingContext2D, x: number, y: number, t: number,
                           color: string, edge: string, faded = false): void {
  ctx.save()
  ctx.globalAlpha = faded ? 0.5 : 1
  // a scuffed ring of earth where the company treads
  ctx.fillStyle = 'rgba(120, 104, 72, 0.16)'
  ctx.beginPath(); ctx.ellipse(x, y, 17, 6.4, 0, 0, Math.PI * 2); ctx.fill()
  shadow(ctx, x + 5, y + 1, 9, 3.4)
  upright(ctx, y)
  ctx.strokeStyle = WOOD_DARK
  ctx.lineWidth = 2.6
  ctx.lineCap = 'round'
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 40); ctx.stroke()
  const wave = Math.sin(t * 2.4) * 1.9
  ctx.fillStyle = color
  ctx.strokeStyle = edge
  ctx.lineWidth = 1.3
  ctx.beginPath()
  ctx.moveTo(x + 1, y - 39)
  ctx.quadraticCurveTo(x + 10, y - 41 + wave, x + 19, y - 36 + wave)
  ctx.lineTo(x + 14.5, y - 31 + wave * 0.7)
  ctx.quadraticCurveTo(x + 18, y - 27 + wave * 0.5, x + 19, y - 25 + wave * 0.5)
  ctx.quadraticCurveTo(x + 10, y - 24 + wave * 0.4, x + 1, y - 27)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  // the gilt finial on top
  ctx.fillStyle = '#E9B44C'
  ctx.beginPath(); ctx.arc(x, y - 41.5, 2.4, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
}

// ---------- Landmarks ----------

export function drawFarm(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  const x = e.x, y = e.y
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const crop = Math.max(0, Math.min(1, e.crop ?? 0))
  const grow = Math.min(1, crop / 0.85) // how tall the crop stands
  const ripe = Math.max(0, (crop - 0.55) / 0.45) // green giving way to gold
  const H = 30 // half the plot: a 4-tile field, edge to edge
  // tilled earth, darker in the furrows
  ctx.fillStyle = '#B08968'
  rr(ctx, x - H, y - H, H * 2, H * 2, 5); ctx.fill()
  ctx.fillStyle = 'rgba(154, 115, 87, 0.5)'
  rr(ctx, x - H + 3, y - H + 3, H * 2 - 6, H * 2 - 6, 4); ctx.fill()
  // the furrows themselves, ploughed in gentle waves
  ctx.strokeStyle = '#9A7357'
  ctx.lineWidth = 2.6
  const rows = 5
  for (let i = 0; i < rows; i++) {
    const ry = y - H + 9 + i * ((H * 2 - 16) / (rows - 1))
    ctx.beginPath()
    ctx.moveTo(x - H + 5, ry)
    ctx.quadraticCurveTo(x, ry + 1.6, x + H - 5, ry)
    ctx.stroke()
  }
  // the crop, row by row
  const green = [127, 169, 94], gold = [214, 176, 74]
  const col = green.map((v, i) => Math.round(v + (gold[i] - v) * ripe))
  ctx.fillStyle = `rgb(${col[0]}, ${col[1]}, ${col[2]})`
  ctx.strokeStyle = `rgb(${col[0]}, ${col[1]}, ${col[2]})`
  for (let i = 0; i < rows; i++) {
    const ry = y - H + 9 + i * ((H * 2 - 16) / (rows - 1))
    for (let j = 0; j < 7; j++) {
      const sx = x - H + 7 + j * ((H * 2 - 14) / 6)
      const sway = Math.sin(t * 1.5 + i * 0.7 + j + e.seed) * (0.6 + grow * 1.4)
      if (crop < 0.1) {
        // just sown: seed pressed into the furrow
        ctx.fillStyle = '#8B6A4A'
        ctx.beginPath(); ctx.arc(sx, ry + 1.5, 1.1, 0, Math.PI * 2); ctx.fill()
        continue
      }
      const h = 2.5 + grow * 8.5
      ctx.lineWidth = 1.4 + grow * 0.8
      ctx.beginPath()
      ctx.moveTo(sx, ry + 1)
      ctx.quadraticCurveTo(sx + sway * 0.5, ry + 1 - h * 0.6, sx + sway, ry + 1 - h)
      ctx.stroke()
      if (ripe > 0.35) {
        // a heavy head of grain, bowing as it ripens
        ctx.beginPath()
        ctx.ellipse(sx + sway, ry + 1 - h - 1, 1.5, 2.6 * ripe, sway * 0.12, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  // timber frame over the top so the plot reads as ONE field
  ctx.strokeStyle = WOOD
  ctx.lineWidth = 3
  rr(ctx, x - H, y - H, H * 2, H * 2, 5); ctx.stroke()
  // corner post with a team pennant
  ctx.strokeStyle = WOOD_DARK
  ctx.lineWidth = 2.4
  ctx.beginPath(); ctx.moveTo(x + H - 3, y - H + 2); ctx.lineTo(x + H - 3, y - H - 12); ctx.stroke()
  ctx.fillStyle = c.main
  ctx.beginPath()
  ctx.moveTo(x + H - 3, y - H - 12)
  ctx.lineTo(x + H + 6, y - H - 9.5)
  ctx.lineTo(x + H - 3, y - H - 7)
  ctx.closePath(); ctx.fill()
}

// ---------- The faith: relics, churches, ministries ----------

export function drawRelic(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  const x = e.x, y = e.y
  const glow = 0.5 + Math.sin(t * 2 + e.seed) * 0.25
  shadow(ctx, x, y + 6, 11, 4)
  // a soft holy shimmer around the wayside plinth
  ctx.save()
  ctx.globalAlpha = 0.16 + glow * 0.1
  ctx.fillStyle = '#F5D584'
  ctx.beginPath(); ctx.arc(x, y - 4, 16 + glow * 3, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
  // mossy stone plinth
  ctx.fillStyle = STONE_FOOT
  rr(ctx, x - 8, y - 1, 16, 7, 2.5); ctx.fill()
  ctx.strokeStyle = STONE_FOOT_DOT; ctx.lineWidth = 1.2
  rr(ctx, x - 8, y - 1, 16, 7, 2.5); ctx.stroke()
  ctx.fillStyle = '#88A65E'
  ctx.beginPath(); ctx.ellipse(x - 6, y + 5.5, 3.4, 1.4, 0, 0, Math.PI * 2); ctx.fill()
  // the golden reliquary: a little gabled chest
  ctx.fillStyle = '#E9B44C'
  rr(ctx, x - 6.5, y - 9, 13, 8.5, 1.6); ctx.fill()
  ctx.fillStyle = '#C98F2B'
  ctx.beginPath()
  ctx.moveTo(x - 7.5, y - 8.5)
  ctx.lineTo(x, y - 14)
  ctx.lineTo(x + 7.5, y - 8.5)
  ctx.closePath(); ctx.fill()
  ctx.fillStyle = '#F5D584'
  rr(ctx, x - 1.1, y - 8.2, 2.2, 6.6, 1); ctx.fill()
  rr(ctx, x - 4.4, y - 6.4, 8.8, 2, 1); ctx.fill()
  // a spark drifting heavenward now and then
  const sp = (t * 0.6 + e.seed * 0.13) % 1
  ctx.globalAlpha = (1 - sp) * 0.8
  ctx.fillStyle = '#FBF3E4'
  ctx.beginPath(); ctx.arc(x + Math.sin(e.seed + t) * 4, y - 14 - sp * 12, 1.2, 0, Math.PI * 2); ctx.fill()
  ctx.globalAlpha = 1
}

// ---------- the people ----------
// Everyone in the meadow wears the same cut of tunic, so it is shaped once
// here and, more importantly, lit once here: the sun catches the left shoulder
// and the right side falls away. Flat fills are what made a crowd of these
// read as pawns on a board rather than people standing in a field.
const SKIN_SHADE = '#C89A6E'

// Feet alone, tucked straight under a rounded tunic, make an egg with boots.
// A pair of short legs between hem and foot is the whole difference between a
// pawn and a person at this size.
function legs(ctx: CanvasRenderingContext2D, bx: number, groundY: number, by: number,
              spread: number, walk: number, hose: string): void {
  ctx.strokeStyle = hose
  ctx.lineWidth = 2.6
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(bx - spread, by + 4); ctx.lineTo(bx - spread, groundY + 3 + walk * 1.2)
  ctx.moveTo(bx + spread, by + 4); ctx.lineTo(bx + spread, groundY + 3 - walk * 1.2)
  ctx.stroke()
}

function tunicPath(ctx: CanvasRenderingContext2D, cx: number, by: number, hw: number): void {
  ctx.beginPath()
  ctx.moveTo(cx - hw * 0.98, by + 5.4)
  ctx.quadraticCurveTo(cx - hw * 0.92, by - 6.4, cx, by - 7.8)
  ctx.quadraticCurveTo(cx + hw * 0.92, by - 6.4, cx + hw * 0.98, by + 5.4)
  ctx.quadraticCurveTo(cx, by + 7.6, cx - hw * 0.98, by + 5.4)
  ctx.closePath()
}

function tunic(ctx: CanvasRenderingContext2D, cx: number, by: number, hw: number,
               fill: string, shade: string, lit?: string): void {
  tunicPath(ctx, cx, by, hw)
  ctx.fillStyle = fill
  ctx.fill()
  // The lit and shaded sides are narrower copies of the same tunic, nudged left
  // and right, so they sit inside the silhouette on their own. Clipping to the
  // body would be tidier but costs a clip() per unit per frame, and that shows
  // up in the frame budget once there is a crowd on screen.
  ctx.globalAlpha = 0.4
  ctx.fillStyle = shade
  tunicPath(ctx, cx + hw * 0.36, by, hw * 0.62)
  ctx.fill()
  if (lit) {
    ctx.globalAlpha = 0.28
    ctx.fillStyle = lit
    tunicPath(ctx, cx - hw * 0.44, by, hw * 0.52)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

// A head, with the same light on it. No eyes: two dots at this size read as a
// toy, and the meadow is not that kind of place any more.
function headBall(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  // A shade smaller than the old storybook head. Hats and helms keep their own
  // radii, which is right: a brim should oversail the face it shades.
  r *= 0.88
  ctx.fillStyle = SKIN
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill()
  // the shaded side is simply the right half of the same disc — no clip needed
  ctx.globalAlpha = 0.45
  ctx.fillStyle = SKIN_SHADE
  ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2); ctx.fill()
  // and the brow shadow is the top cap of it
  ctx.globalAlpha = 0.3
  ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, 0); ctx.fill()
  ctx.globalAlpha = 1
}

function unitBase(ctx: CanvasRenderingContext2D, e: Ent, t: number): { bx: number; by: number; walk: number } {
  const moving = e.stepped === true
  const working = !moving && (e.state === 'gather' || e.state === 'build' || e.state === 'attack')
  const walk = Math.sin(t * 9 + (e.phase ?? 0))
  const bob = moving ? Math.abs(walk) * 2.2
    : working ? Math.abs(Math.sin(t * 5 + (e.phase ?? 0))) * 1.2
    : Math.sin(t * 2 + (e.phase ?? 0)) * 0.8
  shadow(ctx, e.x, e.y + 6, 9, 3.6)
  return { bx: e.x, by: e.y - bob, walk: moving ? walk : 0 }
}

// ---- soldier's kit ----
// Steel, and the two ways a face is covered. Everything here is drawn from a
// centre point so a unit can move its head without the helm needing new numbers.
const STEEL = '#C7CCD4'
const STEEL_LIT = '#E4E8EE'
const STEEL_DARK = '#8E959F'
const MAIL = '#9BA3AD'

// An arm from the shoulder to the grip, with a hand on the end. Weapons used to
// float beside the body; a sleeve and a knuckle is the whole difference between
// a soldier holding a spear and a spear happening to be nearby.
function arm(ctx: CanvasRenderingContext2D, sx: number, sy: number, hx: number, hy: number,
             sleeve: string, bend = 0): void {
  ctx.strokeStyle = sleeve
  ctx.lineWidth = 2.8
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(sx, sy)
  // a touch of elbow, pushed perpendicular to the reach
  const mx = (sx + hx) / 2, my = (sy + hy) / 2
  const dx = hx - sx, dy = hy - sy
  const len = Math.hypot(dx, dy) || 1
  ctx.quadraticCurveTo(mx - (dy / len) * bend, my + (dx / len) * bend, hx, hy)
  ctx.stroke()
  ctx.fillStyle = SKIN
  ctx.beginPath(); ctx.arc(hx, hy, 1.9, 0, Math.PI * 2); ctx.fill()
}

// The English war hat: a shallow dome under a wide brim, worn over an open
// face. Cheap, sensible, and unmistakable at ten pixels.
function kettleHat(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number,
                   band?: string): void {
  ctx.fillStyle = STEEL
  ctx.beginPath(); ctx.arc(cx, cy - 1, r * 0.82, Math.PI, 0); ctx.fill()
  ctx.fillStyle = STEEL_LIT
  ctx.beginPath(); ctx.arc(cx - r * 0.22, cy - 1.4, r * 0.5, Math.PI, 0); ctx.fill()
  ctx.fillStyle = STEEL_DARK
  ctx.beginPath(); ctx.ellipse(cx, cy - 0.4, r * 1.14, r * 0.36, 0, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = STEEL
  ctx.beginPath(); ctx.ellipse(cx, cy - 1.1, r * 1.1, r * 0.33, 0, 0, Math.PI * 2); ctx.fill()
  if (band) {
    ctx.strokeStyle = band; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(cx - r * 0.78, cy - 1.9); ctx.lineTo(cx + r * 0.78, cy - 1.9); ctx.stroke()
  }
}

// The French helm: a rounded skull with a nose bar down the face and a mail
// drape at the neck. Closed where the kettle hat is open.
function nasalHelm(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, f: number,
                   band?: string): void {
  ctx.fillStyle = MAIL // the coif, showing under the helm at the jaw
  ctx.beginPath(); ctx.ellipse(cx, cy + 2.6, r * 0.94, r * 0.72, 0, 0, Math.PI); ctx.fill()
  ctx.fillStyle = STEEL
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.98, Math.PI * 0.96, Math.PI * 2.04); ctx.fill()
  ctx.fillStyle = STEEL_LIT
  ctx.beginPath(); ctx.arc(cx - r * 0.3, cy - 0.3, r * 0.56, Math.PI, Math.PI * 1.75); ctx.fill()
  ctx.fillStyle = STEEL_DARK
  rr(ctx, cx - r * 0.98, cy - 1.4, r * 1.96, 1.9, 0.9); ctx.fill()
  // the nasal, down the front of the face
  ctx.fillStyle = STEEL
  rr(ctx, cx + f * 0.9 - 0.9, cy - 1, 1.8, r * 1.15, 0.8); ctx.fill()
  if (band) {
    ctx.strokeStyle = band; ctx.lineWidth = 1.4
    ctx.beginPath(); ctx.moveTo(cx - r * 0.9, cy - 2.4); ctx.lineTo(cx + r * 0.9, cy - 2.4); ctx.stroke()
  }
}

// A flat-topped heater, tapering to a point: the English foot shield, worn with
// a cross. `s` is its height.
function heaterShield(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, f: number,
                      main: string, dark: string): void {
  const w = s * 0.78
  ctx.fillStyle = main
  ctx.beginPath()
  ctx.moveTo(cx - w / 2, cy - s / 2)
  ctx.lineTo(cx + w / 2, cy - s / 2)
  ctx.quadraticCurveTo(cx + w / 2, cy + s * 0.24, cx, cy + s / 2)
  ctx.quadraticCurveTo(cx - w / 2, cy + s * 0.24, cx - w / 2, cy - s / 2)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = dark; ctx.lineWidth = 1.2; ctx.stroke()
  // the cross the English fight under
  ctx.strokeStyle = '#FBF3E4'; ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(cx, cy - s * 0.4); ctx.lineTo(cx, cy + s * 0.3)
  ctx.moveTo(cx - w * 0.32, cy - s * 0.1); ctx.lineTo(cx + w * 0.32, cy - s * 0.1)
  ctx.stroke()
  void f
}

// A kite, long and curved: the French shield, strewn with a fleur.
function kiteShield(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, f: number,
                    main: string, dark: string): void {
  const w = s * 0.62
  ctx.fillStyle = main
  ctx.beginPath()
  ctx.moveTo(cx, cy - s / 2)
  ctx.quadraticCurveTo(cx + w / 2, cy - s * 0.34, cx + w * 0.44, cy + s * 0.1)
  ctx.quadraticCurveTo(cx + w * 0.26, cy + s / 2, cx, cy + s / 2)
  ctx.quadraticCurveTo(cx - w * 0.26, cy + s / 2, cx - w * 0.44, cy + s * 0.1)
  ctx.quadraticCurveTo(cx - w / 2, cy - s * 0.34, cx, cy - s / 2)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = dark; ctx.lineWidth = 1.2; ctx.stroke()
  fleur(ctx, cx, cy + s * 0.06, s * 0.34, '#FBF3E4')
  void f
}

// Your hands. Both villages farm the same way, so the tell is what they put on
// their heads: an English straw hat against the sun, a French chaperon — the
// rolled hood with a tail down the back that every peasant in a Book of Hours
// is wearing.
export function drawVillager(ctx: CanvasRenderingContext2D, e: Ent, t: number, civ: CivId = 'english'): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const { bx, by, walk } = unitBase(ctx, e, t)
  const f = e.face ?? 1
  const eng = civ === 'english'
  const working = e.state === 'gather' || e.state === 'build'
  ctx.save()
  lean(ctx, e, 0.2, 0.25)
  // feet
  legs(ctx, bx, e.y + 4, by, 3.5, walk, '#5A4632')
  ctx.fillStyle = WOOD_DARK
  ctx.beginPath(); ctx.ellipse(bx - 3.5, e.y + 4 + walk * 1.2, 2.6, 1.8, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(bx + 3.5, e.y + 4 - walk * 1.2, 2.6, 1.8, 0, 0, Math.PI * 2); ctx.fill()
  // the far arm swings behind the body
  arm(ctx, bx - f * 2, by - 4.4, bx - f * 7.6, by + (working ? -1 : 1.8), c.dark, 1.2)
  // body: rounded tunic in team color, with an apron over it
  tunic(ctx, bx, by, 6.5, c.main, c.dark, c.pale)
  ctx.globalAlpha = 0.42 // a work apron, tied wide across the hips
  ctx.fillStyle = '#E4D3B4'
  ctx.beginPath()
  ctx.moveTo(bx - 5.2, by + 0.6)
  ctx.lineTo(bx + 5.2, by + 0.6)
  ctx.quadraticCurveTo(bx + 5, by + 5.8, bx, by + 6.6)
  ctx.quadraticCurveTo(bx - 5, by + 5.8, bx - 5.2, by + 0.6)
  ctx.closePath(); ctx.fill()
  ctx.globalAlpha = 1
  // head
  headBall(ctx, bx, by - 11, 6)
  if (eng) {
    // straw hat: a shallow crown on a soft brim
    ctx.fillStyle = '#D8B45E'
    ctx.beginPath(); ctx.ellipse(bx, by - 14.1, 7.6, 2.8, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#E8C97A'
    ctx.beginPath(); ctx.ellipse(bx, by - 14.8, 7.4, 2.6, 0, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(bx, by - 15.4, 4.4, Math.PI, 0); ctx.fill()
    ctx.fillStyle = '#C79E4A'
    ctx.beginPath(); ctx.arc(bx, by - 15.4, 4.4, Math.PI * 1.5, Math.PI * 2); ctx.fill()
  } else {
    // chaperon: a rolled hood with a tail hanging down the back
    ctx.fillStyle = '#8E4B3A'
    ctx.beginPath()
    ctx.moveTo(bx - f * 4.4, by - 14)
    ctx.quadraticCurveTo(bx - f * 10, by - 12, bx - f * 8.6, by - 5)
    ctx.quadraticCurveTo(bx - f * 6.4, by - 9.6, bx - f * 3.6, by - 12)
    ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#A85B45'
    ctx.beginPath(); ctx.arc(bx, by - 13.4, 6.2, Math.PI * 0.92, Math.PI * 2.08); ctx.fill()
    ctx.fillStyle = '#C06A50'
    ctx.beginPath(); ctx.ellipse(bx, by - 14.8, 6.4, 2.4, 0, 0, Math.PI * 2); ctx.fill()
  }
  // a single soft eye-line rather than two dots — enough to say which
  // way the face is turned without reading as a doll
  ctx.globalAlpha = 0.5
  ctx.strokeStyle = '#5A4632'
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(bx + f * 2, by - 10.5)
  ctx.lineTo(bx + f * 4.5, by - 10.5)
  ctx.stroke()
  ctx.globalAlpha = 1
  // carrying something home
  if ((e.carry ?? 0) > 0) {
    if (e.carryRes === 'gold') {
      ctx.fillStyle = '#D9A85F'
      ctx.beginPath(); ctx.arc(bx - f * 7, by - 2, 4.4, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#E9B44C'
      ctx.beginPath(); ctx.arc(bx - f * 7, by - 3.4, 2.2, 0, Math.PI * 2); ctx.fill()
    } else {
      ctx.save()
      ctx.translate(bx - f * 6, by - 4)
      ctx.rotate(f * 0.5)
      ctx.fillStyle = WOOD
      rr(ctx, -2.6, -6, 5.2, 12, 2.4); ctx.fill()
      ctx.fillStyle = '#C89B6E'
      ctx.beginPath(); ctx.ellipse(0, -6, 2.6, 1.4, 0, 0, Math.PI * 2); ctx.fill()
      ctx.restore()
    }
  }
  // working swing: little axe/pick bob when gathering or building
  if (working) {
    const swing = Math.sin(t * 10 + (e.phase ?? 0)) * 0.9
    arm(ctx, bx + f * 2.4, by - 4.6, bx + f * 7, by - 3, c.main, -1.4)
    ctx.save()
    ctx.translate(bx + f * 7, by - 3)
    ctx.rotate(f * (0.5 + swing * 0.55))
    ctx.strokeStyle = WOOD; ctx.lineWidth = 2.2
    ctx.beginPath(); ctx.moveTo(0, 3); ctx.lineTo(0, -7); ctx.stroke()
    ctx.fillStyle = STEEL
    rr(ctx, -1, -10, f * 5.5, 3.6, 1.6); ctx.fill()
    ctx.restore()
  } else {
    arm(ctx, bx + f * 2.4, by - 4.4, bx + f * 7.4, by + 1.8, c.main, -1.2)
  }
  ctx.restore()
}
export function drawMonk(ctx: CanvasRenderingContext2D, e: Ent, t: number, carrying = false): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const { bx, by, walk } = unitBase(ctx, e, t)
  const f = e.face ?? 1
  ctx.save()
  lean(ctx, e, 0.2, 0.25)
  // sandalled feet
  legs(ctx, bx, e.y + 4, by, 3.2, walk, '#5A4632')
  ctx.fillStyle = WOOD_DARK
  ctx.beginPath(); ctx.ellipse(bx - 3.2, e.y + 4 + walk * 1.2, 2.5, 1.7, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(bx + 3.2, e.y + 4 - walk * 1.2, 2.5, 1.7, 0, 0, Math.PI * 2); ctx.fill()
  // the long brown habit, hem swaying
  tunic(ctx, bx, by, 7, '#7A5C42', '#4E3A29', '#9B7A5A')
  // rope belt in the team's color
  ctx.strokeStyle = c.main; ctx.lineWidth = 1.8
  ctx.beginPath(); ctx.moveTo(bx - 6.2, by); ctx.lineTo(bx + 6.2, by); ctx.stroke()
  // cowl draped at the shoulders
  ctx.fillStyle = '#75593F'
  ctx.beginPath(); ctx.ellipse(bx, by - 7, 6.4, 3, 0, 0, Math.PI * 2); ctx.fill()
  // head with a tidy tonsure
  ctx.fillStyle = SKIN
  ctx.beginPath(); ctx.arc(bx, by - 12, 5.6, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = '#75593F'; ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(bx, by - 12, 5.2, Math.PI * 1.15, Math.PI * 1.85, true); ctx.stroke()
  // gentle eyes
  ctx.fillStyle = '#5A4632'
  ctx.beginPath(); ctx.arc(bx + f * 1.8, by - 11.5, 0.9, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.arc(bx + f * 4.2, by - 11.5, 0.9, 0, Math.PI * 2); ctx.fill()
  if (carrying) {
    // the reliquary rides high in both hands, shining all the way home
    const lift = Math.sin(t * 2 + (e.phase ?? 0)) * 0.8
    const ry = by - 24 + lift
    ctx.globalAlpha = 0.25
    ctx.fillStyle = '#F5D584'
    ctx.beginPath(); ctx.arc(bx, ry, 10, 0, Math.PI * 2); ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = SKIN; ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(bx - 4.5, by - 6); ctx.lineTo(bx - 4, ry + 4)
    ctx.moveTo(bx + 4.5, by - 6); ctx.lineTo(bx + 4, ry + 4)
    ctx.stroke()
    ctx.fillStyle = '#E9B44C'
    rr(ctx, bx - 5.5, ry - 1, 11, 6.5, 1.4); ctx.fill()
    ctx.fillStyle = '#C98F2B'
    ctx.beginPath()
    ctx.moveTo(bx - 6.2, ry - 0.6); ctx.lineTo(bx, ry - 5); ctx.lineTo(bx + 6.2, ry - 0.6)
    ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#F5D584'
    rr(ctx, bx - 0.9, ry - 0.4, 1.8, 5, 0.8); ctx.fill()
  } else {
    // a plain walking staff, crooked just so
    ctx.strokeStyle = WOOD; ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(bx + f * 7, e.y + 4)
    ctx.lineTo(bx + f * 7.5, by - 14)
    ctx.stroke()
    ctx.strokeStyle = '#E9B44C'; ctx.lineWidth = 1.8
    ctx.beginPath(); ctx.arc(bx + f * 7.5, by - 15.5, 2, Math.PI * 0.8, Math.PI * 2.25); ctx.stroke()
  }
  ctx.restore()
}

// The tough one. England gives him a kettle hat and a heater shield under the
// cross; France a closed helm and a kite strewn with the fleur.
export function drawSwordsman(ctx: CanvasRenderingContext2D, e: Ent, t: number, champ = false, civ: CivId = 'english'): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const { bx, by, walk } = unitBase(ctx, e, t)
  const f = e.face ?? 1
  const eng = civ === 'english'
  ctx.save()
  lean(ctx, e, 0.2, 0.25)
  const striking = e.state === 'attack' && (e.cd ?? 0) > UNITS_CD_SWORD - 0.25
  const lunge = striking ? f * 3 : 0
  legs(ctx, bx, e.y + 4.4, by, 3.8, walk, '#5A4632')
  ctx.fillStyle = WOOD_DARK
  ctx.beginPath(); ctx.ellipse(bx - 3.8, e.y + 4.4 + walk * 1.2, 2.8, 2, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(bx + 3.8, e.y + 4.4 - walk * 1.2, 2.8, 2, 0, 0, Math.PI * 2); ctx.fill()
  const cx = bx + lunge
  arm(ctx, cx - f * 2.4, by - 5.4, cx - f * 6.8, by - 2, c.dark, 1.4)
  tunic(ctx, cx, by, 7.5, c.main, c.dark, c.pale)
  // a mail collar over the shoulders — he is the one who stands in the way
  ctx.fillStyle = MAIL
  ctx.beginPath(); ctx.ellipse(cx, by - 6.4, 7.2, 3, 0, Math.PI, Math.PI * 2); ctx.fill()
  ctx.fillStyle = c.dark
  rr(ctx, cx - 7, by + 0.5, 14, 3, 1.5); ctx.fill() // belt
  headBall(ctx, cx, by - 12, 6.2)
  if (eng) kettleHat(ctx, cx, by - 14.6, 6.6, champ ? '#E9B44C' : undefined)
  else nasalHelm(ctx, cx, by - 13.8, 6.4, f, champ ? '#E9B44C' : undefined)
  // champions wear the gold at the crown
  if (champ) {
    ctx.fillStyle = '#E9B44C'
    ctx.beginPath(); ctx.arc(cx, by - (eng ? 21 : 20.4), 2.6, 0, Math.PI * 2); ctx.fill()
  }
  ctx.globalAlpha = 0.5
  ctx.strokeStyle = '#5A4632'
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(cx + f * 2, by - 11)
  ctx.lineTo(cx + f * 4.6, by - 11)
  ctx.stroke()
  ctx.globalAlpha = 1
  // the shield, on the arm already reaching for it
  if (eng) heaterShield(ctx, cx - f * 7.6, by - 2, 11, f, c.main, c.dark)
  else kiteShield(ctx, cx - f * 7.6, by - 2.4, 13, f, c.main, c.dark)
  // sword arm and blade
  arm(ctx, cx + f * 2.8, by - 5.8, cx + f * 9, by - 2.6, c.main, striking ? -2.6 : -1.3)
  ctx.save()
  ctx.translate(cx + f * 9, by - 2.6)
  ctx.rotate(f * (striking ? 1.15 : 0.45))
  ctx.strokeStyle = STEEL_DARK; ctx.lineWidth = 3.2
  ctx.beginPath(); ctx.moveTo(0, 1); ctx.lineTo(0, eng ? -11.5 : -13.5); ctx.stroke()
  ctx.strokeStyle = STEEL; ctx.lineWidth = 1.9
  ctx.beginPath(); ctx.moveTo(-0.3, 0.5); ctx.lineTo(-0.3, eng ? -10.5 : -12.5); ctx.stroke()
  ctx.strokeStyle = STEEL_LIT; ctx.lineWidth = 0.8
  ctx.beginPath(); ctx.moveTo(-0.9, 0); ctx.lineTo(-0.9, eng ? -10 : -12); ctx.stroke()
  ctx.strokeStyle = '#E9B44C'; ctx.lineWidth = 2
  ctx.beginPath(); ctx.moveTo(-2.8, 0); ctx.lineTo(2.8, 0); ctx.stroke()
  ctx.fillStyle = '#E9B44C'
  ctx.beginPath(); ctx.arc(0, 2.2, 1.3, 0, Math.PI * 2); ctx.fill() // pommel
  ctx.restore()
  ctx.restore()
}
export function drawSpearman(ctx: CanvasRenderingContext2D, e: Ent, t: number, champ = false, civ: CivId = 'english'): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const { bx, by, walk } = unitBase(ctx, e, t)
  const f = e.face ?? 1
  const eng = civ === 'english'
  const thrusting = e.state === 'attack' && (e.cd ?? 0) > 0.72
  const lunge = thrusting ? f * 3.5 : 0
  ctx.save()
  lean(ctx, e, 0.2, 0.25)
  legs(ctx, bx, e.y + 4.2, by, 3.6, walk, '#5A4632')
  ctx.fillStyle = WOOD_DARK
  ctx.beginPath(); ctx.ellipse(bx - 3.6, e.y + 4.2 + walk * 1.2, 2.6, 1.9, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(bx + 3.6, e.y + 4.2 - walk * 1.2, 2.6, 1.9, 0, 0, Math.PI * 2); ctx.fill()
  const cx = bx + lunge
  // the far arm reaches across to the shield before the body is drawn, so it
  // reads as passing behind him
  arm(ctx, cx - f * 2, by - 5, cx - f * 6.4, by - 1.5, c.dark, 1.4)
  tunic(ctx, cx, by, 6.5, c.main, c.dark, c.pale)
  ctx.fillStyle = c.dark
  rr(ctx, cx - 6.2, by + 0.8, 12.4, 2.4, 1.2); ctx.fill() // belt
  // the shield hand
  if (eng) {
    ctx.fillStyle = WOOD
    ctx.beginPath(); ctx.arc(cx - f * 7, by - 1.5, 4.4, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = WOOD_DARK; ctx.lineWidth = 1; ctx.stroke()
    ctx.fillStyle = STEEL
    ctx.beginPath(); ctx.arc(cx - f * 7, by - 1.5, 1.6, 0, Math.PI * 2); ctx.fill()
  } else {
    ctx.fillStyle = c.main
    ctx.beginPath(); ctx.arc(cx - f * 7, by - 1.5, 4.4, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = c.dark; ctx.lineWidth = 1.1; ctx.stroke()
    fleur(ctx, cx - f * 7, by - 0.2, 4.2, '#FBF3E4')
  }
  headBall(ctx, cx, by - 11.5, 6)
  if (eng) kettleHat(ctx, cx, by - 14.2, 6.4, champ ? '#E9B44C' : undefined)
  else nasalHelm(ctx, cx, by - 13.4, 6.2, f, champ ? '#E9B44C' : undefined)
  // one soft eye-line: enough to say which way he is turned, no more
  ctx.globalAlpha = 0.5
  ctx.strokeStyle = '#5A4632'
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(cx + f * 1.8, by - 10.6)
  ctx.lineTo(cx + f * 4.2, by - 10.6)
  ctx.stroke()
  ctx.globalAlpha = 1
  // the spear arm, then the shaft it grips
  arm(ctx, cx + f * 2.5, by - 5.6, cx + f * 8.6, by - 3.6, c.main, -1.6)
  ctx.save()
  ctx.translate(cx + f * 8.6 + lunge * 0.4, by - 3.6)
  ctx.rotate(f * (thrusting ? 0.12 : 0.35))
  ctx.strokeStyle = WOOD
  ctx.lineWidth = 2.2
  ctx.beginPath(); ctx.moveTo(-f * 6, 6); ctx.lineTo(f * 13.5, -7.4); ctx.stroke()
  if (!eng) { // a little pennon under the head, the French way
    ctx.fillStyle = champ ? '#E9B44C' : c.main
    ctx.beginPath()
    ctx.moveTo(f * 9.6, -3.8)
    ctx.lineTo(f * 13.4, -1.2)
    ctx.lineTo(f * 8.4, -0.4)
    ctx.closePath(); ctx.fill()
  }
  ctx.fillStyle = STEEL
  ctx.save()
  ctx.translate(f * 13.5, -7.4)
  ctx.rotate(f * -0.68)
  ctx.beginPath()
  ctx.moveTo(-2.2, 0); ctx.lineTo(0, -6.4); ctx.lineTo(2.2, 0)
  ctx.closePath(); ctx.fill()
  ctx.fillStyle = STEEL_LIT
  ctx.beginPath()
  ctx.moveTo(-2.2, 0); ctx.lineTo(0, -6.4); ctx.lineTo(0, 0)
  ctx.closePath(); ctx.fill()
  ctx.restore()
  ctx.restore()
  ctx.restore()
}
// The two ranged traditions, and the clearest tell on the field.
//
// England fields the LONGBOW: a yew stave as tall as the man who draws it,
// held upright in the left fist and pulled back to the ear rather than the
// chest. Arrows ride in a bag at the hip, the way a yeoman actually carried
// them — a back quiver is a later idea, and it reads as a crossbowman anyway.
//
// France fields the CROSSBOW: a short thick bow lying across a tiller, held at
// the shoulder like a gun, with a spanning hook on the belt to haul the string
// back and a quiver of stubby bolts across his back. Two silhouettes you can
// tell apart across the whole meadow, which is the point.
export function drawArcher(ctx: CanvasRenderingContext2D, e: Ent, t: number, champ = false, civ: CivId = 'english'): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const { bx, by, walk } = unitBase(ctx, e, t)
  const f = e.face ?? 1
  const eng = civ === 'english'
  const drawing = e.state === 'attack' && (e.cd ?? 0) > 1.2 // just loosed / drawing
  ctx.save()
  lean(ctx, e, 0.2, 0.25)
  legs(ctx, bx, e.y + 4, by, 3.4, walk, '#5A4632')
  ctx.fillStyle = WOOD_DARK
  ctx.beginPath(); ctx.ellipse(bx - 3.4, e.y + 4 + walk * 1.2, 2.5, 1.8, 0, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.ellipse(bx + 3.4, e.y + 4 - walk * 1.2, 2.5, 1.8, 0, 0, Math.PI * 2); ctx.fill()

  if (!eng) {
    // a quiver of bolts across the back — short, fat and stubby, nothing like
    // the long shafts an English bag carries
    ctx.save()
    ctx.translate(bx - f * 6.4, by - 3.5)
    ctx.rotate(f * -0.3)
    ctx.fillStyle = '#6F5238'
    rr(ctx, -2.4, -4.5, 4.8, 9.5, 2); ctx.fill()
    ctx.fillStyle = STEEL_DARK
    ctx.beginPath(); ctx.arc(-0.9, -4.4, 1, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(1.2, -4.8, 1, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }

  tunic(ctx, bx, by, 6, c.main, c.dark, c.pale)
  ctx.fillStyle = c.dark
  rr(ctx, bx - 5.8, by + 0.6, 11.6, 2.2, 1.1); ctx.fill() // belt

  if (eng) {
    // the arrow bag at the hip, fletchings standing proud of it
    ctx.save()
    ctx.translate(bx - f * 5.2, by + 1.5)
    ctx.fillStyle = '#8B6A4A'
    rr(ctx, -2.4, -1, 4.8, 7, 1.8); ctx.fill()
    ctx.strokeStyle = '#F4E4C6'; ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(-1.1, -1); ctx.lineTo(-1.6, -5)
    ctx.moveTo(0.4, -1); ctx.lineTo(0.4, -5.6)
    ctx.moveTo(1.8, -1); ctx.lineTo(2.4, -4.8)
    ctx.stroke()
    ctx.restore()
  }

  headBall(ctx, bx, by - 11.5, 5.8)
  if (eng) {
    // a hood under a kettle hat: the yeoman's whole wardrobe
    ctx.fillStyle = champ ? '#3F6B4A' : '#4B6B3C'
    ctx.beginPath(); ctx.arc(bx, by - 12.2, 6.1, Math.PI * 0.9, Math.PI * 2.1); ctx.fill()
    ctx.beginPath()
    ctx.moveTo(bx - f * 2, by - 17.2)
    ctx.quadraticCurveTo(bx - f * 7, by - 16.4, bx - f * 8.2, by - 12.6)
    ctx.quadraticCurveTo(bx - f * 5, by - 15, bx - f * 2.5, by - 16)
    ctx.closePath(); ctx.fill()
    kettleHat(ctx, bx, by - 14.4, 6.2, champ ? '#E9B44C' : undefined)
  } else {
    nasalHelm(ctx, bx, by - 13.4, 6, f, champ ? '#E9B44C' : undefined)
  }
  ctx.globalAlpha = 0.5
  ctx.strokeStyle = '#5A4632'
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(bx + f * 1.8, by - 10.6)
  ctx.lineTo(bx + f * 4.2, by - 10.6)
  ctx.stroke()
  ctx.globalAlpha = 1

  if (eng) {
    // ---- the longbow: a stave from his knee to well over his head ----
    const gx = bx + f * 6.6, gy = by - 5
    arm(ctx, bx + f * 2.4, by - 5.6, gx, gy, c.main, -0.8) // the bow arm, straight
    ctx.save()
    ctx.translate(gx, gy)
    ctx.strokeStyle = '#7A5A34'
    ctx.lineWidth = 2.4
    ctx.lineCap = 'round'
    // the stave: one long shallow curve, belly toward the archer
    ctx.beginPath()
    ctx.moveTo(f * 1.4, -19)
    ctx.quadraticCurveTo(-f * 2.8, -3, f * 1.4, 11)
    ctx.stroke()
    // horn nocks
    ctx.fillStyle = '#F2E6CE'
    ctx.beginPath(); ctx.arc(f * 1.4, -19, 1.2, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(f * 1.4, 11, 1.2, 0, Math.PI * 2); ctx.fill()
    // the string, drawn back past the jaw when he looses
    const pull = drawing ? f * 8.5 : f * 1.2
    ctx.strokeStyle = '#F4E4C6'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(f * 1.4, -18.6)
    ctx.lineTo(f * 1.4 - pull, drawing ? -6.5 : -4)
    ctx.lineTo(f * 1.4, 10.6)
    ctx.stroke()
    if (drawing) {
      // the shaft on the string, and the hand that holds it at the ear
      ctx.strokeStyle = '#6F5238'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(f * 1.4 - pull, -6.5); ctx.lineTo(f * 12, -6.5)
      ctx.stroke()
      ctx.fillStyle = STEEL
      ctx.beginPath()
      ctx.moveTo(f * 12, -8); ctx.lineTo(f * 15, -6.5); ctx.lineTo(f * 12, -5)
      ctx.closePath(); ctx.fill()
    }
    ctx.restore()
    // the drawing hand comes back to the ear
    if (drawing) arm(ctx, bx - f * 1.2, by - 6, bx - f * 1.4, by - 10.2, c.main, 2.6)
    else arm(ctx, bx - f * 1.6, by - 5.6, bx - f * 4.6, by + 0.6, c.main, 1.4)
  } else {
    // ---- the crossbow ----
    // Shouldered and level when he shoots; carried muzzle-down across the body
    // between bolts, because a spanned crossbow held level for hours is a
    // crossbow nobody trusts. The two poses are also two silhouettes.
    const gx = bx + f * (drawing ? 5.6 : 6.6), gy = by - (drawing ? 6.6 : 4.6)
    ctx.save()
    ctx.translate(gx, gy)
    ctx.rotate(f * (drawing ? 0 : 0.16))
    ctx.scale(f, 1)
    // the tiller, tucked into the shoulder
    ctx.fillStyle = '#7A5A34'
    rr(ctx, -8, -1.5, 18.5, 3, 1.3); ctx.fill()
    ctx.fillStyle = '#5F4526'
    rr(ctx, -8.4, -1.5, 4.4, 5, 1.5); ctx.fill() // the butt against his shoulder
    ctx.fillStyle = '#94703F'
    rr(ctx, -1, -2.6, 9, 1.4, 0.7); ctx.fill() // the groove the bolt lies in
    // the prod: short, thick and deeply bent — this is where the power is
    ctx.strokeStyle = STEEL_DARK
    ctx.lineWidth = 2.8
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(6.4, -9.4)
    ctx.quadraticCurveTo(13.4, 0, 6.4, 9.4)
    ctx.stroke()
    ctx.strokeStyle = STEEL // just a catchlight along the top limb, not a repaint
    ctx.lineWidth = 0.9
    ctx.beginPath()
    ctx.moveTo(7, -8.6)
    ctx.quadraticCurveTo(11.4, -5, 12.2, -2.4)
    ctx.stroke()
    // the string: hauled back to the nut when spanned, slack out at the tips
    ctx.strokeStyle = '#F4E4C6'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(6.4, -9.2)
    ctx.lineTo(drawing ? 0.5 : 9.6, 0)
    ctx.lineTo(6.4, 9.2)
    ctx.stroke()
    if (drawing) { // a bolt lying in the groove, ready to go
      ctx.strokeStyle = '#6F5238'; ctx.lineWidth = 1.6
      ctx.beginPath(); ctx.moveTo(0.5, 0); ctx.lineTo(12, 0); ctx.stroke()
      ctx.fillStyle = STEEL
      ctx.beginPath()
      ctx.moveTo(12, -1.7); ctx.lineTo(15.4, 0); ctx.lineTo(12, 1.7)
      ctx.closePath(); ctx.fill()
    }
    ctx.restore()
    // both hands on it: one forward on the stock, one back at the tiller
    if (drawing) {
      arm(ctx, bx + f * 2.6, by - 5.8, bx + f * 9.4, by - 6.2, c.main, -1.4)
      arm(ctx, bx - f * 1.2, by - 5.8, bx + f * 1.4, by - 6.6, c.dark, 1.8)
    } else {
      arm(ctx, bx + f * 2.6, by - 5.4, bx + f * 8.8, by - 2.4, c.main, -1.5)
      arm(ctx, bx - f * 1.2, by - 5.6, bx + f * 1.6, by - 3.4, c.dark, 1.6)
    }
    // the spanning hook on his belt, which is how the thing gets loaded
    ctx.strokeStyle = STEEL_DARK; ctx.lineWidth = 1.3
    ctx.beginPath(); ctx.arc(bx - f * 4.4, by + 2.6, 2, Math.PI * 0.2, Math.PI * 1.2); ctx.stroke()
  }
  ctx.restore()
}
const UNITS_CD_SWORD = 0.9

// The eyes of the village, on a rough little pony. England sends a huntsman
// with a horn at his hip; France sends a light horseman with a pennon on a
// short lance — the same errand, told apart at a glance.
export function drawScout(ctx: CanvasRenderingContext2D, e: Ent, t: number, civ: CivId = 'english'): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const f = e.face ?? 1
  const eng = civ === 'english'
  const moving = e.stepped === true
  const trot = moving ? Math.sin(t * 12 + (e.phase ?? 0)) : Math.sin(t * 2 + (e.phase ?? 0)) * 0.4
  const by = e.y - Math.abs(trot) * 2.4
  const rx = bxr(e.x, f)
  shadow(ctx, e.x, e.y + 6, 11, 4)
  ctx.save()
  lean(ctx, e, 0.45, 0.55) // the pony really points where it's trotting
  // far legs first, so the near pair reads in front
  ctx.strokeStyle = '#6B5138'
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(e.x - 3, by - 3); ctx.lineTo(e.x - 3 + trot * 1.6, e.y + 4)
  ctx.moveTo(e.x + 6.4, by - 3); ctx.lineTo(e.x + 6.4 - trot * 1.6, e.y + 4)
  ctx.stroke()
  ctx.strokeStyle = '#7A5C40'
  ctx.lineWidth = 2.6
  ctx.beginPath()
  ctx.moveTo(e.x - 5, by - 2); ctx.lineTo(e.x - 5 - trot * 2, e.y + 5)
  ctx.moveTo(e.x + 5, by - 2); ctx.lineTo(e.x + 5 + trot * 2, e.y + 5)
  ctx.stroke()
  // pony body: rounded little horse
  ctx.fillStyle = '#96714C'
  ctx.beginPath()
  ctx.ellipse(e.x, by - 4, 10, 6.5, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 0.35
  ctx.fillStyle = '#6F5238'
  ctx.beginPath(); ctx.ellipse(e.x + 1.5, by - 2.4, 8.4, 4.6, 0, 0, Math.PI * 2); ctx.fill()
  ctx.globalAlpha = 1
  // neck, head + ears
  ctx.fillStyle = '#96714C'
  ctx.beginPath()
  ctx.moveTo(e.x + f * 4, by - 8.5)
  ctx.lineTo(e.x + f * 9.5, by - 11)
  ctx.lineTo(e.x + f * 11, by - 7)
  ctx.lineTo(e.x + f * 6, by - 2.5)
  ctx.closePath(); ctx.fill()
  ctx.beginPath()
  ctx.ellipse(e.x + f * 10, by - 8, 4.6, 3.8, f * 0.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(e.x + f * 8, by - 11)
  ctx.lineTo(e.x + f * 9.5, by - 15)
  ctx.lineTo(e.x + f * 11.5, by - 11)
  ctx.closePath(); ctx.fill()
  // mane + tail
  ctx.fillStyle = '#6F5238'
  ctx.beginPath(); ctx.arc(e.x + f * 5.5, by - 9.5, 2.6, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath()
  ctx.ellipse(e.x - f * 10, by - 3 + trot, 2.2, 4.4, f * 0.5, 0, Math.PI * 2)
  ctx.fill()
  // saddle in team color
  ctx.fillStyle = c.main
  rr(ctx, e.x - 4.5, by - 9.5, 9, 4.5, 2); ctx.fill()
  ctx.fillStyle = c.dark
  rr(ctx, e.x - 4.5, by - 5.6, 9, 1.6, 0.8); ctx.fill()
  // What he carries goes in BEHIND him — a horn across the chest or a lance
  // through the face is what you get for drawing it last.
  if (eng) {
    // the hunting horn, slung on a baldric over the far shoulder
    ctx.save()
    ctx.translate(rx - f * 4.6, by - 13.6)
    ctx.rotate(f * 0.5)
    ctx.strokeStyle = '#E8DCC0'
    ctx.lineWidth = 2.3
    ctx.lineCap = 'round'
    ctx.beginPath(); ctx.arc(0, 0, 3.1, Math.PI * 0.05, Math.PI * 1.15); ctx.stroke()
    ctx.fillStyle = '#C98F2B'
    ctx.beginPath(); ctx.arc(3, 0.3, 1.4, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  } else {
    // a short lance carried upright, with the company's pennon flying from it
    ctx.strokeStyle = WOOD; ctx.lineWidth = 1.9
    ctx.beginPath(); ctx.moveTo(rx - f * 6, by - 8); ctx.lineTo(rx - f * 8.4, by - 30); ctx.stroke()
    ctx.fillStyle = c.main
    ctx.beginPath()
    ctx.moveTo(rx - f * 8.2, by - 29)
    ctx.lineTo(rx - f * 15, by - 26.4)
    ctx.lineTo(rx - f * 11, by - 25)
    ctx.lineTo(rx - f * 7.8, by - 24.4)
    ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#E9B44C'
    ctx.beginPath(); ctx.arc(rx - f * 8.4, by - 30, 1.5, 0, Math.PI * 2); ctx.fill()
  }
  // little rider
  ctx.fillStyle = c.main
  ctx.beginPath()
  ctx.moveTo(rx - 4.5, by - 10)
  ctx.quadraticCurveTo(rx - 5, by - 17, rx, by - 18)
  ctx.quadraticCurveTo(rx + 5, by - 17, rx + 4.5, by - 10)
  ctx.closePath(); ctx.fill()
  ctx.globalAlpha = 0.35
  ctx.fillStyle = c.dark
  ctx.beginPath()
  ctx.moveTo(rx + 1.4, by - 10)
  ctx.quadraticCurveTo(rx + 4.6, by - 16.4, rx + 2.6, by - 17.6)
  ctx.quadraticCurveTo(rx + 5, by - 17, rx + 4.5, by - 10)
  ctx.closePath(); ctx.fill()
  ctx.globalAlpha = 1
  // the rein hand, reaching down the neck
  arm(ctx, rx + f * 2, by - 14.6, e.x + f * 6.6, by - 8.4, c.main, -1.6)
  headBall(ctx, rx, by - 20.5, 4.6)
  // the cap, feathered either way — the feather is the only thing they share
  ctx.fillStyle = c.dark
  ctx.beginPath(); ctx.arc(rx, by - 22, 4.8, Math.PI * 0.95, Math.PI * 2.05); ctx.fill()
  ctx.fillStyle = c.main
  ctx.beginPath(); ctx.ellipse(rx, by - 22.4, 5, 1.5, 0, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = eng ? '#85B168' : '#E9B44C'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(rx - f * 3, by - 25)
  ctx.quadraticCurveTo(rx - f * 6, by - 28, rx - f * 8, by - 26)
  ctx.stroke()
  ctx.globalAlpha = 0.5
  ctx.strokeStyle = '#5A4632'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(rx + f * 1.5, by - 20)
  ctx.lineTo(rx + f * 3.4, by - 20)
  ctx.stroke()
  ctx.globalAlpha = 1
  ctx.restore()
}
function bxr(x: number, f: number): number { return x - f * 1.5 }

// Chivalry, both flavours. England rides in the older kit: a flat-topped great
// helm and a heater under the cross, a plain caparison. France rides later and
// grander — a crested bascinet, a kite strewn with the fleur, a caparison sewn
// with them, and a pennon snapping from the lance.
export function drawKnight(ctx: CanvasRenderingContext2D, e: Ent, t: number, champ = false, civ: CivId = 'english'): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const f = e.face ?? 1
  const eng = civ === 'english'
  const moving = e.stepped === true
  const trot = moving ? Math.sin(t * 11 + (e.phase ?? 0)) : Math.sin(t * 2 + (e.phase ?? 0)) * 0.4
  const by = e.y - Math.abs(trot) * 2.6
  const rx = bxr(e.x, f)
  const crest = champ ? '#E9B44C' : c.main
  shadow(ctx, e.x, e.y + 6, 13, 4.5)
  ctx.save()
  lean(ctx, e, 0.4, 0.5)
  // the far pair of legs, then the near — a horse with four legs reads as a
  // horse; a horse with two reads as a rocking toy
  ctx.strokeStyle = '#5C432E'
  ctx.lineWidth = 2.6
  ctx.beginPath()
  ctx.moveTo(e.x - 3.4, by - 3); ctx.lineTo(e.x - 3.4 + trot * 1.8, e.y + 4.5)
  ctx.moveTo(e.x + 7.6, by - 3); ctx.lineTo(e.x + 7.6 - trot * 1.8, e.y + 4.5)
  ctx.stroke()
  ctx.strokeStyle = '#6B4F37'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(e.x - 6, by - 2); ctx.lineTo(e.x - 6 - trot * 2.2, e.y + 5.5)
  ctx.moveTo(e.x + 6, by - 2); ctx.lineTo(e.x + 6 + trot * 2.2, e.y + 5.5)
  ctx.stroke()
  // the charger, broad and proud
  ctx.fillStyle = '#84603F'
  ctx.beginPath(); ctx.ellipse(e.x, by - 5, 11.5, 7.5, 0, 0, Math.PI * 2); ctx.fill()
  // the caparison over its hindquarters
  ctx.fillStyle = champ ? '#E9B44C' : c.main
  ctx.beginPath(); ctx.ellipse(e.x, by - 3, 10.5, 5.5, 0, 0, Math.PI); ctx.fill()
  ctx.fillStyle = c.dark
  ctx.beginPath(); ctx.ellipse(e.x, by - 0.5, 10.5, 2, 0, 0, Math.PI * 2); ctx.fill()
  if (!eng) { // France sows hers with the fleur
    fleur(ctx, e.x - 5, by - 1.6, 4, '#FBF3E4')
    fleur(ctx, e.x + 4, by - 1.6, 4, '#FBF3E4')
  }
  // neck, head, ears
  ctx.fillStyle = '#84603F'
  ctx.beginPath()
  ctx.moveTo(e.x + f * 4.5, by - 10)
  ctx.lineTo(e.x + f * 10.5, by - 13)
  ctx.lineTo(e.x + f * 12, by - 8)
  ctx.lineTo(e.x + f * 6.5, by - 3)
  ctx.closePath(); ctx.fill()
  ctx.beginPath(); ctx.ellipse(e.x + f * 11, by - 9.5, 5, 4.2, f * 0.4, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath()
  ctx.moveTo(e.x + f * 9, by - 12.5)
  ctx.lineTo(e.x + f * 10.5, by - 17)
  ctx.lineTo(e.x + f * 12.5, by - 12.5)
  ctx.closePath(); ctx.fill()
  // chamfron (face armor)
  ctx.fillStyle = STEEL
  ctx.beginPath(); ctx.ellipse(e.x + f * 12.5, by - 9.5, 2.8, 2.2, f * 0.4, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = crest
  ctx.beginPath()
  ctx.moveTo(e.x + f * 10, by - 13.6)
  ctx.lineTo(e.x + f * 11.4, by - 17.6)
  ctx.lineTo(e.x + f * 12.4, by - 13.4)
  ctx.closePath(); ctx.fill()
  // armored rider, with a surcoat over the mail
  ctx.fillStyle = MAIL
  ctx.beginPath()
  ctx.moveTo(rx - 5, by - 11)
  ctx.quadraticCurveTo(rx - 5.5, by - 19, rx, by - 20)
  ctx.quadraticCurveTo(rx + 5.5, by - 19, rx + 5, by - 11)
  ctx.closePath(); ctx.fill()
  ctx.fillStyle = c.main
  ctx.beginPath()
  ctx.moveTo(rx - 3.4, by - 18.6)
  ctx.quadraticCurveTo(rx - 4.6, by - 13, rx - 4.2, by - 11)
  ctx.lineTo(rx + 4.2, by - 11)
  ctx.quadraticCurveTo(rx + 4.6, by - 13, rx + 3.4, by - 18.6)
  ctx.closePath(); ctx.fill()
  // the rein arm goes down the neck before the shield is hung on the near side
  arm(ctx, rx + f * 2.4, by - 15.4, e.x + f * 7.4, by - 9, MAIL, -1.6)
  if (eng) {
    // ---- the great helm: a steel bucket with a breathing slit ----
    ctx.fillStyle = MAIL
    ctx.beginPath(); ctx.arc(rx, by - 22.5, 4.8, 0, Math.PI * 2); ctx.fill()
    ctx.save()
    ctx.beginPath(); ctx.arc(rx, by - 22.5, 4.8, 0, Math.PI * 2); ctx.clip()
    ctx.fillStyle = STEEL_LIT
    ctx.fillRect(rx - 4.8, by - 27.3, 3.2, 9.6)
    ctx.fillStyle = '#7E858F'
    ctx.fillRect(rx + 1.2, by - 27.3, 3.6, 9.6)
    ctx.restore()
    ctx.fillStyle = '#5A4632'
    rr(ctx, rx - 4.4, by - 23.4, 8.8, 1.8, 0.9); ctx.fill() // visor slit
    ctx.fillStyle = STEEL_DARK
    rr(ctx, rx - 4.6, by - 26.6, 9.2, 1.6, 0.8); ctx.fill() // the flat top
    ctx.fillStyle = crest
    ctx.beginPath()
    ctx.ellipse(rx - f * 1.5, by - 28.4, 2, 3.2, f * -0.4, 0, Math.PI * 2)
    ctx.fill()
  } else {
    // ---- the bascinet: a pointed skull, visor down, a crest along the top ----
    ctx.fillStyle = MAIL
    ctx.beginPath(); ctx.ellipse(rx, by - 19.6, 5.2, 3.2, 0, 0, Math.PI); ctx.fill()
    ctx.fillStyle = STEEL
    ctx.beginPath()
    ctx.moveTo(rx - 4.6, by - 20.4)
    ctx.quadraticCurveTo(rx - 5, by - 26, rx - f * 0.6, by - 28.2)
    ctx.quadraticCurveTo(rx + 5, by - 26, rx + 4.6, by - 20.4)
    ctx.closePath(); ctx.fill()
    ctx.fillStyle = STEEL_LIT
    ctx.beginPath()
    ctx.moveTo(rx - 4.6, by - 20.4)
    ctx.quadraticCurveTo(rx - 5, by - 26, rx - f * 0.6, by - 28.2)
    ctx.quadraticCurveTo(rx - 2, by - 25, rx - 1.6, by - 20.4)
    ctx.closePath(); ctx.fill()
    // the visor, snouted forward, with its slit
    ctx.fillStyle = STEEL_DARK
    ctx.beginPath()
    ctx.moveTo(rx + f * 0.4, by - 25.4)
    ctx.quadraticCurveTo(rx + f * 6.4, by - 24, rx + f * 4.2, by - 20)
    ctx.lineTo(rx + f * 0.4, by - 19.6)
    ctx.closePath(); ctx.fill()
    ctx.strokeStyle = '#3E4A38'; ctx.lineWidth = 1.1
    ctx.beginPath(); ctx.moveTo(rx + f * 0.8, by - 23.4); ctx.lineTo(rx + f * 4.6, by - 22.8); ctx.stroke()
    // the crest, running fore and aft along the skull
    ctx.fillStyle = crest
    ctx.beginPath()
    ctx.moveTo(rx - f * 4, by - 25.6)
    ctx.quadraticCurveTo(rx - f * 0.4, by - 31.6, rx + f * 2.4, by - 26.6)
    ctx.quadraticCurveTo(rx - f * 0.4, by - 28.6, rx - f * 4, by - 25.6)
    ctx.closePath(); ctx.fill()
  }
  // the shield, hung on the near arm
  if (eng) heaterShield(ctx, rx - f * 7.8, by - 10.5, 11, f, c.main, c.dark)
  else kiteShield(ctx, rx - f * 7.8, by - 10, 12.5, f, c.main, c.dark)
  // couched lance, dips on the charge
  const striking = e.state === 'attack' && (e.cd ?? 0) > 0.65
  ctx.save()
  ctx.translate(rx + f * 3, by - 14)
  ctx.rotate(f * (striking ? 0.32 : 0.18))
  ctx.strokeStyle = WOOD
  ctx.lineWidth = 2.4
  ctx.beginPath(); ctx.moveTo(-f * 5, 0); ctx.lineTo(f * 17, 0); ctx.stroke()
  ctx.fillStyle = STEEL_DARK // the grip guard, so the lance has a hand's place
  ctx.beginPath(); ctx.ellipse(f * 1.5, 0, 1.6, 2.6, 0, 0, Math.PI * 2); ctx.fill()
  if (!eng) { // the pennon, a third of the way down the shaft
    ctx.fillStyle = crest
    ctx.beginPath()
    ctx.moveTo(f * 10, -0.8)
    ctx.lineTo(f * 15.4, -4.4)
    ctx.lineTo(f * 14.2, -1)
    ctx.lineTo(f * 15.4, 1.6)
    ctx.closePath(); ctx.fill()
  }
  ctx.fillStyle = STEEL
  ctx.beginPath()
  ctx.moveTo(f * 17, -1.8); ctx.lineTo(f * 21.5, 0); ctx.lineTo(f * 17, 1.8)
  ctx.closePath(); ctx.fill()
  ctx.restore()
  ctx.restore()
}
// ---- siege engines: slow wooden machines from the workshop ----

// a wheeled catapult with a throwing spoon; the arm rocks back as it reloads
export function drawMangonel(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const f = e.face ?? 1
  // the arm sits thrown forward just after a shot, hauled back as cd runs out
  const cdFrac = Math.min(1, Math.max(0, (e.cd ?? 0) / 4))
  const armA = -0.9 + cdFrac * 1.5 // radians from upright: back when loaded, forward when loosed
  const roll = e.stepped ? Math.sin(t * 9 + (e.phase ?? 0)) * 0.8 : 0
  shadow(ctx, e.x, e.y + 7, 16, 5)
  ctx.save()
  ctx.translate(e.x, e.y + roll * 0.4)
  ctx.scale(f, 1)
  // wheels
  for (const wx of [-9, 9]) {
    ctx.fillStyle = '#6F5238'
    ctx.beginPath(); ctx.arc(wx, 4, 5.2, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#A8875F'
    ctx.beginPath(); ctx.arc(wx, 4, 2.2, 0, Math.PI * 2); ctx.fill()
  }
  // carriage bed
  ctx.fillStyle = TIMBER
  rr(ctx, -14, -4, 28, 7, 2.5); ctx.fill()
  ctx.strokeStyle = TIMBER_EDGE; ctx.lineWidth = 1.6
  rr(ctx, -14, -4, 28, 7, 2.5); ctx.stroke()
  // team-painted crossbar
  ctx.fillStyle = c.main
  rr(ctx, -14, -6.5, 28, 3, 1.5); ctx.fill()
  // upright frame
  ctx.strokeStyle = '#8B6A4A'; ctx.lineWidth = 3
  ctx.beginPath(); ctx.moveTo(-6, -4); ctx.lineTo(0, -13); ctx.lineTo(6, -4); ctx.stroke()
  // throwing arm with its spoon
  ctx.save()
  ctx.translate(0, -12)
  ctx.rotate(armA)
  ctx.strokeStyle = '#6F5238'; ctx.lineWidth = 3.4
  ctx.beginPath(); ctx.moveTo(0, 4); ctx.lineTo(0, -14); ctx.stroke()
  ctx.fillStyle = '#8B6A4A'
  ctx.beginPath(); ctx.arc(0, -15, 3.4, 0, Math.PI * 2); ctx.fill()
  if (cdFrac < 0.25) { // loaded and ready: a boulder rests in the spoon
    ctx.fillStyle = '#A8A395'
    ctx.beginPath(); ctx.arc(0, -15, 2.4, 0, Math.PI * 2); ctx.fill()
  }
  ctx.restore()
  // a little pile of ammunition
  ctx.fillStyle = '#A8A395'
  ctx.beginPath(); ctx.arc(-11, -6.5, 2.2, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.arc(-8, -7.5, 1.9, 0, Math.PI * 2); ctx.fill()
  ctx.restore()
}

// the great counterweight engine: an A-frame, a long beam, a hanging weight.
// planted = frame down and ready; on the move the beam rides low.
export function drawTrebuchet(ctx: CanvasRenderingContext2D, e: Ent, t: number): void {
  const c = TEAM_COLOR[e.team] ?? TEAM_COLOR[0]
  const f = e.face ?? 1
  const planted = (e.setup ?? 0) >= 3
  const cdFrac = Math.min(1, Math.max(0, (e.cd ?? 0) / 7))
  // beam angle: travelling it lies flat; planted it cocks back, whips forward on release
  const beamA = !planted ? 0.12 : cdFrac > 0.85 ? -1.15 : -0.35 - (1 - cdFrac) * 0.55
  shadow(ctx, e.x, e.y + 8, 18, 5.5)
  ctx.save()
  ctx.translate(e.x, e.y)
  ctx.scale(f, 1)
  // ground sled / wheels
  ctx.fillStyle = '#6F5238'
  rr(ctx, -15, 4, 30, 4, 2); ctx.fill()
  for (const wx of [-10, 10]) {
    ctx.fillStyle = '#6F5238'
    ctx.beginPath(); ctx.arc(wx, 7, 3.6, 0, Math.PI * 2); ctx.fill()
  }
  // A-frame uprights
  ctx.strokeStyle = '#8B6A4A'; ctx.lineWidth = 3.4
  ctx.beginPath()
  ctx.moveTo(-9, 5); ctx.lineTo(0, -16); ctx.lineTo(9, 5)
  ctx.moveTo(-5, -4); ctx.lineTo(5, -4)
  ctx.stroke()
  // planted stakes when set up
  if (planted) {
    ctx.strokeStyle = '#5A4632'; ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(-13, 3); ctx.lineTo(-16, 8)
    ctx.moveTo(13, 3); ctx.lineTo(16, 8)
    ctx.stroke()
  }
  // the long beam on its axle
  ctx.save()
  ctx.translate(0, -16)
  ctx.rotate(beamA)
  ctx.strokeStyle = '#6F5238'; ctx.lineWidth = 3.2
  ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(20, 0); ctx.stroke()
  // counterweight box swings from the short end
  ctx.fillStyle = '#5A4632'
  rr(ctx, -13.5, 0.5, 8, 8, 1.8); ctx.fill()
  ctx.strokeStyle = '#4A3A28'; ctx.lineWidth = 1.2
  rr(ctx, -13.5, 0.5, 8, 8, 1.8); ctx.stroke()
  // sling trailing from the long end
  ctx.strokeStyle = '#C4A867'; ctx.lineWidth = 1.6
  ctx.beginPath(); ctx.moveTo(20, 0); ctx.quadraticCurveTo(23, 4, 20.5, 7); ctx.stroke()
  if (planted && cdFrac < 0.2) { // a boulder waits in the sling
    ctx.fillStyle = '#A8A395'
    ctx.beginPath(); ctx.arc(20.5, 8.5, 2.6, 0, Math.PI * 2); ctx.fill()
  }
  ctx.restore()
  // a team pennant at the peak
  ctx.strokeStyle = '#5A4632'; ctx.lineWidth = 1.4
  ctx.beginPath(); ctx.moveTo(0, -16); ctx.lineTo(0, -23); ctx.stroke()
  ctx.fillStyle = c.main
  const wave = Math.sin(t * 3 + (e.phase ?? 0)) * 1.2
  ctx.beginPath()
  ctx.moveTo(0, -23); ctx.lineTo(7, -21.5 + wave * 0.4); ctx.lineTo(0, -19.5)
  ctx.closePath(); ctx.fill()
  ctx.restore()
}


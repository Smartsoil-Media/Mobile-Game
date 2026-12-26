// The buildings, each assembled from the architecture kit (arch.ts).
//
// A building is drawn in two layers. The STILL layer is everything that does
// not move — walls, roof, the barrels by the door — and is painted once into
// the building's own canvas. The MOVING layer is the handful of things that do
// (a flag, smoke, a mill's sails) and is drawn fresh every frame over the top.
// Each function below paints both, and setLayer() says which is wanted; asked
// for neither in particular, it paints the lot, which is what the menu icons
// and the placement ghost want.
//
// Dimensions are in the art's own units: X along the front (0 at the middle of
// the front wall), Y back from the viewer, Z up from the ground.
import { Ent, TEAM_COLOR, BANNERS, LION_BANNER, BUILDINGS, TILT } from './data'
import * as A from './arch'

let layer: 'all' | 'still' | 'moving' = 'all'
export function setLayer(l: 'all' | 'still' | 'moving'): void { layer = l }
const still = (): boolean => layer !== 'moving'
const moving = (): boolean => layer !== 'still'

type Ctx = CanvasRenderingContext2D

// Which kinds change with the age, and which are built a little differently
// from one to the next (by `seed`); every other building of a kind is the twin
// of its neighbour.
const AGES_WITH = new Set(['house', 'towncenter', 'barracks', 'mill'])
const VARIANTS: Record<string, number> = { house: 12 }

/**
 * Everything, beyond its kind, that decides what a building's still layer
 * looks like and how much room it takes: two buildings with the same look and
 * the same owner are painted identically. The renderer keeps each body until
 * this changes. `relics` is how many a church or ministry is keeping.
 */
export function lookOf(e: Ent, age: number, relics: number): string {
  if (e.complete === false) return `${e.kind}:site:${Math.floor(Math.max(0, Math.min(1, e.progress ?? 0)) * SITE_STEPS)}`
  let state = 0
  if (e.kind === 'church' || e.kind === 'ministry') state = Math.min(5, relics)
  else if (e.kind === 'watchtower') state = Math.min(3, e.garrison ?? 0)
  const v = VARIANTS[e.kind]
  return `${e.kind}:${AGES_WITH.has(e.kind) ? age : 0}:${v ? e.seed % v : 0}:${state}`
}

// Start a building. The art for the bigger ones is drawn small and scaled up
// by the renderer, so the unit of material detail shrinks to match: a stone is
// the same size on screen in a cottage wall as in a keep's.
function start(ctx: Ctx, e: Ent): void {
  const bd = BUILDINGS[e.kind]
  A.begin(ctx, e.x, e.y, e.seed, bd?.art ? bd.art / bd.foot : 1)
}
const team = (e: Ent): { main: string; dark: string; pale: string } => TEAM_COLOR[e.team] ?? TEAM_COLOR[0]

// ---- the moving parts ----

function smoke(ctx: Ctx, x: number, y: number, t: number, seed: number, big = 1): void {
  // woodsmoke: thin and blue at the pot, spreading and paling as it drifts east
  for (let i = 0; i < 5; i++) {
    const p = (t * 0.22 + i / 5 + seed * 0.13) % 1
    const a = Math.sin(p * Math.PI) * 0.3
    if (a <= 0.01) continue
    ctx.fillStyle = `rgba(226, 224, 218, ${a.toFixed(3)})`
    ctx.beginPath()
    ctx.arc(x + p * p * 16 * big + Math.sin(p * 6 + seed + i) * 2.2, y - p * 30 * big, (1.6 + p * 6.5) * big, 0, Math.PI * 2)
    ctx.fill()
  }
}

// A hall that sends its recruits to another banner flies that banner's colours,
// so the whole routing of your village can be read off the rooftops.
function bannerTint(e: Ent): string | undefined {
  const b = e.recruitBanner
  return e.team === 0 && b !== undefined && b !== LION_BANNER ? BANNERS[b].color : undefined
}

/** A pennant on a pole standing at the world point (X, Y, Z), `h` tall. */
function flag(ctx: Ctx, e: Ent, X: number, Y: number, Z: number, h: number, t: number, tint?: string, long = 15): void {
  const c = team(e)
  const x = A.px(X, Y), y = A.py(Y, Z)
  ctx.strokeStyle = '#3E2E1E'
  ctx.lineWidth = 1.5
  ctx.lineCap = 'round'
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - h); ctx.stroke()
  ctx.strokeStyle = 'rgba(190, 160, 120, 0.6)'
  ctx.lineWidth = 0.4
  ctx.beginPath(); ctx.moveTo(x - 0.4, y); ctx.lineTo(x - 0.4, y - h); ctx.stroke()
  ctx.fillStyle = '#D9B24C'
  ctx.beginPath(); ctx.arc(x, y - h - 0.8, 1.3, 0, Math.PI * 2); ctx.fill()
  // the cloth: two ripples chasing each other out to the fly
  const w1 = Math.sin(t * 3.1 + e.seed) * 1.5, w2 = Math.sin(t * 3.1 + e.seed - 1.4) * 2.1
  const top = y - h + 0.6, drop = long * 0.5
  ctx.fillStyle = tint ?? c.main
  ctx.beginPath()
  ctx.moveTo(x, top)
  ctx.bezierCurveTo(x + long * 0.35, top - 1.5 + w1, x + long * 0.7, top + 1 + w2, x + long, top + drop * 0.34 + w2)
  ctx.bezierCurveTo(x + long * 0.7, top + drop * 0.6 + w2, x + long * 0.35, top + drop * 0.8 + w1, x, top + drop)
  ctx.closePath(); ctx.fill()
  // the fold in shadow
  ctx.fillStyle = 'rgba(20, 22, 44, 0.26)'
  ctx.beginPath()
  ctx.moveTo(x + long * 0.3, top - 0.6 + w1 * 0.7)
  ctx.bezierCurveTo(x + long * 0.5, top + 0.4 + w1, x + long * 0.62, top + 1 + w2, x + long * 0.66, top + drop * 0.2 + w2)
  ctx.lineTo(x + long * 0.56, top + drop * 0.7 + w2 * 0.9)
  ctx.bezierCurveTo(x + long * 0.46, top + drop * 0.74 + w1, x + long * 0.36, top + drop * 0.78 + w1, x + long * 0.3, top + drop * 0.82 + w1 * 0.7)
  ctx.closePath(); ctx.fill()
}

// a little fleur-de-lis, the French signature, at (x, y) roughly s tall
function fleur(ctx: Ctx, x: number, y: number, s: number, color = '#E9B44C'): void {
  ctx.fillStyle = color
  ctx.beginPath() // center petal
  ctx.moveTo(x, y - s)
  ctx.quadraticCurveTo(x + s * 0.34, y - s * 0.3, x, y + s * 0.28)
  ctx.quadraticCurveTo(x - s * 0.34, y - s * 0.3, x, y - s)
  ctx.fill()
  for (const d of [-1, 1]) { // side petals curling outward
    ctx.beginPath()
    ctx.moveTo(x + d * s * 0.1, y + s * 0.2)
    ctx.quadraticCurveTo(x + d * s * 0.62, y - s * 0.1, x + d * s * 0.52, y - s * 0.56)
    ctx.quadraticCurveTo(x + d * s * 0.3, y - s * 0.2, x + d * s * 0.1, y + s * 0.2)
    ctx.fill()
  }
  ctx.fillRect(x - s * 0.4, y + s * 0.2, s * 0.8, s * 0.16) // the band
}

// ---------------------------------------------------------------- homes

export function drawHouse(ctx: Ctx, e: Ent, t: number, age = 2): void {
  start(ctx, e)
  const c = team(e)
  // cottages vary a little by seed so a street of them isn't a row of clones
  const W = 27 + (e.seed % 3) * 2.5, D = W * 0.84, H = 16, rise = 10.5
  const x0 = -W / 2, x1 = W / 2
  const dark = age <= 1
  const gabled = e.seed % 4 === 1 && !dark
  const cx = x1 - W * 0.26, cy = D / 2 // where the stack stands on the ridge
  const hip = D * 0.3
  if (still()) {
    if (dark) {
      // a Dark Age hovel: split logs, a smoke-blackened thatch down to the door-head
      A.sideWall(x1, 0, D, 0, H - 3, A.LOGS, { eave: 4 })
      A.frontWall(x0, x1, 0, 0, H - 3, A.LOGS, { eave: 4 })
      A.door(-W * 0.06, 0, 0, 6.4, 9.6, { arch: 0, surround: 'timber', color: c.dark })
      A.win(W * 0.3, 0, 8.6, 3, 3, { kind: 'hole', wood: true })
      A.roof(x0, x1, 0, D, H - 3, rise + 1.5, A.THATCH, { hipL: hip, hipR: hip, eave: 2.4, verge: 2.2 })
      A.woodpile(x0 - 1, -2.5, 3, 2)
    } else {
      // limewash over a stone footing, under a deep thatch
      A.sideWall(x1, 0, D, 0, H, A.PLASTER, { plinth: 3.2, eave: 4, gable: gabled ? rise : 0 })
      A.frontWall(x0, x1, 0, 0, H, A.PLASTER, { plinth: 3.2, eave: 4 })
      // door and shutters painted in the village's colours: how a house says whose it is
      A.door(-W * 0.06, 0, 0, 6.8, 10.6, { arch: 0.7, color: c.dark })
      A.win(-W * 0.34, 0, 11, 3.6, 4, { color: c.main })
      A.win(W * 0.3, 0, 11, 3.6, 4, { color: c.main })
      A.sideWin(x1, D * 0.5, gabled ? 12 : 11, 5, 4, { kind: 'hole' })
      if (e.seed % 3 === 0) A.creeper(x0 + 2.5, 0, 5, 10)
      A.roof(x0, x1, 0, D, H, rise, A.THATCH,
        gabled ? { hipL: hip, eave: 1.8, verge: 1.8 } : { hipL: hip, hipR: hip, eave: 1.8, verge: 2 })
      A.chimney(cx, cy, H + rise, rise / (D / 2), 3.8, 4.2, 6.5)
      if (e.seed % 2) A.barrel(x1 - 2.5, -3); else A.woodpile(x0 - 0.5, -2.6, 3, 2)
    }
  }
  if (moving()) {
    if (dark) smoke(ctx, A.px(0, D / 2), A.py(D / 2, H + rise - 2), t, e.seed, 0.8)
    else smoke(ctx, A.px(cx, cy), A.py(cy, H + rise + 8.5), t, e.seed)
  }
}

export function drawTC(ctx: Ctx, e: Ent, t: number, age = 2): void {
  start(ctx, e)
  const c = team(e)
  const W = 52, D = 44, H = 24, rise = 21
  const x0 = -W / 2, x1 = W / 2
  // A hall grows into a keep as the age turns: logs and thatch in the Dark Age,
  // a framed and tiled hall in the Feudal, stone with drum towers in the
  // Castle. Same footprint throughout, so the village's shape stays legible.
  const stone = age >= 3
  const wall = stone ? A.RUBBLE : age >= 2 ? A.PLASTER : A.LOGS
  const top = stone ? A.TILE : age >= 2 ? A.TILE : A.THATCH
  const pw = 15, pd = 7 // the porch
  if (still()) {
    if (stone) A.drum(x1 + 1, D - 4, 6.4, 0, H + 13, A.RUBBLE, { eave: 4 }), A.cone(x1 + 1, D - 4, 7.6, H + 13, 15, A.TILE)
    A.sideWall(x1, 0, D, 0, H, wall, stone ? { eave: 5, gable: rise }
      : age >= 2 ? { eave: 5, plinth: 4, gable: rise, frame: { posts: 3, rails: [0.5], brace: 'none' } } : { eave: 5, gable: rise })
    A.sideWin(x1, D * 0.5, H + rise * 0.55, 6, 6, { kind: stone ? 'lancet' : 'hole', wood: !stone })
    A.frontWall(x0, x1, 0, 0, H, wall, stone ? { eave: 5, quoins: true }
      : age >= 2 ? { eave: 5, plinth: 4, frame: { posts: 5, rails: [0.46], brace: 'k' } } : { eave: 5 })
    for (const wx of [-18.5, 18.5]) {
      if (stone) A.win(wx, 0, 17, 4.4, 9, { kind: 'leaded' })
      else if (age >= 2) A.win(wx, 0, 15.5, 4.6, 5.4, { color: c.dark })
      else A.win(wx, 0, 14, 3.6, 3.6, { kind: 'hole', wood: true })
    }
    A.roof(x0, x1, 0, D, H, rise, top, { eave: 3, verge: 2.4, fascia: age >= 2 ? [c.main, c.dark] : undefined })
    A.chimney(x1 - 10, D / 2, H + rise, rise / (D / 2), 5, 5, 9, stone ? A.RUBBLE : A.RUBBLE)
    // the porch: a gabled bay standing forward over the great door, the bell hung in its head
    A.sideWall(pw / 2, -pd, 0, 0, H - 4, wall, { eave: 3 })
    A.frontWall(-pw / 2, pw / 2, -pd, 0, H - 4, wall, stone ? { quoins: true, gable: 10 }
      : age >= 2 ? { plinth: 4, gable: 10, frame: { posts: 1, rails: [], brace: 'none' } } : { gable: 10 })
    A.door(0, -pd, 0, 9.6, 14.5, { arch: stone ? 1 : 0.6, double: true, surround: age >= 2 ? 'stone' : 'timber' })
    // the dark of the bell opening
    A.onFront(-2.6, -pd, H + 3.2, () => {
      const p = A.pen()
      p.fillStyle = '#C9C2B2'
      p.beginPath(); p.moveTo(-0.9, 6.2); p.lineTo(-0.9, 2.6); p.ellipse(2.6, 2.6, 3.5, 3.5, 0, Math.PI, 0); p.lineTo(6.1, 6.2); p.closePath(); p.fill()
      p.fillStyle = '#1A1410'
      p.beginPath(); p.moveTo(0, 6.2); p.lineTo(0, 2.6); p.ellipse(2.6, 2.6, 2.6, 2.6, 0, Math.PI, 0); p.lineTo(5.2, 6.2); p.closePath(); p.fill()
    })
    A.roofBack(-pw / 2, pw / 2, -pd, 4, H - 4, 10, top, { eave: 1.6, verge: 1.4 })
    if (stone) A.drum(x0 - 1, 2, 6.4, 0, H + 13, A.RUBBLE, { eave: 4 }), A.cone(x0 - 1, 2, 7.6, H + 13, 15, A.TILE)
    A.barrel(x0 + 5, -3.5); A.barrel(x0 + 10, -2.6, 2.2, 4.8)
    A.crate(x1 - 7, -3.4)
  }
  if (moving()) {
    // the bell, swinging while villagers shelter inside
    const ringing = (e.garrison ?? 0) > 0
    const swing = ringing ? Math.sin(t * 9) * 0.5 : 0
    ctx.save()
    ctx.translate(A.px(0, -pd), A.py(-pd, H + 2.4))
    ctx.rotate(swing)
    ctx.fillStyle = '#B98C34'
    ctx.beginPath(); ctx.moveTo(-2.2, 4.4); ctx.quadraticCurveTo(-1.9, 0.4, -0.8, 0); ctx.lineTo(0.8, 0); ctx.quadraticCurveTo(1.9, 0.4, 2.2, 4.4); ctx.closePath(); ctx.fill()
    ctx.fillStyle = 'rgba(255, 236, 170, 0.55)'
    ctx.beginPath(); ctx.moveTo(-1.6, 4); ctx.quadraticCurveTo(-1.4, 0.8, -0.7, 0.3); ctx.lineTo(-0.2, 0.3); ctx.quadraticCurveTo(-0.9, 1, -0.9, 4); ctx.closePath(); ctx.fill()
    ctx.restore()
    smoke(ctx, A.px(x1 - 10, D / 2), A.py(D / 2, H + rise + 11.5), t, e.seed, 1.2)
    flag(ctx, e, x0 + 3, D / 2, H + rise, 13, t)
  }
}

// ---------------------------------------------------------------- fittings
// Things more than one building has about it.

/** A round shield hung on a wall facing the viewer. */
function shield(X: number, Y: number, Z: number, r: number, c: { main: string; dark: string; pale: string }): void {
  A.onFront(X, Y, Z, () => {
    const p = A.pen()
    p.fillStyle = 'rgba(14, 12, 24, 0.36)'
    p.beginPath(); p.arc(0.7, 0.8, r, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#4A3A28'
    p.beginPath(); p.arc(0, 0, r, 0, Math.PI * 2); p.fill()
    p.fillStyle = c.main
    p.beginPath(); p.arc(0, 0, r * 0.84, 0, Math.PI * 2); p.fill()
    p.fillStyle = c.dark
    p.beginPath(); p.moveTo(0, 0); p.arc(0, 0, r * 0.84, -Math.PI / 2, 0); p.closePath(); p.fill()
    p.beginPath(); p.moveTo(0, 0); p.arc(0, 0, r * 0.84, Math.PI / 2, Math.PI); p.closePath(); p.fill()
    p.fillStyle = 'rgba(255, 250, 236, 0.22)'
    p.beginPath(); p.arc(-r * 0.25, -r * 0.3, r * 0.42, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#C6CBD2'
    p.beginPath(); p.arc(0, 0, r * 0.26, 0, Math.PI * 2); p.fill()
  })
}

/** Spears stood in a rack against a wall at (X, Y). */
function spearRack(X: number, Y: number, n = 4, h = 15): void {
  const u = A.unit()
  A.timber([X - 1 * u, Y, 0], [X - 1 * u, Y, 6.5 * u], 1)
  A.timber([X + n * 2.2 * u, Y, 0], [X + n * 2.2 * u, Y, 6.5 * u], 1)
  A.timber([X - 1 * u, Y, 6 * u], [X + n * 2.2 * u, Y, 6 * u], 0.9)
  for (let i = 0; i < n; i++) {
    const bx = X + 0.6 * u + i * 2.2 * u
    A.line([bx, Y - 1.4 * u, 0], [bx - 0.7 * u, Y + 0.6 * u, h * u], '#7A5E3E', 0.6 * u)
    A.line([bx - 0.7 * u, Y + 0.6 * u, h * u], [bx - 0.86 * u, Y + 0.8 * u, (h + 2.6) * u], '#D4D9DF', 0.8 * u)
  }
}

/** A pell: the post a recruit hacks at until his arm knows the work. */
function pell(X: number, Y: number, c: { main: string; dark: string; pale: string }): void {
  const u = A.unit()
  A.groundPatch(X + 1.5 * u, Y, 5.5 * u, 1.8 * u, 'rgba(20, 24, 16, 0.24)')
  A.timber([X, Y, 0], [X, Y, 12 * u], 1.5)
  A.timber([X - 3.4 * u, Y, 9 * u], [X + 3.4 * u, Y, 9 * u], 1.1)
  const p = A.pen(), cx = A.px(X, Y), cy = A.py(Y, 6.5 * u)
  p.fillStyle = '#B79E64' // a straw body bound to it
  p.beginPath(); p.ellipse(cx, cy, 2.3 * u, 3.1 * u, 0, 0, Math.PI * 2); p.fill()
  p.strokeStyle = 'rgba(90, 70, 36, 0.6)'; p.lineWidth = 0.35 * u
  p.beginPath(); p.moveTo(cx - 2.2 * u, cy - 0.8 * u); p.lineTo(cx + 2.2 * u, cy - 0.8 * u); p.moveTo(cx - 2.2 * u, cy + 1 * u); p.lineTo(cx + 2.2 * u, cy + 1 * u); p.stroke()
  p.fillStyle = '#B79E64' // and a straw head
  p.beginPath(); p.arc(cx, A.py(Y, 13.2 * u), 1.7 * u, 0, Math.PI * 2); p.fill()
  shield(X - 3.2 * u, Y - 0.2 * u, 7.4 * u, 2 * u, c)
}

/** An archery butt: a straw boss on a trestle, the gold in the middle. */
function butt(X: number, Y: number): void {
  const u = A.unit()
  A.groundPatch(X + 2 * u, Y, 6.5 * u, 2 * u, 'rgba(20, 24, 16, 0.24)')
  A.line([X - 3.6 * u, Y - 1, 0], [X, Y, 9 * u], '#6A5236', 1 * u)
  A.line([X + 3.6 * u, Y - 1, 0], [X, Y, 9 * u], '#6A5236', 1 * u)
  A.line([X + 0.4 * u, Y + 6 * u, 0], [X, Y, 9 * u], '#4E3C28', 1 * u)
  const p = A.pen(), cx = A.px(X, Y), cy = A.py(Y, 8.2 * u)
  const ring = (r: number, col: string): void => { p.fillStyle = col; p.beginPath(); p.ellipse(cx, cy, r * 0.86 * u, r * u, 0, 0, Math.PI * 2); p.fill() }
  p.fillStyle = '#7C6436'
  p.beginPath(); p.ellipse(cx + 1.2 * u, cy + 0.3 * u, 5.4 * 0.86 * u, 5.4 * u, 0, 0, Math.PI * 2); p.fill() // its thickness
  ring(5.4, '#C9B276'); ring(4.3, '#EDE5CF'); ring(3.1, '#3E5E86'); ring(2, '#B7412F'); ring(0.9, '#E3B94A')
  p.strokeStyle = 'rgba(96, 76, 40, 0.5)'; p.lineWidth = 0.3 * u
  p.beginPath(); p.ellipse(cx, cy, 5.4 * 0.86 * u, 5.4 * u, 0, 0, Math.PI * 2); p.stroke()
  // two shafts still in it
  for (const [ax, ay] of [[0.6, -0.7], [-1.6, 1.3]] as [number, number][]) {
    p.strokeStyle = '#5A4630'; p.lineWidth = 0.4 * u
    p.beginPath(); p.moveTo(cx + ax * u, cy + ay * u); p.lineTo(cx + (ax - 4.6) * u, cy + (ay + 2.6) * u); p.stroke()
    p.strokeStyle = '#E8E0CC'; p.lineWidth = 0.8 * u
    p.beginPath(); p.moveTo(cx + (ax - 3.6) * u, cy + (ay + 2.05) * u); p.lineTo(cx + (ax - 4.6) * u, cy + (ay + 2.6) * u); p.stroke()
  }
}

/** A chopping block with the axe left in it. */
function choppingBlock(X: number, Y: number): void {
  const u = A.unit()
  A.barrel(X, Y, 2.6, 3.2)
  const p = A.pen(), cx = A.px(X, Y), cy = A.py(Y, 3.2 * u)
  p.strokeStyle = '#7A5E3E'; p.lineWidth = 0.8 * u; p.lineCap = 'round'
  p.beginPath(); p.moveTo(cx + 0.2 * u, cy - 0.4 * u); p.lineTo(cx + 4.6 * u, cy - 7 * u); p.stroke()
  p.fillStyle = '#B7BDC6'
  p.beginPath(); p.moveTo(cx - 0.9 * u, cy - 1.9 * u); p.lineTo(cx + 1.3 * u, cy - 0.2 * u); p.lineTo(cx + 0.3 * u, cy + 0.8 * u); p.lineTo(cx - 1.9 * u, cy - 0.7 * u); p.closePath(); p.fill()
}

/** A horse looking out over a half-door at (X, Y), its nose `Z` up. */
function horseHead(ctx: Ctx, X: number, Y: number, Z: number, nod: number, col = '#6E4F34'): void {
  const u = A.unit()
  const x = A.px(X, Y), y = A.py(Y, Z) + nod
  ctx.fillStyle = col
  ctx.beginPath() // neck rising out of the dark, and the long head turned to the yard
  ctx.moveTo(x - 2.6 * u, y + 5 * u)
  ctx.quadraticCurveTo(x - 2.8 * u, y - 0.5 * u, x - 0.6 * u, y - 2.6 * u)
  ctx.quadraticCurveTo(x + 1.6 * u, y - 3.2 * u, x + 3.4 * u, y + 0.8 * u)
  ctx.quadraticCurveTo(x + 4.2 * u, y + 2.6 * u, x + 3 * u, y + 3 * u)
  ctx.quadraticCurveTo(x + 1.6 * u, y + 2.6 * u, x + 1 * u, y + 1 * u)
  ctx.quadraticCurveTo(x + 0.6 * u, y + 3 * u, x + 0.8 * u, y + 5 * u)
  ctx.closePath(); ctx.fill()
  ctx.fillStyle = '#3A2A1C' // mane, ear, eye
  ctx.beginPath(); ctx.moveTo(x - 2.7 * u, y + 4 * u); ctx.quadraticCurveTo(x - 3.4 * u, y, x - 0.9 * u, y - 2.7 * u); ctx.lineTo(x - 0.4 * u, y - 1.6 * u); ctx.quadraticCurveTo(x - 1.9 * u, y + 0.4 * u, x - 1.7 * u, y + 4 * u); ctx.closePath(); ctx.fill()
  ctx.beginPath(); ctx.moveTo(x - 0.4 * u, y - 2.4 * u); ctx.lineTo(x + 0.2 * u, y - 4.4 * u); ctx.lineTo(x + 0.9 * u, y - 2.5 * u); ctx.closePath(); ctx.fill()
  ctx.beginPath(); ctx.arc(x + 1.5 * u, y - 0.6 * u, 0.42 * u, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = 'rgba(255, 240, 214, 0.2)'
  ctx.beginPath(); ctx.ellipse(x + 1.4 * u, y + 0.9 * u, 1.5 * u, 0.6 * u, 0.7, 0, Math.PI * 2); ctx.fill()
}

/** A stable door at (Xc, Y): the bottom leaf shut, the top one either shut or standing open on the dark. */
function stableDoor(Xc: number, Y: number, w: number, h: number, open: boolean, col: string): void {
  A.onFront(Xc - w / 2, Y, h, () => {
    const p = A.pen(), u = A.unit()
    p.fillStyle = A.TIMBER
    p.fillRect(-1.2 * u, -1.2 * u, w + 2.4 * u, h + 1.2 * u)
    p.fillStyle = '#17110C'
    p.fillRect(0, 0, w, h)
    for (const [y0, hh, shut] of [[0, h * 0.46, !open], [h * 0.5, h * 0.5, true]] as [number, number, boolean][]) {
      if (!shut) continue
      p.fillStyle = col
      p.fillRect(0.4 * u, y0 + 0.4 * u, w - 0.8 * u, hh - 0.6 * u)
      p.fillStyle = 'rgba(16, 10, 6, 0.5)'
      for (let x = 2 * u; x < w - 0.6 * u; x += 2 * u) p.fillRect(x, y0 + 0.4 * u, 0.26 * u, hh - 0.6 * u)
      p.strokeStyle = 'rgba(20, 14, 8, 0.6)'; p.lineWidth = 0.6 * u // the Z-brace
      p.beginPath(); p.moveTo(0.8 * u, y0 + 1 * u); p.lineTo(w - 0.8 * u, y0 + 1 * u); p.lineTo(0.8 * u, y0 + hh - 0.8 * u); p.lineTo(w - 0.8 * u, y0 + hh - 0.8 * u); p.stroke()
    }
    p.fillStyle = 'rgba(8, 6, 10, 0.4)'
    p.fillRect(0, 0, w, h * 0.16)
  })
}

// ---------------------------------------------------------------- the muster

export function drawBarracks(ctx: Ctx, e: Ent, t: number, age = 2): void {
  start(ctx, e)
  const c = team(e)
  const W = 46, D = 38, H = 20, rise = 16
  const x0 = -W / 2, x1 = W / 2
  const stone = age >= 3
  const wall = stone ? A.RUBBLE : age >= 2 ? A.PLASTER_WARM : A.PLANKS
  if (still()) {
    A.sideWall(x1, 0, D, 0, H, wall, stone ? { eave: 4.5, gable: rise }
      : age >= 2 ? { eave: 4.5, gable: rise, plinth: 3.6, frame: { posts: 3, rails: [0.5], brace: 'none' } } : { eave: 4.5, gable: rise })
    A.sideWin(x1, D / 2, H + rise * 0.56, 5, 5.5, { kind: stone ? 'lancet' : 'hole', wood: !stone })
    A.frontWall(x0, x1, 0, 0, H, wall, stone ? { eave: 4.5, quoins: true }
      : age >= 2 ? { eave: 4.5, plinth: 3.6, frame: { posts: 4, rails: [0.42], brace: 'k' } } : { eave: 4.5 })
    A.door(0, 0, 0, 11, 14.5, { arch: stone ? 1 : 0.5, double: true, surround: age >= 2 ? 'stone' : 'timber' })
    for (const wx of [-16.4, 16.4]) A.win(wx, 0, 14.4, 3.8, 5.6, stone ? { kind: 'lancet' } : { kind: 'hole', wood: true })
    // the garrison's shields either side of the door: whose hall this is
    shield(-9.2, 0, 13.4, 2.7, c)
    shield(9.2, 0, 13.4, 2.7, c)
    A.roof(x0, x1, 0, D, H, rise, age >= 2 ? A.TILE : A.THATCH, { eave: 2.6, verge: 2.2, fascia: age >= 2 ? [c.main, c.dark] : undefined })
    spearRack(x0 + 2.4, -1.2)
    pell(x1 - 5, -7, c)
  }
  if (moving()) flag(ctx, e, x1 - 5, D / 2, H + rise, 14, t, bannerTint(e))
}

export function drawArcheryRange(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const c = team(e)
  const W = 42, D = 34, H = 16, rise = 13
  const x0 = -W / 2 - 3, x1 = W / 2 - 3
  if (still()) {
    // a boarded lodge under thatch, the butts set up in the yard beside it
    A.sideWall(x1, 0, D, 0, H, A.PLANKS, { eave: 4, gable: rise })
    A.sideWin(x1, D / 2, H + rise * 0.5, 5, 4.6, { kind: 'hole', wood: true })
    A.frontWall(x0, x1, 0, 0, H, A.PLANKS, { eave: 4 })
    A.door(x0 + 10, 0, 0, 8.2, 12, { arch: 0, surround: 'timber', color: c.dark })
    A.win(x0 + 27, 0, 12, 9, 4.6, { kind: 'hole', wood: true })
    A.hanging(x0 + 19.5, 0, 13.4, 4.6, 6.6, c.main, c.dark)
    A.roof(x0, x1, 0, D, H, rise, A.THATCH, { eave: 2.6, verge: 2.2, hipL: D * 0.3 })
    // staves seasoning against the wall, and a tub of shafts
    for (let i = 0; i < 5; i++) A.line([x0 + 1.6 + i * 1.5, -1.2, 0], [x0 + 0.8 + i * 1.5, 0.4, 11.5], i % 2 ? '#8A6C46' : '#6E5436', 0.5)
    A.barrel(x0 + 33, -3.4, 2.2, 4.4)
    for (let i = 0; i < 5; i++) A.line([x0 + 32 + i * 0.5, -3.4, 4.2], [x0 + 31.2 + i * 0.75, -3.4, 8.6], '#E9E1CC', 0.42)
    butt(x1 + 9, -4)
    butt(x1 + 4, 9)
  }
  if (moving()) flag(ctx, e, x0 + 10, D / 2, H + rise, 14, t, bannerTint(e))
}

export function drawStable(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const c = team(e)
  const W = 46, D = 34, H = 15.5, rise = 13
  const x0 = -W / 2 - 2, x1 = W / 2 - 2
  if (still()) {
    // long and low: a framed range on a stone footing, with doors a horse can get through
    A.sideWall(x1, 0, D, 0, H, A.PLASTER_WARM, { eave: 4, plinth: 3.2, frame: { posts: 3, rails: [0.5], brace: 'none' } })
    A.frontWall(x0, x1, 0, 0, H, A.PLASTER_WARM, { eave: 4, plinth: 3.2, frame: { posts: 5, rails: [], brace: 'none' } })
    stableDoor(x0 + 11.5, 0, 9.4, 11.6, true, '#6E5438')
    stableDoor(x0 + 34.5, 0, 9.4, 11.6, false, '#6E5438')
    A.hanging(x0 + 23, 0, 12.6, 5, 7, c.main, c.dark)
    A.roof(x0, x1, 0, D, H, rise, A.THATCH, { eave: 2.6, verge: 2.4, hipL: D * 0.3, hipR: D * 0.3 })
    A.haystack(x0 + 22.5, -5.5, 4.4)
    // a water trough, and the paddock rail running off to the side
    A.box(x0 + 2, x0 + 9, -5, -2.2, 0, 2.6, '#6E5638')
    A.quad([[x0 + 2.6, -4.6, 2.6], [x0 + 8.4, -4.6, 2.6], [x0 + 8.4, -2.6, 2.6], [x0 + 2.6, -2.6, 2.6]], '#5E8296')
    A.fence(x1 + 15, 0, x1 + 15, 16)
    A.fence(x1 + 1.5, -3, x1 + 15, -3)
    A.fence(x1 + 15, -3, x1 + 15, 0)
  }
  if (moving()) {
    horseHead(ctx, x0 + 11.5, 0, 9.4, Math.sin(t * 1.6 + e.seed) * 0.9)
    flag(ctx, e, x1 - 8, D / 2, H + rise, 13, t, bannerTint(e))
  }
}

export function drawWatchtower(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const c = team(e)
  const W = 17, D = 15, H = 33, o = 1.8
  const x0 = -W / 2, x1 = W / 2
  if (still()) {
    // a square stone tower, its fighting deck carried out on corbels
    A.sideWall(x1, 0, D, 0, H, A.RUBBLE, { eave: 3.6 })
    A.sideWin(x1, D / 2, 25, 3.4, 6, { kind: 'loop' })
    A.frontWall(x0, x1, 0, 0, H, A.RUBBLE, { eave: 3.6, quoins: true })
    A.door(0, 0, 0, 6.2, 9.6, { arch: 1 })
    A.win(0, 0, 24.5, 2.4, 6.4, { kind: 'cross' })
    // the corbel table: little stone brackets under the oversailing parapet
    for (let i = 0; i < 6; i++) A.box(x0 - o + 0.6 + i * 3.4, x0 - o + 2.2 + i * 3.4, -o, 0, H - 2.2, H, '#A8A192', false)
    A.block(x0 - o, x1 + o, -o, D + o, H, H + 3.4, A.RUBBLE)
    A.topFace(x0 - o, x1 + o, -o, D + o, H + 3.4, A.BOARDS)
    A.crenels(x0 - o, x1 + o, D + o - 1.4, H + 3.4, '#B5AE9E', 4)
    // whoever is posted up there, watching from between the merlons
    const inside = Math.min(e.garrison ?? 0, 3)
    for (let i = 0; i < inside; i++) {
      const hx = A.px(-5 + i * 5, D * 0.45), hy = A.py(D * 0.45, H + 3.4 + 4.6)
      ctx.fillStyle = c.dark
      ctx.fillRect(hx - 2.4, hy + 1.6, 4.8, 4)
      ctx.fillStyle = '#E3B98C'
      ctx.beginPath(); ctx.arc(hx, hy, 2.3, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#C7CCD4'
      ctx.beginPath(); ctx.arc(hx, hy - 0.8, 2.5, Math.PI, 0); ctx.fill()
      ctx.fillRect(hx - 3.2, hy - 1, 6.4, 0.9)
    }
    A.crenelsSide(x1 + o, -o, D + o, H + 3.4, '#B5AE9E', 3)
    A.crenels(x0 - o, x1 + o, -o, H + 3.4, '#B5AE9E', 4)
    A.hanging(0, -o, H + 2.2, 4.4, 6, c.main, c.dark)
  }
  if (moving()) flag(ctx, e, x0 - o + 1, D + o - 1, H + 3.4, 15, t, undefined, 13)
}

// ---------------------------------------------------------------- the work

export function drawLumberCamp(ctx: Ctx, e: Ent): void {
  start(ctx, e)
  const c = team(e)
  const W = 30, D = 20, H = 11
  const x0 = -W / 2, x1 = W / 2
  if (layer === 'moving') return
  // an open-fronted shelter: the timber under it stays dry and in plain view
  A.sideWall(x1, D * 0.35, D, 0, H, A.PLANKS_DARK, {})
  A.frontWall(x0 + 1, x1, D * 0.7, 0, H, A.INSIDE, {})
  A.woodpile(x0 + 3, D * 0.42, 7, 4)
  A.timber([x1 - 0.8, 1, 0], [x1 - 0.8, 1, H], 1.7)
  A.timber([x0 + 0.8, 1, 0], [x0 + 0.8, 1, H], 1.7)
  A.timber([x0 + 0.8, 1, H - 0.9], [x1 - 0.8, 1, H - 0.9], 1.7)
  A.timber([x0 + 0.8, 1, H - 5], [x0 + 5, 1, H - 1], 1.1)
  A.timber([x1 - 0.8, 1, H - 5], [x1 - 5, 1, H - 1], 1.1)
  A.hanging(x0 + 8.5, 1, H - 1.8, 3.6, 5, c.main, c.dark)
  A.roof(x0, x1, 0, D, H, 7.5, A.SHINGLE, { eave: 2.6, verge: 2 })
  // sawn planks stacked to season, and the block where the splitting is done
  for (let i = 0; i < 4; i++) A.box(x1 + 3 - i * 0.4, x1 + 12 - i * 0.4, -3 + i * 0.3, 1.6 + i * 0.3, i * 0.9, i * 0.9 + 0.8, i % 2 ? '#C2A074' : '#B08E62')
  choppingBlock(x0 - 3.5, -5)
  // a sawhorse with a trunk across it
  A.timber([x0 + 8, -7, 0], [x0 + 10, -7, 4.4], 0.8); A.timber([x0 + 12, -7, 0], [x0 + 10, -7, 4.4], 0.8)
  A.timber([x0 + 18, -7, 0], [x0 + 20, -7, 4.4], 0.8); A.timber([x0 + 22, -7, 0], [x0 + 20, -7, 4.4], 0.8)
  A.timber([x0 + 6, -7, 5.4], [x0 + 24, -7, 5.4], 2.6, '#6A4E32')
  const p = A.pen()
  p.fillStyle = '#C8A678'
  p.beginPath(); p.ellipse(A.px(x0 + 6, -7), A.py(-7, 5.4), 0.8, 1.3, 0, 0, Math.PI * 2); p.fill()
}

export function drawMiningCamp(ctx: Ctx, e: Ent): void {
  start(ctx, e)
  const c = team(e)
  const W = 25, D = 20, H = 11, rise = 8.5
  const x0 = -W / 2 - 3, x1 = W / 2 - 3
  if (layer === 'moving') return
  // a squat drystone hut — the crudest thing the miners build, and the stoutest
  A.sideWall(x1, 0, D, 0, H, A.RUBBLE, { eave: 3.2, gable: rise })
  A.frontWall(x0, x1, 0, 0, H, A.RUBBLE, { eave: 3.2 })
  A.door(x0 + 8.5, 0, 0, 6.4, 9, { arch: 0.4, surround: 'timber', color: c.dark })
  A.win(x0 + 19, 0, 8.4, 3, 3.2, { kind: 'hole', wood: true })
  A.roof(x0, x1, 0, D, H, rise, A.SLATE, { eave: 2, verge: 1.8 })
  // an ore cart at the door, heaped
  const kx = x1 + 6, ky = -4
  A.groundPatch(kx + 2, ky, 9, 2.6, 'rgba(20, 24, 16, 0.24)')
  A.box(kx - 5, kx + 5, ky, ky + 6, 1.6, 6, '#6E5638')
  const p = A.pen()
  for (const wx of [kx - 3.4, kx + 3.4]) {
    p.fillStyle = '#3A2C1E'
    p.beginPath(); p.arc(A.px(wx, ky - 0.4), A.py(ky - 0.4, 2), 2.3, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#8A6E4A'
    p.beginPath(); p.arc(A.px(wx, ky - 0.4), A.py(ky - 0.4, 2), 1.1, 0, Math.PI * 2); p.fill()
  }
  for (const [ox, oz, r, col] of [[-2.6, 6.6, 2, '#A8A193'], [0.4, 7.4, 2.3, '#D9A93E'], [3, 6.6, 1.9, '#B5AE9E'], [-0.6, 6.2, 1.7, '#E7C05A'], [1.8, 8.2, 1.3, '#C9C2B2']] as [number, number, number, string][]) {
    p.fillStyle = col
    p.beginPath(); p.arc(A.px(kx + ox, ky + 2.5), A.py(ky + 2.5, oz), r, 0, Math.PI * 2); p.fill()
    p.fillStyle = 'rgba(255, 250, 230, 0.3)'
    p.beginPath(); p.arc(A.px(kx + ox, ky + 2.5) - r * 0.3, A.py(ky + 2.5, oz) - r * 0.3, r * 0.45, 0, Math.PI * 2); p.fill()
  }
  // a pick and a shovel against the wall, and the spoil they have made
  A.line([x0 + 1.4, -1.2, 0], [x0 + 2.6, 0.2, 9.6], '#7A5E3E', 0.7)
  p.strokeStyle = '#B7BDC6'; p.lineWidth = 0.9; p.lineCap = 'round'
  p.beginPath(); p.arc(A.px(x0 + 2.6, 0.2) + 0.4, A.py(0.2, 9.6) - 0.6, 3.2, 2.6, 4.5); p.stroke()
  A.line([x0 + 4.6, -1, 0.6], [x0 + 4.2, 0.2, 9], '#6E5436', 0.6)
  p.fillStyle = '#9BA2AC'
  p.beginPath(); p.ellipse(A.px(x0 + 4.6, -1), A.py(-1, 0.4), 1.3, 1.7, 0, 0, Math.PI * 2); p.fill()
  for (const [ox, oy, r] of [[-5, -5, 2.6], [-2, -6.5, 2], [-7.5, -3, 1.8]] as [number, number, number][]) {
    p.fillStyle = 'rgba(20, 24, 16, 0.2)'
    p.beginPath(); p.ellipse(A.px(x0 + ox, oy) + 1, A.py(oy, 0) + 0.3, r * 1.2, r * 0.5, 0, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#9C9588'
    p.beginPath(); p.ellipse(A.px(x0 + ox, oy), A.py(oy, r * 0.5), r, r * 0.74, 0, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#BDB6A8'
    p.beginPath(); p.ellipse(A.px(x0 + ox, oy) - r * 0.25, A.py(oy, r * 0.7), r * 0.55, r * 0.4, 0, 0, Math.PI * 2); p.fill()
  }
}

export function drawMill(ctx: Ctx, e: Ent, t: number, age = 2): void {
  void age
  start(ctx, e)
  const c = team(e)
  const Yc = 9, r = 11, H = 29
  if (still()) {
    // a tower mill: a drum of stone drawing in to a boarded cap that turns to the wind
    A.drum(0, Yc, r, 0, H, A.RUBBLE, { eave: 3.4, top: 8 })
    A.drumDoor(0, Yc, r, 6.4, 9.6, { arch: 0.8, color: c.dark })
    A.drumWin(0, Yc, r * 0.86, 20.5, 3, 4.2, { kind: 'lancet' })
    A.cone(0, Yc, 9.4, H, 9.5, A.SHINGLE)
    // sacks of meal at the door, and a worn stone leant against the wall
    A.sack(-11, -1.5, 3); A.sack(-14.5, 0.5, 2.6); A.sack(-12.4, -3.6, 2.4)
    const p = A.pen(), mx = A.px(12.5, 3), my = A.py(3, 3.6)
    p.fillStyle = 'rgba(20, 24, 16, 0.24)'
    p.beginPath(); p.ellipse(mx + 2, my + 3.8, 5, 1.6, 0, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#8E887B'
    p.beginPath(); p.ellipse(mx + 0.9, my + 0.3, 2.9, 3.9, 0.12, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#B1AA9B'
    p.beginPath(); p.ellipse(mx, my, 2.9, 3.9, 0.12, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#4A443B'
    p.beginPath(); p.ellipse(mx, my, 0.7, 0.95, 0.12, 0, Math.PI * 2); p.fill()
  }
  if (moving()) {
    // the sails: lattice frames, cloth spread over half of each, turning
    const hx = A.px(0, Yc), hy = A.py(Yc, H + 2.4) + r * 0.2
    ctx.save()
    ctx.translate(hx, hy)
    ctx.rotate(t * 0.45 + (e.seed % 7))
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2)
      ctx.fillStyle = 'rgba(232, 224, 202, 0.92)'
      ctx.fillRect(0.7, -18.5, 4.6, 13.5)
      ctx.fillStyle = 'rgba(120, 110, 90, 0.25)'
      ctx.fillRect(3.4, -18.5, 1.9, 13.5)
      ctx.strokeStyle = '#4A3826'
      ctx.lineWidth = 0.5
      ctx.beginPath()
      for (let k = 0; k <= 4; k++) { ctx.moveTo(0, -5 - k * 3.375); ctx.lineTo(5.3, -5 - k * 3.375) }
      ctx.moveTo(5.3, -18.5); ctx.lineTo(5.3, -5)
      ctx.stroke()
      ctx.lineWidth = 1.5
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -19); ctx.stroke()
    }
    ctx.restore()
    ctx.fillStyle = '#33271B'
    ctx.beginPath(); ctx.arc(hx, hy, 1.9, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#7A5E3E'
    ctx.beginPath(); ctx.arc(hx - 0.4, hy - 0.4, 0.8, 0, Math.PI * 2); ctx.fill()
  }
}

export function drawSiegeWorkshop(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const c = team(e)
  const W = 48, D = 34, H = 19, rise = 13
  const x0 = -W / 2, x1 = W / 2
  if (still()) {
    // a great open shed — the work is too big to fit indoors, so the frame is
    // the building and the half-built engine is the sign
    A.sideWall(x1, 0, D, 0, H, A.PLANKS, { eave: 4, gable: rise })
    A.frontWall(x0 + 1.2, x1, D * 0.5, 0, H, A.INSIDE, { eave: 5 })
    // a trebuchet on the floor, its frame up and its arm not yet hung
    A.timber([-9, 6, 0], [-1, 6, 14], 1.7, '#6A5034'); A.timber([8, 6, 0], [-1, 6, 14], 1.7, '#6A5034')
    A.timber([-12, 6, 0.8], [11, 6, 0.8], 1.6, '#5A442C')
    A.timber([-13, 5, 15.4], [9, 5, 8.6], 1.5, '#7A5E3E')
    const p = A.pen()
    p.fillStyle = '#3C342C'
    p.beginPath(); p.arc(A.px(-13, 5), A.py(5, 15.4), 2.6 * A.unit(), 0, Math.PI * 2); p.fill()
    // the frame of the shed itself, across the opening
    for (const px of [x0 + 1, -8, 10, x1 - 1]) A.timber([px, 0.8, 0], [px, 0.8, H], 2)
    A.timber([x0 + 1, 0.8, H - 1], [x1 - 1, 0.8, H - 1], 2)
    for (const [a, b] of [[x0 + 1, x0 + 6], [-8, -13], [-8, -3], [10, 5], [10, 15], [x1 - 1, x1 - 6]]) A.timber([a, 0.8, H - 6.5], [b, 0.8, H - 1.4], 1.2)
    A.hanging(1, 0.8, H - 2.2, 5.6, 7.6, c.main, c.dark)
    A.roof(x0, x1, 0, D, H, rise, A.SHINGLE, { eave: 3, verge: 2.4, hipL: D * 0.28 })
    // baulks of timber, a spare wheel, a barrel of pitch
    A.woodpile(x0 - 2, -4, 5, 3)
    const wx = A.px(x1 - 9, -2.4), wy = A.py(-2.4, 4.2), u = A.unit()
    p.strokeStyle = '#4A3826'; p.lineWidth = 1.3 * u
    p.beginPath(); p.ellipse(wx, wy, 3.6 * u, 4.2 * u, 0, 0, Math.PI * 2); p.stroke()
    p.lineWidth = 0.6 * u
    p.beginPath()
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4; p.moveTo(wx - Math.cos(a) * 3.4 * u, wy - Math.sin(a) * 4 * u); p.lineTo(wx + Math.cos(a) * 3.4 * u, wy + Math.sin(a) * 4 * u) }
    p.stroke()
    A.barrel(x1 - 2.5, -4.5, 2.5, 5.2)
  }
  if (moving()) flag(ctx, e, x1 - 6, D / 2, H + rise, 14, t, bannerTint(e))
}

// ---------------------------------------------------------------- the faith

// tiny gold caskets set out before a shrine — one per relic enshrined in it
function relicPips(X: number, Y: number, n: number): void {
  const u = A.unit(), p = A.pen()
  const k = Math.min(n, 5)
  for (let i = 0; i < k; i++) {
    const cx = A.px(X + (i - (k - 1) / 2) * 5.4 * u, Y), cy = A.py(Y, 0)
    p.fillStyle = 'rgba(20, 24, 16, 0.3)'
    p.beginPath(); p.ellipse(cx + 1.2 * u, cy + 0.3 * u, 2.8 * u, 0.9 * u, 0, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#B98426'
    p.fillRect(cx - 1.9 * u, cy - 2.6 * u, 3.8 * u, 2.6 * u)
    p.fillStyle = '#E9B44C'
    p.fillRect(cx - 1.9 * u, cy - 2.6 * u, 2.6 * u, 2.6 * u)
    p.fillStyle = '#F6D989'
    p.beginPath(); p.moveTo(cx - 2.3 * u, cy - 2.5 * u); p.lineTo(cx, cy - 4.3 * u); p.lineTo(cx + 2.3 * u, cy - 2.5 * u); p.closePath(); p.fill()
  }
}

/** A cross standing on the world point (X, Y, Z). */
function cross(X: number, Y: number, Z: number, h: number, col = '#D9B24C'): void {
  const p = A.pen(), x = A.px(X, Y), y = A.py(Y, Z), u = A.unit()
  p.strokeStyle = 'rgba(60, 44, 14, 0.7)'; p.lineWidth = 1.5 * u; p.lineCap = 'butt'
  p.beginPath(); p.moveTo(x + 0.4 * u, y); p.lineTo(x + 0.4 * u, y - h); p.moveTo(x - h * 0.3 + 0.4 * u, y - h * 0.66); p.lineTo(x + h * 0.3 + 0.4 * u, y - h * 0.66); p.stroke()
  p.strokeStyle = col; p.lineWidth = 1.1 * u
  p.beginPath(); p.moveTo(x, y); p.lineTo(x, y - h); p.moveTo(x - h * 0.3, y - h * 0.66); p.lineTo(x + h * 0.3, y - h * 0.66); p.stroke()
}

/** A buttress standing against a wall facing the viewer. */
function buttress(X: number, Y: number, h: number, mat: A.Mat): void {
  const u = A.unit()
  A.block(X - 1.3 * u, X + 1.3 * u, Y - 2.6 * u, Y, 0, h * 0.62, mat)
  A.block(X - 1.3 * u, X + 1.3 * u, Y - 1.4 * u, Y, h * 0.62, h, mat)
  A.quad([[X - 1.3 * u, Y - 2.6 * u, h * 0.62], [X + 1.3 * u, Y - 2.6 * u, h * 0.62], [X + 1.3 * u, Y - 1.4 * u, h * 0.72], [X - 1.3 * u, Y - 1.4 * u, h * 0.72]], '#C6BFAF')
  A.quad([[X - 1.3 * u, Y - 1.4 * u, h], [X + 1.3 * u, Y - 1.4 * u, h], [X + 1.3 * u, Y, h + 1.6 * u], [X - 1.3 * u, Y, h + 1.6 * u]], '#C6BFAF')
}

export function drawChurch(ctx: Ctx, e: Ent, t: number, relics = 0): void {
  void t
  start(ctx, e)
  if (layer === 'moving') return
  const u = A.unit()
  // nave and a west tower — the plainest thing in the meadow that still reads
  // at once as a church
  const n0 = -9, n1 = 27, D = 22, H = 17, rise = 13.5
  A.sideWall(n1, 0, D, 0, H, A.GREYSTONE, { eave: 3, gable: rise })
  A.sideWin(n1, D / 2, H + 2, 6, 9, { kind: 'leaded' })
  A.frontWall(n0, n1, 0, 0, H, A.GREYSTONE, { eave: 3 })
  for (const wx of [-1, 9, 19]) A.win(wx, 0, 13.6, 3.4, 8.4, { kind: 'leaded' })
  for (const bx of [4, 14, 24.6]) buttress(bx, 0, 13, A.GREYSTONE)
  A.roof(n0, n1, 0, D, H, rise, A.SLATE, { eave: 1.6, verge: 1.4 })
  cross(n1 + 0.6, D / 2, H + rise, 5)
  // the tower: taller than the ridge, a belfry at its head and a spire on that
  const t0 = -26, t1 = -9, ty0 = 2, ty1 = 18, TH = 37
  A.sideWall(t1, ty0, ty1, 0, TH, A.GREYSTONE, { eave: 2.6 })
  A.frontWall(t0, t1, ty0, 0, TH, A.GREYSTONE, { eave: 2.6, quoins: true })
  // string courses, where one stage of the tower sits on the next
  for (const z of [14, 26]) {
    A.box(t0 - 0.5 * u, t1 + 0.5 * u, ty0 - 0.5 * u, ty0, z, z + 0.9 * u, '#C2BBAB', false)
  }
  A.door((t0 + t1) / 2, ty0, 0, 7.4, 10.6, { arch: 1, double: true })
  A.win((t0 + t1) / 2, ty0, 22.4, 3, 6.4, { kind: 'lancet' })
  // the belfry: louvred openings, and the bell just visible in the dark
  A.win((t0 + t1) / 2, ty0, 35, 5.4, 7, { kind: 'lancet' })
  A.onFront((t0 + t1) / 2 - 2.7, ty0, 35, () => {
    const p = A.pen()
    p.fillStyle = '#B98C34'
    p.beginPath(); p.moveTo(1, 6.4); p.quadraticCurveTo(1.2, 3.4, 2.1, 3); p.lineTo(3.3, 3); p.quadraticCurveTo(4.2, 3.4, 4.4, 6.4); p.closePath(); p.fill()
    p.fillStyle = 'rgba(20, 16, 12, 0.6)'
    for (let y = 1.6; y < 3; y += 0.7) p.fillRect(0.3, y, 4.8, 0.3)
  })
  A.sideWin(t1, (ty0 + ty1) / 2, 35, 6, 7, { kind: 'lancet' })
  A.spire(t0, t1, ty0, ty1, TH, 21, A.SLATE, 1.4)
  cross((t0 + t1) / 2, (ty0 + ty1) / 2, TH + 21, 6.5)
  // headstones in the yard
  for (const [gx, gy, gh] of [[21, -6, 4.6], [26, -9, 3.8], [15.5, -9.5, 4.2]] as [number, number, number][]) {
    A.groundPatch(gx + 1.6, gy, 3, 0.9, 'rgba(20, 24, 16, 0.24)')
    A.box(gx - 1.3, gx + 1.3, gy, gy + 0.8, 0, gh, '#A9A396')
    const p = A.pen()
    p.fillStyle = '#A9A396'
    p.beginPath(); p.arc(A.px(gx, gy), A.py(gy, gh), 1.3, Math.PI, 0); p.fill()
  }
  relicPips(9, -3.5, relics)
}

export function drawMinistry(ctx: Ctx, e: Ent, t: number, relics = 0): void {
  start(ctx, e)
  const c = team(e)
  const W = 50, D = 36, H = 22, rise = 15
  const x0 = -W / 2, x1 = W / 2
  if (still()) {
    // a grander house of record: a long ashlar range under a hipped slate roof,
    // with a domed lantern riding the ridge
    A.sideWall(x1, 0, D, 0, H, A.ASHLAR, { eave: 4 })
    for (const wy of [10, 26]) A.sideWin(x1, wy, 17.6, 5, 11, { kind: 'leaded' })
    A.frontWall(x0, x1, 0, 0, H, A.ASHLAR, { eave: 4, quoins: true })
    for (const wx of [-19.5, -11.5, 11.5, 19.5]) A.win(wx, 0, 17.6, 4.2, 11, { kind: 'leaded' })
    A.door(0, 0, 0, 12, 17, { arch: 1, double: true })
    // a moulded course along the wall head
    A.box(x0 - 0.6, x1 + 0.6, -0.6, 0, H - 1.2, H, '#D9D2C2', false)
    A.roof(x0, x1, 0, D, H, rise, A.SLATE, { eave: 2, verge: 2, hipL: D * 0.42, hipR: D * 0.42 })
    // the lantern
    const lz = H + rise - 2
    A.block(-5, 5, D / 2 - 4, D / 2 + 4, lz, lz + 9, A.ASHLAR)
    for (const wx of [-2.5, 2.5]) A.win(wx, D / 2 - 4, lz + 7.6, 2.2, 5.2, { kind: 'lancet' })
    A.sideWin(5, D / 2, lz + 7.6, 3.4, 5.2, { kind: 'lancet' })
    A.box(-6, 6, D / 2 - 5, D / 2 + 5, lz + 9, lz + 10.2, '#D9D2C2')
    // and its dome, in weathered copper
    const p = A.pen(), dx = A.px(0.6, D / 2), dy = A.py(D / 2, lz + 10.2)
    const g = p.createLinearGradient(dx - 7.5, 0, dx + 7.5, 0)
    g.addColorStop(0, '#6E968A'); g.addColorStop(0.3, '#8DB3A4'); g.addColorStop(0.62, '#5B8074'); g.addColorStop(1, '#35544C')
    p.fillStyle = g
    p.beginPath(); p.ellipse(dx, dy, 7.5, 7.6, 0, Math.PI, 0); p.fill()
    p.strokeStyle = 'rgba(30, 52, 46, 0.45)'; p.lineWidth = 0.4
    p.beginPath()
    for (const k of [-0.6, -0.2, 0.25, 0.65]) { p.moveTo(dx + k * 7.5, dy); p.quadraticCurveTo(dx + k * 5.4, dy - 6, dx, dy - 7.6) }
    p.stroke()
    p.fillStyle = '#D9B24C'
    p.beginPath(); p.arc(dx, dy - 8.6, 1.5, 0, Math.PI * 2); p.fill()
    p.fillRect(dx - 0.35, dy - 12, 0.7, 3)
    relicPips(0, -4, relics)
  }
  if (moving()) {
    // long banners either side of the door, stirring
    const wave = Math.sin(t * 2.6 + e.seed) * 0.9
    for (const ox of [-9.6, 9.6]) {
      const bx = A.px(ox, 0), by = A.py(0, 20)
      ctx.fillStyle = 'rgba(14, 12, 24, 0.3)'
      ctx.beginPath(); ctx.moveTo(bx - 1.6, by + 0.6); ctx.lineTo(bx + 3.4, by + 0.6); ctx.lineTo(bx + 3.4 + wave, by + 13); ctx.lineTo(bx + 0.9 + wave, by + 15.6); ctx.lineTo(bx - 1.6 + wave, by + 13); ctx.closePath(); ctx.fill()
      ctx.fillStyle = c.main
      ctx.beginPath(); ctx.moveTo(bx - 2.5, by); ctx.lineTo(bx + 2.5, by); ctx.lineTo(bx + 2.5 + wave, by + 12.4); ctx.lineTo(bx + wave * 1.1, by + 15); ctx.lineTo(bx - 2.5 + wave, by + 12.4); ctx.closePath(); ctx.fill()
      ctx.fillStyle = c.dark
      ctx.beginPath(); ctx.moveTo(bx + 0.8, by); ctx.lineTo(bx + 2.5, by); ctx.lineTo(bx + 2.5 + wave, by + 12.4); ctx.lineTo(bx + 0.8 + wave, by + 14.2); ctx.closePath(); ctx.fill()
      ctx.fillStyle = '#D9B24C'
      ctx.fillRect(bx - 3.2, by - 0.7, 6.4, 0.9)
    }
  }
}

// ---------------------------------------------------------------- landmarks

export function drawAbbeyMill(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const u = A.unit()
  const x0 = -27, x1 = 11, D = 22, H = 19, rise = 13.5
  const hubX = 20.5, hubZ = 9.4, wr = 9
  if (still()) {
    // an abbey range, the mill leat running past its gable end
    A.sideWall(x1, 0, D, 0, H, A.RUBBLE, { eave: 3, gable: rise })
    A.sideWin(x1, D / 2, H + 3, 5, 7, { kind: 'leaded' })
    A.frontWall(x0, x1, 0, 0, H, A.RUBBLE, { eave: 3, quoins: true })
    for (const wx of [-21, -13, 5]) A.win(wx, 0, 15, 3.4, 8.6, { kind: 'leaded' })
    A.door(-4, 0, 0, 7.6, 11, { arch: 1 })
    for (const bx of [-17, 0.6]) buttress(bx, 0, 14, A.RUBBLE)
    A.roof(x0, x1, 0, D, H, rise, A.SLATE, { eave: 1.8, verge: 1.5 })
    // a little bellcote astride the ridge
    const bz = H + rise - 1.5
    A.block(-10, -5, D / 2 - 1.6, D / 2 + 1.6, bz, bz + 6, A.RUBBLE)
    A.win(-7.5, D / 2 - 1.6, bz + 5.2, 2.4, 4, { kind: 'lancet' })
    A.roofBack(-10, -5, D / 2 - 1.6, D / 2 + 1.6, bz + 6, 3.2, A.SLATE, { eave: 0.8, verge: 0.6 })
    cross(-7.5, D / 2 - 2.2, bz + 9.2, 3.4)
    // the wheel-house: a low stone lean-to that carries the axle
    A.block(x1, x1 + 6, 1, 12, 0, 12.5, A.RUBBLE, { eave: 2 })
    A.quad([[x1, 1, 12.5], [x1 + 6, 1, 12.5], [x1 + 6, 12, 14.5], [x1, 12, 16]], '#55626A')
    // the leat: a stone-lined channel, the water sliding under the wheel
    A.quad([[x1 + 6.5, -9, 0], [x1 + 19, -9, 0], [x1 + 19, 16, 0], [x1 + 6.5, 16, 0]], '#8F897C')
    A.quad([[x1 + 8, -9, 0], [x1 + 17.5, -9, 0], [x1 + 17.5, 16, 0], [x1 + 8, 16, 0]], '#4F86A6')
    A.quad([[x1 + 8, -9, 0], [x1 + 11, -9, 0], [x1 + 11, 16, 0], [x1 + 8, 16, 0]], 'rgba(20, 40, 60, 0.3)')
    void u
  }
  if (moving()) {
    // the wheel: undershot, turning steadily; buckets round the rim
    const hx = A.px(hubX, 0.5), hy = A.py(0.5, hubZ)
    // glints sliding down the leat
    for (let i = 0; i < 4; i++) {
      const k = (t * 0.5 + i / 4) % 1
      ctx.fillStyle = `rgba(232, 244, 250, ${(Math.sin(k * Math.PI) * 0.6).toFixed(3)})`
      ctx.fillRect(A.px(x1 + 11 + (i % 2) * 3.4, 14 - k * 22), A.py(14 - k * 22, 0), 2.2, 0.7)
    }
    ctx.save()
    ctx.translate(hx, hy)
    ctx.rotate(t * 0.6)
    ctx.strokeStyle = '#4A3826'
    ctx.lineWidth = 1.7
    ctx.beginPath(); ctx.arc(0, 0, wr, 0, Math.PI * 2); ctx.stroke()
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.arc(0, 0, wr - 2.6, 0, Math.PI * 2); ctx.stroke()
    for (let i = 0; i < 8; i++) {
      ctx.rotate(Math.PI / 4)
      ctx.strokeStyle = '#5E4830'
      ctx.lineWidth = 1.2
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -wr); ctx.stroke()
      ctx.fillStyle = '#7C6040'
      ctx.fillRect(-2.6, -wr - 1.4, 5.2, 2.4)
      ctx.fillStyle = 'rgba(255, 236, 200, 0.25)'
      ctx.fillRect(-2.6, -wr - 1.4, 5.2, 0.6)
    }
    ctx.restore()
    ctx.fillStyle = '#2E2418'
    ctx.beginPath(); ctx.arc(hx, hy, 1.9, 0, Math.PI * 2); ctx.fill()
    // white water where the paddles bite
    for (let i = 0; i < 3; i++) {
      const k = (t * 1.3 + i / 3) % 1
      ctx.fillStyle = `rgba(240, 248, 252, ${((1 - k) * 0.6).toFixed(3)})`
      ctx.beginPath(); ctx.ellipse(hx - 3 + i * 3 - k * 4, hy + wr + 0.6, 1.6 + k * 1.6, 0.7, 0, 0, Math.PI * 2); ctx.fill()
    }
  }
}

export function drawKingsBarracks(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const c = team(e)
  const W = 44, D = 36, H = 24
  const x0 = -W / 2, x1 = W / 2
  if (still()) {
    // the King's own hall: a stone range behind battlements, a drum tower at each shoulder
    A.drum(x1 + 1.5, D - 3, 7.4, 0, H + 11, A.RUBBLE, { eave: 3.6 })
    A.cone(x1 + 1.5, D - 3, 8.6, H + 11, 14, A.SLATE)
    A.sideWall(x1, 0, D, 0, H, A.RUBBLE, {})
    A.sideWin(x1, D / 2, 16, 3.4, 6.4, { kind: 'loop' })
    A.frontWall(x0, x1, 0, 0, H, A.RUBBLE, { quoins: true })
    A.roof(x0 + 2, x1 - 2, 2, D - 2, H + 1, 9, A.SLATE, { eave: 0, verge: 0, hipL: D * 0.4, hipR: D * 0.4 })
    A.crenelsSide(x1, 0, D, H, '#B5AE9E')
    A.crenels(x0, x1, 0, H, '#B5AE9E')
    A.door(0, 0, 0, 13, 18, { arch: 1, double: true })
    for (const wx of [-14.5, 14.5]) A.win(wx, 0, 17, 2.6, 7, { kind: 'cross' })
    // the royal colours over the gate, and the guard's shields beside it
    A.hanging(0, 0, 23, 6.4, 3.6, c.main, c.dark)
    shield(-9.6, 0, 9.5, 2.8, c)
    shield(9.6, 0, 9.5, 2.8, c)
    A.drum(x1 + 1.5, 3, 7.4, 0, H + 11, A.RUBBLE, { eave: 3.6 })
    A.drumWin(x1 + 1.5, 3, 7.4 * 0.5, 22, 2.2, 6, { kind: 'loop' })
    A.cone(x1 + 1.5, 3, 8.6, H + 11, 14, A.SLATE)
    A.drum(x0 - 1.5, 3, 7.4, 0, H + 11, A.RUBBLE, { eave: 3.6 })
    A.drumWin(x0 - 1.5, 3, 7.4 * 0.5, 22, 2.2, 6, { kind: 'loop' })
    A.cone(x0 - 1.5, 3, 8.6, H + 11, 14, A.SLATE)
    spearRack(x0 + 8, -1.4, 3, 14)
  }
  if (moving()) flag(ctx, e, x0 - 1.5, 3, H + 25, 13, t, bannerTint(e))
}

export function drawGuildhall(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const c = team(e)
  const W = 40, D = 32, H1 = 13, H2 = 13, rise = 16, j = 2.6
  const x0 = -W / 2, x1 = W / 2
  const cx = x1 - 8, cy = D / 2
  if (still()) {
    // a wealthy merchants' hall: a jettied upper floor oversailing a stone
    // ground storey, the way a guildhall shows off its money
    A.sideWall(x1, 0, D, 0, H1, A.RUBBLE, { jetty: 3 })
    A.frontWall(x0, x1, 0, 0, H1, A.RUBBLE, { jetty: 3.4, quoins: true })
    A.door(0, 0, 0, 10, 12, { arch: 0.8, double: true })
    for (const wx of [-13, 13]) A.win(wx, 0, 9.6, 5, 5.6, { kind: 'leaded' })
    // the joist ends carrying the jetty
    for (let x = x0 - j + 1; x < x1 + j; x += 4.2) A.box(x, x + 1.3, -j, 0, H1 - 1.5, H1, '#5B452E', false)
    A.sideWall(x1 + j, -j, D + j, H1, H1 + H2, A.PLASTER_WHITE, { eave: 4, gable: rise, frame: { posts: 5, rails: [0.5], brace: 'none' } })
    A.sideWin(x1 + j, D / 2, H1 + H2 + rise * 0.5, 5, 5.4, { kind: 'leaded' })
    A.frontWall(x0 - j, x1 + j, -j, H1, H1 + H2, A.PLASTER_WHITE, { eave: 4, frame: { posts: 9, rails: [0.3], brace: 'none' } })
    for (const wx of [-17, -7, 7, 17]) A.win(wx, -j, H1 + 9.4, 4.6, 5.6, { kind: 'leaded' })
    A.hanging(0, -j, H1 + 9.6, 5.6, 6.6, c.main, c.dark)
    A.roof(x0 - j, x1 + j, -j, D + j, H1 + H2, rise, A.TILE, { eave: 2.4, verge: 2, fascia: [c.main, c.dark] })
    A.chimney(cx, cy, H1 + H2 + rise, rise / ((D + 2 * j) / 2), 5, 5, 9, A.BRICK)
    // the guild's scales, hung out on an iron bracket
    const p = A.pen(), sx = A.px(x1 + j - 3, -j - 4), sy = A.py(-j - 4, H1 + 6)
    p.strokeStyle = '#2C2622'; p.lineWidth = 0.8
    p.beginPath(); p.moveTo(A.px(x1 + j - 3, -j), A.py(-j, H1 + 9)); p.lineTo(sx, sy - 3); p.lineTo(sx, sy - 1); p.stroke()
    p.strokeStyle = '#C89A3A'; p.lineWidth = 0.9
    p.beginPath(); p.moveTo(sx - 4, sy); p.lineTo(sx + 4, sy); p.moveTo(sx, sy - 1.6); p.lineTo(sx, sy + 0.4)
    p.moveTo(sx - 4, sy); p.lineTo(sx - 4, sy + 3); p.moveTo(sx + 4, sy); p.lineTo(sx + 4, sy + 3); p.stroke()
    p.fillStyle = '#C89A3A'
    p.beginPath(); p.ellipse(sx - 4, sy + 3.4, 2.2, 0.9, 0, 0, Math.PI * 2); p.fill()
    p.beginPath(); p.ellipse(sx + 4, sy + 3.4, 2.2, 0.9, 0, 0, Math.PI * 2); p.fill()
    A.crate(x0 + 4, -5, 5, 4.4); A.barrel(x0 + 10.5, -4.4); A.sack(x0 - 1, -3.4, 2.8)
  }
  if (moving()) smoke(ctx, A.px(cx, cy), A.py(cy, H1 + H2 + rise + 11.5), t, e.seed, 1.1)
}

export function drawWhiteKeep(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const c = team(e)
  const W = 38, D = 32, H = 46, tw = 8, th = 9
  const x0 = -W / 2, x1 = W / 2
  const turret = (X: number, Y: number): void => {
    A.block(X - tw / 2, X + tw / 2, Y - tw / 2, Y + tw / 2, 0, H + th, A.ASHLAR)
    A.topFace(X - tw / 2, X + tw / 2, Y - tw / 2, Y + tw / 2, H + th, A.LEAD)
    A.crenelsSide(X + tw / 2, Y - tw / 2, Y + tw / 2, H + th, '#D2CBBB', 2)
    A.crenels(X - tw / 2, X + tw / 2, Y - tw / 2, H + th, '#D2CBBB', 2)
  }
  if (still()) {
    // a great square keep in pale ashlar: all mass and battlement, a turret at
    // every corner and the door up a flight of steps in a forebuilding
    turret(x1 - 2, D - 2)
    A.sideWall(x1, 0, D, 0, H, A.ASHLAR, {})
    for (const [wy, wz] of [[10, 22], [22, 22], [10, 37], [22, 37]]) A.sideWin(x1, wy, wz, 3.6, 7, { kind: 'lancet' })
    A.frontWall(x0, x1, 0, 0, H, A.ASHLAR, {})
    // flat pilaster strips up the face, the way Norman keeps are braced
    for (const bx of [-7.5, 7.5]) {
      A.box(bx - 1.6, bx + 1.6, -0.9, 0, 0, H, '#CFC8B8', false)
    }
    for (const [wx, wz] of [[-13.4, 24], [0, 24], [13.4, 24], [-13.4, 38], [0, 38], [13.4, 38]]) A.win(wx, 0, wz, 3, 7.4, { kind: 'lancet' })
    // a plinth batter at the foot, and a string course under the parapet
    A.box(x0 - 0.9, x1 + 0.9, -0.9, 0, 0, 3.4, '#BDB6A6', false)
    A.box(x0 - 0.6, x1 + 0.6, -0.6, 0, H - 1.4, H, '#DAD3C3', false)
    A.topFace(x0, x1, 0, D, H, A.LEAD)
    A.crenelsSide(x1, 0, D, H, '#D2CBBB')
    A.crenels(x0, x1, 0, H, '#D2CBBB')
    turret(x1 - 2, 2)
    turret(x0 + 2, 2)
    // the forebuilding and its stair
    A.block(-8, 6, -8, 0, 0, 17, A.ASHLAR)
    A.topFace(-8, 6, -8, 0, 17, A.LEAD)
    A.crenels(-8, 6, -8, 17, '#D2CBBB', 3)
    A.door(-1, -8, 3.6, 7.6, 11, { arch: 1, double: true })
    for (let i = 0; i < 4; i++) A.box(-6.4, 4.4, -8 - (4 - i) * 1.5, -8, 0, 0.9 * (i + 1), '#C2BBAB')
    A.hanging(-1, -8, 16.4, 5, 3, c.main, c.dark)
  }
  if (moving()) flag(ctx, e, x0 + 2, 2, H + th + 2.2, 15, t, undefined, 16)
}

export function drawChamberOfCommerce(ctx: Ctx, e: Ent, t: number): void {
  void t
  start(ctx, e)
  if (layer === 'moving') return
  const c = team(e)
  const W = 44, D = 34, H = 20, rise = 18
  const x0 = -W / 2, x1 = W / 2
  // a fine merchants' hall under a steep blue slate roof, its market stall out front
  A.sideWall(x1, 0, D, 0, H, A.PLASTER_WHITE, { eave: 4, plinth: 3.4, frame: { posts: 3, rails: [0.5], brace: 'none' } })
  A.sideWin(x1, D / 2, 14.4, 6, 6, { kind: 'leaded' })
  A.frontWall(x0, x1, 0, 0, H, A.PLASTER_WHITE, { eave: 4, plinth: 3.4, frame: { posts: 5, rails: [0.36], brace: 'x' } })
  A.door(12, 0, 0, 8.6, 13, { arch: 0.6, color: c.dark })
  A.win(-13.6, 0, 14, 5, 5.6, { kind: 'leaded' }); A.win(-2, 0, 14, 5, 5.6, { kind: 'leaded' })
  A.roof(x0, x1, 0, D, H, rise, A.SLATE_BLUE, { eave: 2.4, verge: 2.2, hipL: D * 0.34, hipR: D * 0.34, fascia: [c.main, c.dark] })
  // dormers breaking the slope, the way a French roof does
  const p = A.pen()
  // the stall: a striped awning on two poles, goods laid out under it
  A.crate(-18, -4.4, 5, 4.2); A.crate(-12.2, -3.6, 4.4, 5.4); A.barrel(-5.6, -4.2, 2.4, 5); A.sack(-1.4, -3.2, 2.6)
  const ay = -9.5, az = 9.5, bz = 13.6
  A.timber([-21, ay, 0], [-21, ay, az], 0.9); A.timber([1.5, ay, 0], [1.5, ay, az], 0.9)
  for (let i = 0; i < 6; i++) {
    const a = -21.6 + i * 3.95, b = a + 3.95
    A.quad([[a, ay, az], [b, ay, az], [b, 0, bz], [a, 0, bz]], i % 2 ? '#EDE3CE' : '#BE4338')
    A.quad([[a, ay, az], [b, ay, az], [b - 0.1, ay, az - 1.8], [a + (b - a) / 2, ay, az - 2.6], [a + 0.1, ay, az - 1.8]], i % 2 ? '#CFC5B0' : '#9C342C')
  }
  A.quad([[-21.6, ay, az], [2.1, ay, az], [2.1, 0, bz], [-21.6, 0, bz]], 'rgba(255, 244, 214, 0.12)')
  // the hanging coin sign
  const sx = A.px(x1 - 2, -4), sy = A.py(-4, 15)
  p.strokeStyle = '#2C2622'; p.lineWidth = 0.8
  p.beginPath(); p.moveTo(A.px(x1 - 2, 0), A.py(0, 18)); p.lineTo(sx, sy - 4.6); p.lineTo(sx, sy - 3); p.stroke()
  p.fillStyle = '#8E6A1E'
  p.beginPath(); p.arc(sx + 0.5, sy + 0.4, 3.4, 0, Math.PI * 2); p.fill()
  p.fillStyle = '#D9A93E'
  p.beginPath(); p.arc(sx, sy, 3.4, 0, Math.PI * 2); p.fill()
  p.fillStyle = '#F2D27A'
  p.beginPath(); p.arc(sx - 0.9, sy - 0.9, 1.5, 0, Math.PI * 2); p.fill()
  fleur(p, A.px(0, D / 2), A.py(D / 2, H + rise + 5), 5.5)
}

export function drawCavalrySchool(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const c = team(e)
  const W = 46, D = 36, H = 19, rise = 16
  const x0 = -W / 2 - 3, x1 = W / 2 - 3
  if (still()) {
    // a long riding hall, its paddock railed off to one side
    A.sideWall(x1, 0, D, 0, H, A.PLASTER_WHITE, { eave: 4, plinth: 3.4, gable: rise, frame: { posts: 3, rails: [0.5], brace: 'none' } })
    A.sideWin(x1, D / 2, H + rise * 0.5, 5, 5, { kind: 'hole', wood: true })
    A.frontWall(x0, x1, 0, 0, H, A.PLASTER_WHITE, { eave: 4, plinth: 3.4, frame: { posts: 5, rails: [0.3], brace: 'k' } })
    // the tall doors a horse and rider clear without stooping
    A.door(x0 + 15, 0, 0, 13, 16.6, { arch: 0.7, double: true })
    stableDoor(x0 + 35.5, 0, 8.6, 11.4, true, '#6E5438')
    A.hanging(x0 + 26.6, 0, 15, 4.6, 6.6, c.main, c.dark)
    A.roof(x0, x1, 0, D, H, rise, A.SLATE_BLUE, { eave: 2.6, verge: 2.2, fascia: [c.main, c.dark] })
    // a carved horse's head over the great door
    const p = A.pen(), hx = A.px(x0 + 15, -1), hy = A.py(-1, H - 0.5)
    p.fillStyle = '#3E2C1C'
    p.beginPath(); p.ellipse(hx, hy, 4.4, 2.6, 0, 0, Math.PI * 2); p.fill()
    p.fillStyle = '#D9B24C'
    p.beginPath(); p.moveTo(hx - 2, hy + 1.5); p.quadraticCurveTo(hx - 2.4, hy - 1.6, hx - 0.4, hy - 1.9); p.quadraticCurveTo(hx + 1.8, hy - 1.5, hx + 2.8, hy + 0.5)
    p.quadraticCurveTo(hx + 2.2, hy + 1.3, hx + 1.2, hy + 0.5); p.quadraticCurveTo(hx + 0.4, hy + 0.6, hx + 0.2, hy + 1.5); p.closePath(); p.fill()
    // paddock rails, and a practice jump inside them
    A.fence(x1 + 16, -4, x1 + 16, 18)
    A.fence(x1 + 1.5, -4, x1 + 16, -4)
    A.timber([x1 + 5, 5, 0], [x1 + 5, 5, 4.6], 0.9); A.timber([x1 + 12, 5, 0], [x1 + 12, 5, 4.6], 0.9)
    A.timber([x1 + 5, 5, 3.8], [x1 + 12, 5, 3.8], 0.9, '#C9C2B2')
    A.haystack(x0 + 3, -5, 4)
    fleur(p, A.px(x0 + 6, D / 2), A.py(D / 2, H + rise + 5), 5.5)
  }
  if (moving()) horseHead(ctx, x0 + 35.5, 0, 9.4, Math.sin(t * 1.5 + e.seed) * 0.8, '#3E2C1C')
}

export function drawRoyalVineyard(ctx: Ctx, e: Ent, t: number): void {
  void t
  start(ctx, e)
  if (layer === 'moving') return
  const c = team(e)
  const W = 36, D = 30, H = 20, rise = 13
  const x0 = -W / 2 - 6, x1 = W / 2 - 6
  // a stone villa above its trellis rows
  A.sideWall(x1, 0, D, 0, H, A.RUBBLE, { eave: 4 })
  A.sideWin(x1, D / 2, 15, 5, 7, { kind: 'leaded' })
  A.frontWall(x0, x1, 0, 0, H, A.RUBBLE, { eave: 4, quoins: true })
  for (const wx of [x0 + 7.5, x0 + 28.5]) A.win(wx, 0, 15, 4, 7.6, { kind: 'leaded', color: c.main })
  A.door(x0 + 18, 0, 0, 8.6, 13, { arch: 1, color: c.dark })
  A.roof(x0, x1, 0, D, H, rise, A.TILE, { eave: 2.6, verge: 2.4, hipL: D * 0.42, hipR: D * 0.42, fascia: [c.main, c.dark] })
  // barrels waiting by the door, one on its side
  A.barrel(x0 + 3, -4, 2.8, 5.6); A.barrel(x0 + 9.4, -3.4, 2.4, 5)
  // the vines: rows on stakes marching off beside the house, heavy with fruit
  const p = A.pen()
  for (let row = 0; row < 3; row++) {
    const rx = x1 + 6 + row * 7
    for (let k = 3; k >= 0; k--) {
      const ry = -6 + k * 7
      A.line([rx, ry, 0], [rx, ry, 6.4], '#5E4830', 0.9)
      const vx = A.px(rx, ry), vy = A.py(ry, 5)
      for (const [ox, oy, r, col] of [[-1.8, 0.6, 2.4, '#3E5E30'], [1.6, 0, 2.6, '#4E7238'], [0, -1.8, 2.3, '#5F8644'], [-0.6, 1.8, 1.9, '#4E7238']] as [number, number, number, string][]) {
        p.fillStyle = col
        p.beginPath(); p.arc(vx + ox, vy + oy, r, 0, Math.PI * 2); p.fill()
      }
      p.fillStyle = '#5A3566'
      for (const [ox, oy] of [[-0.8, 2.6], [0.4, 3.2], [-0.2, 3.9], [1.6, 2.4]]) { p.beginPath(); p.arc(vx + ox, vy + oy, 0.85, 0, Math.PI * 2); p.fill() }
      p.fillStyle = '#8A5E96'
      p.beginPath(); p.arc(vx - 1, vy + 2.4, 0.4, 0, Math.PI * 2); p.fill()
    }
    A.line([rx, -6, 5.6], [rx, 15, 5.6], '#6E5638', 0.5)
  }
  fleur(p, A.px(x0 + W / 2, D / 2), A.py(D / 2, H + rise + 4), 5)
}

export function drawRedPalace(ctx: Ctx, e: Ent, t: number): void {
  start(ctx, e)
  const W = 32, D = 28, H = 50, o = 2.4
  const x0 = -W / 2, x1 = W / 2
  if (still()) {
    // a tall brick donjon — the one red thing in a meadow of stone and thatch
    A.sideWall(x1, 0, D, 0, H, A.BRICK, { eave: 3.4 })
    for (const wz of [24, 40]) A.sideWin(x1, D / 2, wz, 4.4, 8, { kind: 'cross' })
    A.frontWall(x0, x1, 0, 0, H, A.BRICK, { eave: 3.4, quoins: true })
    // bands of pale stone tying the brick together
    for (const z of [15, 31]) A.box(x0 - 0.4, x1 + 0.4, -0.4, 0, z, z + 1.2, '#CFC8B8', false)
    for (const [wx, wz] of [[-8.4, 26], [8.4, 26], [-8.4, 42], [8.4, 42]]) A.win(wx, 0, wz, 3, 8, { kind: 'cross' })
    A.door(0, 0, 0, 9, 13.4, { arch: 1, double: true })
    // the machicolated head: a parapet thrown out on stone corbels
    for (let i = 0; i < 8; i++) A.box(x0 - o + 0.8 + i * 4.5, x0 - o + 2.6 + i * 4.5, -o, 0, H - 3, H, '#BDB6A6', false)
    A.block(x0 - o, x1 + o, -o, D + o, H, H + 4, A.BRICK)
    A.crenelsSide(x1 + o, -o, D + o, H + 4, '#A85B45')
    A.crenels(x0 - o, x1 + o, -o, H + 4, '#A85B45')
    // and inside it, a steep slate cap
    A.spire(x0 + 2, x1 - 2, 2, D - 2, H + 5, 26, A.SLATE_BLUE, 0.4)
  }
  if (moving()) {
    // the fleur banner snapping from the peak
    const px = A.px(0, D / 2), py = A.py(D / 2, H + 31)
    ctx.strokeStyle = '#3E2E1E'; ctx.lineWidth = 0.9
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py - 9); ctx.stroke()
    const w1 = Math.sin(t * 3 + e.seed) * 0.8, w2 = Math.sin(t * 3 + e.seed - 1.3) * 1.2
    ctx.fillStyle = '#2F4A8B'
    ctx.beginPath()
    ctx.moveTo(px, py - 9)
    ctx.bezierCurveTo(px + 3.4, py - 9.8 + w1, px + 6.6, py - 8.4 + w2, px + 9.6, py - 8.6 + w2)
    ctx.lineTo(px + 9.6, py - 3.4 + w2)
    ctx.bezierCurveTo(px + 6.6, py - 3 + w2, px + 3.4, py - 4.2 + w1, px, py - 3.6)
    ctx.closePath(); ctx.fill()
    fleur(ctx, px + 4.8, py - 6 + (w1 + w2) / 2, 2.4)
  }
}

// ---------------------------------------------------------------- palisade
// Walls and gates are stood on the ground one stake at a time rather than
// built from faces: a run of them can point any way across the map.

/** One stake of a palisade: a peeled log, lit from the west, its head hewn to a point. */
function stake(ctx: Ctx, x: number, y: number, w: number, h: number, shade: number, tip: number): void {
  const l = x - w / 2, top = y - h
  const g = ctx.createLinearGradient(l, 0, l + w, 0)
  g.addColorStop(0, A.tone('#B4946A', shade))
  g.addColorStop(0.38, A.tone('#93744F', shade))
  g.addColorStop(1, A.tone('#5C4530', shade))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.moveTo(l, top)
  ctx.lineTo(l, y - 0.6)
  ctx.quadraticCurveTo(x, y + 1.4, l + w, y - 0.6)
  ctx.lineTo(l + w, top)
  ctx.closePath(); ctx.fill()
  // the grain, and the damp at its foot
  ctx.strokeStyle = 'rgba(48, 34, 20, 0.34)'; ctx.lineWidth = 0.4
  ctx.beginPath()
  ctx.moveTo(l + w * 0.36, top + 1.2); ctx.lineTo(l + w * 0.4, y - 3)
  ctx.moveTo(l + w * 0.7, top + 3.4); ctx.lineTo(l + w * 0.68, y - 1.4)
  ctx.stroke()
  ctx.fillStyle = 'rgba(36, 30, 18, 0.3)'
  ctx.beginPath(); ctx.moveTo(l, y - 3.2); ctx.lineTo(l + w, y - 3.2); ctx.lineTo(l + w, y - 0.6); ctx.quadraticCurveTo(x, y + 1.4, l, y - 0.6); ctx.closePath(); ctx.fill()
  // the point: two axe-cut faces, the western one catching the light
  const px = x + tip, py = top - w * 0.95
  ctx.fillStyle = A.tone('#D8BC8E', shade)
  ctx.beginPath(); ctx.moveTo(l, top + 0.2); ctx.lineTo(px, py); ctx.lineTo(x + tip * 0.4, top + 0.2); ctx.closePath(); ctx.fill()
  ctx.fillStyle = A.tone('#93744F', shade)
  ctx.beginPath(); ctx.moveTo(x + tip * 0.4, top + 0.2); ctx.lineTo(px, py); ctx.lineTo(l + w, top + 0.2); ctx.closePath(); ctx.fill()
}

/** A lashing of rope round a run of stakes, from (x0, y0) to (x1, y1). */
function lashing(ctx: Ctx, x0: number, y0: number, x1: number, y1: number): void {
  ctx.lineCap = 'butt'
  ctx.strokeStyle = 'rgba(40, 28, 16, 0.5)'; ctx.lineWidth = 1.9
  ctx.beginPath(); ctx.moveTo(x0, y0 + 0.5); ctx.lineTo(x1, y1 + 0.5); ctx.stroke()
  ctx.strokeStyle = '#C9B588'; ctx.lineWidth = 1.2
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke()
  ctx.strokeStyle = 'rgba(96, 76, 44, 0.7)'; ctx.lineWidth = 0.3 // the lay of the rope
  ctx.beginPath()
  for (let i = 0.12; i < 1; i += 0.14) {
    const x = x0 + (x1 - x0) * i, y = y0 + (y1 - y0) * i
    ctx.moveTo(x - 0.5, y + 0.6); ctx.lineTo(x + 0.5, y - 0.6)
  }
  ctx.stroke()
}

export function drawWall(ctx: Ctx, e: Ent): void {
  const x = e.x, y = e.y + 6, s = e.seed
  // three stakes to a length of wall, no two cut alike
  const hs = [17.5 + (s % 4), 20 + ((s >> 1) % 3) * 1.2, 18 + ((s + 1) % 4) * 0.9]
  const order = s % 2 ? [0, 2, 1] : [2, 0, 1] // the middle one stands proud of its neighbours
  for (const i of order) {
    stake(ctx, x - 5.4 + i * 5.4, y - (i === 1 ? 0 : 0.8), 5.9, hs[i], i === 1 ? 0 : -0.07 + ((s + i) % 3) * 0.03, ((s + i * 2) % 3 - 1) * 0.7)
  }
  lashing(ctx, x - 8.4, y - 12.6 + (s % 3) * 0.4, x + 8.4, y - 13.4 + ((s + 1) % 3) * 0.5)
  lashing(ctx, x - 8.4, y - 5.2, x + 8.4, y - 5.6 + (s % 2) * 0.5)
}

// A gate lies along its fence, but its posts still STAND UP: only the ground
// plan turns — each upright is drawn vertical at its own spot along the run,
// nearest last so it overlaps properly. The run is laid out on the tilted
// ground, so one that points away from the camera closes up, as it should.
export function drawGate(ctx: Ctx, e: Ent, t: number, open = false): void {
  void t
  if (layer === 'moving') return
  const a = e.angle ?? 0
  const ux = Math.cos(a), uy = Math.sin(a) * TILT
  const at = (u: number): [number, number] => [e.x + ux * u, e.y + 6 + uy * u]
  const c = team(e)
  const HT = 21 // how tall the doors stand
  const [ax, ay] = at(-13), [bx, by] = at(13)
  // a leaf of the door: planks hung between two points of the run
  const leaf = (u0: number, u1: number): void => {
    const [x0, y0] = at(u0), [x1, y1] = at(u1)
    const lit = 0.62 + 0.38 * Math.abs(ux)
    ctx.fillStyle = A.tone('#8C6C48', lit - 1)
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - HT); ctx.lineTo(x0, y0 - HT); ctx.closePath(); ctx.fill()
    const n = Math.max(1, Math.round(Math.abs(u1 - u0) / 2.6))
    ctx.strokeStyle = 'rgba(30, 20, 10, 0.42)'; ctx.lineWidth = 0.45
    ctx.beginPath()
    for (let i = 1; i < n; i++) {
      const k = i / n
      ctx.moveTo(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k); ctx.lineTo(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k - HT)
    }
    ctx.stroke()
    // iron straps, and the light along the top rail
    ctx.strokeStyle = '#2E2A28'; ctx.lineWidth = 1.5
    ctx.beginPath()
    for (const z of [4.6, HT - 4.6]) { ctx.moveTo(x0, y0 - z); ctx.lineTo(x1, y1 - z) }
    ctx.stroke()
    ctx.strokeStyle = 'rgba(255, 236, 200, 0.3)'; ctx.lineWidth = 0.6
    ctx.beginPath(); ctx.moveTo(x0, y0 - HT + 0.3); ctx.lineTo(x1, y1 - HT + 0.3); ctx.stroke()
  }
  // a gatepost: squared oak, capped, taller than any stake in the fence
  const post = (px: number, py: number, pennant: boolean): void => {
    const w = 8.4, h = 31
    const g = ctx.createLinearGradient(px - w / 2, 0, px + w / 2, 0)
    g.addColorStop(0, '#A5855C'); g.addColorStop(0.45, '#86683F'); g.addColorStop(0.46, '#6A5032'); g.addColorStop(1, '#4E3A24')
    ctx.fillStyle = g
    ctx.fillRect(px - w / 2, py - h, w, h + 0.6)
    ctx.fillStyle = 'rgba(36, 30, 18, 0.3)'
    ctx.fillRect(px - w / 2, py - 3.4, w, 4)
    ctx.fillStyle = '#3E2E1E' // iron-bound head, and a pyramid cap to shed the rain
    ctx.fillRect(px - w / 2 - 0.8, py - h - 0.4, w + 1.6, 2.6)
    ctx.fillStyle = '#B79568'
    ctx.beginPath(); ctx.moveTo(px - w / 2 - 0.8, py - h - 0.4); ctx.lineTo(px - 0.4, py - h - 6); ctx.lineTo(px - 0.3, py - h - 0.4); ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#74583A'
    ctx.beginPath(); ctx.moveTo(px - 0.3, py - h - 0.4); ctx.lineTo(px - 0.4, py - h - 6); ctx.lineTo(px + w / 2 + 0.8, py - h - 0.4); ctx.closePath(); ctx.fill()
    if (pennant) {
      ctx.strokeStyle = '#3E2E1E'; ctx.lineWidth = 1.3
      ctx.beginPath(); ctx.moveTo(px - 0.4, py - h - 5.4); ctx.lineTo(px - 0.4, py - h - 16); ctx.stroke()
      ctx.fillStyle = c.main
      ctx.beginPath(); ctx.moveTo(px - 0.4, py - h - 16); ctx.lineTo(px + 9.6, py - h - 13); ctx.lineTo(px - 0.4, py - h - 10); ctx.closePath(); ctx.fill()
      ctx.fillStyle = c.dark
      ctx.beginPath(); ctx.moveTo(px - 0.4, py - h - 13); ctx.lineTo(px + 9.6, py - h - 13); ctx.lineTo(px - 0.4, py - h - 10); ctx.closePath(); ctx.fill()
    }
  }
  const nearB = by >= ay
  const [fx, fy] = nearB ? [ax, ay] : [bx, by], [nx, ny] = nearB ? [bx, by] : [ax, ay]
  post(fx, fy, false)
  if (open) { leaf(-11.4, -7.6); leaf(7.6, 11.4) }
  else { leaf(-9.4, -0.3); leaf(0.3, 9.4) }
  // the lintel over the gateway, tying the two posts
  ctx.strokeStyle = '#4A3722'; ctx.lineWidth = 5.4; ctx.lineCap = 'butt'
  ctx.beginPath(); ctx.moveTo(ax, ay - 26); ctx.lineTo(bx, by - 26); ctx.stroke()
  ctx.strokeStyle = '#9A7C54'; ctx.lineWidth = 1.5
  ctx.beginPath(); ctx.moveTo(ax, ay - 28); ctx.lineTo(bx, by - 28); ctx.stroke()
  post(nx, ny, true)
}

// ---------------------------------------------------------------- building sites

// What a kind is being raised in: its walls come up in the same stuff they
// will stand in, so you can tell a keep from a cottage before either is done.
const RAISED_IN: Record<string, A.Mat> = {
  whitekeep: A.ASHLAR, ministry: A.ASHLAR, redpalace: A.BRICK,
  church: A.GREYSTONE, abbeymill: A.GREYSTONE, kingsbarracks: A.GREYSTONE, watchtower: A.RUBBLE, royalvineyard: A.RUBBLE,
  lumbercamp: A.PLANKS, miningcamp: A.PLANKS, siegeworkshop: A.PLANKS, stable: A.PLANKS, archeryrange: A.PLANKS, cavalryschool: A.PLANKS,
}

function progressRing(ctx: Ctx, x: number, y: number, r: number, p: number): void {
  ctx.lineCap = 'butt'
  ctx.strokeStyle = 'rgba(30, 26, 18, 0.34)'; ctx.lineWidth = r * 0.56
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke()
  ctx.strokeStyle = 'rgba(250, 244, 226, 0.5)'; ctx.lineWidth = r * 0.36
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke()
  ctx.strokeStyle = '#E9B44C'; ctx.lineWidth = r * 0.36
  ctx.beginPath(); ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.max(0, Math.min(1, p)) * Math.PI * 2); ctx.stroke()
}

/** How many steps a building goes up in. The still picture of a site only changes between them. */
export const SITE_STEPS = 8

export function drawSite(ctx: Ctx, e: Ent): void {
  const bd = BUILDINGS[e.kind]
  const p = Math.max(0, Math.min(1, e.progress ?? 0))
  const F = bd?.art ?? bd?.foot ?? e.r
  if (e.kind === 'farm') {
    // a field being broken: this one lies flat, in the ground's own space
    if (!still()) return
    const x = e.x, y = e.y, H = 30
    ctx.fillStyle = `rgba(150, 118, 86, ${(0.3 + p * 0.5).toFixed(2)})`
    ctx.beginPath(); ctx.rect(x - H, y - H, H * 2, H * 2); ctx.fill()
    ctx.strokeStyle = 'rgba(110, 82, 58, 0.7)'; ctx.lineWidth = 2.2
    ctx.beginPath()
    const rows = Math.round(1 + p * 4)
    for (let i = 0; i < rows; i++) { const ry = y - H + 9 + i * ((H * 2 - 16) / 4); ctx.moveTo(x - H + 5, ry); ctx.lineTo(x + H - 5, ry) }
    ctx.stroke()
    ctx.fillStyle = '#6B5238'
    for (const [cx, cy] of [[-H, -H], [H, -H], [-H, H], [H, H]]) ctx.fillRect(x + cx - 1.6, y + cy - 1.6, 3.2, 3.2)
    progressRing(ctx, x, y, 8, p)
    return
  }
  if (F < 20) {
    // a length of fence or a gateway: pegged out, the first stake going in
    const x = e.x, y = e.y + 6
    if (still()) {
      ctx.fillStyle = 'rgba(120, 100, 70, 0.4)'
      ctx.beginPath(); ctx.ellipse(x, y, F * 0.9 + 2, 2.6, 0, 0, Math.PI * 2); ctx.fill()
      stake(ctx, x - 3.4, y, 5.2, 4 + p * 13, -0.04, 0.4)
      if (p > 0.45) stake(ctx, x + 2.6, y, 5.2, 3 + (p - 0.45) * 26, 0, -0.5)
    }
    if (moving()) progressRing(ctx, x, y - 30, 4.6, p)
    return
  }
  start(ctx, e)
  const u = A.unit()
  const W = F * 0.9, D = F * 0.7, H = F * 0.4, rise = F * 0.3
  const x0 = -W / 2, x1 = W / 2
  if (still()) {
    const q = Math.floor(p * SITE_STEPS) / SITE_STEPS
    const mat = RAISED_IN[e.kind] ?? A.PLASTER
    const stone = mat === A.ASHLAR || mat === A.BRICK || mat === A.GREYSTONE || mat === A.RUBBLE
    // the footing trench filled with rubble, and the floor inside it beaten flat
    A.block(x0, x1, 0, D, 0, 1.6 * u, A.RUBBLE)
    A.quad([[x0 + 1.2 * u, 1.2 * u, 1.6 * u], [x1 - 1.2 * u, 1.2 * u, 1.6 * u], [x1 - 1.2 * u, D - 1.2 * u, 1.6 * u], [x0 + 1.2 * u, D - 1.2 * u, 1.6 * u]], '#8F7C5E')
    A.quad([[x0 + 1.2 * u, D * 0.55, 1.6 * u], [x1 - 1.2 * u, D * 0.55, 1.6 * u], [x1 - 1.2 * u, D - 1.2 * u, 1.6 * u], [x0 + 1.2 * u, D - 1.2 * u, 1.6 * u]], 'rgba(60, 48, 34, 0.22)')
    const up = H * Math.max(0, Math.min(1, (q - 0.125) / 0.5)) // how far the walls have come
    if (up > 2 * u) {
      // the far walls first, seen from inside, then the two that face us
      A.frontWall(x0, x1, D, 1.6 * u, up, A.INSIDE)
      A.sideWall(x0, 0, D, 1.6 * u, up, A.INSIDE)
      A.sideWall(x1, 0, D, 1.6 * u, up, mat)
      A.frontWall(x0, x1, 0, 1.6 * u, up, mat, stone ? {} : { frame: { posts: Math.max(2, Math.round(W / (11 * u))), rails: [], brace: 'none' } })
      // the doorway left in the wall
      A.onFront(-3.4 * u, 0, Math.min(up, 11 * u), () => {
        const g = A.pen()
        g.fillStyle = '#231A12'
        g.fillRect(0, 0, 6.8 * u, Math.min(up, 11 * u) - 1.6 * u)
      })
    }
    if (!stone && q >= 0.125) {
      // the frame goes up ahead of the walls: corner posts, then the plates that tie them
      for (const [X, Y] of [[x0, D], [x1, D], [x0, 0], [x1, 0]] as [number, number][]) A.timber([X, Y, 0], [X, Y, H], 1.5)
      if (q >= 0.25) {
        A.timber([x0, D, H], [x1, D, H], 1.3); A.timber([x0, 0, H], [x0, D, H], 1.3)
        A.timber([x1, 0, H], [x1, D, H], 1.3); A.timber([x0, 0, H], [x1, 0, H], 1.3)
      }
    }
    if (q >= 0.625) {
      // rafters, pair by pair from the back gable forward, and at last the ridge
      const n = Math.max(3, Math.round(W / (9 * u)))
      const pairs = Math.min(n + 1, Math.round(((q - 0.5) / 0.375) * (n + 1)))
      for (let i = 0; i < pairs; i++) {
        const X = x0 + (W * i) / n
        A.timber([X, D, H], [X, D / 2, H + rise], 1.1, A.TIMBER_DARK)
        A.timber([X, 0, H], [X, D / 2, H + rise], 1.1)
      }
      if (q >= 0.875) A.timber([x0, D / 2, H + rise], [x1, D / 2, H + rise], 1.3)
    }
    // scaffolding against the front: poles, a ledger, a board to stand on, a ladder
    if (q >= 0.25 && q < 1) {
      const sy = -3.4 * u, sh = Math.min(H * 0.95, up + 6 * u), deck = Math.max(4 * u, sh - 7 * u)
      for (const X of [x0 + 2 * u, 0, x1 - 2 * u]) A.line([X, sy, 0], [X, sy, sh], '#7A5E3E', 0.8 * u)
      A.line([x0 + 1 * u, sy, deck], [x1 - 1 * u, sy, deck], '#B79A76', 1.2 * u)
      A.line([x0 + 2 * u, sy, 0], [0, sy, deck], '#6A5236', 0.6 * u)
      const lx = x1 - 7 * u
      A.line([lx, sy - 3 * u, 0], [lx + 1.4 * u, sy, deck + 2 * u], '#8A6C49', 0.6 * u)
      A.line([lx + 3 * u, sy - 3 * u, 0], [lx + 4.4 * u, sy, deck + 2 * u], '#8A6C49', 0.6 * u)
      for (let k = 0.14; k < 1; k += 0.2) {
        A.line([lx + 1.4 * u * k, sy - 3 * u * (1 - k), (deck + 2 * u) * k], [lx + 3 * u + 1.4 * u * k, sy - 3 * u * (1 - k), (deck + 2 * u) * k], '#8A6C49', 0.45 * u)
      }
    }
    // what's waiting to go in: a stack of timber and a heap of stone or sacks
    A.woodpile(x0 - 3 * u, -4 * u, 4, 2)
    if (stone) { A.crate(x1 + 2 * u, -3.5 * u, 4.4, 3.4); A.sack(x1 - 4 * u, -5 * u, 2.6) } else { A.sack(x1 + 1 * u, -4 * u, 3); A.sack(x1 - 3.4 * u, -5 * u, 2.6) }
  }
  if (moving()) progressRing(ctx, A.px(0, D / 2), A.py(D / 2, H + rise + 12 * u), 6.4 * u, p)
}

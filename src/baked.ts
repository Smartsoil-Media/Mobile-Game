// What gets baked into the sprite atlas, and how each thing is recognised.
//
// A baked sprite is identified by a number packed from everything that changes
// how it LOOKS and nothing else: a swordsman's key holds his team, his kit, the
// way he faces and which frame of his stride he is on — not where he stands or
// who he is. Two hundred soldiers on a field share a few dozen pictures.
//
// Animation is quantised the same way. Every unit sprite moves on one clock per
// state (a stride, a work swing, a slow idle breath), so a frame is "how far
// round that clock", and the picture for it is painted with a stand-in entity
// frozen at exactly that point.
import { Ent, Game, CivId, Kind, TILT } from './data'
import { Sprite, sprite, stamp, repaint, atlasGeneration } from './atlas'
import {
  paintTree, CANOPIES, drawMine, drawQuarry, drawBush, drawCrag, drawWall,
  drawVillager, drawMonk, drawSwordsman, drawSpearman, drawArcher, drawScout, drawKnight,
  drawMangonel, drawTrebuchet, SUN_X, SUN_Y,
} from './sprites'

const TAU = Math.PI * 2

// One slot per kind in the top bits of the key; the rest is the kind's own.
const SLOT: Partial<Record<Kind | 'tree' | 'goldmine' | 'stonequarry' | 'berrybush' | 'crag', number>> = {
  tree: 1, goldmine: 2, stonequarry: 3, berrybush: 4, crag: 5, wall: 6,
  villager: 7, monk: 8, swordsman: 9, spearman: 10, archer: 11, scout: 12, knight: 13,
  mangonel: 14, trebuchet: 15,
}
const SHIFT = 1 << 20

// ---- units ----
// walk/work/idle: [radians per second, frames in the loop]
interface UnitSpec {
  walk: [number, number]
  work: [number, number] | null // null: standing still at work looks like idling
  idle: [number, number]
  lean: [number, number]        // factor and cap handed to lean(); [0, 0] for none
  tip?: boolean                 // tipped when it is put down rather than baked tipped (see below)
  tall: number                  // how high it stands, for the shadow it throws
  girth: number                 // and how wide
}
const FOOT = { walk: [9, 8], work: [5, 8], idle: [2, 4], lean: [0.2, 0.25] } as
  Pick<UnitSpec, 'walk' | 'work' | 'idle' | 'lean'>
const UNIT: Partial<Record<Kind, UnitSpec>> = {
  villager: { ...FOOT, tall: 17, girth: 6 },
  monk: { ...FOOT, tall: 18, girth: 6 },
  swordsman: { ...FOOT, tall: 18, girth: 7 },
  spearman: { ...FOOT, tall: 18, girth: 7 },
  archer: { ...FOOT, tall: 18, girth: 6 },
  scout: { walk: [12, 8], work: null, idle: [2, 4], lean: [0.45, 0.55], tip: true, tall: 21, girth: 10 },
  knight: { walk: [11, 8], work: null, idle: [2, 4], lean: [0.4, 0.5], tip: true, tall: 23, girth: 11 },
  mangonel: { walk: [9, 6], work: null, idle: [0, 1], lean: [0, 0], tall: 18, girth: 13 },
  trebuchet: { walk: [3, 4], work: null, idle: [3, 4], lean: [0, 0], tall: 30, girth: 14 },
}

// the cooldown past which each soldier is shown mid-blow, as the painters have it
const STRIKE: Partial<Record<Kind, number>> = { swordsman: 0.65, spearman: 0.72, archer: 1.2, knight: 0.65 }

// A stand-in to paint from: at the origin, frozen at one point of one clock.
const proxy: Ent = { id: 0, kind: 'villager', team: 0, x: 0, y: 0, r: 0, hp: 1, maxHp: 1, seed: 0 }
let proxyT = 0
let proxyCiv: CivId = 'english'
let proxyChamp = false
let proxyRelic = false
let proxyTilt = 0

function paintUnit(c: CanvasRenderingContext2D): void {
  const e = proxy, t = proxyT
  // A walker tips into its stride. The painters would do this themselves from
  // the unit's heading; here the angle is already decided, so it is applied
  // from outside and the stand-in is given no heading to lean by.
  if (proxyTilt) { c.save(); c.rotate(proxyTilt) }
  paintBody(c, e, t)
  if (proxyTilt) c.restore()
}

function paintBody(c: CanvasRenderingContext2D, e: Ent, t: number): void {
  switch (e.kind) {
    case 'villager': drawVillager(c, e, t, proxyCiv); break
    case 'monk': drawMonk(c, e, t, proxyRelic); break
    case 'swordsman': drawSwordsman(c, e, t, proxyChamp, proxyCiv); break
    case 'spearman': drawSpearman(c, e, t, proxyChamp, proxyCiv); break
    case 'archer': drawArcher(c, e, t, proxyChamp, proxyCiv); break
    case 'scout': drawScout(c, e, t, proxyCiv); break
    case 'knight': drawKnight(c, e, t, proxyChamp, proxyCiv); break
    case 'mangonel': drawMangonel(c, e, t); break
    case 'trebuchet': drawTrebuchet(c, e, t); break
  }
}

function pose(kind: Kind, team: number, face: number, moving: boolean, state: Ent['state'],
              cd: number, carry: number, carryRes: Ent['carryRes'], setup: number,
              relic: boolean, civ: CivId, champ: boolean, t: number, tilt = 0): void {
  proxyTilt = tilt
  proxy.kind = kind
  proxy.team = team
  proxy.face = face
  proxy.stepped = moving
  proxy.state = state
  proxy.phase = 0
  proxy.heading = undefined // see paintUnit
  proxy.cd = cd
  proxy.carry = carry
  proxy.carryRes = carryRes
  proxy.setup = setup
  proxy.relicId = relic ? 1 : undefined
  proxyCiv = civ
  proxyChamp = champ
  proxyRelic = relic
  proxyT = t
}

// How far a picture reaches from its feet: [left, up, right, down].
// Measured rather than written down. A cell cut too small would clip a spear
// tip; one cut generously wastes atlas, and the atlas is what runs out in a
// big battle. So for each kind, each way it can face and each thing it can be
// doing, every picture that could go in such a cell is painted over the top of
// the last into a scratch canvas, once, and the box is whatever got ink on it.
// A spearman facing left needs room on the left; standing idle, he needs none
// for the lunge.
const boxes = new Map<number, [number, number, number, number]>()
const MEASURE = 112 // half-size of the scratch canvas, in world units
let scratch: CanvasRenderingContext2D | null = null
// what a unit can be doing, as far as the room it takes up goes
const IDLE = 0, WALK = 1, TIPPED = 2, WORK = 3, BLOW = 4

function unitBox(kind: Kind, spec: UnitSpec, face: number, doing: number): [number, number, number, number] {
  const name = SLOT[kind]! * 16 + doing * 2 + (face > 0 ? 1 : 0)
  const hit = boxes.get(name)
  if (hit) return hit
  let box: [number, number, number, number] = [36, 62, 36, 16] // if the browser won't let us look
  if (!scratch) {
    const c = document.createElement('canvas')
    c.width = c.height = MEASURE * 2
    scratch = c.getContext('2d', { willReadFrequently: true })
  }
  if (scratch) {
    const c = scratch
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, MEASURE * 2, MEASURE * 2)
    c.setTransform(1, 0, 0, 1, MEASURE, MEASURE)
    const siege = kind === 'mangonel' || kind === 'trebuchet'
    const moving = doing === WALK || doing === TIPPED
    const state: Ent['state'] = doing === BLOW ? 'attack' : doing === WORK ? 'gather' : moving ? 'move' : 'idle'
    const w = moving ? spec.walk[0] : doing === IDLE || !spec.work ? spec.idle[0] : spec.work[0]
    const tilts = doing === TIPPED ? [-spec.lean[1], spec.lean[1]] : [0]
    for (let f = 0; f < 4; f++) {
      const t = w > 0 ? (f / 4) * TAU / w : 0
      for (const civ of siege ? ['english'] as CivId[] : ['english', 'french'] as CivId[]) {
        for (const tilt of tilts) {
          for (const x of siege ? [0, 0.5, 1] : [0]) {
            const cd = siege ? x * (kind === 'mangonel' ? 4 : 7) : doing === BLOW ? 9 : 0
            // bare-handed; then with everything optional switched on (a load of
            // gold, a relic held high, a frame planted); then, for a villager,
            // the other load, which is carried differently
            pose(kind, 0, face, moving, state, cd, 0, 'wood', 0, false, civ, true, t, tilt)
            paintUnit(c)
            pose(kind, 0, face, moving, state, cd, 10, 'gold', 3, true, civ, true, t, tilt)
            paintUnit(c)
            if (kind === 'villager') {
              pose(kind, 0, face, moving, state, cd, 10, 'wood', 0, false, civ, true, t, tilt)
              paintUnit(c)
              // and a worker building swings the same tool as one gathering
              if (doing === WORK) { pose(kind, 0, face, moving, 'build', cd, 0, 'wood', 0, false, civ, true, t, tilt); paintUnit(c) }
            }
          }
        }
      }
    }
    try {
      const d = c.getImageData(0, 0, MEASURE * 2, MEASURE * 2).data
      let x0 = MEASURE * 2, y0 = MEASURE * 2, x1 = -1, y1 = -1
      for (let y = 0; y < MEASURE * 2; y++) {
        for (let x = 0; x < MEASURE * 2; x++) {
          if (d[(y * MEASURE * 2 + x) * 4 + 3] > 8) {
            if (x < x0) x0 = x
            if (x > x1) x1 = x
            if (y < y0) y0 = y
            if (y > y1) y1 = y
          }
        }
      }
      if (x1 >= 0) box = [MEASURE - x0 + 2, MEASURE - y0 + 2, x1 + 1 - MEASURE + 2, y1 + 1 - MEASURE + 2]
    } catch { /* a tainted or refused read: keep the generous box */ }
  }
  boxes.set(name, box)
  return box
}

/** The measured box for a unit kind standing idle, facing right — for the playtest. */
export function unitExtent(kind: Kind): [number, number, number, number] | null {
  const spec = UNIT[kind]
  return spec ? unitBox(kind, spec, 1, IDLE) : null
}

function unitSprite(g: Game, e: Ent, t: number): Sprite | null {
  const spec = UNIT[e.kind]
  if (!spec) return null
  const moving = e.stepped === true
  const atWork = e.state === 'gather' || e.state === 'build' || e.state === 'attack'
  const mode = moving ? 1 : atWork && spec.work ? 2 : 0
  const [w, n] = mode === 1 ? spec.walk : mode === 2 ? spec.work! : spec.idle
  const thr = STRIKE[e.kind]
  const strike = thr !== undefined && e.state === 'attack' && (e.cd ?? 0) > thr ? 1 : 0
  let frame = 0
  // the blow itself is over in a quarter of a second: one picture does for it
  if (n > 1 && !(strike && !moving)) {
    const turn = (t * w + (e.phase ?? 0)) / TAU
    frame = Math.floor((turn - Math.floor(turn)) * n)
    if (frame >= n) frame = n - 1
  }
  const civ: CivId = g.civs[e.team] ?? 'english'
  const face = (e.face ?? 1) >= 0 ? 1 : 0
  const champs = g.champs[e.team]
  const champ = !!(e.kind === 'archer' ? champs?.ranged
    : e.kind === 'knight' ? champs?.cavalry
    : e.kind === 'swordsman' || e.kind === 'spearman' ? champs?.infantry : false)
  // whatever else this kind's picture depends on, in five bits
  let extra = 0
  let cd = e.cd ?? 0
  if (e.kind === 'villager') {
    // the load only shows once there is one, and only gold looks different
    extra = (e.carry ?? 0) > 0 ? (e.carryRes === 'gold' ? 2 : 1) : 0
  } else if (e.kind === 'monk') {
    extra = e.relicId !== undefined ? 1 : 0
  } else if (e.kind === 'mangonel') {
    extra = Math.round(Math.min(1, Math.max(0, cd / 4)) * 8)
    cd = (extra / 8) * 4
  } else if (e.kind === 'trebuchet') {
    const q = Math.round(Math.min(1, Math.max(0, cd / 7)) * 8)
    const planted = (e.setup ?? 0) >= 3 ? 1 : 0
    extra = q | (planted << 4)
    cd = (q / 8) * 7
  }
  // The lean into a stride. For anyone on foot it is baked: upright, or tipped
  // fully one way or the other — fourteen degrees, so the step between them
  // doesn't show, and a company marching together shares the one picture. A
  // horse tips much further and by degrees, and there are fewer horses, so
  // riders are turned as they are put down instead (see leanOf).
  let step = 1
  if (moving && spec.lean[0] > 0 && !spec.tip && e.heading !== undefined) {
    const f = face ? 1 : -1
    const rel = Math.atan2(Math.sin(e.heading), f * Math.cos(e.heading))
    const lean = Math.max(-spec.lean[1], Math.min(spec.lean[1], rel * spec.lean[0]))
    step = Math.round(f * lean / spec.lean[1]) + 1
  }
  const tilt = (step - 1) * spec.lean[1]
  const team = e.team === 1 ? 1 : 0
  const key = SLOT[e.kind]! * SHIFT +
    (team | ((civ === 'english' ? 0 : 1) << 1) | ((champ ? 1 : 0) << 2) | (face << 3) |
      (mode << 4) | (frame << 6) | (strike << 9) | (extra << 10) | (step << 15))
  const b = unitBox(e.kind, spec, face ? 1 : -1,
    moving ? (step !== 1 ? TIPPED : WALK) : strike ? BLOW : mode === 2 ? WORK : IDLE)
  return sprite(key, b[0], b[1], b[2], b[3], c => {
    // any state of the same family paints the same; attack must stay attack
    pose(e.kind, e.team, face ? 1 : -1, moving,
      e.state === 'attack' ? 'attack' : atWork ? 'gather' : 'idle',
      cd, e.carry ?? 0, e.carryRes, e.setup ?? 0, e.relicId !== undefined, civ, champ,
      n > 1 && w > 0 ? ((frame + 0.5) / n) * TAU / w : 0, tilt)
    paintUnit(c)
  })
}

// ---- trees ----
function treeScale(bucket: number): number { return 0.78 + 0.30 * (bucket / 8) }
function treeBucket(e: Ent): number {
  return (e.amount ?? 0) <= 0 ? 0 : Math.max(1, Math.round(((e.amount ?? 60) / 60) * 8))
}

function treeSprite(e: Ent): Sprite | null {
  const bucket = treeBucket(e)
  const variant = e.seed % 5
  // conifers and birches each wear one coat; broadleaves vary by crown and canopy
  const broad = variant !== 1 && variant !== 3
  const leaf = broad ? e.seed % CANOPIES.length : 0
  const shape = bucket === 0 ? 5 : variant // 5: a stump, whatever it used to be
  const key = SLOT.tree! * SHIFT + (shape | (leaf << 3) | (bucket << 8))
  const s = treeScale(bucket)
  const box: [number, number, number, number] =
    shape === 5 ? [12, 14, 14, 8]
      : shape === 1 ? [18 * s + 2, 46 * s + 2, 18 * s + 2, 6]
        : shape === 3 ? [18 * s + 2, 44 * s + 2, 19 * s + 2, 5]
          : [26 * s + 2, 50 * s + 2, 28 * s + 2, 5]
  return sprite(key, box[0], box[1], box[2], box[3], c => {
    // the archetype, at the origin, with the wind held still
    paintTree(c, {
      ...e, x: 0, y: 0, amount: bucket === 0 ? 0 : (bucket / 8) * 60,
      seed: bucket === 0 ? e.seed : archetypeSeed(variant, leaf),
    } as Ent, 0)
  })
}

// The smallest seed that paints as exactly this variant wearing this canopy,
// whichever tree happened to ask first.
function archetypeSeed(variant: number, leaf: number): number {
  for (let s = 0; s < 5 * CANOPIES.length; s++) {
    if (s % 5 === variant && s % CANOPIES.length === leaf) return s
  }
  return variant
}

// ---- things that just sit there ----
function still(e: Ent): Sprite | null {
  switch (e.kind) {
    case 'goldmine': {
      const q = Math.max(0, Math.min(8, Math.ceil(((e.amount ?? 500) / 500) * 8)))
      const key = SLOT.goldmine! * SHIFT + (q | ((e.seed % 4) << 4))
      return sprite(key, 42, 34, 42, 26, c =>
        drawMine(c, { ...e, x: 0, y: 0, amount: (q / 8) * 500, seed: e.seed % 4 } as Ent))
    }
    case 'stonequarry': {
      const q = Math.max(0, Math.min(8, Math.ceil(((e.amount ?? 350) / 350) * 8)))
      const key = SLOT.stonequarry! * SHIFT + (q | ((e.seed % 4) << 4))
      return sprite(key, 38, 30, 38, 24, c =>
        drawQuarry(c, { ...e, x: 0, y: 0, amount: (q / 8) * 350, seed: e.seed % 4 } as Ent))
    }
    case 'berrybush': {
      const full = e.amount ?? 360
      const q = full <= 0 ? 0 : Math.max(1, Math.min(7, Math.round((full / 360) * 7)))
      const key = SLOT.berrybush! * SHIFT + (q | ((e.seed % 4) << 4))
      return sprite(key, 20, 20, 20, 12, c =>
        drawBush(c, { ...e, x: 0, y: 0, amount: (q / 7) * 360, seed: e.seed % 4 } as Ent, 0))
    }
    case 'crag': {
      const R = Math.round(e.r)
      const key = SLOT.crag! * SHIFT + ((e.seed % 5) | (Math.min(255, R) << 3))
      return sprite(key, R * 1.25 + 4, R * 1.2 + 4, R * 1.25 + 4, R * 0.8 + 6, c =>
        drawCrag(c, { ...e, x: 0, y: 0, r: R, seed: e.seed % 5 } as Ent))
    }
    case 'wall': {
      if (e.complete === false) return null
      const key = SLOT.wall! * SHIFT + (e.seed % 12)
      return sprite(key, 12, 24, 12, 11, c =>
        drawWall(c, { ...e, x: 0, y: 0, seed: e.seed % 12 } as Ent))
    }
  }
  return null
}

// ---- buildings ----
// A building is one of a kind — its own age, its own banner, a queue at its
// door — so each gets a cell to itself. Nearly all of it is the same from one
// frame to the next; what isn't (a flag, a thread of smoke, a mill's sails)
// moves slowly. So the whole picture is painted afresh a few times a second,
// each building on its own beat so they never all fall due together, and in
// between it is one copy of pixels like everything else.
const HALL_SLOT = 17
const REFRESH = 0.11          // seconds between repaints, give or take
const REFRESH_PER_FRAME = 8
const hallBoxes = new Map<string, [number, number, number, number]>()
const hallPainted = new Map<number, number>() // sprite key -> when it was last painted
let hallGen = -1
let hallScratch: CanvasRenderingContext2D | null = null
let refreshLeft = REFRESH_PER_FRAME
const HALL_MEASURE = 190 // half-width of the scratch canvas; buildings are big

/** Call once a frame, before any building is fetched. */
export function hallFrame(): void { refreshLeft = REFRESH_PER_FRAME }

/**
 * The picture for one particular building. `look` names everything about it
 * that changes how much room it needs (its kind, its age, whether it is still
 * scaffolding); `paint` draws it around the origin as it stands at time `t`.
 */
export function hallSprite(id: number, look: string, cls: number, t: number,
                           paint: (c: CanvasRenderingContext2D, t: number) => void): Sprite | null {
  if (atlasGeneration() !== hallGen) { hallGen = atlasGeneration(); hallPainted.clear() }
  let box = hallBoxes.get(look)
  if (!box) {
    // Measured, like the units: painted at several moments so that the smoke
    // at the top of its rise and the flag at the end of its swing are inside.
    box = [HALL_MEASURE - 4, HALL_MEASURE * 1.5 - 4, HALL_MEASURE - 4, HALL_MEASURE * 0.5 - 4]
    if (!hallScratch) {
      const c = document.createElement('canvas')
      c.width = c.height = HALL_MEASURE * 2
      hallScratch = c.getContext('2d', { willReadFrequently: true })
    }
    if (hallScratch) {
      const c = hallScratch, S = HALL_MEASURE * 2, oy = HALL_MEASURE * 1.5
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, S, S)
      for (const at of [0, 0.31, 0.74, 1.3, 1.9, 2.6]) {
        c.setTransform(1, 0, 0, 1, HALL_MEASURE, oy)
        paint(c, at)
      }
      try {
        const d = c.getImageData(0, 0, S, S).data
        let x0 = S, y0 = S, x1 = -1, y1 = -1
        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S; x++) {
            if (d[(y * S + x) * 4 + 3] > 6) {
              if (x < x0) x0 = x
              if (x > x1) x1 = x
              if (y < y0) y0 = y
              if (y > y1) y1 = y
            }
          }
        }
        // a building that reaches the edge of the scratch canvas has been cut
        // off by it: no telling how big it is, so it is painted live instead
        if (x1 >= 0 && x0 > 0 && y0 > 0 && x1 < S - 1 && y1 < S - 1) {
          box = [HALL_MEASURE - x0 + 3, oy - y0 + 5, x1 + 1 - HALL_MEASURE + 3, y1 + 1 - oy + 3]
        } else if (x1 >= 0) box = [0, 0, 0, 0]
      } catch { /* a refused read: keep the generous box */ }
    }
    hallBoxes.set(look, box)
  }
  if (box[0] === 0 && box[2] === 0) return null
  const key = HALL_SLOT * SHIFT + (((id % 262144) << 2) | (cls & 3))
  const due = hallPainted.get(key)
  const s = sprite(key, box[0], box[1], box[2], box[3], c => paint(c, t))
  if (!s) return null
  if (due === undefined) {
    hallPainted.set(key, t + (id % 9) * 0.012) // stagger the beats
  } else if (t - due >= REFRESH + (id % 7) * 0.008 && refreshLeft > 0) {
    refreshLeft--
    repaint(s, c => paint(c, t))
    hallPainted.set(key, t)
  } else if (t < due - 1) {
    hallPainted.set(key, t) // the clock went backwards (a new page, a test): start over
  }
  return s
}

/**
 * The baked picture for an entity, or null if it has none (or there was no
 * room to bake one this frame) and it should be painted the long way.
 */
export function bakedSprite(g: Game, e: Ent, t: number): Sprite | null {
  if (e.kind === 'tree') return treeSprite(e)
  if (UNIT[e.kind]) return unitSprite(g, e, t)
  return still(e)
}

/** For a unit that is tipped as it is put down: the factor and cap for lean(), or null. */
export function leanOf(e: Ent): [number, number] | null {
  const spec = UNIT[e.kind]
  return spec && spec.tip && e.stepped && e.heading !== undefined ? spec.lean : null
}

/**
 * Put an entity's baked picture down with its ground point on device pixel
 * (X, Y). The context must be untransformed. A standing tree rides the wind
 * as a nudge of less than a pixel, so it alone is drawn between pixels.
 */
export function stampBaked(ctx: CanvasRenderingContext2D, e: Ent, s: Sprite,
                           X: number, Y: number, k: number, scale: number, t: number): void {
  if (e.kind === 'tree' && (e.amount ?? 0) > 0) {
    stamp(ctx, s, X + Math.sin(t * 0.8 + e.seed) * 0.75 * scale, Y, k)
    return
  }
  stamp(ctx, s, X, Y, k)
}

// ---- shadows ----
// The sun is low in the west, so everything throws its shadow east and a touch
// toward the camera. These add to ONE path that the renderer fills once: where
// shadows overlap they merge into shade, the way real ones do, instead of
// stacking up darker and darker under a crowd.
const SX = SUN_X * 1.95, SY = SUN_Y * 1.95 // ground units of reach per unit of height
const SUN_ANGLE = Math.atan2(SY, SX)

/** A standing thing's shadow: a contact patch at its foot and a streak away from the sun. */
function streak(ctx: CanvasRenderingContext2D, x: number, y: number, tall: number, girth: number): void {
  const lx = tall * SX, ly = tall * SY
  const half = Math.sqrt(lx * lx + ly * ly) / 2
  ctx.moveTo(x + girth * 1.15, y)
  ctx.ellipse(x, y, girth * 1.15, girth * 0.95, 0, 0, TAU)
  const cx = x + lx / 2, cy = y + ly / 2
  ctx.moveTo(cx + Math.cos(SUN_ANGLE) * (half + girth * 0.6), cy + Math.sin(SUN_ANGLE) * (half + girth * 0.6))
  ctx.ellipse(cx, cy, half + girth * 0.6, girth * 0.8, SUN_ANGLE, 0, TAU)
}

/** A blob held up off the ground (a tree's crown): its shadow lands away from the foot. */
function cast(ctx: CanvasRenderingContext2D, x: number, y: number, high: number,
              rx: number, ry: number): void {
  const cx = x + high * SX, cy = y + high * SY
  ctx.moveTo(cx + rx, cy)
  ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU)
}

/** Add this entity's shadow to the current path. Ground space. */
export function castShadow(ctx: CanvasRenderingContext2D, e: Ent): void {
  const spec = UNIT[e.kind]
  if (spec) { streak(ctx, e.x, e.y + 3, spec.tall, spec.girth); return }
  switch (e.kind) {
    case 'tree': {
      const bucket = treeBucket(e)
      if (bucket === 0) { streak(ctx, e.x, e.y + 1, 7, 6); return }
      const s = treeScale(bucket)
      const v = e.seed % 5
      if (v === 1) {
        // a spire: one long tapering streak
        streak(ctx, e.x, e.y + 2, 34 * s, 7.5 * s)
      } else if (v === 3) {
        streak(ctx, e.x, e.y + 1, 22 * s, 2.2 * s)
        cast(ctx, e.x, e.y + 2, 27 * s, 13 * s, 10 * s)
      } else {
        streak(ctx, e.x, e.y + 1, 18 * s, 3.4 * s)
        cast(ctx, e.x, e.y + 2, 24 * s, 19 * s, 14 * s)
      }
      return
    }
    case 'goldmine': case 'stonequarry': {
      const full = e.kind === 'goldmine' ? 500 : 350
      const left = Math.max(0, (e.amount ?? full) / full)
      const R = (e.kind === 'goldmine' ? 34 : 30) * (0.55 + 0.45 * left)
      if (left <= 0) return
      ctx.moveTo(e.x + R * 0.22 + R * 1.1, e.y + R * 0.3)
      ctx.ellipse(e.x + R * 0.22, e.y + R * 0.3, R * 1.1, R * 0.95, 0, 0, TAU)
      return
    }
    case 'berrybush': streak(ctx, e.x, e.y + 3, 9, 9); return
    case 'crag': {
      const R = e.r
      ctx.moveTo(e.x + R * 0.3 + R * 1.2, e.y + R * 0.35)
      ctx.ellipse(e.x + R * 0.3, e.y + R * 0.35, R * 1.2, R * 0.95, 0, 0, TAU)
      return
    }
    case 'wall': if (e.complete !== false) streak(ctx, e.x, e.y + 6, 15, 7); return
    case 'gate': if (e.complete !== false) streak(ctx, e.x, e.y + 6, 15, 12); return
    case 'deer': streak(ctx, e.x, e.y + 4, 13, 8); return
    case 'sheep': streak(ctx, e.x, e.y + 3, 9, 7); return
    case 'croc': if (e.hp > 0) streak(ctx, e.x, e.y + 3, 4, 13); return
    case 'relic': streak(ctx, e.x, e.y + 3, 8, 6); return
  }
}

// The shadows of things that move are sprites too: painted soft, once per kind,
// and laid flat on the ground under whoever is casting them.
const SHADE_SLOT = 16
const SHADE_KIND: Partial<Record<Kind | 'deer' | 'sheep' | 'croc' | 'relic', number>> = {
  wall: 1, gate: 2, deer: 3, sheep: 4, croc: 5, relic: 6,
}
const shadeProxy: Ent = { id: 0, kind: 'villager', team: 0, x: 0, y: 0, r: 0, hp: 1, maxHp: 1, seed: 0, complete: true }

/** The soft shadow sprite for something that moves (or was built), if it throws one. */
export function shadeSprite(e: Ent): Sprite | null {
  const spec = UNIT[e.kind]
  const id = spec ? SLOT[e.kind]! + 8 : SHADE_KIND[e.kind as keyof typeof SHADE_KIND]
  if (id === undefined) return null
  if ((e.kind === 'wall' || e.kind === 'gate') && e.complete === false) return null
  if (e.kind === 'croc' && e.hp <= 0) return null
  const tall = spec ? spec.tall : 16, girth = spec ? spec.girth : 13
  // Baked already squashed into the tilted ground, so that it too goes down
  // as a straight copy rather than being flattened afresh every frame.
  return sprite(SHADE_SLOT * SHIFT + id, girth * 1.3 + 5, (girth * 1.1 + 5) * TILT,
    tall * SX + girth + 6, (tall * SY + girth * 1.1 + 9) * TILT, c => {
      shadeProxy.kind = e.kind
      c.scale(1, TILT)
      c.filter = 'blur(1.6px)'
      c.fillStyle = 'rgba(26, 38, 26, 0.27)'
      c.beginPath()
      castShadow(c, shadeProxy)
      c.fill()
      c.filter = 'none'
    })
}

/**
 * How far a kind's picture reaches from its ground point: [sideways, up, down].
 * The same array is handed back every time — read it and let it go; this is
 * asked of every entity on the map every frame, and a frame shouldn't allocate.
 */
const REACH: [number, number, number] = [0, 0, 0]
export function reach(e: Ent, foot: number): [number, number, number] {
  if (UNIT[e.kind]) { REACH[0] = 44; REACH[1] = 70; REACH[2] = 22 }
  else if (e.kind === 'tree') { REACH[0] = 56; REACH[1] = 60; REACH[2] = 30 }
  else if (foot > 0) { REACH[0] = foot * 2.2 + 60; REACH[1] = Math.max(110, foot * 4.6); REACH[2] = foot * 1.2 + 30 }
  else if (e.kind === 'crag') { REACH[0] = e.r * 2.6 + 10; REACH[1] = e.r * 1.3 + 8; REACH[2] = e.r + 10 }
  else { REACH[0] = 70; REACH[1] = 44; REACH[2] = 30 }
  return REACH
}

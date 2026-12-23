// Small things that make the meadow feel inhabited: a leaf coming down off an
// oak, dust behind a trotting horse, rings spreading round the legs of whoever
// is wading the ford, a dropped shield where a man fell.
//
// All of it is the renderer's own. Nothing here is read by the simulation, and
// nothing here changes it — which is why it is free to roll its own dice: two
// players in the same match will see different leaves fall, and that is fine.
import { Game, Ent, TEAM_COLOR, isUnit } from './data'
import { fogIndex } from './world'
import { inWater } from './nav'
import { CANOPIES } from './sprites'
import { Lens } from './ground'

interface Mote {
  kind: 'leaf' | 'dust' | 'ring' | 'fallen'
  x: number; y: number    // where on the ground
  born: number; life: number
  a: number               // per-kind: sway phase / size / spin
  b: number               // per-kind: start height / drift
  color: string
  tone?: string
}

const motes: Mote[] = []
const MAX = { leaf: 16, dust: 90, ring: 40, fallen: 48 }
const count = { leaf: 0, dust: 0, ring: 0, fallen: 0 }
// who was on screen last frame, so that someone who is gone this frame —
// gone from the world, not merely out of sight — can leave a mark
const seen = new Map<number, { x: number; y: number; team: number; kind: Ent['kind']; frame: number }>()
let frame = 0
let clock = -1
let world: unknown = null

function add(m: Mote): void {
  if (count[m.kind] >= MAX[m.kind]) return
  count[m.kind]++
  motes.push(m)
}

/** Look at who is on stage this frame and decide what, if anything, they stir up. */
export function stirEffects(g: Game, time: number, onStage: Ent[]): void {
  if (g.byId !== world) { world = g.byId; motes.length = 0; seen.clear(); count.leaf = count.dust = count.ring = count.fallen = 0 }
  const dt = clock < 0 ? 0 : Math.max(0, Math.min(0.1, time - clock))
  clock = time
  frame++
  // retire what has run its course
  for (let i = motes.length - 1; i >= 0; i--) {
    const m = motes[i]
    if (time - m.born < m.life && time >= m.born) continue
    count[m.kind]--
    motes[i] = motes[motes.length - 1]
    motes.pop()
  }
  if (!g.started || dt === 0) return
  const fog = g.fog[g.me]
  const wet = g.streams.length > 0
  for (const e of onStage) {
    if (e.kind === 'tree') {
      // now and then a leaf lets go — only from trees in plain sight, and
      // never from a conifer, which is keeping its needles
      const v = e.seed % 5
      if (v === 1 || (e.amount ?? 0) <= 0 || Math.random() > dt * 0.05) continue
      if (fog.visible[fogIndex(g, e.x, e.y)] !== 1) continue
      const can = v === 3 ? CANOPIES[2] : CANOPIES[e.seed % CANOPIES.length]
      add({
        kind: 'leaf', x: e.x + (Math.random() - 0.5) * 30, y: e.y + 2 + Math.random() * 10,
        born: time, life: 3.6 + Math.random() * 1.6, a: Math.random() * 6.28, b: 26 + Math.random() * 16,
        color: Math.random() > 0.5 ? can.lit : can.mid,
      })
      continue
    }
    if (!isUnit(e)) continue
    seen.set(e.id, { x: e.x, y: e.y, team: e.team, kind: e.kind, frame })
    if (!e.stepped) continue
    // each walker keeps its own beat, so a column doesn't puff in unison
    const beat = (time * 1000 + e.id * 137) | 0
    if (wet && inWater(g, e.x, e.y, 0, true)) {
      // wading: rings spread from the legs
      if (beat % 320 < dt * 1000) {
        add({ kind: 'ring', x: e.x, y: e.y + 4, born: time, life: 0.9, a: e.r * 0.6, b: 0, color: '' })
      }
    } else if (e.kind === 'scout' || e.kind === 'knight' || e.kind === 'mangonel' || e.kind === 'trebuchet') {
      // hooves and wheels raise dust
      if (beat % 150 < dt * 1000) {
        add({
          kind: 'dust', x: e.x - (e.face ?? 1) * 7 + (Math.random() - 0.5) * 6, y: e.y + 5 + (Math.random() - 0.5) * 4,
          born: time, life: 0.7 + Math.random() * 0.3, a: 2.2 + Math.random() * 1.6, b: (Math.random() - 0.5) * 8, color: '',
        })
      }
    }
  }
  // anyone who was here a moment ago and is no longer in the world at all has fallen
  for (const [id, was] of seen) {
    if (was.frame === frame) continue
    if (frame - was.frame > 3 || g.byId.has(id)) { if (frame - was.frame > 3) seen.delete(id); continue }
    seen.delete(id)
    const c = TEAM_COLOR[was.team] ?? TEAM_COLOR[0]
    add({
      kind: 'fallen', x: was.x, y: was.y + 4, born: time, life: 9, a: Math.random() * 6.28,
      b: was.kind === 'mangonel' || was.kind === 'trebuchet' ? 1 : 0, color: c.main, tone: c.dark,
    })
  }
}

/** What lies on the ground: rings, dust, the fallen. Context untransformed. */
export function drawGroundEffects(ctx: CanvasRenderingContext2D, lens: Lens, time: number): void {
  if (!motes.length) return
  const A = lens.a
  for (const m of motes) {
    if (m.kind === 'leaf') continue
    const u = (time - m.born) / m.life
    const X = lens.a * m.x + lens.e, Y = lens.d * m.y + lens.f
    if (m.kind === 'ring') {
      ctx.globalAlpha = (1 - u) * 0.6
      ctx.strokeStyle = '#EEF7FB'
      ctx.lineWidth = Math.max(1, 1.1 * A)
      ctx.beginPath()
      ctx.ellipse(X, Y, (m.a + u * 11) * A, (m.a + u * 11) * 0.5 * A, 0, 0, Math.PI * 2)
      ctx.stroke()
    } else if (m.kind === 'dust') {
      ctx.globalAlpha = (1 - u) * 0.34
      ctx.fillStyle = '#BFAE86'
      ctx.beginPath()
      ctx.ellipse(X + m.b * u * A, Y - u * 5 * A, (m.a + u * 5) * A, (m.a + u * 5) * 0.62 * A, 0, 0, Math.PI * 2)
      ctx.fill()
    } else {
      // what a man leaves behind: scuffed earth, his shield, and whatever he carried
      const fade = u < 0.7 ? 1 : (1 - u) / 0.3
      ctx.globalAlpha = fade * 0.3
      ctx.fillStyle = '#6E5E40'
      ctx.beginPath(); ctx.ellipse(X, Y, 9 * A, 4.4 * A, 0, 0, Math.PI * 2); ctx.fill()
      ctx.globalAlpha = fade * 0.9
      const sx = X + Math.cos(m.a) * 3 * A, sy = Y + Math.sin(m.a) * 1.4 * A
      if (m.b) {
        // a broken engine: a wheel and a spar
        ctx.strokeStyle = '#5A4632'
        ctx.lineWidth = 1.6 * A
        ctx.beginPath(); ctx.ellipse(sx, sy, 4.4 * A, 2.3 * A, 0, 0, Math.PI * 2); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(X - 8 * A, Y + 1.5 * A); ctx.lineTo(X + 7 * A, Y - 2 * A); ctx.stroke()
      } else {
        ctx.strokeStyle = '#8E959F'
        ctx.lineWidth = 1.2 * A
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(X - Math.cos(m.a + 1) * 7 * A, Y - Math.sin(m.a + 1) * 2.6 * A)
        ctx.lineTo(X + Math.cos(m.a + 1) * 7 * A, Y + Math.sin(m.a + 1) * 2.6 * A)
        ctx.stroke()
        ctx.fillStyle = m.tone ?? m.color
        ctx.beginPath(); ctx.ellipse(sx, sy, 4.2 * A, 2.5 * A, 0, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = m.color
        ctx.beginPath(); ctx.ellipse(sx - 0.4 * A, sy - 0.4 * A, 3.2 * A, 1.8 * A, 0, 0, Math.PI * 2); ctx.fill()
      }
    }
  }
  ctx.globalAlpha = 1
}

/** What is in the air: leaves on their way down. Context untransformed. */
export function drawAirEffects(ctx: CanvasRenderingContext2D, lens: Lens, time: number): void {
  if (!count.leaf) return
  const A = lens.a
  for (const m of motes) {
    if (m.kind !== 'leaf') continue
    const age = time - m.born
    const fall = Math.min(1, age / (m.life - 1.2)) // the last stretch of its life it lies where it landed
    const h = m.b * (1 - fall)
    const drift = Math.sin(age * 2.4 + m.a) * 7 * (1 - fall * 0.6) + age * 3
    const X = lens.a * (m.x + drift) + lens.e, Y = lens.d * m.y + lens.f - h * A
    ctx.globalAlpha = fall < 1 ? 0.92 : Math.max(0, (m.life - age) / 1.2) * 0.85
    ctx.fillStyle = m.color
    ctx.beginPath()
    // it tumbles as it falls, so its width breathes
    ctx.ellipse(X, Y, 2.1 * A, (0.5 + Math.abs(Math.sin(age * 5 + m.a)) * 0.9) * A, fall < 1 ? age * 3 + m.a : m.a, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

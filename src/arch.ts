// The architecture kit.
//
// Every building in the meadow is assembled here out of the same few solids —
// walls, pitched roofs, towers — standing in one shared projection and lit by
// one sun, and faced in materials that are painted rather than coloured in:
// limewash that has stained and cracked, stone laid block by block, thatch
// combed straw by straw, tiles that were not all fired the same day.
//
// The projection is the old cabinet one that game maps have always used: X runs
// along the front of a building, Z is up, and Y — depth, away from the viewer —
// slides up and to the right at half scale. It is not a camera; it is a
// convention, and its virtue is that every face of a box stays a parallelogram,
// which a canvas can texture with nothing but an affine transform. So a
// material is painted once, flat, in the face's own space, and the transform
// lays it on the wall. Windows, doors and beams ride the same transform, which
// is why they sit IN a side wall instead of being stuck on it.
//
// None of this is cheap, and none of it has to be: a building is painted once
// into its own canvas and copied from there every frame after (see baked.ts).

export const OX = 0.5   // how far right a unit of depth lands
export const OY = 0.25  // ...and how far up

type V3 = [number, number, number]

let C: CanvasRenderingContext2D
let ox = 0, oy = 0      // where the building's front-centre ground point is
let U = 1               // one unit of material detail, in the art's own pixels
let seed0 = 1
let faces = 0
let rs = 1

/** Start a building: where it stands, the seed its weathering is rolled from, and its detail unit. */
export function begin(ctx: CanvasRenderingContext2D, x: number, y: number, seed: number, unit = 1): void {
  C = ctx; ox = x; oy = y; seed0 = (seed | 0) || 1; U = unit; faces = 0
  reseed(0)
}
/** The context being drawn into, for the few things a building paints by hand. */
export function pen(): CanvasRenderingContext2D { return C }
export function unit(): number { return U }

function reseed(k: number): void {
  rs = ((seed0 * 48271 + k * 69621 + 12345) % 2147483647 + 2147483647) % 2147483647 || 7
  R(); R()
}
/** The building's own dice: stable for a given seed, so its stains don't crawl between bakes. */
export function R(): number { rs = (rs * 16807) % 2147483647; return rs / 2147483647 }
const pick = <T>(a: T[]): T => a[Math.floor(R() * a.length) % a.length]

// ---- projection ----
export const px = (X: number, Y: number): number => ox + X + Y * OX
export const py = (Y: number, Z: number): number => oy - Z - Y * OY
const dx = (v: V3): number => v[0] + v[1] * OX
const dy = (v: V3): number => -v[2] - v[1] * OY

// ---- light ----
// One key light, high in the west and a little in front, plus sky. The number
// that comes back is how bright a face of that orientation is next to a wall
// facing the viewer, which is 1: the materials are painted as they look there.
const LX = -0.54, LY = -0.40, LZ = 0.74
const AMB = 0.46, KEY = 0.74
const FRONT = AMB + KEY * (-LY)
export function lightOn(nx: number, ny: number, nz: number): number {
  const l = Math.hypot(nx, ny, nz) || 1
  return (AMB + KEY * Math.max(0, (nx * LX + ny * LY + nz * LZ) / l)) / FRONT
}
/** Wash a face's own space with its share of the light: cool where it is turned away, warm where the sun lands. */
function wash(b: number, w: number, h: number): void {
  if (b < 0.985) {
    C.fillStyle = `rgba(24, 28, 50, ${Math.min(0.6, (1 - b) * 1.05).toFixed(3)})`
    C.fillRect(-1, -1, w + 2, h + 2)
  } else if (b > 1.02) {
    C.fillStyle = `rgba(255, 236, 190, ${Math.min(0.2, (b - 1) * 0.42).toFixed(3)})`
    C.fillRect(-1, -1, w + 2, h + 2)
  }
}

// ---- faces ----
// A face is a polygon in the world, a flat frame laid on it (an origin and two
// axes, so that painting at (a, b) lands a along `u` and b along `v`), and a
// painter that fills that frame. Everything else in this file is built on it.
function face(pts: V3[], o: V3, u: V3, v: V3, w: number, h: number, base: string, b: number,
              paint: (w: number, h: number) => void, after?: (w: number, h: number) => void): void {
  faces++
  reseed(faces)
  const path = (): void => {
    C.beginPath()
    C.moveTo(px(pts[0][0], pts[0][1]), py(pts[0][1], pts[0][2]))
    for (let i = 1; i < pts.length; i++) C.lineTo(px(pts[i][0], pts[i][1]), py(pts[i][1], pts[i][2]))
    C.closePath()
  }
  // a flat undercoat a hair wider than the face, so that two faces meeting at
  // an edge don't leave the grass showing through the join
  path()
  C.fillStyle = base
  C.strokeStyle = base
  C.lineWidth = 0.7
  C.lineJoin = 'round'
  C.fill(); C.stroke()
  C.save()
  path()
  C.clip()
  C.transform(dx(u), dy(u), dx(v), dy(v), px(o[0], o[1]), py(o[1], o[2]))
  paint(w, h)
  wash(b, w, h)
  if (after) after(w, h)
  C.restore()
}

/** Paint in the plane of a wall facing the viewer: (0, 0) is at (X, Y, Ztop), +x right, +y down. */
export function onFront(X: number, Y: number, Ztop: number, f: () => void): void {
  C.save(); C.translate(px(X, Y), py(Y, Ztop)); f(); C.restore()
}
/** Paint in the plane of a wall facing right: (0, 0) is at (X, Y, Ztop), +x deeper, +y down. */
export function onSide(X: number, Y: number, Ztop: number, f: () => void): void {
  C.save(); C.transform(OX, -OY, 0, 1, px(X, Y), py(Y, Ztop)); f(); C.restore()
}

// ------------------------------------------------------------- materials
// Each paints a rectangle w by h from its top-left corner, as the material
// looks on a wall facing the viewer in open light. `y` runs down the face: the
// foot of a wall, or the eave of a roof, is at y = h.

export interface Mat { base: string; paint: (w: number, h: number) => void }

function tone(hex: string, k: number): string {
  // k > 0 lightens toward a warm white, k < 0 darkens toward a cool dark
  const n = parseInt(hex.slice(1), 16)
  const mix = (c: number, to: number): number => Math.round(c + (to - c) * Math.abs(k))
  const to = k > 0 ? [255, 246, 226] : [34, 30, 38]
  return `rgb(${mix((n >> 16) & 255, to[0])}, ${mix((n >> 8) & 255, to[1])}, ${mix(n & 255, to[2])})`
}
function fade(x0: number, y0: number, x1: number, y1: number, rgb: string, a0: number, a1: number): CanvasGradient {
  const g = C.createLinearGradient(x0, y0, x1, y1)
  g.addColorStop(0, `rgba(${rgb}, ${a0})`)
  g.addColorStop(1, `rgba(${rgb}, ${a1})`)
  return g
}

// limewash over daub: never one colour, darker where the wet rises, cracked where it has moved
function plasterOf(base: string): Mat {
  return {
    base,
    paint(w, h) {
      C.fillStyle = base
      C.fillRect(0, 0, w, h)
      const n = Math.round(4 + (w * h) / (90 * U * U))
      for (let i = 0; i < n; i++) {
        C.fillStyle = R() > 0.5 ? 'rgba(255, 250, 236, 0.11)' : 'rgba(126, 108, 80, 0.10)'
        C.beginPath()
        C.ellipse(R() * w, R() * h, (2 + R() * 5) * U, (1.4 + R() * 3) * U, R() * 3, 0, Math.PI * 2)
        C.fill()
      }
      // streaks the rain has run down it
      for (let i = 0; i < w / (9 * U); i++) {
        const x = R() * w, len = h * (0.25 + R() * 0.5)
        C.fillStyle = fade(0, 0, 0, len, '104, 92, 70', 0.16, 0)
        C.fillRect(x, 0, (0.5 + R() * 0.9) * U, len)
      }
      // a crack or two
      C.strokeStyle = 'rgba(92, 78, 58, 0.42)'
      C.lineWidth = 0.32 * U
      for (let i = 0; i < Math.max(1, w / (22 * U)); i++) {
        let x = R() * w, y = R() * h * 0.6
        C.beginPath(); C.moveTo(x, y)
        for (let k = 0; k < 4; k++) { x += (R() - 0.5) * 3 * U; y += (1 + R() * 2.4) * U; C.lineTo(x, y) }
        C.stroke()
      }
      // where a patch has come away and the daub shows
      if (R() > 0.45 && w > 12 * U) {
        const x = (0.1 + R() * 0.8) * w, y = h * (0.5 + R() * 0.34), r = (1.6 + R() * 1.8) * U
        C.fillStyle = '#A88E68'
        C.beginPath()
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2, rr = r * (0.7 + R() * 0.6)
          if (k) C.lineTo(x + Math.cos(a) * rr * 1.3, y + Math.sin(a) * rr); else C.moveTo(x + rr * 1.3, y)
        }
        C.closePath(); C.fill()
        C.strokeStyle = 'rgba(70, 54, 36, 0.5)'
        C.lineWidth = 0.3 * U
        C.beginPath(); C.moveTo(x - r, y - r * 0.2); C.lineTo(x + r, y - r * 0.1)
        C.moveTo(x - r * 0.8, y + r * 0.35); C.lineTo(x + r * 0.9, y + r * 0.4); C.stroke()
      }
      // damp and splash at the foot
      C.fillStyle = fade(0, h - 5 * U, 0, h, '82, 74, 52', 0, 0.3)
      C.fillRect(0, h - 5 * U, w, 5 * U)
    },
  }
}
export const PLASTER = plasterOf('#DACDAE')
export const PLASTER_WARM = plasterOf('#D9C39A')
export const PLASTER_WHITE = plasterOf('#E4DCC6')

// upright boards, each cut from a different tree
function planksOf(base: string, across = false): Mat {
  return {
    base,
    paint(w, h) {
      C.fillStyle = base
      C.fillRect(0, 0, w, h)
      const run = across ? h : w, len = across ? w : h
      let p = 0
      while (p < run) {
        const bw = (2.1 + R() * 1.5) * U
        const k = R()
        C.fillStyle = k > 0.5 ? `rgba(255, 232, 196, ${((k - 0.5) * 0.3).toFixed(3)})` : `rgba(30, 20, 12, ${((0.5 - k) * 0.42).toFixed(3)})`
        if (across) C.fillRect(0, p, len, bw); else C.fillRect(p, 0, bw, len)
        // the grain
        C.strokeStyle = 'rgba(44, 30, 18, 0.22)'
        C.lineWidth = 0.22 * U
        C.beginPath()
        for (let g = 0; g < 2; g++) {
          const q = p + bw * (0.25 + R() * 0.5)
          if (across) { C.moveTo(R() * len * 0.4, q); C.lineTo(len * (0.6 + R() * 0.4), q + (R() - 0.5) * 0.5 * U) }
          else { C.moveTo(q, R() * len * 0.4); C.lineTo(q + (R() - 0.5) * 0.5 * U, len * (0.6 + R() * 0.4)) }
        }
        C.stroke()
        if (R() > 0.8) { // a knot
          C.fillStyle = 'rgba(40, 26, 14, 0.5)'
          C.beginPath()
          if (across) C.ellipse(R() * len, p + bw * 0.5, 0.9 * U, 0.5 * U, 0, 0, Math.PI * 2)
          else C.ellipse(p + bw * 0.5, R() * len, 0.5 * U, 0.9 * U, 0, 0, Math.PI * 2)
          C.fill()
        }
        // the gap between this board and the next, and the lit arris beside it
        C.fillStyle = 'rgba(26, 18, 10, 0.62)'
        if (across) C.fillRect(0, p + bw - 0.34 * U, len, 0.34 * U); else C.fillRect(p + bw - 0.34 * U, 0, 0.34 * U, len)
        C.fillStyle = 'rgba(255, 236, 200, 0.16)'
        if (across) C.fillRect(0, p, len, 0.3 * U); else C.fillRect(p, 0, 0.3 * U, len)
        p += bw
      }
      C.fillStyle = fade(0, h - 4 * U, 0, h, '40, 34, 22', 0, 0.36)
      C.fillRect(0, h - 4 * U, w, 4 * U)
    },
  }
}
export const PLANKS = planksOf('#8C6E4B')
export const PLANKS_DARK = planksOf('#6E5438')
export const BOARDS = planksOf('#8C6E4B', true)

// round logs laid one on another, each catching the light along its top
export const LOGS: Mat = {
  base: '#80623F',
  paint(w, h) {
    C.fillStyle = '#4A3622'
    C.fillRect(0, 0, w, h)
    const lh = 3.3 * U
    for (let y = h - lh; y > -lh; y -= lh) {
      const k = R()
      const g = C.createLinearGradient(0, y, 0, y + lh)
      g.addColorStop(0, tone('#A98658', (k - 0.5) * 0.24))
      g.addColorStop(0.35, tone('#8A6A43', (k - 0.5) * 0.24))
      g.addColorStop(1, '#55402A')
      C.fillStyle = g
      C.fillRect(0, y + 0.2 * U, w, lh - 0.4 * U)
      C.strokeStyle = 'rgba(40, 28, 16, 0.3)'
      C.lineWidth = 0.24 * U
      C.beginPath()
      for (let i = 0; i < w / (7 * U); i++) {
        const x = R() * w, l = (2 + R() * 6) * U
        C.moveTo(x, y + lh * (0.3 + R() * 0.5)); C.lineTo(x + l, y + lh * (0.3 + R() * 0.5))
      }
      C.stroke()
    }
    C.fillStyle = fade(0, h - 4 * U, 0, h, '36, 32, 20', 0, 0.36)
    C.fillRect(0, h - 4 * U, w, 4 * U)
  },
}

// stone, block by block: the mortar is painted first and the stones laid over it
function stoneOf(tones: string[], mortar: string, rowH: number, minW: number, maxW: number, rough: number): Mat {
  return {
    base: tones[0],
    paint(w, h) {
      C.fillStyle = mortar
      C.fillRect(0, 0, w, h)
      let y = h
      let row = 0
      while (y > 0) {
        const rh = rowH * U * (1 + (R() - 0.5) * rough)
        y -= rh
        let x = -R() * maxW * U * (row % 2 ? 0.5 : 1)
        while (x < w) {
          const bw = (minW + R() * (maxW - minW)) * U
          const j = rough * 0.5 * U
          const t = pick(tones)
          C.fillStyle = tone(t, (R() - 0.5) * 0.16)
          const gx = x + 0.2 * U, gy = y + 0.2 * U, gw = bw - 0.42 * U, gh = rh - 0.42 * U
          if (rough > 0.3) {
            // field stone: no two corners square
            C.beginPath()
            C.moveTo(gx + R() * j, gy + R() * j)
            C.lineTo(gx + gw - R() * j, gy + R() * j)
            C.lineTo(gx + gw - R() * j, gy + gh - R() * j)
            C.lineTo(gx + R() * j, gy + gh - R() * j)
            C.closePath(); C.fill()
          } else {
            C.fillRect(gx, gy, gw, gh)
          }
          // the top of each stone catches a little light, its foot a little shadow
          C.fillStyle = 'rgba(255, 250, 235, 0.14)'
          C.fillRect(gx, gy, gw, 0.3 * U)
          C.fillStyle = 'rgba(30, 26, 22, 0.16)'
          C.fillRect(gx, gy + gh - 0.32 * U, gw, 0.32 * U)
          x += bw
        }
        row++
      }
      // lichen and damp low down, where it never dries out
      for (let i = 0; i < w / (10 * U); i++) {
        C.fillStyle = R() > 0.5 ? 'rgba(96, 116, 70, 0.20)' : 'rgba(60, 56, 46, 0.14)'
        C.beginPath()
        C.ellipse(R() * w, h - R() * h * 0.3, (1.5 + R() * 3) * U, (1 + R() * 1.6) * U, 0, 0, Math.PI * 2)
        C.fill()
      }
      C.fillStyle = fade(0, h - 5 * U, 0, h, '44, 44, 34', 0, 0.3)
      C.fillRect(0, h - 5 * U, w, 5 * U)
    },
  }
}
export const RUBBLE = stoneOf(['#A8A193', '#B5AE9E', '#9A9385', '#BEB7A8', '#8F897C', '#ADA08C'], '#6F695E', 2.9, 2.8, 6.4, 0.5)
export const ASHLAR = stoneOf(['#CEC7B6', '#C6BFAE', '#D5CEBE', '#BEB7A6', '#C9BFA8'], '#948D7E', 3.3, 5.2, 7.6, 0.08)
export const GREYSTONE = stoneOf(['#9C9A94', '#A8A6A0', '#8E8C86', '#B2B0A9', '#86857F'], '#63625D', 3.0, 3.4, 7, 0.3)
export const BRICK = stoneOf(['#96493A', '#A35442', '#8A4034', '#AD5E49', '#7F3A30', '#9C5038'], '#5E3A30', 1.55, 3.1, 3.9, 0.06)

// thatch: laid in courses from the eave up, combed, bound, and gone grey and green in places
export const THATCH: Mat = {
  base: '#B0935A',
  paint(w, h) {
    const g = C.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, '#BFA468')
    g.addColorStop(0.6, '#AE9158')
    g.addColorStop(1, '#94793F')
    C.fillStyle = g
    C.fillRect(0, 0, w, h)
    // weathering: grey where it is old, green where the moss has taken
    for (let i = 0; i < w / (11 * U); i++) {
      C.fillStyle = R() > 0.6 ? 'rgba(104, 124, 70, 0.22)' : 'rgba(120, 112, 96, 0.2)'
      C.beginPath()
      C.ellipse(R() * w, h * (0.35 + R() * 0.65), (2 + R() * 5) * U, (1.5 + R() * 3) * U, 0, 0, Math.PI * 2)
      C.fill()
    }
    // the straw itself, in four tones, each a single stroke of many strands
    const tones = ['rgba(232, 212, 150, 0.5)', 'rgba(110, 86, 44, 0.42)', 'rgba(204, 180, 116, 0.5)', 'rgba(82, 64, 34, 0.34)']
    const n = (w * h) / (1.7 * U * U)
    C.lineCap = 'round'
    for (let t = 0; t < 4; t++) {
      C.strokeStyle = tones[t]
      C.lineWidth = (0.3 + t * 0.05) * U
      C.beginPath()
      for (let i = 0; i < n / 4; i++) {
        const x = R() * w, y = R() * h, l = (1.6 + R() * 3.6) * U
        C.moveTo(x, y); C.lineTo(x + (R() - 0.5) * 0.7 * U, y + l)
      }
      C.stroke()
    }
    // the courses: each casts a soft line of shade on the one below
    for (let y = h - 5.5 * U; y > 3 * U; y -= (5 + R() * 1.5) * U) {
      C.fillStyle = fade(0, y, 0, y + 1.6 * U, '60, 44, 20', 0.34, 0)
      C.fillRect(0, y, w, 1.6 * U)
      C.fillStyle = 'rgba(246, 228, 170, 0.22)'
      C.fillRect(0, y - 0.5 * U, w, 0.5 * U)
    }
    // the eave, where the cut ends of the straw are darkest
    C.fillStyle = fade(0, h - 2.6 * U, 0, h, '58, 42, 20', 0, 0.5)
    C.fillRect(0, h - 2.6 * U, w, 2.6 * U)
  },
}

// fired tiles: hung in rows, each row lapping the one below, no two the same red
function tilesOf(tones: string[], gap: string, rowH: number, tileW: number, round: boolean): Mat {
  return {
    base: tones[0],
    paint(w, h) {
      C.fillStyle = gap
      C.fillRect(0, 0, w, h)
      const rh = rowH * U, tw = tileW * U
      let row = 0
      for (let y = -R() * rh * 0.5; y < h; y += rh, row++) {
        for (let x = -(row % 2) * tw * 0.5 - R() * 0.2 * tw; x < w; x += tw) {
          const k = R()
          let t = pick(tones)
          if (k > 0.95) t = '#6E7A58'            // moss
          else if (k > 0.9) t = tones[tones.length - 1]
          C.fillStyle = tone(t, (R() - 0.5) * 0.2)
          if (round) {
            C.beginPath()
            C.moveTo(x + 0.12 * U, y)
            C.lineTo(x + tw - 0.12 * U, y)
            C.lineTo(x + tw - 0.12 * U, y + rh * 0.62)
            C.quadraticCurveTo(x + tw * 0.5, y + rh * 1.12, x + 0.12 * U, y + rh * 0.62)
            C.closePath(); C.fill()
          } else {
            C.fillRect(x + 0.1 * U, y, tw - 0.2 * U, rh - 0.12 * U)
          }
        }
        // the shade each row throws on the next, and the light along its own top
        C.fillStyle = fade(0, y, 0, y + rh * 0.4, '30, 14, 12', 0.3, 0)
        C.fillRect(0, y, w, rh * 0.4)
        C.fillStyle = 'rgba(255, 232, 204, 0.13)'
        C.fillRect(0, y + rh * 0.5, w, rh * 0.22)
      }
      // rain-streaks and soot
      for (let i = 0; i < w / (8 * U); i++) {
        const x = R() * w, l = h * (0.3 + R() * 0.6)
        C.fillStyle = fade(0, h - l, 0, h, '40, 30, 26', 0, 0.16)
        C.fillRect(x, h - l, (0.8 + R() * 1.6) * U, l)
      }
    },
  }
}
export const TILE = tilesOf(['#A5543A', '#B25E41', '#994A34', '#BC6A48', '#8C4231'], '#4E241C', 2.5, 2.3, true)
export const SLATE = tilesOf(['#5F6C74', '#6B7880', '#55626A', '#76838A', '#4C575E'], '#2E363B', 2.2, 2.7, false)
export const SLATE_BLUE = tilesOf(['#566F94', '#627BA0', '#4C6488', '#6E86AA', '#44597A'], '#283448', 2.2, 2.7, false)
export const SHINGLE = tilesOf(['#8A7458', '#97805F', '#7C6850', '#A08966', '#6E5C48'], '#3A2E22', 2.6, 2.2, false)
export const LEAD: Mat = {
  base: '#7E898C',
  paint(w, h) {
    C.fillStyle = '#7E898C'
    C.fillRect(0, 0, w, h)
    for (let x = 0; x < w; x += 3.4 * U) {
      C.fillStyle = 'rgba(30, 38, 44, 0.3)'
      C.fillRect(x, 0, 0.4 * U, h)
      C.fillStyle = 'rgba(236, 244, 246, 0.2)'
      C.fillRect(x + 0.4 * U, 0, 0.4 * U, h)
    }
  },
}
// the inside of an open shed, seen from the yard: the back wall, in its own dark
export const INSIDE: Mat = {
  base: '#2C2219',
  paint(w, h) {
    const g = C.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, '#15100C')
    g.addColorStop(0.7, '#33281C')
    g.addColorStop(1, '#4A3B28')
    C.fillStyle = g
    C.fillRect(0, 0, w, h)
    C.fillStyle = 'rgba(0, 0, 0, 0.22)'
    for (let x = R() * 3 * U; x < w; x += (2.4 + R() * 1.2) * U) C.fillRect(x, 0, 0.35 * U, h)
    // a floor of trodden earth and straw catching the daylight at the threshold
    C.fillStyle = fade(0, h - 3 * U, 0, h, '176, 148, 96', 0, 0.36)
    C.fillRect(0, h - 3 * U, w, 3 * U)
  },
}
const TIMBER = '#5B452E'
const TIMBER_LIT = '#7C6040'
const TIMBER_DARK = '#3A2B1C'

// ---------------------------------------------------------------- walls

export interface WallOpts {
  eave?: number      // depth of the shadow the roof throws down it
  plinth?: number    // height of a stone footing course
  frame?: Frame      // half-timbering
  quoins?: boolean   // dressed corner stones
  gable?: number     // a side wall only: how far it rises to a point under the ridge
  jetty?: number     // shadow under an oversailing storey above
}
export interface Frame { posts: number; rails?: number[]; brace?: 'k' | 'x' | 'v' | 'none'; sill?: boolean }

// the dark oak frame a plaster wall is hung on: each beam stands a little
// proud, so it has a lit top edge and throws a line of shade beneath it
function timberFrame(w: number, h: number, f: Frame): void {
  const t = 1.5 * U
  const beam = (x0: number, y0: number, x1: number, y1: number, th = t): void => {
    const l = Math.hypot(x1 - x0, y1 - y0) || 1
    const nx = -(y1 - y0) / l, ny = (x1 - x0) / l
    C.fillStyle = 'rgba(30, 22, 14, 0.34)' // its shadow, down and to the right
    C.beginPath()
    C.moveTo(x0 + nx * th / 2 + 0.5 * U, y0 + ny * th / 2 + 0.6 * U); C.lineTo(x1 + nx * th / 2 + 0.5 * U, y1 + ny * th / 2 + 0.6 * U)
    C.lineTo(x1 - nx * th / 2 + 0.5 * U, y1 - ny * th / 2 + 0.6 * U); C.lineTo(x0 - nx * th / 2 + 0.5 * U, y0 - ny * th / 2 + 0.6 * U)
    C.closePath(); C.fill()
    C.fillStyle = TIMBER
    C.beginPath()
    C.moveTo(x0 + nx * th / 2, y0 + ny * th / 2); C.lineTo(x1 + nx * th / 2, y1 + ny * th / 2)
    C.lineTo(x1 - nx * th / 2, y1 - ny * th / 2); C.lineTo(x0 - nx * th / 2, y0 - ny * th / 2)
    C.closePath(); C.fill()
    C.strokeStyle = 'rgba(160, 126, 84, 0.55)'
    C.lineWidth = 0.3 * U
    C.beginPath()
    if (Math.abs(y1 - y0) < Math.abs(x1 - x0)) { C.moveTo(x0, y0 - th / 2 + 0.15 * U); C.lineTo(x1, y1 - th / 2 + 0.15 * U) }
    else { C.moveTo(x0 - th / 2 + 0.15 * U, y0); C.lineTo(x1 - th / 2 + 0.15 * U, y1) }
    C.stroke()
  }
  const bay = w / f.posts
  if (f.brace && f.brace !== 'none') {
    for (let i = 0; i < f.posts; i++) {
      const a = i * bay, b = a + bay
      const top = (f.rails && f.rails.length ? f.rails[f.rails.length - 1] : 0) * h
      if (f.brace === 'k') { if (i === 0) beam(a + t, h - t, b - t, top + (h - top) * 0.34, t * 0.72); if (i === f.posts - 1) beam(b - t, h - t, a + t, top + (h - top) * 0.34, t * 0.72) }
      else if (f.brace === 'x') { beam(a, h, b, top, t * 0.7); beam(b, h, a, top, t * 0.7) }
      else if (f.brace === 'v') { beam(a + bay / 2, h, a + t, top, t * 0.7); beam(a + bay / 2, h, b - t, top, t * 0.7) }
    }
  }
  for (const r of f.rails ?? []) beam(0, r * h, w, r * h, t * 0.9)
  for (let i = 0; i <= f.posts; i++) {
    const x = i === 0 ? t / 2 : i === f.posts ? w - t / 2 : i * bay
    beam(x, 0, x, h)
  }
  beam(0, t / 2, w, t / 2, t * 1.1)             // the wall plate
  if (f.sill !== false) beam(0, h - t / 2, w, h - t / 2, t * 1.1)
}

function dressWall(mat: Mat, o: WallOpts, side: boolean): (w: number, h: number) => void {
  return (w, h) => {
    if (o.plinth) {
      // a footing course of stone: real walls sit on one, and it plants them
      const ph = o.plinth
      C.save()
      C.beginPath(); C.rect(0, h - ph, w, ph); C.clip()
      C.translate(0, h - ph)
      RUBBLE.paint(w, ph)
      C.restore()
      C.fillStyle = 'rgba(30, 26, 20, 0.34)'
      C.fillRect(0, h - ph - 0.1 * U, w, 0.55 * U)
      C.fillStyle = 'rgba(255, 250, 236, 0.2)'
      C.fillRect(0, h - ph + 0.45 * U, w, 0.35 * U)
    }
    if (o.frame) timberFrame(w, h - (o.plinth ?? 0), o.frame)
    if (o.quoins && !side) {
      for (let y = h - 3.2 * U, i = 0; y > 0; y -= 3.2 * U, i++) {
        const qw = (i % 2 ? 3.2 : 4.8) * U
        for (const x of [0, w - qw]) {
          C.fillStyle = tone('#CFC8B8', (R() - 0.5) * 0.12)
          C.fillRect(x + 0.15 * U, y + 0.15 * U, qw - 0.3 * U, 2.9 * U)
          C.fillStyle = 'rgba(40, 36, 30, 0.22)'
          C.fillRect(x + 0.15 * U, y + 2.8 * U, qw - 0.3 * U, 0.3 * U)
        }
      }
    }
    void mat
  }
}
function shadeWall(o: WallOpts, side: boolean): (w: number, h: number) => void {
  return (w, h) => {
    // the roof's shadow lying down the top of the wall, soft at its lower edge
    const ev = o.eave ?? 0
    if (ev > 0) {
      C.fillStyle = fade(0, 0, 0, ev, '18, 16, 30', 0.5, 0)
      C.fillRect(0, 0, w, ev)
    }
    if (o.jetty) {
      C.fillStyle = fade(0, 0, 0, o.jetty, '14, 12, 24', 0.62, 0)
      C.fillRect(0, 0, w, o.jetty)
    }
    // light falls off a little along a wall away from the sun
    if (!side) {
      C.fillStyle = fade(0, 0, w, 0, '255, 240, 204', 0.1, 0)
      C.fillRect(0, 0, w * 0.5, h)
      C.fillStyle = fade(w * 0.45, 0, w, 0, '20, 22, 40', 0, 0.16)
      C.fillRect(w * 0.45, 0, w * 0.55, h)
    } else {
      C.fillStyle = fade(0, 0, w, 0, '16, 18, 34', 0, 0.2)
      C.fillRect(0, 0, w, h)
    }
  }
}

/** A wall facing the viewer, from X0 to X1 at depth Y, standing from Z0 up to Z1. `gable` lifts its middle to a point. */
export function frontWall(X0: number, X1: number, Y: number, Z0: number, Z1: number, mat: Mat, o: WallOpts = {}): void {
  const g = o.gable ?? 0
  const dress = dressWall(mat, o, false)
  const pts: V3[] = [[X0, Y, Z0], [X1, Y, Z0], [X1, Y, Z1]]
  if (g) pts.push([(X0 + X1) / 2, Y, Z1 + g])
  pts.push([X0, Y, Z1])
  face(pts, [X0, Y, Z1 + g], [1, 0, 0], [0, 0, -1], X1 - X0, Z1 - Z0 + g,
    mat.base, lightOn(0, -1, 0), (w, h) => {
      mat.paint(w, h)
      if (g) { C.save(); C.translate(0, g); dress(w, h - g); C.restore() } else dress(w, h)
    }, (w, h) => {
      if (g) {
        // the rakes of its own roof shade the head of the gable
        const ev = o.eave ?? 2.4 * U
        C.fillStyle = 'rgba(14, 12, 26, 0.3)'
        C.beginPath(); C.moveTo(0, g); C.lineTo(w / 2, 0); C.lineTo(w, g); C.lineTo(w, g + ev); C.lineTo(w / 2, ev * 1.3); C.lineTo(0, g + ev); C.closePath(); C.fill()
        C.save(); C.translate(0, g); shadeWall({ ...o, eave: 0 }, false)(w, h - g); C.restore()
      } else shadeWall(o, false)(w, h)
    })
}

/** A wall facing right, at X, running back from Y0 to Y1. `gable` lifts its middle to a point. */
export function sideWall(X: number, Y0: number, Y1: number, Z0: number, Z1: number, mat: Mat, o: WallOpts = {}): void {
  const g = o.gable ?? 0
  const pts: V3[] = [[X, Y0, Z0], [X, Y1, Z0], [X, Y1, Z1]]
  if (g) pts.push([X, (Y0 + Y1) / 2, Z1 + g])
  pts.push([X, Y0, Z1])
  const dress = dressWall(mat, o, true)
  face(pts, [X, Y0, Z1 + g], [0, 1, 0], [0, 0, -1], Y1 - Y0, Z1 - Z0 + g, mat.base, lightOn(1, 0, 0),
    (w, h) => {
      mat.paint(w, h)
      if (g) { C.save(); C.translate(0, g); dress(w, h - g); C.restore() } else dress(w, h)
    },
    (w, h) => {
      if (g && (o.eave ?? 0) > 0) {
        // under a gable the shadow follows the two rakes of the roof
        const ev = o.eave!
        for (const s of [0, 1]) {
          C.save()
          C.beginPath()
          if (s === 0) { C.moveTo(0, g); C.lineTo(w / 2, 0); C.lineTo(w / 2, ev * 1.4); C.lineTo(0, g + ev * 1.4) }
          else { C.moveTo(w, g); C.lineTo(w / 2, 0); C.lineTo(w / 2, ev * 1.4); C.lineTo(w, g + ev * 1.4) }
          C.closePath()
          C.fillStyle = 'rgba(14, 12, 26, 0.34)'
          C.fill()
          C.restore()
        }
        shadeWall({ ...o, eave: 0 }, true)(w, h)
      } else {
        C.save(); C.translate(0, g); shadeWall(o, true)(w, h - g); C.restore()
      }
    })
}

/** A flat top: a tower's deck, the lid of a box. */
export function topFace(X0: number, X1: number, Y0: number, Y1: number, Z: number, mat: Mat): void {
  face([[X0, Y0, Z], [X1, Y0, Z], [X1, Y1, Z], [X0, Y1, Z]], [X0, Y1, Z], [1, 0, 0], [0, -1, 0], X1 - X0, Y1 - Y0,
    mat.base, lightOn(0, 0, 1), mat.paint)
}

/** The two walls you can see of a rectangular block, the far one first. */
export function block(X0: number, X1: number, Y0: number, Y1: number, Z0: number, Z1: number, mat: Mat,
                      o: WallOpts = {}, sideOpts?: WallOpts): void {
  sideWall(X1, Y0, Y1, Z0, Z1, mat, sideOpts ?? { ...o, gable: 0 })
  frontWall(X0, X1, Y0, Z0, Z1, mat, { ...o, gable: 0 })
}

// ---------------------------------------------------------------- roofs

export interface RoofOpts {
  eave?: number     // overhang beyond the front and back walls
  verge?: number    // overhang beyond the end walls
  hipL?: number     // how far the ridge stops short of the left end; 0 is a gable
  hipR?: number
  ridge?: 'tile' | 'roll' | 'lead' | 'none'
  thick?: number    // the depth of the roof's edge, where you can see it
  fascia?: [string, string] // a painted board along the eave: its colour, and its shade
}

/**
 * A pitched roof whose ridge runs along the front: the slope you see is the
 * one facing you. Gabled unless told to hip. Sits on walls X0..X1, Y0..Y1 whose
 * tops are at Z, and rises `rise` to the ridge.
 */
export function roof(X0: number, X1: number, Y0: number, Y1: number, Z: number, rise: number, mat: Mat, o: RoofOpts = {}): void {
  const ev = o.eave ?? 1.8 * U, vg = o.verge ?? 1.4 * U
  const hipL = o.hipL ?? 0, hipR = o.hipR ?? 0
  const th = o.thick ?? (mat === THATCH ? 2.2 * U : 0.9 * U)
  const hd = (Y1 - Y0) / 2, Ym = Y0 + hd
  const drop = ev * rise / hd                    // how far below the wall head the eave hangs
  const run = hd + ev, fall = rise + drop
  const L = Math.hypot(run, fall)                // the slope's true length
  const xl = X0 - vg, xr = X1 + vg, ze = Z - drop, zr = Z + rise
  const edge = tone(mat.base, -0.42)
  const A: V3 = [xl, Y0 - ev, ze], B: V3 = [xr, Y0 - ev, ze]
  const Cr: V3 = [xr - (hipR ? hipR + vg : 0), Ym, zr], Dl: V3 = [xl + (hipL ? hipL + vg : 0), Ym, zr]
  const Bk: V3 = [xr, Y1 + ev, ze]

  // the right-hand end: a hip sloping away from the sun, or the bargeboards of a gable
  if (hipR) {
    const run2 = hipR + vg, L2 = Math.hypot(run2, fall)
    face([B, Bk, Cr], [Cr[0], Y0 - ev, zr], [0, 1, 0], [run2 / L2, 0, -fall / L2], Y1 - Y0 + 2 * ev, L2,
      mat.base, lightOn(fall, 0, run2), mat.paint)
    // its edge
    quad([B, Bk, [Bk[0], Bk[1], Bk[2] - th], [B[0], B[1], B[2] - th]], edge)
  } else {
    // The back slope is hidden, but where it oversails the gable wall we look
    // up at its underside, and at the board along its verge.
    quad([[X1, Ym, zr], [X1, Y1, Z], [X1, Y1 + ev, ze], Bk, Cr], '#2A2018')
    quad([Cr, Bk, [Bk[0], Bk[1], Bk[2] - th * 1.5], [Cr[0], Cr[1], Cr[2] - th * 1.5]], TIMBER_DARK)
    quad([B, Cr, [Cr[0], Cr[1], Cr[2] - th * 1.5], [B[0], B[1], B[2] - th * 1.5]], tone(TIMBER, -0.16))
  }
  // a left hip only shows on a shallow roof; when it does it is the brightest face there is
  if (hipL && lightOn(-fall, 0, hipL + vg) && (hipL + vg) * OY > fall * OX) {
    const Ak: V3 = [xl, Y1 + ev, ze]
    const run2 = hipL + vg, L2 = Math.hypot(run2, fall)
    face([A, Dl, Ak], [Dl[0], Y1 + ev, zr], [0, -1, 0], [-run2 / L2, 0, -fall / L2], Y1 - Y0 + 2 * ev, L2,
      mat.base, lightOn(-fall, 0, run2), mat.paint)
  }
  // the slope facing us
  face([A, B, Cr, Dl], [xl, Ym, zr], [1, 0, 0], [0, -run / L, -fall / L], xr - xl, L, mat.base, lightOn(0, -fall, run),
    mat.paint, (w, h) => {
      // sun from the left: the slope is a shade brighter toward it
      C.fillStyle = fade(0, 0, w, 0, '255, 238, 200', 0.14, 0)
      C.fillRect(0, 0, w * 0.6, h)
      C.fillStyle = fade(w * 0.4, 0, w, 0, '20, 20, 40', 0, 0.2)
      C.fillRect(w * 0.4, 0, w * 0.6, h)
    })
  // the eave: the cut edge of the roof, in its own shadow — or, where there is
  // a fascia board, the board, painted in the colours of whoever lives here
  if (o.fascia) {
    const fh = Math.max(th, 1.7 * U)
    quad([A, B, [B[0], B[1], B[2] - fh], [A[0], A[1], A[2] - fh]], o.fascia[0])
    quad([[A[0], A[1], A[2] - fh * 0.68], [B[0], B[1], B[2] - fh * 0.68], [B[0], B[1], B[2] - fh], [A[0], A[1], A[2] - fh]], o.fascia[1])
    if (hipR) quad([B, Bk, [Bk[0], Bk[1], Bk[2] - fh], [B[0], B[1], B[2] - fh]], tone(o.fascia[1], -0.3))
  } else {
    quad([A, B, [B[0], B[1], B[2] - th], [A[0], A[1], A[2] - th]], edge)
  }
  line(A, B, 'rgba(255, 240, 206, 0.34)', 0.4 * U)
  // the lit edge of the near verge
  line(A, Dl, 'rgba(255, 240, 206, 0.4)', 0.5 * U)
  // the ridge
  const kind = o.ridge ?? (mat === THATCH ? 'roll' : mat === LEAD ? 'lead' : 'tile')
  if (kind === 'roll') {
    // a thatched ridge is a fat roll of sedge pegged down with hazel, cut to a pattern
    const x0 = px(Dl[0], Dl[1]), y0 = py(Dl[1], Dl[2]), x1 = px(Cr[0], Cr[1])
    C.fillStyle = '#9C8148'
    C.beginPath()
    C.moveTo(x0 - 0.6 * U, y0 - 1.1 * U); C.lineTo(x1 + 0.6 * U, y0 - 1.1 * U)
    C.lineTo(x1 + 0.6 * U, y0 + 2.2 * U)
    for (let x = x1; x > x0; x -= 2.6 * U) { C.lineTo(x - 1.3 * U, y0 + 3.5 * U); C.lineTo(Math.max(x0 - 0.6 * U, x - 2.6 * U), y0 + 2.2 * U) }
    C.closePath(); C.fill()
    C.fillStyle = 'rgba(244, 226, 168, 0.5)'
    C.fillRect(x0 - 0.6 * U, y0 - 1.1 * U, x1 - x0 + 1.2 * U, 0.7 * U)
    C.strokeStyle = 'rgba(70, 52, 26, 0.6)'
    C.lineWidth = 0.34 * U
    C.beginPath()
    for (let x = x0 + 0.6 * U; x < x1 - 1.6 * U; x += 2.6 * U) {
      C.moveTo(x, y0 + 0.1 * U); C.lineTo(x + 2 * U, y0 + 1.9 * U)
      C.moveTo(x + 2 * U, y0 + 0.1 * U); C.lineTo(x, y0 + 1.9 * U)
    }
    C.moveTo(x0, y0 + 0.1 * U); C.lineTo(x1, y0 + 0.1 * U)
    C.moveTo(x0, y0 + 1.9 * U); C.lineTo(x1, y0 + 1.9 * U)
    C.stroke()
  } else if (kind !== 'none') {
    const lit = kind === 'lead' ? '#A4AEB0' : tone(mat.base, 0.22)
    const x0 = px(Dl[0], Dl[1]), y0 = py(Dl[1], Dl[2]), x1 = px(Cr[0], Cr[1])
    C.fillStyle = tone(mat.base, -0.3)
    C.fillRect(x0 - 0.3 * U, y0 - 0.9 * U, x1 - x0 + 0.6 * U, 2 * U)
    C.fillStyle = lit
    C.fillRect(x0 - 0.3 * U, y0 - 1.2 * U, x1 - x0 + 0.6 * U, 1.3 * U)
    if (kind === 'tile') {
      C.fillStyle = 'rgba(40, 18, 14, 0.4)'
      for (let x = x0 + 2.4 * U; x < x1; x += 2.6 * U) C.fillRect(x, y0 - 1.2 * U, 0.3 * U, 1.3 * U)
    }
    // the hips, where a hipped roof's planes meet, get the same capping
    if (hipR) line(B, Cr, tone(mat.base, 0.1), 0.9 * U)
    if (hipL) line(A, Dl, tone(mat.base, 0.26), 0.9 * U)
  }
}

/**
 * A pitched roof whose ridge runs back from the viewer, so its gable faces
 * you: a porch, a wing, a nave. The slope you see is the one falling to the
 * right, away from the sun. The gable wall itself is the caller's.
 */
export function roofBack(X0: number, X1: number, Y0: number, Y1: number, Z: number, rise: number, mat: Mat, o: RoofOpts = {}): void {
  const ev = o.eave ?? 1.6 * U, vg = o.verge ?? 1.2 * U
  const th = o.thick ?? (mat === THATCH ? 2.2 * U : 0.9 * U)
  const hw = (X1 - X0) / 2, Xm = X0 + hw
  const drop = ev * rise / hw
  const run = hw + ev, fall = rise + drop
  const L = Math.hypot(run, fall)
  const y0 = Y0 - vg, y1 = Y1 + vg, ze = Z - drop, zr = Z + rise
  const edge = tone(mat.base, -0.42)
  // the far (left) slope shows only if the roof is shallow
  if (run * OY > fall * OX) {
    face([[X0 - ev, y0, ze], [X0 - ev, y1, ze], [Xm, y1, zr], [Xm, y0, zr]], [Xm, y1, zr], [0, -1, 0], [-run / L, 0, -fall / L],
      y1 - y0, L, mat.base, lightOn(-fall, 0, run), mat.paint)
  }
  // the right slope: turned from the sun
  face([[X1 + ev, y0, ze], [X1 + ev, y1, ze], [Xm, y1, zr], [Xm, y0, zr]], [Xm, y0, zr], [0, 1, 0], [run / L, 0, -fall / L],
    y1 - y0, L, mat.base, lightOn(fall, 0, run), mat.paint)
  quad([[X1 + ev, y0, ze], [X1 + ev, y1, ze], [X1 + ev, y1, ze - th], [X1 + ev, y0, ze - th]], edge)
  // bargeboards framing the gable that faces us
  const bw = th * 1.5
  quad([[X0 - ev, y0, ze], [Xm, y0, zr], [Xm, y0, zr - bw], [X0 - ev, y0, ze - bw]], TIMBER_LIT)
  quad([[Xm, y0, zr], [X1 + ev, y0, ze], [X1 + ev, y0, ze - bw], [Xm, y0, zr - bw]], TIMBER)
  if ((o.ridge ?? 'tile') !== 'none') {
    line([Xm, y0, zr], [Xm, y1, zr], mat === THATCH ? '#C4AA6C' : tone(mat.base, 0.2), 1.1 * U)
  }
}

/** A roof drawn in to a point: a tower's cap, a spire. */
export function spire(X0: number, X1: number, Y0: number, Y1: number, Z: number, rise: number, mat: Mat, over = 1.2): void {
  const o = over * U
  const xm = (X0 + X1) / 2, ym = (Y0 + Y1) / 2
  const ap: V3 = [xm, ym, Z + rise]
  const A: V3 = [X0 - o, Y0 - o, Z], B: V3 = [X1 + o, Y0 - o, Z], Bk: V3 = [X1 + o, Y1 + o, Z]
  const runX = (X1 - X0) / 2 + o, runY = (Y1 - Y0) / 2 + o
  const L2 = Math.hypot(runX, rise), L1 = Math.hypot(runY, rise)
  face([B, Bk, ap], [xm, Y0 - o, Z + rise], [0, 1, 0], [runX / L2, 0, -rise / L2], Y1 - Y0 + 2 * o, L2, mat.base,
    lightOn(rise, 0, runX), mat.paint)
  face([A, B, ap], [X0 - o, ym, Z + rise], [1, 0, 0], [0, -runY / L1, -rise / L1], X1 - X0 + 2 * o, L1, mat.base,
    lightOn(0, -rise, runY), mat.paint, (w, h) => {
      C.fillStyle = fade(0, 0, w, 0, '255, 238, 200', 0.18, 0)
      C.fillRect(0, 0, w * 0.55, h)
    })
  line(B, ap, tone(mat.base, 0.16), 0.7 * U)
  line(A, ap, 'rgba(255, 240, 206, 0.4)', 0.5 * U)
  quad([A, B, [B[0], B[1], Z - 0.9 * U], [A[0], A[1], Z - 0.9 * U]], tone(mat.base, -0.42))
  quad([B, Bk, [Bk[0], Bk[1], Z - 0.9 * U], [B[0], B[1], Z - 0.9 * U]], tone(mat.base, -0.5))
}

// ------------------------------------------------------------ small solids

/** A flat-coloured quad in the world: boards, edges, the faces of small things. */
export function quad(pts: V3[], fill: string): void {
  C.fillStyle = fill
  C.beginPath()
  C.moveTo(px(pts[0][0], pts[0][1]), py(pts[0][1], pts[0][2]))
  for (let i = 1; i < pts.length; i++) C.lineTo(px(pts[i][0], pts[i][1]), py(pts[i][1], pts[i][2]))
  C.closePath(); C.fill()
}
export function line(a: V3, b: V3, stroke: string, lw: number): void {
  C.strokeStyle = stroke
  C.lineWidth = lw
  C.lineCap = 'round'
  C.beginPath()
  C.moveTo(px(a[0], a[1]), py(a[1], a[2])); C.lineTo(px(b[0], b[1]), py(b[1], b[2]))
  C.stroke()
}

/** A plain box in three flat tones: crates, steps, merlons, the stuff that needs no texture. */
export function box(X0: number, X1: number, Y0: number, Y1: number, Z0: number, Z1: number, col: string, top = true): void {
  quad([[X1, Y0, Z0], [X1, Y1, Z0], [X1, Y1, Z1], [X1, Y0, Z1]], tone(col, -0.36))
  quad([[X0, Y0, Z0], [X1, Y0, Z0], [X1, Y0, Z1], [X0, Y0, Z1]], col)
  if (top) quad([[X0, Y0, Z1], [X1, Y0, Z1], [X1, Y1, Z1], [X0, Y1, Z1]], tone(col, 0.2))
}

/** A squared timber from one point to another, `w` thick: a post, a beam, a brace. */
export function timber(a: V3, b: V3, w = 1.6, col = TIMBER): void {
  const t = w * U
  const x0 = px(a[0], a[1]), y0 = py(a[1], a[2]), x1 = px(b[0], b[1]), y1 = py(b[1], b[2])
  const l = Math.hypot(x1 - x0, y1 - y0) || 1
  const nx = -(y1 - y0) / l * t / 2, ny = (x1 - x0) / l * t / 2
  // its shaded flank, a little to the right and down, gives it thickness
  C.fillStyle = tone(col, -0.42)
  C.beginPath(); C.moveTo(x0 + nx + 0.5 * t, y0 + ny + 0.12 * t); C.lineTo(x1 + nx + 0.5 * t, y1 + ny + 0.12 * t)
  C.lineTo(x1 - nx + 0.5 * t, y1 - ny + 0.12 * t); C.lineTo(x0 - nx + 0.5 * t, y0 - ny + 0.12 * t); C.closePath(); C.fill()
  C.fillStyle = col
  C.beginPath(); C.moveTo(x0 + nx, y0 + ny); C.lineTo(x1 + nx, y1 + ny); C.lineTo(x1 - nx, y1 - ny); C.lineTo(x0 - nx, y0 - ny); C.closePath(); C.fill()
  C.strokeStyle = 'rgba(186, 150, 104, 0.55)'
  C.lineWidth = 0.3 * U
  C.beginPath()
  if (Math.abs(x1 - x0) > Math.abs(y1 - y0)) { C.moveTo(x0, y0 - t / 2 + 0.15 * U); C.lineTo(x1, y1 - t / 2 + 0.15 * U) }
  else { C.moveTo(x0 - t / 2 + 0.15 * U, y0); C.lineTo(x1 - t / 2 + 0.15 * U, y1) }
  C.stroke()
}

/** Battlements along the head of a wall facing the viewer: a low parapet, with merlons standing on it. */
export function crenels(X0: number, X1: number, Y: number, Z: number, col: string, n?: number): void {
  const w = X1 - X0
  const count = n ?? Math.max(2, Math.round(w / (4.6 * U)))
  const mw = w / (count * 2 - 1)
  box(X0, X1, Y, Y + 1.4 * U, Z, Z + 1.6 * U, col)
  for (let i = 0; i < count; i++) box(X0 + i * mw * 2, X0 + i * mw * 2 + mw, Y, Y + 1.4 * U, Z + 1.6 * U, Z + 4.4 * U, col)
}
/** The same along a wall facing right. */
export function crenelsSide(X: number, Y0: number, Y1: number, Z: number, col: string, n?: number): void {
  const d = Y1 - Y0
  const count = n ?? Math.max(2, Math.round(d / (5.5 * U)))
  const mw = d / (count * 2 - 1)
  box(X - 1.4 * U, X, Y0, Y1, Z, Z + 1.6 * U, col)
  for (let i = count - 1; i >= 0; i--) box(X - 1.4 * U, X, Y0 + i * mw * 2, Y0 + i * mw * 2 + mw, Z + 1.6 * U, Z + 4.4 * U, col)
}

/** A round tower: a drum of masonry, lit round its curve. */
export function drum(Xc: number, Yc: number, r: number, Z0: number, Z1: number, mat: Mat, o: { eave?: number; top?: number } = {}): void {
  const cx = px(Xc, Yc), yb = py(Yc, Z0), yt = py(Yc, Z1)
  const ry = r * 0.36
  const rt = o.top ?? r, rty = rt * 0.36 // a mill's tower draws in toward its cap
  faces++
  reseed(faces)
  C.save()
  C.beginPath()
  C.moveTo(cx - rt, yt)
  C.lineTo(cx - r, yb)
  C.ellipse(cx, yb, r, ry, 0, Math.PI, 0, true)
  C.lineTo(cx + rt, yt)
  C.ellipse(cx, yt, rt, rty, 0, 0, Math.PI, true)
  C.closePath()
  C.fillStyle = mat.base
  C.fill()
  C.clip()
  C.translate(cx - r, yt - ry)
  mat.paint(r * 2, yb - yt + ry * 2)
  // round the curve: sun on the left shoulder, shade deepening to the right
  const g = C.createLinearGradient(0, 0, r * 2, 0)
  g.addColorStop(0, 'rgba(24, 28, 50, 0.16)')
  g.addColorStop(0.2, 'rgba(255, 238, 200, 0.16)')
  g.addColorStop(0.46, 'rgba(255, 238, 200, 0)')
  g.addColorStop(0.74, 'rgba(24, 28, 50, 0.38)')
  g.addColorStop(1, 'rgba(18, 20, 40, 0.6)')
  C.fillStyle = g
  C.fillRect(0, 0, r * 2, yb - yt + ry * 2)
  if (o.eave) {
    C.fillStyle = fade(0, ry, 0, ry + o.eave, '18, 16, 30', 0.5, 0)
    C.fillRect(0, 0, r * 2, ry + o.eave)
  }
  C.restore()
}
/** Paint on the front of a drum, as if it were flat there: (0, 0) is the middle of its foot. */
export function onDrum(Xc: number, Yc: number, r: number, Z0: number, f: () => void): void {
  C.save(); C.translate(px(Xc, Yc), py(Yc, Z0) + r * 0.36); f(); C.restore()
}
/** A door at the foot of a round tower. */
export function drumDoor(Xc: number, Yc: number, r: number, w: number, h: number, o: DoorOpts = {}): void {
  onDrum(Xc, Yc, r, 0, () => { C.translate(-w / 2, -h - 0.4 * U); doorIn(w, h, o) })
}
/** A window on the front of a round tower, its head `Ztop` above the ground. */
export function drumWin(Xc: number, Yc: number, r: number, Ztop: number, w: number, h: number, o: WinOpts = {}): void {
  onDrum(Xc, Yc, r, Ztop, () => { C.translate(-w / 2, 0); windowIn(w, h, o) })
}
/** The conical cap that goes on one. */
export function cone(Xc: number, Yc: number, r: number, Z: number, rise: number, mat: Mat): void {
  const cx = px(Xc, Yc), yb = py(Yc, Z), ya = py(Yc, Z + rise)
  const ry = r * 0.36
  faces++
  reseed(faces)
  C.save()
  C.beginPath()
  C.moveTo(cx - r, yb)
  C.ellipse(cx, yb, r, ry, 0, Math.PI, 0, true)
  C.lineTo(cx, ya)
  C.closePath()
  C.fillStyle = mat.base
  C.fill()
  C.clip()
  C.translate(cx - r, ya)
  mat.paint(r * 2, yb - ya + ry)
  const g = C.createLinearGradient(0, 0, r * 2, 0)
  g.addColorStop(0, 'rgba(255, 238, 200, 0.06)')
  g.addColorStop(0.3, 'rgba(255, 238, 200, 0.22)')
  g.addColorStop(0.52, 'rgba(24, 28, 50, 0.08)')
  g.addColorStop(1, 'rgba(18, 20, 40, 0.58)')
  C.fillStyle = g
  C.fillRect(0, 0, r * 2, yb - ya + ry)
  C.restore()
  // the shade of its own brim
  C.strokeStyle = tone(mat.base, -0.5)
  C.lineWidth = 0.8 * U
  C.beginPath(); C.ellipse(cx, yb, r, ry, 0, Math.PI, 0, true); C.stroke()
}

// ---------------------------------------------------------------- openings
// All drawn in the plane of the wall they are in: call inside onFront/onSide,
// or through the helpers below which do that for you.

function arched(x: number, y: number, w: number, h: number, arch: number): void {
  // a rectangle with an arched head; arch 0 is square, 1 a full half-round
  const r = (w / 2) * arch
  C.beginPath()
  C.moveTo(x, y + h)
  C.lineTo(x, y + r)
  if (arch > 0) C.ellipse(x + w / 2, y + r, w / 2, r, 0, Math.PI, 0)
  else C.lineTo(x + w, y)
  C.lineTo(x + w, y + h)
  C.closePath()
}

export interface DoorOpts { arch?: number; surround?: 'stone' | 'timber' | 'none'; color?: string; double?: boolean; open?: boolean }
function doorIn(w: number, h: number, o: DoorOpts): void {
  const arch = o.arch ?? 1
  const sur = o.surround ?? 'stone'
  if (sur === 'stone') {
    // dressed stone round the opening, block by block
    C.fillStyle = '#C9C2B2'
    arched(-1.7 * U, -1.7 * U, w + 3.4 * U, h + 1.7 * U, arch); C.fill()
    C.strokeStyle = 'rgba(86, 80, 68, 0.6)'
    C.lineWidth = 0.3 * U
    C.beginPath()
    for (let y = h - 2.8 * U; y > (w / 2) * arch; y -= 2.8 * U) {
      C.moveTo(-1.7 * U, y); C.lineTo(0, y)
      C.moveTo(w, y); C.lineTo(w + 1.7 * U, y)
    }
    if (arch > 0.3) {
      for (let i = 1; i < 6; i++) {
        const a = Math.PI + (i / 6) * Math.PI
        const cx = w / 2, cy = (w / 2) * arch
        C.moveTo(cx + Math.cos(a) * w / 2, cy + Math.sin(a) * (w / 2) * arch)
        C.lineTo(cx + Math.cos(a) * (w / 2 + 1.7 * U), cy + Math.sin(a) * ((w / 2) * arch + 1.7 * U))
      }
    }
    C.stroke()
  } else if (sur === 'timber') {
    C.fillStyle = TIMBER
    C.fillRect(-1.3 * U, -1.3 * U, w + 2.6 * U, h + 1.3 * U)
    C.fillStyle = 'rgba(160, 126, 84, 0.5)'
    C.fillRect(-1.3 * U, -1.3 * U, w + 2.6 * U, 0.35 * U)
  }
  // the reveal: the depth of the wall, dark
  C.fillStyle = '#1E1610'
  arched(0, 0, w, h, arch); C.fill()
  if (o.open) {
    // standing open: the dark of the room, a little warmth far inside
    C.fillStyle = fade(0, h * 0.3, 0, h, '196, 140, 70', 0, 0.2)
    arched(0, 0, w, h, arch); C.fill()
    return
  }
  // the door itself, set back, in upright planks
  C.save()
  arched(0.5 * U, 0.6 * U, w - 1 * U, h - 0.6 * U, arch); C.clip()
  const col = o.color ?? '#6A5034'
  C.fillStyle = col
  C.fillRect(0, 0, w, h)
  const pw = Math.max(1.5 * U, w / Math.max(3, Math.round(w / (2.1 * U))))
  for (let x = 0.5 * U, i = 0; x < w; x += pw, i++) {
    C.fillStyle = i % 2 ? 'rgba(255, 232, 196, 0.1)' : 'rgba(26, 16, 8, 0.14)'
    C.fillRect(x, 0, pw, h)
    C.fillStyle = 'rgba(20, 12, 6, 0.6)'
    C.fillRect(x + pw - 0.26 * U, 0, 0.26 * U, h)
  }
  if (o.double) { C.fillStyle = 'rgba(14, 8, 4, 0.8)'; C.fillRect(w / 2 - 0.25 * U, 0, 0.5 * U, h) }
  // the lintel's shadow across the head of it
  C.fillStyle = fade(0, 0, 0, h * 0.4, '10, 8, 14', 0.6, 0)
  C.fillRect(0, 0, w, h * 0.4)
  // iron straps
  C.fillStyle = '#2A2623'
  for (const y of [h * 0.3, h * 0.72]) {
    C.fillRect(0.5 * U, y, w * (o.double ? 0.36 : 0.62), 0.55 * U)
    if (o.double) C.fillRect(w - 0.5 * U - w * 0.36, y, w * 0.36, 0.55 * U)
  }
  C.restore()
  // the ring
  if (w > 5 * U) {
    C.strokeStyle = '#191614'
    C.lineWidth = 0.42 * U
    C.beginPath(); C.arc(o.double ? w / 2 + 1.3 * U : w * 0.76, h * 0.52, 0.85 * U, 0, Math.PI * 2); C.stroke()
  }
}
/** A door in a wall facing the viewer, its foot on the ground at Xc. */
export function door(Xc: number, Y: number, Z0: number, w: number, h: number, o: DoorOpts = {}): void {
  onFront(Xc - w / 2, Y, Z0 + h, () => doorIn(w, h, o))
  // the worn stone it is stepped out onto
  quad([[Xc - w / 2 - 1.2 * U, Y, Z0], [Xc + w / 2 + 1.2 * U, Y, Z0], [Xc + w / 2 + 0.4 * U, Y - 2.4 * U, Z0], [Xc - w / 2 - 2 * U, Y - 2.4 * U, Z0]], '#B9B2A2')
  quad([[Xc - w / 2 - 2 * U, Y - 2.4 * U, Z0], [Xc + w / 2 + 0.4 * U, Y - 2.4 * U, Z0], [Xc + w / 2 + 0.4 * U, Y - 2.4 * U, Z0 - 0.7 * U], [Xc - w / 2 - 2 * U, Y - 2.4 * U, Z0 - 0.7 * U]], '#8F887A')
}
/** A door in a wall facing right; `w` is measured along the wall, so it draws narrower. */
export function sideDoor(X: number, Yc: number, Z0: number, w: number, h: number, o: DoorOpts = {}): void {
  onSide(X, Yc - w / 2, Z0 + h, () => doorIn(w, h, o))
}

export type WinKind = 'shutter' | 'lancet' | 'leaded' | 'loop' | 'cross' | 'hole'
export interface WinOpts { kind?: WinKind; color?: string; lit?: boolean; wood?: boolean }
function windowIn(w: number, h: number, o: WinOpts): void {
  const kind = o.kind ?? 'shutter'
  if (kind === 'loop' || kind === 'cross') {
    // an arrow loop: a slit splayed in stone, with a cross-slit for the crossbow
    C.fillStyle = 'rgba(214, 208, 194, 0.7)'
    C.fillRect(-0.8 * U, -0.8 * U, w + 1.6 * U, h + 1.6 * U)
    C.fillStyle = '#15110D'
    C.fillRect(w * 0.3, 0, w * 0.4, h)
    if (kind === 'cross') C.fillRect(-0.4 * U, h * 0.36, w + 0.8 * U, h * 0.16)
    return
  }
  const arch = kind === 'lancet' || kind === 'leaded' ? 1 : 0
  // a pale reveal, so the opening sits in the wall
  const wood = kind === 'shutter' || o.wood
  C.fillStyle = wood ? TIMBER : '#CBC4B4'
  arched(-0.9 * U, -0.9 * U, w + 1.8 * U, h + 1.6 * U, arch); C.fill()
  // the dark of the room
  const g = C.createLinearGradient(0, 0, 0, h)
  g.addColorStop(0, '#120E0C')
  g.addColorStop(1, o.lit ? '#6A4A26' : '#2C2620')
  C.fillStyle = g
  arched(0, 0, w, h, arch); C.fill()
  if (kind === 'leaded') {
    // small panes in lead, with the sky in one corner of them
    C.fillStyle = 'rgba(132, 160, 176, 0.4)'
    arched(0, 0, w, h, arch); C.fill()
    C.fillStyle = 'rgba(226, 238, 242, 0.42)'
    C.beginPath(); C.moveTo(0, h * 0.5); C.lineTo(w * 0.6, (w / 2) * 0.5); C.lineTo(w * 0.2, (w / 2) * 0.4); C.lineTo(0, h * 0.3); C.closePath(); C.fill()
    C.strokeStyle = 'rgba(30, 30, 30, 0.75)'
    C.lineWidth = 0.26 * U
    C.beginPath()
    for (let x = 1.3 * U; x < w; x += 1.3 * U) { C.moveTo(x, 0); C.lineTo(x, h) }
    for (let y = 1.4 * U; y < h; y += 1.4 * U) { C.moveTo(0, y); C.lineTo(w, y) }
    C.stroke()
  } else if (kind !== 'hole') {
    // a cross of glazing bars: what makes it a window and not a hole
    C.strokeStyle = kind === 'shutter' ? 'rgba(124, 96, 64, 0.9)' : 'rgba(40, 34, 28, 0.9)'
    C.lineWidth = 0.42 * U
    C.beginPath()
    C.moveTo(w / 2, arch ? w * 0.18 : 0); C.lineTo(w / 2, h)
    C.moveTo(0, h * 0.52); C.lineTo(w, h * 0.52)
    C.stroke()
  }
  // the head of the opening shades the top of it
  C.fillStyle = fade(0, 0, 0, h * 0.45, '8, 6, 10', 0.5, 0)
  arched(0, 0, w, h, arch); C.fill()
  // a sill, catching the light
  C.fillStyle = wood ? TIMBER_LIT : '#D8D1C1'
  C.fillRect(-1.2 * U, h + 0.3 * U, w + 2.4 * U, 0.8 * U)
  C.fillStyle = 'rgba(20, 16, 12, 0.3)'
  C.fillRect(-1.2 * U, h + 1.1 * U, w + 2.4 * U, 0.5 * U)
  if (kind === 'shutter') {
    // board shutters folded back either side, painted
    const col = o.color ?? '#6E5A40'
    const sw = w * 0.5
    for (const x of [-sw - 1 * U, w + 1 * U]) {
      C.fillStyle = col
      C.fillRect(x, -0.3 * U, sw, h + 0.6 * U)
      C.fillStyle = 'rgba(255, 244, 220, 0.16)'
      C.fillRect(x, -0.3 * U, sw, 0.4 * U)
      C.fillStyle = 'rgba(16, 12, 8, 0.4)'
      C.fillRect(x + sw * 0.5 - 0.15 * U, -0.3 * U, 0.3 * U, h + 0.6 * U)
      C.fillRect(x, h * 0.25, sw, 0.36 * U)
      C.fillRect(x, h * 0.75, sw, 0.36 * U)
    }
  }
}
/** A window in a wall facing the viewer, centred on Xc with its head at Ztop. */
export function win(Xc: number, Y: number, Ztop: number, w: number, h: number, o: WinOpts = {}): void {
  onFront(Xc - w / 2, Y, Ztop, () => windowIn(w, h, o))
}
/** A window in a wall facing right. */
export function sideWin(X: number, Yc: number, Ztop: number, w: number, h: number, o: WinOpts = {}): void {
  onSide(X, Yc - w / 2, Ztop, () => windowIn(w, h, o))
}

/** A painted board under the eaves, in the village's colours — how a house says whose it is. */
export function fascia(X0: number, X1: number, Y: number, Z: number, h: number, col: string, dark: string): void {
  onFront(X0, Y, Z, () => {
    const w = X1 - X0
    C.fillStyle = col
    C.fillRect(0, 0, w, h)
    C.fillStyle = 'rgba(255, 250, 236, 0.22)'
    C.fillRect(0, 0, w, h * 0.22)
    C.fillStyle = dark
    C.fillRect(0, h * 0.74, w, h * 0.26)
    C.fillStyle = 'rgba(12, 10, 20, 0.42)' // the eave's shadow on it
    C.fillRect(0, 0, w, h * 0.3)
  })
}
export function fasciaSide(X: number, Y0: number, Y1: number, Z: number, h: number, dark: string): void {
  onSide(X, Y0, Z, () => {
    C.fillStyle = dark
    C.fillRect(0, 0, Y1 - Y0, h)
    C.fillStyle = 'rgba(14, 12, 26, 0.4)'
    C.fillRect(0, 0, Y1 - Y0, h)
  })
}

/** A cloth banner hung flat on a wall facing the viewer. */
export function hanging(Xc: number, Y: number, Ztop: number, w: number, h: number, col: string, dark: string, charge?: (w: number, h: number) => void): void {
  onFront(Xc - w / 2, Y, Ztop, () => {
    C.fillStyle = 'rgba(14, 12, 24, 0.3)'
    C.beginPath(); C.moveTo(0.8 * U, 0.6 * U); C.lineTo(w + 0.8 * U, 0.6 * U); C.lineTo(w + 0.8 * U, h); C.lineTo(w / 2 + 0.8 * U, h + w * 0.34); C.lineTo(0.8 * U, h); C.closePath(); C.fill()
    C.fillStyle = col
    C.beginPath(); C.moveTo(0, 0); C.lineTo(w, 0); C.lineTo(w, h); C.lineTo(w / 2, h + w * 0.3); C.lineTo(0, h); C.closePath(); C.fill()
    C.fillStyle = dark
    C.fillRect(w * 0.62, 0, w * 0.38, h * 0.96)
    C.fillStyle = 'rgba(255, 250, 236, 0.18)'
    C.fillRect(0, 0, w * 0.22, h * 0.96)
    C.fillStyle = TIMBER_DARK
    C.fillRect(-0.8 * U, -0.7 * U, w + 1.6 * U, 0.9 * U)
    if (charge) charge(w, h)
  })
}

// ---------------------------------------------------------------- chimneys

/**
 * A stack standing through the ridge of a roof. (Xc, Yc) is where it stands;
 * Zr the height of the ridge there, `slope` the roof's rise over run, so that
 * its foot follows the roof instead of floating on it.
 */
export function chimney(Xc: number, Yc: number, Zr: number, slope: number, w: number, d: number, h: number, mat: Mat = RUBBLE): void {
  const x0 = Xc - w / 2, x1 = Xc + w / 2, y0 = Yc - d / 2, y1 = Yc + d / 2
  const zf = Zr - (d / 2) * slope, zt = Zr + h
  // its shadow down the roof, falling away from the sun
  C.fillStyle = 'rgba(18, 16, 30, 0.3)'
  C.beginPath()
  C.moveTo(px(x1, y0), py(y0, zf)); C.lineTo(px(x1 + h * 0.8, y0 - 2 * U), py(y0 - 2 * U, zf - 2 * U * slope - h * 0.12))
  C.lineTo(px(x1 + h * 0.8, y0 - 2 * U) - w * 0.7, py(y0 - 2 * U, zf - 2 * U * slope - h * 0.12) + 1.6 * U); C.lineTo(px(x0, y0), py(y0, zf) + 0.8 * U)
  C.closePath(); C.fill()
  face([[x1, y0, zf], [x1, Yc, Zr], [x1, y1, zf], [x1, y1, zt], [x1, y0, zt]], [x1, y0, zt], [0, 1, 0], [0, 0, -1], d, zt - zf,
    mat.base, lightOn(1, 0, 0), mat.paint)
  face([[x0, y0, zf], [x1, y0, zf], [x1, y0, zt], [x0, y0, zt]], [x0, y0, zt], [1, 0, 0], [0, 0, -1], w, zt - zf,
    mat.base, lightOn(0, -1, 0), mat.paint, (fw, fh) => {
      C.fillStyle = fade(0, 0, fw, 0, '255, 240, 204', 0.16, 0)
      C.fillRect(0, 0, fw, fh)
      C.fillStyle = fade(0, 0, 0, 3 * U, '20, 16, 14', 0.5, 0) // soot at the top
      C.fillRect(0, 0, fw, 3 * U)
    })
  // a capping course, oversailing
  box(x0 - 0.7 * U, x1 + 0.7 * U, y0 - 0.7 * U, y1 + 0.7 * U, zt, zt + 1.2 * U, '#B4AD9E')
  // the black of the flue
  quad([[x0 + 0.4 * U, y0 + 0.4 * U, zt + 1.2 * U], [x1 - 0.4 * U, y0 + 0.4 * U, zt + 1.2 * U], [x1 - 0.4 * U, y1 - 0.4 * U, zt + 1.2 * U], [x0 + 0.4 * U, y1 - 0.4 * U, zt + 1.2 * U]], '#1C1714')
}

// ---------------------------------------------------------------- props
// The clutter that says somebody works here. Each stands on the ground at (X, Y).

export function barrel(X: number, Y: number, r = 2.6, h = 5.6): void {
  const cx = px(X, Y), yb = py(Y, 0), yt = py(Y, h * U)
  const rr = r * U, ry = rr * 0.38
  C.fillStyle = 'rgba(20, 24, 16, 0.25)'
  C.beginPath(); C.ellipse(cx + rr * 0.7, yb + 0.4 * U, rr * 1.3, ry * 1.2, 0, 0, Math.PI * 2); C.fill()
  const g = C.createLinearGradient(cx - rr, 0, cx + rr, 0)
  g.addColorStop(0, '#6E5536'); g.addColorStop(0.3, '#9A7A50'); g.addColorStop(1, '#4A3722')
  C.fillStyle = g
  C.beginPath()
  C.moveTo(cx - rr, yt)
  C.quadraticCurveTo(cx - rr * 1.16, (yt + yb) / 2, cx - rr, yb)
  C.ellipse(cx, yb, rr, ry, 0, Math.PI, 0, true)
  C.quadraticCurveTo(cx + rr * 1.16, (yt + yb) / 2, cx + rr, yt)
  C.closePath(); C.fill()
  C.strokeStyle = '#2C2622'
  C.lineWidth = 0.6 * U
  for (const k of [0.22, 0.76]) {
    const y = yt + (yb - yt) * k
    C.beginPath(); C.ellipse(cx, y, rr * 1.06, ry, 0, Math.PI, 0, true); C.stroke()
  }
  C.fillStyle = '#7C6040'
  C.beginPath(); C.ellipse(cx, yt, rr, ry, 0, 0, Math.PI * 2); C.fill()
  C.strokeStyle = 'rgba(40, 28, 16, 0.6)'
  C.lineWidth = 0.3 * U
  C.beginPath(); C.ellipse(cx, yt, rr * 0.72, ry * 0.72, 0, 0, Math.PI * 2); C.stroke()
}
export function crate(X: number, Y: number, s = 5, h = 4.4): void {
  const S = s * U, H = h * U
  C.fillStyle = 'rgba(20, 24, 16, 0.25)'
  C.beginPath(); C.ellipse(px(X + S * 0.7, Y), py(Y, 0) + 0.3 * U, S * 0.9, S * 0.3, 0, 0, Math.PI * 2); C.fill()
  box(X - S / 2, X + S / 2, Y, Y + S * 0.8, 0, H, '#8A6E4A')
  onFront(X - S / 2, Y, H, () => {
    C.strokeStyle = 'rgba(40, 28, 16, 0.6)'
    C.lineWidth = 0.36 * U
    C.strokeRect(0.3 * U, 0.3 * U, S - 0.6 * U, H - 0.6 * U)
    C.beginPath(); C.moveTo(0.3 * U, 0.3 * U); C.lineTo(S - 0.3 * U, H - 0.3 * U); C.stroke()
  })
}
export function sack(X: number, Y: number, s = 3): void {
  const cx = px(X, Y), cy = py(Y, 0), r = s * U
  C.fillStyle = 'rgba(20, 24, 16, 0.22)'
  C.beginPath(); C.ellipse(cx + r * 0.6, cy + 0.2 * U, r * 1.2, r * 0.4, 0, 0, Math.PI * 2); C.fill()
  C.fillStyle = '#A8946A'
  C.beginPath(); C.ellipse(cx, cy - r * 0.8, r, r * 0.9, 0.15, 0, Math.PI * 2); C.fill()
  C.fillStyle = 'rgba(244, 232, 196, 0.4)'
  C.beginPath(); C.ellipse(cx - r * 0.3, cy - r * 1.1, r * 0.5, r * 0.4, 0.15, 0, Math.PI * 2); C.fill()
  C.fillStyle = '#8A7650'
  C.beginPath(); C.ellipse(cx + r * 0.1, cy - r * 1.7, r * 0.34, r * 0.24, 0.2, 0, Math.PI * 2); C.fill()
}
/** A stack of split logs, ends toward you. */
export function woodpile(X: number, Y: number, cols = 4, rows = 3): void {
  const r = 1.5 * U
  C.fillStyle = 'rgba(20, 24, 16, 0.24)'
  C.beginPath(); C.ellipse(px(X + cols * r * 1.3, Y), py(Y, 0) + 0.3 * U, cols * r * 1.4, r * 1.2, 0, 0, Math.PI * 2); C.fill()
  // the length of the logs, running back
  quad([[X + cols * r * 2, Y, 0], [X + cols * r * 2, Y + 7 * U, 0], [X + cols * r * 2, Y + 7 * U, rows * r * 1.8], [X + cols * r * 2, Y, rows * r * 1.8]], '#4A3622')
  quad([[X, Y, rows * r * 1.8], [X + cols * r * 2, Y, rows * r * 1.8], [X + cols * r * 2, Y + 7 * U, rows * r * 1.8], [X, Y + 7 * U, rows * r * 1.8]], '#6C5234')
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols - (j % 2); i++) {
      const cx = px(X + r + i * r * 2 + (j % 2) * r, Y), cy = py(Y, r + j * r * 1.75)
      C.fillStyle = '#4E3A26'
      C.beginPath(); C.arc(cx, cy, r, 0, Math.PI * 2); C.fill()
      C.fillStyle = tone('#C6A478', (R() - 0.5) * 0.3)
      C.beginPath(); C.arc(cx, cy, r * 0.74, 0, Math.PI * 2); C.fill()
      C.strokeStyle = 'rgba(110, 82, 50, 0.6)'
      C.lineWidth = 0.22 * U
      C.beginPath(); C.arc(cx, cy, r * 0.38, 0, Math.PI * 2); C.stroke()
    }
  }
}
export function haystack(X: number, Y: number, r = 5): void {
  const cx = px(X, Y), cy = py(Y, 0), rr = r * U
  C.fillStyle = 'rgba(20, 24, 16, 0.24)'
  C.beginPath(); C.ellipse(cx + rr * 0.6, cy + 0.3 * U, rr * 1.3, rr * 0.4, 0, 0, Math.PI * 2); C.fill()
  const g = C.createLinearGradient(cx - rr, 0, cx + rr, 0)
  g.addColorStop(0, '#D2B870'); g.addColorStop(0.4, '#C2A65E'); g.addColorStop(1, '#8E7438')
  C.fillStyle = g
  C.beginPath()
  C.moveTo(cx - rr, cy)
  C.quadraticCurveTo(cx - rr * 1.05, cy - rr * 1.3, cx, cy - rr * 1.55)
  C.quadraticCurveTo(cx + rr * 1.05, cy - rr * 1.3, cx + rr, cy)
  C.ellipse(cx, cy, rr, rr * 0.3, 0, 0, Math.PI)
  C.closePath(); C.fill()
  C.strokeStyle = 'rgba(100, 78, 34, 0.5)'
  C.lineWidth = 0.3 * U
  C.beginPath()
  for (let i = 0; i < 9; i++) {
    const a = cx - rr * 0.8 + R() * rr * 1.6
    C.moveTo(a, cy - R() * rr * 1.2); C.lineTo(a + (R() - 0.5) * U, cy - R() * rr * 0.3)
  }
  C.stroke()
}
/** A length of post-and-rail fence from (X0, Y0) to (X1, Y1). */
export function fence(X0: number, Y0: number, X1: number, Y1: number, h = 5): void {
  const n = Math.max(2, Math.round(Math.hypot(X1 - X0, Y1 - Y0) / (7 * U)))
  for (const k of [0.45, 0.85]) line([X0, Y0, h * U * k], [X1, Y1, h * U * k], '#6E5638', 0.9 * U)
  for (let i = 0; i <= n; i++) {
    const X = X0 + (X1 - X0) * i / n, Y = Y0 + (Y1 - Y0) * i / n
    line([X, Y, 0], [X, Y, h * U], '#5A452C', 1.2 * U)
    line([X - 0.3 * U, Y, 0.4 * U], [X - 0.3 * U, Y, h * U], 'rgba(170, 138, 92, 0.6)', 0.3 * U)
  }
}
/** A patch of something flat on the ground: paving, a pool, spilled straw. */
export function groundPatch(X: number, Y: number, rx: number, ry: number, fill: string): void {
  C.fillStyle = fill
  C.beginPath(); C.ellipse(px(X, Y), py(Y, 0), rx, ry, 0, 0, Math.PI * 2); C.fill()
}
/** Ivy, or a rose, climbing a wall facing the viewer from the ground at X. */
export function creeper(X: number, Y: number, w: number, h: number): void {
  const n = Math.round((w * h) / (2.6 * U * U))
  for (let i = 0; i < n; i++) {
    const t = R()
    const lx = X + (R() - 0.5) * w * (1 - t * 0.5), lz = t * h
    C.fillStyle = pick(['#4C6A38', '#5E7E44', '#3E5A30', '#6E8E50'])
    C.beginPath(); C.ellipse(px(lx, Y), py(Y, lz), (0.7 + R() * 0.7) * U, (0.5 + R() * 0.5) * U, R() * 3, 0, Math.PI * 2); C.fill()
  }
}

export { TIMBER, TIMBER_LIT, TIMBER_DARK, tone }

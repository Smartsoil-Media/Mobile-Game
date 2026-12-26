// Buildings: the body painted once, kept, and copied to the screen.
//
// A building is the most expensive thing in the meadow to paint — every stone
// and roof tile is laid one at a time — and almost none of it ever changes. So
// each building keeps a canvas of its own holding everything about it that
// stands still (buildings.ts calls that the STILL layer), painted at exactly
// the size it appears on screen. A frame copies those pixels and then draws the
// few things that move — a flag, smoke, a mill's sails — straight over the top.
//
// The body is painted again only when the building itself changes (it is
// finished, the age turns, someone climbs the tower) or when the zoom comes to
// rest somewhere new. Until then the old picture is stretched to fit, and the
// repainting is spread over the frames that follow, so twenty buildings coming
// due together cost a few milliseconds a frame rather than one long stall.
//
// Units, trees and the like share an atlas (atlas.ts) because there are a
// great many of them and they are cheap to repaint. Buildings are the reverse,
// which is why they are kept apart: the atlas can be thrown away and rebuilt
// in a frame, and a village cannot.

export interface Hall {
  c: HTMLCanvasElement
  /** device pixels per world unit it was painted at */
  res: number
  /** device pixels from the canvas's corner to the building's ground point */
  l: number
  u: number
  w: number
  h: number
  sig: string
  seen: number
  /** the frame it was first found out of date, or 0 while it is current */
  late: number
}

const CAP = 4                 // never painted finer than this, as with the atlas
const SETTLE = 10             // frames the zoom must hold still before repainting at it
const BUDGET_MS = 2           // repainting stops for the frame once it has cost this: one body, as a rule
const PATIENCE = 45           // frames an out-of-date body will wait for a quiet moment
const BUDGET_PX = 12e6        // every body together: 48 MB of canvas
const MEASURE = 190           // half-width of the measuring canvas, in world units

const halls = new Map<number, Hall>()
const boxes = new Map<string, [number, number, number, number] | null>()
let scratch: CanvasRenderingContext2D | null = null
let target = 0                // the scale bodies are being painted at
let lastScale = 0
let steady = 0
let frame = 0
let spent = 0                 // ms of painting this frame
let pixels = 0
let painted = 0
let hold = false              // is something heavier going on this frame?

/**
 * Call once at the top of a frame with the scale the world is being drawn at.
 * `busy` says the frame already has heavy work in it (the ground repainting
 * for a new zoom): bodies that are only out of date wait it out.
 */
export function hallsFrame(scale: number, busy = false): void {
  frame++
  spent = 0
  painted = 0
  hold = busy
  if (scale === lastScale) steady++
  else { steady = 0; lastScale = scale }
  const exact = Math.min(scale, CAP)
  if (target === 0 || steady >= SETTLE) target = exact
}

/** Now and then: let go of the bodies of buildings that are no longer standing. */
export function hallsSweep(standing: (id: number) => boolean): void {
  for (const [id, h] of halls) if (!standing(id)) drop(id, h)
}

function drop(id: number, h: Hall): void {
  pixels -= h.w * h.h
  h.c.width = h.c.height = 0 // hand the memory back now rather than whenever
  halls.delete(id)
}

/** Has building `id` a body painted for the present zoom? */
export function hallKept(id: number): boolean { return halls.get(id)?.res === target }

/**
 * Is there time and room to paint a body nobody has asked for yet? Only in a
 * frame that has painted none, with nothing heavier going on — and only while
 * there is room to spare, or getting one ready would push another out, which
 * would then be the one to get ready, and so on for ever.
 */
export function hallsIdle(): boolean { return painted === 0 && !hold && pixels < BUDGET_PX * 0.7 }

/**
 * Have a body's paint actually laid down now. A browser is free to note what
 * was drawn to a canvas and do the work when the canvas is first looked at —
 * which, for a body painted ahead of time, is the very frame it was painted
 * ahead of time to spare. Copying a pixel out of it settles the matter.
 */
let tick: HTMLCanvasElement | null = null
export function hallSettle(h: Hall): void {
  if (!tick) tick = document.createElement('canvas')
  tick.width = tick.height = 1 // also forgets the last body it was shown
  tick.getContext('2d')?.drawImage(h.c, 0, 0, 1, 1, 0, 0, 1, 1)
}

/** A new world has been dealt: none of the old pictures belong to it. */
export function hallsClear(): void {
  for (const [id, h] of halls) drop(id, h)
  pixels = 0
}

export function hallsStats(): { halls: number; mp: number; painted: number; ms: number; res: number } {
  return { halls: halls.size, mp: +(pixels / 1e6).toFixed(2), painted, ms: +spent.toFixed(2), res: target }
}

// How far a look reaches from its ground point: [left, up, right, down] in
// world units. Found by painting it once, small, and seeing where the paint
// went. Null if it ran off the measuring canvas, and so can't be kept.
function measure(look: string, paint: (g: CanvasRenderingContext2D) => void): [number, number, number, number] | null {
  const known = boxes.get(look)
  if (known !== undefined) return known
  let box: [number, number, number, number] | null = [MEASURE - 4, MEASURE * 1.5 - 4, MEASURE - 4, MEASURE * 0.5 - 4]
  if (!scratch) {
    const c = document.createElement('canvas')
    c.width = c.height = MEASURE * 2
    scratch = c.getContext('2d', { willReadFrequently: true })
  }
  if (scratch) {
    const g = scratch, S = MEASURE * 2, oy = MEASURE * 1.5
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, S, S)
    g.setTransform(1, 0, 0, 1, MEASURE, oy)
    paint(g)
    try {
      const d = g.getImageData(0, 0, S, S).data
      let x0 = S, y0 = S, x1 = -1, y1 = -1
      for (let y = 0; y < S; y++) {
        const row = y * S * 4 + 3
        for (let x = 0; x < S; x++) {
          if (d[row + x * 4] > 6) {
            if (x < x0) x0 = x
            if (x > x1) x1 = x
            if (y < y0) y0 = y
            if (y > y1) y1 = y
          }
        }
      }
      if (x1 >= 0 && x0 > 0 && y0 > 0 && x1 < S - 1 && y1 < S - 1) {
        box = [MEASURE - x0 + 2, oy - y0 + 2, x1 + 1 - MEASURE + 2, y1 + 1 - oy + 2]
      } else if (x1 >= 0) box = null
    } catch { /* a refused read: keep the generous box */ }
  }
  boxes.set(look, box)
  return box
}

// make room for `need` more pixels by letting go of whatever is off screen,
// longest unseen first
function makeRoom(need: number): void {
  while (pixels + need > BUDGET_PX) {
    let oldest = -1, when = frame - 1
    for (const [id, h] of halls) if (h.seen < when) { when = h.seen; oldest = id }
    if (oldest < 0) return // everything left is on screen: over budget it is
    drop(oldest, halls.get(oldest)!)
  }
}

/**
 * The body of building `id`. `look` names everything that decides its shape
 * and `sig` everything that decides its picture (the look, and whose it is);
 * `paint` draws its still layer about the origin.
 *
 * Returns null only for a building too big to measure, which the caller then
 * paints the long way. Otherwise there is always a picture to show: it may be
 * one frame or a few behind the building's present state, or painted for a
 * different zoom — compare `res` with the scale being drawn at and stretch.
 */
export function hallBody(id: number, look: string, sig: string,
                         paint: (g: CanvasRenderingContext2D) => void, prompt = false): Hall | null {
  const have = halls.get(id)
  if (have && have.sig === sig && have.res === target) { have.seen = frame; have.late = 0; return have }
  // One that is merely out of date can wait its turn — for this frame's budget,
  // and for a moment when the ground isn't repainting too, though not for ever.
  // One that isn't there at all is painted now whatever the hour: the
  // alternative is to paint it straight to the screen, which costs exactly as
  // much and keeps nothing.
  // (`prompt` is for a picture that must never be seen out of date at all: the
  // ghost of a building in hand, which becomes a different building entirely.)
  if (have && !(prompt && have.sig !== sig)) {
    if (!have.late) have.late = frame
    if (spent >= BUDGET_MS || (hold && frame - have.late < PATIENCE)) { have.seen = frame; return have }
  }
  const t0 = performance.now()
  const box = measure(look, paint)
  if (!box) return null
  const res = target
  const l = Math.ceil(box[0] * res), u = Math.ceil(box[1] * res)
  const w = l + Math.ceil(box[2] * res), h = u + Math.ceil(box[3] * res)
  if (w < 1 || h < 1) return null
  let c: HTMLCanvasElement
  if (have) {
    have.seen = frame // or making room below might let go of the very one being repainted
    pixels -= have.w * have.h
    c = have.c
  } else c = document.createElement('canvas')
  makeRoom(w * h)
  c.width = w; c.height = h // also wipes it
  const g = c.getContext('2d')
  if (!g) { if (have) halls.delete(id); return null }
  g.setTransform(res, 0, 0, res, l, u)
  paint(g)
  pixels += w * h
  painted++
  spent += performance.now() - t0
  const made: Hall = { c, res, l, u, w, h, sig, seen: frame, late: 0 }
  halls.set(id, made)
  return made
}

// The sprite atlas.
//
// Almost everything standing in the meadow is a few dozen vector paths, and
// almost none of it changes from one frame to the next: a tree is the same
// tree, a swordsman mid-stride looks like every other swordsman mid-stride.
// Painting those paths afresh sixty times a second is where the frame went.
//
// So each distinct picture is painted ONCE, into a cell of a big offscreen
// page, and after that a sprite on screen is a single drawImage out of it.
// Pages rather than one canvas per sprite, because a phone browser counts
// canvases against a fixed memory allowance and batches draws that share a
// source.
//
// The pages are painted at exactly the scale the screen is showing, so putting
// a sprite down is a straight copy of pixels: nothing is resampled, which is
// both the sharpest a sprite can be and the cheapest way to draw one. While a
// pinch is in progress the existing pictures are stretched to fit; once the
// zoom has come to rest the atlas is emptied and refills at the new scale as
// things are drawn again.

export interface Sprite {
  page: HTMLCanvasElement
  sx: number; sy: number; sw: number; sh: number // the cell, in page pixels
  l: number; u: number                            // origin inside it, in page pixels
  ox: number; oy: number                          // ...and in world units
  w: number; h: number                            // its size, in world units
  pen: CanvasRenderingContext2D                   // the page's own context, for repainting
}

const PAGE = 2048          // pixels a side
const MAX_PAGES = 4        // 64 MB of pixels at the very most; one or two in practice
const SHELF = 8            // shelves come in multiples of this height
const CAP = 4              // never bake finer than this many pixels per world unit
const BUCKETS = [1, 1.5, 2, 2.5, 3, 4]
const SETTLE = 10          // frames the zoom must hold still before we commit to it
// A bake costs about what painting the thing live would have, and anything
// not baked this frame is painted live this frame anyway — so there is nothing
// to be saved by rationing them. This is only a stop on something going wrong.
const BAKES_PER_FRAME = 1200

interface Shelf { page: number; y: number; h: number; x: number }
interface Page { c: HTMLCanvasElement; g: CanvasRenderingContext2D; y: number }

let res = 0
let lastScale = 0
let still = 0
// If the atlas fills and has to be emptied twice in quick succession, the
// scene simply holds more pictures than there is room for at this sharpness.
// Rather than empty it over and over — repainting everything each time, which
// is the very cost it exists to avoid — it steps down to a coarser bake.
let thrift = 1          // 1, 0.75, 0.5: the share of full sharpness we can afford
let frameNo = 0
let lastFull = -1e9
const sprites = new Map<number, Sprite>()
const pages: Page[] = []
let shelves: Shelf[] = []
let bakesLeft = BAKES_PER_FRAME
let resetThisFrame = false
let generation = 0

/** Pixels per world unit the atlas is currently painted at. */
export function atlasRes(): number { return res }

/** How full the atlas is — for the debug readout and the playtest. */
export function atlasStats(): { sprites: number; pages: number; res: number; thrift: number; ink: number; bySlot: Record<number, [number, number]> } {
  // ink: pixels actually inside cells, as a share of the pages opened
  let ink = 0
  const bySlot: Record<number, [number, number]> = {}
  for (const [key, s] of sprites) {
    const px = (s.sw + 2) * (s.sh + 2)
    ink += px
    const slot = Math.floor(key / (1 << 20))
    const at = bySlot[slot] ?? (bySlot[slot] = [0, 0])
    at[0]++; at[1] += Math.round(px / 1000)
  }
  let open = 0
  for (const p of pages) open += p.y > 0 ? PAGE * PAGE : 0
  return { sprites: sprites.size, pages: pages.length, res, thrift, ink: open ? +(ink / open).toFixed(2) : 0, bySlot }
}

/**
 * Counts every time the atlas is emptied. Sprites handed out before a reset
 * point at cells that have since been repainted, so anyone holding some
 * across a call to sprite() checks this to know whether to ask again.
 */
export function atlasGeneration(): number { return generation }

function clearAll(): void {
  generation++
  sprites.clear()
  shelves = []
  for (const p of pages) {
    p.g.setTransform(1, 0, 0, 1, 0, 0)
    p.g.clearRect(0, 0, PAGE, PAGE)
    p.y = 0
  }
}

/**
 * Called once at the top of every frame with the scale the world is being
 * drawn at, in device pixels per world unit. Decides what scale to bake at.
 *
 * A zoom at rest gets an atlas at exactly that scale. A zoom in motion keeps
 * whatever it has and stretches it — rebuilding every frame of a pinch would be
 * all cost and no benefit — unless it has moved so far that the stretch would
 * show, in which case it steps to a coarse rung until the fingers stop.
 */
export function atlasFrame(scale: number): void {
  bakesLeft = BAKES_PER_FRAME
  resetThisFrame = false
  frameNo++
  if (scale === lastScale) still++
  else { still = 0; lastScale = scale }
  const exact = Math.min(scale, CAP) * thrift
  if (res === 0) { res = exact; return }
  if (still >= SETTLE) {
    if (res !== exact) { res = exact; clearAll() }
  } else if (scale > res * 1.3 || scale < res * 0.72) {
    res = BUCKETS.find(b => b >= scale * 0.92) ?? CAP
    clearAll()
  }
}

function alloc(w: number, h: number): { page: Page; x: number; y: number } | null {
  if (w > PAGE || h > PAGE) return null
  const sh = Math.ceil(h / SHELF) * SHELF
  for (const s of shelves) {
    if (s.h === sh && s.x + w <= PAGE) {
      const x = s.x
      s.x += w
      return { page: pages[s.page], x, y: s.y }
    }
  }
  for (let i = 0; i < MAX_PAGES; i++) {
    let p = pages[i]
    if (!p) {
      const c = document.createElement('canvas')
      c.width = c.height = PAGE
      const g = c.getContext('2d')
      if (!g) return null
      p = pages[i] = { c, g, y: 0 }
    }
    if (p.y + sh <= PAGE) {
      const s: Shelf = { page: i, y: p.y, h: sh, x: w }
      p.y += sh
      shelves.push(s)
      return { page: p, x: 0, y: s.y }
    }
  }
  return null
}

/**
 * The sprite for `key`, painting it first if this is the first time it has
 * been asked for. The box is how far the picture reaches from its origin, in
 * world units: `left` and `up` are distances, so all four are positive.
 * `paint` draws it around (0, 0).
 *
 * Returns null when there is nowhere to put it this frame; the caller then
 * paints live, which is always correct, merely slower.
 */
export function sprite(key: number, left: number, up: number, right: number, down: number,
                       paint: (g: CanvasRenderingContext2D) => void): Sprite | null {
  const hit = sprites.get(key)
  if (hit) return hit
  if (bakesLeft <= 0) return null
  const l = Math.ceil(left * res), u = Math.ceil(up * res)
  const sw = l + Math.ceil(right * res), sh = u + Math.ceil(down * res)
  // a pixel of gutter all round, so a neighbour never bleeds in when scaled
  let at = alloc(sw + 2, sh + 2)
  if (!at) {
    // Full. Start again rather than track what could be evicted: everything
    // on screen comes straight back, and whatever isn't was the dead weight.
    if (resetThisFrame) return null
    resetThisFrame = true
    if (frameNo - lastFull < 600 && thrift > 0.5) {
      thrift -= 0.25
      res = Math.min(lastScale, CAP) * thrift
    }
    lastFull = frameNo
    clearAll()
    at = alloc(sw + 2, sh + 2)
    if (!at) return null
  }
  bakesLeft--
  const g = at.page.g
  g.save()
  g.beginPath()
  g.rect(at.x, at.y, sw + 2, sh + 2)
  g.clip()
  g.translate(at.x + 1 + l, at.y + 1 + u)
  g.scale(res, res)
  paint(g)
  g.restore()
  const made: Sprite = {
    page: at.page.c, sx: at.x + 1, sy: at.y + 1, sw, sh, l, u,
    ox: l / res, oy: u / res, w: sw / res, h: sh / res, pen: g,
  }
  sprites.set(key, made)
  return made
}

/**
 * Paint over a sprite that already has its cell — for the few things whose
 * picture does change (a flag stirring, smoke rising) but slowly enough that
 * redrawing it a handful of times a second is plenty. Do this before any
 * sprite is put down in the frame, like any other bake.
 */
export function repaint(s: Sprite, paint: (g: CanvasRenderingContext2D) => void): void {
  const g = s.pen
  g.save()
  g.beginPath()
  g.rect(s.sx - 1, s.sy - 1, s.sw + 2, s.sh + 2)
  g.clip()
  g.clearRect(s.sx - 1, s.sy - 1, s.sw + 2, s.sh + 2)
  g.translate(s.sx + s.l, s.sy + s.u)
  g.scale(res, res)
  paint(g)
  g.restore()
}

/** Empty the atlas — a new world has been dealt and none of the old pictures belong to it. */
export function atlasClear(): void { thrift = 1; lastFull = -1e9; res = 0; clearAll() }

/** Put a sprite down with its origin at (x, y), in whatever space the context is in. */
export function blit(ctx: CanvasRenderingContext2D, s: Sprite, x: number, y: number): void {
  ctx.drawImage(s.page, s.sx, s.sy, s.sw, s.sh, x - s.ox, y - s.oy, s.w, s.h)
}

/**
 * Put a sprite down with its origin on device pixel (X, Y). The context must
 * be untransformed. `k` is how much bigger the screen's scale is than the
 * atlas's: exactly 1 whenever the zoom is at rest, and then this is a plain
 * copy of the cell.
 */
export function stamp(ctx: CanvasRenderingContext2D, s: Sprite, X: number, Y: number, k: number): void {
  if (k === 1) ctx.drawImage(s.page, s.sx, s.sy, s.sw, s.sh, X - s.l, Y - s.u, s.sw, s.sh)
  else ctx.drawImage(s.page, s.sx, s.sy, s.sw, s.sh, X - s.l * k, Y - s.u * k, s.sw * k, s.sh * k)
}

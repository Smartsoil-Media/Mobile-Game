// Bootstrap: canvas sizing, fixed-timestep loop, glue, test hooks.
import { Game, Kind, Buildable, Ent, BUILDINGS, checksum } from './data'
import { createGame, resetGame, spawn, canPlaceAt, placementCells, gateSnap, wallsUnderGate, fogIndex } from './world'
import { findPath, inWater } from './nav'
import { update } from './sim'
import { render, skip as renderSkip, frameStats } from './render'
import { atlasStats } from './atlas'
import { hallsStats } from './halls'
import { groundStats } from './ground'
import { attachInput, clampCamera, selectArmy, snapPlace, commandMove, beginMuster, plantMuster } from './input'
import * as sprites from './sprites'
import { record as recordCmds, applyCmd, issue as issueCmd, stepOne, setLink, resetNet,
  matchTick, matchTurn, desyncedAt, Cmd } from './net'
import { initUI, syncUI } from './ui'
import { unlockAudio, listenFrom, drainSfx, sfx, setMuted, setVolume, audioReady, muted, heardSfx, clearHeard, sfxProbe } from './audio'

const canvas = document.getElementById('game') as HTMLCanvasElement
// ?map=classic pins the handcrafted meadow (the test suite lives there);
// ?map=<number> replays a specific roll; otherwise every game is a fresh map
const mapParam = new URLSearchParams(location.search).get('map')
const g: Game = mapParam === 'classic'
  ? createGame()
  : createGame({ seed: mapParam ? (Number(mapParam) >>> 0) || 1 : (Date.now() >>> 0) })

// installed-app duties: cache for offline play (real hosting only — never
// file:// test runs or the claude.ai artifact preview)
if ('serviceWorker' in navigator && location.hostname.endsWith('github.io')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* offline play is a bonus, not a must */ })
}

// ---- how sharp to draw ----
// The canvas is backed at the screen's own pixel ratio when the device can
// hold its frame rate there, and at a step less when it can't: a slightly
// softer picture at sixty frames a second beats a pin-sharp one at twenty-five.
// The governor below watches the gap between frames and moves one rung at a
// time, slowly, and remembers a rung that proved too much so it doesn't keep
// climbing back onto it.
const RUNGS = [3, 2.5, 2, 1.5, 1.25, 1]
const nativeScale = (): number => Math.min(window.devicePixelRatio || 1, RUNGS[0])
let scaleCap = RUNGS[0]      // the rung we are on; the screen's own ratio caps it further
let scalePinned = false      // a test (or a screenshot) has asked for a fixed scale
let slowFrames = 0, fastFrames = 0, graceFrames = 60
let frameGap = 16.7
const tooMuchAt = new Map<number, number>() // rung -> when it last proved too slow
const backingScale = (): number => Math.min(nativeScale(), scaleCap)

// A step down is a trial. If the frames don't come any faster for it, then
// resolution was never the problem — the commonest case being a phone in
// low-power mode, which holds the page to thirty frames a second whatever it
// draws — and the sharpness is handed straight back and left alone for a while.
let trial: { from: number; gap: number; frames: number } | null = null
let leaveAloneUntil = 0

function govern(gap: number, now: number): void {
  if (scalePinned || !g.started || g.speed !== 1 || document.hidden) { slowFrames = fastFrames = 0; return }
  if (graceFrames > 0) { graceFrames--; return } // let a resize, and its re-baking, settle
  frameGap += (Math.min(gap, 100) - frameGap) * 0.1
  if (trial) {
    if (++trial.frames < 120) return
    const helped = frameGap < trial.gap * 0.88
    if (!helped) {
      scaleCap = trial.from
      leaveAloneUntil = now + 5 * 60 * 1000
      graceFrames = 45
      resize()
    }
    trial = null
    slowFrames = fastFrames = 0
    return
  }
  if (now < leaveAloneUntil) return
  const at = backingScale()
  if (frameGap > 23) { slowFrames++; fastFrames = 0 } else if (frameGap < 18.5) { fastFrames++; slowFrames = 0 } else { slowFrames = 0 }
  if (slowFrames > 90) {
    // under ~45 frames a second for a second and a half: come down a rung
    const lower = RUNGS.find(r => r < at)
    slowFrames = 0
    if (lower !== undefined && lower >= Math.min(1.25, nativeScale())) {
      tooMuchAt.set(at, now)
      trial = { from: scaleCap, gap: frameGap, frames: 0 }
      scaleCap = lower
      graceFrames = 45
      resize()
    }
  } else if (fastFrames > 600 && at < nativeScale()) {
    // ten good seconds: try the rung above, unless it failed within the last minute
    const higher = [...RUNGS].reverse().find(r => r > at) ?? RUNGS[0]
    fastFrames = 0
    if (now - (tooMuchAt.get(Math.min(higher, nativeScale())) ?? -1e9) > 60000) {
      scaleCap = higher
      graceFrames = 45
      resize()
    }
  }
}

function resize(): void {
  const dpr = backingScale()
  canvas.width = Math.round(canvas.clientWidth * dpr)
  canvas.height = Math.round(canvas.clientHeight * dpr)
  clampCamera(g, canvas)
}
window.addEventListener('resize', resize)
window.addEventListener('orientationchange', resize)

attachInput(g, canvas)
initUI(g)
resize()

// Browsers only hand out a live AudioContext from inside a real gesture, so the
// meadow stays silent until the first touch anywhere on the page.
document.addEventListener('pointerdown', unlockAudio, { capture: true })
// One soft tap for every button in the HUD, wired once rather than at each one.
document.addEventListener('click', ev => {
  const t = ev.target as HTMLElement | null
  if (t?.closest('button, .pill, .chip, .card-pick')) sfx('tap')
}, { capture: true })

const STEP = 1 / 30
let acc = 0
let last = performance.now()

function frame(now: number): void {
  // iOS reports rotated dimensions late — self-heal any stale canvas size
  const dpr = backingScale()
  if (canvas.width !== Math.round(canvas.clientWidth * dpr) ||
    canvas.height !== Math.round(canvas.clientHeight * dpr)) resize()
  govern(now - last, now)
  const wall = Math.min(0.25, (now - last) / 1000)
  last = now
  // the "turn sideways" screen also pauses the meadow — no raids while rotated
  const rotateHold = canvas.clientHeight > canvas.clientWidth &&
    !document.body.classList.contains('allow-portrait')
  if (g.started && !rotateHold) {
    acc += wall * g.speed
    let steps = 0
    // stepOne runs the tick, or refuses because the other player's orders for
    // this turn have not landed yet. Refusing simply means we don't advance.
    while (acc >= STEP && steps < 240) {
      if (!stepOne(g, STEP, now)) break
      acc -= STEP
      steps++
    }
    // don't let a stall build a debt that fast-forwards the moment it clears
    if (acc > STEP * 8) acc = STEP * 8
  }
  render(g, canvas, now / 1000)
  // sound follows the eye: the mixer needs to know what the camera can see
  listenFrom(g.camera.x, g.camera.y,
    canvas.clientWidth / g.camera.zoom, canvas.clientHeight / g.camera.zoom)
  drainSfx(g)
  syncUI(g)
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)

// Hooks for headless playtesting (and curious tinkerers).
;(window as any).__game = {
  state: g,
  setSpeed(n: number) { g.speed = n },
  start() { g.started = true; document.getElementById('start-overlay')!.classList.add('hidden') },
  selectArmy() { selectArmy(g, canvas) },
  select(id: number) { g.selection = [id]; g.uiDirty = true },
  spawn(kind: Kind, team: number, x: number, y: number) { return spawn(g, kind, team, x, y).id },
  allowPortrait() { document.body.classList.add('allow-portrait') }, // headless tests run portrait
  findPath(team: number, x0: number, y0: number, x1: number, y1: number) { return findPath(g, team, x0, y0, x1, y1) },
  inWater(x: number, y: number) { return inWater(g, x, y) },
  canPlaceAt(kind: Kind, x: number, y: number) { return canPlaceAt(g, kind, x, y) },
  BUILDINGS, // read-only stats, so a test can ask how big a thing actually is
  commandMove(units: Ent[], x: number, y: number) { commandMove(g, units, x, y) },
  beginMuster(banner: number) { beginMuster(g, banner) },
  plantMuster(banner: number, x: number, y: number) { plantMuster(g, banner, x, y) },
  snapFor(kind: Buildable, x: number, y: number) { return snapPlace(x, y, kind) },
  gateSnap(x: number, y: number) { return gateSnap(g, x, y) },
  wallsUnderGate(x: number, y: number) { return wallsUnderGate(g, x, y) },
  placementCells(kind: Kind, x: number, y: number, r: number) { return placementCells(g, kind, x, y, r) },
  // audio hooks for headless runs (no speaker attached, so we check the queue)
  sfxQueue() { return g.sfxQueue.map(c => c.name) },
  clearSfx() { g.sfxQueue.length = 0 },
  audio() { return { ready: audioReady(), muted } },
  heard() { return heardSfx() },
  clearHeard() { clearHeard() },
  sfxProbe() { return sfxProbe() },
  unlockAudio() { unlockAudio() },
  setMuted(on: boolean) { setMuted(on) },
  setVolume(v: number) { setVolume(v) },
  /**
   * Paint `frames` frames back to back and report the mean cost of one, in
   * milliseconds. Reading a pixel back forces the browser to finish the frame
   * rather than queue it, so the number is the whole paint and not just the
   * time it took to describe it. `without` leaves the named phases out.
   */
  paintCost(frames = 30, without: string[] = []) {
    renderSkip.clear()
    for (const k of without) renderSkip.add(k)
    const ctx = canvas.getContext('2d')!
    const t0 = performance.now()
    for (let i = 0; i < frames; i++) {
      render(g, canvas, (t0 + i * 16.7) / 1000)
      ctx.getImageData(0, 0, 1, 1)
    }
    const ms = (performance.now() - t0) / frames
    renderSkip.clear()
    return ms
  },
  /** What the renderer did last frame, and how full its caches are. */
  renderStats() { return { ...frameStats, atlas: atlasStats(), halls: hallsStats(), ground: groundStats(), scale: backingScale(), gap: frameGap } },
  /**
   * Hold the canvas at a fixed number of backing pixels per CSS pixel, or pass
   * 0 to hand it back to the frame-rate governor. For screenshots, and for
   * tests that must not have the resolution move under them.
   */
  pinScale(n: number) {
    scalePinned = n > 0
    scaleCap = n > 0 ? n : RUNGS[0]
    trial = null
    leaveAloneUntil = 0
    resize()
  },
  /**
   * Feed the frame-rate governor a run of frames `gap` milliseconds apart, as
   * if the device were producing them, and report the scale it settles on.
   * The governor can't be watched working in a headless run that holds sixty
   * frames a second, so this is how its decisions get tested.
   */
  governed(gap: number, frames: number, helps = true) {
    const was = { started: g.started, speed: g.speed }
    g.started = true; g.speed = 1
    let now = performance.now()
    for (let i = 0; i < frames; i++) {
      now += gap
      // a device that is genuinely struggling speeds up when given fewer pixels
      const eased = helps ? gap * (backingScale() / nativeScale()) ** 1.6 : gap
      govern(eased, now)
    }
    g.started = was.started; g.speed = was.speed
    return backingScale()
  },
  /** Mean cost of one HUD sync, in milliseconds — it runs every frame too. */
  uiCost(n = 60) {
    const t0 = performance.now()
    for (let i = 0; i < n; i++) { syncUI(g); void document.body.offsetHeight }
    return (performance.now() - t0) / n
  },
  /** Mean cost of one simulation tick, in milliseconds, over `ticks` ticks. */
  tickCost(ticks = 60) {
    const t0 = performance.now()
    for (let i = 0; i < ticks; i++) update(g, STEP)
    return (performance.now() - t0) / ticks
  },
  // the sprite kit itself, so a contact sheet can draw every unit side by side
  sprites,
  // ---- determinism, which multiplayer stands or falls on ----
  checksum() { return checksum(g) },
  // ---- the command layer ----
  recordCmds(on: boolean) { return recordCmds(on) },
  applyCmd(c: Cmd) { applyCmd(g, c) },
  issueCmd(c: Cmd) { issueCmd(g, c) },
  /**
   * Sit down at a match with a link the caller drives by hand. Used by the
   * playtest to run two real games against each other with a relay in the
   * middle, so lockstep can be proved without a network in the way.
   */
  sit(me: number, them: number, seed = 0) {
    // A match starts from one agreed world at tick zero. The host names the
    // seed in the invite; both sides deal from it before the first order.
    resetGame(g, seed ? { seed } : undefined)
    g.started = true
    clampCamera(g, canvas)
    const outbox: { turn: number; cmds: Cmd[]; sum: number }[] = []
    const inbox = new Map<number, { cmds: Cmd[]; sum: number }>()
    g.me = me
    resetNet()
    setLink({
      send(turn, cmds, sum) { outbox.push({ turn, cmds: JSON.parse(JSON.stringify(cmds)), sum }) },
      inbox, them, dropped: false,
    })
    const w = window as unknown as {
      __outbox: typeof outbox
      __deliver: (p: { turn: number; cmds: Cmd[]; sum: number }) => void
    }
    w.__outbox = outbox
    w.__deliver = p => { inbox.set(p.turn, { cmds: p.cmds, sum: p.sum }) }
  },
  netState() { return { tick: matchTick(), turn: matchTurn(), desync: desyncedAt() } },
  /**
   * Step the match by hand, up to `n` ticks, stopping early if we are waiting
   * on the other player. Comparing two games that are both running on their own
   * clocks compares them at different ticks, which tells you nothing — this
   * lets a test walk both to the same tick and mean it.
   */
  stepMatch(n: number) {
    let ran = 0
    while (ran < n && stepOne(g, STEP, performance.now())) ran++
    return { ran, tick: matchTick() }
  },
  // what the LOCAL player can see of a spot — dark, remembered, or lit
  fogAt(x: number, y: number) {
    const i = fogIndex(g, x, y)
    return g.fog[g.me].visible[i] === 1 ? 'visible'
      : g.fog[g.me].explored[i] === 1 ? 'explored' : 'dark'
  },
  /**
   * Deal a fresh world from `seed`, step it `ticks` times with nobody touching
   * it, and report the fingerprint every `every` ticks. Two calls with the same
   * seed must give the same list — on this machine, on the other player's, and
   * on any browser either of them happens to be using.
   */
  trace(seed: number, ticks = 600, every = 100) {
    const t = createGame({ seed })
    t.started = true
    const out: number[] = []
    for (let i = 1; i <= ticks; i++) {
      update(t, 1 / 30)
      if (i % every === 0) out.push(checksum(t))
    }
    return out
  },
}

#!/usr/bin/env node
/**
 * Checks, fits and exports a tracing project from the command line, using the
 * app's own calibration, export and kinematics modules (loaded through Vite).
 *
 *   node trace.mjs check    <trace.json> [--targets t.json] [--overlay o.json]
 *   node trace.mjs fit      <trace.json>  --targets t.json  [--starts 12] [--write]
 *   node trace.mjs outlines <trace.json>  [--write]
 *   node trace.mjs export   <trace.json>  [--write] [--replace] [--force]
 *
 * Exit code: 0 pass, 1 something is red, 2 bad usage or unreadable input.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = resolve(import.meta.dirname, '../../../..')
const require = createRequire(join(ROOT, 'package.json'))
const { runnerImport } = await import(pathToFileURL(require.resolve('vite')).href)

const load = async (path) =>
  (
    await runnerImport(join(ROOT, 'src', path), {
      root: ROOT,
      configFile: false,
      logLevel: 'error',
    })
  ).module

const K = await load('suspension/kinematics.ts')
const { solve } = await load('geometry/solve.ts')
const { exportBike, projectTransform, nominalLandmarks } = await load('tracing/convert.ts')
const { toMm, toPx, landmarkTargets, DEFAULT_CLICK_UNCERTAINTY } = await load('tracing/fit.ts')
const { parseTraceProject } = await load('tracing/traceSchema.ts')
const { parseBikeFile } = await load('library/bikeSchema.ts')
const { crossCheck } = await load('library/crossCheck.ts')
const { guessOutlines } = await load('tracing/guess.ts')

const die = (message) => {
  console.error(message)
  process.exit(2)
}

// ---------------------------------------------------------------- arguments

const [command, tracePath, ...rest] = process.argv.slice(2)
const flags = {}
for (let i = 0; i < rest.length; i++) {
  const name = rest[i].replace(/^--/, '')
  const takesValue = ['targets', 'overlay', 'starts'].includes(name)
  flags[name] = takesValue ? rest[++i] : true
}
if (!['check', 'fit', 'outlines', 'export'].includes(command) || !tracePath) {
  die('Usage: node trace.mjs check|fit|outlines|export <trace.json> [options]')
}

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(resolve(path), 'utf8'))
  } catch (e) {
    return die(`${path}: ${e.message}`)
  }
}
const writeJson = (path, value) => {
  mkdirSync(dirname(resolve(path)), { recursive: true })
  writeFileSync(resolve(path), `${JSON.stringify(value, null, 2)}\n`)
}

const parsed = parseTraceProject(readJson(tracePath))
if (!parsed.ok) die(`Invalid tracing project:\n  ${parsed.errors.join('\n  ')}`)
const project = parsed.project
const targets = flags.targets ? readJson(flags.targets) : null

// ------------------------------------------------------------------ metrics

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const n1 = (v) => (v === null || v === undefined ? '-' : v.toFixed(1))
const n2 = (v) => (v === null || v === undefined ? '-' : v.toFixed(2))

const lerp = (samples, values, travel) => {
  const i = samples.findIndex((s) => s.wheelTravel >= travel)
  if (i <= 0) return i === 0 ? values[0] : values.at(-1)
  const a = samples[i - 1].wheelTravel
  const t = (travel - a) / (samples[i].wheelTravel - a)
  return values[i - 1] === null || values[i] === null
    ? null
    : values[i - 1] + t * (values[i] - values[i - 1])
}

const sagPercent = () => targets?.sag ?? 30
const defaultCog = (suspension) =>
  targets?.cog ??
  suspension.drivetrain.cogs[Math.floor((suspension.drivetrain.cogs.length - 1) / 2)]

/** Sweeps one chip combination and returns a function that evaluates a target on it. */
function evaluator(config, suspension, chips) {
  const linkage = K.withChips(suspension, { ...K.defaultChips(suspension), ...chips })
  const result = K.sweepSuspension(linkage)
  if (!result.ok) return { ok: false, error: result.error }
  const { samples } = result.sweep
  const travel = samples.at(-1).wheelTravel
  const cog = defaultCog(suspension)
  const sagStroke = (sagPercent() / 100) * linkage.shock.stroke
  const pose = K.poseAtStroke(linkage, result.sweep, sagStroke)
  const sagTravel = pose.ok ? pose.pose.wheelTravel : travel * (sagPercent() / 100)
  const forkCompression = (sagPercent() / 100) * (config.fork.travel ?? 0)
  const solveAt = (rearAxle) => solve(config, { rearAxle, forkCompression })
  const atSag = pose.ok ? solveAt(pose.pose.rearAxle) : { ok: false }
  const com = atSag.ok ? atSag.derived.bbHeight + 1.2 * atSag.derived.stack : null
  const stanced = (fn) =>
    samples.map((s) => {
      const st = solveAt(s.rearAxle)
      if (!st.ok || com === null) return null
      return fn(s, {
        toStance: st.toStance,
        rearContact: st.points.rearContact,
        frontContact: st.points.frontContact,
      })
    })
  const cache = {}
  const series = {
    leverage: () => samples.map((s) => s.leverageRatio),
    rearward: () => samples.map((s) => samples[0].rearAxle.x - s.rearAxle.x),
    antiSquat: () => stanced((s, st) => K.antiSquat(linkage, s, cog, st, com)),
    antiRise: () => stanced((s, st) => K.antiRise(s, st, com)),
    chainGrowth: () => K.chainGrowth(linkage, result.sweep, cog).map((c) => c.growth),
    kickback: () => K.chainGrowth(linkage, result.sweep, cog).map((c) => c.kickback),
  }
  const get = (name) => (cache[name] ??= series[name]())
  const at = (name, t) => lerp(samples, get(name), t ?? sagTravel)
  const start = samples[0].leverageRatio
  const end = samples.at(-1).leverageRatio

  const metrics = {
    wheelTravel: () => travel,
    leverageStart: () => start,
    leverageEnd: () => end,
    leverageAverage: () => travel / linkage.shock.stroke,
    leverageAtTravel: (t) => at('leverage', t.travel),
    progression: () => ((start - end) / start) * 100,
    axleRearwardAtTravel: (t) => at('rearward', t.travel),
    axleRearwardMax: () => Math.max(...get('rearward')),
    antiSquat: (t) => at('antiSquat', t.travel),
    antiRise: (t) => at('antiRise', t.travel),
    chainGrowth: (t) => at('chainGrowth', t.travel),
    kickback: (t) => at('kickback', t.travel),
  }
  return {
    ok: true,
    samples,
    travel,
    sagTravel,
    cog,
    at,
    metric: (target) =>
      metrics[target.metric]
        ? metrics[target.metric](target)
        : die(`Unknown metric "${target.metric}". Known: ${Object.keys(metrics).join(', ')}`),
  }
}

/** Every target's value and error in units of its tolerance. */
function scoreTargets(config, suspension, list) {
  const evaluators = new Map()
  return list.map((target) => {
    if (!(target.tolerance > 0)) die(`Target ${target.metric} needs a positive tolerance`)
    const key = JSON.stringify(target.chips ?? targets.chips ?? {})
    if (!evaluators.has(key)) {
      evaluators.set(key, evaluator(config, suspension, JSON.parse(key)))
    }
    const e = evaluators.get(key)
    const actual = e.ok ? e.metric(target) : null
    return {
      target,
      actual,
      error: actual === null ? null : (actual - target.value) / target.tolerance,
    }
  })
}

const configOf = (p) => ({
  frame: p.geometry.frame,
  fork: p.geometry.fork,
  wheels: p.geometry.wheels,
})

// -------------------------------------------------------------------- check

let red = false
const fail = (message) => {
  red = true
  console.log(`  RED  ${message}`)
}

function reportGeometry() {
  console.log('\nGEOMETRY (solved from frame, fork, wheels)')
  const solved = solve(configOf(project))
  if (!solved.ok) return fail(`${solved.error.field}: ${solved.error.message}`)
  const d = solved.derived
  console.log(
    `  wheelbase ${n1(d.wheelbase)}  frontCentre ${n1(d.frontCentre)}  bbHeight ${n1(d.bbHeight)}  ` +
      `trail ${n1(d.trail)}  effectiveTopTube ${n1(d.effectiveTopTube)}`,
  )
  const mismatches = crossCheck(project.geometry.published, d)
  for (const m of mismatches) {
    fail(`published ${m.field} ${m.published}, solved ${n1(m.solved)} (tolerance ${m.tolerance})`)
  }
  const count = Object.keys(project.geometry.published ?? {}).length
  if (count === 0) console.log('  no published values to cross-check (add geometry.published)')
  else if (mismatches.length === 0) console.log(`  all ${count} published values agree`)
}

function reportCalibration() {
  if (!project.photo) return null
  console.log('\nCALIBRATION (photo to mm)')
  const mapped = projectTransform(project)
  if (!mapped.ok) {
    fail(mapped.error)
    return null
  }
  const { calibration, transform } = mapped
  console.log(
    `  ${n2(transform.scale)} mm/px, tilt ${n1((transform.rotation * 180) / Math.PI)} deg, ` +
      `RMS ${n1(calibration.rms)} mm`,
  )
  for (const l of calibration.landmarks) {
    console.log(`    ${l.name.padEnd(18)} off ${n1(l.residual)} mm`)
  }
  for (const d of calibration.distances) {
    console.log(`    ${d.name.padEnd(18)} length error ${n1(d.residual)} mm`)
  }
  if (calibration.rms > 8) {
    fail('RMS above 8 mm: re-place landmarks, or the photo is another size, sagged or distorted')
  }
  return transform
}

function reportSuspension(bike) {
  const config = bike.configurations[0]
  const { suspension } = config
  if (!suspension) return console.log('\nSUSPENSION: none')
  console.log('\nSUSPENSION')
  for (const chips of K.chipCombinations(suspension)) {
    const e = evaluator(config, suspension, chips)
    const label = suspension.chips?.length ? K.chipCombinationLabel(suspension, chips) : 'linkage'
    if (!e.ok) {
      fail(`${label}: ${e.error.message}`)
      continue
    }
    const m = (metric) => e.metric({ metric })
    console.log(
      `  ${label}: travel ${n1(e.travel)} mm, leverage ${n2(m('leverageStart'))} -> ` +
        `${n2(m('leverageEnd'))} (progression ${n1(m('progression'))}%)`,
    )
    console.log(
      `    at ${sagPercent()}% sag (${n1(e.sagTravel)} mm), ${e.cog}t cog: anti-squat ` +
        `${n1(m('antiSquat'))}%, anti-rise ${n1(m('antiRise'))}%, kickback ${n1(m('kickback'))} deg`,
    )
    const top = solve(config, { rearAxle: e.samples[0].rearAxle })
    if (top.ok) {
      const d = top.derived
      console.log(
        `    top-out: head angle ${n2(d.effectiveHeadAngle)}, BB height ${n1(d.bbHeight)}, ` +
          `BB drop ${n1(d.bbDrop)}, chainstay ${n1(d.chainstayLength)}`,
      )
    }
    console.log('    travel%  leverage  axleRearward  antiSquat  antiRise  kickback')
    for (const pc of [0, 25, 50, 75, 100]) {
      const t = (e.travel * pc) / 100
      console.log(
        `    ${String(pc).padStart(6)}  ${n2(e.at('leverage', t)).padStart(8)}  ` +
          `${n1(e.at('rearward', t)).padStart(12)}  ${n1(e.at('antiSquat', t)).padStart(9)}  ` +
          `${n1(e.at('antiRise', t)).padStart(8)}  ${n1(e.at('kickback', t)).padStart(8)}`,
      )
    }
    // A smooth, one-way or single-humped curve is normal; zig-zags usually mean a wrong pivot.
    const lr = e.samples.slice(1, -1).map((s) => s.leverageRatio)
    let turns = 0
    for (let i = 2; i < lr.length; i++) {
      if ((lr[i] - lr[i - 1]) * (lr[i - 1] - lr[i - 2]) < 0) turns++
    }
    const [low, high] = [Math.min(...lr), Math.max(...lr)]
    if (turns > 2 || low < 1.2 || high > 4.5) {
      fail(
        `${label}: implausible leverage curve (range ${n2(low)} to ${n2(high)}, ${turns} turning points)`,
      )
    }
  }
}

const targetLabel = (target) =>
  target.metric +
  (target.travel === undefined ? '' : ` @${target.travel}mm`) +
  (target.chips ? ` ${JSON.stringify(target.chips)}` : '')

/** Targets the fit uses; the `holdout` ones are only compared. */
const fitted = () => (targets?.targets ?? []).filter((t) => !t.holdout)

/** The default linkage's points in mm, and how far apart the shock eyes were clicked. */
function reportPoints(bike, transform) {
  const suspension = bike.configurations[0].suspension
  if (!suspension) return
  console.log('\nPOINTS (mm, default chips)')
  for (const [name, p] of Object.entries(suspension.points)) {
    console.log(`  ${name.padEnd(20)} (${n1(p.x)}, ${n1(p.y)})`)
  }
  const { bodyEye, shaftEye, eyeToEye } = suspension.shock
  const a = project.points[bodyEye]
  const b = project.points[shaftEye]
  if (!transform || !a || !b || knownPhotoStroke() > 0) return
  const clicked = dist(toMm(transform, a), toMm(transform, b))
  console.log(`  shock eyes as clicked ${n1(clicked)} mm apart; the shock is ${eyeToEye} mm`)
  if (Math.abs(clicked - eyeToEye) > 5) {
    console.log('  LOOK AGAIN: an eye may be off its mounting bolt, or the photo is sagged')
  }
}

function reportTargets(bike) {
  if (!targets?.targets?.length) return
  const config = bike.configurations[0]
  if (!config.suspension) return
  console.log('\nTARGETS (error is in tolerances; |error| <= 1 passes)')
  for (const { target, actual, error } of scoreTargets(
    config,
    config.suspension,
    targets.targets,
  )) {
    const ok = error !== null && Math.abs(error) <= 1
    if (!ok && !target.holdout) red = true
    const verdict = target.holdout ? (ok ? 'held ok  ' : 'held MISS') : ok ? 'ok ' : 'RED'
    console.log(
      `  ${verdict}  ${targetLabel(target).padEnd(28)} want ${target.value} +/-${target.tolerance}  ` +
        `got ${n2(actual)}  error ${n1(error)}  [${target.kind ?? 'unlabelled'}]`,
    )
  }
}

/** How far each solved point sits from where it was seen in the photo. */
function reportMoves(bike, transform, stroke) {
  const suspension = bike.configurations[0].suspension
  if (!suspension || !transform || Object.keys(project.points).length === 0) return
  const posed = posedPoints(suspension, stroke)
  if (!posed) return
  console.log(
    `\nPOINTS vs PHOTO (photo taken at ${n1(stroke)} mm shock stroke; move in uncertainties)`,
  )
  for (const [name, px] of Object.entries(project.points)) {
    if (!posed[name]) continue
    const off = dist(posed[name], toMm(transform, px))
    const sigma = clickSigma(name)
    const z = sigma > 0 ? off / sigma : 0
    console.log(
      `  ${z <= 2 ? 'ok ' : 'RED'}  ${name.padEnd(20)} ${n1(off).padStart(6)} mm  (${n1(z)} x ${sigma})  ` +
        `${project.provenance[name]?.source ?? 'photo'}`,
    )
    if (z > 2) red = true
  }
}

/**
 * How far to trust a click as an observation. A `typed` point's uncertainty is
 * that of the published figure, not of where it was clicked.
 */
function clickSigma(name) {
  const provenance = project.provenance[name]
  if (!provenance || provenance.source === 'typed') return DEFAULT_CLICK_UNCERTAINTY
  return provenance.uncertainty || DEFAULT_CLICK_UNCERTAINTY
}

function posedPoints(suspension, stroke) {
  if (!(stroke > 0)) return suspension.points
  const swept = K.sweepSuspension(suspension)
  if (!swept.ok) return null
  const pose = K.poseAtStroke(suspension, swept.sweep, stroke)
  return pose.ok ? pose.pose.points : null
}

const photoStrokeFile = () => resolve(tracePath).replace(/(\.trace)?\.json$/, '.fit.json')
const knownPhotoStroke = () => {
  if (typeof targets?.photoStroke === 'number') return targets.photoStroke
  return existsSync(photoStrokeFile()) ? readJson(photoStrokeFile()).photoStroke : 0
}

function overlay(bike, transform, path) {
  const marks = []
  for (const [name, p] of Object.entries(project.calibration.landmarks)) {
    marks.push({ name, ...p, kind: 'landmark' })
  }
  for (const [name, p] of Object.entries(project.points)) {
    marks.push({ name, ...p, kind: 'clicked' })
  }
  const lines = []
  const circles = []
  const suspension = bike?.configurations[0].suspension
  if (transform) {
    const posed = suspension && posedPoints(suspension, knownPhotoStroke())
    if (posed) {
      for (const [name, p] of Object.entries(posed)) {
        marks.push({ name, ...toPx(transform, p), kind: 'solved' })
      }
      for (const body of suspension.bodies) {
        const ring = body.points.map((n) => toPx(transform, posed[n]))
        if (ring.length > 2) ring.push(ring[0])
        lines.push({ name: body.id, points: ring })
      }
      const { bodyEye, shaftEye } = suspension.shock
      lines.push({
        name: 'shock',
        points: [bodyEye, shaftEye].map((n) => toPx(transform, posed[n])),
      })
    }
    const geometry = project.calibration.geometry ?? project.geometry
    const frame = landmarkTargets(geometry)
    const nominal = nominalLandmarks(geometry)
    if (frame && nominal) {
      for (const [name, p] of Object.entries(frame)) {
        marks.push({ name, ...toPx(transform, p), kind: 'geometry' })
      }
      lines.push({
        name: 'geometry',
        points: [
          nominal.bb,
          nominal.seatTubeTop,
          nominal.headTubeTop,
          nominal.headTubeBottom,
          nominal.bb,
        ].map((p) => toPx(transform, p)),
      })
      for (const [end, axle] of [
        ['front', frame.frontAxle],
        ['rear', frame.rearAxle],
      ]) {
        const wheel = geometry.wheels[end]
        const rim = { 29: 622, 27.5: 584, 26: 559 }[wheel.rim]
        circles.push({
          ...toPx(transform, axle),
          radius: (rim / 2 + wheel.tyreWidth) / transform.scale,
        })
      }
    }
  }
  // Body silhouettes, in the project's own pixels (moving bodies at top-out).
  for (const outline of project.outlines ?? []) {
    for (const ring of [outline.path, ...(outline.holes ?? [])]) {
      if (ring.length < 3) continue
      const points = ring.map(({ x, y }) => ({ x, y }))
      lines.push({ name: `outline ${outline.body}`, points: [...points, points[0]] })
    }
  }
  writeJson(path, { marks, lines, circles })
  console.log(`\nOverlay written: ${path} (draw it with look.py overlay)`)
}

// ---------------------------------------------------------------------- fit

/** Solves A·x = b (small, positive definite) by Gaussian elimination. */
function linear(a, b) {
  const n = b.length
  const m = a.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r
    ;[m[c], m[p]] = [m[p], m[c]]
    if (Math.abs(m[c][c]) < 1e-300) return null
    for (let r = c + 1; r < n; r++) {
      const f = m[r][c] / m[c][c]
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k]
    }
  }
  const x = new Array(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r][n]
    for (let k = r + 1; k < n; k++) s -= m[r][k] * x[k]
    x[r] = s / m[r][r]
  }
  return x
}

/** Levenberg-Marquardt with a numerical Jacobian; `residuals` returns null where unsolvable. */
function minimise(x0, steps, residuals, iterations = 40) {
  let x = [...x0]
  let r = residuals(x)
  if (!r) return null
  const sum = (v) => v.reduce((s, e) => s + e * e, 0)
  let cost = sum(r)
  let lambda = 1e-2
  for (let it = 0; it < iterations; it++) {
    const J = x.map((_, j) => {
      for (const sign of [1, -1]) {
        const h = sign * steps[j]
        const next = residuals(x.map((v, k) => (k === j ? v + h : v)))
        if (next) return next.map((v, i) => (v - r[i]) / h)
      }
      return r.map(() => 0)
    })
    const jtj = J.map((a) => J.map((b) => a.reduce((s, v, i) => s + v * b[i], 0)))
    const jtr = J.map((a) => a.reduce((s, v, i) => s + v * r[i], 0))
    let improved = 0
    while (lambda < 1e9) {
      const step = linear(
        jtj.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lambda) + 1e-9 : v))),
        jtr.map((v) => -v),
      )
      const trial = step && x.map((v, i) => v + step[i])
      const next = trial && residuals(trial)
      if (next && sum(next) < cost) {
        improved = cost - sum(next)
        x = trial
        r = next
        cost = sum(next)
        lambda = Math.max(lambda / 8, 1e-6)
        break
      }
      lambda *= 8
    }
    if (improved < 1e-4 * (1 + cost)) break
  }
  return { x, cost }
}

/** Deterministic uniform noise, so a rerun gives the same answer. */
function random(seed) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

function fit() {
  if (!targets) die('fit needs --targets')
  const { topology } = project
  if (!topology) die('fit needs a topology')
  const mapped = projectTransform(project)
  if (!mapped.ok) die(`Calibration: ${mapped.error}`)
  const { transform } = mapped

  const names = [...new Set(topology.bodies.flatMap((b) => b.points))]
  const seen = Object.fromEntries(
    Object.entries(project.points).map(([n, px]) => [n, toMm(transform, px)]),
  )
  const sigma = (n) => project.provenance[n]?.uncertainty ?? DEFAULT_CLICK_UNCERTAINTY
  const held = (n) =>
    targets.hold?.includes(n) || project.provenance[n]?.source === 'typed' || sigma(n) === 0
  const base = {}
  for (const n of names) {
    base[n] = project.typed[n] ?? seen[n]
    if (!base[n]) die(`Point "${n}" is neither clicked nor typed`)
  }
  const free = names.filter((n) => !held(n))
  const unseen = free.filter((n) => !seen[n])
  if (unseen.length) {
    die(
      `Free points need a pixel guess in "points" to anchor the fit (or set their provenance ` +
        `source to "typed" to hold them): ${unseen.join(', ')}`,
    )
  }
  const solveStroke = targets.photoStroke === 'fit'
  const fixedStroke = solveStroke ? 0 : (targets.photoStroke ?? 0)

  const suspensionAt = (x) => {
    const points = { ...base }
    free.forEach((n, i) => (points[n] = { x: x[2 * i], y: x[2 * i + 1] }))
    // A chip override keeps its offset from the point it replaces.
    const chips = topology.chips?.map((chip) => ({
      ...chip,
      positions: chip.positions.map((position) => ({
        ...position,
        points: Object.fromEntries(
          Object.entries(position.points).map(([n, p]) => [
            n,
            { x: p.x + points[n].x - base[n].x, y: p.y + points[n].y - base[n].y },
          ]),
        ),
      })),
    }))
    return {
      ...topology,
      ...(chips && { chips }),
      points,
      drivetrain: project.geometry.drivetrain,
    }
  }
  const strokeOf = (x) => (solveStroke ? x[2 * free.length] : fixedStroke)
  const config = configOf(project)

  const residuals = (x) => {
    const suspension = suspensionAt(x)
    const stroke = strokeOf(x)
    if (stroke < -1e-3 || stroke > 0.6 * suspension.shock.stroke) return null
    const posed = posedPoints(suspension, Math.max(0, stroke))
    if (!posed) return null
    const scores = scoreTargets(config, suspension, fitted())
    if (scores.some((s) => s.error === null)) return null
    const out = scores.map((s) => s.error)
    for (const n of Object.keys(seen)) {
      if (!posed[n]) continue
      const s = clickSigma(n)
      out.push((posed[n].x - seen[n].x) / s, (posed[n].y - seen[n].y) / s)
    }
    const { bodyEye, shaftEye, eyeToEye } = suspension.shock
    out.push((dist(suspension.points[bodyEye], suspension.points[shaftEye]) - eyeToEye) / 0.1)
    for (const c of project.constraints) {
      out.push((dist(suspension.points[c.a], suspension.points[c.b]) - c.length) / c.tolerance)
    }
    // A stroke prior keeps the photo pose small unless the points call for it.
    if (solveStroke) out.push(stroke / (0.3 * suspension.shock.stroke))
    return out
  }

  const starts = Number(flags.starts ?? 12)
  const steps = [...free.flatMap(() => [0.05, 0.05]), ...(solveStroke ? [0.1] : [])]
  const origin = free.flatMap((n) => [base[n].x, base[n].y])
  const rand = random(1)
  const solutions = []
  for (let i = 0; i < starts; i++) {
    const jitter = free.flatMap((n) => {
      const centre = seen[n]
      if (i === 0) return [base[n].x, base[n].y]
      const s = 2 * (sigma(n) || DEFAULT_CLICK_UNCERTAINTY)
      return [centre.x + s * (2 * rand() - 1), centre.y + s * (2 * rand() - 1)]
    })
    if (solveStroke) jitter.push(i === 0 ? 0 : rand() * 0.3 * topology.shock.stroke)
    const found = minimise(jitter.length ? jitter : origin, steps, residuals)
    if (found) solutions.push(found)
    process.stderr.write(`start ${i + 1}/${starts}: ${found ? n1(found.cost) : 'no assembly'}\n`)
  }
  if (solutions.length === 0) {
    die(
      'No start assembled over the full stroke. Run check: it names the pivot or body that fails. ' +
        'Fix the topology, the shock size or that point first.',
    )
  }
  solutions.sort((a, b) => a.cost - b.cost)
  const best = solutions[0]
  const solution = suspensionAt(best.x)
  const good = solutions.filter((s) => s.cost <= best.cost * 1.25 + 2)

  console.log(`\nFIT  cost ${n1(best.cost)}  (${solutions.length}/${starts} starts assembled)`)
  if (solveStroke) console.log(`  photo shock stroke ${n1(strokeOf(best.x))} mm`)
  console.log(`\nPOINTS (spread = largest distance between the ${good.length} near-best solutions)`)
  const posed = posedPoints(solution, Math.max(0, strokeOf(best.x)))
  for (const n of free) {
    const p = solution.points[n]
    const spread = Math.max(...good.map((s) => dist(suspensionAt(s.x).points[n], p)))
    console.log(
      `  ${n.padEnd(20)} (${n1(p.x)}, ${n1(p.y)})  off photo ${n1(dist(posed[n], seen[n]))} mm  spread ${n1(spread)} mm`,
    )
  }
  console.log('\nTARGETS')
  for (const { target, actual, error } of scoreTargets(config, solution, fitted())) {
    console.log(
      `  ${Math.abs(error) <= 1 ? 'ok ' : 'RED'}  ${targetLabel(target).padEnd(28)} want ${target.value}  got ${n2(actual)}`,
    )
    if (Math.abs(error) > 1) red = true
  }

  if (flags.write) {
    const rounded = (p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 })
    for (const n of free) project.typed[n] = rounded(solution.points[n])
    if (solution.chips) {
      project.topology.chips = solution.chips.map((c) => ({
        ...c,
        positions: c.positions.map((p) => ({
          ...p,
          points: Object.fromEntries(Object.entries(p.points).map(([n, v]) => [n, rounded(v)])),
        })),
      }))
    }
    writeJson(tracePath, project)
    if (solveStroke) {
      writeJson(photoStrokeFile(), { photoStroke: Math.max(0, strokeOf(best.x)) })
    }
    console.log(`\nWrote solved points to "typed" in ${tracePath}`)
  } else {
    console.log('\nDry run: pass --write to store these points in the trace.')
  }
}

// ----------------------------------------------------------------- commands

if (command === 'fit') fit()

if (command === 'outlines') {
  const guess = guessOutlines(project)
  if (!guess.ok) die(guess.reason)
  console.log(`Guessed outlines for: ${guess.outlines.map((o) => o.body).join(', ') || 'none'}`)
  if (flags.write && guess.outlines.length) {
    project.outlines.push(...guess.outlines)
    writeJson(tracePath, project)
    console.log(`Wrote ${tracePath}`)
  }
}

if (command === 'check') {
  reportGeometry()
  const transform = reportCalibration()
  console.log('\nEXPORT')
  const exported = exportBike(project)
  if (!exported.ok) {
    exported.errors.forEach(fail)
    if (flags.overlay) overlay(null, transform, flags.overlay)
  } else {
    if (exported.warnings.length === 0) console.log('  exports with no warnings')
    exported.warnings.forEach(fail)
    reportSuspension(exported.bike)
    reportPoints(exported.bike, transform)
    reportTargets(exported.bike)
    reportMoves(exported.bike, transform, knownPhotoStroke())
    if (flags.overlay) overlay(exported.bike, transform, flags.overlay)
  }
  console.log(`\n${red ? 'RED: see the lines above marked RED' : 'GREEN'}`)
}

if (command === 'export') {
  const exported = exportBike(project)
  if (!exported.ok) die(exported.errors.join('\n'))
  exported.warnings.forEach(fail)
  if (red && flags.write && !flags.force) die('Not written: fix the lines above (or pass --force).')
  const slug = (s) =>
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  const { brand, model, year, size } = exported.bike
  const folder = year === null ? slug(model) : `${slug(model)}-${year}`
  const path = join(ROOT, 'public/bikes', slug(brand), folder, `${size}.json`)
  let bike = exported.bike
  if (existsSync(path)) {
    const existing = parseBikeFile(readJson(path))
    if (!existing.ok) die(`Existing ${path} is invalid:\n${existing.errors.join('\n')}`)
    const [config] = bike.configurations
    const others = existing.bike.configurations
    const index = others.findIndex((c) => c.id === config.id)
    if (index >= 0 && !flags.replace) {
      die(`${relative(ROOT, path)} already has configuration "${config.id}"; pass --replace`)
    }
    bike = {
      ...bike,
      defaultConfiguration: existing.bike.defaultConfiguration,
      configurations:
        index >= 0 ? others.map((c, i) => (i === index ? config : c)) : [...others, config],
    }
  }
  if (flags.write) {
    writeJson(path, bike)
    console.log(`Wrote ${relative(ROOT, path)}`)
  } else {
    console.log(`Dry run: would write ${relative(ROOT, path)} (pass --write)`)
  }
}

process.exit(red ? 1 : 0)

import { FRAME_BODY, type Suspension } from '../library/bikeSchema'
import { chainGrowth, chainWraps, sprocketRadius, type Sweep } from '../suspension/kinematics'

export interface VirtualWorkStep {
  /** |ΔL + arm·Δθ| (mm) over the step: zero when chain growth obeys virtual work. */
  residual: number
  /** r_cog·|Δθ| (mm): what the residual would be with the cassette fixed to the frame. */
  cogTurn: number
}

/**
 * Virtual-work check on chain growth: with the cassette locked to the body
 * carrying the axle, the chain's tension T does work T·dL as that body turns
 * dθ about its instant centre, which must equal the chain force's moment
 * about the instant centre. So dL = −arm·dθ, where arm is the signed distance
 * from the instant centre to the tension line (from the sprocket before the
 * cog to the cog). It holds for any linkage whose sprockets before the cog are
 * on the frame (no jackshaft, no idler on a moving body).
 *
 * Checked over central differences at interior samples, in mm rather than
 * per radian: where the instant centre is metres away the body barely turns,
 * and a rate per radian would divide two tiny numbers. Samples whose instant
 * centre is at infinity are skipped.
 */
export function virtualWorkSteps(
  suspension: Suspension,
  sweep: Sweep,
  cog: number,
): VirtualWorkStep[] {
  const carrier = suspension.bodies.find(
    (b) => b.id !== FRAME_BODY && b.points.includes(suspension.rearAxle),
  )!.id
  const { samples } = sweep
  const growth = chainGrowth(suspension, sweep, cog)
  const steps: VirtualWorkStep[] = []
  for (let i = 1; i < samples.length - 1; i++) {
    const ic = samples[i]!.instantCentres.axle
    if (ic?.kind !== 'point') continue
    const dTheta = samples[i + 1]!.poses[carrier]!.angle - samples[i - 1]!.poses[carrier]!.angle
    const wraps = chainWraps(suspension, samples[i]!, cog)
    const before = wraps.at(-2)!
    const leave =
      Math.atan2(before.from.y - before.centre.y, before.from.x - before.centre.x) + before.sweep
    const p = {
      x: before.centre.x + before.radius * Math.cos(leave),
      y: before.centre.y + before.radius * Math.sin(leave),
    }
    const q = wraps.at(-1)!.from
    const u = { x: q.x - p.x, y: q.y - p.y }
    const arm = ((ic.x - p.x) * u.y - (ic.y - p.y) * u.x) / Math.hypot(u.x, u.y)
    const dL = growth[i + 1]!.growth - growth[i - 1]!.growth
    steps.push({
      residual: Math.abs(dL + arm * dTheta),
      cogTurn: sprocketRadius(cog) * Math.abs(dTheta),
    })
  }
  return steps
}

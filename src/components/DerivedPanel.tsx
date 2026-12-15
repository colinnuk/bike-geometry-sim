import type { ReactNode } from 'react'
import type { Derived } from '../geometry/solve'

const mm = (value: number) => `${Math.round(value)} mm`
const degrees = (value: number) => `${value.toFixed(1)}°`

function Angle({ nominal, effective }: { nominal: number; effective: number }) {
  // Small tolerance so a difference of exactly 0.1° isn't lost to float error.
  const showEffective = Math.abs(effective - nominal) >= 0.1 - 1e-9
  return (
    <>
      {degrees(nominal)}
      {showEffective && (
        <span className="ml-1 text-slate-500 dark:text-slate-400">
          (effective {degrees(effective)})
        </span>
      )}
    </>
  )
}

function Length({ nominal, effective }: { nominal: number; effective: number }) {
  const showEffective = Math.abs(effective - nominal) >= 1 - 1e-9
  return (
    <>
      {mm(nominal)}
      {showEffective && (
        <span className="ml-1 text-slate-500 dark:text-slate-400">(effective {mm(effective)})</span>
      )}
    </>
  )
}

export default function DerivedPanel({ derived }: { derived: Derived }) {
  const rows: [string, ReactNode][] = [
    ['Reach', <Length nominal={derived.nominalReach} effective={derived.reach} />],
    ['Stack', <Length nominal={derived.nominalStack} effective={derived.stack} />],
    ['Chainstay', mm(derived.chainstayLength)],
    ['BB drop', mm(derived.bbDrop)],
    ['Wheelbase', mm(derived.wheelbase)],
    ['Front centre', mm(derived.frontCentre)],
    ['Trail', mm(derived.trail)],
    ['BB height', mm(derived.bbHeight)],
    ['Effective top tube', mm(derived.effectiveTopTube)],
    ['Head angle', <Angle nominal={derived.headAngle} effective={derived.effectiveHeadAngle} />],
    ['Seat angle', <Angle nominal={derived.seatAngle} effective={derived.effectiveSeatAngle} />],
  ]

  return (
    <section aria-labelledby="derived-heading" className="flex flex-col gap-2">
      <h2 id="derived-heading" className="text-sm font-semibold">
        Derived geometry
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
            <dd className="text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

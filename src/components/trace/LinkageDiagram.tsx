import { memo } from 'react'
import type { TopologyTemplate } from '../../tracing/templates'

interface Props {
  template: TopologyTemplate
  /** The point to pick out. */
  highlight: string
  className?: string
}

const PAD = 30

/**
 * A template's linkage at its default positions: each body as lines joining
 * its points in order, each point as a dot, with one point highlighted.
 */
function LinkageDiagram({ template, highlight, className }: Props) {
  const points = Object.entries(template.points)
  const xs = points.map(([, p]) => p.x)
  // SVG y runs down; the template's runs up.
  const ys = points.map(([, p]) => -p.y)
  const minX = Math.min(...xs) - PAD
  const minY = Math.min(...ys) - PAD
  const width = Math.max(...xs) + PAD - minX
  const height = Math.max(...ys) + PAD - minY
  const at = (name: string) => {
    const p = template.points[name]
    return p ? { x: p.x, y: -p.y } : null
  }

  return (
    <svg
      role="img"
      aria-label={`${highlight} in the ${template.label} linkage`}
      viewBox={`${minX} ${minY} ${width} ${height}`}
      className={className ?? 'h-16 w-24 shrink-0 dark:rounded dark:bg-slate-300'}
    >
      {template.topology.bodies.map((body) => (
        <g key={body.id} data-body={body.id} stroke="#64748b" strokeWidth={8} strokeLinecap="round">
          {body.points.slice(1).map((name, i) => {
            const from = at(body.points[i]!)
            const to = at(name)
            if (!from || !to) return null
            return <line key={name} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />
          })}
        </g>
      ))}
      {points.map(([name, p]) => {
        const lit = name === highlight
        return (
          <circle
            key={name}
            data-point={name}
            data-highlighted={lit}
            cx={p.x}
            cy={-p.y}
            r={lit ? 24 : 12}
            fill={lit ? '#dc2626' : '#334155'}
            stroke={lit ? '#fff' : 'none'}
            strokeWidth={lit ? 6 : 0}
          />
        )
      })}
    </svg>
  )
}

/** Memoised: its props rarely change while the panel around it re-renders on every edit. */
export default memo(LinkageDiagram)

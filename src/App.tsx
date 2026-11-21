import BikeCanvas from './components/BikeCanvas'
import DerivedPanel from './components/DerivedPanel'
import GeometryControls from './components/GeometryControls'
import { useWorkingCopy } from './editing/workingCopy'
import { GENERIC_TRAIL } from './geometry/genericTrail'

export default function App() {
  const [{ geometry, lastValid, error }, dispatch] = useWorkingCopy(GENERIC_TRAIL)

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 md:h-screen md:flex-row">
      <aside
        aria-label="Bike controls"
        className="flex w-full shrink-0 flex-col gap-4 border-b border-slate-200 bg-white p-4 md:w-80 md:overflow-y-auto md:border-r md:border-b-0"
      >
        <h1 className="text-lg font-semibold">Bike Geometry Sim</h1>
        {lastValid && <DerivedPanel derived={lastValid.derived} />}
        <GeometryControls geometry={geometry} error={error} dispatch={dispatch} />
      </aside>
      <main className="flex min-h-[50vh] flex-1 md:min-h-0">
        <section aria-label="Bike drawing" className="flex flex-1 p-4">
          {lastValid && <BikeCanvas points={lastValid.points} />}
        </section>
      </main>
    </div>
  )
}

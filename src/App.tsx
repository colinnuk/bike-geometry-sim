export default function App() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 md:h-screen md:flex-row">
      <aside
        aria-label="Bike controls"
        className="flex w-full shrink-0 flex-col gap-4 border-b border-slate-200 bg-white p-4 md:w-80 md:overflow-y-auto md:border-r md:border-b-0"
      >
        <h1 className="text-lg font-semibold">Bike Geometry Sim</h1>
        <p className="text-sm text-slate-500">Geometry controls will appear here.</p>
      </aside>
      <main className="flex min-h-[50vh] flex-1 md:min-h-0">
        <section
          aria-label="Bike drawing"
          className="flex flex-1 items-center justify-center p-4 text-sm text-slate-400"
        >
          The bike drawing will appear here.
        </section>
      </main>
    </div>
  )
}

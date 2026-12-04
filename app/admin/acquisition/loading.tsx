/**
 * Loading state for the acquisition pages. These screens read several tables in
 * parallel, which is fast but not instant on a cold Worker.
 */
export default function AcquisitionLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-live="polite">
      <div>
        <p className="eyebrow">AKTU intelligence</p>
        <h1 className="mt-1 text-2xl">Loading acquisition data…</h1>
        <p className="mt-1 text-sm text-muted">Reading sources, jobs and research state from the database.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, index) => (
          <div key={index} className="card animate-pulse px-4 py-3">
            <div className="h-2.5 w-20 rounded bg-line" />
            <div className="mt-2 h-5 w-10 rounded bg-line" />
          </div>
        ))}
      </div>
      <div className="card animate-pulse p-5">
        <div className="h-3 w-32 rounded bg-line" />
        <div className="mt-3 h-2.5 w-full rounded bg-line" />
        <div className="mt-2 h-2.5 w-4/5 rounded bg-line" />
      </div>
    </div>
  );
}

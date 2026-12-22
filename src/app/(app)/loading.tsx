export default function Loading() {
  return (
    <div className="animate-pulse space-y-5" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-56 rounded bg-slate-200" />
      <div className="h-24 rounded-lg border border-line bg-white" />
      <div className="h-96 rounded-lg border border-line bg-white" />
    </div>
  );
}

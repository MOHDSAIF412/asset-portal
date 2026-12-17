"use client";
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="flex min-h-[50vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-lg font-semibold">Something went wrong</p>
      <p className="text-sm text-muted">The error has been logged on the server. Try again, and tell your administrator if it keeps happening.</p>
      <button onClick={reset} className="rounded-md border border-line px-3 py-1.5 text-sm">Try again</button>
    </main>
  );
}

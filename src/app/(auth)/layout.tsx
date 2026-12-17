export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-md bg-brand-600 text-sm font-bold text-white">AP</span>
          <span className="font-semibold">Asset Portal</span>
        </div>
        <div className="rounded-lg border border-line bg-white p-6 shadow-sm">{children}</div>
      </div>
    </main>
  );
}

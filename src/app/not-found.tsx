import Link from "next/link";
export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-lg font-semibold">Not found</p>
      <p className="text-sm text-muted">That record doesn&apos;t exist, or it&apos;s outside the locations you can access.</p>
      <Link href="/" className="text-sm text-brand-600">Back to the dashboard</Link>
    </main>
  );
}

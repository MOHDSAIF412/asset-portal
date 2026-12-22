import { Mark } from "@/components/brand";
import { TowerSection } from "@/components/tower-section";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className="flex flex-col bg-white px-6 py-8 sm:px-12">
        <div className="flex items-center gap-3">
          <Mark size={32} />
          <span className="text-lg font-semibold tracking-[-0.01em]">Asset Portal</span>
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">{children}</div>
      </div>
      <div className="relative hidden overflow-hidden bg-brand-950 lg:block" aria-hidden>
        <TowerSection />
      </div>
    </main>
  );
}

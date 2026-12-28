import Link from "next/link";
import type { ReactNode, ComponentProps } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

const btn = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 border-transparent shadow-card",
  secondary: "bg-white text-ink border-slate-200 hover:bg-slate-50 hover:border-slate-300",
  danger: "bg-white text-red-700 border-red-200 hover:bg-red-50",
  ghost: "bg-transparent border-transparent text-muted hover:bg-slate-100 hover:text-ink",
};
export type BtnVariant = keyof typeof btn;
export const btnClass = (v: BtnVariant = "secondary", size: "sm" | "md" = "md") =>
  cx(
    "inline-flex items-center justify-center gap-1.5 rounded-md border font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap",
    size === "sm" ? "min-h-8 px-3 py-1 text-[13px]" : "min-h-10 px-4 py-2 text-sm",
    btn[v],
  );

export function Button({ variant = "secondary", size = "md", className, ...p }: ComponentProps<"button"> & { variant?: BtnVariant; size?: "sm" | "md" }) {
  return <button {...p} className={cx(btnClass(variant, size), className)} />;
}
export function LinkButton({ variant = "secondary", size = "md", className, ...p }: ComponentProps<typeof Link> & { variant?: BtnVariant; size?: "sm" | "md" }) {
  return <Link {...p} className={cx(btnClass(variant, size), className)} />;
}

export function PageHeader({ title, subtitle, actions, crumbs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: { href?: string; label: string }[] }) {
  return (
    <div className="mb-6">
      {crumbs && (
        <nav className="mb-2 text-[13px] text-muted" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && <span className="mx-1.5 text-slate-300">/</span>}
              {c.href ? <Link className="hover:text-brand-600" href={c.href}>{c.label}</Link> : c.label}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold leading-tight tracking-[-0.01em] sm:text-[28px]">{title}</h1>
          {subtitle && <div className="mt-1 max-w-[75ch] text-sm text-muted">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Card({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx("min-w-0 rounded-lg border border-line bg-white shadow-card", !pad && "overflow-hidden", className)}>
      {(title || actions) && (
        <header className={cx("flex flex-wrap items-center justify-between gap-2 px-5 pt-4", pad ? "" : "border-b border-line pb-3.5")}>
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {actions}
        </header>
      )}
      <div className={pad ? (title || actions ? "px-5 pb-5 pt-3.5" : "p-5") : ""}>{children}</div>
    </section>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <p className="text-base font-semibold">{title}</p>
      {children && <p className="mt-1 max-w-md text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* Routine states stay quiet (grey pill, coloured dot). Only states that need action are tinted. */
const quiet = "bg-slate-100 text-slate-700";
const tones = {
  gray: [quiet, "bg-slate-400"],
  blue: [quiet, "bg-sky-600"],
  green: [quiet, "bg-brand-500"],
  amber: ["bg-amber-100/70 text-amber-900", "bg-amber-500"],
  orange: ["bg-orange-100/80 text-orange-900", "bg-orange-500"],
  red: ["bg-red-100/80 text-red-800", "bg-red-600"],
  violet: ["bg-violet-100/70 text-violet-800", "bg-violet-600"],
};
export type Tone = keyof typeof tones;
export function Badge({ tone = "gray", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", tones[tone][0])}>
      <span className={cx("h-1.5 w-1.5 shrink-0 rounded-full", tones[tone][1])} aria-hidden />
      {children}
    </span>
  );
}

/** One card split into figures. Replaces rows of separate boxes. */
export function StatStrip({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("mb-5 overflow-hidden rounded-lg border border-line bg-white shadow-card", className)}><div className="-mb-px -mr-px flex flex-wrap">{children}</div></div>;
}
export function Stat({ label, value, note, href, alert, small }: { label: string; value: ReactNode; note?: ReactNode; href?: string; alert?: boolean; small?: boolean }) {
  const cls = "min-w-0 grow basis-1/2 border-b border-r border-line px-5 py-4 sm:basis-36";
  const body = (
    <>
      <p className="text-[13px] text-muted">{label}</p>
      <div className={cx("mt-1", !small && "text-2xl font-semibold leading-tight tracking-[-0.01em]", alert && "text-red-700")}>{value}</div>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </>
  );
  return href ? <Link href={href} className={cx(cls, "transition-colors hover:bg-brand-50/60")}>{body}</Link> : <div className={cls}>{body}</div>;
}

export function Alert({ tone = "red", children }: { tone?: "red" | "green" | "amber" | "blue"; children: ReactNode }) {
  const c = { red: "border-red-200 bg-red-50 text-red-800", green: "border-brand-200 bg-brand-50 text-brand-700", amber: "border-amber-200 bg-amber-50 text-amber-900", blue: "border-slate-200 bg-slate-50 text-slate-700" }[tone];
  return <div role={tone === "red" ? "alert" : "status"} className={cx("rounded-md border px-4 py-2.5 text-sm", c)}>{children}</div>;
}

/** Input styling without a width, for filter bars that size their own inputs (w-56, w-auto). */
export const inputBase =
  "block rounded-md border border-slate-300 bg-white px-3 py-2 text-base placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100 disabled:bg-slate-100 disabled:text-slate-500 aria-[invalid=true]:border-red-500 sm:min-h-10 sm:text-sm";
export const inputClass =
  "block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100 disabled:bg-slate-100 disabled:text-slate-500 aria-[invalid=true]:border-red-500 sm:min-h-10 sm:text-sm";

export function Field({ label, htmlFor, error, hint, required, children, className }: { label: string; htmlFor?: string; error?: string[] | string; hint?: ReactNode; required?: boolean; children: ReactNode; className?: string }) {
  const msg = Array.isArray(error) ? error[0] : error;
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium text-slate-700">
        {label}
        {required && <span className="text-red-600"> *</span>}
      </label>
      {children}
      {msg ? <p className="mt-1 text-xs text-red-700">{msg}</p> : hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

/**
 * `stack` turns each row into a small card on phones, so nothing is hidden off to the side.
 * Give a cell a data-label to print its heading in front of it there; the naming cell needs none.
 */
export function Table({ children, stack, className }: { children: ReactNode; stack?: boolean; className?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className={cx(className, stack && "stack-table", "w-full text-sm [&>tbody:last-child>tr:last-child>td]:border-b-0 [&>tbody>tr]:transition-colors [&>tbody>tr:hover]:bg-slate-50")}>{children}</table>
    </div>
  );
}
export const th = "border-b border-line bg-slate-50 px-3 py-2.5 text-left text-[13px] font-medium text-muted whitespace-nowrap first:pl-5 last:pr-5";
export const td = "border-b border-line px-3 py-3 align-top first:pl-5 last:pr-5";

export function DL({ items, cols = 3 }: { items: [string, ReactNode][]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cx("grid gap-x-6 gap-y-4", cols === 3 ? "grid-cols-2 lg:grid-cols-3" : cols === 2 && "sm:grid-cols-2")}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-[13px] text-muted">{k}</dt>
          <dd className="mt-0.5 break-words text-sm font-medium">{v === null || v === undefined || v === "" ? <span className="text-slate-400">—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Pagination({ page, pageSize, total, href }: { page: number; pageSize: number; total: number; href: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3 text-sm text-muted">
      <span>
        {from}–{Math.min(page * pageSize, total)} of {total.toLocaleString()}
      </span>
      <div className="flex gap-1">
        {page > 1 ? <LinkButton size="sm" href={href(page - 1)}>Previous</LinkButton> : <Button size="sm" disabled>Previous</Button>}
        {page < pages ? <LinkButton size="sm" href={href(page + 1)}>Next</LinkButton> : <Button size="sm" disabled>Next</Button>}
      </div>
    </div>
  );
}

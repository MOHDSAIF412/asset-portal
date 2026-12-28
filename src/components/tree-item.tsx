"use client";
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/** One row of a tree with its children folded under it. The row can hold buttons and dialogs. */
export function TreeItem({ name, depth, open: startOpen, row, children }: { name: string; depth: number; open: boolean; row: ReactNode; children?: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  return (
    <li>
      <div className="flex items-center border-b border-line pl-[calc(0.5rem+var(--depth)*0.75rem)] pr-3 sm:pl-[calc(0.75rem+var(--depth)*1.375rem)]" style={{ "--depth": depth } as CSSProperties}>
        {children ? (
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id} aria-label={`${open ? "Close" : "Open"} ${name}`} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-ink">
            <ChevronRight size={16} className={open ? "rotate-90 transition-transform" : "transition-transform"} aria-hidden />
          </button>
        ) : (
          <span className="w-8 shrink-0" />
        )}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 py-1.5">{row}</div>
      </div>
      {children && <ul id={id} hidden={!open}>{children}</ul>}
    </li>
  );
}

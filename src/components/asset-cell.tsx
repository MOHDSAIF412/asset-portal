import Link from "next/link";
import type { ReactNode } from "react";
import { CriticalityBadge } from "./status";

/** How an asset is named in every table: name first, code under it, one link. */
export function AssetCell({ href, code, name, criticality, note }: { href: string; code: string; name: string; criticality?: string; note?: ReactNode }) {
  return (
    <div className="min-w-40">
      <Link href={href} className="group block">
        <span className="block font-semibold group-hover:text-brand-600">{name}</span>
        <span className="flex flex-wrap items-center gap-x-3 text-[13px]"><span className="font-mono text-brand-600">{code}</span>{criticality && <CriticalityBadge v={criticality} />}</span>
      </Link>
      {note && <div className="mt-0.5 text-[13px] text-muted">{note}</div>}
    </div>
  );
}

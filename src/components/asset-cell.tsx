import Link from "next/link";
import type { ReactNode } from "react";

/** How an asset is named in every table: name first, code under it, one link. */
export function AssetCell({ href, code, name, note }: { href: string; code: string; name: string; note?: ReactNode }) {
  return (
    <div className="min-w-44">
      <Link href={href} className="group block">
        <span className="block font-semibold group-hover:text-brand-600">{name}</span>
        <span className="block font-mono text-[13px] text-brand-600">{code}</span>
      </Link>
      {note && <div className="mt-0.5 text-[13px] text-muted">{note}</div>}
    </div>
  );
}

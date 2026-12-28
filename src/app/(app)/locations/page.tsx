import type { ReactNode } from "react";
import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { assetCountsByNode, listLevels, listNodes } from "@/server/services/locations";
import { Badge, btnClass, Card, cx, EmptyState, PageHeader } from "@/components/ui";
import { TreeItem } from "@/components/tree-item";
import { AddNodeDialog, EditNodeDialog, LevelDialog, LocationImportForm } from "@/components/location-dialogs";

export const metadata = { title: "Locations" };

export default async function LocationsPage({ searchParams }: { searchParams: Promise<{ inactive?: string }> }) {
  const actor = await requireActor("locations:view");
  const sp = await searchParams;
  const [levels, nodes, counts] = await Promise.all([listLevels(db, actor), listNodes(db, actor, { includeInactive: sp.inactive === "1" }), assetCountsByNode(db, actor)]);
  const activeLevels = levels.filter((l) => l.active);
  const can = (p: "locations:create" | "locations:edit" | "locations:manage") => actor.permissions.has(p);
  const inside = new Map<string, typeof nodes>();
  const shown = new Set(nodes.map((n) => n.id));
  const tops = nodes.filter((n) => !n.parentId || !shown.has(n.parentId));
  for (const n of nodes) if (n.parentId && shown.has(n.parentId)) inside.set(n.parentId, [...(inside.get(n.parentId) ?? []), n]);
  // A long tree opens at site level, a short one opens in full.
  const openTo = nodes.length > 40 ? 2 : Infinity;
  const render = (n: (typeof nodes)[number], depth: number): ReactNode => {
    const kids = inside.get(n.id);
    const has = counts.get(n.id) ?? 0;
    return (
      <TreeItem
        key={n.id}
        name={n.name}
        depth={depth}
        open={depth < openTo}
        row={
          <>
            <span className={cx("text-sm", depth < 3 && "font-semibold", !n.active && "opacity-60")}>{n.name}</span>
            {n.code !== n.name && <span className="font-mono text-[13px] text-muted">{n.code}</span>}
            <span className="text-[13px] text-muted">{n.levelName}</span>
            {!n.active && <Badge tone="red">Inactive</Badge>}
            {n.inScope && has > 0 && <Link className="text-[13px] text-brand-600 hover:underline" href={`/assets?locationId=${n.id}`}>{has.toLocaleString()} asset{has === 1 ? "" : "s"}</Link>}
            <span className="ml-auto flex gap-1">
              {n.inScope && n.active && can("locations:create") && <AddNodeDialog parentId={n.id} parentLabel={n.name} levels={activeLevels.filter((l) => l.depth > n.depth)} />}
              {n.inScope && can("locations:edit") && <EditNodeDialog node={{ ...n, depth }} />}
            </span>
          </>
        }
      >
        {kids?.map((k) => render(k, depth + 1))}
      </TreeItem>
    );
  };
  return (
    <>
      <PageHeader
        title="Locations"
        subtitle="Clients, projects, sites, buildings, floors and rooms."
        actions={
          <>
            <Link className={btnClass("ghost")} href={sp.inactive === "1" ? "/locations" : "/locations?inactive=1"}>{sp.inactive === "1" ? "Hide inactive" : "Show inactive"}</Link>
            {can("locations:create") && actor.allLocations && <AddNodeDialog parentId={null} parentLabel="" levels={activeLevels.slice(0, 1)} />}
          </>
        }
      />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card pad={false}>
          {nodes.length === 0 ? (
            <EmptyState title="No locations yet">Start with a client, then add projects, sites and buildings inside it.</EmptyState>
          ) : (
            <ul className="-mb-px">{tops.map((n) => render(n, 0))}</ul>
          )}
        </Card>
        <div className="space-y-5">
        <Card title="Hierarchy levels" actions={can("locations:manage") ? <LevelDialog /> : undefined}>
          <ol className="space-y-1.5 text-sm">
            {levels.map((l) => (
              <li key={l.id} className={`flex items-center gap-2 ${l.active ? "" : "opacity-50"}`}>
                <span className="w-5 text-right tabular-nums text-muted">{l.depth}.</span>
                <span className="font-medium">{l.name}</span>
                {l.allowAssets ? <span className="text-[13px] text-muted">holds assets</span> : null}
                {!l.active && <Badge tone="red">inactive</Badge>}
                {can("locations:manage") && <span className="ml-auto"><LevelDialog level={l} /></span>}
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-muted">New levels are added at the bottom. Locations can skip levels, but a child is always at a deeper level than its parent.</p>
        </Card>
        {can("locations:create") && (
          <Card title="Import from Excel">
            <p className="mb-3 text-sm text-muted">
              Load a whole site at once: one row per room, with a code and name column for each level. <a className="text-brand-600 hover:underline" href="/api/locations/template">Download the template</a>.
            </p>
            <LocationImportForm />
          </Card>
        )}
        </div>
      </div>
    </>
  );
}

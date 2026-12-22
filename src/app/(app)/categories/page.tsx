import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listCategories, listDisciplines, listFields } from "@/server/services/categories";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { CategoryDialog, DisciplineDialog, FieldDialog } from "@/components/category-dialogs";

export const metadata = { title: "Categories and types" };

export default async function CategoriesPage() {
  const actor = await requireActor("categories:view");
  const [cats, discs, fields] = await Promise.all([listCategories(db, actor), listDisciplines(db, actor), listFields(db, actor)]);
  const can = (p: "categories:create" | "categories:edit" | "categories:manage") => actor.permissions.has(p);
  const children = (id: string | null) => cats.filter((c) => c.parentId === id);
  const discName = (id: string | null) => discs.find((d) => d.id === id)?.name;
  const render = (c: (typeof cats)[number], depth: number): React.ReactNode => {
    const fs = fields.filter((f) => f.categoryId === c.id);
    return (
      <li key={c.id}>
        <div className={`flex flex-wrap items-center gap-x-2 py-1.5 pr-3 ${c.active ? "" : "opacity-60"}`} style={{ paddingLeft: 20 + depth * 22 }}>
          <span className={depth === 0 ? "text-sm font-semibold" : "text-sm"}>{c.name}</span>
          {c.code !== c.name && <span className="font-mono text-[13px] text-muted">{c.code}</span>}
          <span className="text-[13px] text-muted">{[c.defaultUsefulLifeYears && `${c.defaultUsefulLifeYears} years`, discName(c.disciplineId)].filter(Boolean).join(", ")}</span>
          {!c.active && <Badge tone="red">Inactive</Badge>}
          <Link className="text-[13px] text-brand-600 hover:underline" href={`/assets?categoryId=${c.id}`}>Assets</Link>
          <span className="ml-auto flex gap-1">
            {c.level !== "type" && c.active && can("categories:create") && <CategoryDialog parent={c} disciplines={discs} />}
            {can("categories:manage") && <FieldDialog categoryId={c.id} />}
            {can("categories:edit") && <CategoryDialog cat={c} disciplines={discs} />}
          </span>
        </div>
        {fs.length > 0 && (
          <details className="group pb-2" style={{ paddingLeft: 20 + depth * 22 }}>
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[13px] text-muted hover:text-ink">
            <ChevronRight size={14} className="transition-transform group-open:rotate-90" aria-hidden />
            {fs.length} technical field{fs.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-1 pl-[18px]">
            {fs.map((f) => (
              <li key={f.id} className={`flex items-center gap-2 text-[13px] ${f.active ? "text-muted" : "text-slate-400 line-through"}`}>
                <span className="font-medium text-ink">{f.label}</span>
                <span className="font-mono">cf:{f.key}</span>
                <span>{f.fieldType}{f.unit ? ` (${f.unit})` : ""}{f.options ? `: ${f.options.join(", ")}` : ""}</span>
                {f.required && <Badge tone="amber">required</Badge>}
                {can("categories:manage") && <FieldDialog categoryId={c.id} field={f} />}
              </li>
            ))}
          </ul>
          </details>
        )}
        {children(c.id).length > 0 && <ul>{children(c.id).map((k) => render(k, depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <>
      <PageHeader title="Categories and types" subtitle="Each category sets a default useful life and its own technical fields." actions={can("categories:create") ? <CategoryDialog disciplines={discs} /> : undefined} />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card pad={false}>
          {cats.length === 0 ? <EmptyState title="No categories yet">Add categories such as HVAC, Electrical, Fire Protection and Furniture.</EmptyState> : <ul className="divide-y divide-line">{children(null).map((c) => render(c, 0))}</ul>}
        </Card>
        <Card title="Disciplines / trades" actions={can("categories:create") ? <DisciplineDialog /> : undefined}>
          {discs.length === 0 ? (
            <p className="text-sm text-muted">None yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {discs.map((d) => (
                <li key={d.id} className={`flex items-center gap-2 ${d.active ? "" : "opacity-50"}`}>
                  <span className="font-mono text-xs text-muted">{d.code}</span>
                  {d.name}
                  {can("categories:edit") && <span className="ml-auto"><DisciplineDialog d={d} /></span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

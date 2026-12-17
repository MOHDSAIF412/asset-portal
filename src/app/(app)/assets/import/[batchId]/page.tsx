import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getImport } from "@/server/services/import-export";
import { AppError } from "@/server/errors";
import { Alert, Badge, Card, PageHeader, Table, btnClass, td, th } from "@/components/ui";
import { CommitButtons } from "@/components/import-forms";

export const metadata = { title: "Import preview" };

export default async function BatchPage({ params, searchParams }: { params: Promise<{ batchId: string }>; searchParams: Promise<{ done?: string; show?: string }> }) {
  const actor = await requireActor("import_export:view");
  const { batchId } = await params;
  const sp = await searchParams;
  const b = await getImport(db, actor, batchId).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const show = sp.show === "all" ? "all" : sp.show === "valid" ? "valid" : b.invalidRows ? "errors" : "all";
  const rows = b.rows.filter((r) => (show === "errors" ? r.errors.length : show === "valid" ? !r.errors.length : true)).slice(0, 500);
  const nameKey = (d: Record<string, string>) => Object.keys(d).find((k) => k.toLowerCase().replace("*", "").trim() === "asset name");
  const codeKey = (d: Record<string, string>) => Object.keys(d).find((k) => k.toLowerCase().trim() === "asset code");
  return (
    <>
      <PageHeader
        title={b.fileName}
        crumbs={[{ href: "/assets/import", label: "Import & Export" }, { label: "Preview" }]}
        subtitle={`${b.totalRows} rows · ${b.validRows} valid · ${b.invalidRows} with errors`}
        actions={
          <>
            {b.invalidRows > 0 && <a className={btnClass("secondary")} href={`/api/import/${b.id}/errors`}>Download error report</a>}
            {b.status === "previewed" && b.createdBy === actor.userId && actor.permissions.has("import_export:create") && <CommitButtons id={b.id} valid={b.validRows} invalid={b.invalidRows} />}
          </>
        }
      />
      {sp.done && <div className="mb-4"><Alert tone="green">Imported {b.committedRows} row(s). Each one has a lifecycle entry and an audit record.</Alert></div>}
      {b.status === "discarded" && <div className="mb-4"><Alert tone="amber">This import was discarded.</Alert></div>}
      {b.status === "previewed" && b.validRows === 0 && <div className="mb-4"><Alert>No row is valid yet. Download the error report, fix the rows and upload the corrected file.</Alert></div>}
      <Card pad={false}>
        <div className="flex gap-1 border-b border-line p-2 text-sm">
          {(["errors", "valid", "all"] as const).map((k) => (
            <Link key={k} href={`?show=${k}`} className={`rounded px-2.5 py-1 ${show === k ? "bg-brand-50 font-medium text-brand-700" : "text-muted hover:bg-slate-100"}`}>
              {k === "errors" ? `With errors (${b.invalidRows})` : k === "valid" ? `Valid (${b.validRows})` : `All (${b.totalRows})`}
            </Link>
          ))}
        </div>
        <Table>
          <thead>
            <tr>
              <th className={th}>Row</th>
              <th className={th}>Asset</th>
              <th className={th}>Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const nk = nameKey(r.data);
              const ck = codeKey(r.data);
              return (
                <tr key={r.row} className={r.errors.length ? "bg-red-50/40" : ""}>
                  <td className={`${td} tabular-nums text-muted`}>{r.row}</td>
                  <td className={td}>
                    <div className="font-medium">{(nk && r.data[nk]) || <span className="text-muted">(no name)</span>}</div>
                    {ck && r.data[ck] && <div className="font-mono text-xs text-muted">Update {r.data[ck]}</div>}
                    {r.assetCode && r.assetId && <Link href={`/assets/${r.assetId}`} className="font-mono text-xs text-brand-600 hover:underline">{r.assetCode}</Link>}
                  </td>
                  <td className={td}>
                    {r.errors.length ? (
                      <ul className="list-inside list-disc text-xs text-red-800">{r.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                    ) : (
                      <Badge tone="green">{b.status === "committed" ? "Imported" : "Ready"}</Badge>
                    )}
                    {r.warnings.length > 0 && <ul className="mt-1 list-inside list-disc text-xs text-amber-800">{r.warnings.map((e, i) => <li key={i}>{e}</li>)}</ul>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
        {rows.length === 500 && <p className="p-3 text-xs text-muted">Showing the first 500 rows. The error report contains every failing row.</p>}
      </Card>
    </>
  );
}

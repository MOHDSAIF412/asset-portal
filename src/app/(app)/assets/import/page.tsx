import Link from "next/link";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listImports } from "@/server/services/import-export";
import { Badge, Card, PageHeader, Table, btnClass, td, th } from "@/components/ui";
import { UploadForm } from "@/components/import-forms";

export const metadata = { title: "Import & Export" };

export default async function ImportPage() {
  const actor = await requireActor("import_export:view");
  const batches = await listImports(db, actor);
  const canExport = actor.permissions.has("assets:export") || actor.permissions.has("import_export:export");
  return (
    <>
      <PageHeader title="Import and export" crumbs={[{ href: "/assets", label: "Asset register" }, { label: "Import and export" }]} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="1. Get the template">
          <p className="mb-3 text-sm text-muted">The template&apos;s Reference sheet lists your valid category codes, discipline codes, location paths and technical fields.</p>
          <a className={btnClass("secondary")} href="/api/import/template">Download template (.xlsx)</a>
        </Card>
        <Card title="2. Upload and preview">{actor.permissions.has("import_export:create") ? <UploadForm /> : <p className="text-sm text-muted">You can view imports but not run them.</p>}</Card>
        <Card title="Correct existing data">
          <p className="mb-3 text-sm text-muted">Export the register, fix cells in Excel, and upload the file. Rows with an Asset Code update that asset (blank cells are left unchanged); rows without one create new assets.</p>
          {canExport && <a className={btnClass("secondary")} href="/api/export/assets?format=xlsx">Export register (.xlsx)</a>}
        </Card>
      </div>
      <Card title="Recent imports" className="mt-4" pad={false}>
        {batches.length === 0 ? (
          <p className="p-5 text-sm text-muted">No imports yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th className={th}>File</th>
                <th className={th}>Uploaded</th>
                <th className={th}>Status</th>
                <th className={`${th} text-right`}>Rows</th>
                <th className={`${th} text-right`}>With errors</th>
                <th className={`${th} text-right`}>Imported</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td className={td}><Link className="text-brand-600 hover:underline" href={`/assets/import/${b.id}`}>{b.fileName}</Link></td>
                  <td className={`${td} text-xs text-muted`}>{b.createdAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" })}</td>
                  <td className={td}><Badge tone={b.status === "committed" ? "green" : b.status === "discarded" ? "gray" : "amber"}>{b.status === "previewed" ? "Awaiting review" : b.status === "committed" ? "Imported" : "Discarded"}</Badge></td>
                  <td className={`${td} text-right tabular-nums`}>{b.totalRows}</td>
                  <td className={`${td} text-right tabular-nums`}>{b.invalidRows}</td>
                  <td className={`${td} text-right tabular-nums`}>{b.committedRows}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

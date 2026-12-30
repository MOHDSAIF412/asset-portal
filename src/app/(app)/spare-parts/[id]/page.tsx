import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { AppError } from "@/server/errors";
import { CENTRAL_STORE, getSparePart } from "@/server/services/stock";
import { stockFormOptions } from "@/server/services/stock-form-options";
import { Alert, Badge, Card, DL, PageHeader, Stat, StatStrip, Table, cx, td, th } from "@/components/ui";
import { shortPlace } from "@/components/place";
import { CountDialog, ReceiveDialog, RetirePartButton, SparePartDialog } from "@/components/stock-forms";
import { STOCK_MOVEMENT, quantity } from "@/lib/domain";

export const metadata = { title: "Spare part" };
const dt = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" });

export default async function SparePartPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("stock:view");
  const { id } = await params;
  const d = await getSparePart(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const { part } = d;
  const form = d.canEdit ? await stockFormOptions(db, actor, part) : null;
  const details = (
    [
      ["Shelf or bin", part.shelf],
      ["For assets of type", d.category],
      ["Manufacturer", part.manufacturer],
      ["Supplier", part.supplier],
      ["Notes", part.notes && <span className="whitespace-pre-wrap">{part.notes}</span>],
    ] as [string, React.ReactNode][]
  ).filter(([, v]) => v);
  return (
    <>
      <PageHeader
        crumbs={[{ href: "/spare-parts", label: "Spare parts" }, { label: part.code }]}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {part.name}
            {!part.active && <Badge tone="gray">Retired</Badge>}
          </span>
        }
        subtitle={<span className="font-mono">{part.code}</span>}
        actions={
          form && (
            <>
              <RetirePartButton id={part.id} active={part.active} name={part.name} />
              <SparePartDialog part={part} {...form} />
              <CountDialog id={part.id} unit={part.unit} onHand={part.onHand} />
              {part.active && <ReceiveDialog id={part.id} unit={part.unit} />}
            </>
          )
        }
      />
      {d.short && <div className="mb-4"><Alert tone="amber">Below its minimum by {quantity(part.minLevel! - part.onHand, part.unit)}.</Alert></div>}
      <StatStrip>
        <Stat label="In stock" value={quantity(part.onHand, part.unit)} alert={d.short} />
        <Stat label="Minimum" value={part.minLevel == null ? "Not set" : quantity(part.minLevel, part.unit)} />
        <Stat label="Used in 12 months" value={quantity(d.usedLastYear, part.unit)} />
        <Stat label="Kept at" value={<span className="text-sm font-semibold" title={d.store ?? undefined}>{d.store ? shortPlace(d.store) : CENTRAL_STORE}</span>} small />
      </StatStrip>
      <div className="space-y-4">
        {details.length > 0 && <Card title="Details"><DL items={details} /></Card>}
        <Card title="Stock history" pad={false}>
          {d.history.length === 0 ? (
            <p className="p-5 text-sm text-muted">No stock has moved yet.</p>
          ) : (
            <Table stack>
              <thead>
                <tr>
                  <th className={th}>When</th>
                  <th className={th}>What</th>
                  <th className={th}>Change</th>
                  <th className={th}>Left</th>
                  <th className={th}>Job or reference</th>
                  <th className={th}>By</th>
                </tr>
              </thead>
              <tbody>
                {d.history.map((m) => (
                  <tr key={m.id}>
                    <td className={`${td} whitespace-nowrap`} data-label="When">{dt(m.at)}</td>
                    <td className={`${td} font-medium`} data-label="What">{STOCK_MOVEMENT[m.kind]}</td>
                    <td className={cx(td, "whitespace-nowrap tabular-nums")} data-label="Change">{m.quantity > 0 && "+"}{m.quantity === 0 ? "No change" : m.quantity.toLocaleString("en-US")}</td>
                    <td className={cx(td, "whitespace-nowrap font-semibold tabular-nums")} data-label="Left">{m.balance.toLocaleString("en-US")}</td>
                    <td className={td} data-label="Job or ref." data-blank={!m.job && !m.reference && !m.note ? "" : undefined}>
                      {m.job && (m.job.id ? <Link href={`/work-orders/${m.job.id}`} className="hover:underline"><span className="font-mono text-[13px] text-brand-600">{m.job.number}</span> {m.job.title}</Link> : <span className="text-muted">{m.job.number}</span>)}
                      {[m.reference, m.note].filter(Boolean).join(" · ")}
                    </td>
                    <td className={td} data-label="By">{m.byName}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {d.moreHistory && <p className="border-t border-line px-5 py-3 text-sm text-muted">Showing the latest 100 entries.</p>}
        </Card>
      </div>
    </>
  );
}

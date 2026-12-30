import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { AppError } from "@/server/errors";
import { parseListQuery } from "@/server/services/assets";
import { assetLabels } from "@/server/services/labels";
import { appUrl } from "@/server/services/email";
import { addressProblem } from "@/lib/labels";
import { Alert, Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { LabelSheets } from "@/components/label-sheets";
import { placeParts } from "@/components/place";

export const metadata = { title: "QR labels" };

type SP = Record<string, string | string[] | undefined>;

export default async function LabelsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requireActor("assets:view");
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : undefined;
  const base = appUrl();
  const res = await assetLabels(db, actor, base, { id, query: parseListQuery({ ...sp, page: undefined, pageSize: undefined }), batch: Number(sp.batch) || 1 }).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const batchHref = (n: number) => {
    const u = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string"));
    u.set("batch", String(n));
    return `/assets/labels?${u}`;
  };
  const problem = addressProblem(base);
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="QR labels"
          crumbs={[{ href: "/assets", label: "Asset register" }, { label: "QR labels" }]}
          subtitle={`${res.total.toLocaleString()} asset${res.total === 1 ? "" : "s"}. Scanning a label with a phone camera opens the asset, where people can report a fault or add a photo.`}
          actions={
            res.batches > 1 && (
              <>
                <span className="self-center text-sm text-muted">Batch {res.batch} of {res.batches}</span>
                {res.batch > 1 && <LinkButton href={batchHref(res.batch - 1)}>Previous batch</LinkButton>}
                {res.batch < res.batches && <LinkButton href={batchHref(res.batch + 1)}>Next batch</LinkButton>}
              </>
            )
          }
        />
        {problem && (
          <div className="mb-4">
            <Alert tone="amber">
              {problem === "local" ? (
                <>Don&apos;t print these yet. They lead to {base}, which only opens on this computer. Print from the online portal, or set APP_URL to the address phones use.</>
              ) : (
                <>These labels lead to {base}. That address belongs to the current server and stops working if the server changes, and printed labels can&apos;t be updated. Get a permanent web address before you label the whole site.</>
              )}
            </Alert>
          </div>
        )}
      </div>
      {res.labels.length === 0 ? (
        <Card><EmptyState title="No labels to print" action={<LinkButton href="/assets">Back to the register</LinkButton>}>Archived assets don&apos;t get a label. Otherwise, try wider filters in the register.</EmptyState></Card>
      ) : (
        <LabelSheets key={`${id ?? ""}-${res.batch}`} labels={res.labels.map((l) => ({ ...l, place: placeParts(l.place).slice(-2).join(" › ") }))} />
      )}
    </>
  );
}

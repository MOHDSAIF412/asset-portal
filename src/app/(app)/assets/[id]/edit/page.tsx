import { notFound } from "next/navigation";
import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { getAssetProfile } from "@/server/services/assets";
import { assetFormData } from "@/server/form-data";
import { AssetForm } from "@/components/asset-form";
import { Alert, PageHeader } from "@/components/ui";
import { AppError } from "@/server/errors";

export const metadata = { title: "Edit asset" };

export default async function EditAsset({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor("assets:edit");
  const { id } = await params;
  const p = await getAssetProfile(db, actor, id).catch((e) => {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  });
  const data = await assetFormData(actor);
  const a = p.asset;
  return (
    <>
      <PageHeader title={`Edit ${a.assetCode}`} subtitle={a.name} crumbs={[{ href: "/assets", label: "Asset Register" }, { href: `/assets/${a.id}`, label: a.assetCode }, { label: "Edit" }]} />
      {a.archivedAt ? (
        <Alert>This asset is archived. Restore it before editing.</Alert>
      ) : (
        <AssetForm mode="edit" initial={{ ...a, parentAssetCode: p.parent?.assetCode ?? "" }} {...data} cancelHref={`/assets/${a.id}`} />
      )}
    </>
  );
}

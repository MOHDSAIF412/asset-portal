import { requireActor } from "@/server/request";
import { assetFormData } from "@/server/form-data";
import { AssetForm } from "@/components/asset-form";
import { Card, EmptyState, LinkButton, PageHeader } from "@/components/ui";

export const metadata = { title: "Add asset" };

export default async function NewAsset() {
  const actor = await requireActor("assets:create");
  const data = await assetFormData(actor);
  const ready = data.categories.some((c) => c.level === "category" && c.active) && data.locations.some((l) => l.selectable);
  return (
    <>
      <PageHeader title="Add asset" crumbs={[{ href: "/assets", label: "Asset register" }, { label: "Add asset" }]} />
      {ready ? (
        <AssetForm mode="create" initial={{ maintenanceClass: "maintainable", currency: "AED" }} {...data} cancelHref="/assets" />
      ) : (
        <Card>
          <EmptyState title="Set up locations and categories first" action={<div className="flex gap-2"><LinkButton href="/locations">Locations</LinkButton><LinkButton href="/categories">Categories</LinkButton></div>}>
            An asset needs a category and a location where assets are allowed (Site level or below by default).
          </EmptyState>
        </Card>
      )}
    </>
  );
}

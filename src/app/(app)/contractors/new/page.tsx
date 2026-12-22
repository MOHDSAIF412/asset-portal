import { db } from "@/server/db";
import { codeAndName } from "@/lib/domain";
import { requireActor } from "@/server/request";
import { listNodes } from "@/server/services/locations";
import { PageHeader } from "@/components/ui";
import { ContractorForm } from "@/components/maintenance-forms";

export const metadata = { title: "Add contractor" };

export default async function NewContractor() {
  const actor = await requireActor("contractors:create");
  const nodes = await listNodes(db, actor);
  const sites = nodes.filter((n) => n.inScope).map((n) => ({ id: n.id, label: `${codeAndName(n.code, n.name)} (${n.levelName})`, depth: n.path.split("/").filter(Boolean).length - 1 }));
  return (
    <>
      <PageHeader title="Add contractor" crumbs={[{ href: "/contractors", label: "Contractors" }, { label: "Add" }]} />
      <ContractorForm sites={sites} />
    </>
  );
}

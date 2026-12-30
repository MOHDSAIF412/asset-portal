import { requireActor } from "@/server/request";
import { userFormData } from "@/server/admin-data";
import { PageHeader } from "@/components/ui";
import { UserForm } from "@/components/user-form";

export const metadata = { title: "Add user" };
export default async function NewUser() {
  const actor = await requireActor("users:create");
  const data = await userFormData(actor);
  return (
    <>
      <PageHeader title="Add user" crumbs={[{ href: "/admin/users", label: "Users" }, { label: "Add" }]} subtitle="You get a one-time link to send them. They set their own password." />
      <UserForm {...data} />
    </>
  );
}

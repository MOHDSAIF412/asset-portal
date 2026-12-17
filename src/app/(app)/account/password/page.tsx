import { requireActor } from "@/server/request";
import { Alert, Card, PageHeader } from "@/components/ui";
import { ChangePasswordForm } from "./form";

export const metadata = { title: "Change password" };
export default async function Page() {
  const actor = await requireActor(undefined, { allowPasswordChange: true });
  return (
    <>
      <PageHeader title="Change password" subtitle="Other devices signed in to your account will be signed out." />
      {actor.mustChangePassword && (
        <div className="mb-4">
          <Alert tone="amber">You must set a new password before continuing.</Alert>
        </div>
      )}
      <Card>
        <ChangePasswordForm />
      </Card>
    </>
  );
}

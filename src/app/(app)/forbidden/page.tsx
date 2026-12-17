import { Card, EmptyState, LinkButton } from "@/components/ui";
export const metadata = { title: "No access" };
export default function Forbidden() {
  return (
    <Card>
      <EmptyState title="You don't have access to that page" action={<LinkButton href="/">Back to the dashboard</LinkButton>}>
        Your role doesn&apos;t include this permission. Ask an administrator if you need it.
      </EmptyState>
    </Card>
  );
}

import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { listNotifications } from "@/server/services/notifications";
import { markReadAction } from "@/app/actions/maintenance";
import { Card, EmptyState, PageHeader, btnClass, cx } from "@/components/ui";

export const metadata = { title: "Notifications" };
const dt = (d: Date) => d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" });

export default async function NotificationsPage() {
  const actor = await requireActor();
  const rows = await listNotifications(db, actor, { limit: 200 });
  const unread = rows.filter((r) => !r.readAt).length;
  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle={unread ? `${unread} unread` : "All caught up"}
        actions={
          unread > 0 && (
            <form action={markReadAction}>
              <button className={btnClass("secondary")}>Mark all read</button>
            </form>
          )
        }
      />
      <Card pad={false}>
        {rows.length === 0 ? (
          <EmptyState title="No notifications">You are told here when work is assigned to you, sent back, or waiting for your verification.</EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((n) => (
              <li key={n.id}>
                <form action={markReadAction}>
                  <input type="hidden" name="id" value={n.id} />
                  <input type="hidden" name="link" value={n.link ?? ""} />
                  <button className={cx("flex w-full gap-3 px-5 py-3.5 text-left hover:bg-slate-50", !n.readAt && "bg-brand-50/50")}>
                    <span className={cx("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-brand-600")} aria-hidden />
                    <span className="min-w-0">
                      <span className={cx("block text-sm", !n.readAt && "font-medium")}>{n.title}</span>
                      {n.body && <span className="block text-sm text-muted">{n.body}</span>}
                      <span className="block text-xs text-muted">{dt(n.createdAt)}</span>
                    </span>
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

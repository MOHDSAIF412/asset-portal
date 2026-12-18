import { db } from "@/server/db";
import { requireActor } from "@/server/request";
import { can } from "@/server/actor";
import { listApiKeys } from "@/server/services/api-keys";
import { listDeliveries, listWebhooks, WEBHOOK_EVENTS } from "@/server/services/webhooks";
import { secretsAvailable, SECRETS_HINT } from "@/server/secrets";
import { appUrl } from "@/server/services/email";
import { Alert, Badge, Card, EmptyState, PageHeader, Table, td, th } from "@/components/ui";
import { ConfirmAction } from "@/components/forms";
import { revokeApiKeyAction } from "@/app/actions/integrations";
import { EditWebhook, NewApiKey, NewWebhook, RemoveWebhook, RetryDelivery, RotateSecret, TestWebhook, ToggleWebhook } from "@/components/integration-forms";

export const metadata = { title: "API & Integrations" };
const dt = (d: Date | null) => (d ? d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }) : "—");
const EVENTS = Object.entries(WEBHOOK_EVENTS) as [string, string][];

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ hook?: string }> }) {
  const actor = await requireActor("integrations:view");
  const sp = await searchParams;
  const manage = can(actor, "integrations:manage");
  const keys = await listApiKeys(db, actor, { everyone: manage });
  const hooks = manage ? await listWebhooks(db, actor) : [];
  const open = hooks.find((h) => h.id === sp.hook) ?? null;
  const deliveries = open ? await listDeliveries(db, actor, open.id) : [];
  const now = new Date();
  return (
    <>
      <PageHeader title="API & Integrations" subtitle="Keys for other systems (CAFM, Power BI, scripts) to read the portal, and webhooks that tell them when something changes." />
      <div className="space-y-4">
        <Card title="API keys">
          <div className="mb-4 space-y-2 text-sm text-muted">
            <p>
              A key acts as the person who created it, with that person&apos;s current permissions and sites. It can never see more than they can, and it stops working if they are
              deactivated. Read-only keys can only fetch data.
            </p>
            <p>
              Send it as <code className="text-xs">Authorization: Bearer ap_…</code> to <code className="text-xs">{appUrl()}/api/v1/…</code>, for example{" "}
              <code className="text-xs">/api/v1/reports/maintenance-cost?from=2026-01-01</code>.
            </p>
          </div>
          {can(actor, "integrations:create") ? <NewApiKey /> : <Alert tone="blue">Your role can see keys but not create them.</Alert>}
          <div className="mt-4">
            {keys.length === 0 ? (
              <EmptyState title="No API keys yet" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th className={th}>Used by</th>
                    <th className={th}>Key</th>
                    {manage && <th className={th}>Owner</th>}
                    <th className={th}>Access</th>
                    <th className={th}>Last used</th>
                    <th className={th}>Expires</th>
                    <th className={th}>Status</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {keys.map(({ k, ownerName }) => {
                    const expired = k.expiresAt && k.expiresAt <= now;
                    return (
                      <tr key={k.id}>
                        <td className={td}>{k.name}</td>
                        <td className={`${td} font-mono text-xs`}>{k.prefix}…</td>
                        {manage && <td className={td}>{ownerName}</td>}
                        <td className={td}>{k.readOnly ? "Read-only" : "Read and write"}</td>
                        <td className={td}>
                          {dt(k.lastUsedAt)}
                          {k.lastUsedIp && <div className="text-xs text-muted">{k.lastUsedIp}</div>}
                        </td>
                        <td className={td}>{k.expiresAt ? dt(k.expiresAt) : "Never"}</td>
                        <td className={td}>{k.revokedAt ? <Badge>Revoked</Badge> : expired ? <Badge tone="amber">Expired</Badge> : <Badge tone="green">Active</Badge>}</td>
                        <td className={td}>
                          {!k.revokedAt && (k.userId === actor.userId || manage) && (
                            <ConfirmAction action={revokeApiKeyAction} label="Revoke" title={`Revoke "${k.name}"?`} body="Anything using this key is refused from now on. This can't be undone; create a new key instead." confirmLabel="Revoke" hidden={{ id: k.id }} />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </div>
        </Card>

        {manage && (
          <Card title="Webhooks">
            <div className="mb-4 space-y-2 text-sm text-muted">
              <p>
                The portal POSTs a JSON message to each address when a chosen event happens. Each message carries{" "}
                <code className="text-xs">x-portal-signature: t=&lt;unix time&gt;,v1=&lt;hex&gt;</code>, an HMAC-SHA256 of <code className="text-xs">t + &quot;.&quot; + body</code> with the
                webhook&apos;s secret. Failed sends are retried after 1, 5, 30 minutes, 2, 12 and 24 hours; a webhook that fails 50 times in a row is paused.
              </p>
            </div>
            {!secretsAvailable() ? (
              <Alert tone="amber">Webhooks are switched off. {SECRETS_HINT}</Alert>
            ) : (
              <NewWebhook events={EVENTS} />
            )}
            <div className="mt-4">
              {hooks.length === 0 ? (
                <EmptyState title="No webhooks yet" />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <th className={th}>Name</th>
                      <th className={th}>Address</th>
                      <th className={th}>Events</th>
                      <th className={th}>Status</th>
                      <th className={th}>Last delivered</th>
                      <th className={th} />
                    </tr>
                  </thead>
                  <tbody>
                    {hooks.map((h) => (
                      <tr key={h.id}>
                        <td className={td}>
                          <a href={`/admin/integrations?hook=${h.id}#deliveries`} className="text-brand-600 hover:underline">
                            {h.name}
                          </a>
                        </td>
                        <td className={`${td} max-w-64 break-all text-xs`}>{h.url}</td>
                        <td className={`${td} text-xs`}>{h.events.length === EVENTS.length ? "All" : h.events.join(", ")}</td>
                        <td className={td}>
                          {h.active ? <Badge tone="green">Active</Badge> : <Badge tone="amber">Paused</Badge>}
                          {h.disabledReason && <div className="text-xs text-red-700">{h.disabledReason}</div>}
                          <div className="text-xs text-muted">
                            {h.pending} queued · {h.failed7d} failed in 7 days
                          </div>
                        </td>
                        <td className={td}>{dt(h.lastDelivered)}</td>
                        <td className={td}>
                          <div className="flex flex-wrap gap-2">
                            <EditWebhook hook={h} events={EVENTS} />
                            <TestWebhook id={h.id} />
                            <ToggleWebhook id={h.id} active={h.active} />
                            {secretsAvailable() && <RotateSecret id={h.id} />}
                            <RemoveWebhook id={h.id} name={h.name} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </div>
          </Card>
        )}

        {open && (
          <Card title={`Recent deliveries: ${open.name}`}>
            <div id="deliveries" />
            {deliveries.length === 0 ? (
              <EmptyState title="Nothing sent yet" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <th className={th}>Queued</th>
                    <th className={th}>Event</th>
                    <th className={th}>Status</th>
                    <th className={th}>Attempts</th>
                    <th className={th}>Response</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {deliveries.map((d) => (
                    <tr key={d.id}>
                      <td className={td}>{dt(d.createdAt)}</td>
                      <td className={`${td} font-mono text-xs`}>{d.event}</td>
                      <td className={td}>
                        {d.status === "succeeded" ? <Badge tone="green">Delivered</Badge> : d.status === "failed" ? <Badge tone="red">Failed</Badge> : <Badge tone="blue">Queued</Badge>}
                        {d.status === "pending" && d.attempts > 0 && <div className="text-xs text-muted">next try {dt(d.nextAttemptAt)}</div>}
                      </td>
                      <td className={td}>{d.attempts}</td>
                      <td className={`${td} text-xs`}>
                        {d.responseCode ?? ""} {d.error && <span className="text-red-700">{d.error}</span>}
                      </td>
                      <td className={td}>{d.status === "failed" && <RetryDelivery id={d.id} />}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        )}
      </div>
    </>
  );
}

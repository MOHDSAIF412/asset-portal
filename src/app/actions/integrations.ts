"use server";
import { revalidatePath } from "next/cache";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { createApiKey, revokeApiKey } from "@/server/services/api-keys";
import { archiveWebhook, createWebhook, retryDelivery, rotateWebhookSecret, sendTestEvent, setWebhookActive, updateWebhook } from "@/server/services/webhooks";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const done = (r: ActionState) => {
  if (r.ok) revalidatePath("/admin/integrations");
  return r;
};
const hookInput = (f: FormData) => ({ name: str(f, "name"), url: str(f, "url"), events: f.getAll("events").map(String) });

export async function createApiKeyAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:create");
  return done(
    await runTx(async (tx) => {
      const { key, row } = await createApiKey(tx, actor, { name: str(f, "name"), readOnly: f.get("readOnly") === "on", expiresInDays: str(f, "expiresInDays") }, await clientIp());
      return { ok: true, message: `Key "${row.name}" created.`, data: { key } };
    }),
  );
}

export async function revokeApiKeyAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:view");
  return done(await runTx(async (tx) => (await revokeApiKey(tx, actor, str(f, "id"), await clientIp()), { ok: true, message: "Key revoked" })));
}

export async function createWebhookAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:manage");
  return done(
    await runTx(async (tx) => {
      const { row, secret } = await createWebhook(tx, actor, hookInput(f), await clientIp());
      return { ok: true, message: `Webhook "${row.name}" added.`, data: { secret } };
    }),
  );
}

export async function updateWebhookAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:manage");
  return done(await runTx(async (tx) => (await updateWebhook(tx, actor, str(f, "id"), hookInput(f), await clientIp()), { ok: true, message: "Saved" })));
}

export async function setWebhookActiveAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:manage");
  const on = str(f, "active") === "true";
  return done(await runTx(async (tx) => (await setWebhookActive(tx, actor, str(f, "id"), on, await clientIp()), { ok: true, message: on ? "Enabled" : "Paused" })));
}

export async function rotateWebhookSecretAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:manage");
  return done(await runTx(async (tx) => ({ ok: true, message: "New signing secret. The old one stops working now.", data: { secret: await rotateWebhookSecret(tx, actor, str(f, "id"), await clientIp()) } })));
}

export async function archiveWebhookAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:manage");
  return done(await runTx(async (tx) => (await archiveWebhook(tx, actor, str(f, "id"), await clientIp()), { ok: true, message: "Removed" })));
}

export async function testWebhookAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:manage");
  return done(await runTx(async (tx) => (await sendTestEvent(tx, actor, str(f, "id")), { ok: true, message: "Test event queued. It is sent within about 15 seconds." })));
}

export async function retryDeliveryAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor("integrations:manage");
  return done(await runTx(async (tx) => (await retryDelivery(tx, actor, str(f, "id"), await clientIp()), { ok: true, message: "Queued again" })));
}

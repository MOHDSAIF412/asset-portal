"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { audit } from "@/server/audit";
import { clientIp, requireActor, runTx, type ActionState } from "@/server/request";
import { beginMfaSetup, confirmMfaSetup, disableMfa, regenerateRecoveryCodes } from "@/server/services/mfa";

const done = (r: ActionState) => {
  revalidatePath("/account/security");
  return r;
};

export async function beginMfaAction(): Promise<ActionState> {
  const actor = await requireActor();
  return done(await runTx(async (tx) => (await beginMfaSetup(tx, actor), { ok: true })));
}

export async function confirmMfaAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor();
  return runTx(async (tx) => {
    const codes = await confirmMfaSetup(tx, actor, String(f.get("code") ?? ""), await clientIp());
    return { ok: true, message: "Two-factor sign-in is on.", data: { codes } };
  });
}

export async function disableMfaAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor();
  return done(await runTx(async (tx) => (await disableMfa(tx, actor, String(f.get("password") ?? ""), String(f.get("code") ?? ""), await clientIp()), { ok: true, message: "Two-factor sign-in is off." })));
}

export async function recoveryCodesAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor();
  return runTx(async (tx) => {
    const codes = await regenerateRecoveryCodes(tx, actor, String(f.get("code") ?? ""), await clientIp());
    return { ok: true, message: "New recovery codes. The old ones no longer work.", data: { codes } };
  });
}

export async function emailPrefsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const actor = await requireActor();
  const on = f.get("emailNotifications") === "on";
  return done(
    await runTx(async (tx) => {
      await tx.update(users).set({ emailNotifications: on, updatedAt: new Date() }).where(eq(users.id, actor.userId));
      await audit(tx, actor, { action: "user.email_prefs", entityType: "user", entityId: actor.userId, summary: `Email notifications ${on ? "on" : "off"}`, ip: await clientIp() });
      return { ok: true, message: "Saved" };
    }),
  );
}

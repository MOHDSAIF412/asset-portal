import type { DbOrTx } from "@/server/db";
import { audit } from "@/server/audit";
import { findUserByIdentifier, issueUserToken, RESET_TTL_HOURS } from "@/server/auth/core";
import { appUrl, queueEmail, recentEmails, smtpConfigured } from "./email";

const KIND = "password_reset";

/**
 * Self-service "forgot password". Always answers the same way, so the form can't be used to find out
 * which accounts exist. Sends at most 3 links per account per hour. Existing sessions stay until the
 * link is used (using it signs the person out everywhere).
 */
export async function requestPasswordReset(db: DbOrTx, identifier: string, ip?: string | null) {
  if (!smtpConfigured()) return;
  const u = await findUserByIdentifier(db, identifier.slice(0, 254));
  if (!u || u.status !== "active" || !u.email) return;
  if ((await recentEmails(db, u.id, KIND)) >= 3) {
    await audit(db, { userId: u.id, orgId: u.orgId }, { action: "auth.reset_throttled", entityType: "user", entityId: u.id, summary: "Password reset request ignored (3 in the last hour)", ip });
    return;
  }
  const token = await issueUserToken(db, u.id, "reset", null);
  await queueEmail(db, {
    to: u.email,
    subject: "Reset your Asset Portal password",
    body: `Hello ${u.fullName},\n\nSomeone (hopefully you) asked to reset the password for user ID "${u.userCode}".\n\nSet a new password here (valid ${RESET_TTL_HOURS} hours, works once):\n${appUrl()}/reset/${token}\n\nIf it wasn't you, ignore this email; your password stays the same.`,
    kind: KIND,
    orgId: u.orgId,
    userId: u.id,
  });
  await audit(db, { userId: u.id, orgId: u.orgId }, { action: "auth.reset_requested", entityType: "user", entityId: u.id, summary: "Password reset link emailed", ip });
}

export async function emailInvitation(db: DbOrTx, u: { id: string; orgId: string; email: string | null; fullName: string; userCode: string }, token: string, invitedBy: string) {
  if (!u.email) return false;
  return queueEmail(db, {
    to: u.email,
    subject: "You've been invited to the Asset Portal",
    body: `Hello ${u.fullName},\n\n${invitedBy} has created an Asset Portal account for you. Your user ID is "${u.userCode}".\n\nSet your password here (valid 72 hours, works once):\n${appUrl()}/invite/${token}`,
    kind: "invitation",
    orgId: u.orgId,
    userId: u.id,
  });
}

export async function emailResetLink(db: DbOrTx, u: { id: string; orgId: string; email: string | null; fullName: string; userCode: string }, token: string) {
  if (!u.email) return false;
  return queueEmail(db, {
    to: u.email,
    subject: "Your Asset Portal password reset link",
    body: `Hello ${u.fullName},\n\nAn administrator issued a password reset for user ID "${u.userCode}". You have been signed out.\n\nSet a new password here (valid ${RESET_TTL_HOURS} hours, works once):\n${appUrl()}/reset/${token}`,
    kind: "admin_reset",
    orgId: u.orgId,
    userId: u.id,
  });
}

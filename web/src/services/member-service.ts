// Business rules for managing existing monthly members (list, renew, edit, reset password, delete, re-enroll).
import bcrypt from "bcryptjs";
import { withTx } from "@/lib/db";
import { todayManila } from "@/lib/time";
import { defaultPassword } from "@/lib/accounts";
import * as members from "@/data/members";
import * as users from "@/data/users";
import * as fingerprints from "@/data/fingerprints";
import * as payments from "@/data/payments";
import { CONSENT_VERSION } from "@/lib/consent";
import { currentPrice, staleFeeProblem } from "./pricing-service";
import { daysLeft, renewedExpiry, statusOf, type MembershipStatus } from "./membership-rules";

export interface MemberView {
  id: number;
  fullName: string;
  username: string;
  startDate: string | null;
  expiryDate: string | null;
  daysLeft: number | null;
  status: MembershipStatus | "none";
  fingers: number;
  streak: number;
  paid: number; // net money paid (payments minus refunds)
  joinedOn: string; // "Nov 25, 2026"
  consent: boolean; // false once consent has been withdrawn (or was never given)
  consentWithdrawn: boolean; // true only when the member gave consent and later took it back
}

export class MemberError extends Error {}

/** `withMoney` is false for staff: what each member has paid is then not sent to the browser. */
export async function listMembers(search: string, withMoney: boolean): Promise<MemberView[]> {
  const today = todayManila();
  const rows = await members.listMembers(search);
  return rows.map((r) => ({
    id: Number(r.id),
    fullName: r.full_name,
    username: r.username,
    startDate: r.start_date,
    expiryDate: r.expiry_date,
    daysLeft: r.expiry_date ? daysLeft(r.expiry_date, today) : null,
    status: r.expiry_date ? statusOf(r.expiry_date, today) : "none",
    fingers: Number(r.fingers),
    streak: r.streak,
    paid: withMoney ? Number(r.paid) : 0,
    consent: r.consent_given,
    consentWithdrawn: !r.consent_given && r.consent_withdrawn_at !== null,
    joinedOn: new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" }).format(new Date(r.created_at)),
  }));
}

/**
 * Renewal rule: if the membership has NOT expired yet, expiry += 30 days;
 * if it HAS expired, the new expiry is today + 30 days. Each renewal is recorded in payments at the current membership fee.
 */
export async function renewMember(userId: number, shownFee?: number) {
  const today = todayManila();
  return withTx(async (q) => {
    const m = await members.latestMembershipForUpdate(userId, q);
    if (!m) throw new MemberError("This member has no membership to renew.");
    const expiry = renewedExpiry(m.expiry_date, today);
    const expired = daysLeft(m.expiry_date, today) < 0;
    const fee = await currentPrice(q);
    const stale = staleFeeProblem(shownFee, fee);
    if (stale) throw new MemberError(stale);
    await members.updateMembership(m.id, expired ? today : m.start_date, expiry, q);
    await payments.insertPayment({ userId, type: "monthly", amount: fee }, q);
    return { expiryDate: expiry, amount: fee };
  });
}

export async function renameMember(userId: number, fullName: string) {
  await members.updateName(userId, fullName);
}

/** Reset to the default password (lastname + "Chaq"); the member must change it at next login. */
export async function resetPassword(userId: number) {
  const m = await members.findMember(userId);
  if (!m) throw new MemberError("Member not found.");
  const password = defaultPassword(m.full_name);
  await users.setPassword(userId, await bcrypt.hash(password, 12), true);
  return { username: m.username, password };
}

/**
 * Delete a member. If `refund` is given (the member backed out and got their money back), a NEGATIVE payment is
 * recorded so income reports drop by that amount, and the original payments stay as history (labelled with the
 * member's name). Without a refund the sales are kept as they were.
 */
export async function removeMember(userId: number, refund = 0) {
  return withTx(async (q) => {
    const m = await members.findMember(userId, q);
    if (!m) throw new MemberError("Member not found.");
    const paid = await payments.netPaidBy(userId, q);
    if (refund < 0 || refund > paid) throw new MemberError(`The refund cannot be more than what the member paid (₱${paid}).`);
    await payments.labelPaymentsOf(userId, `Member: ${m.full_name} (${m.username})`, q);
    if (refund > 0) {
      await payments.insertPayment({ type: "monthly", amount: -refund, note: `REFUND - ${m.full_name} (${m.username}) cancelled membership` }, q);
    }
    await members.deleteMember(userId, q);
    return { fullName: m.full_name, username: m.username };
  });
}

export async function saveFingerprint(userId: number, fingerIndex: number, template: Buffer, newConsent = false) {
  await withTx(async (q) => {
    const m = await members.findMember(userId, q);
    if (!m) throw new MemberError("Member not found.");
    if (!m.consent_given) {
      // They withdrew earlier: a fingerprint may only be stored again after they agree again.
      if (!newConsent) throw new MemberError("This member withdrew consent. Ask for consent again before enrolling.");
      await users.recordConsent(userId, CONSENT_VERSION, q);
    }
    await fingerprints.upsertTemplate(userId, fingerIndex, template, q);
  });
  return members.findMember(userId);
}

/** Consent withdrawn: the stored fingerprints are deleted; the membership and attendance records stay. */
export async function withdrawFingerprints(userId: number) {
  return withTx(async (q) => {
    const m = await members.findMember(userId, q);
    if (!m) throw new MemberError("Member not found.");
    const removed = await fingerprints.deleteTemplatesOf(userId, q);
    await users.recordConsentWithdrawal(userId, q);
    return { removed, fullName: m.full_name, username: m.username };
  });
}

export async function listRecentWalkins() {
  const rows = await members.recentWalkins(todayManila());
  return rows.map((r) => ({ id: Number(r.id), fullName: r.full_name, date: r.session_date, amount: Number(r.amount), converted: !!r.converted_user_id }));
}

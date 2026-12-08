// Business rules for front-desk (staff) accounts. Only the admin manages them. Accounts are disabled, never
// deleted, so the activity log and manual check-ins keep their names.
import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import * as users from "@/data/users";

export class StaffError extends Error {}

const LETTERS = "abcdefghjkmnpqrstuvwxyz"; // no i, l, o: easy to read and type
const DIGITS = "23456789";
const pick = (set: string, n: number) => Array.from({ length: n }, () => set[randomInt(set.length)]).join("");
/** Shown to the admin once; the staff member must replace it at first sign-in. */
const temporaryPassword = () => `${pick(LETTERS, 4)}-${pick(DIGITS, 4)}-${pick(LETTERS, 4)}`;

export async function listStaff() {
  return (await users.listStaff()).map((u) => ({
    id: Number(u.id),
    fullName: u.full_name,
    username: u.username,
    disabled: u.disabled_at !== null,
    waitingForFirstSignIn: u.must_change_password,
  }));
}

export async function createStaff(fullName: string, username: string) {
  const name = username.trim().toLowerCase();
  if (!/^[a-z][a-z0-9._-]{2,29}$/.test(name)) throw new StaffError("Username: 3 to 30 characters, starting with a letter (letters, numbers, . _ -).");
  const password = temporaryPassword();
  try {
    await users.insertStaff({ fullName, username: name, passwordHash: await bcrypt.hash(password, 12) });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new StaffError("That username is already taken.");
    throw e;
  }
  return { username: name, password };
}

async function findStaff(id: number) {
  const user = await users.findById(id);
  if (user?.role !== "staff") throw new StaffError("Staff account not found.");
  return user;
}

export async function resetStaffPassword(id: number) {
  const user = await findStaff(id);
  const password = temporaryPassword();
  await users.setPassword(id, await bcrypt.hash(password, 12), true);
  return { username: user.username, password };
}

export async function setStaffDisabled(id: number, disabled: boolean) {
  const user = await findStaff(id);
  await users.setStaffDisabled(id, disabled);
  return { username: user.username };
}

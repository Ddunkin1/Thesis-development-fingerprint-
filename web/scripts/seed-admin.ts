// npm run seed:admin  -> creates the first admin from ADMIN_USERNAME / ADMIN_PASSWORD. Safe to re-run.
// npm run reset:admin -> sets that admin's password to ADMIN_PASSWORD. If ADMIN_USERNAME is new and there is exactly
//                        one admin, that account is RENAMED (it keeps its history and PIN).
// Either way the password is temporary: it must be changed at the next sign-in. It is never logged.
// Staff accounts are not made here: the admin adds them on the Staff page.
import bcrypt from "bcryptjs";
import { connect } from "./db-common";

async function main() {
  const reset = process.argv.includes("--reset");
  const username = process.env.ADMIN_USERNAME?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) throw new Error("ADMIN_USERNAME and ADMIN_PASSWORD must be set in the env file");
  const c = await connect();
  try {
    const named = (await c.query("SELECT id, role FROM users WHERE username=$1", [username])).rows[0];
    if (named && named.role !== "admin") throw new Error(`"${username}" is a ${named.role} account. Choose another ADMIN_USERNAME.`);
    const admins = (await c.query("SELECT id, username FROM users WHERE role='admin' ORDER BY id")).rows;
    const target = named ?? (reset && admins.length === 1 ? admins[0] : null);
    if (target && reset) {
      await c.query("UPDATE users SET username=$1, password_hash=$2, must_change_password=true WHERE id=$3", [username, await bcrypt.hash(password, 12), target.id]);
      console.log(`Admin "${username}": password set from ADMIN_PASSWORD${named ? "" : ` (renamed from "${target.username}")`}. It must be changed at the next sign-in.`);
    } else if (named) {
      console.log(`Admin "${username}" already exists - nothing to do.`);
    } else if (admins.length) {
      console.log(`An admin already exists (${admins.map((a) => a.username).join(", ")}). Use "npm run reset:admin" to rename it.`);
    } else {
      await c.query(
        `INSERT INTO users(full_name, username, password_hash, role, must_change_password, consent_given)
         VALUES ('Gym Administrator', $1, $2, 'admin', true, true)`,
        [username, await bcrypt.hash(password, 12)],
      );
      console.log(`Admin "${username}" created. The password must be changed at the first sign-in.`);
    }
  } finally {
    await c.end();
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });

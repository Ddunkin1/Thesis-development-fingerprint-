// End-to-end checks of the security rules, run against the TEST database only.
//   1) npm run testdb -- npx next start -p 3100     (after npm run build)
//   2) npm run testdb -- npm run test:security
// It creates test accounts and deletes them again. It refuses to run against the real database.
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { connect } from "./db-common";
import { makeScanProof } from "../src/lib/scan-proof";

const BASE = process.env.E2E_BASE_URL || "http://localhost:3100";
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, extra = "") {
  if (ok) passed++;
  else failures.push(`${name} ${extra}`);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + extra}`);
}

/** A tiny browser: remembers the sign-in cookie and the short "PIN was typed" cookie. */
function client() {
  const jar = new Map<string, string>();
  return async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(BASE + url, {
      method,
      redirect: "manual",
      headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const m = line.match(/^(chaq_[a-z]+)=([^;]*)/);
      if (!m) continue;
      if (m[2]) jar.set(m[1], m[2]);
      else jar.delete(m[1]);
    }
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, data, text, location: res.headers.get("location") ?? "", cookies: res.headers.getSetCookie().join("; ") };
  };
}

async function main() {
  if (process.env.CHAQ_TEST_DB !== "1") throw new Error("Run through: npm run testdb -- npm run test:security");
  const apiKey = process.env.BRIDGE_API_KEY!;
  const nonce = () => randomBytes(16).toString("hex");
  const db = await connect();
  const stamp = Date.now().toString(36);
  const template = randomBytes(1200);

  // its own admin and front-desk accounts, removed again at the end
  const password = `Test-${randomBytes(9).toString("hex")}1`;
  const makeUser = async (role: "admin" | "staff") => {
    const username = `zz-${role}-${stamp}`;
    const r = await db.query(
      "INSERT INTO users (full_name, username, password_hash, role, consent_given) VALUES ($1, $2, $3, $4, true) RETURNING id",
      [`Zz Test ${role}`, username, await bcrypt.hash(password, 12), role],
    );
    return { id: Number(r.rows[0].id), username };
  };
  const adminUser = await makeUser("admin");
  const staffUser = await makeUser("staff");

  const admin = client();
  const r0 = await admin("POST", "/api/auth/login", { username: adminUser.username, password });
  check("admin can sign in", r0.status === 200 && r0.data.role === "admin", r0.text);
  check("the admin sign-in lasts 8 hours", r0.cookies.includes("Max-Age=28800"), r0.cookies.replace(/chaq_session=[^;]+/, ""));
  const staff = client();
  const s0 = await staff("POST", "/api/auth/login", { username: staffUser.username, password });
  check("staff can sign in", s0.status === 200 && s0.data.role === "staff", s0.text);
  check("the staff sign-in lasts 30 days", s0.cookies.includes("Max-Age=2592000"));

  // ---- registration + encryption ----
  const name = `Zz Testmember${stamp}`;
  const reg = await staff("POST", "/api/admin/members", { fullName: name, consent: true, fingers: [{ fingerIndex: 0, template: template.toString("base64") }] });
  check("staff register a member", reg.status === 201, reg.text);
  const memberId = Number(reg.data.userId);
  const stored = (await db.query("SELECT template FROM fingerprints WHERE user_id=$1", [memberId])).rows[0].template as Buffer;
  check("template is stored encrypted", stored.subarray(0, 4).toString() === "CGE1" && !stored.includes(template.subarray(0, 32)));
  const tpl = await fetch(`${BASE}/api/bridge/templates`, { headers: { "x-bridge-api-key": apiKey } }).then((r) => r.json());
  const mine = tpl.templates?.find((t: { userId: number }) => t.userId === memberId);
  check("bridge receives the original template", mine?.template === template.toString("base64"));
  const noKey = await fetch(`${BASE}/api/bridge/templates`, { headers: { "x-bridge-api-key": "wrong" } });
  check("templates refused with a wrong key", noKey.status === 401);
  const consent = (await db.query("SELECT consent_at, consent_version FROM users WHERE id=$1", [memberId])).rows[0];
  check("consent time and version recorded", !!consent.consent_at && !!consent.consent_version);

  // ---- everyday desk work: staff, no PIN ----
  const paid = async () => Number((await db.query("SELECT COALESCE(sum(amount),0) n FROM payments WHERE user_id=$1", [memberId])).rows[0].n);
  const fee = Number((await staff("GET", "/api/admin/settings")).data.membershipPrice);
  check("staff renew without a PIN", (await staff("POST", `/api/admin/members/${memberId}/renew`, { fee })).status === 200);
  check("staff reset a member password", (await staff("POST", `/api/admin/members/${memberId}/reset-password`)).status === 200);
  check("staff change a fingerprint", (await staff("PUT", `/api/admin/members/${memberId}/fingerprint`, { fingerIndex: 0, template: template.toString("base64") })).status === 200);
  const sDash = await staff("GET", "/api/admin/dashboard");
  check("staff see today's income only", typeof sDash.data.incomeToday === "number" && sDash.data.incomeMonth === null && sDash.data.incomeYesterday === null, sDash.text.slice(0, 200));
  const sList = (await staff("GET", "/api/admin/members")).data.members as { id: number; paid: number }[];
  check("staff do not receive what members paid", sList.every((m) => m.paid === 0));
  check("staff see attendance", (await staff("GET", "/api/admin/attendance")).status === 200);

  // ---- what only the admin may do (refused by the server, not just hidden) ----
  const PIN = "7392";
  const withPin = (pin = PIN) => ({ "x-admin-pin": pin });
  for (const [label, method, url, body] of [
    ["delete a member", "DELETE", `/api/admin/members/${memberId}`, {}],
    ["remove fingerprints", "DELETE", `/api/admin/members/${memberId}/fingerprint`, undefined],
    ["change the monthly fee", "PUT", "/api/admin/settings", { price: 1 }],
    ["open reports", "GET", "/api/admin/reports?section=attendance", undefined],
    ["open the activity log", "GET", "/api/admin/activity", undefined],
    ["export members", "GET", "/api/admin/members?format=csv", undefined],
    ["export attendance", "GET", "/api/admin/attendance?format=csv", undefined],
    ["list staff accounts", "GET", "/api/admin/staff", undefined],
    ["add a staff account", "POST", "/api/admin/staff", { fullName: "Zz Sneaky", username: `zz-sneaky-${stamp}` }],
    ["disable a staff account", "PATCH", `/api/admin/staff/${staffUser.id}`, { action: "disable" }],
    ["set a PIN", "PUT", "/api/admin/pin", { password, pin: PIN }],
  ] as const) {
    const r = await staff(method, url, body, withPin());
    check(`staff cannot ${label}`, r.status === 403, `${r.status} ${r.text.slice(0, 120)}`);
  }
  for (const page of ["/admin/reports", "/admin/staff", "/admin/pricing", "/admin/activity", "/admin/pin"]) {
    const r = await staff("GET", page);
    check(`staff are sent away from ${page}`, r.status === 307 && new URL(r.location, BASE).pathname === "/admin", `${r.status} ${r.location}`);
  }

  // ---- PIN: setting it needs the admin password; it guards delete, fingerprint removal and the fee ----
  check("a PIN cannot be set without the admin password", (await admin("PUT", "/api/admin/pin", { password: "not-the-password", pin: PIN })).status === 400);
  check("an easy PIN is refused", (await admin("PUT", "/api/admin/pin", { password, pin: "1234" })).status === 400);
  check("the admin sets a PIN", (await admin("PUT", "/api/admin/pin", { password, pin: PIN })).status === 200);
  const pinRow = (await db.query("SELECT admin_pin_hash FROM users WHERE id=$1", [adminUser.id])).rows[0].admin_pin_hash as string;
  check("only a hash of the PIN is stored", pinRow.startsWith("$2") && !pinRow.includes(PIN));
  for (const [label, method, url, body] of [
    ["delete a member", "DELETE", `/api/admin/members/${memberId}`, {}],
    ["remove fingerprints", "DELETE", `/api/admin/members/${memberId}/fingerprint`, undefined],
    ["change the monthly fee", "PUT", "/api/admin/settings", { price: fee + 50 }],
  ] as const) {
    const r = await admin(method, url, body);
    check(`without a PIN, the admin cannot ${label}`, r.status === 403 && r.data.code === "pin_required", `${r.status} ${r.text}`);
  }
  const wrong = await admin("PUT", "/api/admin/settings", { price: fee + 50 }, withPin("0852"));
  check("a wrong PIN is refused", wrong.status === 403 && wrong.data.code === "pin_wrong", wrong.text);

  // ---- monthly fee ----
  check("a fee of zero is refused", (await admin("PUT", "/api/admin/settings", { price: 0 }, withPin())).status === 400);
  const before = await paid();
  check("the admin changes the fee", (await admin("PUT", "/api/admin/settings", { price: fee + 50 }, withPin())).status === 200);
  check("past payments do not change", (await paid()) === before);
  check("a screen showing the old fee cannot charge", (await staff("POST", `/api/admin/members/${memberId}/renew`, { fee })).status === 400 && (await paid()) === before);
  check("the next renewal charges the new fee", (await staff("POST", `/api/admin/members/${memberId}/renew`, { fee: fee + 50 })).status === 200 && (await paid()) === before + fee + 50);
  const history = (await admin("GET", "/api/admin/settings")).data.history as { amount: number; by: string }[];
  check("fee history records who changed it", history[0]?.amount === fee + 50 && history[0]?.by === "Zz Test admin");

  // ---- admin figures ----
  const dash = await admin("GET", "/api/admin/dashboard");
  check("the admin sees month income", typeof dash.data.incomeMonth === "number", dash.text.slice(0, 200));
  check("reports and export open for the admin", (await admin("GET", "/api/admin/reports?section=attendance")).status === 200 && (await admin("GET", "/api/admin/members?format=csv")).status === 200);

  // ---- staff accounts: temporary password, disable and reset take effect at once ----
  const newName = `zz-new-${stamp}`;
  const made = await admin("POST", "/api/admin/staff", { fullName: "Zz New Staff", username: newName });
  check("the admin adds a staff account", made.status === 201 && String(made.data.password).length >= 8, made.text.slice(0, 80));
  check("a taken username is refused", (await admin("POST", "/api/admin/staff", { fullName: "Zz Again", username: newName })).status === 400);
  const newId = Number((await db.query("SELECT id FROM users WHERE username=$1", [newName])).rows[0].id);
  const fresh = client();
  const first1 = await fresh("POST", "/api/auth/login", { username: newName, password: made.data.password });
  check("first sign-in asks for a new password", first1.data.mustChange === true, first1.text);
  check("nothing works before the change", (await fresh("GET", "/api/admin/members")).status === 403);
  check("the new password is saved", (await fresh("POST", "/api/auth/change-password", { current: made.data.password, next: password })).status === 200);
  check("then the account works", (await fresh("GET", "/api/admin/members")).status === 200);
  check("the admin disables it", (await admin("PATCH", `/api/admin/staff/${newId}`, { action: "disable" })).status === 200);
  check("a disabled account is signed out at once", (await fresh("GET", "/api/admin/members")).status === 401 && (await fresh("GET", "/login")).status === 200);
  check("a disabled account cannot sign in", (await client()("POST", "/api/auth/login", { username: newName, password })).status === 401);
  await admin("PATCH", `/api/admin/staff/${newId}`, { action: "enable" });
  check("enabled again, it can sign in", (await fresh("POST", "/api/auth/login", { username: newName, password })).status === 200);
  const rs = await admin("PATCH", `/api/admin/staff/${newId}`, { action: "reset" });
  check("a password reset signs them out", rs.status === 200 && (await fresh("GET", "/api/admin/members")).status === 401);
  check("the staff tools cannot touch the admin account", (await admin("PATCH", `/api/admin/staff/${adminUser.id}`, { action: "disable" })).status === 404);

  // ---- check-in screen: the front-desk session; members stay out ----
  const kiosk = staff;
  const outsider = client();
  check("signed-out visitors cannot record scans", (await outsider("POST", "/api/kiosk/scan", { proof: makeScanProof(memberId, apiKey, nonce()) })).status === 401);
  const asMember = client();
  await asMember("POST", "/api/auth/login", { username: reg.data.username, password: reg.data.password });
  check("a member cannot record scans or open desk screens", (await asMember("POST", "/api/kiosk/scan", { proof: makeScanProof(memberId, apiKey, nonce()) })).status === 403 && (await asMember("GET", "/api/admin/members")).status === 403);
  // ---- signed scans ----
  const old = await kiosk("POST", "/api/kiosk/scan", { userId: memberId });
  check("an unsigned member id is refused", old.status === 400);
  const forged = await kiosk("POST", "/api/kiosk/scan", { proof: makeScanProof(memberId, "not-the-key", nonce()) });
  check("a forged signature is refused", forged.status === 400);
  const stale = await kiosk("POST", "/api/kiosk/scan", { proof: makeScanProof(memberId, apiKey, nonce(), Date.now() - 10 * 60_000) });
  check("an old result is refused", stale.status === 400 && stale.data.reason === "expired", stale.text);
  const good = makeScanProof(memberId, apiKey, nonce());
  const [payload, sig] = good.split(".");
  const altered = Buffer.from(Buffer.from(payload, "base64url").toString().replace(`"u":${memberId}`, `"u":${memberId + 1}`)).toString("base64url");
  check("a changed member id is refused", (await kiosk("POST", "/api/kiosk/scan", { proof: `${altered}.${sig}` })).status === 400);
  const first = await kiosk("POST", "/api/kiosk/scan", { proof: good });
  check("a real signed scan checks in", first.status === 200 && first.data.status === "checked_in", first.text.slice(0, 200));
  const again = await kiosk("POST", "/api/kiosk/scan", { proof: good });
  check("the same result cannot be used twice", again.status === 409, `${again.status}`);
  const unknown = await kiosk("POST", "/api/kiosk/scan", { proof: makeScanProof(null, apiKey, nonce()) });
  check("a signed no-match shows not recognised", unknown.data.status === "no_match", unknown.text);

  // ---- manual check-in ----
  const reg2 = await admin("POST", "/api/admin/members", { fullName: `Zz Manualmember${stamp}`, consent: true, fingers: [{ fingerIndex: 0, template: randomBytes(900).toString("base64") }] });
  const id2 = Number(reg2.data.userId);
  check("manual check-in needs a reason", (await staff("POST", `/api/admin/members/${id2}/manual-checkin`, { reason: "no" })).status === 400);
  const scansBefore = Number((await db.query("SELECT count(*) n FROM scan_log")).rows[0].n);
  const man = await staff("POST", `/api/admin/members/${id2}/manual-checkin`, { reason: "Cut on the finger" });
  check("manual check-in works", man.status === 200 && man.data.status === "checked_in", man.text);
  const row = (await db.query("SELECT method, manual_reason, recorded_by FROM attendance WHERE user_id=$1", [id2])).rows[0];
  check("visit is marked manual with its reason", row.method === "manual" && row.manual_reason === "Cut on the finger" && !!row.recorded_by);
  check("manual entry does not touch the scan log", Number((await db.query("SELECT count(*) n FROM scan_log")).rows[0].n) === scansBefore);
  check("a quick second manual entry is blocked", (await staff("POST", `/api/admin/members/${id2}/manual-checkin`, { reason: "Pressed twice" })).status === 409);
  await db.query("UPDATE memberships SET expiry_date = CURRENT_DATE - 5 WHERE user_id=$1", [id2]);
  check("expired membership cannot be checked in by hand", (await staff("POST", `/api/admin/members/${id2}/manual-checkin`, { reason: "Trying anyway" })).status === 400);

  // ---- consent withdrawal ----
  const wd = await admin("DELETE", `/api/admin/members/${memberId}/fingerprint`, undefined, withPin());
  check("fingerprints can be removed", wd.status === 200 && wd.data.removed === 1, wd.text);
  check("no template remains", Number((await db.query("SELECT count(*) n FROM fingerprints WHERE user_id=$1", [memberId])).rows[0].n) === 0);
  const re = await staff("PUT", `/api/admin/members/${memberId}/fingerprint`, { fingerIndex: 0, template: template.toString("base64") });
  check("re-enrolling without new consent is refused", re.status === 400, `${re.status}`);
  const re2 = await staff("PUT", `/api/admin/members/${memberId}/fingerprint`, { fingerIndex: 0, template: template.toString("base64"), consent: true });
  check("re-enrolling with new consent works", re2.status === 200, re2.text);

  // ---- swapped template rows are rejected ----
  const other = (await db.query("SELECT template FROM fingerprints WHERE user_id=$1", [id2])).rows[0].template as Buffer;
  const own = (await db.query("SELECT template FROM fingerprints WHERE user_id=$1", [memberId])).rows[0].template as Buffer;
  await db.query("UPDATE fingerprints SET template=$1 WHERE user_id=$2", [other, memberId]);
  const swapped = await fetch(`${BASE}/api/bridge/templates`, { headers: { "x-bridge-api-key": apiKey } });
  check("a template moved to another member is rejected", swapped.status === 500, `${swapped.status}`);
  await db.query("UPDATE fingerprints SET template=$1 WHERE user_id=$2", [own, memberId]);

  // ---- activity log + wrong-PIN limit ----
  const act = await admin("GET", "/api/admin/activity");
  for (const needle of ["Set or changed the PIN", "Wrong PIN entered", "Manual check-in or check-out", "Removed fingerprints", "Renewed a membership", "Changed the monthly fee", "Disabled a staff account"]) {
    check(`activity log has: ${needle}`, act.text.includes(needle));
  }
  const tryPin = (pin: string) => admin("PUT", "/api/admin/settings", { price: 0 }, withPin(pin)); // never changes anything
  let last = { status: 0, data: {} as Record<string, unknown> };
  for (let i = 0; i < 6; i++) last = await tryPin("0852");
  check("after 5 wrong PINs, trying pauses", last.status === 429 && last.data.code === "pin_paused", JSON.stringify(last.data));
  check("even the right PIN waits during the pause", (await tryPin(PIN)).status === 429);
  check("check-in keeps working during the pause", (await staff("POST", "/api/kiosk/scan", { proof: makeScanProof(null, apiKey, nonce()) })).status === 200);
  check("a forgotten or paused PIN is reset with the password", (await admin("PUT", "/api/admin/pin", { password, pin: PIN })).status === 200);
  check("the new PIN works at once", (await tryPin(PIN)).status === 400); // PIN accepted, then the zero fee is refused

  // ---- clean up ----
  for (const id of [memberId, id2]) await admin("DELETE", `/api/admin/members/${id}`, {}, withPin());
  await db.query("DELETE FROM payments WHERE user_id IS NULL AND note LIKE '%zz%'");
  await db.query("DELETE FROM payments WHERE user_id IS NULL AND note ILIKE 'Member: Zz %'");
  await db.query("DELETE FROM price_history WHERE changed_by=$1", [adminUser.id]); // the fee goes back to what it was
  await db.query("DELETE FROM users WHERE id = ANY($1::bigint[])", [[adminUser.id, staffUser.id, newId]]);
  await db.end();
  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });

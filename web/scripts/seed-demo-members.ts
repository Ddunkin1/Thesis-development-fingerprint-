// npm run seed:demo-members             -> DRY RUN: shows the 23 sample members and what each would get, writes nothing.
// npm run seed:demo-members -- --apply  -> writes them (run `npm run backup` first).
// npm run seed:demo-members -- --undo <file> -> removes exactly the sample members created by --apply.
//
// SAMPLE MEMBERS FOR THE DEMO ONLY. They are not real people: no fingerprint, no consent record, no payment, and a password
// nobody knows (they cannot sign in or scan). The scan log, payments, activity log and survey are never touched.
// Streaks and badges are rebuilt with the system's own rules, so they always agree with the visits.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import bcrypt from "bcryptjs";
import type { Client } from "pg";
import { connect } from "./db-common";
import { BADGES, qualifyingBadges } from "../src/lib/badges";
import { baseUsername, pickUsername } from "../src/lib/accounts";
import { replay } from "../src/lib/streak-rules";
import { addDays, diffDays, weekStart } from "../src/lib/time";

const APPLY = process.argv.includes("--apply");
const UNDO = process.argv.includes("--undo") ? process.argv[process.argv.indexOf("--undo") + 1] : null;
const LAST_DAY = "2026-12-02"; // same end as the first demo history, so streaks stay alive on defense day

// name, first visit, skipped day (a skip is forgiven by the rest-day freeze; always in the week of Nov 23 so it never uses up this week's freeze)
const PLAN: { name: string; start: string; skip?: string }[] = [
  // streak 7
  { name: "Althea Montemayor", start: "2026-11-26" }, { name: "Leandro Quiambao", start: "2026-11-26" }, { name: "Zephanie Lacsamana", start: "2026-11-26" },
  { name: "Ysandro Magsino", start: "2026-11-26" }, { name: "Xandria Villafuerte", start: "2026-11-26" },
  // streak 6 (three skip a day, two simply started a day later)
  { name: "Kianth Dimalanta", start: "2026-11-26", skip: "2026-11-27" }, { name: "Maevie Soriano", start: "2026-11-26", skip: "2026-11-27" },
  { name: "Venzon Abesamis", start: "2026-11-26", skip: "2026-11-27" }, { name: "Cyrene Baluyot", start: "2026-11-27" }, { name: "Jethro Malvar", start: "2026-11-27" },
  // streak 5
  { name: "Zafira Magbanua", start: "2026-11-28" }, { name: "Renziel Dacuycuy", start: "2026-11-28" }, { name: "Elianne Panganiban", start: "2026-11-27", skip: "2026-11-28" },
  // streak 4
  { name: "Thaddeus Llorente", start: "2026-11-29" }, { name: "Samaira Cabahug", start: "2026-11-29" },
  { name: "Maverick Sarmiento", start: "2026-11-28", skip: "2026-11-29" }, { name: "Ysabelle Tanjutco", start: "2026-11-28", skip: "2026-11-29" },
  // streak 3
  { name: "Xyrelle Dizon", start: "2026-11-30" }, { name: "Danica Esguerra", start: "2026-11-30" },
  // streak 2
  { name: "Zyril Manaloto", start: "2026-12-01" }, { name: "Amaris Soliven", start: "2026-12-01" },
  { name: "Elian Caballes", start: "2026-12-01" }, { name: "Kielah Macalinao", start: "2026-12-01" },
];
const EARLY = new Set(["Althea Montemayor", "Maevie Soriano", "Zafira Magbanua", "Thaddeus Llorente", "Xyrelle Dizon", "Zyril Manaloto"]); // check in before 7 AM -> Early Bird

type Kind = "early" | "morning" | "midday" | "afternoon" | "evening" | "out5" | "in5";
const CYCLE: Kind[] = ["morning", "afternoon", "out5", "in5", "midday", "evening"];

function rng(seed: number) { // deterministic: same input, same demo every time
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const between = (r: () => number, lo: number, hi: number) => Math.round(lo + r() * (hi - lo));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** In/out minutes of the day. Out is never after 21:00 (closing); a workout lasts 1 to 3 hours. */
function slot(kind: Kind, r: () => number): { inn: number; out: number } {
  const dur = between(r, 60, 180);
  let inn: number;
  if (kind === "early") inn = between(r, 345, 415);          // 5:45 - 6:55
  else if (kind === "morning") inn = between(r, 450, 630);   // 7:30 - 10:30
  else if (kind === "midday") inn = between(r, 660, 750);    // 11:00 - 12:30
  else if (kind === "afternoon") inn = between(r, 810, 960); // 13:30 - 16:00
  else if (kind === "evening") inn = between(r, 1020, 1110); // 17:00 - 18:30
  else if (kind === "in5") inn = 1020 + between(r, -5, 5);   // checks in around 5 PM
  else inn = 1020 - dur;                                     // out5: checks out at 5 PM
  let out = inn + dur;
  if (out > 1260) out = 1260;
  if (out - inn < 60) inn = out - 60;
  return { inn, out };
}

interface Visit { date: string; hour: number; at: string }

async function main() {
  const c = await connect();
  try {
    if (UNDO) return await undo(c, UNDO);
    await c.query("BEGIN");

    const existing = await c.query<{ n: string }>("SELECT count(*) n FROM users WHERE full_name = ANY($1)", [PLAN.map((p) => p.name)]);
    if (Number(existing.rows[0].n) > 0) throw new Error("Some of these sample members already exist. Run --undo first or remove them.");
    const taken = new Set((await c.query<{ username: string }>("SELECT username FROM users")).rows.map((x) => x.username));

    const created: number[] = [];
    const summary: Record<string, unknown>[] = [];
    const sample: string[] = [];

    for (let idx = 0; idx < PLAN.length; idx++) {
      const p = PLAN[idx];
      const username = pickUsername(baseUsername(p.name), taken);
      taken.add(username);
      // nobody knows this password, so a sample account can never be signed into
      const hash = bcrypt.hashSync(randomBytes(24).toString("hex"), 10);
      const u = await c.query<{ id: string }>(
        `INSERT INTO users (full_name, username, password_hash, role, must_change_password, consent_given, created_at)
         VALUES ($1, $2, $3, 'member', true, false, (($4::date - 1)::timestamp + time '20:00') AT TIME ZONE 'Asia/Manila') RETURNING id`,
        [p.name, username, hash, p.start]);
      const id = Number(u.rows[0].id);
      created.push(id);
      await c.query("INSERT INTO memberships (user_id, type, start_date, expiry_date, status) VALUES ($1,'monthly',$2::date,$2::date + 30,'active')", [id, p.start]);

      // visits: one per day from the start day to Dec 2, mixed times
      const r = rng((idx + 101) * 7919);
      const base: Kind = EARLY.has(p.name) ? "early" : CYCLE[idx % CYCLE.length];
      const plan: { date: string; inn: string; out: string }[] = [];
      for (let d = p.start; d <= LAST_DAY; d = addDays(d, 1)) {
        if (p.skip === d) continue;
        const kind: Kind = r() < 0.2 ? CYCLE[between(r, 0, CYCLE.length - 1)] : base;
        const s = slot(EARLY.has(p.name) && r() < 0.8 ? "early" : kind, r);
        plan.push({ date: d, inn: hhmm(s.inn), out: hhmm(s.out) });
      }
      for (const v of plan) {
        await c.query(
          `INSERT INTO attendance (user_id, check_in, check_out)
           VALUES ($1, ($2::timestamp AT TIME ZONE 'Asia/Manila'), ($3::timestamp AT TIME ZONE 'Asia/Manila'))`,
          [id, `${v.date} ${v.inn}`, `${v.date} ${v.out}`]);
      }

      const visits: Visit[] = (await c.query<{ d: string; h: number; at: string }>(
        `SELECT to_char(check_in AT TIME ZONE 'Asia/Manila','YYYY-MM-DD') d,
                extract(hour FROM check_in AT TIME ZONE 'Asia/Manila')::int h, check_in::text at
         FROM attendance WHERE user_id=$1 ORDER BY check_in`, [id])).rows.map((x) => ({ date: x.d, hour: x.h, at: x.at }));
      const dates = visits.map((v) => v.date);

      // streak and badges = the system's own rules over the whole history
      const fin = replay(dates).final;
      await c.query("INSERT INTO streaks (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [id]);
      await c.query(
        `UPDATE streaks SET current_streak=$2, longest_streak=$3, last_attendance_date=$4, freeze_used_this_week=$5, freeze_week_start=$6 WHERE user_id=$1`,
        [id, fin.current, fin.longest, fin.last, fin.freezeUsed, fin.freezeWeek]);

      const earned = new Map<string, string>();
      visits.forEach((v, i) => {
        const upto = dates.slice(0, i + 1);
        const prev = i > 0 ? dates[i - 1] : null;
        const wk = weekStart(v.date);
        const keys = qualifyingBadges({
          previousLast: prev, gapDays: prev ? diffDays(prev, v.date) : null, streak: replay(upto).final.current, totalVisits: i + 1,
          checkInHour: v.hour, daysThisWeek: upto.filter((d) => d >= wk && d <= addDays(wk, 6)).length,
          completedWeekend: diffDays(wk, v.date) === 6 && upto.includes(addDays(v.date, -1)),
        });
        for (const k of keys) if (BADGES[k] && !earned.has(k)) earned.set(k, v.at);
      });
      for (const [k, at] of earned) await c.query("INSERT INTO badges (user_id, badge_key, earned_at) VALUES ($1,$2,$3::timestamptz) ON CONFLICT DO NOTHING", [id, k, at]);

      sample.push(`${username.padEnd(20)} ${plan.slice(0, 2).map((v) => `${v.date.slice(5)} ${v.inn}-${v.out}`).join(", ")}`);
      summary.push({ name: p.name, username, visits: visits.length, streak: fin.current, skipped: p.skip ? p.skip.slice(5) : "-", badges: [...earned.keys()].join(", ") });
    }

    console.table(summary);
    console.log("Sample times (MM-DD in-out):\n" + sample.join("\n"));
    const total = (await c.query("SELECT count(*) n FROM users WHERE role='member'")).rows[0].n;
    console.log(`\nMembers after this run: ${total}`);
    if (APPLY) {
      await c.query("COMMIT");
      const dir = resolve(process.cwd(), "..", "..", "backups");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `demo-members-undo-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
      writeFileSync(file, JSON.stringify({ userIds: created }));
      console.log("APPLIED. Undo file: " + file + "\nUndo with: npm run seed:demo-members -- --undo \"" + file + "\"");
    } else {
      await c.query("ROLLBACK");
      console.log("DRY RUN: nothing was written. Add --apply to write it.");
    }
  } finally {
    await c.end();
  }
}

async function undo(c: Client, file: string) {
  const u = JSON.parse(readFileSync(file, "utf8")) as { userIds: number[] };
  await c.query("BEGIN");
  // visits, membership, streak and badges go with the user (they are tied to the account)
  const r = await c.query("DELETE FROM users WHERE id = ANY($1::bigint[]) AND role = 'member' RETURNING id", [u.userIds]);
  await c.query("COMMIT");
  console.log(`Removed ${r.rowCount} sample members.`);
}

main().catch((e) => { console.error(e); process.exit(1); });

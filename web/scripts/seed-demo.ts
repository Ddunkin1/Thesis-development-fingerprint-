// npm run seed:demo            -> DRY RUN: shows what every member would get, writes nothing.
// npm run seed:demo -- --apply -> writes it (run `npm run backup` first).
// npm run seed:demo -- --undo <file> -> puts everything back from the undo file written by --apply.
//
// DEMO SAMPLE DATA ONLY. Gives the existing members a believable attendance history (1, 3, 5 or 7 days) so the panel can see
// streaks, week tiles, badges, the leaderboard and workout times. It does NOT touch scan_log (so the recognition accuracy
// figures stay real) and it never changes survey answers. Streaks and badges are rebuilt with the system's own rules.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Client } from "pg";
import { connect } from "./db-common";
import { BADGES, qualifyingBadges } from "../src/lib/badges";
import { replay } from "../src/lib/streak-rules";
import { addDays, diffDays, weekStart } from "../src/lib/time";

const APPLY = process.argv.includes("--apply");
const UNDO = process.argv.includes("--undo") ? process.argv[process.argv.indexOf("--undo") + 1] : null;
const LAST_DAY = "2026-12-02"; // history ends the day before the defense prep; the live scans on defense day continue the streaks

type Group = "7 days" | "5 days" | "3 days" | "1 day" | "new";
// first visit date per group ("N days ago" counted from Dec 3)
const START: Record<Group, string | null> = { "7 days": "2026-11-26", "5 days": "2026-11-28", "3 days": "2026-11-30", "1 day": "2026-12-02", new: null };
const GROUP_OF: Record<number, Group> = {};
const put = (g: Group, ids: number[]) => ids.forEach((i) => (GROUP_OF[i] = g));
put("7 days", [35, 36, 44, 45, 46]);
put("5 days", [37, 38, 47, 48, 49, 50]);
put("3 days", [39, 40, 41, 51, 52, 53, 54]);
put("1 day", [31, 33, 34, 42, 43, 59, 62, 55, 56]);
put("new", [57, 58, 60, 61]);
const SKIP: Record<number, string> = { 45: "2026-11-27", 49: "2026-11-29" }; // one missed day -> shows the rest-day freeze
const EARLY = new Set([35, 44, 47, 51, 37]);                                // these check in before 7 AM -> Early Bird

type Kind = "early" | "morning" | "midday" | "afternoon" | "evening" | "out5" | "in5";
const CYCLE: Kind[] = ["morning", "afternoon", "out5", "in5", "midday", "evening"];

function rng(seed: number) { // small deterministic random generator: same input, same demo every time
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const between = (r: () => number, lo: number, hi: number) => Math.round(lo + r() * (hi - lo));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** In/out minutes of the day. Out is never after 21:00; a workout lasts 1 to 3 hours. */
function slot(kind: Kind, r: () => number): { inn: number; out: number } {
  const dur = between(r, 60, 180);
  let inn: number;
  if (kind === "early") inn = between(r, 345, 415);          // 5:45 - 6:55
  else if (kind === "morning") inn = between(r, 450, 630);   // 7:30 - 10:30
  else if (kind === "midday") inn = between(r, 660, 750);    // 11:00 - 12:30
  else if (kind === "afternoon") inn = between(r, 810, 960); // 13:30 - 16:00
  else if (kind === "evening") inn = between(r, 1020, 1110); // 17:00 - 18:30
  else if (kind === "in5") inn = 1020 + between(r, -5, 5);   // checks in around 5 PM
  else { inn = 1020 - dur; }                                 // out5: checks out at 5 PM
  let out = inn + dur;
  if (out > 1260) out = 1260;
  if (out - inn < 60) inn = out - 60;
  return { inn, out };
}

function planVisits(id: number, g: Group, realDates: Set<string>): { date: string; inn: string; out: string }[] {
  const start = START[g];
  if (!start) return [];
  const r = rng(id * 7919);
  const base: Kind = EARLY.has(id) ? "early" : CYCLE[id % CYCLE.length];
  const days: { date: string; inn: string; out: string }[] = [];
  for (let d = start; d <= LAST_DAY; d = addDays(d, 1)) {
    if (SKIP[id] === d || realDates.has(d)) continue;
    const kind = r() < 0.2 ? CYCLE[between(r, 0, CYCLE.length - 1)] : base; // mostly the member's usual time, sometimes different
    const s = slot(EARLY.has(id) && r() < 0.8 ? "early" : kind, r);
    days.push({ date: d, inn: hhmm(s.inn), out: hhmm(s.out) });
  }
  return days;
}

interface Visit { date: string; hour: number; at: string }

async function main() {
  const c = await connect();
  try {
    if (UNDO) return await undo(c, UNDO);
    await c.query("BEGIN");
    const members = (await c.query<{ id: string; full_name: string }>("SELECT id, full_name FROM users WHERE role='member' ORDER BY id")).rows;
    const undoLog = { insertedAttendance: [] as string[], insertedBadges: [] as string[], users: [] as unknown[], memberships: [] as unknown[], streaks: [] as unknown[], badgeTimes: [] as unknown[] };
    const summary: Record<string, unknown>[] = [];
    const sample: string[] = [];

    for (const m of members) {
      const id = Number(m.id);
      const g = GROUP_OF[id];
      if (!g) { summary.push({ id, name: m.full_name, group: "(untouched: not in plan)" }); continue; }

      const real = (await c.query<{ d: string }>(
        "SELECT to_char(check_in AT TIME ZONE 'Asia/Manila','YYYY-MM-DD') d FROM attendance WHERE user_id=$1", [id])).rows.map((x) => x.d);
      const plan = planVisits(id, g, new Set(real));

      for (const v of plan) {
        const res = await c.query<{ id: string }>(
          `INSERT INTO attendance (user_id, check_in, check_out)
           VALUES ($1, ($2::timestamp AT TIME ZONE 'Asia/Manila'), ($3::timestamp AT TIME ZONE 'Asia/Manila')) RETURNING id`,
          [id, `${v.date} ${v.inn}`, `${v.date} ${v.out}`]);
        undoLog.insertedAttendance.push(res.rows[0].id);
      }

      // every visit (real + demo), oldest first
      const visits: Visit[] = (await c.query<{ d: string; h: number; at: string }>(
        `SELECT to_char(check_in AT TIME ZONE 'Asia/Manila','YYYY-MM-DD') d,
                extract(hour FROM check_in AT TIME ZONE 'Asia/Manila')::int h, check_in::text at
         FROM attendance WHERE user_id=$1 ORDER BY check_in`, [id])).rows.map((x) => ({ date: x.d, hour: x.h, at: x.at }));
      const dates = visits.map((v) => v.date);

      // streak = the system's own rule over the whole history
      const before = (await c.query("SELECT * FROM streaks WHERE user_id=$1", [id])).rows[0] ?? null;
      undoLog.streaks.push({ id, before });
      const fin = replay(dates).final;
      await c.query("INSERT INTO streaks (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [id]);
      await c.query(
        `UPDATE streaks SET current_streak=$2, longest_streak=$3, last_attendance_date=$4, freeze_used_this_week=$5, freeze_week_start=$6 WHERE user_id=$1`,
        [id, fin.current, fin.longest, fin.last, fin.freezeUsed, fin.freezeWeek]);

      // badges = replay each visit through the same rules the kiosk uses
      const owned = new Map((await c.query<{ badge_key: string; earned_at: string; id: string }>(
        "SELECT id, badge_key, earned_at::text FROM badges WHERE user_id=$1", [id])).rows.map((b) => [b.badge_key, b]));
      const newKeys: string[] = [];
      visits.forEach((v, i) => {
        const upto = dates.slice(0, i + 1);
        const prev = i > 0 ? dates[i - 1] : null;
        const wk = weekStart(v.date);
        const keys = qualifyingBadges({
          previousLast: prev, gapDays: prev ? diffDays(prev, v.date) : null, streak: replay(upto).final.current, totalVisits: i + 1,
          checkInHour: v.hour, daysThisWeek: upto.filter((d) => d >= wk && d <= addDays(wk, 6)).length,
          completedWeekend: diffDays(wk, v.date) === 6 && upto.includes(addDays(v.date, -1)),
        });
        for (const k of keys) {
          if (!BADGES[k]) continue;
          if (!owned.has(k)) { owned.set(k, { id: "", badge_key: k, earned_at: v.at }); newKeys.push(k); }
        }
      });
      for (const k of newKeys) {
        const res = await c.query<{ id: string }>("INSERT INTO badges (user_id, badge_key, earned_at) VALUES ($1,$2,$3::timestamptz) ON CONFLICT DO NOTHING RETURNING id",
          [id, k, owned.get(k)!.earned_at]);
        if (res.rows[0]) undoLog.insertedBadges.push(res.rows[0].id);
      }
      // First Visit must carry the date of the real first visit
      if (visits[0]) {
        const fv = await c.query<{ id: string; earned_at: string }>("SELECT id, earned_at::text FROM badges WHERE user_id=$1 AND badge_key='first_visit'", [id]);
        if (fv.rows[0] && fv.rows[0].earned_at !== visits[0].at) {
          undoLog.badgeTimes.push({ id: fv.rows[0].id, before: fv.rows[0].earned_at });
          await c.query("UPDATE badges SET earned_at=$2::timestamptz WHERE id=$1", [fv.rows[0].id, visits[0].at]);
        }
      }

      // joined on the first visit day; membership runs 30 days from then (same rule as a renewal)
      const first = dates[0];
      if (first) {
        undoLog.users.push((await c.query("SELECT id, created_at::text FROM users WHERE id=$1", [id])).rows[0]);
        undoLog.memberships.push(...(await c.query("SELECT id, start_date, expiry_date FROM memberships WHERE user_id=$1", [id])).rows);
        await c.query("UPDATE users SET created_at = (($2::date - 1)::timestamp + time '20:00') AT TIME ZONE 'Asia/Manila' WHERE id=$1", [id, first]);
        await c.query("UPDATE memberships SET start_date=$2::date, expiry_date=$2::date + 30 WHERE user_id=$1", [id, first]);
      }

      const sh = plan.slice(0, 2).map((v) => `${v.date.slice(5)} ${v.inn}-${v.out}`).join(", ");
      if (sh) sample.push(`${String(id).padStart(2)} ${m.full_name.padEnd(20)} ${sh}`);
      summary.push({ id, name: m.full_name, group: g, visits: visits.length, demoAdded: plan.length, streak: fin.current, longest: fin.longest, newBadges: newKeys.join(", ") || "-" });
    }

    console.table(summary);
    console.log("Sample times (MM-DD in-out):\n" + sample.join("\n"));
    if (APPLY) {
      await c.query("COMMIT");
      const dir = resolve(process.cwd(), "..", "..", "backups");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `demo-seed-undo-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
      writeFileSync(file, JSON.stringify(undoLog));
      console.log("\nAPPLIED. Undo file: " + file + "\nUndo with: npm run seed:demo -- --undo \"" + file + "\"");
    } else {
      await c.query("ROLLBACK");
      console.log("\nDRY RUN: nothing was written. Add --apply to write it.");
    }
  } finally {
    await c.end();
  }
}

async function undo(c: Client, file: string) {
  const u = JSON.parse(readFileSync(file, "utf8"));
  await c.query("BEGIN");
  if (u.insertedAttendance.length) await c.query("DELETE FROM attendance WHERE id = ANY($1::bigint[])", [u.insertedAttendance]);
  if (u.insertedBadges.length) await c.query("DELETE FROM badges WHERE id = ANY($1::bigint[])", [u.insertedBadges]);
  for (const b of u.badgeTimes) await c.query("UPDATE badges SET earned_at=$2::timestamptz WHERE id=$1", [b.id, b.before]);
  for (const x of u.users) await c.query("UPDATE users SET created_at=$2::timestamptz WHERE id=$1", [x.id, x.created_at]);
  for (const x of u.memberships) await c.query("UPDATE memberships SET start_date=$2, expiry_date=$3 WHERE id=$1", [x.id, x.start_date, x.expiry_date]);
  for (const s of u.streaks) {
    if (s.before) await c.query("UPDATE streaks SET current_streak=$2, longest_streak=$3, last_attendance_date=$4, freeze_used_this_week=$5, freeze_week_start=$6 WHERE user_id=$1",
      [s.id, s.before.current_streak, s.before.longest_streak, s.before.last_attendance_date, s.before.freeze_used_this_week, s.before.freeze_week_start]);
    else await c.query("DELETE FROM streaks WHERE user_id=$1", [s.id]);
  }
  await c.query("COMMIT");
  console.log("Undone.");
}

main().catch((e) => { console.error(e); process.exit(1); });

// GET /api/admin/attendance?from=YYYY-MM-DD&to=YYYY-MM-DD&q=name[&format=csv] -> attendance history.
import { DESK, requireRole, json } from "@/lib/guard";
import { csvResponse } from "@/lib/csv";
import { ReportInputError, attendanceHistory, parseRange } from "@/services/report-service";

export async function GET(req: Request) {
  const auth = await requireRole(req, DESK);
  if (auth.error) return auth.error;
  const sp = new URL(req.url).searchParams;
  try {
    const { from, to } = parseRange(sp.get("from"), sp.get("to"));
    const table = await attendanceHistory(from, to, (sp.get("q") ?? "").slice(0, 100));
    if (sp.get("format") === "csv" && auth.session.role !== "admin") return json({ error: "Only the admin can export." }, 403);
    if (sp.get("format") === "csv") return csvResponse(`attendance_${from}_to_${to}.csv`, table.headers, table.rows);
    return json({ from, to, ...table });
  } catch (e) {
    if (e instanceof ReportInputError) return json({ error: e.message }, 400);
    throw e;
  }
}

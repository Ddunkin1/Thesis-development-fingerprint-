// GET /api/admin/dashboard -> all numbers for the dashboard page.
import { DESK, requireRole, json } from "@/lib/guard";
import { getDashboard } from "@/services/dashboard-service";

export async function GET(req: Request) {
  const auth = await requireRole(req, DESK);
  if (auth.error) return auth.error;
  return json(await getDashboard(auth.session.role === "admin")); // staff get today's income only
}

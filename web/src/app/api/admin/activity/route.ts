// GET /api/admin/activity -> the latest 500 entries of the activity log (admin only).
import { requireRole, json } from "@/lib/guard";
import { activityTable } from "@/services/audit-service";

export async function GET(req: Request) {
  const auth = await requireRole(req, "admin");
  if (auth.error) return auth.error;
  return json(await activityTable());
}

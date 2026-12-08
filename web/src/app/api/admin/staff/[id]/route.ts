// PATCH /api/admin/staff/:id {action: "reset" | "disable" | "enable"}  (admin only)
import { z } from "zod";
import { requireRole, json } from "@/lib/guard";
import { record } from "@/services/audit-service";
import { StaffError, resetStaffPassword, setStaffDisabled } from "@/services/staff-service";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(req, "admin");
  if (auth.error) return auth.error;
  const id = Number((await params).id);
  const parsed = z.object({ action: z.enum(["reset", "disable", "enable"]) }).safeParse(await req.json().catch(() => null));
  if (!Number.isInteger(id) || !parsed.success) return json({ error: "Invalid request." }, 400);
  try {
    const { action } = parsed.data;
    if (action === "reset") {
      const r = await resetStaffPassword(id);
      await record(auth.session, "staff.reset_password", r.username);
      return json({ ok: true, ...r });
    }
    const r = await setStaffDisabled(id, action === "disable");
    await record(auth.session, action === "disable" ? "staff.disable" : "staff.enable", r.username);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof StaffError) return json({ error: e.message }, 404);
    throw e;
  }
}

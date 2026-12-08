// /api/admin/staff  (admin only)
//   GET                     -> the front-desk accounts
//   POST {fullName,username} -> create one; the temporary password is returned once
import { z } from "zod";
import { requireRole, json } from "@/lib/guard";
import { record } from "@/services/audit-service";
import { StaffError, createStaff, listStaff } from "@/services/staff-service";

export async function GET(req: Request) {
  const auth = await requireRole(req, "admin");
  if (auth.error) return auth.error;
  return json({ staff: await listStaff() });
}

export async function POST(req: Request) {
  const auth = await requireRole(req, "admin");
  if (auth.error) return auth.error;
  const parsed = z.object({ fullName: z.string().trim().min(2).max(100), username: z.string().max(60) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Enter a name and a username." }, 400);
  try {
    const r = await createStaff(parsed.data.fullName.replace(/\s+/g, " "), parsed.data.username);
    await record(auth.session, "staff.create", r.username);
    return json({ ok: true, ...r }, 201);
  } catch (e) {
    if (e instanceof StaffError) return json({ error: e.message }, 400);
    throw e;
  }
}

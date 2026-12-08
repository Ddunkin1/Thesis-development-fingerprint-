// POST /api/admin/members/:id/renew {fee?} -> extend the membership by 30 days and record the current fee as a payment.
import { z } from "zod";
import { DESK, requireRole, json } from "@/lib/guard";
import { record } from "@/services/audit-service";
import { MemberError, renewMember } from "@/services/member-service";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(req, DESK);
  if (auth.error) return auth.error;
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return json({ error: "Invalid member." }, 400);
  const body = z.object({ fee: z.number().optional() }).safeParse(await req.json().catch(() => ({})));
  try {
    const r = await renewMember(id, body.data?.fee);
    await record(auth.session, "member.renew", `member #${id}`, `Paid ${r.amount}, new expiry ${r.expiryDate}`);
    return json({ ok: true, ...r });
  } catch (e) {
    if (e instanceof MemberError) return json({ error: e.message }, 400);
    throw e;
  }
}

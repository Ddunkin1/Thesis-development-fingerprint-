// /api/admin/settings
//   GET         -> the monthly fee (the admin also gets its history)
//   PUT {price} -> change the monthly fee.  ADMIN, NEEDS THE PIN
import { z } from "zod";
import { DESK, requireRole, json } from "@/lib/guard";
import { requirePin } from "@/lib/pin-guard";
import { changePrice, currentPrice, priceHistory } from "@/services/pricing-service";

export async function GET(req: Request) {
  const auth = await requireRole(req, DESK);
  if (auth.error) return auth.error;
  return json({ membershipPrice: await currentPrice(), history: auth.session.role === "admin" ? await priceHistory() : [] });
}

export async function PUT(req: Request) {
  const auth = await requireRole(req, "admin");
  if (auth.error) return auth.error;
  const refused = await requirePin(req, auth.session);
  if (refused) return refused;
  const parsed = z.object({ price: z.number() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Enter the new monthly fee." }, 400);
  const problem = await changePrice(auth.session, parsed.data.price);
  return problem ? json({ error: problem }, 400) : json({ ok: true });
}

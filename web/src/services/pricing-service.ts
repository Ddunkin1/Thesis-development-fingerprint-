// Business rules for the monthly membership fee. A new fee applies only to payments made after the change.
import * as prices from "@/data/prices";
import type { Q } from "@/lib/db";
import { DEFAULT_MEMBERSHIP_PRICE } from "@/lib/pricing";
import type { Session } from "@/lib/session";
import { MANILA_TZ } from "@/lib/time";
import { record } from "./audit-service";

export async function currentPrice(q?: Q): Promise<number> {
  const [latest] = await prices.recentPrices(1, q);
  return latest ? Number(latest.amount) : DEFAULT_MEMBERSHIP_PRICE;
}

export async function priceHistory() {
  const when = new Intl.DateTimeFormat("en-PH", { timeZone: MANILA_TZ, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  return (await prices.recentPrices(20)).map((r) => ({ amount: Number(r.amount), by: r.changed_by_name, at: when.format(r.changed_at) }));
}

/** Returns an error text, or null when the new fee was saved. */
export async function changePrice(session: Session, amount: number): Promise<string | null> {
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000) return "Enter a whole number of pesos from 1 to 100,000.";
  const before = await currentPrice();
  if (amount === before) return `The fee is already ₱${amount}.`;
  await prices.insertPrice(amount, session.uid, session.name);
  await record(session, "price.change", "Monthly fee", `${before} -> ${amount}`);
  return null;
}

/** Refusal text when the screen that collected the cash was showing an old fee; null when it matches. */
export function staleFeeProblem(shown: number | undefined, actual: number): string | null {
  return shown === undefined || shown === actual ? null : `The monthly fee is now ₱${actual}. Reload the page, then try again.`;
}

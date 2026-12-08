// Data-access layer for the monthly fee history (SQL only).
import { query, type Q } from "@/lib/db";

export interface PriceRow {
  amount: string; // NUMERIC arrives as text
  changed_by_name: string;
  changed_at: Date;
}

export async function recentPrices(limit: number, q: Q = query) {
  return q<PriceRow>("SELECT amount, changed_by_name, changed_at FROM price_history ORDER BY id DESC LIMIT $1", [limit]);
}

export async function insertPrice(amount: number, changedBy: number, changedByName: string) {
  await query("INSERT INTO price_history (amount, changed_by, changed_by_name) VALUES ($1, $2, $3)", [amount, changedBy, changedByName]);
}

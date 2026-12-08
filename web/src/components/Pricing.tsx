"use client";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { PIN_HEADER } from "@/lib/pin-client";
import { PinField } from "./PinField";
import { DataTable } from "./DataTable";
import { TableSkeleton } from "./skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Data { membershipPrice: number; history: { amount: number; by: string; at: string }[] }

/** Change the monthly fee (needs the PIN) and see who changed it before. */
export function Pricing() {
  const [data, setData] = useState<Data | null>(null);
  const [price, setPrice] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/settings").catch(() => null);
    if (res?.ok) setData(await res.json()); else setError("Could not load the fee. Reload the page.");
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const res = await fetch("/api/admin/settings", { method: "PUT", headers: { "Content-Type": "application/json", [PIN_HEADER]: pin }, body: JSON.stringify({ price: Number(price) }) }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    setBusy(false); setPin("");
    if (!res?.ok) { setError(body?.error ?? "Could not save."); return; }
    toast.success(`The monthly fee is now ₱${price}`);
    setPrice("");
    await load();
  }

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="max-w-md space-y-4 rounded-lg border bg-card p-6">
        <div>
          <div className="eyebrow">Current monthly fee</div>
          <div className="numeral mt-2 text-6xl text-brand">{data ? `₱${data.membershipPrice}` : "…"}</div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="price">New fee (₱)</Label>
          <Input id="price" inputMode="numeric" className="h-11 w-36" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, "").slice(0, 6))} />
        </div>
        <PinField value={pin} onChange={setPin} />
        <p className="text-[0.8125rem] text-muted-foreground">Applies to registrations and renewals from now on. Past payments do not change.</p>
        {error && <p role="alert" className="text-sm font-medium text-bad">{error}</p>}
        <Button type="submit" disabled={busy || !price || pin.length !== 4}>{busy ? "Saving…" : "Change fee"}</Button>
      </form>
      {data
        ? <DataTable headers={["When", "New fee (₱)", "Changed by"]} rows={data.history.map((h) => [h.at, h.amount, h.by])} empty="The fee has not been changed yet." />
        : <TableSkeleton rows={2} />}
    </div>
  );
}

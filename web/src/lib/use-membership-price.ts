"use client";
import { useEffect, useState } from "react";

/** The current monthly fee from the server (null until loaded). Pass a value that changes to read it again. */
export function useMembershipPrice(refresh?: unknown): number | null {
  const [price, setPrice] = useState<number | null>(null);
  useEffect(() => {
    fetch("/api/admin/settings").then((r) => (r.ok ? r.json() : null)).then((d) => d && setPrice(d.membershipPrice));
  }, [refresh]);
  return price;
}

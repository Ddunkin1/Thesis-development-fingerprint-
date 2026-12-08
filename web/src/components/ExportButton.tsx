"use client";
import { buttonVariants } from "@/components/ui/button";
import { useApi } from "@/lib/use-api";

/** A CSV download. Only the admin sees it (the server refuses it for everyone else). */
export function ExportButton({ href, className }: { href: string; className?: string }) {
  const { data: me } = useApi<{ name: string; role: string }>("/api/auth/me");
  if (me?.role !== "admin") return null;
  return <a href={href} download className={buttonVariants({ variant: "outline", className })}>Export CSV</a>;
}

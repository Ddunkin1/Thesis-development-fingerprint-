"use client";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableSkeleton } from "./skeletons";

interface Staff { id: number; fullName: string; username: string; disabled: boolean; waitingForFirstSignIn: boolean }
type Action = "reset" | "disable" | "enable";

/** Add front-desk accounts, reset their passwords and switch them off. */
export function StaffAccounts() {
  const [rows, setRows] = useState<Staff[] | null>(null);
  const [fullName, setFullName] = useState("Front Desk");
  const [username, setUsername] = useState("chaq-staff");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ staff: Staff; action: Action } | null>(null);
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null); // shown once

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/staff").catch(() => null);
    if (res?.ok) setRows((await res.json()).staff); else setError("Could not load the accounts. Reload the page.");
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  async function send(url: string, method: string, body: unknown) {
    setBusy(true); setError("");
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setError(data?.error ?? "Something went wrong."); return null; }
    await load();
    return data;
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const data = await send("/api/admin/staff", "POST", { fullName, username });
    if (data) { setSecret(data); setFullName(""); setUsername(""); }
  }

  async function run() {
    if (!confirm) return;
    const { staff, action } = confirm;
    const data = await send(`/api/admin/staff/${staff.id}`, "PATCH", { action });
    setConfirm(null);
    if (!data) return;
    if (action === "reset") setSecret(data);
    else toast.success(action === "disable" ? `${staff.username} is disabled` : `${staff.username} can sign in again`);
  }

  const words: Record<Action, { title: string; text: string }> = {
    reset: { title: "Reset password", text: "A new temporary password is created and they are signed out now." },
    disable: { title: "Disable account", text: "They are signed out now and cannot sign in until you enable it again." },
    enable: { title: "Enable account", text: "They can sign in again with their password." },
  };

  return (
    <div className="space-y-6">
      {rows === null ? <TableSkeleton rows={2} /> : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table className="[&_td]:px-4 [&_th]:px-4">
            <TableHeader className="bg-muted">
              <TableRow><TableHead>Account</TableHead><TableHead>Status</TableHead><TableHead className="w-0" /></TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={3} className="py-8 text-center text-muted-foreground">No staff account yet. Add one below.</TableCell></TableRow>}
              {rows.map((s) => (
                <TableRow key={s.id}>
                  <TableCell><div className="font-semibold">{s.fullName}</div><div className="text-[0.8125rem] text-muted-foreground">@{s.username}</div></TableCell>
                  <TableCell>
                    <span className={`inline-flex rounded-md px-2.5 py-1 text-[0.8125rem] font-semibold ${s.disabled ? "bg-bad-soft text-bad" : s.waitingForFirstSignIn ? "bg-warn-soft text-warn" : "bg-ok-soft text-ok"}`}>
                      {s.disabled ? "Disabled" : s.waitingForFirstSignIn ? "Must set a password" : "Active"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setConfirm({ staff: s, action: "reset" })}>Reset password</Button>
                      <Button size="sm" variant={s.disabled ? "outline" : "destructive"} onClick={() => setConfirm({ staff: s, action: s.disabled ? "enable" : "disable" })}>{s.disabled ? "Enable" : "Disable"}</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <form onSubmit={add} className="max-w-md space-y-4 rounded-lg border bg-card p-6">
        <h2 className="text-base font-semibold">Add a staff account</h2>
        <div className="space-y-1.5"><Label htmlFor="staff-name">Name</Label><Input id="staff-name" className="h-10" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={100} required /></div>
        <div className="space-y-1.5"><Label htmlFor="staff-username">Username</Label><Input id="staff-username" className="h-10" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={30} autoComplete="off" required /></div>
        {error && <p role="alert" className="text-sm font-medium text-bad">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Add account"}</Button>
      </form>

      <Dialog open={confirm !== null} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
        <DialogContent>
          {confirm && (
            <>
              <DialogHeader><DialogTitle>{words[confirm.action].title}: {confirm.staff.username}</DialogTitle><DialogDescription>{words[confirm.action].text}</DialogDescription></DialogHeader>
              <DialogFooter><Button variant={confirm.action === "disable" ? "destructive" : "default"} disabled={busy} onClick={run}>{words[confirm.action].title}</Button></DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={secret !== null} onOpenChange={(o) => { if (!o) setSecret(null); }}>
        <DialogContent>
          {secret && (
            <>
              <DialogHeader><DialogTitle>Temporary password</DialogTitle><DialogDescription>Write it down now: it is shown only once. They must choose their own password at first sign-in.</DialogDescription></DialogHeader>
              <pre className="whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-sm">{`Username: ${secret.username}\nPassword: ${secret.password}`}</pre>
              <DialogFooter><Button onClick={() => setSecret(null)}>OK</Button></DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

"use client";
import { BarChart3, CalendarClock, Hash, Tag, UserCog, History, KeyRound, LayoutDashboard, Menu, Trophy, UserPlus, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brand } from "./Brand";
import { LogoutButton } from "./LogoutButton";
import { ScannerStatus } from "./ScannerStatus";
import { ThemeToggle } from "./ThemeToggle";
import { TopBar } from "./admin/TopBar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useApi } from "@/lib/use-api";

// Add an entry here when a new admin page is built. Pages marked adminOnly must also be listed in lib/roles ADMIN_PAGES.
const LINKS: { href: string; label: string; icon: LucideIcon; adminOnly?: boolean }[] = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/register", label: "Register member", icon: UserPlus },
  { href: "/admin/members", label: "Members", icon: Users },
  { href: "/admin/attendance", label: "Attendance", icon: CalendarClock },
  { href: "/admin/leaderboard", label: "Leaderboard", icon: Trophy },
  { href: "/admin/reports", label: "Reports", icon: BarChart3, adminOnly: true },
  { href: "/admin/pricing", label: "Pricing", icon: Tag, adminOnly: true },
  { href: "/admin/staff", label: "Staff", icon: UserCog, adminOnly: true },
  { href: "/admin/activity", label: "Activity log", icon: History, adminOnly: true },
  { href: "/admin/pin", label: "PIN", icon: Hash, adminOnly: true },
];

/** Sidebar content (shared by the desktop sidebar and the phone slide-in menu). */
function SidebarBody({ name, role, onNavigate }: { name: string; role?: string; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <>
      <div className="flex items-center gap-3 px-1">
        <div className="min-w-0">
          <Brand size="sm" />
          <div className="mt-1 truncate text-[0.75rem] text-muted-foreground">Attendance</div>
        </div>
      </div>

      <Link href="/kiosk" onClick={onNavigate}
        className="flex items-center justify-center rounded-lg border bg-card px-4 py-2.5 text-[0.9375rem] font-semibold transition-colors hover:border-brand hover:text-brand">
        Open kiosk
      </Link>

      <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
        {LINKS.filter((l) => !l.adminOnly || role === "admin").map(({ href, label, icon: Icon }) => {
          const active = href === "/admin" ? path === "/admin" : path.startsWith(href);
          return (
            <Link key={href} href={href} onClick={onNavigate} aria-current={active ? "page" : undefined}
              className={`relative flex items-center gap-3 rounded-lg px-4 py-2.5 text-[0.9375rem] font-semibold transition-colors
                ${active ? "bg-sidebar-accent text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-primary" : "text-foreground/75 hover:bg-card hover:text-foreground"}`}>
              <Icon className="size-[1.15rem]" /> {label}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-3">
        <ScannerStatus />
        <ThemeToggle block />
        <div className="flex items-center gap-1 px-1 pt-1">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{name || " "}</div>
            <div className="text-[0.75rem] text-muted-foreground">{role === "admin" ? "Admin" : role === "staff" ? "Front desk" : " "}</div>
          </div>
          <Link href="/change-password" onClick={onNavigate} aria-label="Change password" title="Change password"
            className="rounded-md p-2 text-muted-foreground hover:bg-card hover:text-foreground"><KeyRound className="size-4" /></Link>
          <LogoutButton iconOnly />
        </div>
      </div>
    </>
  );
}

/** Admin and staff frame: fixed 240px sidebar + top bar on desktop, slide-in menu on phones. */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const { data: me } = useApi<{ name: string; role: string }>("/api/auth/me");
  const name = me?.name ?? "";

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col gap-5 border-r bg-sidebar p-4 md:flex">
        <SidebarBody name={name} role={me?.role} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar name={name} />
        <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-background px-4 py-3 md:hidden">
          <div className="flex items-center gap-2.5"><Brand size="sm" /></div>
          <Sheet>
            <SheetTrigger render={<Button variant="outline" size="icon" aria-label="Open menu" />}><Menu /></SheetTrigger>
            <SheetContent side="left" className="flex w-72 flex-col gap-5 bg-sidebar p-4">
              <SheetTitle className="sr-only">Menu</SheetTitle>
              <SidebarBody name={name} role={me?.role} />
            </SheetContent>
          </Sheet>
        </header>
        <div className="w-full min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">{children}</div>
      </div>
    </div>
  );
}

// Helpers for API routes: every protected route calls requireRole(...) first.
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { findById } from "@/data/users";
import {
  RENEW_AFTER_SECONDS, SESSION_COOKIE, cookieOptionsFor, signSession, verifySession,
  type Role, type Session,
} from "./session";

export async function getSession(): Promise<Session | null> {
  const store = await cookies();
  return verifySession(store.get(SESSION_COOKIE)?.value);
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

/** True when a state-changing request comes from another website (extra CSRF layer on top of SameSite=Lax). */
export function badOrigin(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return false;
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  return !!origin && !!host && new URL(origin).host !== host;
}

/** Roles that may use the front-desk screens and their API routes. */
export const DESK: Role[] = ["admin", "staff"];

/** Keeps the front desk signed in: a day-old staff cookie is replaced by a fresh 30-day one. */
async function renewIfOld(s: Session) {
  if (s.role !== "staff" || !s.issuedAt || Date.now() / 1000 - s.issuedAt < RENEW_AFTER_SECONDS) return;
  (await cookies()).set(SESSION_COOKIE, await signSession(s), cookieOptionsFor(s.role));
}

/**
 * Admin and staff are re-checked in the database on every request, so a disabled account or a reset password
 * takes effect at once. The cookie is removed too, otherwise the login page would send them straight back in.
 */
export async function stillActive(s: Session): Promise<boolean> {
  if (s.role === "member") return true;
  const user = await findById(s.uid);
  const ok = !!user && user.role === s.role && !user.disabled_at && (s.mustChange || !user.must_change_password);
  if (!ok) (await cookies()).set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
  return ok;
}

export const signedOut = () => json({ error: "This account is no longer active. Sign in again." }, 401);

/** Returns the session if the caller has one of the roles, otherwise a ready-made error response. */
export async function requireRole(
  req: Request,
  roles: Role | Role[],
): Promise<{ session: Session; error?: undefined } | { session?: undefined; error: NextResponse }> {
  const s = await getSession();
  if (!s) return { error: json({ error: "Not signed in." }, 401) };
  if (!(Array.isArray(roles) ? roles : [roles]).includes(s.role)) return { error: json({ error: "You do not have permission." }, 403) };
  if (s.mustChange) return { error: json({ error: "Password change required." }, 403) };
  if (badOrigin(req)) return { error: json({ error: "Bad origin." }, 403) };
  if (!(await stillActive(s))) return { error: signedOut() };
  await renewIfOld(s);
  return { session: s };
}

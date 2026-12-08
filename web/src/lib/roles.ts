// The first page each kind of account sees. (Safe to import anywhere, including proxy.ts.)
export const ADMIN_PAGES = ["/admin/reports", "/admin/activity", "/admin/pin", "/admin/pricing", "/admin/staff"];
export const homeOf = (role: string) => (role === "member" ? "/member" : "/admin");

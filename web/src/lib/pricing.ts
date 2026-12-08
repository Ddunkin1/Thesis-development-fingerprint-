// The fee used until the admin sets one on the Pricing page. The server always charges the current fee,
// so the browser can never send a different one.
export const DEFAULT_MEMBERSHIP_PRICE = Number(process.env.MEMBERSHIP_PRICE ?? 800);

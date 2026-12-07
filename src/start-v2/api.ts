// The flow's calls, on PMG's real onboarding function (src/lib/onboarding.ts). This replaces the prototype's
// stand-in (pmg-dumbo-invite/src/flow/mock.ts) one call for one call, so flow.ts barely changes.
import { api as pmg, loadSession, saveSession, visitorId, type Order, type Session } from "@/lib/onboarding";
import type { Plan } from "./data";

export type DeadReason = "used" | "expired" | "invalid";
export interface Slot { start: string }

let session: Session | null = loadSession();
const need = (): Session => { if (!session) throw new Error("Your session ran out. Start again from your link."); return session; };
export const hasSession = () => !!session;
export const sessionFor = () => session;

/** invite-check answers with a sentence; the dead-link page picks its words from the kind. */
function reasonOf(text: string | undefined): DeadReason {
  const t = (text ?? "").toLowerCase();
  return t.includes("used") ? "used" : t.includes("expired") ? "expired" : "invalid";
}

/** Which of the three routes a code opens: Invited (comp, or test), DSP Release, or a paid plan. */
export async function inviteCheck(code: string): Promise<{ ok: true; plan: Plan; tier: string; /** Who PMG made the invite out to, when the link was made for one artist. */ name: string | null } | { ok: false; reason: DeadReason }> {
  const r = await pmg.inviteCheck(code);
  if (!r.ok) return { ok: false, reason: reasonOf(r.reason) };
  const tier = r.tier ?? "comp";
  return { ok: true, tier, name: (r.label ?? "").trim() || null, plan: tier === "dsp" ? "dsp" : tier === "comp" || tier === "test" ? "comp" : "paid" };
}

/** The order: made on Claim (Invited, paid) or on Sign (DSP Release, which needs the agreement up front). */
export async function createDraft(body: Record<string, unknown>): Promise<{ orderId: string; catalogueNo: string }> {
  const r = await pmg.create({ ...body, visitor: visitorId() });
  session = { orderId: r.orderId, token: r.token, step: 2 };
  saveSession(session);
  return { orderId: r.orderId, catalogueNo: r.catalogueNo };
}

export async function availability(kind: "session" | "post"): Promise<Slot[]> {
  const r = await pmg.availability(need(), kind);
  return (r.slots ?? []).map((s) => ({ start: s.start }));
}

/** Free plans: the shoot is set and the order confirmed (the "you're in" email goes out). */
export async function hold(sessionAt: string): Promise<void> {
  const s = need();
  await pmg.update(s, { session_at: sessionAt }, 5);
  const r = await pmg.confirm(s);
  if (!r.ok) throw new Error(r.errors?.join(" ") || "That time couldn't be held. Try another.");
}

/** Paid plans: the shoot is set on the order, then Stripe. The date is held when the payment lands. */
export async function payAndHold(sessionAt: string, plan: "full" | "deposit", order: { tier: string; adBudgetCents: number }): Promise<void> {
  const s = need();
  await pmg.update(s, { session_at: sessionAt, plan, tier: order.tier, adBudgetCents: order.adBudgetCents }, 5);
  const r = await pmg.checkout(s, plan);
  if (!r.url) throw new Error(r.error || "Checkout isn't available right now. Reply to your email and we'll sort it.");
  location.href = r.url;
}

export async function setRelease(postAt: string | null): Promise<void> { await pmg.update(need(), { post_at: postAt }); }
export async function saveMore(patch: Record<string, unknown>): Promise<void> { await pmg.update(need(), patch); }

export async function upload(file: File, onProgress: (pct: number) => void): Promise<void> {
  await pmg.upload(need(), file, onProgress);
}

/** Add-ons after the hold: PMG's add-on checkout, which comes back to the booked page. */
export async function addonsCheckout(items: { id: string; option: string }[]): Promise<void> {
  const s = need();
  const r = await pmg.addonsCheckout({ orderId: s.orderId, token: s.token, items, returnTo: "done" });
  if (!r.url) throw new Error(r.error || "Checkout isn't available right now.");
  location.href = r.url;
}

/** Add-ons on their own (/start/addons): for an order (?order&token) or for anyone with a name and email. Stripe comes back to /start/addons. */
export async function shopCheckout(body: { orderId?: string; token?: string; name?: string; email?: string; items: { id: string; option: string }[] }): Promise<void> {
  const r = await pmg.addonsCheckout(body);
  if (!r.url) throw new Error(r.error || "Checkout isn't available right now.");
  location.href = r.url;
}

/** The booked order, for the page Stripe returns to (/start/done?order&token). */
export async function loadOrder(orderId?: string, token?: string): Promise<Order | null> {
  if (orderId && token) { session = { orderId, token, step: 6 }; saveSession(session); }
  if (!session) return null;
  try { return (await pmg.status(session)).order; } catch { return null; }
}

// Funnel steps as /admin/funnel reads them (1 to 6): first screen, details in, signed, shoot picker, checkout, held.
const STEP: Record<string, number> = {
  plans_view: 1, claim_view: 1, claim_done: 2, plan_done: 1, sign_view: 3, sign_done: 3, shoot_view: 4, checkout_open: 5, held: 6,
};
export function track(event: string, data: Record<string, unknown> = {}) {
  const w = window as unknown as { __funnel?: unknown[] };
  (w.__funnel ??= []).push({ event, at: new Date().toISOString(), ...data });
  const step = STEP[event];
  if (!step) return;
  // Paid plans see Pick a plan first, so their details screen counts as step 2.
  const s = event === "claim_view" && data.plan === "paid" ? 2 : step;
  void pmg.track({ visitor: visitorId(), step: s, tier: typeof data.tier === "string" ? data.tier : undefined, invite: !!data.code, orderId: session?.orderId });
}

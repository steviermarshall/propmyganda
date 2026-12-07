// Artist onboarding API for propmyganda.com/start.
// One function, several actions, all keyed by order id + client_token so the
// public site never touches the table directly.
//
//   create        intake form → order row                       { tier, adBudgetCents, plan, ...details }
//   update        patch details / schedule / uploads            { orderId, token, patch }
//   ig-lookup     Instagram profile (Graph API business discovery; falls back to a link)
//   upload-url    signed upload URL into the private bucket     { orderId, token, filename, size, type }
//   upload-done   record the uploaded file                      { orderId, token, name, path, size }
//   availability  open posting dates and session slots          { orderId, token, kind: 'post'|'session' }
//   checkout      Stripe Checkout Session (card; Affirm on Viral){ orderId, token, plan }
//   confirm       $0 plans (DSP Release, Invited): mark paid and fulfil { orderId, token }
//   invite-check  is this invite code usable?                   { invite }
//   status        the order, for the done page                  { orderId, token }
//
// Secrets: STRIPE_SECRET_KEY, SITE_URL (https://propmyganda.com), optional
// IG_ACCESS_TOKEN + IG_BUSINESS_ID, plus LOVABLE_API_KEY + GOOGLE_CALENDAR_API_KEY (already set for the CRM).
import { createClient } from "npm:@supabase/supabase-js@2";
import { GCAL_BASE, gcalHeaders } from "../_shared/gcal.ts";
import { fulfil, scheduleLatePost } from "../_shared/fulfil.ts";
import { igLookup } from "../_shared/igLookup.ts";
import { priceCart } from "../_shared/addons.ts";
import { AGREEMENT_TEXT, AGREEMENT_VERSION, normalizeIpi, sha256Hex, validateSplits } from "../_shared/agreement.ts";
import { TIERS, formatUsd, getTier, quote, type PaymentPlan } from "../_shared/tiers.ts";
import { catalogueNo, formEncode, postSlots, sessionBlock, sessionSlots, type Busy, type OrderRow } from "../_shared/onboarding.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const BUCKET = "onboarding-uploads";

/** Postgrest and fetch errors are plain objects, not Error instances; say what they say. */
function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string") {
    const o = e as { message: string; code?: string; details?: string; hint?: string };
    return [o.message, o.details, o.hint, o.code && `(${o.code})`].filter(Boolean).join(" · ");
  }
  try { return JSON.stringify(e); } catch { return String(e); }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function bad(message: string, status = 400) {
  return json({ error: message }, status);
}

const db = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

async function loadOrder(orderId: string, token: string) {
  if (!orderId || !token) return null;
  const { data } = await db().from("onboarding_orders").select("*").eq("id", orderId).eq("client_token", token).maybeSingle();
  return data;
}

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const email = (v: unknown) => { const s = str(v, 200).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : ""; };
const url = (v: unknown) => { const s = str(v, 500); if (!s) return null; try { const u = new URL(s.startsWith("http") ? s : `https://${s}`); return u.toString(); } catch { return null; } };
const igHandle = (v: unknown) => str(v, 60).replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/[/?#].*$/, "").toLowerCase();

const DETAIL_FIELDS = [
  "artist_name", "legal_name", "phone", "instagram_handle", "tiktok_url", "youtube_url", "track_title", "explicit",
  "wants_distribution", "pro_affiliation", "ipi_number", "distro_email", "producer_name", "producer_stage_name",
  "producer_pro", "producer_ipi", "producer_email", "report_preference", "notes", "agreement_accepted", "signature",
  "dsp_title", "self_produced", "splits",
] as const;

function cleanDetails(input: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const f of DETAIL_FIELDS) {
    if (!(f in input)) continue;
    const v = input[f];
    if (f === "explicit" || f === "wants_distribution" || f === "agreement_accepted" || f === "self_produced") out[f] = v === true || v === "true";
    else if (f === "splits") out.splits = v ? validateSplits(v) : null;
    else if (f === "ipi_number" || f === "producer_ipi") out[f] = normalizeIpi(v);
    else if (f === "tiktok_url" || f === "youtube_url") out[f] = url(v);
    else if (f === "instagram_handle") { const h = igHandle(v); out.instagram_handle = h || null; out.instagram_url = h ? `https://www.instagram.com/${h}/` : null; }
    else if (f === "distro_email" || f === "producer_email") out[f] = email(v) || null;
    else if (f === "report_preference") out[f] = ["email", "dashboard", "both"].includes(String(v)) ? v : null;
    else out[f] = str(v, f === "notes" ? 2000 : 200) || null;
  }
  return out;
}

const inviteCode = (v: unknown) => str(v, 24).toUpperCase().replace(/[^A-Z0-9]/g, "");

/** An invite is usable when it exists, has uses left and has not expired. */
async function checkInvite(code: string) {
  if (!code) return { ok: false as const, reason: "No invite code" };
  const { data } = await db().from("onboarding_invites").select("*").eq("code", code).maybeSingle();
  if (!data) return { ok: false as const, reason: "That invite link isn't valid" };
  if (data.expires_at && new Date(data.expires_at) < new Date()) return { ok: false as const, reason: "That invite has expired" };
  if (data.used_count >= data.max_uses) return { ok: false as const, reason: "That invite has already been used" };
  return { ok: true as const, invite: data as { code: string; label: string | null; tier: string; max_uses: number; used_count: number } };
}

/** What the DSP path must have before it can be signed; mirrors the form's required questions. */
function distributionProblems(d: Record<string, unknown>): string | null {
  if (!d.pro_affiliation) return "Your PRO (BMI, ASCAP, SESAC or Other) is required for distribution";
  if (!d.ipi_number) return "Your IPI number is required (9 to 11 digits, or 'none')";
  if (!d.distro_email) return "The email on your distro account is required";
  if (!d.self_produced) {
    if (!d.producer_name || !d.producer_stage_name) return "Producer legal name and stage name are required, or mark the record self-produced";
    if (!d.producer_pro) return "The producer's PRO is required";
    if (!d.producer_ipi) return "The producer's IPI number is required (9 to 11 digits, or 'none')";
    if (!d.producer_email) return "The producer's email is required";
  }
  if (!d.agreement_accepted || !d.signature) return "The release agreement must be accepted and signed with your full legal name";
  return null;
}

/** Stamp the signature: which text was signed, its hash, when, from where. */
async function signatureStamp(req: Request): Promise<Record<string, unknown>> {
  return {
    agreement_version: AGREEMENT_VERSION,
    agreement_hash: await sha256Hex(AGREEMENT_TEXT),
    signed_at: new Date().toISOString(),
    signed_ip: (req.headers.get("x-forwarded-for") ?? req.headers.get("cf-connecting-ip") ?? "").split(",")[0].trim() || null,
  };
}

async function calendarBusy(fromISO: string, toISO: string): Promise<Busy[]> {
  try {
    const { data: settings } = await db().from("crm_settings").select("value").eq("key", "gcal").maybeSingle();
    const calendarId: string = (settings?.value as { calendar_id?: string })?.calendar_id || "primary";
    const res = await fetch(`${GCAL_BASE}/freeBusy`, {
      method: "POST", headers: gcalHeaders(),
      body: JSON.stringify({ timeMin: fromISO, timeMax: toISO, items: [{ id: calendarId }] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`freeBusy ${res.status}`);
    const data = await res.json();
    return (data.calendars?.[calendarId]?.busy ?? []) as Busy[];
  } catch (e) {
    console.error("calendar busy failed, offering slots without it", e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * GET ?health=1: what the booking flow sees right now, for checking a problem an artist reports ("no open
 * times") without database or log access. Read-only, and it returns counts and time windows only: no names,
 * emails, orders or event titles.
 */
async function health() {
  const now = new Date();
  const problems: string[] = [];
  const calendar: Record<string, unknown> = { reachable: false };
  let busy: Busy[] = [];
  try {
    const { data: settings } = await db().from("crm_settings").select("value").eq("key", "gcal").maybeSingle();
    const calendarId: string = (settings?.value as { calendar_id?: string })?.calendar_id || "primary";
    calendar.which = calendarId === "primary" ? "primary" : "a named calendar";
    const res = await fetch(`${GCAL_BASE}/freeBusy`, {
      method: "POST", headers: gcalHeaders(),
      body: JSON.stringify({ timeMin: now.toISOString(), timeMax: new Date(now.getTime() + 22 * 86400_000).toISOString(), items: [{ id: calendarId }] }),
      signal: AbortSignal.timeout(8000),
    });
    calendar.status = res.status;
    if (res.ok) {
      const data = await res.json();
      busy = (data.calendars?.[calendarId]?.busy ?? []) as Busy[];
      calendar.reachable = !(data.calendars?.[calendarId]?.errors?.length);
    }
  } catch (e) { calendar.error = e instanceof Error ? e.message : String(e); }
  const len = (b: Busy) => new Date(b.end).getTime() - new Date(b.start).getTime();
  const longest = busy.reduce<Busy | null>((m, b) => (!m || len(b) > len(m) ? b : m), null);
  calendar.busyBlocks = busy.length;
  if (longest) calendar.longestBusy = { start: longest.start, end: longest.end, days: Math.round(len(longest) / 864e5 * 10) / 10 };
  const supabase = db();
  const { data: taken } = await supabase.from("onboarding_orders").select("session_at").not("session_at", "is", null).gte("session_at", now.toISOString());
  const takenBusy: Busy[] = (taken ?? []).map((r) => sessionBlock(r.session_at));
  const { data: posts } = await supabase.from("onboarding_orders").select("post_at").not("post_at", "is", null).in("status", ["pending_payment", "paid", "deposit_paid", "scheduled"]);
  const shoot = { open: sessionSlots(now, 21, [...busy, ...takenBusy]).length, openWithoutCalendar: sessionSlots(now, 21, takenBusy).length, windowDays: 21, bookedAhead: takenBusy.length };
  const release = { open: postSlots(now, 45, (posts ?? []).map((r) => r.post_at)).length, windowDays: 45 };
  if (!calendar.reachable) problems.push(`The Google Calendar can't be read (${calendar.status ?? calendar.error ?? "no answer"}), so shoot times are offered without checking it.`);
  if (shoot.open === 0 && shoot.openWithoutCalendar > 0 && longest) problems.push(`The calendar blocks every shoot time in the next ${shoot.windowDays} days: one busy block runs ${longest.start} to ${longest.end}. Set that event to Free, or shorten it.`);
  else if (shoot.open === 0) problems.push(`No shoot times in the next ${shoot.windowDays} days: every slot is taken by a booking.`);
  if (release.open === 0) problems.push("No release times in the next 45 days.");
  return { ok: problems.length === 0, function: "onboarding", version: FUNCTION_VERSION, at: now.toISOString(), problems, shoot, release, calendar };
}

/** Bump with every change so a GET on the function shows which build is live (Lovable only redeploys functions it notices changed). */
const FUNCTION_VERSION = "2026-12-07.1";
const ACTIONS = ["tiers", "agreement", "track", "invite-check", "create", "update", "ig-lookup", "upload-url", "upload-done", "availability", "checkout", "balance-link", "addons-checkout", "confirm", "status"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method === "GET") {
    if (new URL(req.url).searchParams.get("health") === "1") {
      try { return json(await health()); } catch (e) { return json({ ok: false, version: FUNCTION_VERSION, problems: [`Health check failed: ${e instanceof Error ? e.message : e}`] }, 500); }
    }
    return json({ ok: true, function: "onboarding", version: FUNCTION_VERSION, actions: ACTIONS });
  }
  let body: Record<string, unknown> = {};
  try { body = (await req.json()) ?? {}; } catch { return bad("Invalid JSON"); }
  const action = str(body.action, 40);
  const supabase = db();

  try {
    if (action === "tiers") return json({ tiers: TIERS });
    if (action === "agreement") return json({ version: AGREEMENT_VERSION, text: AGREEMENT_TEXT });

    // Funnel: one row per step view, keyed by an anonymous per-device id. Steps 1 to 5.
    if (action === "track") {
      const visitor = str(body.visitor, 64); const step = Number(body.step);
      if (!visitor || !(step >= 1 && step <= 6)) return bad("visitor and step");
      await supabase.from("funnel_events").insert({ visitor, step, tier: str(body.tier, 20) || null, invite: body.invite === true, order_id: typeof body.orderId === "string" && /^[0-9a-f-]{36}$/i.test(body.orderId) ? body.orderId : null });
      return json({ ok: true });
    }

    if (action === "invite-check") {
      const r = await checkInvite(inviteCode(body.invite));
      return r.ok ? json({ ok: true, tier: r.invite.tier, label: r.invite.label }) : json({ ok: false, reason: r.reason });
    }

    if (action === "create") {
      const tier = getTier(str(body.tier, 20));
      if (!tier) return bad("Pick a tier");
      let invite: string | null = null;
      if (tier.inviteOnly) {
        const r = await checkInvite(inviteCode(body.invite));
        if (!r.ok) return bad(r.reason, 403);
        if (r.invite.tier !== tier.id) return bad("That invite is for a different plan", 403);
        invite = r.invite.code;
      }
      const details = cleanDetails(body);
      if (tier.distribution) details.wants_distribution = true;
      if (!details.artist_name) return bad("Artist name is required");
      // Legal name is only collected on the distribution path (it is on the contract). Paid plans take the cardholder name from Stripe.
      if (!details.legal_name) details.legal_name = details.artist_name;
      const mail = email(body.email);
      if (!mail) return bad("A valid email is required");
      let stamp: Record<string, unknown> = {};
      if (details.wants_distribution) {
        if (details.self_produced) {
          details.producer_name = details.legal_name; details.producer_stage_name = details.artist_name;
          details.producer_pro = details.pro_affiliation; details.producer_ipi = details.ipi_number; details.producer_email = mail;
        }
        if (details.legal_name === details.artist_name && !String(body.legal_name ?? "").trim()) return bad("Your legal name is required for the release agreement");
        const problem = distributionProblems(details);
        if (problem) return bad(problem);
        stamp = await signatureStamp(req);
      }
      // One email, one order: a second submission resumes the open order instead of making a duplicate row.
      const { data: open } = await supabase.from("onboarding_orders").select("id, client_token, catalogue_no, tier")
        .eq("email", mail).in("status", ["draft", "pending_payment"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
      const q = quote(tier.id, Number(body.adBudgetCents ?? 0), (str(body.plan, 10) as PaymentPlan) || "full");
      const fields = {
        ...details, ...stamp, email: mail, tier: tier.id, ad_budget_cents: q.adBudgetCents, total_cents: q.totalCents,
        payment_plan: q.plan, due_now_cents: q.dueNowCents, status: "draft", invite_code: invite, updated_at: new Date().toISOString(),
        last_step: 2, step_at: new Date().toISOString(), visitor: str(body.visitor, 64) || null,
      };
      if (open) {
        const { error } = await supabase.from("onboarding_orders").update(fields).eq("id", open.id);
        if (error) throw error;
        return json({ orderId: open.id, token: open.client_token, catalogueNo: open.catalogue_no, quote: q, resumed: true });
      }
      const { count } = await supabase.from("onboarding_orders").select("id", { count: "exact", head: true });
      const { data, error } = await supabase.from("onboarding_orders").insert({ ...fields, catalogue_no: catalogueNo((count ?? 0) + 1) }).select("id, client_token, catalogue_no").single();
      if (error) throw error;
      return json({ orderId: data.id, token: data.client_token, catalogueNo: data.catalogue_no, quote: q });
    }

    const order = await loadOrder(str(body.orderId, 40), str(body.token, 40));

    // Add-ons: one Stripe checkout for everything picked on /start/addons. Prices come from the
    // catalog, never from the browser. A booking is optional; with one, name and email come from it.
    if (action === "addons-checkout") {
      const key = Deno.env.get("STRIPE_SECRET_KEY");
      if (!key) return json({ error: "Payments are not switched on yet (STRIPE_SECRET_KEY missing)", configured: false }, 503);
      const cart = priceCart(body.items);
      if ("error" in cart) return bad(cart.error);
      const name = order?.artist_name ?? str(body.name, 120);
      const mail = order?.email ?? email(body.email);
      if (!name) return bad("Your artist name is needed");
      if (!mail) return bad("An email we can reach you at is needed");
      const site = (Deno.env.get("SITE_URL") ?? "https://propmyganda.com").replace(/\/$/, "");
      const { data: row, error } = await supabase.from("addon_orders").insert({
        order_id: order?.id ?? null, artist_name: name, email: mail, items: cart.lines, total_cents: cart.totalCents, notes: str(body.notes, 1000) || null,
      }).select("id").single();
      if (error) throw error;
      const back = order ? `order=${order.id}&token=${order.client_token}&` : "";
      // The /start funnel's booked page takes the add-on checkout back to itself (/start/done).
      const toDone = !!order && body.returnTo === "done";
      const methods = ["card", ...(cart.totalCents >= 5_000 && cart.totalCents <= 3_000_000 ? ["affirm"] : [])];
      const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `addon:${row.id}` },
        body: formEncode({
          mode: "payment", customer_email: mail, client_reference_id: row.id, payment_method_types: methods,
          line_items: cart.lines.map((l) => ({ quantity: 1, price_data: { currency: "usd", unit_amount: l.priceCents, product_data: { name: `${l.name} — ${l.label}`, description: l.detail } } })),
          metadata: { kind: "addon", addon_order_id: row.id, order_id: order?.id ?? "" },
          payment_intent_data: { description: `${name} · PMG add-ons`, metadata: { kind: "addon", addon_order_id: row.id } },
          success_url: toDone ? `${site}/start/done?${back}addons=paid` : `${site}/start/addons?${back}paid=${row.id}`,
          cancel_url: toDone ? `${site}/start/done?${back.replace(/&$/, "")}` : `${site}/start/addons?${back}cancelled=1`,
        }),
      });
      const data = await res.json();
      if (!res.ok) return json({ error: data.error?.message ?? `Stripe ${res.status}` }, 502);
      await supabase.from("addon_orders").update({ stripe_session_id: data.id }).eq("id", row.id);
      return json({ url: data.url, totalCents: cart.totalCents });
    }

    if (action === "ig-lookup") {
      const handle = igHandle(body.handle);
      if (!handle) return bad("Enter an Instagram handle");
      return json(await igLookup(handle));
    }
    if (!order) return bad("Order not found", 404);

    if (action === "update") {
      const patch = cleanDetails((body.patch as Record<string, unknown>) ?? {});
      const p = (body.patch as Record<string, unknown>) ?? {};
      if (getTier(order.tier)?.distribution) patch.wants_distribution = true;
      if (patch.agreement_accepted && patch.signature) Object.assign(patch, await signatureStamp(req));
      if (p?.email) { const m = email(p.email); if (m) patch.email = m; }
      const step = Number(body.step);
      if (step >= 2 && step <= 5 && step > Number((order as unknown as { last_step?: number }).last_step ?? 0)) { patch.last_step = step; patch.step_at = new Date().toISOString(); }
      if ("post_at" in p) patch.post_at = p.post_at ? new Date(String(p.post_at)).toISOString() : null;
      if ("session_at" in p) patch.session_at = p.session_at ? new Date(String(p.session_at)).toISOString() : null;
      const newTier = p?.tier ? getTier(str(p.tier, 20)) : null;
      if (p?.tier && !newTier) return bad("Pick a tier");
      if (newTier) patch.tier = newTier.id;
      if (newTier || "plan" in p || "adBudgetCents" in p) {
        const q = quote(newTier?.id ?? order.tier, Number(p.adBudgetCents ?? order.ad_budget_cents), (str(p.plan, 10) as PaymentPlan) || order.payment_plan);
        Object.assign(patch, { ad_budget_cents: q.adBudgetCents, total_cents: q.totalCents, payment_plan: q.plan, due_now_cents: q.dueNowCents });
      }
      if (order.status !== "draft" && order.status !== "pending_payment") {
        // After payment the schedule can still move, and the booked page can add the artist's extra details.
        const AFTER_PAYMENT = new Set(["post_at", "session_at", "phone", "track_title", "tiktok_url", "youtube_url", "explicit", "notes", "updated_at"]);
        for (const k of Object.keys(patch)) if (!AFTER_PAYMENT.has(k)) delete patch[k];
      }
      patch.updated_at = new Date().toISOString();
      const { data, error } = await supabase.from("onboarding_orders").update(patch).eq("id", order.id).select().single();
      if (error) throw error;
      // A release date set on an order that's already held goes on the calendar now (fulfil() ran without one).
      if (data?.paid_at && data.post_at && "post_at" in p) {
        try {
          const late = await scheduleLatePost(supabase, data as OrderRow);
          if (Object.keys(late).length) await supabase.from("onboarding_orders").update(late).eq("id", order.id);
        } catch (e) { console.error("late post calendar", e); }
      }
      return json({ ok: true, order: data });
    }

    if (action === "upload-url") {
      const name = str(body.filename, 160).replace(/[^\w.\- ()]+/g, "_");
      if (!name) return bad("Filename required");
      const path = `orders/${order.id}/${Date.now()}-${name}`;
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
      if (error) throw error;
      return json({ path, signedUrl: data.signedUrl, token: data.token });
    }

    if (action === "upload-done") {
      const entry = { name: str(body.name, 160), path: str(body.path, 300), size: Number(body.size ?? 0), type: str(body.type, 80) };
      if (!entry.path.startsWith(`orders/${order.id}/`)) return bad("Bad path");
      const uploads = [...((order.uploads as unknown[]) ?? []), entry];
      const { error } = await supabase.from("onboarding_orders").update({ uploads, updated_at: new Date().toISOString() }).eq("id", order.id);
      if (error) throw error;
      return json({ ok: true, uploads });
    }

    if (action === "availability") {
      const kind = str(body.kind, 10) === "session" ? "session" : "post";
      const now = new Date();
      const days = kind === "session" ? 21 : 45;
      if (kind === "session") {
        const to = new Date(now.getTime() + (days + 1) * 86400_000);
        const busy = await calendarBusy(now.toISOString(), to.toISOString());
        const { data: taken } = await supabase.from("onboarding_orders").select("session_at").not("session_at", "is", null).neq("id", order.id).gte("session_at", now.toISOString());
        const takenBusy: Busy[] = (taken ?? []).map((r) => sessionBlock(r.session_at));
        return json({ kind, slots: sessionSlots(now, days, [...busy, ...takenBusy]) });
      }
      const { data: taken } = await supabase.from("onboarding_orders").select("post_at").not("post_at", "is", null).neq("id", order.id).in("status", ["pending_payment", "paid", "deposit_paid", "scheduled"]);
      return json({ kind, slots: postSlots(now, days, (taken ?? []).map((r) => r.post_at)) });
    }

    if (action === "checkout") {
      const key = Deno.env.get("STRIPE_SECRET_KEY");
      if (!key) return json({ error: "Payments are not switched on yet (STRIPE_SECRET_KEY missing)", configured: false }, 503);
      const site = Deno.env.get("SITE_URL") ?? "https://propmyganda.com";
      const q = quote(order.tier, order.ad_budget_cents, (str(body.plan, 10) as PaymentPlan) || order.payment_plan);
      if (q.dueNowCents <= 0) return bad("Nothing to pay on this plan — use confirm");
      await supabase.from("onboarding_orders").update({ payment_plan: q.plan, due_now_cents: q.dueNowCents, total_cents: q.totalCents, status: "pending_payment" }).eq("id", order.id);
      const label = q.plan === "deposit" ? `${q.tier.name} — 50% deposit, locks your date` : `${q.tier.name} tier`;
      const description = [`PMG ${q.tier.name} · ${order.catalogue_no}`, q.adBudgetCents ? `incl. ${formatUsd(q.adBudgetCents)} extra ad budget` : "", q.plan === "deposit" ? `Balance ${formatUsd(q.balanceCents)} charged to this card the day before the shoot, or paid by link or cash` : ""].filter(Boolean).join(" · ");
      // A deposit saves the card so the balance can be pulled the day before; Affirm cannot be saved, so it is full-pay only.
      const deposit = q.plan === "deposit";
      const methods = ["card", ...(!deposit && q.tier.financing && q.dueNowCents >= 5_000 && q.dueNowCents <= 3_000_000 ? ["affirm"] : [])];
      const params = {
        mode: "payment",
        customer_email: order.email,
        client_reference_id: order.id,
        payment_method_types: methods,
        line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: q.dueNowCents, product_data: { name: label, description } } }],
        metadata: { order_id: order.id, tier: order.tier, plan: q.plan, kind: deposit ? "deposit" : "full", catalogue_no: order.catalogue_no ?? "" },
        payment_intent_data: { description: `${order.artist_name} · ${label}`, metadata: { order_id: order.id, kind: deposit ? "deposit" : "full" }, ...(deposit ? { setup_future_usage: "off_session" } : {}) },
        ...(deposit ? { customer_creation: "always", custom_text: { submit: { message: `By paying the deposit you agree that PMG charges the remaining ${formatUsd(q.balanceCents)} to this card the day before your shoot, unless you pay it earlier by link or in cash.` } } } : {}),
        success_url: `${site}/start/done?order=${order.id}&token=${order.client_token}`,
        cancel_url: `${site}/start?resume=${order.id}&token=${order.client_token}`,
      };
      const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `order:${order.id}:${q.plan}:${q.dueNowCents}` },
        body: formEncode(params),
      });
      const session = await res.json();
      if (!res.ok) return json({ error: session.error?.message ?? "Stripe error" }, 502);
      await supabase.from("onboarding_orders").update({ stripe_session_id: session.id }).eq("id", order.id);
      return json({ url: session.url, dueNowCents: q.dueNowCents });
    }

    // Balance link: pay the remaining amount on a deposit order any time before the date.
    if (action === "balance-link") {
      const key = Deno.env.get("STRIPE_SECRET_KEY");
      if (!key) return json({ error: "Payments are not switched on yet (STRIPE_SECRET_KEY missing)", configured: false }, 503);
      const site = Deno.env.get("SITE_URL") ?? "https://propmyganda.com";
      const o = order as unknown as { balance_paid_at?: string | null };
      const cents = order.total_cents - order.due_now_cents;
      if (order.payment_plan !== "deposit" || !order.paid_at) return bad("No balance on this order");
      if (o.balance_paid_at || cents <= 0) return json({ paid: true });
      const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `balance-link:${order.id}:${cents}:${new Date().toISOString().slice(0, 13)}` },
        body: formEncode({
          mode: "payment", customer_email: order.email, client_reference_id: order.id, payment_method_types: ["card"],
          line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: cents, product_data: { name: `PMG ${getTier(order.tier)?.name ?? order.tier} — balance`, description: `${order.catalogue_no} · remaining after your deposit` } } }],
          metadata: { order_id: order.id, kind: "balance" }, payment_intent_data: { description: `${order.artist_name} · balance`, metadata: { order_id: order.id, kind: "balance" } },
          success_url: `${site}/start/done?order=${order.id}&token=${order.client_token}&balance=paid`, cancel_url: `${site}/start/done?order=${order.id}&token=${order.client_token}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) return json({ error: data.error?.message ?? `Stripe ${res.status}` }, 502);
      return json({ url: data.url, cents });
    }

    if (action === "confirm") {
      const q = quote(order.tier, order.ad_budget_cents, "full");
      if (q.dueNowCents > 0) return bad("This plan needs payment — use checkout");
      if (order.paid_at) return json({ ok: true, already: true });
      if (order.wants_distribution && (!order.agreement_accepted || !order.signature)) return bad("The release agreement must be accepted and signed");
      if (order.invite_code) {
        const r = await checkInvite(order.invite_code);
        if (!r.ok) return bad(r.reason, 403);
        await supabase.from("onboarding_invites").update({ used_count: r.invite.used_count + 1 }).eq("code", order.invite_code);
      }
      const paidAt = new Date().toISOString();
      await supabase.from("onboarding_orders").update({ status: "paid", paid_at: paidAt, payment_plan: "full", due_now_cents: 0, total_cents: 0, last_step: 6, step_at: paidAt }).eq("id", order.id);
      const { patch, errors } = await fulfil(supabase, { ...(order as OrderRow), status: "paid" }, "paid");
      await supabase.from("onboarding_orders").update(patch).eq("id", order.id);
      return json({ ok: true, errors });
    }

    if (action === "status") {
      const { client_token: _t, ...safe } = order;
      return json({ order: safe, tier: getTier(order.tier) });
    }

    return bad("Unknown action");
  } catch (e) {
    console.error(action, e);
    const message = errMsg(e);
    // The two setup failures people actually hit, said plainly.
    const hint = /relation .* does not exist/.test(message)
      ? " — the onboarding migration has not been applied to the database yet (supabase/migrations/20261018_014 and 20261104_015)."
      : /violates check constraint "onboarding_orders_tier_check"/.test(message)
        ? " — migration 20261104_015 (DSP and Invited tiers) has not been applied yet."
        : /onboarding_invites/.test(message) ? " — migration 20261104_015 has not been applied yet." : "";
    return json({ error: message + hint }, 500);
  }
});

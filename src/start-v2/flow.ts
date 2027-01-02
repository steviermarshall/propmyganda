// The booking flow (Claim, Sign, Pick your shoot, Pick a plan, You're booked), ported from the pmg-dumbo-invite
// prototype onto PMG's real onboarding function (./api.ts). Mounted by src/pages/Start.tsx; styles in ./start.css
// are scoped under .pmg-start so nothing leaks into the rest of the site.
import { applyTheme, type ThemeId } from "./theme";
import { AGREEMENT_TEXT, STANDARD_SPLITS } from "@/lib/agreement";
import { AD_PICKS, CONTACT_URL, OFFER, PREP_URL, PRO_OPTIONS, STUDIO, TIERS, monthly, usd, type Plan, type TierId } from "./data";
import * as api from "./api";
import { ADDONS, ADDON_CATEGORIES, fromLabel, type AddOn } from "@/lib/addons";

type View = "plans" | "claim" | "sign" | "shoot" | "booked" | "shop" | "dead";
type PayPlan = "deposit" | "full";
type Mark = "red" | "chrome";
interface Who { artist_name: string; email: string; instagram: string }
interface Sign {
  legal_name: string; pro: string; ipi: string; distro_email: string; self_produced: boolean;
  producer_name: string; producer_stage_name: string; producer_pro: string; producer_ipi: string; producer_email: string;
  alt_splits: boolean; splits: { pmg: number; artist: number; producer: number }; agreed: boolean; signature: string;
}
interface More { phone: string; tiktok: string; youtube: string; track_title: string; explicit: boolean; notes: string; saved: boolean }
interface State {
  code: string; plan: Plan; mark: Mark;
  draft: { orderId: string; catalogueNo: string } | null;
  who: Who; sign: Sign; signed: boolean;
  shoot: string | null; held: boolean;
  release: string | null; releaseByEmail: boolean;
  uploads: { name: string; size: number }[]; prepRead: boolean; more: More;
  cart: Record<string, string>; paid: { id: string; size: string }[];
  tier: TierId; adBudget: number; payPlan: PayPlan; paidCents: number;
  /** The plan the invite opens on PMG's side (comp, test or dsp); paid links use tier. */
  inviteTier: string;
}

export interface FlowOptions {
  /** An invite check already made (by the intro), so the flow doesn't ask again. */
  checked?: Awaited<ReturnType<typeof api.inviteCheck>>;
  /** /start/done: the booked page for an order, after Stripe or a free hold. */
  done?: { orderId?: string; token?: string; addonsPaid?: boolean };
  /** /start/addons: the whole add-on catalog on its own, with or without a booking (?order&token), and Stripe's return (?paid, ?cancelled). */
  shop?: { orderId?: string; token?: string; paid?: boolean; cancelled?: boolean };
  /** /start?resume=ORDER&token=: a saved order (the recovery emails, a cancelled Stripe checkout), back at its shoot step. */
  resume?: { orderId: string; token: string };
}

/** Runs the flow inside app (a child of the .pmg-start host); returns a function that tears it down. */
export function mountFlow(host: HTMLElement, app: HTMLElement, opts: FlowOptions = {}): () => void {
const ac = new AbortController();
const params = new URLSearchParams(location.search);
const code = (params.get("invite") ?? "").trim().toUpperCase();
const mark: Mark = "chrome";
// Mercury with the chrome mark: Asad's and the client's pick (2026-11-30).
const theme: ThemeId = "mercury";
applyTheme(theme);
/** The settled map from the intro, in this look and colour. */
const stillSrc = () => `/start-v2/still-${theme}-${mark}.webp`;
let KEY = `pmg-invite:${code || "PAID"}`;

// Hub look: one Dumbo behind the whole funnel, seen from a different camera station at each step.
const STATION: Record<Plan, Partial<Record<View, string>>> = {
  comp: { claim: "studio", shoot: "orbit", booked: "street" },
  dsp: { claim: "bridges", sign: "river", shoot: "orbit", booked: "street" },
  paid: { plans: "towers", claim: "studio", shoot: "orbit", booked: "street" },
};
const sceneEl = document.createElement("div");
sceneEl.className = "scene"; sceneEl.setAttribute("aria-hidden", "true");
function setScene(name: string) {
  if ((theme as string) !== "hub" || sceneEl.dataset.station === name) return;
  sceneEl.dataset.station = name;
  const img = new Image(); img.alt = ""; img.decoding = "async"; img.src = `scene-${name}-${mark}.webp`;
  sceneEl.appendChild(img);
  // Keep the last view under the new one until it has flown in.
  const old = [...sceneEl.querySelectorAll("img")].slice(0, -1);
  setTimeout(() => old.forEach((o) => o.remove()), 1300);
}

const blank = (plan: Plan): State => ({
  code, plan, mark, draft: null,
  who: { artist_name: "", email: "", instagram: "" },
  sign: { legal_name: "", pro: "", ipi: "", distro_email: "", self_produced: false, producer_name: "", producer_stage_name: "", producer_pro: "", producer_ipi: "", producer_email: "", alt_splits: false, splits: { ...STANDARD_SPLITS.master }, agreed: false, signature: "" },
  signed: false, shoot: null, held: false, release: null, releaseByEmail: false,
  uploads: [], prepRead: false, more: { phone: "", tiktok: "", youtube: "", track_title: "", explicit: false, notes: "", saved: false },
  cart: {}, paid: [], inviteTier: "comp",
  tier: ((p) => (TIERS.some((t) => t.id === p) ? p : "mid"))(params.get("tier")) as TierId, adBudget: 0, payPlan: "deposit", paidCents: 0,
});
function load(plan: Plan): State {
  if (params.has("reset")) { try { localStorage.removeItem(KEY); } catch { /* storage off */ } }
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (s && s.plan === plan) return { ...blank(plan), ...s, mark }; } catch { /* storage off */ }
  return blank(plan);
}
let S: State;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* storage off */ } };
/** A server error under the form or step, in the same place as the field errors. */
function formError(root: Element, message: string) {
  root.querySelector(".form-err")?.remove();
  const p = document.createElement("p"); p.className = "fe form-err"; p.setAttribute("role", "alert"); p.textContent = message;
  root.appendChild(p);
}
/** Once held, the booked page lives at /start/done?order&token, so a reload or the email link lands back on it. */
function toOrderKey() {
  const s = api.sessionFor(); if (!s) return;
  KEY = `pmg-order:${s.orderId}`;
  history.replaceState({ view: "booked" }, "", `/start/done?order=${s.orderId}&token=${s.token}`);
}

// ── Helpers ──────────────────────────────────────────────────────────────
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const NY = "America/New_York";
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: NY, weekday: "short", month: "short", day: "numeric" });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: NY, hour: "numeric", minute: "2-digit" }).replace(":00", "");
const fmtWhen = (iso: string) => `${fmtDay(iso)} · ${fmtTime(iso)}`;
const fmtShort = (iso: string) => `${new Date(iso).toLocaleDateString("en-US", { timeZone: NY, month: "short", day: "numeric" })} · ${fmtTime(iso)}`;
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: NY });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const steps = (): View[] => (S.plan === "dsp" ? ["claim", "sign", "shoot"] : S.plan === "paid" ? ["plans", "claim", "shoot"] : ["claim", "shoot"]);
const stepName = (v: View) => ({ plans: "Pick a plan", claim: S.plan === "paid" ? "Your details" : "Claim", sign: "Sign", shoot: S.plan === "paid" ? "Shoot and pay" : "Pick your shoot" } as Record<string, string>)[v] ?? "";
/** What the paid order comes to, and what's due now on the chosen payment plan. */
const tierOf = () => TIERS.find((t) => t.id === S.tier)!;
const totalCents = () => tierOf().cents + (tierOf().adBudget ? S.adBudget : 0);
const dueNow = () => (S.payPlan === "deposit" ? Math.round(totalCents() / 2) : totalCents());

function go(view: View, push = true) {
  if (S.held && view !== "booked") view = "booked";
  if (view === "shoot" && !S.draft) view = S.plan === "dsp" && S.who.email ? "sign" : "claim";
  if (view === "sign" && (S.plan !== "dsp" || !S.who.email)) view = "claim";
  if (view === "plans" && S.plan !== "paid") view = "claim";
  const url = new URL(location.href); url.searchParams.set("step", view); url.searchParams.delete("reset");
  if (push) history.pushState({ view }, "", url); else history.replaceState({ view }, "", url);
  render(view);
  window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
}
addEventListener("popstate", () => { if (S) render(((history.state?.view as View) ?? "claim")); }, { signal: ac.signal });

function shell(view: View, body: string, cta = "") {
  const st = steps(); const i = st.indexOf(view);
  const progress = i >= 0 ? `<div class="progress" aria-label="Step ${i + 1} of ${st.length}, ${stepName(view)}">${st.map((_, k) => `<i class="${k < i ? "done" : k === i ? "on" : ""}"></i>`).join("")}</div><p class="label">Step ${i + 1} of ${st.length} · ${stepName(view)}</p>` : "";
  return `
    <header class="nav"><a class="word" href="https://propmyganda.com" aria-label="PMG home">PMG</a><span class="nav-r"><a class="home-link" href="https://propmyganda.com">Home</a>${view !== "booked" && view !== "shop" ? `<button type="button" class="addons-btn" id="open-addons">Add-ons <span class="n">${Object.keys(S.cart).length || ""}</span></button>` : ""}<a class="ask" href="${CONTACT_URL}">Questions?</a></span></header>
    <div class="grid ${view}">
      <aside class="map" aria-hidden="true"><img src="${stillSrc()}" alt="" decoding="async" /><span class="pin">81 Prospect St · DUMBO</span></aside>
      <main class="col">${progress}${body}</main>
    </div>
    ${cta}
    <p class="proto label">Propmyganda · 81 Prospect St, DUMBO · <a href="${CONTACT_URL}">Questions? Message PMG</a></p>`;
}

function field(id: string, label: string, value: string, opts: { hint?: string; type?: string; mode?: string; auto?: string; ph?: string; optional?: boolean } = {}) {
  return `<label class="f" for="${id}"><span class="fl">${esc(label)}${opts.optional ? ` <em>optional</em>` : ""}</span>${opts.hint ? `<span class="fh">${esc(opts.hint)}</span>` : ""}
    <input id="${id}" name="${id}" type="${opts.type ?? "text"}" ${opts.mode ? `inputmode="${opts.mode}"` : ""} ${opts.auto ? `autocomplete="${opts.auto}"` : ""} ${opts.ph ? `placeholder="${esc(opts.ph)}"` : ""} value="${esc(value)}" aria-describedby="${id}-err" />
    <span class="fe" id="${id}-err" role="alert"></span></label>`;
}
function select(id: string, label: string, value: string, hint = "") {
  return `<label class="f" for="${id}"><span class="fl">${esc(label)}</span>${hint ? `<span class="fh">${esc(hint)}</span>` : ""}
    <select id="${id}" name="${id}" aria-describedby="${id}-err"><option value="">Select</option>${PRO_OPTIONS.map((o) => `<option ${o === value ? "selected" : ""}>${o}</option>`).join("")}</select>
    <span class="fe" id="${id}-err" role="alert"></span></label>`;
}
function toggle(id: string, label: string, on: boolean, hint = "") {
  return `<label class="tg" for="${id}"><input id="${id}" name="${id}" type="checkbox" ${on ? "checked" : ""} /><span class="box" aria-hidden="true"></span><span><span class="fl2">${esc(label)}</span>${hint ? `<span class="fh">${esc(hint)}</span>` : ""}</span></label>`;
}
function showErrors(errs: Record<string, string>): boolean {
  app.querySelectorAll<HTMLElement>(".fe").forEach((e) => (e.textContent = ""));
  app.querySelectorAll("[aria-invalid]").forEach((e) => e.removeAttribute("aria-invalid"));
  const keys = Object.keys(errs);
  for (const k of keys) {
    const input = app.querySelector<HTMLElement>(`[name="${k}"]`); const out = document.getElementById(`${k}-err`);
    input?.setAttribute("aria-invalid", "true"); if (out) out.textContent = errs[k];
  }
  const first = keys[0] && app.querySelector<HTMLElement>(`[name="${keys[0]}"]`);
  if (first) { first.scrollIntoView({ block: "center" }); first.focus({ preventScroll: true }); }
  return keys.length === 0;
}
/** Binds every input under root to an object on S by name; blur re-checks that one field. */
function bindInputs<T extends object>(obj: T, check?: (k: string) => string | undefined) {
  app.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input[name], select[name]").forEach((el) => {
    const k = el.name as keyof T; if (!(k in obj)) return;
    el.addEventListener(el.type === "checkbox" ? "change" : "input", () => {
      (obj as Record<string, unknown>)[k as string] = el.type === "checkbox" ? (el as HTMLInputElement).checked : el.value; save();
      if (el.getAttribute("aria-invalid")) { el.removeAttribute("aria-invalid"); const o = document.getElementById(`${String(k)}-err`); if (o) o.textContent = ""; }
    });
    if (check) el.addEventListener("blur", () => { const m = check(String(k)); if (m && (el.value || el.type === "checkbox")) { el.setAttribute("aria-invalid", "true"); const o = document.getElementById(`${String(k)}-err`); if (o) o.textContent = m; } });
  });
}

// ── 1. Claim ─────────────────────────────────────────────────────────────
const igHandle = (v: string) => v.trim().replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, "").replace(/[/?#].*$/, "");
const whoRules: Record<keyof Who, (w: Who) => string | undefined> = {
  artist_name: (w) => (w.artist_name.trim() ? undefined : "Your artist name, as it goes live."),
  email: (w) => (EMAIL.test(w.email.trim()) ? undefined : "An email we can reach you at, like name@domain.com."),
  instagram: (w) => (/^@?[\w.]{2,30}$/.test(igHandle(w.instagram)) ? undefined : "Your Instagram handle, like @yourname. The collab post goes there."),
};
function claim() {
  const o = OFFER[S.plan];
  const m = STANDARD_SPLITS.master;
  const top = S.plan === "paid"
    ? `<h1 class="h">${esc(o.title)}</h1>
       <div class="chosen"><span><b>${esc(tierOf().name)}</b> · ${usd(totalCents())}${tierOf().adBudget && S.adBudget ? ` with ${usd(S.adBudget)} extra ad budget` : ""}</span><button type="button" class="link" id="change">Change</button></div>`
    : `<span class="pill">${S.plan === "dsp" ? "Invite only · split on streams" : "Invite only · nothing to pay"}</span>
       <h1 class="h">${esc(o.title)}</h1>
       <ul class="gets">${o.gets.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>
       ${S.plan === "dsp" ? `<div class="split" role="img" aria-label="Master split: you ${m.artist} percent, PMG ${m.pmg} percent, producer ${m.producer} percent"><span style="flex:${m.artist}">You ${m.artist}%</span><span style="flex:${m.pmg}">PMG ${m.pmg}%</span><span style="flex:${m.producer}">${m.producer}</span></div><p class="small">Master split on streams. Nothing to pay up front.</p>` : ""}`;
  app.innerHTML = shell("claim", `
    ${top}
    <form id="form" novalidate>
      ${field("artist_name", "Artist name", S.who.artist_name, { hint: "Exactly as it goes live.", auto: "nickname" })}
      ${field("email", "Email", S.who.email, { hint: "The one you check. Your date comes here.", type: "email", mode: "email", auto: "email" })}
      ${field("instagram", "Instagram", S.who.instagram, { hint: "The collab post goes here.", ph: "@yourname", auto: "off" })}
      <button class="go wide" type="submit">${esc(o.next)} <span aria-hidden="true">→</span></button>
      <p class="small">Next: ${S.plan === "dsp" ? "sign the release, then pick your shoot." : S.plan === "paid" ? "pick your shoot and pay. That's the last step." : "pick your shoot. That's the last step."}</p>
    </form>`);
  app.querySelector<HTMLInputElement>("#instagram")!.autocapitalize = "none";
  app.querySelector("#change")?.addEventListener("click", () => go("plans"));
  bindInputs(S.who, (k) => whoRules[k as keyof Who]?.(S.who));
  app.querySelector("#form")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    (Object.keys(whoRules) as (keyof Who)[]).forEach((k) => { const m = whoRules[k](S.who); if (m) errs[k] = m; });
    if (!showErrors(errs)) return;
    const btn = app.querySelector<HTMLButtonElement>("button[type=submit]")!; const label = btn.innerHTML; btn.disabled = true; btn.textContent = "Saving…";
    S.who.instagram = "@" + igHandle(S.who.instagram).replace(/^@/, "");
    // Invited and paid links make the order here; DSP Release makes it on Sign, with the agreement.
    const who = { artist_name: S.who.artist_name.trim(), email: S.who.email.trim(), instagram_handle: S.who.instagram };
    try {
      if (S.plan !== "dsp") {
        if (!S.draft) S.draft = await api.createDraft({ tier: S.plan === "paid" ? S.tier : S.inviteTier, adBudgetCents: S.plan === "paid" ? S.adBudget : 0, invite: code || undefined, ...who });
        else await api.saveMore(who);
      }
    } catch (err) { btn.disabled = false; btn.innerHTML = label; return void formError(app.querySelector("#form")!, (err as Error).message); }
    save(); api.track("claim_done", { code, plan: S.plan, tier: S.plan === "paid" ? S.tier : S.inviteTier });
    go(S.plan === "dsp" ? "sign" : "shoot");
  });
}

// ── 0. Pick a plan (paid link only) ─────────────────────────────────────
function plans() {
  const draw = () => {
    const t = tierOf();
    app.innerHTML = shell("plans", `
      <h1 class="h">Shot in DUMBO.</h1>
      <p class="lede">A session at the PMG studio, 81 Prospect Street, posted as a collab with ads behind it. Pick a plan. Half now holds your date.</p>
      <div class="tiers" role="radiogroup" aria-label="Plan">${TIERS.map((x) => `
        <button type="button" class="tier ${x.id === S.tier ? "on" : ""}" role="radio" aria-checked="${x.id === S.tier}" data-tier="${x.id}">
          <span class="tier-h"><b>${esc(x.name)}</b><span class="price">${usd(x.cents)}</span></span>
          <span class="tier-l">${esc(x.line)}</span>
          <ul>${x.includes.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>
          <small>Or about ${usd(monthly(x.cents))}/mo with Affirm</small>
        </button>`).join("")}</div>
      ${t.adBudget ? `<div class="adb"><p class="fl">Extra ad budget <em>optional</em></p><p class="fh">Every dollar goes to ad spend. You get the full report when it ends.</p>
        <div class="sizes chips" role="group" aria-label="Extra ad budget">${AD_PICKS.map((c) => `<button type="button" class="chip ${S.adBudget === c ? "on" : ""}" data-ad="${c}" aria-pressed="${S.adBudget === c}">${c ? `+ ${usd(c)}` : "None"}</button>`).join("")}</div></div>` : ""}
      <div class="row-btns desk-only"><button class="go" type="button" data-next>Continue with ${esc(t.name)} · ${usd(totalCents())} <span aria-hidden="true">→</span></button></div>
      <p class="small">Move the shoot free up to 7 days out. You keep your masters. Payments by Stripe.</p>`,
      `<div class="cta phone-only"><p>${esc(t.name)} · ${usd(totalCents())} · ${usd(Math.round(totalCents() / 2))} holds your date</p><div class="row-btns"><button class="go" type="button" data-next>Continue <span aria-hidden="true">→</span></button></div></div>`);
    app.querySelectorAll<HTMLButtonElement>("[data-tier]").forEach((b) => b.addEventListener("click", () => { S.tier = b.dataset.tier as TierId; if (!tierOf().adBudget) S.adBudget = 0; save(); draw(); document.querySelector<HTMLButtonElement>(`[data-tier="${S.tier}"]`)?.focus({ preventScroll: true }); }));
    app.querySelectorAll<HTMLButtonElement>("[data-ad]").forEach((b) => b.addEventListener("click", () => { S.adBudget = Number(b.dataset.ad); save(); draw(); document.querySelector<HTMLButtonElement>(`[data-ad="${S.adBudget}"]`)?.focus({ preventScroll: true }); }));
    app.querySelectorAll("[data-next]").forEach((b) => b.addEventListener("click", () => { api.track("plan_done", { tier: S.tier, adBudget: S.adBudget }); go("claim"); }));
  };
  draw();
}

// ── 1b. Sign (DSP Release only) ──────────────────────────────────────────
const signRules = (s: Sign): Record<string, string> => {
  const e: Record<string, string> = {};
  const ipi = (v: string) => /^(none|n\/a|no)$/i.test(v.trim()) || v.replace(/\D/g, "").length >= 9;
  if (!s.legal_name.trim()) e.legal_name = "Your full legal name goes on the agreement.";
  if (!s.pro) e.pro = "Pick your PRO, or None.";
  if (!ipi(s.ipi)) e.ipi = "9 to 11 digits, or type none.";
  if (!EMAIL.test(s.distro_email.trim())) e.distro_email = "The email on your DistroKid or UnitedMasters account.";
  if (!s.self_produced) {
    if (!s.producer_name.trim()) e.producer_name = "Producer's legal name, or tick self-produced.";
    if (!s.producer_stage_name.trim()) e.producer_stage_name = "Producer's stage name.";
    if (!s.producer_pro) e.producer_pro = "Producer's PRO, or None.";
    if (!ipi(s.producer_ipi)) e.producer_ipi = "9 to 11 digits, or none.";
    if (!EMAIL.test(s.producer_email.trim())) e.producer_email = "Producer's email, for their copy of the agreement.";
  }
  if (s.alt_splits && s.splits.pmg + s.splits.artist + s.splits.producer !== 100) e.split_pmg = "The three splits must add up to 100.";
  if (!s.agreed) e.agreed = "Tick the box once you've read the agreement.";
  if (!s.signature.trim()) e.signature = "Type your full legal name to sign.";
  else if (s.signature.trim().toLowerCase() !== s.legal_name.trim().toLowerCase()) e.signature = "Must match your legal name exactly.";
  return e;
};
function sign() {
  const s = S.sign; const m = STANDARD_SPLITS.master;
  app.innerHTML = shell("sign", `
    <h1 class="h">Sign the release.</h1>
    <p class="lede">Released under Propmyganda on every platform. Master split ${m.artist} you, ${m.pmg} PMG, ${m.producer} producer. You keep your masters. A signed copy is emailed to you.</p>
    <form id="form" novalidate>
      ${field("legal_name", "Legal name", s.legal_name, { hint: "Goes on the agreement.", auto: "name" })}
      <div class="two">${select("pro", "Your PRO", s.pro, "Performing rights organization.")}${field("ipi", "IPI number", s.ipi, { hint: "9 to 11 digits, or none.", mode: "numeric" })}</div>
      ${field("distro_email", "Distro email", s.distro_email, { hint: "The email on your DistroKid or UnitedMasters account.", type: "email", mode: "email" })}
      ${toggle("self_produced", "I produced this record myself", s.self_produced, "Producer credit and split stay with you.")}
      <div class="producer" ${s.self_produced ? "hidden" : ""}>
        <div class="two">${field("producer_name", "Producer legal name", s.producer_name)}${field("producer_stage_name", "Producer stage name", s.producer_stage_name)}</div>
        <div class="two">${select("producer_pro", "Producer PRO", s.producer_pro)}${field("producer_ipi", "Producer IPI", s.producer_ipi, { hint: "9 to 11 digits, or none.", mode: "numeric" })}</div>
        ${field("producer_email", "Producer email", s.producer_email, { hint: "They get a copy of the agreement.", type: "email", mode: "email" })}
      </div>
      <div class="splits">
        <p class="fl">Splits</p>
        <p>Master · PMG ${m.pmg}% / You ${m.artist}% / Producer ${m.producer}%</p>
        <p class="fh">Publishing · PMG ${STANDARD_SPLITS.publishing.pmg} / You ${STANDARD_SPLITS.publishing.artist} / Producer ${STANDARD_SPLITS.publishing.producer} (of 200)</p>
        ${toggle("alt_splits", "Ask for a different master split", s.alt_splits, "Everyone on the record must have agreed. This release only.")}
        <div class="three" ${s.alt_splits ? "" : "hidden"}>
          ${(["pmg", "artist", "producer"] as const).map((k) => `<label class="f" for="split_${k}"><span class="fl">${k === "pmg" ? "PMG" : k === "artist" ? "You" : "Producer"} %</span><input id="split_${k}" name="split_${k}" type="number" inputmode="numeric" min="0" max="100" value="${s.splits[k]}" aria-describedby="split_${k}-err" /><span class="fe" id="split_${k}-err" role="alert"></span></label>`).join("")}
        </div>
      </div>
      <div><p class="fl">PMG Streaming Release Agreement</p><pre class="agreement" tabindex="0">${esc(AGREEMENT_TEXT)}</pre></div>
      ${toggle("agreed", "I have read and agree to the PMG Streaming Release Agreement", s.agreed, "A binding electronic contract.")}
      <span class="fe" id="agreed-err" role="alert"></span>
      ${field("signature", "Signature", s.signature, { hint: "Type your full legal name.", auto: "off" })}
      <div class="row-btns"><button class="back" type="button" id="back">Back</button><button class="go" type="submit">Sign and pick your shoot <span aria-hidden="true">→</span></button></div>
    </form>`);
  bindInputs(S.sign, (k) => signRules(S.sign)[k]);
  app.querySelector("#self_produced")!.addEventListener("change", () => { app.querySelector<HTMLElement>(".producer")!.hidden = S.sign.self_produced; });
  app.querySelector("#alt_splits")!.addEventListener("change", () => { app.querySelector<HTMLElement>(".three")!.hidden = !S.sign.alt_splits; });
  (["pmg", "artist", "producer"] as const).forEach((k) => app.querySelector<HTMLInputElement>(`#split_${k}`)!.addEventListener("input", (e) => { S.sign.splits[k] = Number((e.target as HTMLInputElement).value || 0); save(); }));
  app.querySelector("#back")!.addEventListener("click", () => go("claim"));
  app.querySelector("#form")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!showErrors(signRules(S.sign))) return;
    const btn = app.querySelector<HTMLButtonElement>("button[type=submit]")!; const label = btn.innerHTML; btn.disabled = true; btn.textContent = "Signing…";
    const g = S.sign;
    try {
      if (!S.draft) S.draft = await api.createDraft({
        tier: S.inviteTier, invite: code, artist_name: S.who.artist_name.trim(), email: S.who.email.trim(), instagram_handle: S.who.instagram,
        legal_name: g.legal_name.trim(), pro_affiliation: g.pro, ipi_number: g.ipi.trim(), distro_email: g.distro_email.trim(), self_produced: g.self_produced,
        producer_name: g.producer_name.trim(), producer_stage_name: g.producer_stage_name.trim(), producer_pro: g.producer_pro, producer_ipi: g.producer_ipi.trim(), producer_email: g.producer_email.trim(),
        splits: g.alt_splits ? g.splits : null, agreement_accepted: g.agreed, signature: g.signature.trim(),
      });
    } catch (err) { btn.disabled = false; btn.innerHTML = label; return void formError(app.querySelector("#form")!, (err as Error).message); }
    S.signed = true; save(); api.track("sign_done", { code, plan: S.plan, tier: S.inviteTier });
    go("shoot");
  });
}

// ── 2. Pick your shoot (and the release picker on the booked page) ──────
/** A row of open days, then the times on the picked day. Taken times show struck out. */
function picker(name: string, slots: api.Slot[], value: string | null, show: string | null, allHours: string[]) {
  const days = new Map<string, api.Slot[]>();
  for (const s of slots) { const k = dayKey(s.start); days.set(k, [...(days.get(k) ?? []), s]); }
  const keys = [...days.keys()];
  if (!keys.length) return `<p class="note">No open times right now. Reply to your invite email and we'll find one.</p>`;
  const want = value ? dayKey(value) : show ? dayKey(show) : keys[0];
  const day = days.has(want) ? want : keys[0];
  const open = days.get(day) ?? [];
  let lastMonth = "";
  const dayBtns = keys.map((k) => {
    const first = days.get(k)![0].start; const d = new Date(first);
    const mon = d.toLocaleDateString("en-US", { timeZone: NY, month: "short" });
    const showMon = mon !== lastMonth; lastMonth = mon;
    return `<button type="button" class="day ${k === day ? "on" : ""}" data-day="${k}" aria-pressed="${k === day}" aria-label="${fmtDay(first)}, ${days.get(k)!.length} open">
      <small>${showMon ? mon : d.toLocaleDateString("en-US", { timeZone: NY, weekday: "short" })}</small><b>${d.toLocaleDateString("en-US", { timeZone: NY, day: "numeric" })}</b><small>${showMon ? d.toLocaleDateString("en-US", { timeZone: NY, weekday: "short" }) : ""}</small></button>`;
  }).join("");
  const times = allHours.map((h) => {
    const s = open.find((x) => fmtTime(x.start) === h);
    return s ? `<button type="button" class="time ${value === s.start ? "on" : ""}" data-slot="${s.start}" aria-pressed="${value === s.start}">${h}</button>`
             : `<button type="button" class="time" disabled aria-label="${h}, taken">${h}</button>`;
  }).join("");
  return `<div class="picker" data-picker="${name}">
    <p class="fl">Day</p><div class="days" role="group" aria-label="${name}: day">${dayBtns}</div>
    <p class="fl">Time on ${esc(fmtDay(open[0]?.start ?? new Date().toISOString()))} <span class="fh inline">New York time</span></p>
    <div class="times" role="group" aria-label="${name}: time">${times}</div></div>`;
}
function bindPicker(root: ParentNode, slots: api.Slot[], get: () => string | null, set: (v: string | null) => void, redraw: () => void) {
  root.querySelectorAll<HTMLButtonElement>(".day").forEach((b) => b.addEventListener("click", () => {
    const first = slots.find((s) => dayKey(s.start) === b.dataset.day); const cur = get();
    // Keep the same hour on the new day when it's open there; otherwise just show the day.
    const same = cur && slots.find((s) => dayKey(s.start) === b.dataset.day && fmtTime(s.start) === fmtTime(cur));
    set(same ? same.start : null); if (!same && first) dayOnly = first.start; redraw();
    const d = document.querySelector<HTMLButtonElement>(`.day[data-day="${b.dataset.day}"]`); d?.focus({ preventScroll: true }); d?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }));
  root.querySelectorAll<HTMLButtonElement>(".time[data-slot]").forEach((b) => b.addEventListener("click", () => { set(b.dataset.slot!); redraw(); const t = document.querySelector<HTMLButtonElement>(`.time[data-slot="${b.dataset.slot}"]`); t?.focus({ preventScroll: true }); t?.scrollIntoView({ block: "nearest" }); }));
}
let dayOnly: string | null = null; // the day shown when no time is picked on it yet
const SHOOT_HOURS = ["1 PM", "2 PM", "3 PM", "4 PM", "5 PM", "6 PM", "7 PM"];
const POST_HOURS = ["3 PM", "4 PM", "6 PM"];
let shootSlots: api.Slot[] | null = null;
let postSlots: api.Slot[] | null = null;

async function shoot() {
  shootSlots ??= await api.availability("session");
  const paid = S.plan === "paid";
  const draw = () => {
    const shown = S.shoot ?? dayOnly;
    const value = S.shoot;
    // On a phone the paid button drops the time (it's in the line above) so it stays on one line.
    const label = (short: boolean) => !value ? "Pick a time" : paid ? `Pay ${usd(dueNow())} · ${esc(short ? new Date(value).toLocaleDateString("en-US", { timeZone: NY, month: "short", day: "numeric" }) : fmtWhen(value))}` : `Hold ${esc(short ? fmtShort(value) : fmtWhen(value))}`;
    const half = Math.round(totalCents() / 2);
    const pay = paid ? `
      <div class="payplan" role="radiogroup" aria-label="How you pay">
        <button type="button" role="radio" class="size ${S.payPlan === "deposit" ? "on" : ""}" aria-checked="${S.payPlan === "deposit"}" data-pay="deposit"><b>Half now</b><span>${usd(half)}</span><small>${usd(totalCents() - half)} the day before the shoot, same card. Or by link, or cash.</small></button>
        <button type="button" role="radio" class="size ${S.payPlan === "full" ? "on" : ""}" aria-checked="${S.payPlan === "full"}" data-pay="full"><b>In full</b><span>${usd(totalCents())}</span><small>Nothing else owed. Or about ${usd(monthly(totalCents()))}/mo with Affirm.</small></button>
      </div>` : "";
    app.innerHTML = shell("shoot", `
      <h1 class="h">Pick your shoot.</h1>
      <p class="lede">30 minutes in the room at 81 Prospect Street. Monday to Friday, 1 to 8pm. Struck-out times are taken.</p>
      ${picker("Shoot", shootSlots!, value, shown, SHOOT_HOURS)}
      ${paid ? `<p class="fl">${esc(tierOf().name)} · ${usd(totalCents())}</p>${pay}` : ""}
      <p class="note">You pick your release date after this, or we place you by email.</p>
      <div class="row-btns desk-only"><button class="back" type="button" data-back>Back</button><button class="go" type="button" data-hold ${value ? "" : "disabled"}>${label(false)}</button></div>`,
      `<div class="cta phone-only"><p>${value ? `${esc(fmtWhen(value))}. ${paid ? "Paid means booked. " : "Free. "}Move it up to 7 days out.` : "Pick a day, then a time."}</p><div class="row-btns"><button class="back" type="button" data-back>Back</button><button class="go" type="button" data-hold ${value ? "" : "disabled"}>${label(true)}</button></div></div>`);
    bindPicker(app, shootSlots!, () => S.shoot, (v) => { S.shoot = v; save(); }, draw);
    app.querySelectorAll<HTMLButtonElement>("[data-pay]").forEach((b) => b.addEventListener("click", () => { S.payPlan = b.dataset.pay as PayPlan; save(); draw(); document.querySelector<HTMLButtonElement>(`[data-pay="${S.payPlan}"]`)?.focus({ preventScroll: true }); }));
    app.querySelectorAll("[data-back]").forEach((b) => b.addEventListener("click", () => go(S.plan === "dsp" ? "sign" : "claim")));
    const busy = (text: string) => app.querySelectorAll<HTMLButtonElement>("[data-hold]").forEach((x) => { x.disabled = true; x.textContent = text; });
    const fail = (err: unknown) => { draw(); formError(app.querySelector(".col")!, (err as Error).message || "That didn't go through. Try again."); };
    const hold = async () => {
      busy("Holding…");
      try { await api.hold(S.shoot!); } catch (err) { return fail(err); }
      S.held = true; toOrderKey(); save(); api.track("held", { code, plan: S.plan, at: S.shoot, paid: 0 });
      go("booked");
    };
    app.querySelectorAll<HTMLButtonElement>("[data-hold]").forEach((b) => b.addEventListener("click", async () => {
      if (!S.shoot) return;
      if (!paid) return void hold();
      // Paid: the shoot goes on the order, then Stripe. The date is held when the payment lands; Stripe brings them back to /start/done.
      api.track("checkout_open", { code, plan: S.plan, tier: S.tier });
      busy("Opening checkout…");
      const s = api.sessionFor(); if (s) { KEY = `pmg-order:${s.orderId}`; save(); }
      try { await api.payAndHold(S.shoot, S.payPlan, { tier: S.tier, adBudgetCents: tierOf().adBudget ? S.adBudget : 0 }); } catch (err) { fail(err); }
    }));
  };
  draw();
}

// ── 3. You're booked ────────────────────────────────────────────────────
function ics(): string {
  const s = new Date(S.shoot!); const e = new Date(s.getTime() + 30 * 60e3);
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//PMG//Invite//EN", "BEGIN:VEVENT", `UID:${S.draft?.orderId}@propmyganda.com`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(s)}`, `DTEND:${f(e)}`, "SUMMARY:PMG shoot", `LOCATION:${STUDIO.address}`, `DESCRIPTION:30 minutes in the room\\, ${STUDIO.floor}. ${STUDIO.transit}. Arrive ten minutes early.`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}
// ── Add-ons: PMG's full catalog, open from every step (the client, 2026-11-24 3:50 PM call) ──────
const LEAD = ["release", "clips", "cover"]; // made from the shoot, so they lead
const addOn = (id: string) => ADDONS.find((a) => a.id === id);
const cartLines = (): [string, number][] => Object.entries(S.cart).flatMap(([id, opt]) => { const a = addOn(id); const o = a?.options.find((x) => x.id === opt); return a && o ? [[`${a.name} · ${o.label}`, o.priceCents] as [string, number]] : []; });
const cartTotal = () => cartLines().reduce((t, [, c]) => t + c, 0);
function addOnCard(a: AddOn, idx = 0) {
  return `<article class="addon ${S.cart[a.id] ? "on" : ""}"><div class="addon-h">${idx ? `<span class="idx" aria-hidden="true">${String(idx).padStart(2, "0")}</span>` : ""}<h3>${esc(a.name)}</h3><span class="from">${a.quoteOnly ? "Quoted · " : ""}${esc(fromLabel(a))}</span></div><p>${esc(a.line)}</p>
    ${a.quoteOnly ? `<p class="fh">Built to the idea, so the team quotes it. ${a.options.map((o) => `${esc(o.label)} ${usd(o.priceCents)}`).join(" · ")}.</p><a class="ghost small-btn" href="${CONTACT_URL}">Ask for a quote <span aria-hidden="true">→</span></a>`
      : `<div class="sizes" role="group" aria-label="${esc(a.name)} size">${a.options.map((o) => `<button type="button" class="size ${S.cart[a.id] === o.id ? "on" : ""}" data-add="${a.id}" data-size="${o.id}" aria-pressed="${S.cart[a.id] === o.id}"><i class="mark" aria-hidden="true"></i><b>${esc(o.label)}</b><span>${usd(o.priceCents)}</span><small>${esc(o.detail)}</small></button>`).join("")}</div>`}
  </article>`;
}
/** The catalog: the three from the shoot, then every other group, each folded. */
function catalogHTML() {
  const paidIds = new Set(S.paid.map((p) => p.id));
  const lead = LEAD.map(addOn).filter((a): a is AddOn => !!a && !paidIds.has(a.id));
  return `
    ${lead.length ? `<p class="fl">From your shoot</p><div class="addons">${lead.map((a, i) => addOnCard(a, i + 1)).join("")}</div>` : ""}
    <p class="fl">Everything we make</p>
    <div class="cats">${ADDON_CATEGORIES.map((c) => {
      const list = ADDONS.filter((a) => a.category === c && !LEAD.includes(a.id) && !paidIds.has(a.id));
      if (!list.length) return "";
      const picked = list.filter((a) => S.cart[a.id]).length;
      return `<details class="cat" data-cat="${c}" ${openCats.has(c) ? "open" : ""}><summary><span>${c}</span><small>${list.length} · ${picked ? `${picked} picked` : esc(fromLabel(list.reduce((m, a) => (Math.min(...a.options.map((o) => o.priceCents)) < Math.min(...m.options.map((o) => o.priceCents)) ? a : m))))}</small></summary><div class="addons">${list.map((a) => addOnCard(a)).join("")}</div></details>`;
    }).join("")}</div>`;
}
const openCats = new Set<string>();
function bindCatalog(root: ParentNode, redraw: () => void) {
  root.querySelectorAll<HTMLButtonElement>("[data-add]").forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.add!, size = b.dataset.size!;
    if (S.cart[id] === size) delete S.cart[id]; else S.cart[id] = size;
    save(); api.track("addon_pick", { code, id, size: S.cart[id] ?? null, held: S.held }); redraw();
    document.querySelector<HTMLButtonElement>(`[data-add="${id}"][data-size="${size}"]`)?.focus({ preventScroll: true });
  }));
  root.querySelectorAll<HTMLDetailsElement>("details.cat").forEach((d) => d.addEventListener("toggle", () => { if (d.open) openCats.add(d.dataset.cat!); else openCats.delete(d.dataset.cat!); }));
}

/** Before the date is held, the add-ons open in a drawer from the nav: pick now, pay on the last step. */
const drawer = document.createElement("div");
drawer.className = "drawer"; drawer.hidden = true; drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-modal", "true"); drawer.setAttribute("aria-label", "Add-ons");
host.appendChild(drawer);
let drawerFrom: HTMLElement | null = null;
let drawerShut = 0;
let shownTotal = 0;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** The total in the drawer's foot counts up (or down) to the new sum instead of jumping. */
function countTo(el: HTMLElement, to: number) {
  const from = shownTotal; shownTotal = to;
  if (calm() || from === to) { el.textContent = usd(to); return; }
  const t0 = performance.now(), dur = 450;
  const tick = (now: number) => {
    if (!el.isConnected) return;
    const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    el.textContent = k < 1 ? usd(Math.round((from + (to - from) * e) / 100) * 100) : usd(to);
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
/** The foot: a short receipt of what's picked, the total, and the way back to the booking. */
function drawFoot() {
  const lines = cartLines(), n = lines.length;
  const foot = drawer.querySelector<HTMLElement>(".drawer-foot")!;
  foot.innerHTML = `${n ? `<ul class="receipt">${lines.slice(0, 3).map(([l, c]) => `<li><span>${esc(l)}</span><span>${usd(c)}</span></li>`).join("")}${n > 3 ? `<li class="more-n"><span>and ${n - 3} more</span></li>` : ""}</ul>` : ""}
    <div class="sum"><p>${n ? `${n} picked · paid after your date is held` : "Nothing picked yet"}</p>${n ? `<b class="total" data-total="${cartTotal()}">${usd(shownTotal)}</b>` : ""}</div>
    <button type="button" class="go" id="drawer-done">${n ? "Keep going" : "Back to your booking"}</button>`;
  const t = foot.querySelector<HTMLElement>(".total");
  if (t) countTo(t, cartTotal()); else shownTotal = 0;
  foot.querySelector("#drawer-done")!.addEventListener("click", closeDrawer);
}
/** A pick redraws only the list and the foot. The panel stays, so its entrance never replays and the list keeps its place. */
function drawList() {
  const list = drawer.querySelector<HTMLElement>(".drawer-list")!;
  const scroller = drawer.querySelector<HTMLElement>(".drawer-in")!;
  const top = scroller.scrollTop;
  list.innerHTML = catalogHTML();
  scroller.scrollTop = top;
  bindCatalog(list, drawList);
  drawFoot();
}
function drawDrawer() {
  shownTotal = cartTotal();
  drawer.innerHTML = `<div class="drawer-panel">
    <div class="drawer-in">
      <div class="drawer-h"><p class="label">PMG add-ons</p><button type="button" class="back" id="drawer-x">Close</button></div>
      <h2 class="h2">Add to your session.</h2>
      <p class="lede">Pick anything now. Your picks wait on the last step, and you pay for them after your date is held.</p>
      <div class="drawer-list"></div>
    </div>
    <div class="drawer-foot"></div>
  </div>`;
  drawer.querySelector("#drawer-x")!.addEventListener("click", closeDrawer);
  drawList();
}
function openDrawer(from: HTMLElement) {
  clearTimeout(drawerShut);
  drawerFrom = from; drawDrawer(); drawer.hidden = false; drawer.classList.remove("in");
  document.documentElement.classList.add("locked");
  void drawer.offsetWidth; // start the glide from off screen
  drawer.classList.add("in");
  drawer.querySelector<HTMLElement>("#drawer-x")!.focus({ preventScroll: true });
  api.track("addons_drawer", { code, step: history.state?.view });
}
function closeDrawer() {
  drawer.classList.remove("in");
  document.documentElement.classList.remove("locked");
  const n = Object.keys(S.cart).length; document.querySelectorAll(".addons-btn .n").forEach((e) => (e.textContent = n ? String(n) : ""));
  drawerFrom?.focus({ preventScroll: true });
  clearTimeout(drawerShut);
  drawerShut = window.setTimeout(() => { drawer.hidden = true; }, calm() ? 0 : 380);
}
drawer.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
// A click on the dimmed page beside the drawer closes it, as Close does.
drawer.addEventListener("click", (e) => { if (e.target === drawer) closeDrawer(); });
app.addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("#open-addons"); if (b) openDrawer(b); });

// ── 3. After the hold: the add-on stage (no confirmation page; the confirmation goes by email) ──
async function booked() {
  postSlots ??= await api.availability("post");
  let open: string | null = null; // which before-the-shoot item is open
  const draw = () => {
    const done = { upload: S.uploads.length > 0, release: !!S.release || S.releaseByEmail, prep: S.prepRead };
    const total = cartTotal();
    const count = Object.keys(S.cart).length;
    const item = (k: keyof typeof done, title: string, state: string, body: string, action: string) => `
      <li class="todo ${done[k] ? "done" : ""}">
        <button type="button" class="todo-h" data-open="${k}" aria-expanded="${open === k}"><span class="tick" aria-hidden="true"></span><span class="tt">${title}<small>${state}</small></span><span class="act">${open === k ? "Close" : action}</span></button>
        <div class="todo-b" ${open === k ? "" : "hidden"}>${body}</div>
      </li>`;
    const paidLine = S.paid.length ? `<p class="paid">Paid · ${S.paid.map((p) => { const a = addOn(p.id)!; return `${esc(a.name)} (${esc(a.options.find((o) => o.id === p.size)!.label)})`; }).join(", ")}. We'll be in touch on the same thread.</p>` : "";
    app.innerHTML = shell("booked", `
      <div class="booked-strip" role="status">
        <span class="tick on" aria-hidden="true"></span>
        <span class="bs-t"><b>Booked · <span class="when">${esc(fmtWhen(S.shoot!))}</span></b><small>Confirmation sent to ${esc(S.who.email)} · 81 Prospect St, ${STUDIO.floor}</small></span>
      </div>
      ${S.plan === "paid" ? `<p class="paid">${esc(tierOf().name)} · ${S.payPlan === "deposit" ? `${usd(S.paidCents)} paid. ${usd(totalCents() - S.paidCents)} is charged to the same card the day before the shoot, or bring cash.` : `${usd(S.paidCents)} paid in full.`}</p>` : S.plan === "dsp" ? `<p class="paid">Release agreement signed by ${esc(S.sign.legal_name)}. A copy is on its way to you${S.sign.self_produced ? "" : " and your producer"}.</p>` : ""}
      <p class="label">PMG add-ons · ${esc(S.draft?.catalogueNo ?? "")}</p>
      <h1 class="h">Add to your session.</h1>
      <p class="lede">Clips, covers, merch and the rest, each with its sizes and prices. Pick what you want and pay once. Nothing here changes your booking.</p>
      ${paidLine}
      ${catalogHTML()}

      <h2 class="h2">Before the shoot</h2>
      <div class="row-btns pair"><a class="ghost" id="cal" href="#" download="pmg-shoot.ics">Add to calendar</a><a class="ghost" href="${STUDIO.maps}" target="_blank" rel="noopener">Directions</a></div>
      <ul class="todos">
        ${item("upload", "Upload the final master", done.upload ? `${S.uploads.length} file${S.uploads.length > 1 ? "s" : ""} received` : "WAV, FLAC or MP3. Final, not the rough.", `
          <input type="file" id="files" multiple accept="audio/*,video/*,image/*,.zip" class="sr" />
          <label for="files" class="go small-btn">Choose files</label>
          <ul class="files">${S.uploads.map((u) => `<li><span>${esc(u.name)}</span><span>received</span></li>`).join("")}</ul><p class="fh" id="upmsg">Up to 2 GB each. Bring it on a drive on the day too.</p>`, "Upload")}
        ${item("release", "Pick your release date", S.release ? `${fmtWhen(S.release)} ET` : S.releaseByEmail ? "We'll place you by email" : "Posts go out at 3, 4 or 6pm New York.", `
          ${picker("Release", postSlots!.filter((s) => s.start > (S.shoot ?? "")), S.release, dayOnly, POST_HOURS)}
          <button type="button" class="link" id="byemail">Not sure yet. Place me by email.</button>`, "Pick")}
        ${item("prep", "Make the post land", done.prep ? "Read" : "The first five minutes decide the post.", `
          <p class="fh">Accounts public, collab requests on, 20 people told the date and time, on your phone from ten minutes before.</p>
          <a class="go small-btn" href="${PREP_URL}" target="_blank" rel="noopener" id="prep">Read the guide</a>`, "Read")}
      </ul>
      <details class="more"><summary>More about you <em>optional</em></summary>
        <form id="more" novalidate>
          <div class="two">${field("phone", "Phone", S.more.phone, { hint: "Shoot-day texts only.", type: "tel", mode: "tel", auto: "tel", optional: true })}${field("track_title", "Track title", S.more.track_title, { optional: true })}</div>
          <div class="two">${field("tiktok", "TikTok", S.more.tiktok, { ph: "@handle", optional: true })}${field("youtube", "YouTube", S.more.youtube, { ph: "@channel", optional: true })}</div>
          ${toggle("explicit", "This record is explicit", S.more.explicit, "A wrong answer gets the post throttled on TikTok.")}
          <label class="f" for="notes"><span class="fl">Notes <em>optional</em></span><textarea id="notes" name="notes" rows="3">${esc(S.more.notes)}</textarea></label>
          <button class="ghost" type="submit">${S.more.saved ? "Saved" : "Save"}</button>
        </form></details>
      <p class="small">Questions or a change of plan? Reply to the confirmation email. A person reads every thread.</p>`,
      count ? `<div class="cta"><p>${count} picked · ${usd(total)}</p><div class="row-btns"><button class="go" type="button" id="checkout">Checkout ${usd(total)}</button></div></div>` : "");

    app.querySelector<HTMLAnchorElement>("#cal")!.href = URL.createObjectURL(new Blob([ics()], { type: "text/calendar" }));
    app.querySelector("#cal")!.addEventListener("click", () => api.track("add_to_calendar", { code }));
    app.querySelectorAll<HTMLButtonElement>("[data-open]").forEach((b) => b.addEventListener("click", () => { const k = b.dataset.open!; open = open === k ? null : k; draw(); app.querySelector<HTMLButtonElement>(`[data-open="${k}"]`)?.focus(); }));
    const files = app.querySelector<HTMLInputElement>("#files");
    files?.addEventListener("change", async () => {
      const msg = app.querySelector("#upmsg")!;
      for (const f of Array.from(files.files ?? [])) {
        if (f.size > 2 * 1024 ** 3) { msg.textContent = `${f.name} is over 2 GB.`; continue; }
        try { await api.upload(f, (p) => (msg.textContent = `Uploading ${f.name} · ${p}%`)); }
        catch (err) { msg.textContent = `${f.name} didn't upload: ${(err as Error).message}`; return; }
        S.uploads.push({ name: f.name, size: f.size }); save(); api.track("todo_upload", { code });
      }
      draw();
    });
    const rel = app.querySelector<HTMLElement>('[data-picker="Release"]');
    if (rel) bindPicker(rel, postSlots!, () => S.release, (v) => { S.release = v; S.releaseByEmail = false; save(); if (v) { api.track("todo_release", { code }); void api.setRelease(v).catch(() => undefined); } }, draw);
    app.querySelector("#byemail")?.addEventListener("click", () => { S.release = null; S.releaseByEmail = true; open = null; save(); api.track("todo_release", { code, byEmail: true }); void api.setRelease(null).catch(() => undefined); draw(); });
    app.querySelector("#prep")?.addEventListener("click", () => { S.prepRead = true; save(); api.track("todo_prep", { code }); setTimeout(draw, 50); });
    const more = app.querySelector<HTMLFormElement>("#more")!;
    bindInputs(S.more);
    more.addEventListener("input", () => { S.more.saved = false; const b = more.querySelector("button")!; b.textContent = "Save"; });
    more.addEventListener("submit", async (e) => {
      e.preventDefault();
      const b = more.querySelector("button")!; b.disabled = true; b.textContent = "Saving…";
      const h = (v: string, site: string) => { const x = v.trim().replace(/^@/, ""); return !x ? null : /^https?:\/\//.test(x) ? x : `${site}@${x}`; };
      const m = S.more;
      try { await api.saveMore({ phone: m.phone.trim() || null, track_title: m.track_title.trim() || null, tiktok_url: h(m.tiktok, "https://www.tiktok.com/"), youtube_url: h(m.youtube, "https://www.youtube.com/"), explicit: m.explicit, notes: m.notes.trim() || null }); }
      catch (err) { b.disabled = false; b.textContent = "Save"; return void formError(more, (err as Error).message); }
      S.more.saved = true; save(); b.disabled = false; b.textContent = "Saved"; api.track("more_saved", { code });
    });
    bindCatalog(app, draw);
    app.querySelector("#checkout")?.addEventListener("click", async (e) => {
      const b = e.currentTarget as HTMLButtonElement; b.disabled = true; b.textContent = "Opening checkout…";
      api.track("addon_checkout", { code, total });
      try { await api.addonsCheckout(Object.entries(S.cart).map(([id, option]) => ({ id, option }))); }
      catch (err) { b.disabled = false; b.textContent = `Checkout ${usd(total)}`; formError(app.querySelector(".cta") ?? app, (err as Error).message); }
    });
  };
  draw();
}

// ── Add-ons on their own (/start/addons): the same catalog as the booked page, for an order or for anyone ──
function shop() {
  const d = opts.shop!;
  const needWho = !d.orderId;
  const draw = () => {
    const total = cartTotal(); const count = Object.keys(S.cart).length;
    const paidLine = S.paid.length ? `<p class="paid">Paid · ${S.paid.map((p) => { const a = addOn(p.id); const o = a?.options.find((x) => x.id === p.size); return a && o ? `${esc(a.name)} (${esc(o.label)})` : ""; }).filter(Boolean).join(", ")}. We'll be in touch by email.</p>` : "";
    app.innerHTML = shell("shop", `
      <p class="label">PMG add-ons</p>
      <h1 class="h">Everything we make.</h1>
      <p class="lede">Clips, covers, merch and the rest, each with its sizes and prices. Pick what you want and pay once.</p>
      ${d.cancelled ? `<p class="note">Checkout cancelled. Your picks are still here.</p>` : ""}
      ${paidLine}
      ${catalogHTML()}
      ${needWho && count ? `<form id="who" novalidate><p class="fl">Who it's for</p>
        ${field("artist_name", "Artist name", S.who.artist_name, { auto: "nickname" })}
        ${field("email", "Email", S.who.email, { hint: "Your receipt and the next steps come here.", type: "email", mode: "email", auto: "email" })}</form>` : ""}`,
      count ? `<div class="cta"><p>${count} picked · ${usd(total)}</p><div class="row-btns"><button class="go" type="button" id="checkout">Checkout ${usd(total)}</button></div></div>` : "");
    bindCatalog(app, draw);
    if (needWho && count) bindInputs(S.who, (k) => whoRules[k as keyof Who]?.(S.who));
    app.querySelector("#checkout")?.addEventListener("click", async (e) => {
      if (needWho) {
        const errs: Record<string, string> = {};
        (["artist_name", "email"] as const).forEach((k) => { const m = whoRules[k](S.who); if (m) errs[k] = m; });
        if (!showErrors(errs)) return;
      }
      const b = e.currentTarget as HTMLButtonElement; b.disabled = true; b.textContent = "Opening checkout…";
      save(); api.track("addon_checkout", { total, shop: true });
      try { await api.shopCheckout({ orderId: d.orderId, token: d.token, name: S.who.artist_name.trim() || undefined, email: S.who.email.trim() || undefined, items: Object.entries(S.cart).map(([id, option]) => ({ id, option })) }); }
      catch (err) { b.disabled = false; b.textContent = `Checkout ${usd(total)}`; formError(app.querySelector(".cta") ?? app, (err as Error).message); }
    });
  };
  draw();
}

// ── Dead link ───────────────────────────────────────────────────────────
function dead(reason: api.DeadReason) {
  const t = { used: "This link's been used.", expired: "This link has expired.", invalid: "This link doesn't work." }[reason];
  const p = {
    used: "Invite links work once. If you already booked with it, your date is in the \"you're in\" email.",
    expired: "Invite links run for a set time and this one has run out.",
    invalid: "The invite code in this link isn't one we know. Check you have the whole link.",
  }[reason];
  document.title = "Invite link · PMG";
  setScene("high");
  app.innerHTML = `
    <header class="nav"><a class="word" href="https://propmyganda.com" aria-label="PMG home">PMG</a><span class="nav-r"><a class="home-link" href="https://propmyganda.com">Home</a></span></header>
    <div class="grid dead"><aside class="map" aria-hidden="true"><img src="${stillSrc()}" alt="" /></aside>
    <main class="col"><p class="label">Propmyganda · Invite</p><h1 class="h">${t}</h1><div class="rule"></div>
      <p class="lede">${p}</p><p class="lede">If you didn't book, PMG can send you a new link. A person reads every message.</p>
      <div class="row-btns"><a class="go" href="${CONTACT_URL}">Message PMG <span aria-hidden="true">→</span></a></div></main></div>`;
  api.track("dead_link", { code, reason });
}

// ── Boot ────────────────────────────────────────────────────────────────
let enterTimer = 0;
function render(view: View) {
  // The entrance plays once per step, not on every redraw inside a step (picking a time, ticking a box).
  app.dataset.enter = "1"; clearTimeout(enterTimer); enterTimer = window.setTimeout(() => delete app.dataset.enter, 700);
  document.title = view === "shop" ? "Add-ons · PMG" : view === "booked" ? "Add-ons · PMG" : view === "sign" ? "Sign the release · PMG" : view === "shoot" ? "Pick your shoot · PMG" : view === "plans" ? "Pick a plan · PMG" : S.plan === "paid" ? "Your details · PMG" : "Claim your session · PMG";
  api.track(`${view}_view`, { code, plan: S.plan, tier: S.plan === "paid" ? S.tier : S.inviteTier });
  setScene(STATION[S.plan][view] ?? "high");
  if (view === "plans") plans();
  else if (view === "claim") claim();
  else if (view === "sign") sign();
  else if (view === "shoot") void shoot();
  else if (view === "booked") void booked();
  else if (view === "shop") shop();
}
/** /start/done: the booked page for an order (back from Stripe, a reload, or the "you're in" email). */
async function bootDone() {
  const d = opts.done!;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const note = (h: string, p: string) => { app.innerHTML = `<header class="nav"><a class="word" href="/" aria-label="PMG home">PMG</a><span class="nav-r"><a class="home-link" href="/">Home</a></span></header>
    <div class="grid dead"><aside class="map" aria-hidden="true"><img src="${stillSrc()}" alt="" /></aside><main class="col"><p class="label">Propmyganda · Booking</p><h1 class="h">${h}</h1><div class="rule"></div><p class="lede">${p}</p></main></div>`; };
  note("Confirming your booking.", "One moment while the payment lands.");
  let order = await api.loadOrder(d.orderId, d.token);
  // Stripe's webhook can land a few seconds after the redirect.
  for (let i = 0; order && !order.paid_at && i < 8 && !ac.signal.aborted; i++) { await wait(2000); order = await api.loadOrder(); }
  if (ac.signal.aborted) return;
  if (!order) return note("We couldn't find that booking.", "Open the link in your confirmation email, or message PMG from the contact page. A person reads every message.");
  if (!order.paid_at) return note("Your payment is still on its way.", "Refresh this page in a minute. The confirmation email comes as soon as it lands.");
  const plan: Plan = order.tier === "dsp" ? "dsp" : order.tier === "comp" || order.tier === "test" ? "comp" : "paid";
  KEY = `pmg-order:${order.id}`;
  S = load(plan);
  Object.assign(S, {
    draft: { orderId: order.id, catalogueNo: order.catalogue_no ?? "" }, held: true, shoot: order.session_at, release: order.post_at ?? S.release,
    who: { artist_name: order.artist_name, email: order.email, instagram: order.instagram_handle ? `@${order.instagram_handle}` : "" },
    uploads: (order.uploads ?? []).map((u) => ({ name: u.name, size: u.size })),
    payPlan: order.payment_plan, paidCents: order.payment_plan === "deposit" ? order.due_now_cents : order.total_cents,
    ...(plan === "paid" ? { tier: order.tier } : { inviteTier: order.tier }),
  });
  if (plan === "dsp") S.sign.legal_name = order.legal_name;
  // Back from the add-on checkout: what was in the cart is paid.
  if (d.addonsPaid && Object.keys(S.cart).length) { S.paid.push(...Object.entries(S.cart).map(([id, size]) => ({ id, size }))); S.cart = {}; }
  save();
  if (!S.shoot) return note("You're in.", "Your date is on its way by email.");
  go("booked", false);
}
/** Back to a saved order's shoot step, on any device: the order comes from the server, not this browser. */
async function bootResume() {
  const r = opts.resume!;
  const order = await api.loadOrder(r.orderId, r.token);
  if (!order) return dead("invalid");
  if (order.paid_at) { opts.done = { orderId: r.orderId, token: r.token }; return bootDone(); }
  const plan: Plan = order.tier === "dsp" ? "dsp" : order.tier === "comp" || order.tier === "test" ? "comp" : "paid";
  KEY = `pmg-order:${order.id}`;
  S = load(plan);
  Object.assign(S, {
    draft: { orderId: order.id, catalogueNo: order.catalogue_no ?? "" }, signed: plan === "dsp" ? !!order.signature : S.signed,
    who: { artist_name: order.artist_name, email: order.email, instagram: order.instagram_handle ? `@${order.instagram_handle}` : "" },
    ...(plan === "paid" ? { tier: order.tier, adBudget: order.ad_budget_cents } : { inviteTier: order.tier }),
  });
  save();
  go("shoot", false);
}

(async () => {
  if (opts.shop) {
    KEY = "pmg-shop"; S = load("paid");
    // Back from Stripe: what was in the cart is paid.
    if (opts.shop.paid && Object.keys(S.cart).length) { S.paid.push(...Object.entries(S.cart).map(([id, size]) => ({ id, size }))); S.cart = {}; }
    save(); return go("shop", false);
  }
  if (opts.done) return bootDone();
  if (opts.resume) return bootResume();
  // No code: the public paid link. A code: Invited or DSP Release, or the dead-link page.
  let plan: Plan = "paid"; let tier = ""; let inviteName: string | null = null;
  if (code) {
    const r: Awaited<ReturnType<typeof api.inviteCheck>> = opts.checked ?? await api.inviteCheck(code).catch(() => ({ ok: false as const, reason: "invalid" as const }));
    if (r.ok === false) return dead(r.reason);
    plan = r.plan; tier = r.tier; inviteName = r.name;
  }
  S = load(plan);
  // Artists type their own name: the invite's label is PMG's note about the link, not always an artist name.
  // Visits before this change saved the label as the name, so clear it from a form nobody has filled in.
  if (inviteName && !S.draft && !S.who.email && !S.who.instagram && S.who.artist_name === inviteName) { S.who.artist_name = ""; save(); }
  if (code) { S.inviteTier = tier; if (plan === "paid" && TIERS.some((t) => t.id === tier)) S.tier = tier; }
  const asked = (params.get("step") as View | null) ?? (S.held ? "booked" : plan === "paid" ? "plans" : "claim");
  go(asked, false);
  (window as unknown as { __flow: unknown }).__flow = { state: () => S };
})();

return () => { ac.abort(); clearTimeout(enterTimer); clearTimeout(drawerShut); drawer.remove(); document.documentElement.classList.remove("locked"); };
}

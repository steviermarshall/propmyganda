// End-to-end check of the /start funnel (src/start-v2) on the built site, with the onboarding function and
// storage faked inside the browser, so nothing reaches PMG's database, Stripe or calendar.
// Run: npx vite build && node scripts/start-check.mjs [--shots dir]
// It serves dist/ itself (vite preview on 5207) and drives system Chrome (real GPU for the intro map).
import { spawn } from "node:child_process";
import fs from "node:fs";
import { chromium } from "@playwright/test";

const PORT = 5207;
// --base https://propmyganda.com checks the live site instead (the backend is still faked in the browser).
const baseAt = process.argv.indexOf("--base");
const BASE = baseAt > 0 ? process.argv[baseAt + 1].replace(/\/$/, "") : `http://127.0.0.1:${PORT}`;
const shotsAt = process.argv.indexOf("--shots");
const SHOTS = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let pass = 0; const fails = [];
const ok = (c, msg) => { if (c) pass++; else { fails.push(msg); console.log("  FAIL", msg); } };

// ── The fake backend ─────────────────────────────────────────────────────
function slots(kind) {
  // Weekdays from tomorrow, New York 1 to 7 PM (shoot) or 3, 4, 6 PM (post), as UTC (EST is UTC-5).
  const out = []; const d = new Date(); d.setUTCHours(0, 0, 0, 0);
  for (let i = 1; out.length < (kind === "session" ? 40 : 30) && i < 40; i++) {
    const day = new Date(d.getTime() + i * 86400e3); const wd = day.getUTCDay(); if (wd === 0 || wd === 6) continue;
    for (const h of kind === "session" ? [13, 14, 15, 16, 17, 18, 19] : [15, 16, 18]) out.push({ start: new Date(day.getTime() + (h + 5) * 3600e3).toISOString(), end: "" });
  }
  return out;
}
function fakeBackend(page, log) {
  const order = { id: "11111111-2222-3333-4444-555555555555", token: "tok" };
  let made = null; let paid = false; let sessionAt = null; let postAt = null; let plan = "full";
  page.route("**/functions/v1/onboarding", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    log.push(body);
    const reply = (o) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(o) });
    switch (body.action) {
      case "invite-check":
        return reply(body.invite === "GOOD" ? { ok: true, tier: "comp", label: "Staff outreach · Link" } : body.invite === "DSP1" ? { ok: true, tier: "dsp", label: "Staff outreach · Link" } : { ok: false, reason: body.invite === "USED" ? "That invite has already been used" : "That invite link isn't valid" });
      case "create": made = body; return reply({ orderId: order.id, token: order.token, catalogueNo: "PMG-0042", quote: {} });
      case "update":
        if (body.patch?.session_at) sessionAt = body.patch.session_at;
        if ("post_at" in (body.patch ?? {})) postAt = body.patch.post_at;
        if (body.patch?.plan) plan = body.patch.plan;
        return reply({ ok: true, order: {} });
      case "availability": return reply({ kind: body.kind, slots: slots(body.kind) });
      case "confirm": paid = true; return reply({ ok: true, errors: [] });
      case "checkout": paid = true; return reply({ url: `${BASE}/start/done?order=${order.id}&token=${order.token}`, dueNowCents: 0 });
      case "addons-checkout": return reply({ url: body.returnTo === "done" ? `${BASE}/start/done?order=${order.id}&token=${order.token}&addons=paid` : `${BASE}/start/addons?paid=ao-1`, totalCents: 0 });
      case "balance-link": return reply({ paid: true });
      case "upload-url": return reply({ path: `orders/${order.id}/x`, signedUrl: `${BASE}/fake-storage`, token: "up" });
      case "upload-done": return reply({ ok: true, uploads: [] });
      case "track": return reply({ ok: true });
      case "status": {
        const tier = made?.tier ?? "comp";
        const total = tier === "mid" ? 100_000 : 0;
        return reply({ order: {
          id: order.id, catalogue_no: "PMG-0042", tier, artist_name: made?.artist_name ?? "Check Artist", legal_name: made?.legal_name ?? "Check Artist", email: made?.email ?? "check@example.com",
          instagram_handle: "checkartist", session_at: sessionAt, post_at: postAt, paid_at: paid ? new Date().toISOString() : null, uploads: [],
          payment_plan: plan, total_cents: total, due_now_cents: plan === "deposit" ? total / 2 : total, ad_budget_cents: 0, status: "paid",
        }, tier: {} });
      }
      default: return reply({ error: `fake: ${body.action}` });
    }
  });
  page.route("**/storage/v1/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ Key: "x" }) }));
  page.route("**/fake-storage**", (route) => route.fulfill({ status: 200, body: "{}" }));
}

// ── Helpers ──────────────────────────────────────────────────────────────
async function open(browser, w, h, path) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = []; const log = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  fakeBackend(page, log);
  await page.goto(BASE + path);
  return { ctx, page, errors, log };
}
const title = (page) => page.$eval(".pmg-start .h", (e) => e.textContent.trim()).catch(() => null);
async function layout(page, key) {
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, nav: !!document.querySelector("nav:not(.pmg-start nav)") && !!document.querySelector("header:not(.pmg-start header)") }));
  ok(r.sw <= r.iw + 1, `${key}: page scrolls sideways (${r.sw} > ${r.iw})`);
}
// On a wide screen the Dumbo map holds the left side all the way down: scrolled to the bottom, it must reach the footer.
async function mapCovers(page, key) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(400);
  const r = await page.evaluate(() => {
    const m = document.querySelector(".pmg-start .map")?.getBoundingClientRect(); const f = document.querySelector(".pmg-start .proto")?.getBoundingClientRect();
    return m ? { bottom: m.bottom, edge: Math.min(f?.top ?? innerHeight, innerHeight) } : null;
  });
  ok(r && r.edge - r.bottom <= 2, `${key}: blank strip under the map when scrolled to the bottom (${JSON.stringify(r)})`);
  await page.evaluate(() => window.scrollTo(0, 0));
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const desk = (w) => w >= 960;

// ── The runs ─────────────────────────────────────────────────────────────
const server = baseAt > 0 ? null : spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], { stdio: "ignore" });
if (server) await new Promise((r) => setTimeout(r, 2500));
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const [w, h] of [[1440, 900], [1920, 970], [390, 844], [320, 568]]) {
    const key = `${w}x${h}`; console.log(key);
    const hold = desk(w) ? ".desk-only [data-hold]" : ".cta [data-hold]";

    // Invited: intro → Claim → Pick your shoot → hold → booked → add-on checkout.
    {
      const { ctx, page, errors, log } = await open(browser, w, h, "/start?invite=GOOD");
      await page.waitForSelector(".pmg-start.is-intro #go");
      ok((await page.$eval(".headline", (e) => e.textContent)).includes("You're invited."), `${key}: intro headline`);
      ok(!(await page.$eval(".pmg-start", (e) => e.textContent)).includes("Staff outreach"), `${key}: the invite's label shows on the intro`);
      await page.waitForFunction(() => document.querySelector(".pmg-start")?.classList.contains("ready"), null, { timeout: 15000 }).catch(() => ok(false, `${key}: intro map never got ready`));
      ok(!(await page.$("body > div nav.navbar, footer")), `${key}: PMG's site header or footer shows over the funnel`);
      await layout(page, `${key} intro`); await shot(page, `${key}-0-intro`);
      await page.click("#go");
      await page.waitForSelector(".pmg-start.is-flow #artist_name");
      ok((await page.inputValue("#artist_name")) === "", `${key}: artist name starts filled in`);
      ok((await title(page)) === "Claim your session.", `${key}: claim headline`);
      ok(!(await page.$eval(".pmg-start", (e) => /prototype|nothing here is sent/i.test(e.innerText))), `${key}: prototype wording shows on the live funnel`);
      await layout(page, `${key} claim`); await shot(page, `${key}-1-claim`);
      await page.click("button[type=submit]");
      ok((await page.$$eval(".fe", (e) => e.filter((x) => x.textContent).length)) === 3, `${key}: empty claim shows the three errors`);
      await page.fill("#artist_name", "Check Artist"); await page.fill("#email", "check@example.com"); await page.fill("#instagram", "@checkartist");
      await page.click("button[type=submit]");
      await page.waitForSelector(".time:not([disabled])");
      const create = log.find((b) => b.action === "create");
      ok(create?.tier === "comp" && create?.invite === "GOOD" && create?.artist_name === "Check Artist" && create?.instagram_handle === "@checkartist", `${key}: create sent ${JSON.stringify(create)}`);
      ok((await title(page)) === "Pick your shoot.", `${key}: shoot headline`);
      await page.click(".time:not([disabled]) >> nth=1");
      await layout(page, `${key} shoot`); await shot(page, `${key}-2-shoot`);
      await page.click(hold);
      await page.waitForSelector(".when");
      ok(page.url().includes("/start/done?order="), `${key}: booked page isn't on /start/done (${page.url()})`);
      ok(log.some((b) => b.action === "update" && b.patch?.session_at) && log.some((b) => b.action === "confirm"), `${key}: hold didn't set the shoot and confirm`);
      ok((await title(page)) === "Add to your session.", `${key}: booked headline`);
      if (w >= 960) await mapCovers(page, `${key} booked`);
      await layout(page, `${key} booked`); await shot(page, `${key}-3-booked`);
      // Release date after booking goes to the order.
      await page.click("[data-open=release]");
      await page.click("[data-picker=Release] .time:not([disabled]) >> nth=0");
      await page.waitForTimeout(150);
      ok(log.some((b) => b.action === "update" && b.patch?.post_at), `${key}: release date not sent`);
      // Upload goes through upload-url and upload-done.
      await page.click("[data-open=upload]");
      await page.setInputFiles("#files", { name: "master-final.wav", mimeType: "audio/wav", buffer: Buffer.alloc(200_000) });
      await page.waitForSelector(".todo.done >> nth=1").catch(() => undefined);
      ok(log.some((b) => b.action === "upload-done"), `${key}: upload didn't finish`);
      // The drawer: no Audio, picks, then checkout from the booked page.
      await page.click("[data-add=cover][data-size=shoot]");
      ok(!(await page.$("[data-add=mix]")), `${key}: Audio (Mix and master) still offered`);
      await page.click("#checkout");
      await page.waitForSelector(".paid");
      const ac = log.find((b) => b.action === "addons-checkout");
      ok(ac?.returnTo === "done" && ac?.items?.[0]?.id === "cover", `${key}: add-on checkout sent ${JSON.stringify(ac)}`);
      ok((await page.$eval(".paid", (p) => p.textContent)).includes("Cover art"), `${key}: paid add-on not shown after checkout`);
      await shot(page, `${key}-4-addons-paid`);
      ok(!errors.length, `${key}: invited errors: ${errors.join(" | ")}`);
      await ctx.close();
    }

    // DSP Release: intro → Claim → Sign → shoot → booked. The order is made on Sign, with the agreement.
    if (w === 1440 || w === 390) {
      const { ctx, page, errors, log } = await open(browser, w, h, "/start?invite=DSP1");
      await page.waitForSelector("#go");
      ok(!(await page.$eval(".pmg-start", (e) => e.textContent)).includes("Staff outreach"), `${key}: the invite's label shows on the DSP intro`);
      await page.click("#go");
      await page.waitForSelector("#artist_name");
      ok((await page.inputValue("#artist_name")) === "", `${key}: artist name starts filled in`);
      ok((await title(page)) === "Release with PMG.", `${key}: DSP claim headline`);
      await page.fill("#artist_name", "Dsp Artist"); await page.fill("#email", "dsp@example.com"); await page.fill("#instagram", "@dsp");
      await page.click("button[type=submit]");
      await page.waitForSelector(".agreement");
      ok(!log.some((b) => b.action === "create"), `${key}: DSP made the order before signing`);
      await page.fill("#legal_name", "Dsp Q Artist"); await page.selectOption("#pro", "BMI"); await page.fill("#ipi", "none");
      await page.fill("#distro_email", "distro@example.com"); await page.click("label[for=self_produced]");
      await page.click("label[for=agreed]"); await page.fill("#signature", "dsp q artist");
      await shot(page, `${key}-5-sign`);
      await page.click("button[type=submit]");
      await page.waitForSelector(".time:not([disabled])");
      const c = log.find((b) => b.action === "create");
      ok(c?.tier === "dsp" && c?.agreement_accepted === true && c?.signature === "dsp q artist" && c?.self_produced === true && c?.pro_affiliation === "BMI", `${key}: DSP create sent ${JSON.stringify(c)}`);
      await page.click(".time:not([disabled]) >> nth=0"); await page.click(hold);
      await page.waitForSelector(".when");
      ok(!errors.length, `${key}: DSP errors: ${errors.join(" | ")}`);
      await ctx.close();
    }

    // Paid: intro → Pick a plan → Your details → Shoot and pay → Stripe (faked) → /start/done.
    if (w === 1440 || w === 390) {
      const { ctx, page, errors, log } = await open(browser, w, h, "/start");
      await page.waitForSelector("#go");
      ok((await page.$eval(".headline", (e) => e.textContent)).includes("Shot in DUMBO."), `${key}: paid intro headline`);
      await page.click("#go");
      await page.waitForSelector(".tier");
      ok((await title(page)) === "Shot in DUMBO.", `${key}: plans headline`);
      ok((await page.$$eval(".tier", (t) => t.map((x) => x.textContent))).join(" ").includes("$550"), `${key}: Basic $550 missing from the plans`);
      await shot(page, `${key}-7-plans`);
      await page.click(desk(w) ? ".desk-only [data-next]" : ".cta [data-next]");
      await page.waitForSelector("#artist_name");
      ok((await page.inputValue("#artist_name")) === "", `${key}: artist name starts filled in`);
      ok((await title(page)) === "Your details.", `${key}: paid details headline`);
      await page.fill("#artist_name", "Paid Artist"); await page.fill("#email", "paid@example.com"); await page.fill("#instagram", "@paid");
      await page.click("button[type=submit]");
      await page.waitForSelector(".time:not([disabled])");
      ok(log.find((b) => b.action === "create")?.tier === "mid", `${key}: paid create isn't Mid`);
      await page.click(".time:not([disabled]) >> nth=0");
      await shot(page, `${key}-8-pay`);
      await page.click(hold);
      await page.waitForURL(/\/start\/done/);
      await page.waitForSelector(".when");
      const up = log.find((b) => b.action === "update" && b.patch?.session_at);
      ok(up?.patch?.plan === "deposit" && up?.patch?.tier === "mid", `${key}: paid update sent ${JSON.stringify(up)}`);
      ok(log.some((b) => b.action === "checkout" && b.plan === "deposit"), `${key}: checkout not called with the deposit`);
      ok((await page.$eval(".paid", (p) => p.textContent)).includes("$500 paid"), `${key}: deposit line missing on booked`);
      ok(!errors.length, `${key}: paid errors: ${errors.join(" | ")}`);
      await ctx.close();
    }

    // The recovery email's link, on a fresh browser: the saved order comes back at its shoot step.
    if (w === 1440 || w === 390) {
      const { ctx, page, errors, log } = await open(browser, w, h, "/start?resume=11111111-2222-3333-4444-555555555555&token=tok");
      await page.waitForSelector(".time:not([disabled])");
      ok((await title(page)) === "Pick your shoot.", `${key}: resume link didn't land on the shoot step`);
      ok(log.some((b) => b.action === "status" && b.orderId === "11111111-2222-3333-4444-555555555555"), `${key}: resume didn't load the order from the server`);
      ok(!errors.length, `${key}: resume errors: ${errors.join(" | ")}`);
      await ctx.close();
    }

    // A used invite: the dead-link page, no intro.
    if (w === 1440 || w === 390) {
      const { ctx, page, errors } = await open(browser, w, h, "/start?invite=USED");
      await page.waitForSelector(".pmg-start .h");
      ok((await title(page)) === "This link's been used.", `${key}: dead link headline`);
      ok(!errors.length, `${key}: dead errors: ${errors.join(" | ")}`);
      await ctx.close();
    }
  }

  // The funnel's other pages, in the same look: all add-ons (anyone), prep, balance.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const key = `${w}x${h}`;
    {
      const { ctx, page, errors, log } = await open(browser, w, h, "/start/addons");
      await page.waitForSelector(".pmg-start.is-flow [data-add]");
      ok((await title(page)) === "Everything we make.", `${key}: add-ons page headline`);
      ok(!(await page.$("[data-add=mix]")), `${key}: add-ons page still offers Audio`);
      await layout(page, `${key} add-ons page`); await shot(page, `${key}-9-addons-page`);
      if (w >= 960) await mapCovers(page, `${key} add-ons page`);
      await page.click("[data-add=clips][data-size='4']");
      await page.click("#checkout");
      ok((await page.$$eval(".fe", (e) => e.filter((x) => x.textContent).length)) === 2, `${key}: add-ons checkout without name and email isn't stopped`);
      await page.fill("#artist_name", "Shop Artist"); await page.fill("#email", "shop@example.com");
      await page.click("#checkout");
      await page.waitForSelector(".paid");
      const ac = log.find((b) => b.action === "addons-checkout");
      ok(ac?.name === "Shop Artist" && ac?.email === "shop@example.com" && ac?.items?.[0]?.id === "clips", `${key}: add-ons page checkout sent ${JSON.stringify(ac)}`);
      ok((await page.$eval(".paid", (p) => p.textContent)).includes("Short-form clips"), `${key}: add-ons page paid line missing`);
      ok(!errors.length, `${key}: add-ons page errors: ${errors.join(" | ")}`);
      await ctx.close();
    }
    {
      const { ctx, page, errors } = await open(browser, w, h, "/start/prep");
      await page.waitForSelector(".pmg-start .h");
      ok((await title(page)) === "Make it land.", `${key}: prep headline`);
      ok((await page.$$eval(".pmg-start .addon", (a) => a.length)) === 5, `${key}: prep doesn't show its five blocks`);
      ok(!(await page.$("footer:not(.pmg-start footer)")), `${key}: PMG's site footer shows on prep`);
      await layout(page, `${key} prep`); await shot(page, `${key}-10-prep`);
      if (w >= 960) await mapCovers(page, `${key} prep`);
      ok(!errors.length, `${key}: prep errors: ${errors.join(" | ")}`);
      await ctx.close();
    }
    {
      const { ctx, page, errors } = await open(browser, w, h, "/start/balance?order=11111111-2222-3333-4444-555555555555&token=tok");
      await page.waitForFunction(() => document.querySelector(".pmg-start .h")?.textContent === "Paid in full.", null, { timeout: 15000 }).catch(() => undefined);
      ok((await title(page)) === "Paid in full.", `${key}: balance page headline`);
      await layout(page, `${key} balance`); await shot(page, `${key}-11-balance`);
      ok(!errors.length, `${key}: balance errors: ${errors.join(" | ")}`);
      await ctx.close();
    }
  }

  // Message PMG in the funnel's look; the funnel's links go there, and the message form still saves.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const key = `${w}x${h}`;
    const { ctx, page, errors } = await open(browser, w, h, "/start/contact");
    const saved = [];
    await page.route("**/rest/v1/contact_submissions**", (r) => { saved.push(JSON.parse(r.request().postData() || "{}")); r.fulfill({ status: 201, body: "" }); });
    await page.route("**/rest/v1/newsletter_subscribers**", (r) => r.fulfill({ status: 201, body: "" }));
    await page.waitForSelector(".pmg-start .h");
    ok((await title(page)) === "Message PMG.", `${key}: contact headline`);
    ok(!!(await page.$(".pmg-start .chat section[aria-label='Chat with PMG']")), `${key}: live chat missing on the contact page`);
    ok(await page.$$eval(".pmg-start a", (a) => a.some((x) => x.getAttribute("href") === "/start/contact")), `${key}: the Questions link doesn't go to /start/contact`);
    await layout(page, `${key} contact`);
    if (w >= 960) await mapCovers(page, `${key} contact`);
    await page.fill("#c-name", "Check Artist"); await page.fill("#c-email", "check@example.com"); await page.fill("#c-message", "Test message");
    await page.click(".contact-form button[type=submit]");
    await page.waitForSelector(".contact-form .note").catch(() => undefined);
    ok(saved[0]?.email === "check@example.com" && saved[0]?.subject === "booking", `${key}: contact form didn't save ${JSON.stringify(saved[0])}`);
    ok(!errors.length, `${key}: contact errors: ${errors.join(" | ")}`);
    await ctx.close();
  }

  // The rest of the site is untouched: no .pmg-start styles or theme on another page.
  {
    const { ctx, page } = await open(browser, 1440, 900, "/contact");
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme ?? null, host: !!document.querySelector(".pmg-start"), font: getComputedStyle(document.body).fontFamily }));
    ok(!r.theme && !r.host, `/contact picked up the funnel: ${JSON.stringify(r)}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  server?.kill();
}
console.log(`\n${pass} passed, ${fails.length} failed`);
process.exit(fails.length ? 1 : 0);

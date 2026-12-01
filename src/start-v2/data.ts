// Content for the invite flow. Plans and prices come from PMG's own tiers (src/lib/tiers.ts); the invite
// offers below are the ones the old /start showed (src/pages/Start.tsx, INVITE_OFFER).
import { PUBLIC_TIERS } from "@/lib/tiers";

/** comp = the Invited link, dsp = the DSP Release link, paid = the public /start link. */
export type Plan = "comp" | "dsp" | "paid";

export const OFFER: Record<Plan, { name: string; title: string; gets: string[]; next: string }> = {
  comp: {
    name: "Invited",
    title: "Claim your session.",
    gets: [
      "A shoot at the PMG studio, 81 Prospect Street, DUMBO",
      "One long-form and one short-form video",
      "Posted as a collab on PMG's channels and yours, with ads behind it",
    ],
    next: "Pick my date",
  },
  dsp: {
    name: "DSP Release",
    title: "Release with PMG.",
    gets: [
      "Your record on every streaming platform, released by PMG through UnitedMasters",
      "A shoot at the PMG studio in DUMBO, long-form and short-form video",
      "Non-exclusive, one release at a time. You keep your masters",
    ],
    next: "Sign the release",
  },
  paid: {
    name: "Paid",
    title: "Your details.",
    gets: [],
    next: "Pick my date",
  },
};

/** The public plans (Basic, Mid, Viral), straight from tiers.ts. Every one offers a 50% deposit and Affirm. */
export type TierId = string;
export interface Tier { id: TierId; name: string; cents: number; line: string; includes: string[]; adBudget?: boolean }
export const TIERS: Tier[] = PUBLIC_TIERS.map((t) => ({ id: t.id, name: t.name, cents: t.priceCents, line: t.tagline, includes: t.includes.filter((i) => !/^Add-on:/i.test(i)), adBudget: t.adBudgetAddOn }));
/** Extra ad budget on Basic: quick picks, in cents. */
export const AD_PICKS = [0, 10_000, 25_000, 50_000, 100_000];
export const monthly = (cents: number) => Math.ceil(cents / 12);

export const PRO_OPTIONS = ["BMI", "ASCAP", "SESAC", "Other", "None"];

export const PREP_URL = "/start/prep";
// The funnel's own contact page (same chat and form as /contact, in the Mercury look).
export const CONTACT_URL = "/start/contact";
export const STUDIO = { address: "81 Prospect Street, DUMBO, Brooklyn", floor: "second floor", maps: "https://www.google.com/maps/search/?api=1&query=81+Prospect+St+Brooklyn+NY+11201", transit: "F to York Street, four minutes on foot" };

export const usd = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 === 0 ? 0 : 2 });

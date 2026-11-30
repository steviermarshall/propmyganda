// Four colour directions for the whole invite path, none of them PMG's current ink-and-red
// (the client doesn't love it, 2026-11-24). Picked with ?theme=, carried from the intro into the flow.
//   hub      the homepage's vibe: green-black ground, off-white, mint hairlines, silver, tall condensed caps,
//            each step a glass screen over its own view of Dumbo.
//   mercury  cool graphite, silver, ice blue, with the chrome mark. The default (Asad's pick, 2026-11-30).
//   dusk     East River at night: deep blue-violet, sodium-lamp amber.
//   gallery  light: cool concrete grey, graphite dots, cobalt.
// The CSS side lives in themes.css; this file carries what the 3D scene needs.

export type ThemeId = "hub" | "mercury" | "dusk" | "gallery";
export const THEME_IDS: ThemeId[] = ["hub", "mercury", "dusk", "gallery"];
export const THEME_NAMES: Record<ThemeId, string> = { hub: "Hub", mercury: "Mercury", dusk: "Dusk", gallery: "Gallery" };

export interface SceneTheme {
  light: boolean;
  /** The map's dots. */
  dot: [number, number, number];
  /** The dotted PMG mark and its beam. */
  pin: [number, number, number];
  /** The beam under the chrome mark. */
  chromePin: [number, number, number];
  /** The one coloured strip the chrome mark reflects. */
  strip: number;
  /** Alpha scale for the map dots (dark dots on a light ground need less). */
  alpha: number;
}

export const SCENE: Record<ThemeId, SceneTheme> = {
  hub: { light: false, dot: [0.8, 0.88, 0.84], pin: [0.56, 0.91, 0.72], chromePin: [0.82, 0.9, 0.86], strip: 0x8fe9b8, alpha: 1 },
  mercury: { light: false, dot: [0.84, 0.89, 0.95], pin: [0.62, 0.85, 1.0], chromePin: [0.86, 0.9, 0.95], strip: 0x8fd0ff, alpha: 1 },
  dusk: { light: false, dot: [0.86, 0.83, 0.97], pin: [1.0, 0.71, 0.28], chromePin: [0.9, 0.88, 0.97], strip: 0xffb547, alpha: 1 },
  gallery: { light: true, dot: [0.11, 0.13, 0.16], pin: [0.17, 0.27, 1.0], chromePin: [0.2, 0.23, 0.28], strip: 0x2b44ff, alpha: 1 },
};

export function themeFrom(params: URLSearchParams): ThemeId {
  const t = params.get("theme") as ThemeId | null;
  return t && THEME_IDS.includes(t) ? t : "mercury";
}

export function applyTheme(t: ThemeId) {
  // On PMG's site the look lives on the /start host, not <html>, so the rest of the site is untouched.
  document.querySelectorAll<HTMLElement>(".pmg-start").forEach((el) => (el.dataset.theme = t));
  const meta = document.querySelector('meta[name="color-scheme"]');
  meta?.setAttribute("content", SCENE[t].light ? "light" : "dark");
}

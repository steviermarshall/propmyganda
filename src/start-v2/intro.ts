// The invite intro: Dumbo drawn in dots with the chrome PMG mark over the studio (ported from the
// pmg-dumbo-invite prototype). Mounted by src/pages/Start.tsx before the flow when the link carries a code.
import { applyTheme, SCENE, type ThemeId } from "./theme";
import * as THREE from "three-hub";
import { RoomEnvironment } from "three-hub/examples/jsm/environments/RoomEnvironment.js";
import logoShape from "./logo-shape.json";

type Place = { id: string; name: string; line: string; x: number; z: number; tier: number; lift?: number };
const MARKUP = `
    <div class="stage">
      <canvas id="map" aria-hidden="true"></canvas>
      <img class="still" alt="" decoding="async" hidden />
      <svg class="leaders" id="leaders" aria-hidden="true"></svg>
      <div class="tags" id="tags" role="group" aria-label="Spots around the studio"></div>
    </div>
    <div class="lens" aria-hidden="true"></div>
    <header class="top">
      <p class="label">Propmyganda · Dumbo, Brooklyn</p>
      <p class="label">Invite only · nothing to pay</p>
    </header>
    <main class="copy">
      <h1 class="headline"><span class="kicker label">PMG,</span>You're invited.</h1>
      <div class="side">
        <p class="body"></p>
        <a class="go" id="go" href="#">Claim your session <span aria-hidden="true">→</span></a>
        <p class="credit"><span class="hint">Tap a spot on the map. </span>Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors</p>
      </div>
    </main>
    <p class="loader label" id="loader" role="status">Drawing Dumbo <span id="pct">0</span>%</p>`;
const ASSETS = "/start-v2/";

export interface IntroOptions { linkType: "comp" | "dsp" | "paid"; onGo: () => void; /** The artist the invite was made out to: their name opens the headline in place of "PMG,". */ name?: string | null }

/** Draws the intro into root and returns a function that stops it and frees the GPU. */
export function mountIntro(root: HTMLElement, opts: IntroOptions): () => void {
  root.innerHTML = MARKUP;
  const ac = new AbortController(); const signal = ac.signal;
  let disposed = false;
  let disposeGL: (() => void) | null = null;
  // Window listeners go away with the intro.
  const addEventListener = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, o?: AddEventListenerOptions) => window.addEventListener(type, fn, { ...(o ?? {}), signal });

  // The prototype runs its own reworked flow (start.html); on PMG's site this is /start, which reads ?invite=CODE.
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const params = new URLSearchParams(location.search);
  // The colour direction (?theme=mercury|dusk|gallery), carried into the flow.
  const theme: ThemeId = "mercury";
  applyTheme(theme);
  const T = SCENE[theme];

  // The invite code rides through to the flow, with the chosen look so the booked page shows the same map.
  const go = root.querySelector("#go") as HTMLAnchorElement;
  const code = params.get("invite");
  // One intro, three links: the words change with the link PMG sent. (In the prototype a code starting DSP
  // is the DSP Release link; on PMG's site invite-check says which plan a code opens.)
  const linkType = opts.linkType;
  {
    const COPY = {
      comp: { tag: "Invite only · nothing to pay", kicker: "PMG,", head: "You're invited.", body: "A session at the PMG studio, 81 Prospect Street, second floor. Come for the session. Stay for the neighborhood.", go: "Claim your session" },
      dsp: { tag: "Invite only · split on streams", kicker: "PMG,", head: "Release with us.", body: "Your record out on every platform under Propmyganda, and a shoot at the studio, 81 Prospect Street. Split on streams, nothing up front.", go: "See the deal" },
      paid: { tag: "Sessions from $550", kicker: "PMG", head: "Shot in DUMBO.", body: "A session at the PMG studio, 81 Prospect Street, posted as a collab with ads behind it. Pick a plan, pick a day.", go: "See the plans" },
    }[linkType];
    root.querySelectorAll(".top .label")[1].textContent = COPY.tag;
    root.querySelector(".headline")!.innerHTML = `<span class="kicker label"></span>${COPY.head}`;
    // An invite made out to one artist greets them by name. Set as text: the name is whatever staff typed.
    root.querySelector(".headline .kicker")!.textContent = opts.name && linkType !== "paid" ? `${opts.name},` : COPY.kicker;
    root.querySelector(".copy .body")!.textContent = COPY.body;
    go.innerHTML = `${COPY.go} <span aria-hidden="true">→</span>`;
    if (linkType !== "comp") document.title = linkType === "dsp" ? "Release with PMG" : "PMG · Shot in DUMBO";
  }
  function startHref() { go.href = location.pathname + location.search; }
  // Funnel step 0: the intro was seen, and the button was pressed (PMG's /admin/funnel starts at step 1 today).
  function track(event: string) {
    const w = window as unknown as { __funnel?: unknown[] };
    (w.__funnel ??= []).push({ event, code, at: new Date().toISOString() });
  }
  track("intro_view");
  go.addEventListener("click", (e) => { e.preventDefault(); track("intro_click"); opts.onGo(); });

  // Two looks for the PMG mark, switchable live: red dots, or a chrome mercury logo.
  type Mark = "red" | "chrome";
  const MARKS: Mark[] = ["red", "chrome"];
  let mark: Mark = params.get("mark") === "red" ? "red" : "chrome";
  startHref();
  const markListeners: ((m: Mark) => void)[] = [];
  function setMark(m: Mark) {
    if (!MARKS.includes(m)) return;
    mark = m;
    document.documentElement.dataset.mark = m;
    markListeners.forEach((f) => f(m));
    root.querySelectorAll<HTMLButtonElement>(".marks button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mark === m)));
    if (!still.hidden) still.src = `${ASSETS}still-${theme}-${m}.webp`;
    startHref();
  }
  // The on-page switch shows only with ?toggle=1, so the real invite link stays clean.
  if (params.get("toggle") === "1") {
    const box = document.createElement("div");
    box.className = "marks";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "PMG mark");
    for (const [m, label] of [["red", "Dots"], ["chrome", "Chrome"]] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.mark = m;
      b.textContent = label;
      b.addEventListener("click", () => setMark(m));
      box.appendChild(b);
    }
    root.querySelector(".top")!.appendChild(box);
  }

  const canvas = root.querySelector("#map") as HTMLCanvasElement;
  const still = root.querySelector(".still") as HTMLImageElement;
  const loader = root.querySelector("#loader") as HTMLElement;
  const pct = root.querySelector("#pct") as HTMLElement;
  const tagLayer = root.querySelector("#tags") as HTMLElement;
  const leaderLayer = root.querySelector("#leaders") as unknown as SVGSVGElement;

  function ready() {
    loader.classList.add("done");
    root.classList.add("ready");
  }

  // Fallback: the same picture, still. Baked from the settled frame of this scene.
  function fallback() {
    canvas.hidden = true;
    still.hidden = false;
    // Only the fallback downloads the still.
    still.addEventListener("load", ready, { once: true });
    still.addEventListener("error", ready, { once: true });
    still.src = `${ASSETS}still-${theme}-${mark}.webp`;
  }

  /** Download with a real byte count. The bar can only go up. */
  async function fetchBytes(url: string, onPct: (p: number) => void): Promise<ArrayBuffer> {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`);
    const total = Number(res.headers.get("content-length")) || 0;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      if (total) onPct(Math.min(99, Math.floor((got / total) * 100)));
    }
    const out = new Uint8Array(got);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    onPct(100);
    return out.buffer;
  }

  function hasWebGL(): boolean {
    try {
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl2") || c.getContext("webgl"));
    } catch { return false; }
  }

  // ---------- geometry ----------

  function decodePoints(buf: ArrayBuffer) {
    const n = new DataView(buf).getUint32(0, true);
    const q = new Int16Array(buf, 4, n * 3);
    const bright = new Uint8Array(buf, 4 + n * 6, n);
    const kind = new Uint8Array(buf, 4 + n * 7, n);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) pos[i] = q[i] / 10;
    return { n, pos, bright, kind };
  }

  /** PMG's mark as red dots, sampled inside its outline (holes left out). */
  function logoPoints(width: number, step: number) {
    const { width: W, height: H, shapes } = logoShape as { width: number; height: number; shapes: { outer: number[][]; holes: number[][][] }[] };
    const inside = (x: number, y: number, poly: number[][]) => {
      let c = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) c = !c;
      }
      return c;
    };
    const s = width / W;
    const out: number[] = [];
    for (let y = 0; y < H; y += step / s) {
      for (let x = 0; x < W; x += step / s) {
        for (const sh of shapes) {
          if (inside(x, y, sh.outer) && !sh.holes.some((h) => inside(x, y, h))) {
            out.push((x - W / 2) * s, (H - y) * s, 0);
            break;
          }
        }
      }
    }
    return new Float32Array(out);
  }

  const VERT = /* glsl */ `
    attribute float aBright;
    attribute float aKind;
    attribute float aDelay;
    uniform float uProgress;
    uniform float uTime;
    uniform float uScale;
    uniform vec3 uOrigin;
    uniform vec3 uDot;
    uniform float uAlpha;
    varying float vAlpha;
    varying vec3 vColor;

    float hash(float n) { return fract(sin(n) * 43758.5453); }

    void main() {
      float id = float(gl_VertexID);
      float t = clamp((uProgress * 1.55 - aDelay) / 0.55, 0.0, 1.0);
      float e = 1.0 - pow(1.0 - t, 4.0);
      vec3 p = position;
      p.y += (1.0 - e) * (40.0 + hash(id) * 90.0);

      float b = min(1.0, aBright / 255.0 * 1.9);
      // The river breathes: a slow shimmer, nothing faster than a breath.
      if (aKind < 0.5) b *= 0.7 + 0.3 * sin(uTime * 0.7 + position.x * 0.018 + position.z * 0.011 + hash(id) * 6.0);
      // A slow pulse leaves PMG every eight seconds.
      float r = length(position.xz - uOrigin.xz);
      float ring = mod(uTime * 120.0, 960.0);
      b *= 1.0 + 0.9 * exp(-pow((r - ring) / 18.0, 2.0)) * step(1.0, uProgress) * (1.0 - ring / 960.0);

      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = clamp(uScale * (aKind > 3.5 && aKind < 4.5 ? 2.8 : 2.1) / -mv.z, 1.2, 5.0);
      vAlpha = e * b * uAlpha;
      vColor = uDot;
    }
  `;

  const FRAG = /* glsl */ `
    varying float vAlpha;
    varying vec3 vColor;
    void main() {
      vec2 c = gl_PointCoord - 0.5;
      float d = dot(c, c);
      if (d > 0.25) discard;
      gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.25, 0.05, d));
    }
  `;

  const RED_VERT = /* glsl */ `
    uniform float uProgress;
    uniform float uScale;
    uniform float uTime;
    attribute float aSeed;
    varying float vAlpha;
    void main() {
      float t = clamp((uProgress - 0.15 - aSeed * 0.35) / 0.4, 0.0, 1.0);
      float e = 1.0 - pow(1.0 - t, 4.0);
      vec4 mv = modelViewMatrix * vec4(position + vec3(0.0, (1.0 - e) * 30.0, 0.0), 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = clamp(uScale * 2.9 / -mv.z, 1.8, 7.0);
      vAlpha = e * (0.92 + 0.08 * sin(uTime * 1.4 + aSeed * 12.0));
    }
  `;
  const RED_FRAG = /* glsl */ `
    uniform vec3 uPin;
    varying float vAlpha;
    void main() {
      vec2 c = gl_PointCoord - 0.5;
      float d = dot(c, c);
      if (d > 0.25) discard;
      gl_FragColor = vec4(uPin, vAlpha * smoothstep(0.25, 0.04, d));
    }
  `;

  /** PMG's mark as a solid, bevelled 3D logo, built from the same outline as the dots. */
  function chromeLogoGeometry(width: number) {
    const { width: W, height: H, shapes } = logoShape as { width: number; height: number; shapes: { outer: number[][]; holes: number[][][] }[] };
    const pt = ([x, y]: number[]) => new THREE.Vector2(x - W / 2, H - y);
    const out = shapes.map((sh) => {
      const shape = new THREE.Shape(sh.outer.map(pt));
      shape.holes = sh.holes.map((h) => new THREE.Path(h.map(pt)));
      return shape;
    });
    const depth = 26;
    const geo = new THREE.ExtrudeGeometry(out, { depth, bevelEnabled: true, bevelThickness: 6, bevelSize: 4.5, bevelSegments: 6, curveSegments: 2 });
    geo.translate(0, 0, -depth / 2);
    geo.scale(width / W, width / W, width / W);
    geo.computeVertexNormals();
    return geo;
  }

  /** The classic chrome studio: a bright sky above a crisp horizon line, dark ground below, a few
   *  dark bands and one strip of PMG red. Metal mirrors it as bright silver with hard bands. */
  const HORIZON = 0.4;
  function chromeEnvironment(renderer: THREE.WebGLRenderer) {
    const room = new THREE.Scene();
    const dome = new THREE.SphereGeometry(20, 96, 48);
    const pos = dome.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      // The horizon sits at the height the mark's face mirrors (it faces a camera looking down at it),
      // so the liquid ripple pushes the bright-over-dark line back and forth across the letters.
      const y = pos.getY(i) / 20 - HORIZON;
      const v = y > 0.025 ? 0.7 + 1.2 * Math.exp(-y * 5) : y > -0.025 ? 3.4 : 0.04 + 0.14 * Math.exp(y * 7);
      col.set([v, v, v * 1.04], i * 3);
    }
    dome.setAttribute("color", new THREE.BufferAttribute(col, 3));
    room.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const strip = (hex: number, k: number, w: number, angle: number) => {
      const o = new THREE.Mesh(new THREE.PlaneGeometry(w, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), side: THREE.DoubleSide }));
      o.position.set(Math.sin(angle) * 14, 15, Math.cos(angle) * 14);
      o.lookAt(0, 15, 0);
      room.add(o);
    };
    for (const a of [0.3, 1.5, 2.6, 3.9, 5.1]) strip(0x0a0a0a, 1, 2.2, a); // dark bands
    strip(0xffffff, 4, 1.2, 0.95);
    strip(0xffffff, 4, 1.0, 4.5);
    strip(T.strip, 6, 1.0, 2.1); // one strip in the theme's colour
    const pm = new THREE.PMREMGenerator(renderer);
    const tex = pm.fromScene(room, 0.015).texture;
    pm.dispose();
    return tex;
  }

  /** Slow liquid ripples on the surface normal: the reflections swim, as on mercury. */
  function liquid(mat: THREE.MeshPhysicalMaterial, time: { value: number }) {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uLiquid = time;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vLocal;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLocal = position;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vLocal;\nuniform float uLiquid;")
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          vec3 q = vLocal * 0.045;
          float t = uLiquid * 0.6;
          vec2 w = vec2(sin(q.x * 1.7 + t) + sin(q.y * 2.3 - t * 0.7 + q.x), cos(q.y * 1.9 + t * 0.8) + sin(q.x * 2.1 - q.y + t * 0.5));
          normal = normalize(normal + vec3(w * 0.06, 0.0));`,
        );
    };
  }

  // ---------- scene ----------

  async function start() {
    if (!hasWebGL()) return fallback();

    let buf: ArrayBuffer, places: Place[];
    try {
      [buf, places] = await Promise.all([
        fetchBytes(`${ASSETS}points.bin`, (p) => { pct.textContent = String(p); }),
        fetch(`${ASSETS}places.json`).then((r) => r.json() as Promise<Place[]>),
      ]);
    } catch {
      return fallback();
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: "high-performance" });
      const r = renderer; disposeGL = () => { r.dispose(); r.forceContextLoss(); };
    } catch {
      return fallback();
    }
    renderer.setClearColor(0x000000, 0);
    // Tone mapping touches only the chrome; the dot shaders write their colour directly.
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const maxDpr = Math.min(devicePixelRatio, 1.75);
    let dpr = maxDpr;
    renderer.setPixelRatio(dpr);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 5, 6000);

    const pmg = places.find((p) => p.id === "pmg")!;
    const origin = new THREE.Vector3(pmg.x, 0, pmg.z);

    // The map
    const { n, pos, bright, kind } = decodePoints(buf);
    const delay = new Float32Array(n);
    let maxR = 1;
    for (let i = 0; i < n; i++) maxR = Math.max(maxR, Math.hypot(pos[i * 3] - origin.x, pos[i * 3 + 2] - origin.z));
    for (let i = 0; i < n; i++) {
      const r = Math.hypot(pos[i * 3] - origin.x, pos[i * 3 + 2] - origin.z) / maxR;
      delay[i] = Math.pow(r, 0.8) + Math.random() * 0.06;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aBright", new THREE.BufferAttribute(new Float32Array(bright), 1));
    g.setAttribute("aKind", new THREE.BufferAttribute(new Float32Array(kind), 1));
    g.setAttribute("aDelay", new THREE.BufferAttribute(delay, 1));
    const uniforms = {
      uProgress: { value: reduced ? 1 : 0 },
      uTime: { value: 0 },
      uScale: { value: 1 },
      uOrigin: { value: origin },
      uDot: { value: new THREE.Vector3(...T.dot) },
      uAlpha: { value: T.alpha },
    };
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, transparent: true, depthWrite: false, blending: T.light ? THREE.NormalBlending : THREE.AdditiveBlending });
    scene.add(new THREE.Points(g, mat));

    // PMG: a beam of dots in the theme's colour from the studio up to the mark, a ring on the ground, the mark itself.
    const red: number[] = [];
    const BEAM = 96;
    for (let y = 0; y < BEAM; y += 1.1) red.push(0, y, 0);
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 28) red.push(Math.cos(a) * 14, 0.5, Math.sin(a) * 14);
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute("position", new THREE.Float32BufferAttribute(red, 3));
    beamGeo.setAttribute("aSeed", new THREE.Float32BufferAttribute(red.map((_, i) => (i % 3 === 1 ? red[i] / BEAM : 0)).filter((_, i) => i % 3 === 1), 1));
    const PIN = { red: new THREE.Color(...T.pin), chrome: new THREE.Color(...T.chromePin) };
    const redUniforms = { uProgress: uniforms.uProgress, uScale: uniforms.uScale, uTime: uniforms.uTime, uPin: { value: PIN[mark].clone() } };
    const redMat = new THREE.ShaderMaterial({ vertexShader: RED_VERT, fragmentShader: RED_FRAG, uniforms: redUniforms, transparent: true, depthWrite: false, depthTest: false });
    // Drawn after the map so the mark sits in front of the bridge dots.

    const pin = new THREE.Group();
    pin.position.copy(origin);
    pin.add(new THREE.Points(beamGeo, redMat));

    const lp = logoPoints(150, 1.1);
    const logoGeo = new THREE.BufferGeometry();
    logoGeo.setAttribute("position", new THREE.BufferAttribute(lp, 3));
    const seeds = new Float32Array(lp.length / 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = 0.55 + (lp[i * 3 + 1] / 80) * 0.3 + Math.random() * 0.1;
    logoGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
    const logo = new THREE.Points(logoGeo, redMat);
    logo.position.y = BEAM + 4;
    pin.add(logo);
    pin.renderOrder = 2;
    pin.traverse((o) => { o.renderOrder = 2; });

    // The chrome mercury mark: mirror metal whose reflections drift slowly, like liquid.
    const chromeMat = new THREE.MeshPhysicalMaterial({
      color: 0xf2f4f7, metalness: 1, roughness: 0.0,
      envMap: chromeEnvironment(renderer), envMapIntensity: 1.1, transparent: true,
    });
    liquid(chromeMat, uniforms.uTime);
    const chrome = new THREE.Mesh(chromeLogoGeometry(150), chromeMat);
    chrome.position.y = BEAM + 4;
    chrome.renderOrder = 3;
    pin.add(chrome);
    scene.add(pin);

    const showMark = (m: Mark) => {
      logo.visible = m === "red";
      chrome.visible = m === "chrome";
      redUniforms.uPin.value.copy(PIN[m]);
      if (reduced) requestAnimationFrame(frame);
    };
    showMark(mark);
    markListeners.push(showMark);

    // Camera: from the south-east, over PMG, looking across the bridges to Manhattan.
    const target = new THREE.Vector3(origin.x - 50, 40, origin.z - 30);
    const AZ = Math.atan2(0.42, 0.91); // offset direction in x (east), z (south)
    const view = { az: AZ, polar: 1.1, radius: 1150 };
    // Stations: where the camera sits for each step of the funnel after the intro. Each step of the
    // flow shows the same Dumbo from its own spot (baked stills now; a live fly-through is the next build).
    type Station = { az: number; polar: number; radius: number; t: [number, number, number] };
    const O = (dx: number, y: number, dz: number): [number, number, number] => [origin.x + dx, y, origin.z + dz];
    const STATIONS: Record<string, Station> = {
      high: { az: AZ, polar: 1.1, radius: 1150, t: O(-50, 40, -30) },
      towers: { az: AZ + 0.55, polar: 0.86, radius: 1020, t: O(-90, 40, -80) },
      studio: { az: AZ - 0.3, polar: 1.0, radius: 640, t: O(0, 50, 0) },
      orbit: { az: AZ + 0.8, polar: 1.04, radius: 520, t: O(0, 40, 0) },
      street: { az: AZ + 0.12, polar: 1.22, radius: 430, t: O(-20, 95, -20) },
      bridges: { az: AZ - 0.45, polar: 1.02, radius: 980, t: [-230, 41, -290] },
      river: { az: AZ + 2.75, polar: 1.14, radius: 980, t: [-60, 41, -260] },
    };
    let base: Station = STATIONS[params.get("station") ?? ""] ?? STATIONS.high;
    target.set(...base.t);
    const from = { az: AZ + 0.35, polar: 0.5, radius: 1900 };
    const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
    addEventListener("pointermove", (e) => {
      pointer.x = (e.clientX / innerWidth) * 2 - 1;
      pointer.y = (e.clientY / innerHeight) * 2 - 1;
    }, { passive: true });

    // Tags
    type Tag = { p: Place; el: HTMLDivElement; line: SVGLineElement; anchor: THREE.Vector3; head: THREE.Vector3; w: number; h: number; delay: number };
    const TIER_H = [0, 92, 58, 34];
    // Tap a spot: a card with what it is and how far it is from the studio (the client asked for spots you can tap).
    // Extra lines for the bridges come from PMG's own prep page.
    const MORE: Record<string, string> = {
      bkbridge: "Walk it back to Manhattan at sunset, after the shoot.",
      mbridge: "Framed between the buildings on Washington St. The shot everyone comes for.",
      pebble: "Under the Manhattan Bridge, on the water.",
    };
    const card = document.createElement("div");
    card.className = "spot"; card.hidden = true; card.setAttribute("role", "dialog");
    root.appendChild(card);
    let cardFor: HTMLElement | null = null;
    const closeCard = () => { card.hidden = true; cardFor?.setAttribute("aria-expanded", "false"); cardFor?.focus({ preventScroll: true }); cardFor = null; };
    function openCard(p: Place, from: HTMLElement) {
      const walk = Math.max(1, Math.round(Math.hypot(p.x - origin.x, p.z - origin.z) / 80));
      card.setAttribute("aria-label", p.name);
      card.innerHTML = `<button type="button" class="spot-x" aria-label="Close">Close</button>
        <p class="label">Dumbo · ${walk} min walk from PMG</p><h2></h2><p class="spot-l"></p>${MORE[p.id] ? `<p class="spot-m"></p>` : ""}
        <a class="go" href="${go.getAttribute("href")}">${go.innerHTML}</a>`;
      card.querySelector("h2")!.textContent = p.name;
      card.querySelector(".spot-l")!.textContent = p.line || "";
      if (MORE[p.id]) card.querySelector(".spot-m")!.textContent = MORE[p.id];
      card.querySelector(".spot-x")!.addEventListener("click", closeCard);
      const r = from.getBoundingClientRect();
      card.style.setProperty("--x", `${Math.min(innerWidth - 316, Math.max(12, r.left))}px`);
      card.style.setProperty("--y", `${Math.min(innerHeight - 260, r.bottom + 10)}px`);
      cardFor?.setAttribute("aria-expanded", "false");
      cardFor = from; from.setAttribute("aria-expanded", "true");
      card.hidden = false;
      card.querySelector<HTMLElement>(".spot-x")!.focus({ preventScroll: true });
      track("spot_open");
    }
    addEventListener("keydown", (e) => { if (e.key === "Escape" && !card.hidden) closeCard(); });
    addEventListener("pointerdown", (e) => { if (!card.hidden && !card.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".tag")) closeCard(); });

    const tags: Tag[] = places.filter((p) => p.id !== "pmg").map((p) => {
      const el = document.createElement("button") as unknown as HTMLDivElement;
      (el as unknown as HTMLButtonElement).type = "button";
      el.setAttribute("aria-expanded", "false");
      el.addEventListener("click", () => (cardFor === el ? closeCard() : openCard(p, el)));
      el.className = "tag";
      el.innerHTML = `<b></b>${p.line ? "<i></i>" : ""}`;
      el.querySelector("b")!.textContent = p.name;
      if (p.line) el.querySelector("i")!.textContent = p.line;
      tagLayer.appendChild(el);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      leaderLayer.appendChild(line);
      const y0 = p.lift ?? 0;
      const r = Math.hypot(p.x - origin.x, p.z - origin.z) / maxR;
      return { p, el, line, anchor: new THREE.Vector3(p.x, y0, p.z), head: new THREE.Vector3(p.x, y0 + TIER_H[p.tier], p.z), w: 0, h: 0, delay: Math.min(1, Math.pow(r, 0.8)) };
    });
    const measure = () => tags.forEach((t) => { t.w = t.el.offsetWidth; t.h = t.el.offsetHeight; });
    // Measure again once the fonts are in: sizes taken with the fallback font made tags collide (or not) at random.
    document.fonts?.ready.then(() => measure());

    const v = new THREE.Vector3();
    function project(p: THREE.Vector3, W: number, H: number) {
      v.copy(p).project(camera);
      return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H, behind: v.z > 1 };
    }

    const copyEl = root.querySelector(".copy") as HTMLElement;
    const topEl = root.querySelector(".top") as HTMLElement;
    function placeTags(progress: number) {
      const W = innerWidth, H = innerHeight;
      const keepOut = [copyEl, topEl].flatMap((el) => [...el.children].map((c) => c.getBoundingClientRect()));
      const logoTop = project(new THREE.Vector3(origin.x, BEAM + 85, origin.z), W, H);
      const logoBase = project(new THREE.Vector3(origin.x, BEAM, origin.z), W, H);
      const logoBot = project(new THREE.Vector3(origin.x, 0, origin.z), W, H);
      const half = Math.max(60, Math.abs(project(new THREE.Vector3(origin.x + 80, BEAM, origin.z), W, H).x - logoBot.x));
      keepOut.push(new DOMRect(logoTop.x - half, logoTop.y - 10, half * 2, logoBase.y - logoTop.y + 14));
      keepOut.push(new DOMRect(logoBase.x - 8, logoBase.y, 16, logoBot.y - logoBase.y + 10));
      const placed: DOMRect[] = [];
      const hit = (r: DOMRect) => [...keepOut, ...placed].some((o) => r.left < o.right + 8 && r.right > o.left - 8 && r.top < o.bottom + 6 && r.bottom > o.top - 6);
      // By tier; within a tier the one-line tags (the bridges) go first, so a two-line tag can't take their only spot.
      const order = [...tags].sort((a, b) => a.p.tier - b.p.tier || a.h - b.h);
      for (const t of order) {
        const a = project(t.anchor, W, H);
        const h = project(t.head, W, H);
        // Four places to try, in order: above the point on a stalk (right, left), then under the
        // street point itself (right, left). The first one that clears everything wins.
        const spots = [
          { x: h.x + 6, y: h.y - t.h, lx: h.x, ly: h.y },
          { x: h.x - t.w - 6, y: h.y - t.h, lx: h.x, ly: h.y },
          { x: a.x + 6, y: a.y + 4, lx: a.x, ly: a.y },
          { x: a.x - t.w - 6, y: a.y + 4, lx: a.x, ly: a.y },
        ];
        const ok = progress > t.delay * 0.65 + 0.42 && !a.behind && !h.behind;
        let pick: (typeof spots)[number] | null = null;
        if (ok) {
          for (const sp of spots) {
            const r = new DOMRect(sp.x, sp.y, t.w, t.h);
            if (sp.x > 8 && sp.x + t.w < W - 8 && sp.y > 8 && sp.y + t.h < H - 8 && !hit(r)) { pick = sp; placed.push(r); break; }
          }
        }
        t.el.classList.toggle("on", !!pick);
        if (pick) {
          t.el.style.transform = `translate(${pick.x.toFixed(1)}px, ${pick.y.toFixed(1)}px)`;
          t.el.classList.toggle("left", pick.x < pick.lx);
          const stalk = pick.ly !== a.y;
          t.line.setAttribute("x1", a.x.toFixed(1)); t.line.setAttribute("y1", a.y.toFixed(1));
          t.line.setAttribute("x2", pick.lx.toFixed(1)); t.line.setAttribute("y2", pick.ly.toFixed(1));
          t.line.style.opacity = stalk ? "1" : "0";
        } else t.line.style.opacity = "0";
      }
    }

    // Size
    let W = 0, H = 0;
    function resize() {
      W = innerWidth; H = innerHeight;
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      // Portrait: pull back so the river and both bridges still fit.
      const fit = Math.pow(Math.max(1, 1.35 / camera.aspect), 0.75);
      // Tall screens look more from above, so the map fills the height instead of the sky.
      const tall = Math.min(1, Math.max(0, (1.35 / camera.aspect - 1) / 2));
      view.az = base.az;
      view.polar = base.polar - 0.3 * tall * (base.polar / 1.1);
      view.radius = base.radius * (1 + (fit - 1) * (1 - 0.45 * tall));
      camera.updateProjectionMatrix();
      uniforms.uScale.value = H * dpr * 0.62;
      measure();
    }
    addEventListener("resize", resize);
    resize();

    // Warm the shaders behind the loader before the first visible frame.
    renderer.compile(scene, camera);

    // Wall clock in seconds; elapsed stands still while the tab is hidden.
    let last = performance.now(), elapsed = 0;
    const tick = () => { const n = performance.now(); const d = (n - last) / 1000; last = n; elapsed += Math.min(d, 0.1); return Math.min(d, 0.1); };
    const INTRO = 4.6;
    let t0: number | null = null;
    let running = true;
    let slow = 0, frames = 0;
    document.addEventListener("visibilitychange", () => {
      if (disposed) return;
      running = !document.hidden;
      if (running) { last = performance.now(); requestAnimationFrame(frame); }
    }, { signal });

    const ease = (x: number) => 1 - Math.pow(1 - x, 4);
    const sph = new THREE.Spherical();
    const yaw = new THREE.Quaternion();
    const Y = new THREE.Vector3(0, 1, 0);
    function frame() {
      if (disposed) return;
      if (!running) return;
      const dt = tick();
      const now = elapsed;
      if (t0 === null) t0 = now;
      const k = reduced ? 1 : Math.min(1, (now - t0) / INTRO);
      uniforms.uProgress.value = reduced ? 1 : Math.min(1, (now - t0) / (INTRO * 0.82));
      uniforms.uTime.value = reduced ? 0 : now;

      // Pointer is smoothed; losing it eases back, never snaps.
      pointer.sx += (pointer.x - pointer.sx) * Math.min(1, dt * 2.2);
      pointer.sy += (pointer.y - pointer.sy) * Math.min(1, dt * 2.2);
      const e = ease(k);
      const sway = reduced ? 0 : Math.sin(now * 0.12) * 0.05;
      sph.set(
        from.radius + (view.radius - from.radius) * e,
        from.polar + (view.polar - from.polar) * e + (reduced ? 0 : pointer.sy * 0.04),
        from.az + (view.az - from.az) * e + sway + (reduced ? 0 : pointer.sx * 0.06),
      );
      camera.position.setFromSpherical(sph).add(target);
      camera.lookAt(target);
      logo.quaternion.copy(camera.quaternion);
      if (chrome.visible) {
        // Faces the camera, turning a little either way so the reflections slide across it.
        const p = uniforms.uProgress.value;
        const ce = ease(Math.min(1, Math.max(0, (p - 0.35) / 0.5)));
        chrome.quaternion.copy(camera.quaternion).multiply(yaw.setFromAxisAngle(Y, reduced ? 0.18 : 0.18 + Math.sin(now * 0.35) * 0.22));
        chrome.position.y = BEAM + 4 + (1 - ce) * 40;
        chrome.scale.setScalar(0.82 + 0.18 * ce);
        chromeMat.opacity = ce;
        chromeMat.envMapRotation.set(0, reduced ? 0 : now * 0.12, 0);
      }
      renderer.render(scene, camera);
      placeTags(uniforms.uProgress.value);

      // Adaptive resolution: step down a quarter when frames run slow.
      frames++;
      if (dt > 1 / 40) slow++;
      if (frames === 45) {
        if (slow > 25 && dpr > 1) { dpr = Math.max(1, dpr - 0.25); renderer.setPixelRatio(dpr); resize(); }
        else if (slow < 3 && dpr < maxDpr) { dpr = Math.min(maxDpr, dpr + 0.25); renderer.setPixelRatio(dpr); resize(); }
        frames = 0; slow = 0;
      }
      if (!reduced || k < 1) requestAnimationFrame(frame);
    }

    // Test hook: step to a settled frame (used to bake the still and for checks).
    (window as unknown as { __invite: object }).__invite = {
      settle() { t0 = elapsed - INTRO * 2; },
      /** Jump the camera to a station (used to bake each step's backdrop). */
      station(name: string) { const s = STATIONS[name]; if (!s) return false; base = s; target.set(...s.t); from.az = s.az; from.polar = s.polar; from.radius = s.radius; resize(); return true; },
      replay() { t0 = null; if (reduced) requestAnimationFrame(frame); },
      setMark,
      mark: () => mark,
      tags: () => tags.filter((t) => t.el.classList.contains("on")).map((t) => t.p.id),
      dpr: () => dpr,
    };

    // The showcase page drives its frames by message (same origin only).
    addEventListener("message", (e) => {
      if (e.origin !== location.origin || typeof e.data !== "object" || !e.data) return;
      if (e.data.type === "pmg-mark") setMark(e.data.mark);
      if (e.data.type === "pmg-replay") { t0 = null; if (reduced) requestAnimationFrame(frame); }
    });

    ready();
    requestAnimationFrame(frame);
    if (reduced) addEventListener("resize", () => requestAnimationFrame(frame));
  }

  setMark(mark);
  void start();
  return () => { disposed = true; ac.abort(); disposeGL?.(); root.querySelectorAll(".spot").forEach((c) => c.remove()); };
}

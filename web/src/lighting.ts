import { Filter } from "pixi.js";

export interface LightParams {
  dir: [number, number]; // direction the light comes FROM (canvas vector; x right, y down)
  intensity: number; // 0..1
  warmth: number; // -1..1
  contrast: number; // ~0.5..1.8
  /** Gradient shape: directional (default), radial-in (bright center, e.g. spotlight),
   *  radial-out (bright edges, e.g. rim light), or even (flat overhead, no directional ramp). */
  mode?: "directional" | "radial-in" | "radial-out" | "even";
  /** Working-canvas contact-shadow character: softness (0 = hard edge … 1 = very soft) and
   *  opacity (shadow alpha 0..1). Hand-authored per preset so hard lights cast crisp dark
   *  shadows and soft lights cast diffuse faint ones. */
  shadow?: { softness: number; opacity: number };
}

export interface LightingPreset {
  id: string;
  label: string;
  prompt: string; // threaded to the final nano-banana bake (same fragments as the PS app)
  light: LightParams;
  swatch: string; // CSS background for the tile — a quick visual proxy for the look
  /** Hidden exposure offset applied to the composite sent to the final bake (NOT the on-screen
   *  canvas). Same units as the exposure slider. Falls back to BAKE_EXPOSURE_OFFSET when unset. */
  bakeExposure?: number;
}

/** Default hidden exposure offset applied to the reference image sent to the final bake.
 *  Per-preset overrides go on each preset's `bakeExposure`. */
export const BAKE_EXPOSURE_OFFSET = -0.7;

export const LIGHTING_PRESETS: LightingPreset[] = [
  {
    id: "bright-airy",
    label: "Bright & Airy",
    prompt: "soft even bright high-key lighting, minimal soft shadows, slightly warm, airy",
    light: { dir: [-0.7, -0.7], intensity: 0.25, warmth: 0.12, contrast: 1.0, shadow: { softness: 0.85, opacity: 0.18 } },
    bakeExposure: -0.8,
    swatch: "linear-gradient(180deg, #fffdf8, #f3ece1)",
  },
  {
    id: "soft-daylight",
    label: "Soft Daylight",
    prompt: "soft natural window daylight, gentle directional soft shadows, neutral-warm balance",
    light: { dir: [-0.6, -0.8], intensity: 0.3, warmth: 0.08, contrast: 1.05, shadow: { softness: 0.70, opacity: 0.24 } },
    bakeExposure: -0.8,
    swatch: "linear-gradient(135deg, #fbf8f0 30%, #d8d0c2)",
  },
  {
    id: "studio-white",
    label: "Studio White",
    prompt: "crisp clean neutral studio lighting, even illumination, minimal shadow",
    light: { dir: [0.7, -0.7], intensity: 0.2, warmth: 0.0, contrast: 1.1, shadow: { softness: 0.60, opacity: 0.20 } },
    bakeExposure: -0.8,
    swatch: "linear-gradient(180deg, #ffffff, #e9ebee)",
  },
  {
    id: "hard-flash",
    label: "Hard Flash",
    prompt: "hard direct on-camera flash, punchy defined shadows, high contrast, crisp highlights",
    light: { dir: [0, -1], intensity: 0.6, warmth: -0.05, contrast: 1.4, mode: "even", shadow: { softness: 0.08, opacity: 0.50 } },
    bakeExposure: 0.4,
    swatch: "radial-gradient(circle at 50% 35%, #ffffff, #b9bcc2 75%)",
  },
  {
    id: "warm-editorial",
    label: "Warm Editorial",
    prompt: "warm golden editorial lighting, soft directional, rich warm tones, magazine quality",
    light: { dir: [-0.7, -0.7], intensity: 0.4, warmth: 0.25, contrast: 1.15, shadow: { softness: 0.60, opacity: 0.28 } },
    swatch: "linear-gradient(135deg, #ffe7c2 20%, #c99a5b)",
  },
  {
    id: "moody",
    label: "Moody",
    prompt: "low-key dramatic lighting, deep soft shadows, moody atmosphere, directional",
    light: { dir: [-0.9, -0.4], intensity: 0.55, warmth: -0.05, contrast: 1.45, shadow: { softness: 0.55, opacity: 0.50 } },
    swatch: "linear-gradient(120deg, #6b6660 10%, #1f1d1b)",
  },
  {
    id: "golden-hour",
    label: "Golden Hour",
    prompt: "warm golden-hour sunlight, long soft directional shadows, rich amber tones",
    light: { dir: [-0.8, -0.5], intensity: 0.45, warmth: 0.35, contrast: 1.2, shadow: { softness: 0.65, opacity: 0.30 } },
    swatch: "linear-gradient(135deg, #ffd9a0, #d98a3d)",
  },
  {
    id: "cool-morning",
    label: "Cool Morning",
    prompt: "cool soft morning light, gentle bluish daylight, clean and fresh, soft shadows",
    light: { dir: [1, 0], intensity: 0.3, warmth: -0.2, contrast: 1.05, shadow: { softness: 0.70, opacity: 0.24 } },
    swatch: "linear-gradient(160deg, #eef4fb, #c3d2e2)",
  },
  {
    id: "overcast",
    label: "Overcast",
    prompt: "flat soft overcast daylight, even diffused illumination, minimal shadows, neutral tone",
    light: { dir: [-0.7, -0.7], intensity: 0.12, warmth: -0.03, contrast: 0.95, shadow: { softness: 0.95, opacity: 0.15 } },
    swatch: "linear-gradient(180deg, #dcdcdc, #c4c6c8)",
  },
  {
    id: "spotlight",
    label: "Spotlight",
    prompt: "focused overhead spotlight, bright center falling off to darker edges, dramatic vignette",
    light: { dir: [0, -1], intensity: 0.7, warmth: 0.05, contrast: 1.5, mode: "radial-in", shadow: { softness: 0.30, opacity: 0.45 } },
    bakeExposure: -0.8,
    swatch: "radial-gradient(circle at 50% 40%, #fffdf5, #4a4742 80%)",
  },
  {
    id: "pastel-soft",
    label: "Pastel Soft",
    prompt: "soft pastel high-key lighting, airy and gentle, low contrast, delicate soft shadows",
    light: { dir: [0.7, -0.7], intensity: 0.2, warmth: 0.15, contrast: 0.9, shadow: { softness: 0.90, opacity: 0.16 } },
    swatch: "linear-gradient(135deg, #ffeef2, #fdf3e0)",
  },
  {
    id: "sunset",
    label: "Sunset",
    prompt: "warm sunset lighting, deep golden-orange glow, soft directional, cozy atmosphere",
    light: { dir: [-0.85, -0.5], intensity: 0.5, warmth: 0.4, contrast: 1.25, shadow: { softness: 0.60, opacity: 0.32 } },
    swatch: "linear-gradient(135deg, #ffc6a3, #d56b8a)",
  },
  {
    id: "softbox",
    label: "Softbox",
    prompt: "soft even studio softbox lighting, gentle wraparound shadows, clean neutral tone",
    light: { dir: [-0.3, -0.9], intensity: 0.28, warmth: 0.03, contrast: 1.05, shadow: { softness: 0.80, opacity: 0.22 } },
    bakeExposure: -0.8,
    swatch: "linear-gradient(160deg, #fbfbf9, #dadcde)",
  },
  {
    id: "candlelight",
    label: "Candlelight",
    prompt: "warm candlelight glow, soft flickering amber light, low intensity, cozy shadows",
    light: { dir: [-0.7, -0.6], intensity: 0.4, warmth: 0.45, contrast: 1.2, shadow: { softness: 0.60, opacity: 0.40 } },
    swatch: "linear-gradient(135deg, #ffce8a, #8a4a1e)",
  },
  {
    id: "blue-hour",
    label: "Blue Hour",
    prompt: "cool blue-hour twilight, soft dim bluish light, calm muted tones",
    light: { dir: [-0.7, -0.7], intensity: 0.25, warmth: -0.3, contrast: 1.0, shadow: { softness: 0.80, opacity: 0.20 } },
    bakeExposure: -0.8,
    swatch: "linear-gradient(160deg, #b9c6dd, #4f5f7a)",
  },
  {
    id: "noir",
    label: "Noir",
    prompt: "high-contrast dramatic noir lighting, deep blacks, hard directional light",
    light: { dir: [-0.9, -0.3], intensity: 0.65, warmth: -0.08, contrast: 1.55, shadow: { softness: 0.10, opacity: 0.55 } },
    bakeExposure: -0.8,
    swatch: "linear-gradient(120deg, #c9c9c9 8%, #111)",
  },
  {
    id: "daylight",
    label: "Daylight",
    prompt: "balanced neutral daylight, natural even illumination, true-to-life tone",
    light: { dir: [0.7, -0.7], intensity: 0.3, warmth: 0.0, contrast: 1.05, shadow: { softness: 0.60, opacity: 0.28 } },
    bakeExposure: -0.8,
    swatch: "linear-gradient(180deg, #fdfefe, #dde6ec)",
  },
  {
    id: "amber-glow",
    label: "Amber Glow",
    prompt: "warm amber ambient glow, soft enveloping warm light, gentle shadows",
    light: { dir: [-0.6, -0.7], intensity: 0.38, warmth: 0.5, contrast: 1.1, shadow: { softness: 0.80, opacity: 0.22 } },
    swatch: "linear-gradient(135deg, #ffd98f, #c77a2a)",
  },
  {
    id: "high-key",
    label: "High Key",
    prompt: "very bright high-key lighting, near shadowless, light and clean, minimal contrast",
    light: { dir: [-0.7, -0.7], intensity: 0.18, warmth: 0.06, contrast: 0.85, shadow: { softness: 0.95, opacity: 0.12 } },
    bakeExposure: -0.8,
    swatch: "linear-gradient(180deg, #ffffff, #f4f5f6)",
  },
  // --- Professional setups (researched) ---
  {
    id: "key-fill-45",
    label: "45° Key + Fill",
    prompt:
      "soft 45-degree key light with gentle fill on the opposite side, balanced directional " +
      "shadows, natural controlled product lighting",
    light: { dir: [-0.7, -0.7], intensity: 0.4, warmth: 0.0, contrast: 1.15, shadow: { softness: 0.60, opacity: 0.10 } },
    swatch: "linear-gradient(135deg, #f4f2ec, #b9b6ad)",
  },
  {
    id: "raking",
    label: "Raking Light",
    prompt:
      "low raking side light grazing across the surface at a glancing angle, long defined " +
      "shadows that reveal texture, dramatic and tactile",
    light: { dir: [-0.95, -0.18], intensity: 0.62, warmth: 0.05, contrast: 1.4, shadow: { softness: 0.20, opacity: 0.42 } },
    swatch: "linear-gradient(100deg, #efe9dc 15%, #4f4a40)",
  },
  {
    id: "window",
    label: "Window Light",
    prompt:
      "soft directional daylight from a window on one side, gentle cool-neutral tone, natural " +
      "soft shadows falling away from the window",
    light: { dir: [-0.9, -0.35], intensity: 0.32, warmth: -0.08, contrast: 1.05, shadow: { softness: 0.70, opacity: 0.26 } },
    swatch: "linear-gradient(110deg, #eef2f6, #cdd4da)",
  },
  {
    id: "beauty-dish",
    label: "Beauty Dish",
    prompt:
      "crisp beauty-dish lighting from above the subject, punchy clean illumination, smooth but " +
      "defined shadows with fast falloff",
    light: { dir: [-0.15, -0.95], intensity: 0.5, warmth: 0.0, contrast: 1.3, shadow: { softness: 0.35, opacity: 0.34 } },
    swatch: "radial-gradient(circle at 50% 30%, #ffffff, #c9ccd0 85%)",
  },
  {
    id: "chiaroscuro",
    label: "Chiaroscuro",
    prompt:
      "chiaroscuro lighting, a single warm side light falling into deep shadow with negative fill, " +
      "sculptural and painterly, premium still-life mood",
    light: { dir: [-0.82, -0.45], intensity: 0.72, warmth: 0.1, contrast: 1.45, shadow: { softness: 0.20, opacity: 0.55 } },
    swatch: "linear-gradient(115deg, #d9c3a2 8%, #161310)",
  },
];

// Per-preset default tone [highlight, shadow, exposure]. Selecting a tile snaps the sliders
// to these; the user can then adjust them. Falls back to neutral defaults.
const PRESET_TONE: Record<string, [number, number, number]> = {
  "bright-airy": [0.7, 0.6, 0.95],
  "soft-daylight": [0.55, 0.85, 1.03],
  "studio-white": [0.5, 0.7, 1.0],
  "hard-flash": [0.7, 1.4, 1.0],
  "warm-editorial": [0.6, 1.1, 0.96],
  moody: [0.5, 1.5, 0.81],
  "golden-hour": [0.6, 1.05, 0.91],
  "cool-morning": [0.55, 0.85, 1.0],
  overcast: [0.4, 0.7, 1.5],
  spotlight: [0.7, 1.5, 0.7],
  "pastel-soft": [0.8, 0.55, 1.0],
  sunset: [0.55, 1.16, 0.89],
  softbox: [0.5, 0.8, 0.98],
  candlelight: [0.55, 1.65, 0.81],
  "blue-hour": [0.45, 1.1, 0.92],
  noir: [0.55, 1.6, 0.79],
  daylight: [0.55, 1.0, 1.0],
  "amber-glow": [0.6, 1.0, 1.0],
  "high-key": [0.8, 0.4, 1.1],
  "key-fill-45": [0.55, 0.6, 0.95],
  raking: [0.6, 1.4, 0.81],
  window: [0.55, 0.9, 1.03],
  "beauty-dish": [0.65, 0.99, 0.76],
  chiaroscuro: [0.29, 1.3, 0.89],
};

export function presetTone(id: string): { highlight: number; shadow: number; exposure: number } {
  const t = PRESET_TONE[id] ?? [0.55, 1.0, 1.0];
  return { highlight: t[0], shadow: t[1], exposure: t[2] };
}

// In-depth, photographically-grounded description of each preset's look, sent to the final
// nano-banana bake so the relight goes beyond the short label. Describes the light's quality
// (hard/soft), contrast, color temperature, and — critically — its SHADOW CHARACTER, so a
// preset like Hard Flash renders crisp dark shadows rather than the generic soft contact shadow.
const PRESET_BAKE: Record<string, string> = {
  "bright-airy":
    "Bright high-key daylight in the airy lifestyle/food-editorial tradition: abundant soft diffused " +
    "light, gently open shadows with very soft edges, clean bright whites, a faint warm cast, and no harsh hotspots.",
  "soft-daylight":
    "Soft natural window daylight: one broad diffused source, gentle directional shadows with soft edges, " +
    "a neutral-to-slightly-warm balance, realistic and unfussy.",
  "studio-white":
    "Crisp neutral studio lighting on a clean white set: even, well-filled illumination, minimal shallow " +
    "shadows, accurate true-white balance — catalog-clean and product-accurate.",
  "hard-flash":
    "Direct on-camera / bare-bulb flash: a single HARD frontal-overhead source producing punchy, sharply " +
    "DEFINED dark shadows that hug each object, high contrast, and a slightly cool cast — the harsh " +
    "'flash-on' snapshot aesthetic of streetwear and modern product editorials. CRITICAL — SPECULAR " +
    "HOTSPOTS: on every glossy, wet, plastic, glass, or metallic surface, render a bright, hard-edged " +
    "specular highlight — a near-mirror reflection of the flash — concentrated into a tight hotspot that " +
    "CLIPS to pure white at its core and follows the object's curvature (e.g. a bright vertical highlight " +
    "streak running down a bottle, tube, or jar). These blown-out direct-flash speculars must be clearly " +
    "present on the product; do not diffuse them into a soft, even sheen.",
  "warm-editorial":
    "Warm magazine-editorial lighting: a soft directional key from one side, rich warm midtones, controlled " +
    "contrast, smooth tonal gradients and tasteful soft-edged shadows — polished and aspirational.",
  moody:
    "Low-key dramatic lighting: a single restrained source with large areas falling into deep, soft-edged " +
    "shadow, very little fill, muted cool-neutral tone — atmospheric and intimate.",
  "golden-hour":
    "Warm low-sun golden-hour light: a long, low directional beam casting long soft-edged shadows across the " +
    "surface, with rich amber/honey tones and a gentle glow.",
  "cool-morning":
    "Cool early-morning daylight: soft, slightly crisp bluish light, gentle soft shadows, fresh and clean " +
    "with a calm cool-neutral cast.",
  overcast:
    "Flat overcast daylight: heavily diffused skylight from above, very soft and nearly shadowless, even " +
    "low-contrast illumination, neutral and faintly cool.",
  spotlight:
    "Focused overhead spotlight: a bright concentrated pool on the subject falling off quickly to darker " +
    "edges with a dramatic vignette, a crisp central highlight and defined shadows beneath the subject — theatrical.",
  "pastel-soft":
    "Delicate pastel high-key lighting: very soft, airy, low-contrast light, pale tints and gentle " +
    "barely-there soft shadows — light, dreamy, and feminine.",
  sunset:
    "Warm sunset lighting: a low directional source with a deep golden-orange glow, soft long shadows, and " +
    "cozy saturated warm tones grading toward dusky shadow.",
  softbox:
    "A large studio softbox close to the subject: a broad diffused source giving soft wraparound shadows with " +
    "smooth falloff and a clean neutral balance — the controlled signature of product studios.",
  candlelight:
    "Warm candlelight: a small, low, soft amber source that pools and falls quickly into warm shadow — cozy, " +
    "flickering and intimate, with a deep warm color temperature.",
  "blue-hour":
    "Cool blue-hour twilight: soft, dim, bluish ambient light with low contrast and calm muted tones — the " +
    "quiet glow just after sunset.",
  noir:
    "High-contrast film-noir lighting: a HARD directional source, deep crushed blacks, bright defined " +
    "highlights and strong hard-edged shadows — stark and graphic.",
  daylight:
    "Balanced neutral daylight: natural even illumination, true-to-life color, moderate soft shadows — an " +
    "honest, realistic look.",
  "amber-glow":
    "Warm amber ambient glow: a soft enveloping warm light with no harsh source, gentle diffuse shadows, and " +
    "a cozy golden tone throughout.",
  "high-key":
    "Very bright high-key lighting: near-shadowless with abundant fill, light clean tones and minimal " +
    "contrast — the bright, optimistic beauty/e-commerce white look.",
  "key-fill-45":
    "Classic 45-degree key with fill: a soft key roughly 45° to one side balanced by gentle fill opposite, " +
    "giving directional shadows of moderate, controlled depth — natural product lighting.",
  raking:
    "Low raking side light grazing across the surface at a glancing angle: long, sharply DEFINED shadows that " +
    "reveal surface texture and relief — dramatic and tactile.",
  window:
    "Soft directional window daylight from one side: a broad gentle source with soft shadows falling away " +
    "from the window and a cool-neutral natural tone.",
  "beauty-dish":
    "A beauty dish placed above the subject: crisp yet smooth light with fast falloff, clean punchy " +
    "illumination and defined-but-not-harsh shadows — the polished beauty look.",
  chiaroscuro:
    "Chiaroscuro still-life lighting: a single warm side light falling rapidly into deep shadow with negative " +
    "fill, sculptural high contrast and hard shadow transitions — painterly and premium.",
};

/** Describe where the light comes FROM and which way shadows fall, derived from the preset's
 *  light vector. The working canvas offsets each shadow by -dir (see Scene.syncShadows), so
 *  shadows fall toward -dir; we report that same direction so the bake matches the composite. */
function describeLightDirection(dir: [number, number], mode?: LightParams["mode"]): string {
  const [x, y] = dir;
  const compass = (cx: number, cy: number): string => {
    const h = Math.abs(cx) < 0.33 ? "" : cx < 0 ? "left" : "right";
    const v = Math.abs(cy) < 0.33 ? "" : cy < 0 ? "top" : "bottom";
    if (v && h) return `${v}-${h}`;
    return v || h || "center";
  };
  const shadowDir = compass(-x, -y); // shadows fall opposite the light source
  // Clock bearing of the shadow direction (12 = top/back, 3 = right, 6 = foreground, 9 = left).
  let deg = (Math.atan2(-x, y) * 180) / Math.PI; // (-x, -y) vector, measured CW from 12 o'clock
  if (deg < 0) deg += 360;
  let hour = Math.round(deg / 30);
  if (hour === 0) hour = 12;

  // Overhead flash and centered spotlights: steep, near-overhead light → short shadows.
  if (mode === "even" || mode === "radial-in") {
    const drift = shadowDir === "center" ? "the foreground" : shadowDir;
    return (
      `The light is almost directly overhead, so shadows are SHORT and sit tight beneath each object, ` +
      `drifting only slightly toward ${drift}. Keep shadows short and directly under each object to match ` +
      `the layout image — do NOT cast long side shadows.`
    );
  }

  const fromDir = compass(x, y);
  const rake = Math.abs(x) / (Math.abs(x) + Math.abs(y) || 1); // 0 = overhead, 1 = grazing
  const elevation =
    rake < 0.3
      ? "at a high, steep angle, so shadows are short"
      : rake < 0.6
        ? "at a moderate angle, so shadows have medium length"
        : "at a low, grazing angle, so shadows are long and raking";
  return (
    `The key light comes from the ${fromDir} ${elevation}. SHADOW DIRECTION IS CRITICAL: every product ` +
    `and prop MUST cast its shadow toward the ${shadowDir} (roughly the ${hour} o'clock direction), at this ` +
    `exact angle, exactly matching the direction of the shadows already in the layout image. Use this one ` +
    `consistent shadow direction for every object — do NOT invent a different light angle or direction.`
  );
}

/** Explicit white-balance / color-temperature instruction derived from the preset's warmth,
 *  so the bake nails the intended warm/cool cast instead of guessing. */
function whiteBalancePhrase(warmth: number): string {
  if (warmth >= 0.4)
    return "WHITE BALANCE: very warm, ~2800–3200K — a rich golden/amber cast throughout.";
  if (warmth >= 0.2)
    return "WHITE BALANCE: warm, ~3500–4000K — a clear golden, sun-warmed cast.";
  if (warmth >= 0.05)
    return "WHITE BALANCE: slightly warm, ~4800–5200K — gently warm of neutral.";
  if (warmth > -0.05) return "WHITE BALANCE: neutral daylight, ~5500K — true, accurate whites.";
  if (warmth >= -0.2) return "WHITE BALANCE: cool, ~6500K — clean, crisp, slightly blue.";
  return "WHITE BALANCE: cold, ~7000–7500K — a distinctly cool, bluish cast.";
}

/** Full lighting instruction for the final bake: the in-depth look description, the explicit
 *  light/shadow direction (live dir if provided), and an explicit white-balance target. */
export function lightingBakeInstruction(preset: LightingPreset, dir?: [number, number]): string {
  const desc = PRESET_BAKE[preset.id] ?? preset.prompt;
  // Direction first — it is the most important thing for the bake to honor. `dir` lets the caller
  // pass the LIVE light direction (the dial may have rotated it away from the preset default).
  return `${describeLightDirection(dir ?? preset.light.dir, preset.light.mode)} ${desc} ${whiteBalancePhrase(preset.light.warmth)}`;
}

/** Color gels — a duotone tint (shadow color → highlight color) layered over the scene. */
export interface GelPreset {
  id: string;
  label: string;
  hi: [number, number, number]; // tint for highlights
  lo: [number, number, number]; // tint for shadows
  strength: number; // 0..1
  swatch: string;
}

export const GEL_PRESETS: GelPreset[] = [
  { id: "none", label: "None", hi: [1, 1, 1], lo: [1, 1, 1], strength: 0, swatch: "linear-gradient(135deg,#3a3a3a,#3a3a3a)" },
  { id: "teal-orange", label: "Teal / Orange", hi: [1, 0.62, 0.32], lo: [0.2, 0.55, 0.6], strength: 0.5, swatch: "linear-gradient(135deg,#2f8c99,#ff9e52)" },
  { id: "cyber", label: "Cyber", hi: [1, 0.3, 0.8], lo: [0.2, 0.8, 1], strength: 0.5, swatch: "linear-gradient(135deg,#33ccff,#ff4dcc)" },
  { id: "rose", label: "Rose", hi: [1, 0.72, 0.72], lo: [0.82, 0.5, 0.58], strength: 0.4, swatch: "linear-gradient(135deg,#d27f94,#ffb8b8)" },
  { id: "emerald", label: "Emerald", hi: [0.72, 1, 0.82], lo: [0.1, 0.5, 0.35], strength: 0.45, swatch: "linear-gradient(135deg,#1a8059,#b6ffd2)" },
  { id: "ultraviolet", label: "Ultraviolet", hi: [0.82, 0.62, 1], lo: [0.35, 0.2, 0.7], strength: 0.45, swatch: "linear-gradient(135deg,#5a33b3,#d1b3ff)" },
  { id: "sunset-duo", label: "Sunset", hi: [1, 0.5, 0.2], lo: [0.4, 0.2, 0.6], strength: 0.5, swatch: "linear-gradient(135deg,#66339a,#ff8033)" },
  { id: "sepia", label: "Sepia", hi: [1, 0.86, 0.62], lo: [0.5, 0.4, 0.3], strength: 0.45, swatch: "linear-gradient(135deg,#80664d,#ffdb9e)" },
  { id: "mint", label: "Mint", hi: [0.82, 1, 0.9], lo: [0.3, 0.7, 0.6], strength: 0.4, swatch: "linear-gradient(135deg,#4db399,#d1ffe6)" },
  { id: "bubblegum", label: "Bubblegum", hi: [1, 0.6, 0.85], lo: [0.4, 0.6, 1], strength: 0.5, swatch: "linear-gradient(135deg,#6699ff,#ff99d9)" },
  { id: "infrared", label: "Infrared", hi: [1, 0.3, 0.4], lo: [0.3, 0.4, 1], strength: 0.5, swatch: "linear-gradient(135deg,#4d66ff,#ff4d66)" },
  { id: "acid", label: "Acid", hi: [0.85, 1, 0.2], lo: [0.2, 0.7, 0.3], strength: 0.45, swatch: "linear-gradient(135deg,#33b34d,#d9ff33)" },
  { id: "gold-teal", label: "Gold / Teal", hi: [1, 0.78, 0.35], lo: [0.15, 0.5, 0.55], strength: 0.5, swatch: "linear-gradient(135deg,#26808c,#ffc759)" },
];

// A screen-space directional relight: brighter toward the light source, plus warmth
// and contrast. Approximate (not physically based) — for realtime working feedback.
const FRAG = `
precision mediump float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform vec2 uLightDir;
uniform float uIntensity;
uniform float uWarmth;
uniform float uContrast;
uniform float uHighlight; // how much the lit side brightens
uniform float uShadow;    // how much the away side darkens
uniform float uExposure;  // overall brightness gain (1.0 = unchanged)
uniform float uMode;      // 0 = directional, 1 = radial-in (center bright), 2 = radial-out (edges bright)
uniform vec3 uGelHi;      // gel color applied to highlights
uniform vec3 uGelLo;      // gel color applied to shadows (duotone when different)
uniform float uGelStrength; // 0 = no gel

void main(void) {
  vec4 c = texture2D(uSampler, vTextureCoord);
  vec2 p = vTextureCoord - 0.5;
  float grad;
  if (uMode < 0.5) {
    vec2 ld = normalize(uLightDir + vec2(0.0001));
    grad = clamp(dot(p, ld) + 0.5, 0.0, 1.0);      // higher toward the light
  } else if (uMode < 2.5) {
    float rn = clamp(length(p) / 0.7071, 0.0, 1.0); // 0 at center, 1 at corners
    grad = uMode < 1.5 ? (1.0 - rn) : rn;           // radial-in (center) vs radial-out (edges)
  } else {
    grad = 0.5;                                     // even (flat, no spatial ramp)
  }
  float bright = uIntensity * uHighlight;          // lit-side lift (user-controlled)
  float dark = uIntensity * uShadow;               // away-side darkening (user-controlled)
  // Even mode has no lit/away ramp — its look comes from exposure/contrast/warmth only.
  float lightFactor = uMode > 2.5 ? 1.0 : mix(1.0 - dark, 1.0 + bright, grad);
  vec3 rgb = c.rgb * lightFactor;                       // multiplicative (premult-safe)
  rgb = (rgb - 0.5 * c.a) * uContrast + 0.5 * c.a;      // contrast about mid (premult-aware)
  rgb.r += uWarmth * 0.32 * c.a;                        // warm/cool tint (pronounced)
  rgb.b -= uWarmth * 0.32 * c.a;
  rgb *= uExposure;                                     // overall brightness gain
  if (uGelStrength > 0.0) {                             // colored gel (duotone by luminance)
    float gluma = clamp(dot(rgb, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
    vec3 gel = mix(uGelLo, uGelHi, gluma);
    rgb = mix(rgb, rgb * gel, uGelStrength);
  }
  gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), c.a);
}
`;

export class RelightFilter extends Filter {
  constructor() {
    super(undefined, FRAG, {
      uLightDir: [0, -1],
      uIntensity: 0.35,
      uWarmth: 0.1,
      uContrast: 1.05,
      uHighlight: 0.55, // default lit-side lift
      uShadow: 1.0, // default away-side darkening
      uExposure: 1.0, // default overall gain (unchanged)
      uMode: 0, // directional
      uGelHi: [1, 1, 1],
      uGelLo: [1, 1, 1],
      uGelStrength: 0,
    });
    // Map the gradient over the FULL sprite (not just the on-screen region), so radial
    // lighting stays centered on the document regardless of zoom/pan/viewport aspect.
    this.autoFit = false;
  }
  setParams(p: LightParams) {
    this.uniforms.uLightDir = [p.dir[0], p.dir[1]];
    this.uniforms.uIntensity = p.intensity;
    this.uniforms.uWarmth = p.warmth;
    this.uniforms.uContrast = p.contrast;
    this.uniforms.uMode =
      p.mode === "radial-in" ? 1 : p.mode === "radial-out" ? 2 : p.mode === "even" ? 3 : 0;
  }
  setDir(x: number, y: number) {
    this.uniforms.uLightDir = [x, y];
  }
  setIntensity(v: number) {
    this.uniforms.uIntensity = v;
  }
  setWarmth(v: number) {
    this.uniforms.uWarmth = v;
  }
  setContrast(v: number) {
    this.uniforms.uContrast = v;
  }
  setHighlight(v: number) {
    this.uniforms.uHighlight = v;
  }
  setShadow(v: number) {
    this.uniforms.uShadow = v;
  }
  setExposure(v: number) {
    this.uniforms.uExposure = v;
  }
  setGel(hi: [number, number, number], lo: [number, number, number], strength: number) {
    this.uniforms.uGelHi = hi;
    this.uniforms.uGelLo = lo;
    this.uniforms.uGelStrength = strength;
  }
}

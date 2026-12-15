import { fal } from "@fal-ai/client";
import {
  type GenerateBackgroundInput,
  type IntegrateProductInput,
  type GeneratePropInput,
  type GenerateGoboInput,
  type ImageResult,
  type Renderer,
  NotImplementedError,
} from "./Renderer.js";

// fal.ai renderer (SPEC §6). Single provider for both the realtime preview model
// and the Nano Banana / Gemini final model, behind one FAL_KEY.
//
// NOTE: model ids change — verify current ids at https://fal.ai/models and override
// via env if needed. nano-banana-2 has a text-to-image base endpoint and an /edit
// endpoint; calls that pass input image(s) use /edit, pure text-to-image uses base.
const NANO_BANANA_MODEL = process.env.FAL_NANO_BANANA_MODEL ?? "fal-ai/nano-banana-2";
const NANO_BANANA_EDIT_MODEL =
  process.env.FAL_NANO_BANANA_EDIT_MODEL ?? "fal-ai/nano-banana-2/edit";
// Background-removal model — turns a generated prop into a transparent PNG.
const BG_REMOVAL_MODEL = process.env.FAL_BG_REMOVAL_MODEL ?? "fal-ai/birefnet/v2";

// Appended when a custom lighting reference image is supplied (M3+).
const LIGHTING_REF_CLAUSE =
  " Match the lighting (direction, color temperature, intensity) of the provided lighting " +
  "reference image; do not copy its content or objects.";

const GEL_REF_CLAUSE =
  " One of the provided images is a flat two-color gradient swatch — it is a COLOR REFERENCE ONLY " +
  "(the colored lighting gels to apply), NOT scene content: do not place it in the scene or treat " +
  "it as an object. Sample its colors and grade the scene's lighting as if lit through gels of those colors.";

// Aspect ratios nano-banana-2 supports (excluding the extreme strip ratios that
// never match a real canvas). Used to map a requested w/h to the nearest value.
const SUPPORTED_ASPECT_RATIOS: Array<[string, number]> = [
  ["21:9", 21 / 9],
  ["16:9", 16 / 9],
  ["3:2", 3 / 2],
  ["4:3", 4 / 3],
  ["5:4", 5 / 4],
  ["1:1", 1],
  ["4:5", 4 / 5],
  ["3:4", 3 / 4],
  ["2:3", 2 / 3],
  ["9:16", 9 / 16],
];

/** Map a requested width/height to the closest supported aspect_ratio string. */
function nearestAspectRatio(width?: number, height?: number): string {
  if (!width || !height) return "1:1";
  const r = width / height;
  let best = "1:1";
  let bestDiff = Infinity;
  for (const [name, val] of SUPPORTED_ASPECT_RATIOS) {
    const diff = Math.abs(Math.log(r) - Math.log(val)); // log space = perceptual closeness
    if (diff < bestDiff) {
      bestDiff = diff;
      best = name;
    }
  }
  return best;
}

/** True if a fal error is the (often transient) "model returned no image" case. */
function isNoMediaError(err: any): boolean {
  const detail = err?.body?.detail;
  return Array.isArray(detail) && detail.some((d) => d?.type === "no_media_generated");
}

/** fal.subscribe with a retry on no_media_generated (nano-banana sometimes returns
 *  no image transiently). Other errors propagate immediately. */
async function subscribeWithRetry(model: string, input: any, attempts = 2): Promise<any> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fal.subscribe(model, { input });
    } catch (err) {
      lastErr = err;
      if (!isNoMediaError(err)) throw err;
    }
  }
  throw lastErr;
}

/** Convert a fal image result (URL or inline data) into base64 PNG bytes. */
async function toBase64(image: { url?: string }): Promise<string> {
  if (!image?.url) {
    throw new Error("fal returned no image url");
  }
  // fal returns either an https URL or a data URI; fetch handles both.
  const res = await fetch(image.url);
  if (!res.ok) {
    throw new Error(`failed to fetch generated image: ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.toString("base64");
}

export class FalRenderer implements Renderer {
  constructor(falKey: string) {
    fal.config({ credentials: falKey });
  }

  async generateBackground(input: GenerateBackgroundInput): Promise<ImageResult> {
    // A straight-down flat surface, no subject — the product is composited on top in
    // Photoshop. Force a true top-down texture (not a room/scene with walls/horizon).
    const prompt =
      "A seamless flat-lay background photographed from directly overhead, top-down with the " +
      "camera pointing straight down at the surface. The frame is filled edge to edge with one " +
      "clean, flat tabletop/backdrop surface — a styling background for product photography, " +
      `empty and ready for products to be placed on top. Surface: ${input.prompt}.` +
      (input.lighting ? ` Lighting: ${input.lighting}.` : "");

    const aspect_ratio = nearestAspectRatio(input.size?.width, input.size?.height);
    const resolution = input.resolution ?? "2K";

    // Look/feel refs + an optional lighting reference both make this image-conditioned.
    const imageUrls = [...(input.refs ?? []), ...(input.lightingRef ? [input.lightingRef] : [])];
    const useEdit = imageUrls.length > 0;
    const model = useEdit ? NANO_BANANA_EDIT_MODEL : NANO_BANANA_MODEL;

    // When a background reference is supplied, replicate its look — not its content.
    const refClause =
      input.refs && input.refs.length > 0
        ? " Match the overall look, surface, material, color palette, and style of the provided " +
          "reference image — but do NOT copy any subjects, products, objects, or text from it; " +
          "produce only the empty styling surface."
        : "";

    const result = await subscribeWithRetry(model, {
      prompt: prompt + refClause + (input.lightingRef ? LIGHTING_REF_CLAUSE : ""),
      aspect_ratio,
      resolution,
      ...(useEdit ? { image_urls: imageUrls } : {}),
    });

    // fal nano-banana models return { data: { images: [{ url }] } }.
    const images = (result as any)?.data?.images;
    if (!Array.isArray(images) || images.length === 0) {
      throw new Error("fal returned no images");
    }
    return { imageBase64: await toBase64(images[0]) };
  }

  async generateGobo(input: GenerateGoboInput): Promise<ImageResult> {
    // A full-frame black-and-white lighting mask that gets multiplied over the flat-lay scene.
    // Frame it by use-case + scale so nano-banana sizes the pattern to a tabletop scene, and keep
    // it free of specific pattern examples (e.g. "window"/"foliage") so it doesn't bias the user's
    // own description. No background removal — this is a full-frame mask, not a cutout.
    const prompt =
      "A high-contrast black-and-white gobo lighting mask for flat-lay product photography — the " +
      "mask that will be multiplied over a top-down (bird's-eye) tabletop scene to cast patterned " +
      "shadows across the surface, products, and props. Shown as a flat overlay that fills the frame " +
      "edge to edge. This is a SHADOW MAP: the subject described below is an OPAQUE OBJECT that BLOCKS " +
      "light, so render the SHADOW IT CASTS as SOLID BLACK shapes on a PURE WHITE background — black = " +
      "shadow where the object blocks the light, white = open light passing through the gaps around it. " +
      "Draw the dark cast shadow of the object, NOT a brightly-lit picture of the object; the object's " +
      "silhouette must be the BLACK region, never the white region. Grayscale only — no color, no " +
      "text, no borders. Scale the pattern to the scene: the shadow shapes should read at the scale of " +
      "light falling across a styled tabletop arrangement — several distinct shapes spanning the frame " +
      "(roughly a handful across its width), not microscopic texture and not one single giant shape. " +
      `Render the clean, high-contrast cast shadow of: ${input.prompt}.`;

    const result = await subscribeWithRetry(NANO_BANANA_MODEL, {
      prompt,
      aspect_ratio: nearestAspectRatio(input.size?.width, input.size?.height),
      resolution: input.resolution ?? "2K",
    });

    const images = (result as any)?.data?.images;
    if (!Array.isArray(images) || images.length === 0) {
      throw new Error("fal returned no images");
    }
    return { imageBase64: await toBase64(images[0]) };
  }

  async integrateProduct(input: IntegrateProductInput): Promise<ImageResult> {
    // Relight/integrate the placed products into the scene, preserving their details.
    // image_urls[0] = current composite (encodes placement/lighting); the remaining images
    // are the authoritative product/prop references. SPEC §3 (the heart). nano-banana
    // accepts up to 14 inputs and treats the earliest as highest fidelity, so we send the
    // composite first, then products, then props, capped at 14.
    const refs = (input.references ?? []).filter((r) => r && r.url);

    // Identify each reference by its layer name so the bake knows what each image is
    // (composite is image #1, refs start at #2). Identification only — no material/shadow hints.
    const labelled = refs.filter((r) => r.label && r.label.trim());
    const elements = labelled.length
      ? " The reference images, in order, are: " +
        refs
          .map((r, i) => `image ${i + 2} = ${r.label?.trim() || "an item"}`)
          .join("; ") +
        "."
      : "";

    // Shared blocks used by both the single-image and multi-reference prompts.
    const angle =
      "LIGHT & SHADOW ANGLE (TOP PRIORITY): " +
      (input.lighting ? `${input.lighting} ` : "") +
      "Relight the product and every prop with this one consistent lighting setup, and make EVERY shadow " +
      "fall at exactly this angle and direction, matching the angle of the shadows already in the layout " +
      "image. Getting this shadow angle right — same direction for every object — is the single most " +
      "important requirement of this task. IMPORTANT — RE-RENDER THE SHADOWS: the shadows currently in " +
      "the image are ROUGH PLACEHOLDERS; use them ONLY as a guide to direction. Re-draw every shadow from " +
      "scratch as a physically accurate, photorealistic cast/contact shadow for this light — correct " +
      "softness or hardness, length, density, falloff, and grounding contact with the surface. Do NOT " +
      "keep, trace, or merely darken the placeholder shadows; replace them entirely with new, realistic " +
      "shadows that belong to the relit scene. ";
    const renderQuality =
      "RENDER QUALITY: Treat the first image as a rough first-draft mockup that fixes only LAYOUT and " +
      "POSITION, NOT a look to copy. Your job is to ELEVATE it into a polished, EXTREMELY PHOTOREALISTIC, " +
      "high-end product photograph — true-to-life materials, reflections, micro-texture, depth, and " +
      "believable contact with the surface — using your best judgment as a professional product " +
      "photographer, rather than reproducing the draft's look or quality. The result should be a clean, " +
      "natural, well-exposed image with detail held in both highlights and shadows (neither under- nor " +
      "over-exposed); the lighting style above sets the MOOD, angle, color, and shadow character, not the " +
      "overall brightness. The final image MUST read as a SINGLE real photograph captured in one camera " +
      "exposure — one unified scene with shared lighting, consistent shadows, focus, depth of field, " +
      "grain, and color across every element — and must NEVER look like a cut-and-paste composite, " +
      "collage, or pasted-on cutouts. Elevate ONLY the lighting, tone, and realism — do NOT change the " +
      "layout, object positions, or any product's identity.";
    const transparency =
      " TRANSPARENT & REFRACTIVE MATERIALS: Analyze this image and identify any elements that appear " +
      "to be made of transparent or semi-transparent materials, and add any reflections, refractions, " +
      "or caustic highlights as appropriate for the lighting and materials. Also identify any elements " +
      "behind transparent or semi-transparent materials and make those elements visible through the " +
      "transparent or semi-transparent materials, with the appropriate refractions.";
    const tail =
      (input.gel ? ` ${input.gel}` : "") +
      (input.gobo ? ` ${input.gobo}` : "") +
      (input.prompt ? ` Additional instructions (follow these): ${input.prompt}` : "") +
      " Output the full composed scene.";

    const prompt =
      refs.length === 0
        ? // SINGLE-IMAGE RELIGHT (experiment): the composite is the only image and carries all fidelity.
          "TASK: Act as a professional product photographer. You are given ONE image: a rough flat-lay " +
          "layout/composition mockup. Keep its COMPOSITION exactly — every element's position, size, " +
          "rotation, and count — and preserve every product's and prop's design, text, lettering, logos, " +
          "artwork, shape, proportions, and base colors EXACTLY as shown. Do NOT add, remove, move, " +
          "resize, duplicate, rearrange, redraw, restyle, translate, or invent anything, and do not change " +
          "any text, fonts, spelling, layout, or artwork. " +
          angle +
          "RELIGHT THE WHOLE SCENE: the image's current lighting is flat and provisional — replace it " +
          "ENTIRELY. Re-light and re-render the entire scene (background, surface, product, and props " +
          "together) under the lighting above, with photoreal shadows, highlights, reflections, exposure, " +
          "and the specified white balance, so it looks genuinely photographed in-camera. Every element " +
          "must share one consistent light, shadow direction, color temperature, and exposure; the " +
          "background must be relit to match (never a separate, differently-lit layer). Only the lighting, " +
          "tone, and realism change — never the composition or any product's identity. " +
          renderQuality +
          transparency +
          tail
        : // MULTI-REFERENCE (baseline behavior; preserved so `main` still works if merged).
          "TASK: Act as a professional product photographer. Turn the FIRST image (a rough layout mockup) " +
          "into ONE cohesive, extremely photorealistic photograph. Keep its COMPOSITION exactly — what is " +
          "where — but RELIGHT AND RE-RENDER THE ENTIRE SCENE (background, surface, product, and props " +
          "together) under the single lighting setup described below, with photoreal shadows, highlights, " +
          "reflections, and exposure. The other images are flat-lit references included ONLY to preserve " +
          "product/prop design fidelity; relight them to match the scene. " +
          angle +
          "PLACEMENT (geometry only): Use the FIRST image ONLY as a layout map. Reproduce the exact " +
          "position, size, rotation, and number of every element, the background content, and the " +
          "DIRECTION each shadow falls, exactly as arranged. Do NOT add, remove, move, resize, duplicate, " +
          "or rearrange anything, and do not introduce any new objects. Treat the first image as a rough, " +
          "possibly mis-exposed sketch of the LAYOUT ONLY: do NOT copy its brightness, exposure, color " +
          "grade, contrast, or white balance. " +
          "FIDELITY (identity only): The remaining images are flat-lit close-up references of items already " +
          "present in the layout. Use them ONLY to preserve each item's IDENTITY — its shape, proportions, " +
          "the layout of its markings, logo, label, text, artwork, and its base/local (material) colors. " +
          "Reproduce every product's label, text, lettering, logo, graphics, and packaging design " +
          "character-for-character, exactly as in its reference: do NOT add, remove, redraw, restyle, " +
          "translate, paraphrase, or invent any text, words, logos, icons, or design elements, and do not " +
          "change fonts, spelling, layout, or the base colors of the artwork. " +
          "RE-LIGHT THE REFERENCES — do NOT copy how they look: those reference images are lit FLAT and " +
          "NEUTRAL only for clarity. Their lighting, exposure, brightness, shading, highlights, gloss/" +
          "reflections, contrast, and white balance are NOT representative of this scene and MUST be " +
          "discarded. Re-light every product and prop ENTIRELY according to the scene lighting described " +
          "above, so each looks genuinely photographed under that light — its brightness, shadows, " +
          "highlights, reflections, and color temperature all change to match the scene. Reinterpret each " +
          "reference THROUGH the scene light; never reproduce its flat reference appearance. The design and " +
          "base colors stay identical; only how they appear under light changes." +
          elements +
          " LIGHTING & SHADOWS: Give every item shadows and highlights with the same edge hardness (crisp " +
          "vs. soft), length, and color described above, so nothing looks pasted in. As needed for a " +
          "believable composite, also adjust each individual element's OVERALL EXPOSURE " +
          "and brightness — not just its highlights and shadows — to sit correctly in the scene: darken an " +
          "element that was generated too bright (or lighten one too dark) so its tonal level matches the " +
          "surface and surrounding light. This applies to the product and every prop. Adjusting exposure " +
          "must not change an item's identity — keep its logo, label, text, shape, artwork, and base colors " +
          "intact; only its lit appearance (brightness, shading, highlights, reflections, and color " +
          "temperature) should change. Relight the background and surface as part of this one cohesive " +
          "scene as well — preserve their content, material, texture, and base colors, but let their " +
          "lighting, shadows, and color temperature harmonize with the rest of the scene, so the background " +
          "never looks like a separate, differently-lit layer. " +
          renderQuality +
          transparency +
          tail;

    const imageUrls = [
      input.composite,
      ...refs.map((r) => r.url),
      ...(input.lightingRef ? [input.lightingRef] : []),
      ...(input.gelRef ? [input.gelRef] : []), // color-gel gradient swatch (low priority, at the end)
    ].slice(0, 14);

    const result = await subscribeWithRetry(NANO_BANANA_EDIT_MODEL, {
      prompt: prompt + (input.lightingRef ? LIGHTING_REF_CLAUSE : "") + (input.gelRef ? GEL_REF_CLAUSE : ""),
      image_urls: imageUrls,
      aspect_ratio: nearestAspectRatio(input.size?.width, input.size?.height),
      resolution: input.resolution ?? "2K",
    });

    const images = (result as any)?.data?.images;
    if (!Array.isArray(images) || images.length === 0) {
      throw new Error("fal returned no images");
    }
    return { imageBase64: await toBase64(images[0]) };
  }

  async generateProp(input: GeneratePropInput): Promise<ImageResult> {
    // Generate the prop on a plain background, then remove the background so it
    // becomes a transparent, movable layer in Photoshop (SPEC §8). When a scene
    // composite is given, use it as a lighting/style reference so the prop matches
    // the scene — while keeping it isolated so birefnet can still cut it out.
    // Props are generated as clean, FLAT-LIT assets (even neutral lighting, minimal
    // shadows) so they composite cleanly and get relit later at the final bake — not lit
    // to match the scene here. (Per design: flat props = better, more flexible composition.)
    let prompt =
      `Render ONLY a single ${input.prompt}, alone and centered on a plain solid ` +
      "light-grey background, photographed from directly overhead (top-down). Use flat, " +
      "even, neutral studio lighting with minimal soft shadows so the object reads clearly " +
      "and can be relit later. No other objects, no scene elements, and no text.";

    // Appearance reference(s) only — no scene/lighting reference (props stay flat-lit).
    const imageUrls = [...(input.refs ?? [])].filter(Boolean) as string[];
    const useEdit = imageUrls.length > 0;
    const genModel = useEdit ? NANO_BANANA_EDIT_MODEL : NANO_BANANA_MODEL;
    const gen = await subscribeWithRetry(genModel, {
      prompt,
      aspect_ratio: "1:1",
      resolution: input.resolution ?? "2K",
      ...(useEdit ? { image_urls: imageUrls } : {}),
    });
    const genUrl = (gen as any)?.data?.images?.[0]?.url;
    if (!genUrl) {
      throw new Error("fal returned no prop image");
    }

    // Remove background → transparent PNG. birefnet returns a single `image`.
    const cut = await fal.subscribe(BG_REMOVAL_MODEL, {
      input: { image_url: genUrl, output_format: "png" },
    });
    const cutUrl = (cut as any)?.data?.image?.url;
    if (!cutUrl) {
      throw new Error("background removal returned no image");
    }
    return { imageBase64: await toBase64({ url: cutUrl }) };
  }

  // Cut out an uploaded product photo → transparent PNG (so users can drop in any photo,
  // not just a pre-cut image). Reuses birefnet, the same model used for prop cutouts.
  async removeBackground(input: { image: string }): Promise<ImageResult> {
    const cut = await fal.subscribe(BG_REMOVAL_MODEL, {
      input: { image_url: input.image, output_format: "png" },
    });
    const cutUrl = (cut as any)?.data?.image?.url;
    if (!cutUrl) {
      throw new Error("background removal returned no image");
    }
    return { imageBase64: await toBase64({ url: cutUrl }) };
  }

  // --- Deferred to later milestones (SPEC §14) ---
  refineVariant(): Promise<ImageResult> {
    throw new NotImplementedError("refineVariant");
  }
  generateScenePreview(): Promise<ImageResult> {
    throw new NotImplementedError("generateScenePreview");
  }
  bakeScene(): Promise<ImageResult> {
    throw new NotImplementedError("bakeScene");
  }
  reconcileProductDetail(): Promise<ImageResult> {
    throw new NotImplementedError("reconcileProductDetail");
  }
  runFidelityCheck(): Promise<unknown> {
    throw new NotImplementedError("runFidelityCheck");
  }
}

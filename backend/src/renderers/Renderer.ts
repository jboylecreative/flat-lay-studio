// Pluggable renderer abstraction (SPEC §6).
// Every renderer implements this same contract so models can be swapped without
// touching the Photoshop UX. For the thin slice (M1) only generateBackground() is
// implemented for real; the rest are present so the interface is stable and later
// milestones (props, lighting bake, product integration, reconciliation) slot in.

export interface ImageResult {
  /** PNG bytes as a base64 string (no data-URI prefix). */
  imageBase64: string;
}

export interface GenerateBackgroundInput {
  prompt: string;
  /** Optional look/feel reference images, as data URIs or public URLs. */
  refs?: string[];
  /** Optional target canvas size; renderer maps best-effort to the model. */
  size?: { width: number; height: number };
  /** Optional lighting-preset prompt fragment (M3). */
  lighting?: string;
  /** Optional lighting reference image (data URI/URL) to mirror its lighting (M3+). */
  lightingRef?: string;
  /** Output resolution: "1K" | "2K" | "4K" (default 2K). */
  resolution?: string;
}

export interface IntegrateProductInput {
  /** The current canvas composite (products/props placed on background), as a data URI/URL. */
  composite: string;
  /** Original product/prop images — authoritative fidelity references, ordered products-first
   *  then props (nano-banana treats the first images as highest fidelity). Each carries an
   *  optional label (the layer's name) so the bake can identify which reference is which. */
  references: { url: string; label?: string }[];
  /** Optional extra guidance (e.g. the global scene prompt). */
  prompt?: string;
  /** Canvas size; renderer maps to the nearest supported aspect ratio. */
  size?: { width: number; height: number };
  /** Optional lighting-preset prompt fragment (M3). */
  lighting?: string;
  /** Optional lighting reference image (data URI/URL) to mirror its lighting (M3+). */
  lightingRef?: string;
  /** Output resolution: "1K" | "2K" | "4K" (default 2K). */
  resolution?: string;
  /** Optional textual description of the active gobo (pattern/angle/softness) to reinforce. */
  gobo?: string;
  /** Optional textual description of the color gel (hex colors + direction) to apply. */
  gel?: string;
  /** Optional two-color gel gradient swatch (data URI/URL) sent as a color reference. */
  gelRef?: string;
}

export interface GeneratePropInput {
  prompt: string;
  /** Optional reference image(s) for the prop's appearance, as data URIs or URLs. */
  refs?: string[];
  /** Optional current canvas composite, used as a lighting/style reference so the
   *  prop is generated to match the scene (it's still isolated for cutout). */
  scene?: string;
  /** Optional lighting-preset prompt fragment (M3). */
  lighting?: string;
  /** Optional lighting reference image (data URI/URL) to mirror its lighting (M3+). */
  lightingRef?: string;
  /** Output resolution: "1K" | "2K" | "4K" (default 2K). */
  resolution?: string;
}

export interface GenerateGoboInput {
  prompt: string;
  /** Target canvas size; renderer maps to the nearest supported aspect ratio. */
  size?: { width: number; height: number };
  /** Output resolution: "1K" | "2K" | "4K" (default 2K). */
  resolution?: string;
}

export interface Renderer {
  generateBackground(input: GenerateBackgroundInput): Promise<ImageResult>;
  integrateProduct(input: IntegrateProductInput): Promise<ImageResult>;
  generateProp(input: GeneratePropInput): Promise<ImageResult>;
  /** Generate a black-and-white gobo lighting mask at the document aspect ratio. */
  generateGobo(input: GenerateGoboInput): Promise<ImageResult>;
  /** Cut out an uploaded product photo → transparent PNG. */
  removeBackground(input: { image: string }): Promise<ImageResult>;

  // --- Stubbed until later milestones (SPEC §14) ---
  refineVariant(input: unknown): Promise<ImageResult>;
  generateScenePreview(input: unknown): Promise<ImageResult>;
  bakeScene(input: unknown): Promise<ImageResult>;
  reconcileProductDetail(input: unknown): Promise<ImageResult>;
  runFidelityCheck(input: unknown): Promise<unknown>;
}

/** Thrown by interface methods not yet implemented in the current milestone. */
export class NotImplementedError extends Error {
  constructor(method: string) {
    super(`${method} is not implemented yet (deferred to a later milestone — see SPEC §14)`);
    this.name = "NotImplementedError";
  }
}

import {
  Application,
  BLEND_MODES,
  BlurFilter,
  Circle,
  Container,
  Graphics,
  Point,
  Rectangle,
  RenderTexture,
  Sprite,
  Texture,
  type FederatedPointerEvent,
} from "pixi.js";

export type GoboPattern = "none" | "image";

export interface GoboState {
  pattern: GoboPattern; // "image" = an AI-generated or uploaded B&W mask overlay
  visible: boolean; // on/off toggle that keeps the image + settings (distinct from clearing)
  angle: number; // degrees
  scale: number; // zoom multiplier (1 = cover the frame)
  softness: number; // 0..1 (edge blur)
  opacity: number; // 0..1 (overlay strength / multiply alpha)
  stretchX: number; // non-uniform horizontal scale multiplier (1 = none)
  stretchY: number; // non-uniform vertical scale multiplier (1 = none)
  offsetX: number; // horizontal position offset, fraction of half the frame width (0 = centered)
  offsetY: number; // vertical position offset, fraction of half the frame height (0 = centered)
  invert: boolean; // flip mask luminance (shadow ⇄ light) — reliable fix if the model draws it reversed
  customUrl: string; // data URL of the generated/uploaded mask
  promptText?: string; // required description (drives generation + the final-bake note)
}

const rgbCss = (c: [number, number, number]) =>
  `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;

/** Draw a two-color gel gradient (lo → hi) across the document at an angle, with a
 *  movable transition (mix). Normalized to the frame so both colors always show,
 *  regardless of aspect ratio. */
function drawGelGradient(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  hi: [number, number, number],
  lo: [number, number, number],
  angleDeg: number,
  mix: number
) {
  const a = (angleDeg * Math.PI) / 180;
  const cx = W / 2;
  const cy = H / 2;
  const half = (Math.abs(Math.cos(a)) * W + Math.abs(Math.sin(a)) * H) / 2;
  const dx = Math.cos(a) * half;
  const dy = Math.sin(a) * half;
  const g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  const a0 = Math.max(0, Math.min(1, mix - 0.3));
  const a1 = Math.max(0, Math.min(1, mix + 0.3));
  g.addColorStop(0, rgbCss(lo));
  g.addColorStop(a0, rgbCss(lo));
  g.addColorStop(a1, rgbCss(hi));
  g.addColorStop(1, rgbCss(hi));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

/** Draw a gobo/shadow mask onto a 2D context: white = light, darker = shadow (multiplied
 *  over the scene). The mask is an AI-generated or uploaded B&W image, cover-fit to the frame
 *  and manipulable via angle, scale, softness, opacity, non-uniform stretch, and skew. */
function drawGobo(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  st: GoboState,
  img?: HTMLImageElement
) {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  if (st.pattern !== "image" || !img) return;
  ctx.save();
  // Position offset (in frame axes, before rotation) shifts where the pattern/shadow falls.
  ctx.translate(W / 2 + (st.offsetX * W) / 2, H / 2 + (st.offsetY * H) / 2);
  ctx.rotate((st.angle * Math.PI) / 180);
  // invert(1) flips the grayscale mask (shadow ⇄ light); blur softens the edges.
  ctx.filter = `${st.invert ? "invert(1) " : ""}blur(${1 + st.softness * 26}px)`;
  ctx.globalAlpha = st.opacity;
  // Cover-fit to the frame diagonal so rotation never exposes white corners; stretch
  // multipliers elongate the pattern along each axis.
  const iw = img.width;
  const ih = img.height;
  const cover = Math.hypot(W, H) / Math.min(iw, ih);
  const s = cover * st.scale;
  const dw = iw * s * st.stretchX;
  const dh = ih * s * st.stretchY;
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  ctx.globalAlpha = 1;
  ctx.restore();
}
import { RelightFilter, type LightParams } from "./lighting";

/** Load an image (incl. data URIs) into a Pixi texture, awaiting decode. */
async function loadTexture(url: string): Promise<Texture> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  await img.decode();
  return Texture.from(img);
}

/**
 * Load a product/prop image and crop away fully-transparent padding so its bounds
 * reflect the actual subject — otherwise wide empty margins make it scale too small
 * and the contact shadow balloon past it. Returns both the texture and the cropped image
 * as a data URL, so the caller can persist the tight version and never re-scan it (see
 * `trimmed` on SerializedLayer). If the image is already tight (or has no opaque pixels),
 * the original url is returned unchanged to avoid a needless re-encode.
 */
async function loadTrimmedTexture(url: string): Promise<{ tex: Texture; url: string }> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return { tex: Texture.from(img), url }; // no opaque pixels — use as-is
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  if (minX === 0 && minY === 0 && cw === w && ch === h) return { tex: Texture.from(img), url }; // already tight
  const out = document.createElement("canvas");
  out.width = cw;
  out.height = ch;
  out.getContext("2d")!.drawImage(c, minX, minY, cw, ch, 0, 0, cw, ch);
  return { tex: Texture.from(out), url: out.toDataURL("image/png") };
}

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const HANDLE = 12; // handle size in screen px (kept ~constant via /worldScale)

export type LayerKind = "background" | "product" | "prop";

/** Read-only view of a layer for the UI panel (top-first ordering supplied by getLayers). */
export interface LayerInfo {
  id: string;
  name: string;
  kind: LayerKind;
  visible: boolean;
  selected: boolean;
  locked: boolean;
  shadowDist: number;
  exposure: number;
}

/** Persisted form of a layer (transform + source image) for project save/restore. */
export interface SerializedLayer {
  name: string;
  kind: LayerKind;
  visible: boolean;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  srcUrl: string;
  shadowDist?: number;
  exposure?: number;
  locked?: boolean;
  // Whether srcUrl is already cropped to the subject's bounds (no transparent margin). When set,
  // the loader skips the per-pixel alpha scan. Absent on legacy projects → trimmed once on load.
  trimmed?: boolean;
}

/** A copied layer held in the clipboard. Keeps the live `Texture` so paste never re-trims. */
export interface ClipboardEntry {
  tex: Texture;
  srcUrl?: string;
  trimmed: boolean;
  kind: LayerKind;
  name: string;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  shadowDist: number;
  exposure: number;
  locked: boolean;
  hasShadow: boolean;
}

/** One undo/redo history entry: full layer state (with ids) + selection. */
interface Snapshot {
  entries: Array<{
    id: string;
    name: string;
    kind: LayerKind;
    visible: boolean;
    locked: boolean;
    trimmed: boolean;
    srcUrl?: string;
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
    rotation: number;
    shadowDist: number;
    exposure: number;
    hasShadow: boolean;
    tex: Texture; // live texture, so restore never re-decodes/re-trims for surviving layers
  }>;
  order: string[];
  selectedIds: string[];
}

interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  sprite: Sprite;
  grade: RelightFilter; // per-layer lighting grade (driven globally so the look is consistent)
  shadow?: Sprite; // companion silhouette shadow (product/props)
  visible: boolean;
  locked: boolean; // locked layers can't be selected or edited
  seq: number; // creation order (for upload-order reference prioritization)
  srcUrl?: string; // original uploaded/generated image (the fidelity reference)
  trimmed: boolean; // srcUrl is already cropped to the subject bounds (no re-scan needed)
  shadowDist: number; // per-layer shadow length/offset (1 = default)
  exposure: number; // per-layer exposure multiplier on top of the global exposure (1 = neutral)
}

type MoveTarget = { layer: Layer; dx: number; dy: number };
type Action =
  | { type: "pan"; startPointer: { x: number; y: number }; startWorld: { x: number; y: number } }
  | { type: "move"; targets: MoveTarget[]; moved: boolean }
  | { type: "scale"; layer: Layer; startDist: number; startScaleX: number; startScaleY: number }
  | { type: "rotate"; layer: Layer; startAngle: number; startRot: number }
  | { type: "marquee"; startWorld: { x: number; y: number }; curWorld: { x: number; y: number }; additive: boolean; moved: boolean }
  | null;

/** Global lift added to every preset's contact-shadow opacity in the working canvas, so
 *  shadows stay visible even on soft/low-opacity presets. Relative differences are preserved. */
const SHADOW_OPACITY_BOOST = 0.2;

/** Toggle: also send the background as a fidelity reference image to the final bake (in addition
 *  to it already being part of the composite). Gives the background a fidelity anchor like the
 *  products/props have. Flip to false to revert to products/props only. */
const SEND_BACKGROUND_AS_REFERENCE = true;

/**
 * The layered flat-lay scene. Layers (background, product, props) are an ordered list
 * reflected in the `world` container's z-order; each carries its own lighting grade and
 * optional silhouette shadow. A camera (world scale/position) handles zoom & pan, and a
 * selection box provides move/scale/rotate handles for the selected layer.
 */
export class Scene {
  readonly app: Application;
  width: number; // document size (world units) — mutable via setDocumentSize
  height: number;

  private host: HTMLElement;
  private world: Container;
  private content: Container; // artboard + layers + overlays, clipped to the document
  private docMask: Graphics; // clips content to the document bounds
  private artboard: Graphics; // the document bounds, drawn behind all layers
  private layers: Layer[] = []; // index 0 = bottom of stack
  private selectedIds: string[] = []; // ordered; last = "primary" (drives per-layer controls, range anchor)
  private idCounter = 0;

  // Undo/redo history (in-memory, element/layer actions only). `present` = committed state.
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private present: Snapshot | null = null;
  private lastCommitKind = ""; // for coalescing bursts of the same action (e.g. arrow nudges)
  private lastCommitAt = 0;
  private static readonly HISTORY_CAP = 50;

  // Current global lighting state — applied to every layer's grade and to new layers.
  private lightParams: LightParams = { dir: [0, -1], intensity: 0.25, warmth: 0.12, contrast: 1.0, shadow: { softness: 0.6, opacity: 0.3 } };
  private lightDir: [number, number] = [0, -1];
  private highlightV = 0.55;
  private shadowV = 1.0;
  private exposureV = 1.0;
  // Gel color overlay (world-space gradient over the whole scene).
  private gelSprite?: Sprite;
  private gelHi: [number, number, number] = [1, 1, 1];
  private gelLo: [number, number, number] = [1, 1, 1];
  private gelStrength = 0;
  private gelAngle = 135; // degrees
  private gelMix = 0.5; // 0..1 transition position

  // Gobo/dapple overlay (world-space multiply over the whole scene).
  private gobo?: Sprite;
  private goboState: GoboState = { pattern: "none", visible: true, angle: 0, scale: 1, softness: 0.3, opacity: 0.5, stretchX: 1, stretchY: 1, offsetX: 0, offsetY: 0, invert: false, customUrl: "", promptText: "" };
  private goboImg?: HTMLImageElement;

  // Camera + interaction.
  private worldScale = 1;
  private spaceDown = false;
  private action: Action = null;

  // Selection box (lives on top of the world; hidden during composite capture).
  private selBox: Container;
  private boxOutline: Graphics;
  private handles: Graphics[] = [];
  private rotateHandle: Graphics;
  private multiOutline: Graphics; // outlines for a multi-selection (no handles)
  private marqueeBox: Graphics; // rubber-band rectangle during drag-select

  /** Fired when layers are added/removed/reordered/visibility/selection change. */
  onLayersChanged?: () => void;
  /** Fired when persisted state changes (structural change or a transform commit). */
  onChange?: () => void;

  constructor(host: HTMLElement, size = 1024) {
    this.width = size; // document size (world units), independent of the viewport
    this.height = size;
    this.host = host;
    const vw = host.clientWidth || size;
    const vh = host.clientHeight || size;
    this.app = new Application({
      width: vw,
      height: vh,
      backgroundColor: 0x1e1e1e,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });
    const canvas = this.app.view as unknown as HTMLCanvasElement;
    host.appendChild(canvas);

    this.world = new Container();
    this.app.stage.addChild(this.world);

    // Content is clipped to the document so changing aspect/size actually reframes the
    // canvas (layers/background don't spill past the document bounds).
    this.content = new Container();
    this.docMask = new Graphics();
    this.docMask.eventMode = "none";
    this.world.addChild(this.content, this.docMask);
    this.content.mask = this.docMask;
    this.drawDocMask();

    // Artboard frame = the document bounds, drawn behind all layers so zooming reads as
    // scaling the document within the viewport (not resizing a fixed canvas).
    this.artboard = new Graphics();
    this.artboard.eventMode = "none";
    this.drawArtboard();

    // Selection box + handles.
    this.selBox = new Container();
    this.selBox.visible = false;
    this.boxOutline = new Graphics();
    this.selBox.addChild(this.boxOutline);
    for (let i = 0; i < 4; i++) {
      const h = new Graphics();
      h.eventMode = "static";
      h.cursor = "nwse-resize";
      h.on("pointerdown", this.onScaleHandleDown);
      this.handles.push(h);
      this.selBox.addChild(h);
    }
    this.rotateHandle = new Graphics();
    this.rotateHandle.eventMode = "static";
    this.rotateHandle.cursor = "grab";
    this.rotateHandle.on("pointerdown", this.onRotateHandleDown);
    this.selBox.addChild(this.rotateHandle);
    this.boxOutline.eventMode = "none";
    // Multi-selection outlines and the marquee rubber-band live in world space, above content.
    this.multiOutline = new Graphics();
    this.multiOutline.eventMode = "none";
    this.marqueeBox = new Graphics();
    this.marqueeBox.eventMode = "none";
    this.world.addChild(this.multiOutline, this.marqueeBox, this.selBox); // selection UI above the (clipped) content
    this.rebuildWorld(); // lays out artboard + layers into content

    // Pointer handling on the stage.
    this.app.stage.eventMode = "static";
    this.app.stage.hitArea = this.app.screen;
    this.app.stage.on("pointerdown", this.onStageDown);
    this.app.stage.on("pointermove", this.onMove);
    this.app.stage.on("pointerup", this.onUp);
    this.app.stage.on("pointerupoutside", this.onUp);

    // Fit the document into the viewport, and keep it sized to the host element.
    this.fitToViewport();
    new ResizeObserver(() => this.onResize()).observe(host);

    // Scroll / pinch = zoom toward the cursor.
    canvas.addEventListener("wheel", this.onWheel, { passive: false });

    // Space = pan mode (drag the canvas).
    window.addEventListener("keydown", (e) => {
      // Ignore space while typing in a form field.
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.code === "Space" && !this.spaceDown) {
        this.spaceDown = true;
        canvas.style.cursor = "grab";
        e.preventDefault();
        return;
      }
      // Arrow keys nudge the selection (1px, or 10px with Shift). Document units.
      const arrow: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const dir = arrow[e.key];
      if (dir && !this.spaceDown && this.selectedIds.length) {
        const step = e.shiftKey ? 10 : 1;
        this.nudgeSelection(dir[0] * step, dir[1] * step);
        e.preventDefault();
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.spaceDown = false;
        canvas.style.cursor = "";
      }
    });
  }

  // ---- Viewport / camera ----

  private drawArtboard() {
    this.artboard
      .clear()
      .beginFill(0x000000, 0.15)
      .lineStyle(1, 0x4a4a4a, 1)
      .drawRect(0, 0, this.width, this.height)
      .endFill();
  }

  private drawDocMask() {
    this.docMask.clear().beginFill(0xffffff).drawRect(0, 0, this.width, this.height).endFill();
  }

  /** Center the document in the viewport at a zoom that fits it with margin. */
  private fitToViewport() {
    const vw = this.app.screen.width;
    const vh = this.app.screen.height;
    const s = Math.min(vw / this.width, vh / this.height) * 0.9;
    this.worldScale = s;
    this.world.scale.set(s);
    this.world.position.set((vw - this.width * s) / 2, (vh - this.height * s) / 2);
    this.refreshSelection();
  }

  private onResize = () => {
    const vw = this.host.clientWidth;
    const vh = this.host.clientHeight;
    if (vw < 2 || vh < 2) return;
    this.app.renderer.resize(vw, vh);
    this.app.stage.hitArea = this.app.screen;
    this.fitToViewport();
  };

  /** Set the document (artboard) dimensions without touching layers. Used at project load,
   *  where loadLayers() then applies the saved layer transforms. */
  setDocumentSize(w: number, h: number) {
    this.width = w;
    this.height = h;
    this.drawArtboard();
    this.drawDocMask();
    this.rebuildGel(); // redraw overlays at the new document size
    this.rebuildGobo();
    this.syncShadows();
    this.fitToViewport();
  }

  /** Resize the document mid-work (canvas-size or aspect change): grow/shrink the artboard and
   *  reposition every layer PROPORTIONALLY so the composition is preserved, but keep each layer's
   *  scale (native pixel size) — products/props are never upscaled, and the background keeps its
   *  size (it may no longer fill a larger canvas until regenerated). */
  resizeDocument(w: number, h: number) {
    const rx = w / this.width;
    const ry = h / this.height;
    this.width = w;
    this.height = h;
    this.drawArtboard();
    this.drawDocMask();
    for (const l of this.layers) {
      l.sprite.position.set(l.sprite.x * rx, l.sprite.y * ry); // keep relative placement
      // scale intentionally left unchanged — no upscaling of any element
    }
    this.rebuildGel();
    this.rebuildGobo();
    this.syncShadows();
    this.fitToViewport();
    this.onChange?.();
  }

  /** Set the gobo overlay (merges with current state; reloads the custom image only when
   *  its URL changes). Pattern "none" hides it. */
  async setGobo(partial: Partial<GoboState>) {
    const url = partial.customUrl;
    const needReload = url !== undefined && url !== "" && url !== this.goboState.customUrl;
    this.goboState = { ...this.goboState, ...partial };
    if (needReload) {
      this.goboImg = new Image();
      this.goboImg.crossOrigin = "anonymous";
      this.goboImg.src = url!;
      await this.goboImg.decode();
    }
    this.rebuildGobo();
  }

  private rebuildGobo() {
    // Only a visible image-based gobo renders a mask; hide otherwise (incl. before the image loads).
    if (this.goboState.pattern !== "image" || !this.goboImg || !this.goboState.visible) {
      if (this.gobo) this.gobo.visible = false;
      return;
    }
    const c = document.createElement("canvas");
    c.width = this.width;
    c.height = this.height;
    drawGobo(c.getContext("2d")!, this.width, this.height, this.goboState, this.goboImg);
    const tex = Texture.from(c);
    if (!this.gobo) {
      this.gobo = new Sprite(tex);
      this.gobo.blendMode = BLEND_MODES.MULTIPLY;
      this.gobo.eventMode = "none";
      this.rebuildWorld();
    } else {
      const old = this.gobo.texture;
      this.gobo.texture = tex;
      old.destroy(true);
    }
    this.gobo.visible = true;
    this.gobo.width = this.width;
    this.gobo.height = this.height;
    this.gobo.position.set(0, 0);
  }

  /** A fresh canvas of the current gobo pattern for PSD export (null when off). */
  getGoboCanvas(): HTMLCanvasElement | null {
    if (this.goboState.pattern !== "image" || !this.goboImg || !this.goboState.visible) return null;
    const c = document.createElement("canvas");
    c.width = this.width;
    c.height = this.height;
    drawGobo(c.getContext("2d")!, this.width, this.height, this.goboState, this.goboImg);
    return c;
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const canvas = this.app.view as unknown as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) * this.app.screen.width) / rect.width;
    const py = ((e.clientY - rect.top) * this.app.screen.height) / rect.height;
    const old = this.worldScale;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const ns = clamp(old * factor, 0.2, 6);
    // Keep the world point under the cursor fixed.
    const wpx = (px - this.world.x) / old;
    const wpy = (py - this.world.y) / old;
    this.worldScale = ns;
    this.world.scale.set(ns);
    this.world.x = px - wpx * ns;
    this.world.y = py - wpy * ns;
    this.refreshSelection();
  };

  // ---- Pointer interaction ----

  private onStageDown = (e: FederatedPointerEvent) => {
    if (this.spaceDown) {
      this.action = {
        type: "pan",
        startPointer: { x: e.global.x, y: e.global.y },
        startWorld: { x: this.world.x, y: this.world.y },
      };
      return;
    }
    // Reached the stage = clicked empty space (sprites/handles stop propagation) → start a
    // marquee drag-select. A zero-drag click resolves to a deselect in onUp (Shift keeps selection).
    const local = this.world.toLocal(e.global);
    this.action = {
      type: "marquee",
      startWorld: { x: local.x, y: local.y },
      curWorld: { x: local.x, y: local.y },
      additive: e.shiftKey,
      moved: false,
    };
  };

  private onLayerDown(layer: Layer, e: FederatedPointerEvent) {
    if (this.spaceDown) return; // let the stage handle panning
    const additive = e.shiftKey;
    const toggle = e.metaKey || e.ctrlKey;
    if (toggle) {
      this.toggleSelect(layer.id);
    } else if (additive) {
      if (!this.selectedIds.includes(layer.id)) this.select([...this.selectedIds, layer.id]);
    } else if (!this.selectedIds.includes(layer.id)) {
      // Clicking an unselected layer with no modifier selects just it; clicking one already in
      // the selection keeps the whole selection so the group can be dragged together.
      this.select([layer.id]);
    }
    // Drag every currently selected, unlocked layer as a group.
    const local = this.world.toLocal(e.global);
    const targets: MoveTarget[] = this.selectedLayers()
      .filter((l) => !l.locked)
      .map((l) => ({ layer: l, dx: local.x - l.sprite.x, dy: local.y - l.sprite.y }));
    this.action = { type: "move", targets, moved: false };
    e.stopPropagation();
  }

  private onScaleHandleDown = (e: FederatedPointerEvent) => {
    const layer = this.selected();
    if (!layer) return;
    const center = this.world.toGlobal(new Point(layer.sprite.x, layer.sprite.y));
    this.action = {
      type: "scale",
      layer,
      startDist: Math.max(dist(center, e.global), 1e-3),
      startScaleX: layer.sprite.scale.x,
      startScaleY: layer.sprite.scale.y,
    };
    e.stopPropagation();
  };

  private onRotateHandleDown = (e: FederatedPointerEvent) => {
    const layer = this.selected();
    if (!layer) return;
    const center = this.world.toGlobal(new Point(layer.sprite.x, layer.sprite.y));
    this.action = {
      type: "rotate",
      layer,
      startAngle: Math.atan2(e.global.y - center.y, e.global.x - center.x),
      startRot: layer.sprite.rotation,
    };
    e.stopPropagation();
  };

  private onMove = (e: FederatedPointerEvent) => {
    const a = this.action;
    if (!a) return;
    const g = e.global;
    if (a.type === "pan") {
      this.world.x = a.startWorld.x + (g.x - a.startPointer.x);
      this.world.y = a.startWorld.y + (g.y - a.startPointer.y);
      return;
    }
    if (a.type === "move") {
      const local = this.world.toLocal(g);
      for (const t of a.targets) t.layer.sprite.position.set(local.x - t.dx, local.y - t.dy);
      a.moved = true;
    } else if (a.type === "marquee") {
      const local = this.world.toLocal(g);
      a.curWorld = { x: local.x, y: local.y };
      a.moved = true;
      this.drawMarquee(a.startWorld, a.curWorld);
      return;
    } else if (a.type === "scale") {
      const center = this.world.toGlobal(new Point(a.layer.sprite.x, a.layer.sprite.y));
      const f = dist(center, g) / a.startDist;
      a.layer.sprite.scale.set(a.startScaleX * f, a.startScaleY * f);
    } else if (a.type === "rotate") {
      const center = this.world.toGlobal(new Point(a.layer.sprite.x, a.layer.sprite.y));
      const angle = Math.atan2(g.y - center.y, g.x - center.x);
      a.layer.sprite.rotation = a.startRot + (angle - a.startAngle);
    }
    this.syncShadows();
    this.refreshSelection();
  };

  private onUp = () => {
    const a = this.action;
    this.action = null;
    if (!a) return;
    if (a.type === "marquee") {
      this.marqueeBox.clear();
      if (a.moved) {
        this.applyMarquee(a.startWorld, a.curWorld, a.additive);
      } else if (!a.additive) {
        this.select([]); // zero-drag click on empty space = deselect
      }
      return;
    }
    // A move/scale/rotate just finished → commit one history step + autosave.
    const wasEdit =
      a.type === "scale" || a.type === "rotate" || (a.type === "move" && a.moved);
    if (wasEdit) {
      this.commit();
      this.onChange?.();
    }
  };

  /** Draw the rubber-band rectangle (world-space corners). */
  private drawMarquee(a: { x: number; y: number }, b: { x: number; y: number }) {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    const lw = 1 / this.worldScale;
    this.marqueeBox
      .clear()
      .lineStyle(lw, 0x2680eb, 1)
      .beginFill(0x2680eb, 0.1)
      .drawRect(x, y, w, h)
      .endFill();
  }

  /** Select every unlocked, visible layer whose bounds intersect the marquee rect. */
  private applyMarquee(start: { x: number; y: number }, end: { x: number; y: number }, additive: boolean) {
    // Convert the world-space marquee corners to global (screen) space to compare against
    // sprite.getBounds(), which returns global-space rectangles.
    const g0 = this.world.toGlobal(new Point(start.x, start.y));
    const g1 = this.world.toGlobal(new Point(end.x, end.y));
    const rx = Math.min(g0.x, g1.x);
    const ry = Math.min(g0.y, g1.y);
    const rw = Math.abs(g1.x - g0.x);
    const rh = Math.abs(g1.y - g0.y);
    const hits: string[] = [];
    for (const l of this.layers) {
      if (l.locked || !l.visible) continue;
      const b = l.sprite.getBounds();
      if (b.x < rx + rw && b.x + b.width > rx && b.y < ry + rh && b.y + b.height > ry) hits.push(l.id);
    }
    this.select(additive ? [...this.selectedIds, ...hits.filter((id) => !this.selectedIds.includes(id))] : hits);
  }

  private emit() {
    this.onLayersChanged?.();
    this.onChange?.();
  }

  // ---- Layer model ----

  private makeLayer(
    kind: LayerKind,
    name: string,
    tex: Texture,
    withShadow: boolean,
    srcUrl?: string,
    trimmed = false
  ): Layer {
    const grade = new RelightFilter();
    grade.setParams(this.lightParams);
    grade.setDir(this.lightDir[0], this.lightDir[1]);
    grade.setHighlight(this.highlightV);
    grade.setShadow(this.shadowV);
    grade.setExposure(this.exposureV);

    const sprite = new Sprite(tex);
    sprite.anchor.set(0.5);
    sprite.filters = [grade];
    sprite.eventMode = "static";
    sprite.cursor = "grab";

    const seq = ++this.idCounter;
    const layer: Layer = {
      id: `L${seq}`,
      name,
      kind,
      sprite,
      grade,
      visible: true,
      locked: false,
      seq,
      srcUrl,
      trimmed,
      shadowDist: 1,
      exposure: 1,
    };
    sprite.on("pointerdown", (e: FederatedPointerEvent) => this.onLayerDown(layer, e));

    if (withShadow) {
      const sh = new Sprite(tex);
      sh.anchor.set(0.5);
      sh.eventMode = "none"; // never intercept pointer events
      sh.tint = 0x000000;
      const blur = new BlurFilter();
      // Match the canvas DPI and use more passes — the default (resolution 1, quality 4)
      // bands visibly on our large blur radii.
      blur.resolution = this.app.renderer.resolution;
      blur.quality = 8;
      sh.filters = [blur];
      this.styleShadow(sh); // softness/opacity from the current preset
      layer.shadow = sh;
    }
    return layer;
  }

  /** Rebuild the world's children (z-order) from the layer list, plus the selection box. */
  private rebuildWorld() {
    this.content.removeChildren();
    this.content.addChild(this.artboard);
    for (const l of this.layers) {
      if (l.shadow) {
        l.shadow.visible = l.visible;
        this.content.addChild(l.shadow);
      }
      l.sprite.visible = l.visible;
      this.content.addChild(l.sprite);
    }
    if (this.gelSprite) this.content.addChild(this.gelSprite); // color gel over layers
    if (this.gobo) this.content.addChild(this.gobo); // dapple/shadow multiply over all
  }

  /** The primary selected layer (last selected) — drives single-select handles & per-layer controls. */
  private selected(): Layer | undefined {
    const id = this.selectedIds[this.selectedIds.length - 1];
    return id ? this.layers.find((l) => l.id === id) : undefined;
  }

  private selectedLayers(): Layer[] {
    return this.selectedIds
      .map((id) => this.layers.find((l) => l.id === id))
      .filter((l): l is Layer => !!l);
  }

  /** Add a background as a new layer. New backgrounds stack above older ones but stay
   *  below products/props, so generating again never destroys a previous background. */
  async addBackground(url: string, name: string) {
    const tex = await loadTexture(url);
    const layer = this.makeLayer("background", name, tex, false, url);
    layer.sprite.position.set(this.width / 2, this.height / 2);
    const scale = Math.max(this.width / tex.width, this.height / tex.height); // cover
    layer.sprite.scale.set(scale);
    // Insert above existing backgrounds, below the first non-background layer.
    const insertAt = this.layers.findIndex((l) => l.kind !== "background");
    if (insertAt < 0) this.layers.push(layer);
    else this.layers.splice(insertAt, 0, layer);
    this.rebuildWorld();
    this.commit();
    this.emit();
  }

  /** Add a product as a new movable layer on top (multiple products allowed). */
  async addProduct(url: string, name: string) {
    const { tex, url: cropped } = await loadTrimmedTexture(url);
    const layer = this.makeLayer("product", name, tex, true, cropped, true);
    layer.sprite.position.set(this.width / 2, this.height / 2);
    layer.sprite.scale.set(1); // native 1:1 — on-canvas size reflects the product's true resolution
    this.layers.push(layer); // top
    this.rebuildWorld();
    this.syncShadows();
    this.selectLayer(layer.id);
    this.commit();
    this.emit();
  }

  /** Duplicate a layer (product/prop/background) just above the original, nudged over. */
  duplicateLayer(id: string) {
    const i = this.layers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const src = this.layers[i];
    const dup = this.makeLayer(src.kind, `${src.name} copy`, src.sprite.texture, !!src.shadow, src.srcUrl, src.trimmed);
    dup.shadowDist = src.shadowDist; // keep the original's tuned shadow length
    dup.sprite.position.set(src.sprite.x + 24, src.sprite.y + 24);
    dup.sprite.scale.set(src.sprite.scale.x, src.sprite.scale.y);
    dup.sprite.rotation = src.sprite.rotation;
    dup.visible = src.visible;
    this.layers.splice(i + 1, 0, dup); // just above the original
    this.rebuildWorld();
    this.syncShadows();
    this.selectLayer(dup.id);
    this.commit();
    this.emit();
  }

  renameLayer(id: string, name: string) {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === l.name) return;
    l.name = trimmed;
    this.commit();
    this.emit();
  }

  /** Add a prop as its own (transparent) movable layer on top. */
  async addProp(url: string, name = "Prop") {
    const { tex, url: cropped } = await loadTrimmedTexture(url);
    const propCount = this.layers.filter((l) => l.kind === "prop").length;
    const layer = this.makeLayer("prop", `${name} ${propCount + 1}`, tex, true, cropped, true);
    layer.sprite.position.set(this.width / 2, this.height / 2);
    layer.sprite.scale.set((this.width * 0.3) / tex.width);
    this.layers.push(layer); // top
    this.rebuildWorld();
    this.syncShadows();
    this.selectLayer(layer.id);
    this.commit();
    this.emit();
  }

  /** Serialize all layers (transform + source image) for project save. */
  serialize(): SerializedLayer[] {
    return this.layers.map((l) => ({
      name: l.name,
      kind: l.kind,
      visible: l.visible,
      x: l.sprite.x,
      y: l.sprite.y,
      scaleX: l.sprite.scale.x,
      scaleY: l.sprite.scale.y,
      rotation: l.sprite.rotation,
      srcUrl: l.srcUrl ?? "",
      shadowDist: l.shadowDist,
      exposure: l.exposure,
      locked: l.locked,
      trimmed: l.trimmed,
    }));
  }

  /** Remove all layers (used when switching projects). */
  clearLayers() {
    for (const l of this.layers) {
      l.sprite.destroy();
      l.shadow?.destroy();
    }
    this.layers = [];
    this.selectedIds = [];
    this.rebuildWorld();
    this.refreshSelection();
    this.emit();
  }

  /** Rebuild the layer stack from a serialized project. */
  async loadLayers(serialized: SerializedLayer[]) {
    this.clearLayers();
    for (const s of serialized) {
      if (!s.srcUrl) continue;
      let tex: Texture;
      let srcUrl = s.srcUrl;
      let trimmed = false;
      if (s.kind === "background") {
        tex = await loadTexture(s.srcUrl);
      } else if (s.trimmed) {
        tex = await loadTexture(s.srcUrl); // already cropped — no pixel scan
        trimmed = true;
      } else {
        // Legacy project: trim once now, adopt the cropped image, and mark it so it never
        // scans again (the next autosave persists srcUrl + trimmed).
        const r = await loadTrimmedTexture(s.srcUrl);
        tex = r.tex;
        srcUrl = r.url;
        trimmed = true;
      }
      const layer = this.makeLayer(s.kind, s.name, tex, s.kind !== "background", srcUrl, trimmed);
      layer.visible = s.visible;
      layer.locked = s.locked ?? false;
      if (layer.locked) layer.sprite.eventMode = "none";
      layer.shadowDist = s.shadowDist ?? 1;
      layer.exposure = s.exposure ?? 1;
      this.applyExposure(layer);
      layer.sprite.position.set(s.x, s.y);
      layer.sprite.scale.set(s.scaleX, s.scaleY);
      layer.sprite.rotation = s.rotation;
      this.layers.push(layer);
    }
    this.rebuildWorld();
    this.syncShadows();
    this.resetHistory();
    this.emit();
  }

  /** Original images to send to the final bake as fidelity references — products first,
   *  then props, each in upload order (so the highest-priority high-fidelity slots go to
   *  products). When SEND_BACKGROUND_AS_REFERENCE is on, the background is appended last (lowest
   *  fidelity priority, so it anchors the look without outranking the hero product). Each carries
   *  the layer's name as a label so the bake can identify which reference is which. The caller
   *  prepends the composite and caps the total. */
  getReferenceImages(): { url: string; label: string }[] {
    const ofKind = (k: LayerKind) =>
      this.layers
        .filter((l) => l.kind === k && l.srcUrl)
        .sort((a, b) => a.seq - b.seq)
        .map((l) => ({ url: l.srcUrl!, label: l.name }));
    const refs = [...ofKind("product"), ...ofKind("prop")];
    if (SEND_BACKGROUND_AS_REFERENCE) refs.push(...ofKind("background"));
    return refs;
  }

  /** Top-first list for the UI panel. */
  getLayers(): LayerInfo[] {
    return this.layers
      .slice()
      .reverse()
      .map((l) => ({
        id: l.id,
        name: l.name,
        kind: l.kind,
        visible: l.visible,
        selected: this.selectedIds.includes(l.id),
        locked: l.locked,
        shadowDist: l.shadowDist,
        exposure: l.exposure,
      }));
  }

  setLayerShadowDist(id: string, v: number) {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    l.shadowDist = v;
    this.syncShadows();
    this.onChange?.();
  }

  // ---- Selection API ----

  /** Replace the selection with the given ids (locked layers are dropped, order preserved). */
  select(ids: string[]) {
    const seen = new Set<string>();
    this.selectedIds = ids.filter((id) => {
      const l = this.layers.find((x) => x.id === id);
      if (!l || l.locked || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    this.refreshSelection();
    this.emit();
  }

  /** Add or remove one layer from the selection (Cmd/Ctrl-click). */
  toggleSelect(id: string) {
    const l = this.layers.find((x) => x.id === id);
    if (!l || l.locked) return;
    this.select(
      this.selectedIds.includes(id) ? this.selectedIds.filter((x) => x !== id) : [...this.selectedIds, id]
    );
  }

  /** Shift-click: select the contiguous range (in panel/top-first order) from the primary to `id`. */
  addRange(id: string) {
    const order = this.layers.slice().reverse().map((l) => l.id); // top-first (panel order)
    const anchor = this.selectedIds[this.selectedIds.length - 1];
    if (!anchor) return this.select([id]);
    const a = order.indexOf(anchor);
    const b = order.indexOf(id);
    if (a < 0 || b < 0) return this.select([id]);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    this.select([...this.selectedIds, ...order.slice(lo, hi + 1)]);
  }

  /** Back-compat single-select wrapper (null clears). */
  selectLayer(id: string | null) {
    this.select(id ? [id] : []);
  }

  /** Nudge every selected, unlocked layer by (dx,dy) document units. Commits one coalesced step. */
  nudgeSelection(dx: number, dy: number) {
    const targets = this.selectedLayers().filter((l) => !l.locked);
    if (!targets.length) return;
    for (const l of targets) l.sprite.position.set(l.sprite.x + dx, l.sprite.y + dy);
    this.syncShadows();
    this.refreshSelection();
    this.commit("nudge");
    this.onChange?.();
  }

  setLayerLocked(id: string, locked: boolean) {
    const l = this.layers.find((x) => x.id === id);
    if (!l || l.locked === locked) return;
    l.locked = locked;
    l.sprite.eventMode = locked ? "none" : "static";
    if (locked) this.selectedIds = this.selectedIds.filter((x) => x !== id);
    this.refreshSelection();
    this.commit();
    this.emit();
  }

  setLayerVisible(id: string, visible: boolean) {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    l.visible = visible;
    l.sprite.visible = visible;
    if (l.shadow) l.shadow.visible = visible;
    this.refreshSelection();
    this.commit();
    this.emit();
  }

  removeLayer(id: string) {
    const i = this.layers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const [l] = this.layers.splice(i, 1);
    l.sprite.destroy();
    l.shadow?.destroy();
    this.selectedIds = this.selectedIds.filter((x) => x !== id);
    this.rebuildWorld();
    this.refreshSelection();
    this.commit();
    this.emit();
  }

  /** Delete every selected, unlocked layer as one undo step (locked layers can't be selected). */
  removeSelected() {
    const ids = this.selectedLayers().filter((l) => !l.locked).map((l) => l.id);
    if (!ids.length) return;
    for (const id of ids) {
      const i = this.layers.findIndex((l) => l.id === id);
      if (i < 0) continue;
      const [l] = this.layers.splice(i, 1);
      l.sprite.destroy();
      l.shadow?.destroy();
    }
    this.selectedIds = [];
    this.rebuildWorld();
    this.refreshSelection();
    this.commit();
    this.emit();
  }

  // ---- Clipboard ----

  /** Snapshot the selected layers for the clipboard (keeps live textures so paste never re-trims). */
  copySelection(): ClipboardEntry[] {
    return this.selectedLayers().map((l) => ({
      tex: l.sprite.texture,
      srcUrl: l.srcUrl,
      trimmed: l.trimmed,
      kind: l.kind,
      name: l.name,
      x: l.sprite.x,
      y: l.sprite.y,
      scaleX: l.sprite.scale.x,
      scaleY: l.sprite.scale.y,
      rotation: l.sprite.rotation,
      shadowDist: l.shadowDist,
      exposure: l.exposure,
      locked: l.locked,
      hasShadow: !!l.shadow,
    }));
  }

  /** Paste clipboard entries as new top layers, offset from the originals, and select them. */
  pasteEntries(entries: ClipboardEntry[]) {
    if (!entries.length) return;
    const newIds: string[] = [];
    for (const e of entries) {
      const layer = this.makeLayer(e.kind, e.name, e.tex, e.hasShadow, e.srcUrl, e.trimmed);
      layer.shadowDist = e.shadowDist;
      layer.exposure = e.exposure;
      layer.locked = e.locked;
      this.applyExposure(layer);
      layer.sprite.position.set(e.x + 24, e.y + 24);
      layer.sprite.scale.set(e.scaleX, e.scaleY);
      layer.sprite.rotation = e.rotation;
      if (e.locked) layer.sprite.eventMode = "none";
      this.layers.push(layer);
      newIds.push(layer.id);
    }
    this.rebuildWorld();
    this.syncShadows();
    this.selectedIds = newIds.filter((id) => !this.layers.find((l) => l.id === id)?.locked);
    this.refreshSelection();
    this.commit();
    this.emit();
  }

  /** Reorder from a top-first list of ids (as the panel displays them). */
  reorderLayers(orderedTopFirst: string[]) {
    const bottomFirst = orderedTopFirst.slice().reverse();
    this.layers.sort((a, b) => bottomFirst.indexOf(a.id) - bottomFirst.indexOf(b.id));
    this.rebuildWorld();
    this.refreshSelection();
    this.commit();
    this.emit();
  }

  // ---- Undo / redo (element & layer actions) ----

  private snapshot(): Snapshot {
    return {
      entries: this.layers.map((l) => ({
        id: l.id,
        name: l.name,
        kind: l.kind,
        visible: l.visible,
        locked: l.locked,
        trimmed: l.trimmed,
        srcUrl: l.srcUrl,
        x: l.sprite.x,
        y: l.sprite.y,
        scaleX: l.sprite.scale.x,
        scaleY: l.sprite.scale.y,
        rotation: l.sprite.rotation,
        shadowDist: l.shadowDist,
        exposure: l.exposure,
        hasShadow: !!l.shadow,
        tex: l.sprite.texture,
      })),
      order: this.layers.map((l) => l.id),
      selectedIds: [...this.selectedIds],
    };
  }

  /** Reconcile the live scene to a snapshot: reuse surviving layers in place, recreate deleted
   *  ones from their live texture (no re-decode/re-trim), and drop ones no longer present. */
  private restore(snap: Snapshot) {
    const byId = new Map(this.layers.map((l) => [l.id, l]));
    const wantIds = new Set(snap.entries.map((e) => e.id));
    for (const l of this.layers) {
      if (!wantIds.has(l.id)) {
        l.sprite.destroy();
        l.shadow?.destroy();
      }
    }
    const next: Layer[] = [];
    for (const e of snap.entries) {
      let l = byId.get(e.id);
      if (!l) {
        l = this.makeLayer(e.kind, e.name, e.tex, e.hasShadow, e.srcUrl, e.trimmed);
        l.id = e.id; // reuse the original id so selection/order match (idCounter only ever grows)
      }
      l.name = e.name;
      l.visible = e.visible;
      l.locked = e.locked;
      l.trimmed = e.trimmed;
      l.srcUrl = e.srcUrl;
      l.shadowDist = e.shadowDist;
      l.exposure = e.exposure;
      l.sprite.position.set(e.x, e.y);
      l.sprite.scale.set(e.scaleX, e.scaleY);
      l.sprite.rotation = e.rotation;
      l.sprite.visible = e.visible;
      l.sprite.eventMode = e.locked ? "none" : "static";
      this.applyExposure(l);
      next.push(l);
    }
    this.layers = next;
    this.selectedIds = snap.selectedIds.filter((id) => next.some((l) => l.id === id));
    this.rebuildWorld();
    this.syncShadows();
    this.refreshSelection();
    this.onLayersChanged?.();
  }

  /** Commit the current state as one history step. `kind` enables coalescing of rapid bursts
   *  of the same action (e.g. arrow-key nudges) into a single undo step. */
  private commit(kind = "") {
    if (!this.present) {
      this.present = this.snapshot();
      return;
    }
    const now = performance.now();
    const coalesce = kind !== "" && kind === this.lastCommitKind && now - this.lastCommitAt < 500;
    if (!coalesce) {
      this.past.push(this.present);
      if (this.past.length > Scene.HISTORY_CAP) this.past.shift();
      this.future = [];
    }
    this.present = this.snapshot();
    this.lastCommitKind = kind;
    this.lastCommitAt = now;
  }

  /** Public commit used by the UI for actions that don't route through a scene mutator
   *  (e.g. committing a slider drag on release). */
  commitHistory() {
    this.commit();
  }

  private resetHistory() {
    this.past = [];
    this.future = [];
    this.present = this.snapshot();
    this.lastCommitKind = "";
    this.lastCommitAt = 0;
  }

  canUndo() {
    return this.past.length > 0;
  }
  canRedo() {
    return this.future.length > 0;
  }

  undo() {
    if (!this.past.length || !this.present) return;
    this.future.push(this.present);
    this.present = this.past.pop()!;
    this.restore(this.present);
    this.lastCommitKind = "";
    this.onChange?.();
  }

  redo() {
    if (!this.future.length || !this.present) return;
    this.past.push(this.present);
    this.present = this.future.pop()!;
    this.restore(this.present);
    this.lastCommitKind = "";
    this.onChange?.();
  }

  // ---- Selection box ----

  private refreshSelection() {
    this.multiOutline.clear();
    const visibleSel = this.selectedLayers().filter((l) => l.visible);
    // Multiple selected → plain outlines only (scale/rotate handles are single-select only).
    if (visibleSel.length > 1) {
      this.selBox.visible = false;
      const lw = 2 / this.worldScale;
      this.multiOutline.lineStyle(lw, 0x2680eb, 1);
      for (const l of visibleSel) {
        const sp = l.sprite;
        const hw = (sp.texture.width * Math.abs(sp.scale.x)) / 2;
        const hh = (sp.texture.height * Math.abs(sp.scale.y)) / 2;
        // Approximate box (axis-aligned around center; ignores per-layer rotation for the group hint).
        this.multiOutline.drawRect(sp.x - hw, sp.y - hh, hw * 2, hh * 2);
      }
      return;
    }
    const layer = visibleSel.length === 1 ? visibleSel[0] : undefined;
    if (!layer) {
      this.selBox.visible = false;
      return;
    }
    this.selBox.visible = true;
    const s = layer.sprite;
    const hw = (s.texture.width * Math.abs(s.scale.x)) / 2;
    const hh = (s.texture.height * Math.abs(s.scale.y)) / 2;
    this.selBox.position.set(s.x, s.y);
    this.selBox.rotation = s.rotation;

    const hs = HANDLE / this.worldScale; // ~constant screen size
    const lw = 2 / this.worldScale;

    this.boxOutline.clear();
    this.boxOutline.lineStyle(lw, 0x2680eb, 1);
    this.boxOutline.drawRect(-hw, -hh, hw * 2, hh * 2);

    const corners = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ];
    this.handles.forEach((h, i) => {
      h.clear();
      h.lineStyle(lw, 0x2680eb, 1).beginFill(0xffffff).drawRect(-hs / 2, -hs / 2, hs, hs).endFill();
      h.position.set(corners[i][0], corners[i][1]);
      h.hitArea = new Rectangle(-hs, -hs, hs * 2, hs * 2);
    });

    this.rotateHandle.clear();
    this.rotateHandle.lineStyle(lw, 0x2680eb, 1).beginFill(0xffffff).drawCircle(0, 0, hs * 0.6).endFill();
    this.rotateHandle.position.set(0, -hh - hs * 2.2);
    this.rotateHandle.hitArea = new Circle(0, 0, hs);
  }

  // ---- Lighting (drives every layer's grade) ----

  private syncShadows() {
    for (const l of this.layers) {
      const sh = l.shadow;
      if (!sh) continue;
      const s = l.sprite;
      // Soft contact shadow: the product's silhouette, slightly larger, nudged a little in
      // the away-from-light direction and softened — a flat-lay shadow hugging the object.
      sh.anchor.set(0.5);
      const w = s.texture.width * Math.abs(s.scale.x);
      const h = s.texture.height * Math.abs(s.scale.y);
      const k = 1.05 + (l.shadowDist - 1) * 0.05; // slightly larger for taller objects
      sh.scale.set(s.scale.x * k, s.scale.y * k);
      sh.rotation = s.rotation;
      const off = Math.max(w, h) * 0.05 * l.shadowDist; // modest offset opposite the light
      sh.position.set(s.x - this.lightDir[0] * off, s.y - this.lightDir[1] * off);
    }
  }

  /** Apply the current preset's shadow character (softness → blur, opacity → alpha) to a
   *  contact-shadow sprite. Hard lights cast crisp dark shadows; soft lights diffuse faint ones. */
  private styleShadow(sh: Sprite) {
    const s = this.lightParams.shadow;
    sh.alpha = Math.min(0.9, (s?.opacity ?? 0.35) + SHADOW_OPACITY_BOOST); // lift for visibility
    const blur = sh.filters?.[0] as BlurFilter | undefined;
    if (blur) blur.blur = s ? 2 + s.softness * 28 : 10;
  }

  applyLighting(p: LightParams) {
    this.lightParams = p;
    this.lightDir = p.dir;
    for (const l of this.layers) {
      l.grade.setParams(p);
      if (l.shadow) this.styleShadow(l.shadow); // restyle existing shadows on preset change
    }
    this.syncShadows();
  }

  setLightAngle(rad: number) {
    const dir: [number, number] = [Math.cos(rad), Math.sin(rad)];
    this.lightDir = dir;
    for (const l of this.layers) l.grade.setDir(dir[0], dir[1]);
    this.syncShadows();
  }

  setHighlights(v: number) {
    this.highlightV = v;
    for (const l of this.layers) l.grade.setHighlight(v);
  }
  setShadows(v: number) {
    this.shadowV = v;
    for (const l of this.layers) l.grade.setShadow(v);
  }
  setExposure(v: number) {
    this.exposureV = v;
    for (const l of this.layers) this.applyExposure(l);
  }
  /** Effective grade exposure = global exposure × this layer's per-layer multiplier. */
  private applyExposure(l: Layer) {
    l.grade.setExposure(this.exposureV * l.exposure);
  }
  setLayerExposure(id: string, v: number) {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    l.exposure = v;
    this.applyExposure(l);
    this.onChange?.();
  }
  /** Color gel as a world-space gradient overlay (aspect-correct: both colors always
   *  present). angle/mix control the gradient direction and transition position. */
  setGel(
    hi: [number, number, number],
    lo: [number, number, number],
    strength: number,
    angle?: number,
    mix?: number
  ) {
    this.gelHi = hi;
    this.gelLo = lo;
    this.gelStrength = strength;
    if (angle !== undefined) this.gelAngle = angle;
    if (mix !== undefined) this.gelMix = mix;
    this.rebuildGel();
  }

  private rebuildGel() {
    if (this.gelStrength <= 0) {
      if (this.gelSprite) this.gelSprite.visible = false;
      return;
    }
    const c = document.createElement("canvas");
    c.width = this.width;
    c.height = this.height;
    drawGelGradient(c.getContext("2d")!, this.width, this.height, this.gelHi, this.gelLo, this.gelAngle, this.gelMix);
    const tex = Texture.from(c);
    if (!this.gelSprite) {
      this.gelSprite = new Sprite(tex);
      this.gelSprite.blendMode = BLEND_MODES.MULTIPLY;
      this.gelSprite.eventMode = "none";
      this.rebuildWorld();
    } else {
      const old = this.gelSprite.texture;
      this.gelSprite.texture = tex;
      old.destroy(true);
    }
    this.gelSprite.visible = true;
    this.gelSprite.alpha = this.gelStrength;
    this.gelSprite.width = this.width;
    this.gelSprite.height = this.height;
    this.gelSprite.position.set(0, 0);
  }

  /** A fresh canvas of the current gel gradient for PSD export (null when off). */
  getGelCanvas(): HTMLCanvasElement | null {
    if (this.gelStrength <= 0) return null;
    const c = document.createElement("canvas");
    c.width = this.width;
    c.height = this.height;
    drawGelGradient(c.getContext("2d")!, this.width, this.height, this.gelHi, this.gelLo, this.gelAngle, this.gelMix);
    return c;
  }

  /** A small gel-gradient swatch (data URL) to send to the final bake as a color reference,
   *  drawn at the document aspect ratio so the gradient direction matches the scene. Null when off. */
  getGelDataURL(maxEdge = 512): string | null {
    if (this.gelStrength <= 0) return null;
    const scale = Math.min(1, maxEdge / Math.max(this.width, this.height));
    const w = Math.max(1, Math.round(this.width * scale));
    const h = Math.max(1, Math.round(this.height * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    drawGelGradient(c.getContext("2d")!, w, h, this.gelHi, this.gelLo, this.gelAngle, this.gelMix);
    return c.toDataURL("image/png");
  }

  /** Render each layer to its own document-sized canvas (bottom-first) for PSD export.
   *  Each layer's pixels include its companion shadow; camera/selection are ignored. */
  exportLayers(): { name: string; visible: boolean; canvas: HTMLCanvasElement }[] {
    const sx = this.world.scale.x;
    const sy = this.world.scale.y;
    const px = this.world.x;
    const py = this.world.y;
    const goboVisible = this.gobo?.visible ?? false;
    const gelVisible = this.gelSprite?.visible ?? false;
    this.world.scale.set(1);
    this.world.position.set(0, 0);
    this.selBox.visible = false;
    this.multiOutline.visible = false;
    this.marqueeBox.visible = false;
    this.artboard.visible = false;
    if (this.gobo) this.gobo.visible = false; // exported separately as its own layer
    if (this.gelSprite) this.gelSprite.visible = false;
    // Hide everything, then reveal one layer at a time.
    for (const l of this.layers) {
      l.sprite.visible = false;
      if (l.shadow) l.shadow.visible = false;
    }

    const out: { name: string; visible: boolean; canvas: HTMLCanvasElement }[] = [];
    for (const l of this.layers) {
      l.sprite.visible = true;
      if (l.shadow) l.shadow.visible = true;
      const rt = RenderTexture.create({ width: this.width, height: this.height, resolution: 1 });
      this.app.renderer.render(this.world, { renderTexture: rt });
      out.push({
        name: l.name,
        visible: l.visible,
        canvas: this.app.renderer.extract.canvas(rt) as HTMLCanvasElement,
      });
      rt.destroy(true);
      l.sprite.visible = false;
      if (l.shadow) l.shadow.visible = false;
    }

    // Restore live visibility, camera, and overlays.
    for (const l of this.layers) {
      l.sprite.visible = l.visible;
      if (l.shadow) l.shadow.visible = l.visible;
    }
    this.world.scale.set(sx, sy);
    this.world.position.set(px, py);
    this.artboard.visible = true;
    this.multiOutline.visible = true;
    this.marqueeBox.visible = true;
    if (this.gobo) this.gobo.visible = goboVisible;
    if (this.gelSprite) this.gelSprite.visible = gelVisible;
    this.refreshSelection();
    return out;
  }

  /** Flattened composite of all layers, ignoring camera zoom/pan and the selection box. */
  /** Render the flat composite. `exposureOffset` (default 0) is a HIDDEN adjustment applied to
   *  the exported image only — used to nudge the brightness of the reference sent to the final
   *  bake without changing the on-screen working canvas. Same units as the exposure slider. */
  async getCompositeDataURL(exposureOffset = 0, resolutionScale = 1): Promise<string> {
    const sx = this.world.scale.x;
    const sy = this.world.scale.y;
    const px = this.world.x;
    const py = this.world.y;
    const boxVisible = this.selBox.visible;
    const artboardVisible = this.artboard.visible;
    this.world.scale.set(1);
    this.world.position.set(0, 0);
    this.selBox.visible = false;
    this.multiOutline.visible = false;
    this.marqueeBox.visible = false;
    this.artboard.visible = false;
    // Temporarily bias exposure for the exported reference only, then restore.
    if (exposureOffset !== 0) {
      const e = Math.max(0, this.exposureV + exposureOffset);
      for (const l of this.layers) l.grade.setExposure(e * l.exposure); // keep per-layer offset
    }

    const rt = RenderTexture.create({ width: this.width, height: this.height, resolution: resolutionScale });
    this.app.renderer.render(this.world, { renderTexture: rt });
    const canvas = this.app.renderer.extract.canvas(rt) as HTMLCanvasElement;
    const url = canvas.toDataURL("image/jpeg", 0.95);
    rt.destroy(true);

    if (exposureOffset !== 0) {
      for (const l of this.layers) this.applyExposure(l); // restore on-screen exposure
    }
    this.world.scale.set(sx, sy);
    this.world.position.set(px, py);
    this.selBox.visible = boxVisible;
    this.multiOutline.visible = true;
    this.marqueeBox.visible = true;
    this.artboard.visible = artboardVisible;
    return url;
  }
}

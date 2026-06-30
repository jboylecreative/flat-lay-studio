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

export type GoboPattern =
  | "none"
  | "blinds"
  | "vblinds"
  | "window"
  | "mesh"
  | "panels"
  | "diagonal"
  | "lattice"
  | "dapple"
  | "leaves"
  | "prompt"
  | "custom";

export interface GoboState {
  pattern: GoboPattern;
  angle: number; // degrees
  scale: number; // 0..1 (pattern size/spacing)
  softness: number; // 0..1 (edge blur)
  intensity: number; // 0..1 (shadow depth)
  customUrl: string; // data URL when pattern === "custom"
  promptText?: string; // verbal gobo description when pattern === "prompt" (bake-only, no mask)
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
 *  over the scene). Procedural patterns + an uploaded image for "custom". */
function drawGobo(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  st: GoboState,
  img?: HTMLImageElement
) {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  const shadow = Math.round(255 * (1 - st.intensity));
  const col = `rgb(${shadow},${shadow},${shadow})`;
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate((st.angle * Math.PI) / 180);
  ctx.filter = `blur(${1 + st.softness * 26}px)`; // softness = edge blur
  ctx.fillStyle = col;
  const big = Math.max(W, H) * 1.8;
  const P = 18 + st.scale * 150; // band period
  let seed = 1234;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const bands = (period: number, thick: number, vertical: boolean) => {
    for (let p = -big; p < big; p += period) {
      if (vertical) ctx.fillRect(p, -big, thick, big * 2);
      else ctx.fillRect(-big, p, big * 2, thick);
    }
  };
  // Dense clustered leaf shadows for organic foliage/dapple.
  const foliage = (clusters: number, perCluster: number, leaf: number) => {
    const spread = big * 0.16 * (0.7 + st.scale);
    const lf = leaf * (0.6 + st.scale * 1.3);
    for (let c = 0; c < clusters; c++) {
      const ccx = (rand() * 2 - 1) * big;
      const ccy = (rand() * 2 - 1) * big;
      for (let i = 0; i < perCluster; i++) {
        const rx = ccx + (rand() * 2 - 1) * spread;
        const ry = ccy + (rand() * 2 - 1) * spread;
        const sz = lf * (0.5 + rand() * 1.2);
        ctx.save();
        ctx.translate(rx, ry);
        ctx.rotate(rand() * Math.PI);
        ctx.beginPath();
        ctx.ellipse(0, 0, sz, sz * (0.28 + rand() * 0.35), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  };

  if (st.pattern === "custom" && img) {
    const dw = big * (0.5 + st.scale * 1.6);
    ctx.globalAlpha = st.intensity;
    ctx.drawImage(img, -dw / 2, -dw / 2, dw, dw);
    ctx.globalAlpha = 1;
  } else if (st.pattern === "blinds") {
    bands(P, P * 0.55, false);
  } else if (st.pattern === "vblinds") {
    bands(P, P * 0.55, true);
  } else if (st.pattern === "window") {
    bands(P, P * 0.5, false);
    bands(P, P * 0.22, true);
  } else if (st.pattern === "mesh") {
    const m = P * 0.4;
    bands(m, m * 0.45, false);
    bands(m, m * 0.45, true);
  } else if (st.pattern === "panels") {
    bands(P * 1.9, P * 0.12, false);
    bands(P * 1.9, P * 0.12, true);
  } else if (st.pattern === "diagonal") {
    ctx.rotate(Math.PI / 4);
    bands(P, P * 0.5, false);
  } else if (st.pattern === "lattice") {
    ctx.rotate(Math.PI / 4);
    bands(P, P * 0.28, false);
    bands(P, P * 0.28, true);
  } else if (st.pattern === "dapple") {
    foliage(34, 26, 22); // ~880 leaf shadows in clusters
  } else if (st.pattern === "leaves") {
    foliage(48, 40, 14); // ~1900, denser and finer
  }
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
 * and the contact shadow balloon past it.
 */
async function loadTrimmedTexture(url: string): Promise<Texture> {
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
  if (maxX < minX) return Texture.from(img); // no opaque pixels — use as-is
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const out = document.createElement("canvas");
  out.width = cw;
  out.height = ch;
  out.getContext("2d")!.drawImage(c, minX, minY, cw, ch, 0, 0, cw, ch);
  return Texture.from(out);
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
}

interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  sprite: Sprite;
  grade: RelightFilter; // per-layer lighting grade (driven globally so the look is consistent)
  shadow?: Sprite; // companion silhouette shadow (product/props)
  visible: boolean;
  seq: number; // creation order (for upload-order reference prioritization)
  srcUrl?: string; // original uploaded/generated image (the fidelity reference)
  shadowDist: number; // per-layer shadow length/offset (1 = default)
  exposure: number; // per-layer exposure multiplier on top of the global exposure (1 = neutral)
}

type Action =
  | { type: "pan"; startPointer: { x: number; y: number }; startWorld: { x: number; y: number } }
  | { type: "move"; layer: Layer; dx: number; dy: number }
  | { type: "scale"; layer: Layer; startDist: number; startScaleX: number; startScaleY: number }
  | { type: "rotate"; layer: Layer; startAngle: number; startRot: number }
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
  private selectedId: string | null = null;
  private idCounter = 0;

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
  private goboState: GoboState = { pattern: "none", angle: 0, scale: 0.5, softness: 0.3, intensity: 0.5, customUrl: "" };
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
    this.world.addChild(this.selBox); // selection UI lives above the (clipped) content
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
    // "prompt" is verbal-only — it guides the final bake but renders no mask on the canvas.
    if (this.goboState.pattern === "none" || this.goboState.pattern === "prompt") {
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
    if (this.goboState.pattern === "none") return null;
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
    // Reached the stage = clicked empty space (sprites/handles stop propagation) → deselect.
    this.selectLayer(null);
  };

  private onLayerDown(layer: Layer, e: FederatedPointerEvent) {
    if (this.spaceDown) return; // let the stage handle panning
    this.selectLayer(layer.id);
    const local = this.world.toLocal(e.global);
    this.action = { type: "move", layer, dx: local.x - layer.sprite.x, dy: local.y - layer.sprite.y };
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
      a.layer.sprite.position.set(local.x - a.dx, local.y - a.dy);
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
    const wasEdit = this.action !== null && this.action.type !== "pan";
    this.action = null;
    if (wasEdit) this.onChange?.(); // a move/scale/rotate just committed
  };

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
    srcUrl?: string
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
      seq,
      srcUrl,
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

  private selected(): Layer | undefined {
    return this.layers.find((l) => l.id === this.selectedId);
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
    this.emit();
  }

  /** Add a product as a new movable layer on top (multiple products allowed). */
  async addProduct(url: string, name: string) {
    const tex = await loadTrimmedTexture(url);
    const layer = this.makeLayer("product", name, tex, true, url);
    layer.sprite.position.set(this.width / 2, this.height / 2);
    layer.sprite.scale.set(1); // native 1:1 — on-canvas size reflects the product's true resolution
    this.layers.push(layer); // top
    this.rebuildWorld();
    this.syncShadows();
    this.selectLayer(layer.id);
    this.emit();
  }

  /** Duplicate a layer (product/prop/background) just above the original, nudged over. */
  duplicateLayer(id: string) {
    const i = this.layers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const src = this.layers[i];
    const dup = this.makeLayer(src.kind, `${src.name} copy`, src.sprite.texture, !!src.shadow, src.srcUrl);
    dup.shadowDist = src.shadowDist; // keep the original's tuned shadow length
    dup.sprite.position.set(src.sprite.x + 24, src.sprite.y + 24);
    dup.sprite.scale.set(src.sprite.scale.x, src.sprite.scale.y);
    dup.sprite.rotation = src.sprite.rotation;
    dup.visible = src.visible;
    this.layers.splice(i + 1, 0, dup); // just above the original
    this.rebuildWorld();
    this.syncShadows();
    this.selectLayer(dup.id);
    this.emit();
  }

  renameLayer(id: string, name: string) {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    const trimmed = name.trim();
    if (trimmed) l.name = trimmed;
    this.emit();
  }

  /** Add a prop as its own (transparent) movable layer on top. */
  async addProp(url: string, name = "Prop") {
    const tex = await loadTrimmedTexture(url);
    const propCount = this.layers.filter((l) => l.kind === "prop").length;
    const layer = this.makeLayer("prop", `${name} ${propCount + 1}`, tex, true, url);
    layer.sprite.position.set(this.width / 2, this.height / 2);
    layer.sprite.scale.set((this.width * 0.3) / tex.width);
    this.layers.push(layer); // top
    this.rebuildWorld();
    this.syncShadows();
    this.selectLayer(layer.id);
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
    }));
  }

  /** Remove all layers (used when switching projects). */
  clearLayers() {
    for (const l of this.layers) {
      l.sprite.destroy();
      l.shadow?.destroy();
    }
    this.layers = [];
    this.selectedId = null;
    this.rebuildWorld();
    this.refreshSelection();
    this.emit();
  }

  /** Rebuild the layer stack from a serialized project. */
  async loadLayers(serialized: SerializedLayer[]) {
    this.clearLayers();
    for (const s of serialized) {
      if (!s.srcUrl) continue;
      const tex = s.kind === "background" ? await loadTexture(s.srcUrl) : await loadTrimmedTexture(s.srcUrl);
      const layer = this.makeLayer(s.kind, s.name, tex, s.kind !== "background", s.srcUrl);
      layer.visible = s.visible;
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
        selected: l.id === this.selectedId,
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

  selectLayer(id: string | null) {
    this.selectedId = id;
    this.refreshSelection();
    this.emit();
  }

  setLayerVisible(id: string, visible: boolean) {
    const l = this.layers.find((x) => x.id === id);
    if (!l) return;
    l.visible = visible;
    l.sprite.visible = visible;
    if (l.shadow) l.shadow.visible = visible;
    this.refreshSelection();
    this.emit();
  }

  removeLayer(id: string) {
    const i = this.layers.findIndex((l) => l.id === id);
    if (i < 0) return;
    const [l] = this.layers.splice(i, 1);
    l.sprite.destroy();
    l.shadow?.destroy();
    if (this.selectedId === id) this.selectedId = null;
    this.rebuildWorld();
    this.refreshSelection();
    this.emit();
  }

  /** Reorder from a top-first list of ids (as the panel displays them). */
  reorderLayers(orderedTopFirst: string[]) {
    const bottomFirst = orderedTopFirst.slice().reverse();
    this.layers.sort((a, b) => bottomFirst.indexOf(a.id) - bottomFirst.indexOf(b.id));
    this.rebuildWorld();
    this.refreshSelection();
    this.emit();
  }

  // ---- Selection box ----

  private refreshSelection() {
    const layer = this.selected();
    if (!layer || !layer.visible) {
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
    this.artboard.visible = artboardVisible;
    return url;
  }
}

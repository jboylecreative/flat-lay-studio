import { Scene, type GoboState, type ClipboardEntry } from "./scene";
import { LIGHTING_PRESETS, GEL_PRESETS, presetTone, lightingBakeInstruction, type LightingPreset, type GelPreset } from "./lighting";
import { generateBackground, generateProp, generateGobo, integrateProduct, removeBackground } from "./api";
import { initGallery, purgeSentRefs, type GalleryHandle } from "./gallery";
import {
  listProjects,
  saveProject,
  deleteProject,
  newProject,
  type Project,
} from "./projects";
import { writePsd } from "ag-psd";
import "./styles.css";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// Canvas Size = the true working document resolution (and the res new bg/props generate at, and
// the composite res sent to the bake). Output Resolution = only the final nano-banana bake output.
const canvasPx = (size: string): number => (size === "1K" ? 1024 : size === "4K" ? 4096 : 2048);
let canvasSize = "2K"; // working document longest edge
let outputResolution = "2K"; // final bake output
const scene = new Scene($("stage"), canvasPx(canvasSize));

let doc = { width: canvasPx(canvasSize), height: canvasPx(canvasSize) };
function aspectDims(ar: string, longEdge = canvasPx(canvasSize)): { width: number; height: number } {
  const [w, h] = ar.split(":").map(Number);
  return w >= h
    ? { width: longEdge, height: Math.round((longEdge * h) / w) }
    : { width: Math.round((longEdge * w) / h), height: longEdge };
}
($("aspect") as HTMLSelectElement).addEventListener("change", (e) => {
  doc = aspectDims((e.target as HTMLSelectElement).value);
  scene.resizeDocument(doc.width, doc.height); // reposition proportionally, keep element sizes
  markDirty();
});
($("canvasSize") as HTMLSelectElement).addEventListener("change", (e) => {
  canvasSize = (e.target as HTMLSelectElement).value;
  doc = aspectDims(($("aspect") as HTMLSelectElement).value);
  scene.resizeDocument(doc.width, doc.height);
  markDirty();
});
($("outputRes") as HTMLSelectElement).addEventListener("change", (e) => {
  outputResolution = (e.target as HTMLSelectElement).value;
  markDirty();
});

let currentLighting: LightingPreset = LIGHTING_PRESETS[0];
// Prompt-based lighting: when active, the user's text drives the final bake instead of a preset.
let lightingIsPrompt = false;
let lightingPromptText = "";
let gallery: GalleryHandle | undefined;

// --- Project state (the gallery + scene are initialized when a project opens) ---
let currentProject: Project | null = null;
let loadingProject = false;
let currentLightAngle = Math.atan2(LIGHTING_PRESETS[0].light.dir[1], LIGHTING_PRESETS[0].light.dir[0]);
let saveTimer: number | undefined;

function markDirty() {
  if (!currentProject || loadingProject) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveCurrentProject, 600);
}
async function saveCurrentProject() {
  if (!currentProject) return;
  currentProject.updatedAt = Date.now();
  currentProject.aspect = ($("aspect") as HTMLSelectElement).value;
  currentProject.canvasSize = canvasSize;
  currentProject.resolution = outputResolution; // `resolution` = final bake output (back-compat)
  currentProject.lighting = {
    presetId: currentLighting.id,
    highlight: parseFloat(($("highlights") as HTMLInputElement).value),
    shadow: parseFloat(($("shadows") as HTMLInputElement).value),
    exposure: parseFloat(($("exposure") as HTMLInputElement).value),
    angle: currentLightAngle,
    isPrompt: lightingIsPrompt,
    promptText: lightingPromptText,
  };
  currentProject.gel = {
    hi: currentGel.hi,
    lo: currentGel.lo,
    strength: currentGel.strength,
    angle: currentGel.angle,
    mix: currentGel.mix,
  };
  currentProject.gobo = { ...currentGobo };
  currentProject.goboHistory = goboHistory;
  currentProject.layers = scene.serialize();
  await saveProject(currentProject);
}

const setStatus = (msg: string, error = false) => {
  const el = $("status");
  el.textContent = msg;
  el.style.color = error ? "#ff8a80" : "#e7e7e7";
};

function fileToDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

// --- Reference images (lighting + background + prop), threaded into generations ---
let lightingRefUri: string | null = null;
let bgRefUri: string | null = null;
let propRefUri: string | null = null;
function showRef(boxId: string, name: string | null, onClear: () => void) {
  const box = $(boxId);
  box.innerHTML = "";
  if (!name) return;
  const span = document.createElement("span");
  span.textContent = `✓ ${name}`;
  const btn = document.createElement("button");
  btn.className = "ref-clear";
  btn.textContent = "✕";
  btn.onclick = onClear;
  box.append(span, btn);
}
($("lightRefFile") as HTMLInputElement).addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  if (!f) return;
  lightingRefUri = await fileToDataURL(f);
  showRef("lightRefInfo", f.name, () => {
    lightingRefUri = null;
    showRef("lightRefInfo", null, () => {});
  });
  input.value = "";
});
($("propRefFile") as HTMLInputElement).addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  if (!f) return;
  propRefUri = await fileToDataURL(f);
  showRef("propRefInfo", f.name, () => {
    propRefUri = null;
    showRef("propRefInfo", null, () => {});
  });
  input.value = "";
});
($("bgRefFile") as HTMLInputElement).addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  if (!f) return;
  bgRefUri = await fileToDataURL(f);
  showRef("bgRefInfo", f.name, () => {
    bgRefUri = null;
    showRef("bgRefInfo", null, () => {});
  });
  input.value = "";
});

const tilesEl = $("tiles");

// --- Key-light direction dial (sets the angle the key light comes from) ---
const dial = $("lightDial");
const dialHandle = dial.querySelector(".dial-handle") as HTMLElement;
function placeDialHandle(rad: number) {
  const r = 17;
  dialHandle.style.transform = `translate(calc(-50% + ${Math.cos(rad) * r}px), calc(-50% + ${
    Math.sin(rad) * r
  }px))`;
}
function dialAngle(e: PointerEvent): number {
  const rect = dial.getBoundingClientRect();
  return Math.atan2(e.clientY - (rect.top + rect.height / 2), e.clientX - (rect.left + rect.width / 2));
}
let dialDragging = false;
function dialUpdate(e: PointerEvent) {
  const a = dialAngle(e);
  currentLightAngle = a;
  scene.setLightAngle(a);
  placeDialHandle(a);
  markDirty();
}
dial.addEventListener("pointerdown", (e) => {
  dialDragging = true;
  dialUpdate(e as PointerEvent);
});
window.addEventListener("pointermove", (e) => {
  if (dialDragging) dialUpdate(e as PointerEvent);
});
window.addEventListener("pointerup", () => {
  dialDragging = false;
});

// --- Lighting tiles: pick a look → instant native grade on background + product ---
// Set the exposure/highlights/shadows sliders + readouts and apply them to the scene.
function setLightLevels(highlight: number, shadow: number, exposure: number) {
  ($("highlights") as HTMLInputElement).value = String(highlight);
  $("highlightsVal").textContent = highlight.toFixed(2);
  scene.setHighlights(highlight);
  ($("shadows") as HTMLInputElement).value = String(shadow);
  $("shadowsVal").textContent = shadow.toFixed(2);
  scene.setShadows(shadow);
  ($("exposure") as HTMLInputElement).value = String(exposure);
  $("exposureVal").textContent = exposure.toFixed(2);
  scene.setExposure(exposure);
}

function selectLighting(p: LightingPreset, btn: HTMLButtonElement) {
  currentLighting = p;
  lightingIsPrompt = false;
  ($("lightPrompt") as HTMLElement).hidden = true;
  for (const b of tilesEl.querySelectorAll("button")) b.classList.remove("active");
  btn.classList.add("active");
  scene.applyLighting(p.light);
  const t = presetTone(p.id); // snap exposure/highlights/shadows to this look's defaults
  setLightLevels(t.highlight, t.shadow, t.exposure);
  currentLightAngle = Math.atan2(p.light.dir[1], p.light.dir[0]);
  placeDialHandle(currentLightAngle);
  setStatus(`Lighting: ${p.label}.`);
  markDirty();
}

LIGHTING_PRESETS.forEach((p, i) => {
  const btn = document.createElement("button");
  btn.innerHTML = `<span class="swatch" style="background:${p.swatch}"></span><span class="name">${p.label}</span>`;
  btn.onclick = () => selectLighting(p, btn);
  tilesEl.appendChild(btn);
  if (i === 0) {
    currentLighting = p;
    btn.classList.add("active"); // default look; relights once a background exists
    scene.applyLighting(p.light); // prime both grades to the default look
    placeDialHandle(Math.atan2(p.light.dir[1], p.light.dir[0]));
  }
});

// "Custom…" tile: verbal lighting that drives the final bake (the canvas grade is left to the
// sliders/dial). Selecting it reveals the text box; typing keeps the working look untouched.
const lightPromptBox = $("lightPrompt") as HTMLTextAreaElement;
const customLightBtn = document.createElement("button");
customLightBtn.innerHTML =
  `<span class="swatch" style="background:linear-gradient(135deg,#3a3a3a,#5a5a5a)">` +
  `<span class="tile-glyph">✎</span></span><span class="name">Custom…</span>`;
customLightBtn.onclick = () => {
  lightingIsPrompt = true;
  lightPromptBox.hidden = false;
  lightPromptBox.focus();
  for (const b of tilesEl.querySelectorAll("button")) b.classList.remove("active");
  customLightBtn.classList.add("active");
  setStatus("Custom lighting: describe the setup; it drives the final render.");
  markDirty();
};
tilesEl.appendChild(customLightBtn);
lightPromptBox.addEventListener("input", () => {
  lightingPromptText = lightPromptBox.value;
  markDirty();
});

/** The lighting instruction sent to the final bake — the user's prompt when in custom mode,
 *  otherwise the selected preset's researched description + derived direction. */
function lightingInstruction(): string {
  if (lightingIsPrompt && lightingPromptText.trim()) {
    return (
      `${lightingPromptText.trim()} Make every product and prop shadow fall in one consistent ` +
      `direction, matching the rough shadows already visible in the first (layout) image.`
    );
  }
  // Use the LIVE light direction (the dial may have rotated it off the preset default), so the
  // bake's shadow angle matches what the user set in the UI — not the preset's hardcoded vector.
  const dir: [number, number] = [Math.cos(currentLightAngle), Math.sin(currentLightAngle)];
  return lightingBakeInstruction(currentLighting, dir);
}
const lightingLabel = () => (lightingIsPrompt ? "Custom lighting" : currentLighting.label);

// --- Highlight / shadow / exposure (global, applies on top of the selected look) ---
function wireSlider(id: string, apply: (v: number) => void) {
  const input = $(id) as HTMLInputElement;
  const out = $(`${id}Val`);
  const update = () => {
    const v = parseFloat(input.value);
    apply(v);
    out.textContent = v.toFixed(2);
    markDirty();
  };
  input.addEventListener("input", update);
  update(); // initialize readout + apply default
}
wireSlider("highlights", (v) => scene.setHighlights(v));
wireSlider("shadows", (v) => scene.setShadows(v));
wireSlider("exposure", (v) => scene.setExposure(v));

// --- Color / Gel: duotone tint tiles + a custom color, applied over the scene ---
type RGB = [number, number, number];
const gelTilesEl = $("gelTiles");
const gelHiInput = $("gelColorHi") as HTMLInputElement;
const gelLoInput = $("gelColorLo") as HTMLInputElement;
const gelStrengthInput = $("gelStrength") as HTMLInputElement;
let currentGel = { hi: [1, 1, 1] as RGB, lo: [1, 1, 1] as RGB, strength: 0, angle: 135, mix: 0.5 };
let currentGelLabel = ""; // active preset label, or "Custom" for hand-picked colors ("" = none)

const hexToRgb01 = (hex: string): RGB => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
const rgb01ToHex = (c: RGB): string =>
  "#" + c.map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0")).join("");
function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}
function applyGel() {
  scene.setGel(currentGel.hi, currentGel.lo, currentGel.strength, currentGel.angle, currentGel.mix);
  gelStrengthInput.value = String(currentGel.strength);
  $("gelStrengthVal").textContent = currentGel.strength.toFixed(2);
  gelHiInput.value = rgb01ToHex(currentGel.hi);
  gelLoInput.value = rgb01ToHex(currentGel.lo);
  ($("gelAngle") as HTMLInputElement).value = String(currentGel.angle);
  $("gelAngleVal").textContent = String(Math.round(currentGel.angle));
  ($("gelMix") as HTMLInputElement).value = String(currentGel.mix);
  $("gelMixVal").textContent = currentGel.mix.toFixed(2);
}
function selectGel(p: GelPreset, btn: HTMLButtonElement) {
  currentGel = { ...currentGel, hi: [...p.hi] as RGB, lo: [...p.lo] as RGB, strength: p.strength };
  currentGelLabel = p.strength > 0 ? p.label : "";
  for (const b of gelTilesEl.querySelectorAll("button")) b.classList.remove("active");
  btn.classList.add("active");
  applyGel();
  markDirty();
}
GEL_PRESETS.forEach((p, i) => {
  const btn = document.createElement("button");
  btn.innerHTML = `<span class="swatch" style="background:${p.swatch}"></span><span class="name">${p.label}</span>`;
  btn.onclick = () => selectGel(p, btn);
  gelTilesEl.appendChild(btn);
  if (i === 0) btn.classList.add("active"); // None
});
function onGelColorChange() {
  const hi = hexToRgb01(gelHiInput.value);
  const lo = hexToRgb01(gelLoInput.value);
  const strength = currentGel.strength > 0 ? currentGel.strength : 0.5;
  currentGel = { ...currentGel, hi, lo, strength };
  currentGelLabel = "Custom";
  for (const b of gelTilesEl.querySelectorAll("button")) b.classList.remove("active");
  applyGel();
  markDirty();
}
// The color-gel instruction for the final bake: names the exact gel colors (hex) + direction so
// nano-banana grades the scene as if lit through those studio gels. The gel is ALSO baked into the
// composite, but the master prompt tells the model to discard the composite's color grade — this
// clause (plus the gradient reference image) tells it the gel cast is intentional. Undefined when off.
function gelDescription(): string | undefined {
  if (currentGel.strength <= 0) return undefined;
  const hi = rgb01ToHex(currentGel.hi);
  const lo = rgb01ToHex(currentGel.lo);
  const label = currentGelLabel && currentGelLabel !== "Custom" ? ` (a "${currentGelLabel}" gel look)` : "";
  return (
    `COLOR GEL${label}: Grade the whole scene as if lit through colored studio lighting gels forming a ` +
    `two-tone gradient — ${hi} on one side transitioning to ${lo} on the other, oriented at about ` +
    `${Math.round(currentGel.angle)} degrees. Push these gel colors into the highlights and midtones of ` +
    `the lighting across the surface, product, and props. This colored cast is intentional and part of ` +
    `the creative lighting — apply it; do NOT neutralize it back to white balance. The provided ` +
    `two-color gradient swatch is the color reference for these gels.`
  );
}
gelHiInput.addEventListener("input", onGelColorChange);
gelLoInput.addEventListener("input", onGelColorChange);
gelStrengthInput.addEventListener("input", () => {
  currentGel.strength = parseFloat(gelStrengthInput.value);
  scene.setGel(currentGel.hi, currentGel.lo, currentGel.strength, currentGel.angle, currentGel.mix);
  $("gelStrengthVal").textContent = currentGel.strength.toFixed(2);
  markDirty();
});
($("gelAngle") as HTMLInputElement).addEventListener("input", (e) => {
  currentGel.angle = parseFloat((e.target as HTMLInputElement).value);
  $("gelAngleVal").textContent = String(Math.round(currentGel.angle));
  scene.setGel(currentGel.hi, currentGel.lo, currentGel.strength, currentGel.angle, currentGel.mix);
  markDirty();
});
($("gelMix") as HTMLInputElement).addEventListener("input", (e) => {
  currentGel.mix = parseFloat((e.target as HTMLInputElement).value);
  $("gelMixVal").textContent = currentGel.mix.toFixed(2);
  scene.setGel(currentGel.hi, currentGel.lo, currentGel.strength, currentGel.angle, currentGel.mix);
  markDirty();
});

// --- Gobo: an AI-generated or uploaded B&W mask, applied as a manipulable multiply overlay ---
let currentGobo: GoboState = { pattern: "none", visible: true, angle: 0, scale: 1, softness: 0.3, opacity: 0.5, stretchX: 1, stretchY: 1, offsetX: 0, offsetY: 0, invert: false, customUrl: "", promptText: "" };
// Recent gobos (generated or uploaded) the user can flip between and re-apply.
let goboHistory: { url: string; prompt: string }[] = [];
const GOBO_HISTORY_CAP = 8;
function applyGobo() {
  void scene.setGobo(currentGobo);
}
// A textual description of the active gobo for the final-bake prompt (so nano-banana reinforces
// the patterned shadows it already sees multiplied into the composite). promptText is required
// for both generate and upload, so it's always present when a gobo is active.
function goboDescription(): string | undefined {
  if (currentGobo.pattern !== "image" || !currentGobo.customUrl || !currentGobo.visible) return undefined;
  const text = (currentGobo.promptText ?? "").trim();
  return (
    `GOBO: A black-and-white gobo lighting mask is overlaid over the whole scene (already visible ` +
    `in the provided composite)${text ? `, depicting: ${text}` : ""}. Reproduce these patterned ` +
    `light-and-shadow shapes cast consistently across the surface, the product, and the props, ` +
    `matching the scale and angle shown.`
  );
}

function clearGobo() {
  currentGobo = { ...currentGobo, pattern: "none", customUrl: "" }; // keep promptText for a re-generate
  showRef("goboFileInfo", null, () => {});
  applyGobo();
  renderGoboHistory();
  markDirty();
}

// --- Gobo history: thumbnails of recent gobos; click to re-apply, ✕ to remove ---
function addGoboToHistory(url: string, prompt: string) {
  goboHistory = goboHistory.filter((g) => g.url !== url); // de-dupe / move to front
  goboHistory.unshift({ url, prompt });
  if (goboHistory.length > GOBO_HISTORY_CAP) goboHistory = goboHistory.slice(0, GOBO_HISTORY_CAP);
  renderGoboHistory();
}
function applyGoboFromHistory(entry: { url: string; prompt: string }) {
  currentGobo = { ...currentGobo, pattern: "image", visible: true, customUrl: entry.url, promptText: entry.prompt };
  ($("goboPrompt") as HTMLTextAreaElement).value = entry.prompt;
  ($("goboVisible") as HTMLInputElement).checked = true;
  showRef("goboFileInfo", "gobo mask", clearGobo);
  void scene.setGobo(currentGobo);
  renderGoboHistory();
  markDirty();
}
function renderGoboHistory() {
  const strip = $("goboHistory");
  strip.innerHTML = "";
  for (const entry of goboHistory) {
    const b = document.createElement("button");
    b.className = `gobo-thumb${entry.url === currentGobo.customUrl ? " active" : ""}`;
    b.title = entry.prompt || "gobo";
    const img = document.createElement("img");
    img.src = entry.url;
    b.appendChild(img);
    b.onclick = () => applyGoboFromHistory(entry);
    const del = document.createElement("span");
    del.className = "gobo-thumb-del";
    del.textContent = "✕";
    del.title = "Remove from history";
    del.onclick = (e) => {
      e.stopPropagation();
      goboHistory = goboHistory.filter((g) => g.url !== entry.url);
      renderGoboHistory();
      markDirty();
    };
    b.appendChild(del);
    strip.appendChild(b);
  }
}
($("goboVisible") as HTMLInputElement).addEventListener("change", (e) => {
  currentGobo.visible = (e.target as HTMLInputElement).checked;
  applyGobo();
  markDirty();
});
($("goboInvert") as HTMLInputElement).addEventListener("change", (e) => {
  currentGobo.invert = (e.target as HTMLInputElement).checked;
  applyGobo();
  markDirty();
});
($("goboPrompt") as HTMLTextAreaElement).addEventListener("input", (e) => {
  currentGobo.promptText = (e.target as HTMLTextAreaElement).value;
  markDirty();
});
$("genGobo").addEventListener("click", async () => {
  const prompt = ($("goboPrompt") as HTMLTextAreaElement).value.trim();
  if (!prompt) return setStatus("Describe the gobo first.", true);
  setBusy(true);
  setStatus("Generating gobo… (nano-banana)");
  try {
    const url = await generateGobo(prompt, doc, canvasSize);
    currentGobo = { ...currentGobo, pattern: "image", visible: true, customUrl: url, promptText: prompt };
    ($("goboVisible") as HTMLInputElement).checked = true;
    await scene.setGobo(currentGobo);
    showRef("goboFileInfo", "generated gobo", clearGobo);
    addGoboToHistory(url, prompt);
    setStatus("Gobo applied. Adjust angle, scale, softness, opacity, stretch, and skew.");
    markDirty();
  } catch (err) {
    setStatus((err as Error).message, true);
  } finally {
    setBusy(false);
  }
});
($("goboFile") as HTMLInputElement).addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  if (!f) return;
  if (!($("goboPrompt") as HTMLTextAreaElement).value.trim()) {
    input.value = "";
    return setStatus("Enter a gobo description above before uploading.", true);
  }
  const url = await fileToDataURL(f);
  const prompt = ($("goboPrompt") as HTMLTextAreaElement).value.trim();
  currentGobo = { ...currentGobo, pattern: "image", visible: true, customUrl: url, promptText: prompt };
  ($("goboVisible") as HTMLInputElement).checked = true;
  showRef("goboFileInfo", f.name, clearGobo);
  addGoboToHistory(url, prompt);
  applyGobo();
  markDirty();
  input.value = "";
});
type GoboSliderKey = "angle" | "scale" | "softness" | "opacity" | "stretchX" | "stretchY" | "offsetX" | "offsetY";
function wireGoboSlider(id: string, key: GoboSliderKey) {
  const input = $(id) as HTMLInputElement;
  const out = $(`${id}Val`);
  const isDegrees = key === "angle";
  input.addEventListener("input", () => {
    const v = parseFloat(input.value);
    currentGobo[key] = v;
    out.textContent = isDegrees ? String(Math.round(v)) : v.toFixed(2);
    applyGobo();
    markDirty();
  });
}
wireGoboSlider("goboAngle", "angle");
wireGoboSlider("goboScale", "scale");
wireGoboSlider("goboSoftness", "softness");
wireGoboSlider("goboOpacity", "opacity");
wireGoboSlider("goboStretchX", "stretchX");
wireGoboSlider("goboStretchY", "stretchY");
wireGoboSlider("goboOffsetX", "offsetX");
wireGoboSlider("goboOffsetY", "offsetY");

// --- Collapsible side-panel sections (click the header to twirl) ---
for (const sec of document.querySelectorAll<HTMLElement>("section.collapsible")) {
  const h = sec.querySelector("h2");
  if (!h) continue;
  const tw = document.createElement("span");
  tw.className = "twirl";
  tw.textContent = sec.classList.contains("collapsed") ? "▸ " : "▾ ";
  h.prepend(tw);
  h.addEventListener("click", () => {
    const collapsed = sec.classList.toggle("collapsed");
    tw.textContent = collapsed ? "▸ " : "▾ ";
  });
}

// --- Layers panel (visibility, drag-reorder, delete, select) ---
const layersEl = $("layers");
let dragId: string | null = null;
function renderLayers() {
  layersEl.innerHTML = "";
  const layers = scene.getLayers(); // top-first
  if (layers.length === 0) {
    layersEl.innerHTML = `<div class="layers-empty">No layers yet — add a background or product.</div>`;
    return;
  }
  for (const l of layers) {
    const row = document.createElement("div");
    row.className = `layer-row${l.selected ? " selected" : ""}${l.visible ? "" : " hidden"}${l.locked ? " locked" : ""}`;
    row.draggable = !l.locked;

    const eye = document.createElement("button");
    eye.textContent = l.visible ? "◉" : "○";
    eye.title = "Toggle visibility";
    eye.onclick = (e) => {
      e.stopPropagation();
      scene.setLayerVisible(l.id, !l.visible);
    };

    const lock = document.createElement("button");
    lock.textContent = l.locked ? "🔒" : "🔓";
    lock.title = l.locked ? "Unlock layer" : "Lock layer";
    lock.onclick = (e) => {
      e.stopPropagation();
      scene.setLayerLocked(l.id, !l.locked);
    };

    const name = document.createElement("span");
    name.className = "layer-name";
    name.textContent = l.name;
    name.title = "Double-click to rename";
    name.ondblclick = (e) => {
      e.stopPropagation();
      const input = document.createElement("input");
      input.type = "text";
      input.className = "layer-name-edit";
      input.value = l.name;
      input.onclick = (ev) => ev.stopPropagation();
      input.onkeydown = (ev) => {
        if (ev.key === "Enter") input.blur();
        else if (ev.key === "Escape") {
          input.value = l.name;
          input.blur();
        }
      };
      input.onblur = () => scene.renameLayer(l.id, input.value);
      name.replaceWith(input);
      input.focus();
      input.select();
    };

    const dup = document.createElement("button");
    dup.textContent = "⎘";
    dup.title = "Duplicate layer";
    dup.onclick = (e) => {
      e.stopPropagation();
      scene.duplicateLayer(l.id);
    };

    const del = document.createElement("button");
    del.textContent = "✕";
    del.title = "Delete layer";
    del.onclick = (e) => {
      e.stopPropagation();
      scene.removeLayer(l.id);
    };

    row.append(eye, lock, name, dup, del);
    row.onclick = (e) => {
      if (l.locked) return; // locked layers can't be selected
      if (e.metaKey || e.ctrlKey) scene.toggleSelect(l.id);
      else if (e.shiftKey) scene.addRange(l.id);
      else scene.select([l.id]);
    };
    row.addEventListener("dragstart", () => {
      dragId = l.id;
    });
    row.addEventListener("dragover", (e) => {
      e.preventDefault();
      row.classList.add("dragover");
    });
    row.addEventListener("dragleave", () => row.classList.remove("dragover"));
    row.addEventListener("drop", (e) => {
      e.preventDefault();
      row.classList.remove("dragover");
      if (dragId && dragId !== l.id) reorderLayers(dragId, l.id);
      dragId = null;
    });
    layersEl.appendChild(row);
  }
  // Per-selected-layer controls reflect a single selected (non-background) layer. With a
  // multi-selection they're disabled (these are per-element tweaks; groups only move/lock/copy).
  const selectedRows = layers.filter((l) => l.selected);
  const sel = selectedRows.length === 1 ? selectedRows[0] : undefined;
  const editable = !!sel && sel.kind !== "background";
  shadowLenInput.disabled = !editable;
  layerExpInput.disabled = !editable;
  if (editable && sel) {
    shadowLenInput.value = String(sel.shadowDist);
    $("shadowLenVal").textContent = sel.shadowDist.toFixed(1);
    layerExpInput.value = String(sel.exposure);
    $("layerExpVal").textContent = sel.exposure.toFixed(2);
  }
}
const shadowLenInput = $("shadowLen") as HTMLInputElement;
const layerExpInput = $("layerExp") as HTMLInputElement;
// The single selected layer (per-layer controls only apply to a single selection).
const selectedId = () => {
  const sel = scene.getLayers().filter((l) => l.selected);
  return sel.length === 1 ? sel[0].id : undefined;
};
shadowLenInput.addEventListener("input", () => {
  const id = selectedId();
  if (!id) return;
  const v = parseFloat(shadowLenInput.value);
  $("shadowLenVal").textContent = v.toFixed(1);
  scene.setLayerShadowDist(id, v); // fires onChange → autosave (visual only)
});
shadowLenInput.addEventListener("change", () => scene.commitHistory()); // one undo step on release
layerExpInput.addEventListener("input", () => {
  const id = selectedId();
  if (!id) return;
  const v = parseFloat(layerExpInput.value);
  $("layerExpVal").textContent = v.toFixed(2);
  scene.setLayerExposure(id, v); // fires onChange → autosave (visual only)
});
layerExpInput.addEventListener("change", () => scene.commitHistory()); // one undo step on release
function reorderLayers(fromId: string, toId: string) {
  const order = scene.getLayers().map((l) => l.id); // top-first
  const fi = order.indexOf(fromId);
  const ti = order.indexOf(toId);
  if (fi < 0 || ti < 0) return;
  order.splice(ti, 0, order.splice(fi, 1)[0]);
  scene.reorderLayers(order);
}
scene.onLayersChanged = renderLayers;
renderLayers();

const baseName = (f: File) => f.name.replace(/\.[^./\\]+$/, "") || f.name;

// Does the image already have a meaningful transparent background? Sample the alpha channel;
// if a notable fraction of pixels are transparent, treat it as an existing cutout.
async function hasTransparency(dataUrl: string): Promise<boolean> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const c = document.createElement("canvas");
  const max = 256; // downscale for a quick sample
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  c.width = Math.max(1, Math.round(img.width * scale));
  c.height = Math.max(1, Math.round(img.height * scale));
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const { data } = ctx.getImageData(0, 0, c.width, c.height);
  let transparent = 0;
  const total = c.width * c.height;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 200) transparent++;
  return transparent / total > 0.05; // >5% transparent → already a cutout
}

// --- Product upload (multiple allowed; named after the file) ---
// Accepts any product photo: opaque photos are auto-cut-out (transparent bg); files that already
// have transparency are used as-is.
($("productFile") as HTMLInputElement).addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  input.value = ""; // allow re-uploading the same file / another product
  setBusy(true);
  try {
    let url = await fileToDataURL(file);
    if (!(await hasTransparency(url))) {
      setStatus("Removing background…");
      url = await removeBackground(url);
    }
    await scene.addProduct(url, baseName(file));
    setStatus("Product placed. Drag to move; corner handles scale, top handle rotates.");
  } catch (err) {
    setStatus((err as Error).message, true);
  } finally {
    setBusy(false);
  }
});

// --- Upload a finished prop image directly as a transparent prop layer ---
($("propFile") as HTMLInputElement).addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await scene.addProp(await fileToDataURL(file), baseName(file));
  setStatus("Prop added.");
  input.value = "";
});

// --- Background: upload or generate (each adds a new layer, named accordingly) ---
($("bgFile") as HTMLInputElement).addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await scene.addBackground(await fileToDataURL(file), baseName(file));
  setStatus("Background added.");
  input.value = "";
});

$("genBg").addEventListener("click", async () => {
  const prompt = ($("bgPrompt") as HTMLInputElement).value.trim();
  if (!prompt) return setStatus("Enter a background prompt.", true);
  setBusy(true);
  setStatus("Generating background… (backend / fal.ai)");
  try {
    const url = await generateBackground(prompt, doc, currentLighting.prompt, lightingRefUri ?? undefined, canvasSize, bgRefUri ? [bgRefUri] : undefined);
    await scene.addBackground(url, prompt);
    gallery?.add("background", url, currentLighting.label);
    setStatus("Background generated.");
  } catch (err) {
    setStatus((err as Error).message, true);
  } finally {
    setBusy(false);
  }
});

// --- Add Prop (generated, background-removed → transparent layer) ---
$("addProp").addEventListener("click", async () => {
  const prompt = ($("propPrompt") as HTMLInputElement).value.trim();
  if (!prompt) return setStatus("Describe the prop first.", true);
  setBusy(true);
  setStatus("Generating prop… (nano-banana + cutout)");
  try {
    // Props are generated flat-lit (cleaner composite asset; relit at the final bake),
    // so we only pass an optional appearance reference — no scene/lighting.
    const url = await generateProp(prompt, {
      refs: propRefUri ? [propRefUri] : undefined,
      resolution: canvasSize, // new props generate at the current canvas resolution
    });
    await scene.addProp(url, prompt);
    gallery?.add("prop", url, currentLighting.label);
    setStatus("Prop added as a transparent layer.");
  } catch (err) {
    setStatus((err as Error).message, true);
  } finally {
    setBusy(false);
  }
});

// --- Render Final (polished nano-banana bake) ---
$("renderFinal").addEventListener("click", async () => {
  // EXPERIMENT (single-reference relight): require placed content, but send ONLY the composite
  // (no per-element references), no exposure offset, and at high resolution. The composite is the
  // sole fidelity source, so nano-banana relights it from scratch.
  if (scene.getReferenceImages().length === 0) return setStatus("Add a product first.", true);
  setBusy(true);
  setStatus("Rendering final… (nano-banana; single-reference relight)");
  try {
    // Composite rendered at the true document resolution, honest exposure (no offset).
    const composite = await scene.getCompositeDataURL(0, 1);
    const finalNotes = ($("finalNotes") as HTMLTextAreaElement).value.trim() || undefined;
    const finalUrl = await integrateProduct(
      composite,
      [], // single-reference experiment: no per-element references
      doc,
      lightingInstruction(),
      lightingRefUri ?? undefined,
      outputResolution,
      goboDescription(),
      finalNotes, // optional user instructions → appended to the master prompt
      gelDescription(),
      scene.getGelDataURL() ?? undefined // color-gel gradient swatch as a color reference
    );
    await gallery?.add("final", finalUrl, lightingLabel(), true); // open in lightbox
    setStatus("Final rendered — saved to the gallery (strip below / ⊞ Gallery).");
  } catch (err) {
    setStatus((err as Error).message, true);
  } finally {
    setBusy(false);
  }
});

// --- Export PSD (editable layers + a bundled folder of the flat generations) ---
function imageToCanvas(url: string, w: number, h: number): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      c.getContext("2d")!.drawImage(img, 0, 0, w, h);
      resolve(c);
    };
    img.onerror = reject;
    img.src = url;
  });
}

$("exportPsd").addEventListener("click", async () => {
  const layers = scene.exportLayers(); // bottom-first
  if (layers.length === 0) return setStatus("Nothing to export yet.", true);
  setBusy(true);
  setStatus("Building PSD…");
  try {
    const children: any[] = layers.map((l) => ({
      name: l.name,
      canvas: l.canvas,
      hidden: !l.visible,
    }));
    // Color gel + gobo/dapple as their own multiply layers over the composition.
    const gelCanvas = scene.getGelCanvas();
    if (gelCanvas) children.push({ name: "Color Gel", canvas: gelCanvas, blendMode: "multiply" });
    const goboCanvas = scene.getGoboCanvas();
    if (goboCanvas) children.push({ name: "Gobo / Dapple", canvas: goboCanvas, blendMode: "multiply" });
    // Bundle all flat final generations into a (collapsed, hidden) folder on top.
    const finals = gallery?.getFinals() ?? [];
    if (finals.length) {
      const canvases = await Promise.all(finals.map((f) => imageToCanvas(f.dataUrl, doc.width, doc.height)));
      children.push({
        name: "Generations",
        opened: false,
        hidden: true,
        children: finals.map((f, i) => ({ name: f.name, canvas: canvases[i] })),
      });
    }
    const buffer = writePsd({ width: doc.width, height: doc.height, children });
    const blob = new Blob([buffer], { type: "image/vnd.adobe.photoshop" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "flat-lay.psd";
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus("PSD exported (layers + Generations folder).");
  } catch (err) {
    setStatus((err as Error).message, true);
  } finally {
    setBusy(false);
  }
});

function setBusy(busy: boolean) {
  for (const id of ["genBg", "renderFinal", "bgFile", "productFile", "addProp", "exportPsd"]) {
    ($(id) as HTMLButtonElement | HTMLInputElement).disabled = busy;
  }
}

// --- Projects: launcher (create/open/delete) + open/restore ---
async function openProjectObject(p: Project) {
  loadingProject = true;
  currentProject = p;

  // Reset transient inputs/references so a new/other project doesn't inherit old text.
  ($("bgPrompt") as HTMLInputElement).value = "";
  ($("propPrompt") as HTMLInputElement).value = "";
  lightingRefUri = null;
  showRef("lightRefInfo", null, () => {});
  bgRefUri = null;
  showRef("bgRefInfo", null, () => {});
  propRefUri = null;
  showRef("propRefInfo", null, () => {});

  // Canvas — old projects keep whatever size they were saved at (1K) with no scaling.
  canvasSize = p.canvasSize ?? "1K";
  outputResolution = p.resolution ?? "2K"; // `resolution` field = final bake output
  ($("canvasSize") as HTMLSelectElement).value = canvasSize;
  ($("outputRes") as HTMLSelectElement).value = outputResolution;
  ($("aspect") as HTMLSelectElement).value = p.aspect;
  doc = aspectDims(p.aspect, canvasPx(canvasSize));
  scene.setDocumentSize(doc.width, doc.height);

  // Lighting
  const preset = LIGHTING_PRESETS.find((x) => x.id === p.lighting.presetId) ?? LIGHTING_PRESETS[0];
  currentLighting = preset;
  for (const b of tilesEl.querySelectorAll("button")) b.classList.remove("active");
  (tilesEl.children[LIGHTING_PRESETS.indexOf(preset)] as HTMLElement)?.classList.add("active");
  scene.applyLighting(preset.light);
  // Restore the project's saved tone (may differ from the preset's defaults if adjusted).
  setLightLevels(p.lighting.highlight, p.lighting.shadow, p.lighting.exposure);
  currentLightAngle = p.lighting.angle;
  scene.setLightAngle(p.lighting.angle);
  placeDialHandle(p.lighting.angle);
  // Custom (prompt-based) lighting overrides the preset tile selection when saved.
  lightingPromptText = p.lighting.promptText ?? "";
  lightPromptBox.value = lightingPromptText;
  lightingIsPrompt = !!p.lighting.isPrompt;
  lightPromptBox.hidden = !lightingIsPrompt;
  if (lightingIsPrompt) {
    for (const b of tilesEl.querySelectorAll("button")) b.classList.remove("active");
    customLightBtn.classList.add("active");
  }

  // Gel
  currentGel = p.gel
    ? {
        hi: p.gel.hi as RGB,
        lo: p.gel.lo as RGB,
        strength: p.gel.strength,
        angle: p.gel.angle ?? 135,
        mix: p.gel.mix ?? 0.5,
      }
    : { hi: [1, 1, 1], lo: [1, 1, 1], strength: 0, angle: 135, mix: 0.5 };
  // Match a preset by colors to restore its label; else "Custom" (or "" when off).
  const matched = GEL_PRESETS.find(
    (pr) => pr.strength > 0 && rgb01ToHex(pr.hi as RGB) === rgb01ToHex(currentGel.hi) && rgb01ToHex(pr.lo as RGB) === rgb01ToHex(currentGel.lo)
  );
  currentGelLabel = currentGel.strength <= 0 ? "" : matched?.label ?? "Custom";
  for (const b of gelTilesEl.querySelectorAll("button")) b.classList.remove("active");
  if (currentGel.strength === 0) gelTilesEl.children[0]?.classList.add("active");
  applyGel();

  // Gobo — migrate legacy state: old procedural/prompt patterns (and any without a stored image)
  // collapse to "none"; the old `intensity` field maps to `opacity`.
  const g = p.gobo as (Partial<GoboState> & { intensity?: number }) | undefined;
  currentGobo = {
    pattern: g?.pattern === "image" && g.customUrl ? "image" : "none",
    visible: g?.visible ?? true,
    angle: g?.angle ?? 0,
    scale: g?.scale ?? 1,
    softness: g?.softness ?? 0.3,
    opacity: g?.opacity ?? g?.intensity ?? 0.5,
    stretchX: g?.stretchX ?? 1,
    stretchY: g?.stretchY ?? 1,
    offsetX: g?.offsetX ?? 0,
    offsetY: g?.offsetY ?? 0,
    invert: g?.invert ?? false,
    customUrl: g?.customUrl ?? "",
    promptText: g?.promptText ?? "",
  };
  ($("goboPrompt") as HTMLTextAreaElement).value = currentGobo.promptText ?? "";
  const setGoboSlider = (id: string, v: number, degrees = false) => {
    ($(id) as HTMLInputElement).value = String(v);
    $(`${id}Val`).textContent = degrees ? String(Math.round(v)) : v.toFixed(2);
  };
  setGoboSlider("goboAngle", currentGobo.angle, true);
  setGoboSlider("goboScale", currentGobo.scale);
  setGoboSlider("goboSoftness", currentGobo.softness);
  setGoboSlider("goboOpacity", currentGobo.opacity);
  setGoboSlider("goboStretchX", currentGobo.stretchX);
  setGoboSlider("goboStretchY", currentGobo.stretchY);
  setGoboSlider("goboOffsetX", currentGobo.offsetX);
  setGoboSlider("goboOffsetY", currentGobo.offsetY);
  ($("goboVisible") as HTMLInputElement).checked = currentGobo.visible;
  ($("goboInvert") as HTMLInputElement).checked = currentGobo.invert;
  showRef("goboFileInfo", currentGobo.pattern === "image" ? "gobo mask" : null, clearGobo);
  goboHistory = p.goboHistory ?? [];
  renderGoboHistory();
  await scene.setGobo(currentGobo);

  // Layers + gallery
  await scene.loadLayers(p.layers);
  if (!gallery) gallery = await initGallery(p.id);
  else await gallery.setProject(p.id);

  loadingProject = false;
  $("launcher").classList.add("hidden");
  setStatus(`Project: ${p.name}`);
}

async function refreshLauncher() {
  const list = $("projectList");
  list.innerHTML = "";
  const projects = await listProjects();
  if (projects.length === 0) {
    list.innerHTML = `<div class="launcher-empty">No projects yet — create one above.</div>`;
    return;
  }
  for (const p of projects) {
    const row = document.createElement("div");
    row.className = "project-row";
    const open = document.createElement("button");
    open.className = "project-open";
    open.textContent = p.name;
    open.onclick = () => openProjectObject(p);
    const del = document.createElement("button");
    del.className = "project-del";
    del.textContent = "✕";
    del.title = "Delete project";
    del.onclick = async (e) => {
      e.stopPropagation();
      if (confirm(`Delete project "${p.name}"? This removes its saved state.`)) {
        await deleteProject(p.id);
        refreshLauncher();
      }
    };
    row.append(open, del);
    list.appendChild(row);
  }
}

$("createProject").addEventListener("click", async () => {
  const nameInput = $("newProjectName") as HTMLInputElement;
  const p = newProject(nameInput.value);
  await saveProject(p);
  nameInput.value = "";
  await openProjectObject(p);
});
$("projectsBtn").addEventListener("click", async () => {
  await saveCurrentProject();
  await refreshLauncher();
  $("launcher").classList.remove("hidden");
});

// Persist state changes (transforms, layer ops) via the scene; flush on tab hide.
scene.onChange = markDirty;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveCurrentProject();
});

// --- Keyboard: undo/redo, copy/paste, delete (guarded against typing in form fields) ---
let clipboard: ClipboardEntry[] = [];
window.addEventListener("keydown", (e) => {
  const t = e.target as HTMLElement;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) scene.redo();
    else scene.undo();
  } else if (mod && e.key.toLowerCase() === "y") {
    e.preventDefault(); // Windows redo
    scene.redo();
  } else if (mod && e.key.toLowerCase() === "c") {
    const copied = scene.copySelection();
    if (copied.length) clipboard = copied;
  } else if (mod && e.key.toLowerCase() === "v") {
    if (clipboard.length) {
      e.preventDefault();
      scene.pasteEntries(clipboard);
    }
  } else if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    scene.removeSelected();
  }
});

// One-time: purge the old "⚠ SENT REF" debug images a prior build left in the gallery store.
if (!localStorage.getItem("flatlay.purgedSentRefs")) {
  purgeSentRefs()
    .then((n) => {
      localStorage.setItem("flatlay.purgedSentRefs", "1");
      if (n) console.log(`Removed ${n} debug SENT REF image(s) from the gallery.`);
    })
    .catch((err) => console.warn("SENT REF purge failed:", err));
}

refreshLauncher();
setStatus("Open a project or create one to begin.");

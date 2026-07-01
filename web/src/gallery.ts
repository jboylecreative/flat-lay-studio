// Persistent gallery of generated images: an IndexedDB store (survives reloads) plus
// the edit-mode "recent renders" strip, the full-window Gallery view, and a lightbox
// (with its own strip so you can flip between images without closing it).

import { store, reqP } from "./db";

export type GenType = "final" | "background" | "prop";

interface GenItem {
  id: string;
  projectId: string; // which project this generation belongs to
  type: GenType;
  name: string; // e.g. FINAL_01, BG_03, PROP_02
  dataUrl: string; // full-resolution image
  thumb: string; // small thumbnail for the strip/grid
  lighting?: string; // lighting preset label at generation time
  createdAt: number;
}

export interface GalleryHandle {
  /** Save a generation. Pass show=true to open it in the lightbox immediately. */
  add(type: GenType, dataUrl: string, lighting?: string, show?: boolean): Promise<void>;
  /** All final renders (newest first) in the current project, for the PSD export. */
  getFinals(): { name: string; dataUrl: string }[];
  /** Switch which project's generations are shown. */
  setProject(projectId: string): Promise<void>;
}

const STORE = "generations";
const PREFIX: Record<GenType, string> = { final: "FINAL", background: "BG", prop: "PROP" };

async function dbAdd(item: GenItem) {
  await reqP((await store(STORE, "readwrite")).add(item));
}
async function dbAllForProject(projectId: string): Promise<GenItem[]> {
  // Load ONLY this project's generations via the projectId index (avoids reading every
  // generation from every project, which froze the tab on large stores).
  const s = await store(STORE, "readonly");
  const mine = await reqP(s.index("projectId").getAll(projectId) as IDBRequest<GenItem[]>);
  return mine.sort((a, b) => b.createdAt - a.createdAt);
}
async function dbDelete(id: string) {
  await reqP((await store(STORE, "readwrite")).delete(id));
}

/** One-time cleanup: delete the temporary "⚠ SENT REF" debug generations a prior build wrote on
 *  every render. Streams via a cursor (no giant getAll) and returns how many were removed. */
export async function purgeSentRefs(): Promise<number> {
  const s = await store(STORE, "readwrite");
  return new Promise<number>((resolve, reject) => {
    let deleted = 0;
    const req = s.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return resolve(deleted);
      if (((cur.value as GenItem).name || "").startsWith("⚠ SENT REF")) {
        cur.delete();
        deleted++;
      }
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

/** Downscale a data URL to a small JPEG thumbnail for the strip/grid. */
function makeThumb(dataUrl: string, max = 280): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

const el = (id: string) => document.getElementById(id) as HTMLElement;

export async function initGallery(projectId: string): Promise<GalleryHandle> {
  let currentProject = projectId;
  const strip = el("renderStrip");
  const galleryView = el("gallery");
  const grid = el("galleryGrid");
  const filtersEl = el("galleryFilters");
  const galleryBtn = el("galleryBtn");
  const galleryClose = el("galleryClose");
  const lightbox = el("lightbox");
  const lbImg = el("lightboxImg") as HTMLImageElement;
  const lbDownload = el("lightboxDownload");
  const lbDelete = el("lightboxDelete");
  const lbClose = el("lightboxClose");

  let items: GenItem[] = await dbAllForProject(currentProject);
  let filter: "all" | GenType = "final"; // gallery defaults to finals
  let lightboxList: GenItem[] = []; // the set the strip navigates while the lightbox is open
  let lightboxId: string | null = null;
  let lightboxOpen = false;

  const FILTERS: { key: "all" | GenType; label: string }[] = [
    { key: "all", label: "All" },
    { key: "final", label: "Finals" },
    { key: "background", label: "Backgrounds" },
    { key: "prop", label: "Props" },
  ];

  /** Next sequential name for a type, e.g. FINAL_01 (continues past the current max). */
  function nextName(type: GenType, lighting?: string): string {
    // Finals are named after the lighting look used (e.g. "Golden Hour 02"); bg/props keep
    // a typed prefix (BG_01 / PROP_01).
    const base = type === "final" && lighting ? lighting : PREFIX[type];
    const sep = type === "final" && lighting ? " " : "_";
    let max = 0;
    for (const it of items) {
      const m = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ _](\\d+)$`).exec(it.name || "");
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    return `${base}${sep}${String(max + 1).padStart(2, "0")}`;
  }

  function thumbEl(it: GenItem, list: GenItem[]): HTMLElement {
    const b = document.createElement("button");
    b.className = "gen-thumb";
    b.title = it.name || it.type;
    const img = document.createElement("img");
    img.src = it.thumb;
    const tag = document.createElement("span");
    tag.className = "gen-tag";
    tag.textContent = it.name || it.type;
    b.append(img, tag);
    b.onclick = () => openLightbox(it.id, list);
    return b;
  }

  // The single strip: shows recent finals when the lightbox is closed, or the set being
  // browsed (and floats over the lightbox) when it's open.
  function renderStrip(list?: GenItem[]) {
    const data = list ?? items.filter((it) => it.type === "final");
    strip.innerHTML = "";
    strip.classList.toggle("empty", data.length === 0);
    const shown = lightboxOpen ? data : data.slice(0, 30);
    for (const it of shown) {
      const t = thumbEl(it, data);
      if (lightboxOpen && it.id === lightboxId) t.classList.add("active");
      strip.appendChild(t);
    }
  }

  function renderFilters() {
    filtersEl.innerHTML = "";
    for (const f of FILTERS) {
      const b = document.createElement("button");
      b.textContent = f.label;
      b.className = filter === f.key ? "active" : "";
      b.onclick = () => {
        filter = f.key;
        renderFilters();
        renderGrid();
      };
      filtersEl.appendChild(b);
    }
  }

  function renderGrid() {
    grid.innerHTML = "";
    const list = items.filter((it) => filter === "all" || it.type === filter);
    if (list.length === 0) {
      grid.innerHTML = `<div class="gallery-empty">Nothing here yet.</div>`;
      return;
    }
    for (const it of list) grid.appendChild(thumbEl(it, list));
  }

  function showImage(id: string) {
    const it = items.find((x) => x.id === id);
    if (!it) return;
    lightboxId = id;
    lbImg.src = it.dataUrl;
    renderStrip(lightboxList); // refresh the strip's active highlight
  }

  function openLightbox(id: string, list: GenItem[]) {
    lightboxList = list;
    lightboxOpen = true;
    strip.classList.add("floating"); // same strip, raised over the lightbox
    lightbox.classList.remove("hidden");
    showImage(id);
  }
  function closeLightbox() {
    lightbox.classList.add("hidden");
    lightboxOpen = false;
    lightboxId = null;
    strip.classList.remove("floating");
    renderStrip(); // back to recent finals, in place
  }

  galleryBtn.onclick = () => {
    renderFilters();
    renderGrid();
    galleryView.classList.remove("hidden");
  };
  galleryClose.onclick = () => galleryView.classList.add("hidden");
  lbClose.onclick = closeLightbox;
  lightbox.onclick = (e) => {
    if (e.target === lightbox) closeLightbox(); // click the dark backdrop to close
  };
  lbDownload.onclick = () => {
    const it = items.find((x) => x.id === lightboxId);
    if (!it) return;
    const ext = it.dataUrl.startsWith("data:image/png") ? "png" : "jpg";
    const a = document.createElement("a");
    a.href = it.dataUrl;
    a.download = `${it.name || it.type}.${ext}`;
    a.click();
  };
  lbDelete.onclick = async () => {
    if (!lightboxId) return;
    const id = lightboxId;
    const idx = lightboxList.findIndex((x) => x.id === id);
    await dbDelete(id);
    items = items.filter((x) => x.id !== id);
    lightboxList = lightboxList.filter((x) => x.id !== id);
    if (!galleryView.classList.contains("hidden")) renderGrid();
    if (lightboxList.length) showImage(lightboxList[Math.min(idx, lightboxList.length - 1)].id);
    else closeLightbox();
  };

  renderStrip();

  return {
    async add(type, dataUrl, lighting, show = false) {
      const thumb = await makeThumb(dataUrl);
      const item: GenItem = {
        id: crypto.randomUUID(),
        projectId: currentProject,
        type,
        name: nextName(type, lighting),
        dataUrl,
        thumb,
        lighting,
        createdAt: Date.now(),
      };
      await dbAdd(item);
      items.unshift(item);
      renderStrip();
      if (!galleryView.classList.contains("hidden")) renderGrid();
      if (show) openLightbox(item.id, items.filter((x) => x.type === type));
    },
    getFinals() {
      return items.filter((it) => it.type === "final").map((it) => ({ name: it.name, dataUrl: it.dataUrl }));
    },
    async setProject(id) {
      currentProject = id;
      items = await dbAllForProject(id);
      if (lightboxOpen) closeLightbox();
      renderStrip();
      if (!galleryView.classList.contains("hidden")) renderGrid();
    },
  };
}

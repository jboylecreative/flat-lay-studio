// Project persistence: each project bundles its canvas settings, lighting, and the full
// layer composition. Stored in IndexedDB; the current project id is kept in localStorage.

import { store, reqP } from "./db";
import type { SerializedLayer, GoboState } from "./scene";

export interface ProjectLighting {
  presetId: string;
  highlight: number;
  shadow: number;
  exposure: number;
  angle: number; // key-light direction (radians)
  isPrompt?: boolean; // true when lighting is driven by a custom text prompt
  promptText?: string; // the custom lighting description (used when isPrompt)
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  aspect: string; // e.g. "1:1"
  canvasSize?: string; // working document size "1K"|"2K"|"4K" (absent on old projects → "1K")
  resolution: string; // final bake OUTPUT resolution "1K" | "2K" | "4K"
  lighting: ProjectLighting;
  gel?: { hi: number[]; lo: number[]; strength: number; angle?: number; mix?: number };
  gobo?: GoboState;
  goboHistory?: { url: string; prompt: string }[]; // recent gobos to flip between & re-apply
  layers: SerializedLayer[];
}

const STORE = "projects";
const CURRENT_KEY = "flatlay.currentProject";

export async function listProjects(): Promise<Project[]> {
  const s = await store(STORE, "readonly");
  const all = await reqP(s.getAll() as IDBRequest<Project[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function getProject(id: string): Promise<Project | undefined> {
  const s = await store(STORE, "readonly");
  return reqP(s.get(id) as IDBRequest<Project | undefined>);
}
export async function saveProject(p: Project): Promise<void> {
  const s = await store(STORE, "readwrite");
  await reqP(s.put(p));
}
export async function deleteProject(id: string): Promise<void> {
  const s = await store(STORE, "readwrite");
  await reqP(s.delete(id));
}

export function getCurrentProjectId(): string | null {
  return localStorage.getItem(CURRENT_KEY);
}
export function setCurrentProjectId(id: string | null) {
  if (id) localStorage.setItem(CURRENT_KEY, id);
  else localStorage.removeItem(CURRENT_KEY);
}

export function newProject(name: string): Project {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    name: name.trim() || "Untitled",
    createdAt: now,
    updatedAt: now,
    aspect: "1:1",
    canvasSize: "2K", // new projects default to a 2K working canvas
    resolution: "2K", // final bake output
    lighting: { presetId: "bright-airy", highlight: 0.55, shadow: 1.0, exposure: 1.0, angle: -Math.PI / 2 },
    layers: [],
  };
}

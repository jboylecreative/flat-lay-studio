// Calls to the (reused) Flat Lay backend. Same endpoints as the Photoshop prototype.
const BACKEND = "http://localhost:8787";

type Size = { width: number; height: number };

async function errorMessage(res: Response): Promise<string> {
  try {
    const j = await res.json();
    return `Backend ${res.status}: ${j.error ?? ""}`;
  } catch {
    return `Backend ${res.status}`;
  }
}

/** Generate an overhead flat-lay background. Returns a PNG data URI. */
export async function generateBackground(
  prompt: string,
  size: Size,
  lighting?: string,
  lightingRef?: string,
  resolution?: string,
  refs?: string[]
): Promise<string> {
  const res = await fetch(`${BACKEND}/generateBackground`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, size, lighting, lightingRef, resolution, refs }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const { imageBase64 } = await res.json();
  return `data:image/png;base64,${imageBase64}`;
}

/** Generate a black-and-white gobo lighting mask at the document aspect ratio. Returns a PNG data URI. */
export async function generateGobo(prompt: string, size: Size, resolution?: string): Promise<string> {
  const res = await fetch(`${BACKEND}/generateGobo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, size, resolution }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const { imageBase64 } = await res.json();
  return `data:image/png;base64,${imageBase64}`;
}

/** Generate a prop as a transparent (background-removed) PNG. Returns a PNG data URI. */
export async function generateProp(
  prompt: string,
  opts: { refs?: string[]; scene?: string; lighting?: string; lightingRef?: string; resolution?: string } = {}
): Promise<string> {
  const res = await fetch(`${BACKEND}/generateProp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, ...opts }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const { imageBase64 } = await res.json();
  return `data:image/png;base64,${imageBase64}`;
}

/** Bake the polished final: composite (lit layout) + original product/prop references
 *  → integrated render. `references` are ordered products-first, then props. */
export async function integrateProduct(
  composite: string,
  references: { url: string; label?: string }[],
  size: Size,
  lighting?: string,
  lightingRef?: string,
  resolution?: string,
  gobo?: string,
  prompt?: string,
  gel?: string,
  gelRef?: string
): Promise<string> {
  const res = await fetch(`${BACKEND}/integrateProduct`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ composite, references, size, lighting, lightingRef, resolution, gobo, prompt, gel, gelRef }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const { imageBase64 } = await res.json();
  return `data:image/png;base64,${imageBase64}`;
}

/** Cut out an uploaded product photo → transparent PNG data URI. */
export async function removeBackground(image: string): Promise<string> {
  const res = await fetch(`${BACKEND}/removeBackground`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  const { imageBase64 } = await res.json();
  return `data:image/png;base64,${imageBase64}`;
}

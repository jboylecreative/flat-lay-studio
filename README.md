# Flat Lay Studio — Web Prototype

A browser-based, **layered, realtime** flat-lay workspace — the pivot from the Photoshop
plugin (see the separate `Photoshop-Flat-Lay-Prototype` project). It validates the core that
Photoshop structurally can't do: **own the canvas + frame loop** for true live compositing and
realtime lighting, with a push-button **nano-banana final** that's product-faithful and adheres
to the composed layout/lighting.

## What this prototype proves
- **Layered canvas** — background + product as independent layers (drag to move, scroll to scale), composited live.
- **Realtime lighting** — preset chips + an on-canvas **light handle** drive a WebGL relight shader (direction / intensity / warmth / contrast) that updates instantly, no network.
- **Commit to final** — "Render Final" flattens the lit composite and sends it + the **original product image** to the existing nano-banana integration for the polished, product-faithful result.

Realtime feedback is a GPU shader (approximate, instant, free). Final quality comes from nano-banana.

## Layout
```
backend/   reused from the Photoshop prototype (Node + Fastify + fal); endpoints: /generateBackground, /integrateProduct
web/       Vite + TypeScript + PixiJS (the realtime canvas editor)
```

## Run
**Both at once** (after installing each part as below, run `npm install` once at the repo root):
```bash
npm run dev               # backend on :8787, web on :5173, logs prefixed [backend]/[web]
```
Or run them separately:

**Backend** (needs its own fal key):
```bash
cd backend
npm install
cp .env.example .env      # set FAL_KEY=...
npm run dev               # http://localhost:8787
```
**Web:**
```bash
cd web
npm install
npm run dev               # open the printed URL (http://localhost:5173)
```

## Use
1. Pick a **lighting preset** (and/or drag the light dot on the canvas; tweak the sliders) — the scene relights in realtime.
2. **Upload a product** (transparent PNG) → drag to position, scroll to scale.
3. **Generate** a background (prompt) or **upload** one.
4. **Render Final** → the polished nano-banana result appears, matching your layout + lighting, product preserved.

## Deferred (next, once the core feels right)
Full layer panel, undo/redo, masks, PSD export (`ag-psd`), prop generation UI, saved versions,
optional realtime-AI streaming preview, color management.

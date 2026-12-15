import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { FalRenderer } from "./renderers/FalRenderer.js";
import { RendererRouter } from "./router.js";

const FAL_KEY = process.env.FAL_KEY;
if (!FAL_KEY) {
  console.error("Missing FAL_KEY. Copy .env.example to .env and set it.");
  process.exit(1);
}

const router = new RendererRouter(new FalRenderer(FAL_KEY));

// Surface fal's detailed validation message (body.detail) instead of the generic
// "Unprocessable Entity", so the UI shows the real reason (e.g. no_media_generated).
function falErrorMessage(err: any): string {
  const detail = err?.body?.detail;
  if (Array.isArray(detail)) {
    const msgs = detail
      .map((d) => (d && d.msg) || (typeof d === "string" ? d : ""))
      .filter(Boolean);
    if (msgs.length) return msgs.join("; ");
  }
  if (typeof detail === "string") return detail;
  return err?.message ?? String(err);
}

// 64 MB body limit so base64-inlined reference images fit (Fastify defaults to 1 MB).
const app = Fastify({ logger: true, bodyLimit: 64 * 1024 * 1024 });
// UXP plugins make cross-origin fetches; allow them in this local dev backend.
await app.register(cors, { origin: true });

app.get("/health", async () => ({ ok: true }));

interface GenerateBackgroundBody {
  prompt?: string;
  refs?: string[];
  size?: { width: number; height: number };
  lighting?: string;
  lightingRef?: string;
  resolution?: string;
}

// M1 thin slice: generate an overhead flat-lay background (SPEC §14 M1, step 3-4).
app.post<{ Body: GenerateBackgroundBody }>("/generateBackground", async (req, reply) => {
  const { prompt, refs, size, lighting, lightingRef, resolution } = req.body ?? {};
  if (!prompt || !prompt.trim()) {
    return reply.code(400).send({ error: "prompt is required" });
  }
  try {
    const result = await router
      .forTask("background_generation")
      .generateBackground({ prompt: prompt.trim(), refs, size, lighting, lightingRef, resolution });
    return { imageBase64: result.imageBase64 };
  } catch (err) {
    req.log.error(err);
    return reply.code(502).send({ error: falErrorMessage(err) });
  }
});

interface GeneratePropBody {
  prompt?: string;
  refs?: string[];
  scene?: string;
  lighting?: string;
  lightingRef?: string;
  resolution?: string;
}

// M2: generate a prop as a transparent (background-removed) image (SPEC §8).
app.post<{ Body: GeneratePropBody }>("/generateProp", async (req, reply) => {
  const { prompt, refs, scene, lighting, lightingRef, resolution } = req.body ?? {};
  if (!prompt || !prompt.trim()) {
    return reply.code(400).send({ error: "prompt is required" });
  }
  try {
    const result = await router
      .forTask("prop_generation")
      .generateProp({ prompt: prompt.trim(), refs, scene, lighting, lightingRef, resolution });
    return { imageBase64: result.imageBase64 };
  } catch (err) {
    req.log.error(err);
    return reply.code(502).send({ error: falErrorMessage(err) });
  }
});

interface GenerateGoboBody {
  prompt?: string;
  size?: { width: number; height: number };
  resolution?: string;
}

// Generate a black-and-white gobo lighting mask at the document aspect ratio.
app.post<{ Body: GenerateGoboBody }>("/generateGobo", async (req, reply) => {
  const { prompt, size, resolution } = req.body ?? {};
  if (!prompt || !prompt.trim()) {
    return reply.code(400).send({ error: "prompt is required" });
  }
  try {
    const result = await router
      .forTask("gobo_generation")
      .generateGobo({ prompt: prompt.trim(), size, resolution });
    return { imageBase64: result.imageBase64 };
  } catch (err) {
    req.log.error(err);
    return reply.code(502).send({ error: falErrorMessage(err) });
  }
});

interface RemoveBackgroundBody {
  image?: string;
}

// Cut out an uploaded product photo → transparent PNG (so any photo can be dropped in).
app.post<{ Body: RemoveBackgroundBody }>("/removeBackground", async (req, reply) => {
  const { image } = req.body ?? {};
  if (!image) {
    return reply.code(400).send({ error: "image is required" });
  }
  try {
    const result = await router.forTask("background_removal").removeBackground({ image });
    return { imageBase64: result.imageBase64 };
  } catch (err) {
    req.log.error(err);
    return reply.code(502).send({ error: falErrorMessage(err) });
  }
});

interface IntegrateProductBody {
  composite?: string;
  references?: { url: string; label?: string }[];
  prompt?: string;
  size?: { width: number; height: number };
  lighting?: string;
  lightingRef?: string;
  resolution?: string;
  gobo?: string;
  gel?: string;
  gelRef?: string;
}

// M4 (first cut): relight/integrate the placed products into the scene (SPEC §3).
app.post<{ Body: IntegrateProductBody }>("/integrateProduct", async (req, reply) => {
  const { composite, references, prompt, size, lighting, lightingRef, resolution, gobo, gel, gelRef } = req.body ?? {};
  if (!composite) {
    return reply.code(400).send({ error: "composite is required" });
  }
  try {
    const result = await router
      .forTask("product_integration")
      .integrateProduct({ composite, references: references ?? [], prompt, size, lighting, lightingRef, resolution, gobo, gel, gelRef });
    return { imageBase64: result.imageBase64 };
  } catch (err) {
    req.log.error(err);
    return reply.code(502).send({ error: falErrorMessage(err) });
  }
});

const port = Number(process.env.PORT ?? 8787);
// Local dev binding. Dual-stack ("::") so "localhost" reaches us whether the
// client resolves it to IPv6 (::1) or IPv4 (127.0.0.1).
app.listen({ port, host: "::" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});

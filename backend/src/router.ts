import type { Renderer } from "./renderers/Renderer.js";

// Task → renderer routing (SPEC §6). For the thin slice there is a single renderer
// (fal.ai) for every task. This is the seam where, later, different tasks can route
// to different models (realtime preview vs. final bake) or different providers.
export type Task =
  | "background_generation"
  | "prop_generation"
  | "gobo_generation"
  | "scene_preview"
  | "final_bake"
  | "product_integration"
  | "detail_reconciliation"
  | "background_removal";

export class RendererRouter {
  constructor(private readonly defaultRenderer: Renderer) {}

  /** Pick the renderer for a task. Single-renderer for now; per-task routing later. */
  forTask(_task: Task): Renderer {
    return this.defaultRenderer;
  }
}

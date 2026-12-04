import { readFile } from "node:fs/promises";
import { z } from "zod";

const SceneSchema = z.object({ setting: z.string(), action: z.string() });

export const BrandSchema = z.object({
  brand: z.string(),
  generation: z.object({
    model: z.string(),
    quality: z.string(),
    magic_prompt: z.enum(["auto", "on", "off"]),
    portrait_size: z.string(),
    landscape_size: z.string(),
  }),
  model: z.object({ description: z.string(), base_outfit: z.string() }),
  studio: z.object({
    backdrop: z.string(),
    lighting: z.string(),
    camera: z.string(),
    finish: z.string(),
    styling: z.string(),
  }),
  views: z.record(z.string(), z.string()),
  in_situ: z.object({
    look: z.string(),
    camera: z.string(),
    direction: z.string(),
    scenes: z.record(z.string(), SceneSchema),
  }),
  fidelity_rules: z.array(z.string()),
  forbidden: z.array(z.string()),
  qa_checklist: z.array(z.string()),
});

export type Brand = z.infer<typeof BrandSchema>;

export async function loadBrand(file: string): Promise<Brand> {
  const raw = await readFile(file, "utf8");
  return BrandSchema.parse(JSON.parse(raw));
}

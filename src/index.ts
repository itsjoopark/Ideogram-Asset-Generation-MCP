#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadBrand } from "./brand.js";
import { generate, importImage, saveImages, type GenerateResult } from "./ideogram.js";
import {
  buildInSituPrompt,
  buildModelPrompt,
  buildPdpPrompt,
  resolveScene,
  type Product,
} from "./prompts.js";
import { Workspace, requireFile, slugify } from "./workspace.js";

// dist/src/index.js -> repository root
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
try {
  process.loadEnvFile(path.join(repoRoot, ".env"));
} catch {
  // No .env file: rely on the environment the client passes in.
}

const brandFile = path.resolve(repoRoot, process.env.BRAND_FILE ?? "brand/arcteryx.json");
const workspace = new Workspace(path.resolve(repoRoot, process.env.ASSET_WORKSPACE ?? "workspace"));

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
const text = (s: string) => ({ content: [{ type: "text" as const, text: s }] });
const fail = (err: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }],
});

const common = {
  num_images: z.number().int().min(1).max(8).optional(),
  seed: z.number().int().min(0).max(2147483647).optional().describe("Set to reproduce a result."),
  dry_run: z
    .boolean()
    .optional()
    .describe("Ask Ideogram to validate and price the request without generating or billing."),
};

async function report(
  result: GenerateResult,
  dir: string,
  stem: string,
  prompt: string,
  qa: string[],
): Promise<string> {
  if (result.quote !== undefined) {
    return `Dry run only, nothing generated.\n\nQuote: ${JSON.stringify(result.quote)}\n\nPrompt:\n${prompt}`;
  }
  const saved = await saveImages(result, dir, stem);
  const withheld = (result.data?.length ?? 0) - saved.length;
  const lines = saved.map(
    (s, i) => `${i + 1}. ${s.file}${s.resolution ? ` (${s.resolution})` : ""}${s.seed !== undefined ? ` seed ${s.seed}` : ""}`,
  );
  return [
    saved.length ? `Saved ${saved.length} image(s):` : "No images were returned.",
    ...lines,
    withheld > 0 ? `${withheld} image(s) were withheld by Ideogram's safety check.` : "",
    "",
    "Check before use:",
    ...qa.map((q) => `- ${q}`),
    "",
    `Prompt used:\n${prompt}`,
  ]
    .filter((l) => l !== "")
    .join("\n");
}

const server = new McpServer({ name: "brand-assets", version: "0.1.0" });

server.registerTool(
  "get_brand_system",
  {
    title: "Get the brand design system",
    description:
      "Returns the brand file that every shot is built from: model description, studio and in-situ looks, available views and scenes, fidelity rules and the QA checklist. Read it before choosing views or scenes.",
    inputSchema: {},
  },
  async () => {
    try {
      return text(JSON.stringify(await loadBrand(brandFile), null, 2));
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "create_model",
  {
    title: "Create the brand model",
    description:
      "Step 1. Generates head-to-toe studio candidates of the brand's model in a plain base outfit. Pick one file and reuse it as model_image for every later shot so the person stays consistent.",
    inputSchema: {
      description: z
        .string()
        .optional()
        .describe("Override the model description from the brand file, e.g. 'a man in his early 30s, ...'."),
      ...common,
    },
  },
  async ({ description, num_images, seed, dry_run }) => {
    try {
      const brand = await loadBrand(brandFile);
      const prompt = buildModelPrompt(brand, description);
      const result = await generate({
        model: brand.generation.model,
        prompt,
        size: brand.generation.portrait_size,
        quality: brand.generation.quality,
        magic_prompt: brand.generation.magic_prompt,
        num_images: num_images ?? 4,
        seed,
        dry_run,
      });
      return text(
        await report(result, workspace.dir("models"), `model-${stamp()}`, prompt, [
          "Whole body in frame, including feet",
          "Face sharp and evenly lit: this image anchors every later shot",
        ]),
      );
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "add_product",
  {
    title: "Register a product",
    description:
      "Registers a product from its real packshots (local paths or https URLs). The photos are what keep seams, zippers and logo accurate, so use the brand's own front view, and the back view when you have it.",
    inputSchema: {
      name: z.string().describe("Product name, e.g. \"Beta AR Jacket Women's\"."),
      colour: z.string().describe("Colourway name exactly as the brand lists it."),
      garment: z.string().default("jacket").describe("Plain word for the item: jacket, pant, pack."),
      front: z.string().describe("Front packshot: local path or https URL."),
      back: z.string().optional().describe("Back packshot: local path or https URL."),
      fit: z.string().optional().describe("e.g. 'regular, with room for layers'."),
      hem: z.string().optional().describe("Where the hem sits, e.g. 'below the hip'."),
      notes: z.string().optional().describe("Anything else the shot must respect, in one sentence."),
    },
  },
  async ({ name, colour, garment, front, back, fit, hem, notes }) => {
    try {
      const slug = slugify(`${name} ${colour}`);
      const dir = workspace.dir("products", slug);
      const product: Product = {
        slug,
        name,
        colour,
        garment,
        fit,
        hem,
        notes,
        images: {
          front: await importImage(front, dir, "front"),
          back: back ? await importImage(back, dir, "back") : undefined,
        },
      };
      await workspace.saveProduct(product);
      return text(`Registered "${slug}".\n${JSON.stringify(product, null, 2)}`);
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "list_products",
  { title: "List registered products", description: "Lists products added with add_product.", inputSchema: {} },
  async () => {
    try {
      return text(JSON.stringify(await workspace.products(), null, 2));
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "shoot_store_page",
  {
    title: "Shoot store-page images",
    description:
      "Step 2. Dresses the model in a registered product and renders studio store-page shots, one generation per view. Views come from the brand file (front, three_quarter, back, hood_up, detail).",
    inputSchema: {
      model_image: z.string().describe("Path to the chosen image from create_model."),
      product: z.string().describe("Product slug from add_product or list_products."),
      views: z.array(z.string()).min(1).default(["front"]),
      ...common,
    },
  },
  async ({ model_image, product: slug, views, num_images, seed, dry_run }) => {
    try {
      const brand = await loadBrand(brandFile);
      const product = await workspace.product(slug);
      const model = await requireFile(model_image, "Model image");
      const images = [model, product.images.front, ...(product.images.back ? [product.images.back] : [])];
      const sections: string[] = [];
      for (const view of views) {
        const prompt = buildPdpPrompt(brand, product, view);
        const result = await generate({
          model: brand.generation.model,
          prompt,
          images,
          size: brand.generation.portrait_size,
          quality: brand.generation.quality,
          magic_prompt: brand.generation.magic_prompt,
          num_images: num_images ?? 1,
          seed,
          dry_run,
        });
        const body = await report(
          result,
          workspace.dir("shots", product.slug),
          `pdp-${view}-${stamp()}`,
          prompt,
          brand.qa_checklist,
        );
        sections.push(`## ${view}\n${body}`);
      }
      return text(sections.join("\n\n"));
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "shoot_in_situ",
  {
    title: "Shoot in-situ images",
    description:
      "Step 3. Places the approved store-page look in an outdoor scene. Use a scene preset from the brand file, or give a custom setting and action.",
    inputSchema: {
      look_image: z.string().describe("Path to an approved image from shoot_store_page."),
      product: z.string().describe("Product slug from add_product or list_products."),
      scene: z.string().optional().describe("Scene preset key from the brand file, e.g. alpine_ridge."),
      setting: z.string().optional().describe("Custom place, e.g. 'a granite ridge above the clouds at dawn'."),
      action: z.string().optional().describe("Custom action, e.g. 'coiling a rope, hood down'."),
      orientation: z.enum(["landscape", "portrait"]).default("landscape"),
      ...common,
    },
  },
  async ({ look_image, product: slug, scene, setting, action, orientation, num_images, seed, dry_run }) => {
    try {
      const brand = await loadBrand(brandFile);
      const product = await workspace.product(slug);
      const look = await requireFile(look_image, "Look image");
      const resolved = resolveScene(brand, scene, { setting, action });
      const prompt = buildInSituPrompt(brand, product, resolved);
      const result = await generate({
        model: brand.generation.model,
        prompt,
        images: [look, product.images.front],
        size: orientation === "portrait" ? brand.generation.portrait_size : brand.generation.landscape_size,
        quality: brand.generation.quality,
        magic_prompt: brand.generation.magic_prompt,
        num_images: num_images ?? 2,
        seed,
        dry_run,
      });
      return text(
        await report(
          result,
          workspace.dir("shots", product.slug),
          `insitu-${scene ?? "custom"}-${stamp()}`,
          prompt,
          brand.qa_checklist,
        ),
      );
    } catch (err) {
      return fail(err);
    }
  },
);

await server.connect(new StdioServerTransport());

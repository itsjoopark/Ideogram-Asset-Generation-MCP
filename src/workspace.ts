import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import path from "node:path";
import type { Product } from "./prompts.js";

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Local folder holding reference photos, generated images and the product registry. */
export class Workspace {
  constructor(readonly root: string) {}

  dir(...parts: string[]) {
    return path.join(this.root, ...parts);
  }

  private get registry() {
    return this.dir("products.json");
  }

  async products(): Promise<Record<string, Product>> {
    try {
      return JSON.parse(await readFile(this.registry, "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw err;
    }
  }

  async saveProduct(product: Product): Promise<void> {
    const all = await this.products();
    all[product.slug] = product;
    await mkdir(this.root, { recursive: true });
    await writeFile(this.registry, JSON.stringify(all, null, 2) + "\n");
  }

  async product(slug: string): Promise<Product> {
    const all = await this.products();
    const found = all[slug] ?? all[slugify(slug)];
    if (!found) {
      const known = Object.keys(all).join(", ") || "none yet";
      throw new Error(`No product "${slug}". Registered: ${known}. Add one with add_product.`);
    }
    return found;
  }
}

export async function requireFile(file: string, label: string): Promise<string> {
  const abs = path.resolve(file);
  try {
    await access(abs);
  } catch {
    throw new Error(`${label} not found at ${abs}`);
  }
  return abs;
}

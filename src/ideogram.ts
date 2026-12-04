import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import path from "node:path";

// Overridable so tests can point at a local stand-in.
const apiBase = () => process.env.IDEOGRAM_API_BASE ?? "https://api.ideogram.ai";
const MAX_IMAGE_BYTES = 25 * 1024 * 1024; // Ideogram's per-file limit
const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export interface GenerateRequest {
  model: string; // e.g. "ideogram-4-6"
  prompt: string;
  /** Local file paths. The first is the image being edited; the rest are references. Max 5. */
  images?: string[];
  size?: string;
  quality?: string;
  magic_prompt?: string;
  num_images?: number;
  seed?: number;
  /** Validate and price only: nothing is generated or billed. */
  dry_run?: boolean;
}

export interface GeneratedImage {
  url: string;
  resolution?: string;
  seed?: number;
  is_image_safe?: boolean;
}

export interface GenerateResult {
  generation_id?: string;
  seed?: number;
  data?: GeneratedImage[];
  /** Present on dry runs: Ideogram's price quote, passed through untouched. */
  quote?: unknown;
}

export function mimeFor(file: string): string {
  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) throw new Error(`Unsupported image type for ${file}. Use JPEG, PNG or WEBP.`);
  return type;
}

function apiKey(): string {
  const key = process.env.IDEOGRAM_API_KEY;
  if (!key) {
    throw new Error("IDEOGRAM_API_KEY is not set. Add it to .env (see .env.example).");
  }
  return key;
}

export async function buildForm(req: GenerateRequest): Promise<FormData> {
  const images = req.images ?? [];
  if (images.length > 5) throw new Error("Ideogram accepts at most 5 images per request.");
  const form = new FormData();
  form.set("prompt", req.prompt);
  if (req.size) form.set("size", req.size);
  if (req.quality) form.set("quality", req.quality);
  if (req.magic_prompt) form.set("magic_prompt", req.magic_prompt);
  if (req.num_images) form.set("num_images", String(req.num_images));
  if (req.seed !== undefined) form.set("seed", String(req.seed));
  for (const file of images) {
    const info = await stat(file);
    if (info.size > MAX_IMAGE_BYTES) throw new Error(`${file} is larger than 25 MB.`);
    const bytes = await readFile(file);
    form.append("images", new Blob([bytes], { type: mimeFor(file) }), path.basename(file));
  }
  return form;
}

export async function generate(req: GenerateRequest): Promise<GenerateResult> {
  const url = new URL(`${apiBase()}/v2/image/generate/${req.model}`);
  if (req.dry_run) url.searchParams.set("dry_run", "true");
  const res = await fetch(url, {
    method: "POST",
    headers: { "Api-Key": apiKey() },
    body: await buildForm(req),
    signal: AbortSignal.timeout(10 * 60 * 1000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Ideogram returned ${res.status}: ${text.slice(0, 500)}`);
  }
  const json = JSON.parse(text);
  return req.dry_run ? { quote: json } : (json as GenerateResult);
}

/** Ideogram's image links expire, so every result is saved locally straight away. */
export async function saveImages(
  result: GenerateResult,
  dir: string,
  stem: string,
): Promise<{ file: string; url: string; resolution?: string; seed?: number }[]> {
  await mkdir(dir, { recursive: true });
  const saved = [];
  let n = 0;
  for (const image of result.data ?? []) {
    n += 1;
    if (!image.url) continue; // withheld by Ideogram's safety check
    const res = await fetch(image.url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`Could not download result ${n}: HTTP ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    const ext = type.includes("jpeg") ? ".jpg" : type.includes("webp") ? ".webp" : ".png";
    const file = path.join(dir, `${stem}-${n}${ext}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    saved.push({ file, url: image.url, resolution: image.resolution, seed: image.seed });
  }
  return saved;
}

/** Bring a reference photo into the workspace from a local path or an https URL. */
export async function importImage(source: string, dir: string, stem: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  if (/^https:\/\//i.test(source)) {
    const res = await fetch(source, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`Could not fetch ${source}: HTTP ${res.status}`);
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    const ext = Object.entries(MIME).find(([, m]) => m === type)?.[0];
    if (!ext) throw new Error(`${source} is not a JPEG, PNG or WEBP image (got "${type}").`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`${source} is larger than 25 MB.`);
    const file = path.join(dir, `${stem}${ext}`);
    await writeFile(file, bytes);
    return file;
  }
  if (/^[a-z]+:\/\//i.test(source)) throw new Error("Only https URLs or local file paths are accepted.");
  const abs = path.resolve(source);
  mimeFor(abs);
  const file = path.join(dir, `${stem}${path.extname(abs).toLowerCase()}`);
  await writeFile(file, await readFile(abs));
  return file;
}

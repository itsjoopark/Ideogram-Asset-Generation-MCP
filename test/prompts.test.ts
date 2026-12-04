import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { loadBrand } from "../src/brand.js";
import { buildForm, mimeFor } from "../src/ideogram.js";
import {
  buildInSituPrompt,
  buildModelPrompt,
  buildPdpPrompt,
  resolveScene,
  type Product,
} from "../src/prompts.js";
import { slugify } from "../src/workspace.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const brand = await loadBrand(path.join(root, "brand", "arcteryx.json"));

const jacket: Product = {
  slug: "beta-ar-jacket-purple",
  name: "Beta AR Jacket",
  colour: "purple",
  garment: "jacket",
  fit: "regular, with room for layers",
  hem: "below the hip",
  images: { front: "front.jpg", back: "back.jpg" },
};

test("brand file is valid and has the views and scenes the tools advertise", () => {
  for (const view of ["front", "three_quarter", "back", "hood_up", "detail"]) {
    assert.ok(brand.views[view], view);
  }
  assert.ok(brand.in_situ.scenes.alpine_ridge);
});

test("model prompt uses the brand description unless overridden", () => {
  assert.match(buildModelPrompt(brand), /mid twenties/);
  const custom = buildModelPrompt(brand, "a man in his early 30s");
  assert.match(custom, /a man in his early 30s/);
  assert.doesNotMatch(custom, /mid twenties/);
  assert.match(custom, /light-grey studio/);
});

test("store-page prompt names each reference's role and carries every fidelity rule", () => {
  const prompt = buildPdpPrompt(brand, jacket, "front");
  assert.match(prompt, /person in the first image/);
  assert.match(prompt, /purple jacket shown in the second image/);
  assert.match(prompt, /third image shows the same garment from the back/);
  for (const rule of brand.fidelity_rules) assert.ok(prompt.includes(rule), rule);
  assert.match(prompt, /Fit is regular, with room for layers, hem falls below the hip\./);
  assert.doesNotMatch(prompt, /\.\./);
});

test("store-page prompt drops the back reference when there is none", () => {
  const prompt = buildPdpPrompt(brand, { ...jacket, images: { front: "front.jpg" } }, "back");
  assert.doesNotMatch(prompt, /third image/);
});

test("unknown view and scene are rejected with the available options", () => {
  assert.throws(() => buildPdpPrompt(brand, jacket, "sideways"), /Available: front/);
  assert.throws(() => resolveScene(brand, "moon"), /Available: alpine_ridge/);
  assert.throws(() => resolveScene(brand, undefined, { setting: "a ridge" }), /both a custom setting/);
});

test("custom scene parts override a preset", () => {
  const scene = resolveScene(brand, "alpine_ridge", { action: "coiling a rope" });
  assert.equal(scene.action, "coiling a rope");
  assert.match(scene.setting, /Coast Mountains/);
  const prompt = buildInSituPrompt(brand, jacket, scene);
  assert.match(prompt, /Coiling a rope\./);
  assert.match(prompt, /identical purple jacket shown in the second image/);
});

test("multipart form sends images in order under the 'images' field", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "form-"));
  const a = path.join(dir, "model.png");
  const b = path.join(dir, "front.jpg");
  await writeFile(a, "a");
  await writeFile(b, "b");
  const form = await buildForm({ model: "ideogram-4-6", prompt: "p", images: [a, b], num_images: 2, seed: 0 });
  const files = form.getAll("images") as File[];
  assert.deepEqual(files.map((f) => f.name), ["model.png", "front.jpg"]);
  assert.deepEqual(files.map((f) => f.type), ["image/png", "image/jpeg"]);
  assert.equal(form.get("num_images"), "2");
  assert.equal(form.get("seed"), "0");
  assert.equal(form.get("size"), null);
});

test("more than five images and unsupported types are refused", async () => {
  await assert.rejects(
    buildForm({ model: "m", prompt: "p", images: ["1.png", "2.png", "3.png", "4.png", "5.png", "6.png"] }),
    /at most 5/,
  );
  assert.throws(() => mimeFor("shot.gif"), /Unsupported image type/);
});

test("slugify makes stable product keys", () => {
  assert.equal(slugify("Beta AR Jacket Women's Purple"), "beta-ar-jacket-women-s-purple");
});

import type { Brand } from "./brand.js";

/** What the tool knows about one product. The reference photos carry the look; these fields carry fit and scale. */
export interface Product {
  slug: string;
  name: string;
  colour: string;
  garment: string;
  fit?: string;
  hem?: string;
  notes?: string;
  images: { front: string; back?: string };
}

const sentence = (s: string) => {
  const t = s.trim().replace(/[.\s]+$/, "");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) + "." : "";
};

const noList = (brand: Brand) => sentence(`No ${brand.forbidden.join(", no ")}`);

/** Step 1. Text only: the reusable, head-to-toe model master. */
export function buildModelPrompt(brand: Brand, description?: string): string {
  const who = description?.trim() || brand.model.description;
  return [
    sentence(`Full-body studio photograph of ${who}`),
    sentence(`Wearing ${brand.model.base_outfit}`),
    "Standing straight, arms relaxed at the sides, head to toe in frame with space above the head and below the feet.",
    sentence(`${brand.studio.backdrop}, ${brand.studio.lighting}`),
    sentence(brand.studio.camera),
    sentence(brand.studio.finish),
    noList(brand),
  ].join(" ");
}

/**
 * Step 2. Store-page shot. Image order sent to Ideogram:
 * first = the model, second = product front, third = product back (when present).
 */
export function buildPdpPrompt(brand: Brand, product: Product, view: string): string {
  const pose = brand.views[view];
  if (!pose) {
    throw new Error(`Unknown view "${view}". Available: ${Object.keys(brand.views).join(", ")}`);
  }
  const hasBack = Boolean(product.images.back);
  const fit = [product.fit && `Fit is ${product.fit}`, product.hem && `hem falls ${product.hem}`]
    .filter(Boolean)
    .join(", ");
  return [
    sentence(
      `Dress the person in the first image in the ${product.colour} ${product.garment} shown in the second image` +
        (hasBack ? "; the third image shows the same garment from the back" : ""),
    ),
    ...brand.fidelity_rules.map(sentence),
    sentence(fit),
    sentence(product.notes ?? ""),
    sentence(pose),
    sentence(`Styled with ${brand.studio.styling}`),
    sentence(`${brand.studio.backdrop}, ${brand.studio.lighting}`),
    sentence(brand.studio.camera),
    sentence(brand.studio.finish),
    noList(brand),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Step 3. In-situ shot. Image order sent to Ideogram:
 * first = the approved store-page look, second = product front.
 */
export function buildInSituPrompt(
  brand: Brand,
  product: Product,
  scene: { setting: string; action: string },
): string {
  return [
    sentence(
      `Place the person from the first image, wearing the identical ${product.colour} ${product.garment} shown in the second image, on ${scene.setting}`,
    ),
    ...brand.fidelity_rules.map(sentence),
    sentence(scene.action),
    sentence(brand.in_situ.direction),
    sentence(brand.in_situ.look),
    sentence(brand.in_situ.camera),
    noList(brand),
  ]
    .filter(Boolean)
    .join(" ");
}

export function resolveScene(
  brand: Brand,
  scene: string | undefined,
  custom?: { setting?: string; action?: string },
): { setting: string; action: string } {
  const preset = scene ? brand.in_situ.scenes[scene] : undefined;
  if (scene && !preset) {
    throw new Error(
      `Unknown scene "${scene}". Available: ${Object.keys(brand.in_situ.scenes).join(", ")}`,
    );
  }
  const setting = custom?.setting ?? preset?.setting;
  const action = custom?.action ?? preset?.action;
  if (!setting || !action) {
    throw new Error("Give a scene preset, or both a custom setting and a custom action.");
  }
  return { setting, action };
}

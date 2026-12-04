---
name: arcteryx-shoot
description: Produce brand-consistent on-model product images through the connected Ideogram MCP, using this repo's brand file. Use when asked to shoot, style or generate a model wearing a product and the brand-assets MCP server is not available.
---

# Brand shoot through the Ideogram MCP

This runs the same three-step chain as the `brand-assets` MCP server in this repo, but through
Ideogram's own MCP tools (`generate_images`, `edit_images`, `upload_image`). Prefer the
`brand-assets` server when it is connected; use this when only the Ideogram MCP is.

The brand file is the single source of truth. Read `brand/arcteryx.json` first (or the file named
in `BRAND_FILE`) and take every look, view, scene and rule from it. Do not invent styling.

## Settings for every call

- Operation `ideogram_4_6`, `quality: "medium"`, `magic_prompt: "off"`.
- Portrait shots use the brand file's `generation.portrait_size`; landscape shots use
  `generation.landscape_size`.
- Reuse the `ideogram_session_id` returned by the first call.

## Step 1: the model

Generate once, text only, 4 candidates. Prompt, filled from the brand file:

> Full-body studio photograph of {model.description}. Wearing {model.base_outfit}. Standing
> straight, arms relaxed at the sides, head to toe in frame with space above the head and below
> the feet. {studio.backdrop}, {studio.lighting}. {studio.camera}. {studio.finish}. No {forbidden}.

Ask the user to pick one. Its response ID is the model reference for everything after.

## Step 2: store-page shots

The product's real packshots must be in Ideogram as assets. Call `upload_image` for the front
view (and back view if there is one) and run the returned upload command where the file lives.
If the files cannot be uploaded from this session, ask the user to add them to Ideogram and
find them with `list_images`. Never describe the product from memory in place of a reference.

Call `edit_images` with `image_asset_identifiers` in this order: model, product front, product
back. One call per view in `views`. Prompt:

> Dress the person in the first image in the {colour} {garment} shown in the second image; the
> third image shows the same garment from the back. {each fidelity_rule}. Fit is {fit}, hem falls
> {hem}. {views[view]}. Styled with {studio.styling}. {studio.backdrop}, {studio.lighting}.
> {studio.camera}. {studio.finish}. No {forbidden}.

Drop the "third image" clause when there is no back view.

## Step 3: in-situ shots

After the user approves a store-page image, call `edit_images` with: approved look, product front.
Pick a scene from `in_situ.scenes` or take a custom setting and action from the user. Prompt:

> Place the person from the first image, wearing the identical {colour} {garment} shown in the
> second image, on {scene.setting}. {each fidelity_rule}. {scene.action}. {in_situ.direction}.
> {in_situ.look}. {in_situ.camera}. No {forbidden}.

## Before handing anything over

Go through `qa_checklist` in the brand file for each image and say which checks you could not
make yourself. Reject any image with invented product details rather than passing it on.

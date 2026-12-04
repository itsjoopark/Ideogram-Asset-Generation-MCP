import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { generate, saveImages } from "../src/ideogram.js";

/** A local stand-in for Ideogram: records the request, returns one image link that it also serves. */
async function standIn() {
  const seen: { url?: string; key?: string; type?: string; body?: string } = {};
  const server = http.createServer((req, res) => {
    if (req.url === "/img.png") {
      res.writeHead(200, { "content-type": "image/png" }).end("PNGDATA");
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.url = req.url;
      seen.key = req.headers["api-key"] as string;
      seen.type = req.headers["content-type"];
      seen.body = Buffer.concat(chunks).toString("latin1");
      if (seen.key !== "good") {
        res.writeHead(401, { "content-type": "application/json" }).end('{"error":"bad key"}');
        return;
      }
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          generation_id: "gen1",
          seed: 7,
          data: [
            { url: `${base}/img.png`, resolution: "1664x2496", seed: 7, is_image_safe: true },
            { url: "", is_image_safe: false },
          ],
        }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, base, close: () => new Promise((r) => server.close(r)) };
}

test("generate posts multipart to the model's endpoint and results are saved locally", async () => {
  const api = await standIn();
  const dir = await mkdtemp(path.join(tmpdir(), "client-"));
  const ref = path.join(dir, "front.png");
  await writeFile(ref, "REFBYTES");
  process.env.IDEOGRAM_API_BASE = api.base;
  process.env.IDEOGRAM_API_KEY = "good";
  try {
    const result = await generate({ model: "ideogram-4-6", prompt: "hello", images: [ref], size: "1664x2496" });
    assert.equal(api.seen.url, "/v2/image/generate/ideogram-4-6");
    assert.match(api.seen.type ?? "", /^multipart\/form-data; boundary=/);
    assert.match(api.seen.body ?? "", /name="prompt"\r\n\r\nhello/);
    assert.match(api.seen.body ?? "", /name="images"; filename="front.png"/);
    assert.match(api.seen.body ?? "", /REFBYTES/);

    const saved = await saveImages(result, path.join(dir, "out"), "shot");
    assert.equal(saved.length, 1, "the withheld image is skipped");
    assert.equal(path.basename(saved[0].file), "shot-1.png");
    assert.equal(await readFile(saved[0].file, "utf8"), "PNGDATA");

    await generate({ model: "ideogram-4-6", prompt: "hello", dry_run: true });
    assert.equal(api.seen.url, "/v2/image/generate/ideogram-4-6?dry_run=true");

    process.env.IDEOGRAM_API_KEY = "bad";
    await assert.rejects(generate({ model: "ideogram-4-6", prompt: "x" }), /Ideogram returned 401: .*bad key/);

    delete process.env.IDEOGRAM_API_KEY;
    await assert.rejects(generate({ model: "ideogram-4-6", prompt: "x" }), /IDEOGRAM_API_KEY is not set/);
  } finally {
    delete process.env.IDEOGRAM_API_BASE;
    delete process.env.IDEOGRAM_API_KEY;
    await api.close();
  }
});

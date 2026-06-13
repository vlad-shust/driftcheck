// scripts/extract-mark.mjs — bake the clean brandmark alpha-master from the
// raw source render. Run once when the source art changes:
//   node scripts/extract-mark.mjs
//
// Input:  assets/brand/source-grok.jpg  (the original 1408² render — a dark
//         navy interlocked double-D monogram on black, overlaid with faint
//         blueprint construction grid lines).
// Output: assets/brand/mark-master.png  (the mark linework only, white RGB +
//         per-pixel alpha, transparent elsewhere, trimmed tight).
//
// How it isolates the mark: the source histogram is cleanly trimodal —
// background ≈ luma 0–15, the faint grid ≈ 16–31, the mark strokes ≈ 32–47.
// A 9px median filter erases the thin grid lines (high-frequency) while keeping
// the thick strokes, then a near-binary threshold at luma 26 (which sits in the
// empty 16–31 gap) keeps solid interiors with ~3px edge anti-aliasing. The
// mark's internal negative space (the counters of the two nested D's) is pure
// black, so it stays transparent automatically — the linework is preserved.
// RGB is forced to white so downstream (gen-icons) can recolor by keeping
// alpha and swapping the fill.

import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const SRC = join(root, "assets/brand/source-grok.jpg");
const OUT = join(root, "assets/brand/mark-master.png");

const { data, info } = await sharp(SRC)
  .grayscale()
  .median(9)
  .raw()
  .toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;

const T = 26; // luma threshold — in the bg/mark gap
const FEATHER = 3.0; // edge anti-alias width (px)
const alpha = new Uint8Array(W * H);
let minX = W, minY = H, maxX = 0, maxY = 0;
for (let p = 0; p < W * H; p++) {
  let a = (data[p] - T) / FEATHER + 0.5;
  a = a < 0 ? 0 : a > 1 ? 1 : a;
  const av = Math.round(a * 255);
  alpha[p] = av;
  if (av > 128) {
    const x = p % W, y = (p / W) | 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
}

const bw = maxX - minX + 1, bh = maxY - minY + 1;
const rgba = Buffer.alloc(bw * bh * 4);
for (let y = 0; y < bh; y++) {
  for (let x = 0; x < bw; x++) {
    const a = alpha[(y + minY) * W + (x + minX)];
    const o = (y * bw + x) * 4;
    rgba[o] = 255;
    rgba[o + 1] = 255;
    rgba[o + 2] = 255;
    rgba[o + 3] = a;
  }
}

const png = await sharp(rgba, { raw: { width: bw, height: bh, channels: 4 } })
  .png({ compressionLevel: 9 })
  .toBuffer();
await writeFile(OUT, png);
console.log(`mark-master.png written: ${bw}x${bh}`);

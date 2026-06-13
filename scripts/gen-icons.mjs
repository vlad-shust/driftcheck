// scripts/gen-icons.mjs — regenerate every brand raster from the alpha master.
// Run: `node scripts/gen-icons.mjs` (run `node scripts/extract-mark.mjs` first
// if the source art changed — that bakes assets/brand/mark-master.png).
//
// Treatment (locked 2026-06-13): the brandmark is the interlocked double-D
// monogram in steel-blue (#7896BE) on a near-black (#0C0E14) tile — the dark
// look from the source art, with the mark lifted just enough to stay legible at
// 16px favicon size. One asset reads on both the light and dark themes.
// App-icon surfaces the OS masks itself (apple-touch, Android maskable) are
// full-bleed squares; web favicons and standalone icons get rounded corners.
//
// Outputs:
//   src/app/icon.png                    96   browser-tab + SERP favicon (rounded)
//   src/app/apple-icon.png              180  apple-touch-icon (full-bleed)
//   src/app/favicon.ico                 16/32/48 multi-size ICO (rounded)
//   public/icons/icon-192.png           192  manifest + email logo (rounded)
//   public/icons/icon-512.png           512  manifest + JSON-LD Organization logo (rounded)
//   public/icons/icon-maskable-512.png  512  Android adaptive (full-bleed, safe-zone pad)
//   public/icons/favicon-32.png         32   legacy favicon (rounded)
//   public/brandmark-book.png           256  nav tile, light theme (full-bleed; CSS rounds)
//   public/brandmark-book-dark.png      256  nav tile, dark theme
//   src/lib/brand-mark.ts               base64 data URI for next/og + PDF (no-network surfaces)

import sharp from "sharp";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const MASTER = join(root, "assets/brand/mark-master.png");
const iconsDir = join(root, "public/icons");
await mkdir(iconsDir, { recursive: true });

const TILE_BG = { r: 12, g: 14, b: 20 }; // #0C0E14 near-black
const MARK_FILL = { r: 120, g: 150, b: 190 }; // #7896BE steel-blue

// Load the alpha master and recolor its linework (keeps per-pixel AA).
const { data: m, info: mi } = await sharp(MASTER)
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
const markRgba = Buffer.alloc(mi.width * mi.height * 4);
for (let p = 0; p < mi.width * mi.height; p++) {
  markRgba[p * 4] = MARK_FILL.r;
  markRgba[p * 4 + 1] = MARK_FILL.g;
  markRgba[p * 4 + 2] = MARK_FILL.b;
  markRgba[p * 4 + 3] = m[p * 4 + 3];
}
const markSharp = () =>
  sharp(markRgba, { raw: { width: mi.width, height: mi.height, channels: 4 } });

function roundMask(size, ratio) {
  const r = Math.round(size * ratio);
  return Buffer.from(
    `<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${r}" ry="${r}" fill="#fff"/></svg>`,
  );
}

// Build one indigo tile with the paper mark centered.
async function tile(size, { round = true, pad = 0.16, radius = 0.22 } = {}) {
  const inner = Math.round(size * (1 - 2 * pad));
  const mark = await markSharp()
    .resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  let buf = await sharp({
    create: { width: size, height: size, channels: 4, background: TILE_BG },
  })
    .composite([{ input: mark, gravity: "center" }])
    .png()
    .toBuffer();
  if (round) {
    buf = await sharp(buf)
      .composite([{ input: roundMask(size, radius), blend: "dest-in" }])
      .png()
      .toBuffer();
  }
  return sharp(buf).png({ compressionLevel: 9, effort: 10 }).toBuffer();
}

// ─── Standalone icons ────────────────────────────────────────────────────────
await writeFile(join(root, "src/app/icon.png"), await tile(96, { round: true, pad: 0.15 }));
await writeFile(join(root, "src/app/apple-icon.png"), await tile(180, { round: false, pad: 0.16 }));
await writeFile(join(iconsDir, "icon-192.png"), await tile(192, { round: true, pad: 0.16 }));
await writeFile(join(iconsDir, "icon-512.png"), await tile(512, { round: true, pad: 0.16 }));
await writeFile(join(iconsDir, "favicon-32.png"), await tile(32, { round: true, pad: 0.12 }));

// Maskable: full-bleed indigo, mark inside the inner ~56% safe zone.
await writeFile(
  join(iconsDir, "icon-maskable-512.png"),
  await tile(512, { round: false, pad: 0.22 }),
);

// ─── Nav tiles (CSS rounds them, so emit full-bleed squares) ─────────────────
const navTile = await tile(256, { round: false, pad: 0.18 });
await writeFile(join(root, "public/brandmark-book.png"), navTile);
await writeFile(join(root, "public/brandmark-book-dark.png"), navTile);

// ─── favicon.ico (16/32/48, PNG-compressed entries) ──────────────────────────
function buildIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(count, 4);
  const dir = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  const blobs = [];
  entries.forEach((e, i) => {
    const o = i * 16;
    dir.writeUInt8(e.size >= 256 ? 0 : e.size, o); // width (0 = 256)
    dir.writeUInt8(e.size >= 256 ? 0 : e.size, o + 1); // height
    dir.writeUInt8(0, o + 2); // palette
    dir.writeUInt8(0, o + 3); // reserved
    dir.writeUInt16LE(1, o + 4); // planes
    dir.writeUInt16LE(32, o + 6); // bpp
    dir.writeUInt32LE(e.buf.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.buf.length;
    blobs.push(e.buf);
  });
  return Buffer.concat([header, dir, ...blobs]);
}
const icoEntries = await Promise.all(
  [16, 32, 48].map(async (size) => ({ size, buf: await tile(size, { round: true, pad: 0.12 }) })),
);
await writeFile(join(root, "src/app/favicon.ico"), buildIco(icoEntries));

// ─── Data URI for no-network surfaces (next/og social card + Playwright PDF) ──
const dataTile = await tile(96, { round: true, pad: 0.14 });
const dataUri = `data:image/png;base64,${dataTile.toString("base64")}`;
const tsBanner =
  "// AUTO-GENERATED by scripts/gen-icons.mjs — do not edit by hand.\n" +
  "// The indigo brand tile (paper mark) as a base64 PNG data URI. Used where a\n" +
  "// hosted asset can't be fetched: the next/og social card (Satori) and the\n" +
  "// Playwright PDF (rendered via page.setContent with no network access).\n";
await writeFile(
  join(root, "src/lib/brand-mark.ts"),
  `${tsBanner}\nexport const BRAND_MARK_DATA_URI =\n  "${dataUri}";\n`,
);

console.log("icons regenerated (kb): ico=%d datauri=%d", icoEntries.reduce((a, e) => a + e.buf.length, 0) >> 10, dataTile.length >> 10);
console.log("done");

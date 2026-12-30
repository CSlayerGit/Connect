// Rasterises public/icons/icon.svg into the PNGs the manifest and iOS need. Run: npm run icons
import sharp from 'sharp';
import { readFileSync } from 'node:fs';

const src = readFileSync('public/icons/icon.svg');
const BG = '#1F5C45';

async function plain(size, file) {
  await sharp(src, { density: 384 }).resize(size, size).png().toFile(`public/icons/${file}`);
}

// Maskable and Apple icons must be full-bleed squares: draw the mark at 80% (or 100%) on a solid background.
async function padded(size, scale, file) {
  const inner = Math.round(size * scale);
  const mark = await sharp(src, { density: 384 }).resize(inner, inner).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: mark, gravity: 'centre' }])
    .png()
    .toFile(`public/icons/${file}`);
}

await plain(192, 'icon-192.png');
await plain(512, 'icon-512.png');
await padded(512, 0.8, 'icon-maskable-512.png');
await padded(180, 1, 'apple-touch-icon.png');
console.log('icons written');

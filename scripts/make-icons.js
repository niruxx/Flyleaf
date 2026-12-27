'use strict';
// Renders the app icons in public/icons from an inline SVG (requires sharp).
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const out = path.join(__dirname, '..', 'public', 'icons');

function svg({ rounded = true, scale = 1 } = {}) {
  // The Paper & Ink leaf, drawn on a 24-unit grid and centred on the tile.
  const size = 15 * scale;
  const at = (512 - 24 * size) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${rounded ? 116 : 0}" fill="#1e2024"/>
  <path transform="translate(${at} ${at}) scale(${size})" fill="#e7aa9b" fill-rule="evenodd" d="M22 2.6C13.2 2.7 6.3 5.2 4 10.9c-1.1 2.7-.7 5.1.7 6.8L1.8 21.5l1.4 1.1 3-3.9c3.9 1.5 8.7.4 11.4-3.5C20.3 11.3 21 6.9 22 2.6zM6.1 16.3C8.8 12.3 12.6 9.2 17.3 7 13.1 10 9.9 13.2 7.5 17z"/>
</svg>`;
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'icon.svg'), svg());
  const jobs = [
    ['icon-192.png', 192, svg()],
    ['icon-512.png', 512, svg()],
    ['icon-maskable-512.png', 512, svg({ rounded: false, scale: 0.78 })],
    ['apple-touch-icon.png', 180, svg({ rounded: false, scale: 0.86 })],
  ];
  for (const [name, size, src] of jobs) {
    await sharp(Buffer.from(src)).resize(size, size).png().toFile(path.join(out, name));
    console.log('wrote', name);
  }
})();

// Genera los íconos PNG de la app a partir de public/icon.svg
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
const svg = readFileSync('public/icon.svg');
const maskSvg = readFileSync('public/icon-maskable.svg');
await sharp(svg).resize(192, 192).png().toFile('public/icon-192.png');
await sharp(svg).resize(512, 512).png().toFile('public/icon-512.png');
await sharp(maskSvg).resize(512, 512).png().toFile('public/icon-maskable-512.png');
await sharp(maskSvg).resize(180, 180).png().toFile('public/apple-touch-icon.png');
console.log('Íconos generados');

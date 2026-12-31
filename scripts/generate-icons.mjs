/**
 * Generates the raster brand assets in `public/` from a single vector source:
 *   public/icons/favicon.svg            (checked in, hand-authored)
 *   public/icons/apple-touch-icon.png   (180×180, full-bleed)
 *   public/icons/icon-192.png           (192×192, rounded, transparent corners)
 *   public/icons/icon-512.png           (512×512, rounded, transparent corners)
 *   public/icons/icon-maskable-512.png  (512×512, full-bleed for Android masks)
 *   public/og-image.jpg                 (1200×630 social preview)
 *
 * Usage: node scripts/generate-icons.mjs
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = resolve(root, 'public');

const read = (relative) => readFile(resolve(root, relative));
const dataUri = (buffer, mime) => `data:${mime};base64,${buffer.toString('base64')}`;

const ICON_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#183566"/>
      <stop offset="0.55" stop-color="#0a1830"/>
      <stop offset="1" stop-color="#050b17"/>
    </linearGradient>
    <linearGradient id="hat" x1="0.1" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f25a70"/>
      <stop offset="0.5" stop-color="#c8203a"/>
      <stop offset="1" stop-color="#8e1424"/>
    </linearGradient>
    <linearGradient id="fur" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#d5e1f3"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.56" r="0.5">
      <stop offset="0" stop-color="#f4c76a" stop-opacity="0.34"/>
      <stop offset="1" stop-color="#f4c76a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="64" height="64" fill="url(#bg)"/>
  <circle cx="32" cy="36" r="28" fill="url(#glow)"/>
  <path d="M13.5 42 C15 25.5 28 15 46 11.5 C47 24 50 32 54.5 42 Z" fill="url(#hat)"/>
  <path d="M18.5 39.5 C22 30 30 22.5 40 18.5" fill="none" stroke="#ff97a8" stroke-opacity="0.4" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M46 11.5 C47 24 50 32 54.5 42 L48.5 42 C46.5 34 45 24.5 44 15 Z" fill="#640c19" opacity="0.5"/>
  <circle cx="47.5" cy="11.5" r="5.2" fill="url(#fur)"/>
  <rect x="8.5" y="40" width="47" height="12" rx="6" fill="url(#fur)"/>
  <rect x="12" y="43.2" width="40" height="2.2" rx="1.1" fill="#b3c5de" opacity="0.6"/>
  <path d="M13.5 15 l1.5 4 4 1.5 -4 1.5 -1.5 4 -1.5 -4 -4 -1.5 4 -1.5z" fill="#ffe2a8"/>
  <path d="M52 24 l1 2.6 2.6 1 -2.6 1 -1 2.6 -1 -2.6 -2.6 -1 2.6 -1z" fill="#ffe2a8" opacity="0.85"/>
  <circle cx="24" cy="10.5" r="1.1" fill="#ffe2a8" opacity="0.7"/>
</svg>`;

const filledSvg = ICON_SVG;
const roundedSvg = ICON_SVG.replace('viewBox="0 0 64 64"', 'viewBox="-3 -3 70 70"').replace(
  '<rect width="64" height="64" fill="url(#bg)"/>',
  '<rect x="0" y="0" width="64" height="64" rx="14.5" fill="url(#bg)"/>',
);

async function renderIcon(browser, svg, size, { transparent, out }) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  const html = `<!doctype html><html><body style="margin:0;background:transparent">
    <div style="width:${size}px;height:${size}px">${svg.replace(
      '<svg ',
      `<svg style="display:block;width:${size}px;height:${size}px" `,
    )}</div></body></html>`;
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({ path: out, omitBackground: transparent, type: 'png' });
  await page.close();
  console.log('wrote', out.replace(`${root}/`, ''));
}

async function renderOgImage(browser) {
  const [displayFont, displayBold, uiFont, uiMedium, hero] = await Promise.all([
    read('node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-cyrillic-600-normal.woff2'),
    read('node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-cyrillic-700-normal.woff2'),
    read('node_modules/@fontsource/manrope/files/manrope-cyrillic-400-normal.woff2'),
    read('node_modules/@fontsource/manrope/files/manrope-cyrillic-600-normal.woff2'),
    read('public/images/santa-hero.webp'),
  ]);
  const heroUri = dataUri(hero, 'image/webp');

  // Deterministic star field so regeneration is reproducible.
  let seed = 20261231;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const stars = Array.from({ length: 90 }, () => {
    const size = 1.5 + random() * 3;
    return `<i style="left:${(random() * 100).toFixed(2)}%;top:${(random() * 78).toFixed(2)}%;width:${size.toFixed(1)}px;height:${size.toFixed(1)}px;opacity:${(0.25 + random() * 0.7).toFixed(2)}"></i>`;
  }).join('');
  const snow = Array.from({ length: 70 }, () => {
    const size = 2 + random() * 5;
    const left = random() * 100;
    const top = random() * 100;
    return `<i class="flake" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%;width:${size.toFixed(1)}px;height:${size.toFixed(1)}px;opacity:${(0.2 + random() * 0.6).toFixed(2)}"></i>`;
  }).join('');

  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><style>
  @font-face { font-family: 'OG Display'; src: url(${dataUri(displayFont, 'font/woff2')}) format('woff2'); font-weight: 600; }
  @font-face { font-family: 'OG Display'; src: url(${dataUri(displayBold, 'font/woff2')}) format('woff2'); font-weight: 700; }
  @font-face { font-family: 'OG UI'; src: url(${dataUri(uiFont, 'font/woff2')}) format('woff2'); font-weight: 400; }
  @font-face { font-family: 'OG UI'; src: url(${dataUri(uiMedium, 'font/woff2')}) format('woff2'); font-weight: 600; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1200px; height: 630px; overflow: hidden; }
  body {
    position: relative;
    font-family: 'OG UI', sans-serif;
    color: #eef4ff;
    background:
      radial-gradient(62% 88% at 80% 46%, rgba(48, 102, 190, 0.5) 0%, rgba(20, 48, 98, 0.18) 46%, transparent 70%),
      radial-gradient(46% 64% at 12% 8%, rgba(72, 150, 150, 0.24) 0%, transparent 68%),
      linear-gradient(160deg, #081a36 0%, #050e1f 46%, #02060e 100%);
  }
  .stars i { position: absolute; border-radius: 50%; background: #dbeaff; box-shadow: 0 0 8px rgba(190, 220, 255, 0.7); }
  .flake { position: absolute; border-radius: 50%; background: #ffffff; box-shadow: 0 0 10px rgba(210, 232, 255, 0.65); }
  .aurora { position: absolute; top: -140px; left: 18%; width: 760px; height: 420px; border-radius: 50%;
    background: radial-gradient(closest-side, rgba(120, 190, 255, 0.3), rgba(120, 190, 255, 0) 72%);
    filter: blur(22px); transform: rotate(-9deg); }
  .hills { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 240px; }
  .vignette { position: absolute; inset: 0; background: radial-gradient(120% 96% at 50% 44%, transparent 46%, rgba(1, 4, 10, 0.72) 100%); }
  .brand { position: absolute; top: 46px; left: 64px; display: flex; align-items: center; gap: 12px; z-index: 5; }
  .brand svg { width: 26px; height: 26px; color: #f4c76a; filter: drop-shadow(0 0 10px rgba(244, 199, 106, 0.7)); }
  .brand b { font-family: 'OG Display', serif; font-size: 34px; font-weight: 700; letter-spacing: 0.015em; color: #fbf6ea; }
  .brand span { padding: 6px 12px; border: 1px solid rgba(255, 255, 255, 0.22); border-radius: 999px; font-size: 13px; font-weight: 600; letter-spacing: 0.22em; text-transform: uppercase; color: rgba(238, 244, 255, 0.68); }
  .copy { position: absolute; top: 106px; left: 64px; z-index: 5; width: 640px; }
  .eyebrow { display: flex; align-items: center; gap: 12px; font-size: 14px; font-weight: 600; letter-spacing: 0.26em; text-transform: uppercase; color: #ffe2a8; }
  .eyebrow::before { content: ''; width: 42px; height: 1px; background: linear-gradient(90deg, transparent, #f4c76a); }
  h1 { margin-top: 12px; font-family: 'OG Display', serif; font-weight: 700; font-size: 108px; line-height: 0.9; letter-spacing: -0.012em; color: #fbf5e9; }
  h1 em { display: block; font-style: normal; font-weight: 600; background: linear-gradient(96deg, #fff6df 0%, #ffd688 42%, #f3b25c 100%); -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent; }
  .lead { margin-top: 20px; max-width: 530px; font-size: 22px; line-height: 1.42; color: rgba(238, 244, 255, 0.82); }
  .cta { display: inline-flex; align-items: center; gap: 14px; margin-top: 26px; height: 66px; padding: 0 32px; border-radius: 999px;
    font-size: 22px; font-weight: 600; color: #fff8ea;
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0) 46%), linear-gradient(135deg, #e23a55 0%, #bd1a34 52%, #8f1425 100%);
    border: 1px solid rgba(255, 224, 174, 0.4); box-shadow: 0 18px 44px rgba(196, 26, 50, 0.46), inset 0 1px 0 rgba(255, 255, 255, 0.28); }
  .cta i { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 50%; background: rgba(255, 255, 255, 0.16); }
  .note { margin-top: 14px; font-size: 15px; color: rgba(238, 244, 255, 0.64); }
  .hero { position: absolute; right: 22px; bottom: 0; width: 610px; height: 640px; z-index: 3; }
  .halo { position: absolute; left: 50%; top: 46%; width: 520px; height: 520px; border-radius: 50%; transform: translate(-50%, -50%);
    background: radial-gradient(closest-side, rgba(244, 199, 106, 0.36) 0%, rgba(244, 199, 106, 0.12) 44%, rgba(244, 199, 106, 0) 72%); }
  .ring { position: absolute; left: 50%; top: 46%; width: 430px; height: 430px; border-radius: 50%; transform: translate(-50%, -50%);
    border: 2px solid rgba(255, 223, 158, 0.34); box-shadow: 0 0 60px rgba(244, 199, 106, 0.24), inset 0 0 60px rgba(244, 199, 106, 0.14); }
  .ring::after { content: ''; position: absolute; inset: 24px; border-radius: 50%; border: 1px dashed rgba(255, 223, 158, 0.3); }
  .hero img { position: absolute; left: 50%; bottom: -36px; height: 590px; width: auto; transform: translateX(-50%); filter: drop-shadow(0 30px 40px rgba(0, 0, 0, 0.55)); }
  .hero::after { content: ''; position: absolute; left: 50%; bottom: 22px; width: 380px; height: 54px; border-radius: 50%; transform: translateX(-50%); background: radial-gradient(closest-side, rgba(0, 0, 0, 0.55), transparent); filter: blur(6px); }
</style></head>
<body>
  <div class="stars">${stars}</div>
  <div class="aurora"></div>
  <svg class="hills" viewBox="0 0 1200 240" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 150 C 130 96 260 130 380 108 C 520 82 620 138 760 118 C 900 98 1010 130 1200 92 L1200 240 L0 240 Z" fill="#0a1a34" opacity="0.9"/>
    <path d="M0 182 C 170 150 300 176 470 158 C 640 140 780 178 940 156 C 1050 142 1130 156 1200 148 L1200 240 L0 240 Z" fill="#061123"/>
    <path d="M0 208 C 200 190 420 210 640 196 C 860 184 1030 206 1200 188 L1200 240 L0 240 Z" fill="#030a16"/>
  </svg>
  <div class="hero">
    <div class="halo"></div>
    <div class="ring"></div>
    <img src="${heroUri}" alt="">
  </div>
  <div class="snow">${snow}</div>
  <div class="vignette"></div>
  <div class="brand">
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.6c.3 3.2 1 5.5 2.4 7.4 1.7 2.3 4.4 3.6 8 4.1-3.6.5-6.3 1.8-8 4.1-1.4 1.9-2.1 4.2-2.4 7.4-.3-3.2-1-5.5-2.4-7.4-1.7-2.3-4.4-3.6-8-4.1 3.6-.5 6.3-1.8 8-4.1 1.4-1.9 2.1-4.2 2.4-7.4Z"/></svg>
    <b>Santa AR</b><span>Experience</span>
  </div>
  <div class="copy">
    <p class="eyebrow">Дополненная реальность</p>
    <h1>Он уже <em>совсем рядом</em></h1>
    <p class="lead">Встреть Деда Мороза у себя в комнате. Но помни: он может заметить тебя и убежать, оставив снежное волшебство.</p>
    <div class="cta">Поймать Деда Мороза
      <i><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></i>
    </div>
    <p class="note">Работает прямо в браузере телефона · без установки</p>
  </div>
</body></html>`;

  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 1,
  });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(150);
  const out = resolve(publicDir, 'og-image.jpg');
  await page.screenshot({ path: out, type: 'jpeg', quality: 90 });
  await page.close();
  console.log('wrote', out.replace(`${root}/`, ''));
}

async function main() {
  await writeFile(resolve(publicDir, 'icons/favicon.svg'), `${ICON_SVG.trim()}\n`, 'utf8');
  console.log('wrote public/icons/favicon.svg');

  const browser = await chromium.launch();
  try {
    await renderIcon(browser, filledSvg, 180, {
      transparent: false,
      out: resolve(publicDir, 'icons/apple-touch-icon.png'),
    });
    await renderIcon(browser, roundedSvg, 192, {
      transparent: true,
      out: resolve(publicDir, 'icons/icon-192.png'),
    });
    await renderIcon(browser, roundedSvg, 512, {
      transparent: true,
      out: resolve(publicDir, 'icons/icon-512.png'),
    });
    await renderIcon(browser, filledSvg, 512, {
      transparent: false,
      out: resolve(publicDir, 'icons/icon-maskable-512.png'),
    });
    await renderOgImage(browser);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

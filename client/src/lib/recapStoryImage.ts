import { crewCheckLogoDataUrl, CREWCHECK_BRAND } from './brand';
import type { RecapShareModel } from './recapExportMetrics';

export const STORY_WIDTH = 1080;
export const STORY_HEIGHT = 1920;
const PALETTE = CREWCHECK_BRAND.palette;

function loadLogo(dataUrl: string): Promise<HTMLImageElement | null> {
  if (!dataUrl.startsWith('data:image/')) return Promise.resolve(null);
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}

/** Build pixels locally from the whitelisted aggregate snapshot: no HTML capture,
 * metadata, account identifiers, external URLs, routes, or underlying roster. */
export async function recapStoryPng(model: RecapShareModel, assertCurrent: () => void): Promise<Blob> {
  // Approved static brand asset only; a wordmark is the offline fallback.
  assertCurrent();
  const logoData = await crewCheckLogoDataUrl().catch(() => '');
  assertCurrent();
  const logo = await loadLogo(logoData);
  assertCurrent();
  const canvas = document.createElement('canvas');
  canvas.width = STORY_WIDTH; canvas.height = STORY_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('O aparelho não conseguiu montar a arte.');
  const bg = ctx.createLinearGradient(0, 0, STORY_WIDTH, STORY_HEIGHT);
  bg.addColorStop(0, PALETTE.navy950); bg.addColorStop(.55, PALETTE.navy900); bg.addColorStop(1, '#221640');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, STORY_WIDTH, STORY_HEIGHT);
  const strip = ctx.createLinearGradient(0, 0, STORY_WIDTH, 0);
  strip.addColorStop(0, PALETTE.violet); strip.addColorStop(.5, PALETTE.magenta); strip.addColorStop(1, PALETTE.cyan);
  ctx.fillStyle = strip; ctx.fillRect(0, 0, STORY_WIDTH, 18);
  const text = (value: string, x: number, y: number, size: number, color: string, maxWidth = 960, weight = 600) => {
    ctx.fillStyle = color; ctx.textBaseline = 'top';
    let fontSize = size;
    const font = () => { ctx.font = `${weight} ${fontSize}px system-ui, Arial, sans-serif`; };
    font();
    while (fontSize > 19 && ctx.measureText(value).width > maxWidth) { fontSize--; font(); }
    ctx.fillText(value, x, y, maxWidth);
  };
  const panel = (x: number, y: number, width: number, height: number) => {
    ctx.fillStyle = '#ffffff0e'; ctx.strokeStyle = '#ffffff25'; ctx.lineWidth = 2;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, width, height, 28);
    else ctx.rect(x, y, width, height);
    ctx.fill(); ctx.stroke();
  };
  if (logo) ctx.drawImage(logo, 64, 72, 104, 104);
  text('CREWCHECK', logo ? 188 : 64, 80, 40, '#ffffff', 780, 800);
  text('RETROSPECTIVA', logo ? 188 : 64, 132, 28, '#98c9e6', 780);
  text(model.period, 64, 226, 108, '#ffffff', 950, 800);
  text(model.period.includes('/') ? 'Meu mês em grandes números' : model.subtitle, 64, 348, 46, '#dce8fa', 950, 700);
  model.stats.slice(0, 4).forEach((fact, i) => {
    const x = 64 + (i % 2) * 482, y = 436 + Math.floor(i / 2) * 182;
    panel(x, y, 470, 170);
    text(fact.label, x + 26, y + 22, 30, '#b3c9de', 416);
    text(fact.value, x + 26, y + 63, 53, '#ffffff', 416, 800);
    text(fact.note, x + 26, y + 132, 21, '#9eb4d0', 416, 500);
  });
  text('PARA ALÉM DOS NÚMEROS', 64, 824, 31, '#9cecff', 950, 800);
  model.facts.slice(0, 6).forEach((fact, i) => {
    const y = 884 + i * 132;
    panel(64, y, 952, 120);
    text(fact.label, 88, y + 15, 30, '#c9d9ed', 480);
    text(fact.value, 578, y + 23, 43, '#ffffff', 405, 800);
    text(fact.note, 88, y + 69, 24, '#a9c2db', 890, 500);
  });
  text(model.coverage, 64, 1710, 29, '#d5e5fa', 952, 700);
  text('Escalas disponíveis; não comprovação de voos realizados.', 64, 1758, 25, '#acbfd9', 952, 500);
  text('Equivalências ilustrativas. Mês registrado não prova todos os dias.', 64, 1796, 23, '#acbfd9', 952, 500);
  text('CREWCHECK  •  MINHA RETROSPECTIVA', 64, 1854, 23, '#9cecff', 952, 800);
  assertCurrent();
  return new Promise((resolve, reject) =>
    canvas.toBlob(blob => {
      try { assertCurrent(); if (!blob?.size) throw new Error('Não consegui gerar o PNG.'); resolve(blob); } catch (error) { reject(error); }
    }, 'image/png'));
}

// Desktop wallpaper: render today's open tasks to a PNG on a canvas, then
// hand the bytes to the Rust `set_wallpaper` command, which writes the file
// and asks the OS / Linux desktop environment to use it (see
// src-tauri/src/wallpaper.rs and the README for supported desktops).
//
// Colours match packages/shared/src/theme.ts and src/styles.css.

import { invoke } from '@tauri-apps/api/core';
import type { Box, Task } from './api';
import duckPeek from './assets/duck-peek3.png';
import { isTauri } from './external';

const BLACK = '#0A0A0A';
const SURFACE = '#1C1C1C';
const YELLOW = '#F7D774';
const WHITE = '#FFFFFF';
const MUTED = 'rgba(255, 255, 255, 0.62)';
const BORDER = 'rgba(255, 255, 255, 0.14)';
const FONT =
  "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const BOXES: { id: Box; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'important', label: 'Important' },
  { id: 'later', label: 'Later' },
  { id: 'someday', label: 'Someday' },
];

export interface WallpaperResult {
  method: string;
  desktop: string;
  path: string;
}

/** Screen size in device pixels, capped so the PNG stays a sane size. */
function wallpaperSize(): { width: number; height: number } {
  const dpr = window.devicePixelRatio || 1;
  let width = Math.round((window.screen?.width || 1920) * dpr);
  let height = Math.round((window.screen?.height || 1080) * dpr);
  if (!Number.isFinite(width) || width < 640) width = 1920;
  if (!Number.isFinite(height) || height < 480) height = 1080;
  const scale = Math.min(1, 2560 / width, 1600 / height);
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed.trimEnd()}…`;
}

function loadDuck(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = duckPeek;
  });
}

async function renderWallpaperPng(tasks: Task[]): Promise<Uint8Array> {
  const { width, height } = wallpaperSize();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not draw the wallpaper image.');

  // Scale unit: layout is designed at 1920 wide.
  const u = width / 1920;
  const padX = Math.round(width * 0.07);
  const padTop = Math.round(height * 0.08);
  const padBottom = Math.round(height * 0.07);

  ctx.fillStyle = BLACK;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'alphabetic';

  // Header: eyebrow, date, open count. Duck peeks from the top right.
  const open = tasks.filter((t) => !t.done);
  const doneCount = tasks.length - open.length;
  let y = padTop;
  ctx.fillStyle = YELLOW;
  ctx.font = `800 ${Math.round(15 * u)}px ${FONT}`;
  ctx.fillText('Y O L O D A Y', padX, y);
  y += Math.round(58 * u);
  ctx.fillStyle = WHITE;
  ctx.font = `700 ${Math.round(44 * u)}px ${FONT}`;
  const date = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  ctx.fillText(truncate(ctx, date, width - padX * 2 - 160 * u), padX, y);
  y += Math.round(34 * u);
  ctx.fillStyle = MUTED;
  ctx.font = `500 ${Math.round(18 * u)}px ${FONT}`;
  ctx.fillText(
    open.length === 0
      ? tasks.length === 0
        ? 'Nothing planned. Add a task in YoloDay.'
        : 'All done. Nice day.'
      : `${open.length} open${doneCount > 0 ? ` · ${doneCount} done` : ''}`,
    padX,
    y,
  );

  const duck = await loadDuck();
  if (duck) {
    const duckWidth = Math.round(120 * u);
    const duckHeight = Math.round((duckWidth * duck.naturalHeight) / duck.naturalWidth);
    ctx.drawImage(duck, width - padX - duckWidth, padTop - Math.round(10 * u), duckWidth, duckHeight);
  }

  // The 4 boxes, same grouping as Today / mobile. Open tasks only.
  const gap = Math.round(20 * u);
  const gridTop = y + Math.round(36 * u);
  const cardWidth = (width - padX * 2 - gap) / 2;
  const cardHeight = (height - gridTop - padBottom - gap) / 2;
  const cardPad = Math.round(24 * u);
  const lineHeight = Math.round(31 * u);

  BOXES.forEach((box, index) => {
    const cardX = padX + (index % 2) * (cardWidth + gap);
    const cardY = gridTop + Math.floor(index / 2) * (cardHeight + gap);
    const items = open.filter((t) => t.box === box.id);

    ctx.fillStyle = SURFACE;
    roundedRect(ctx, cardX, cardY, cardWidth, cardHeight, Math.round(18 * u));
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = Math.max(1, u);
    ctx.stroke();

    const textX = cardX + cardPad;
    const innerWidth = cardWidth - cardPad * 2;
    let lineY = cardY + cardPad + Math.round(15 * u);
    ctx.fillStyle = YELLOW;
    ctx.font = `800 ${Math.round(14 * u)}px ${FONT}`;
    ctx.fillText(box.label.toUpperCase(), textX, lineY);
    if (items.length > 0) {
      ctx.fillStyle = MUTED;
      ctx.font = `600 ${Math.round(14 * u)}px ${FONT}`;
      const count = String(items.length);
      ctx.fillText(count, cardX + cardWidth - cardPad - ctx.measureText(count).width, lineY);
    }
    lineY += Math.round(16 * u);

    const maxLines = Math.max(
      1,
      Math.floor((cardY + cardHeight - cardPad - lineY) / lineHeight),
    );
    ctx.font = `500 ${Math.round(19 * u)}px ${FONT}`;
    if (items.length === 0) {
      ctx.fillStyle = MUTED;
      ctx.fillText('Nothing here.', textX, lineY + lineHeight - Math.round(8 * u));
      return;
    }
    const overflow = items.length > maxLines;
    const shown = overflow ? items.slice(0, Math.max(0, maxLines - 1)) : items;
    shown.forEach((task, i) => {
      const baseline = lineY + (i + 1) * lineHeight - Math.round(8 * u);
      ctx.fillStyle = YELLOW;
      ctx.beginPath();
      ctx.arc(textX + Math.round(4 * u), baseline - Math.round(6 * u), Math.max(2, 3.5 * u), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = WHITE;
      ctx.fillText(
        truncate(ctx, task.title, innerWidth - Math.round(20 * u)),
        textX + Math.round(20 * u),
        baseline,
      );
    });
    if (overflow) {
      ctx.fillStyle = MUTED;
      ctx.font = `500 ${Math.round(16 * u)}px ${FONT}`;
      ctx.fillText(
        `+${items.length - shown.length} more in YoloDay`,
        textX + Math.round(20 * u),
        lineY + (shown.length + 1) * lineHeight - Math.round(8 * u),
      );
    }
  });

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  );
  if (!blob) throw new Error('Could not create the wallpaper image.');
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Generate the wallpaper from the current tasks and set it via the native
 * command. Throws a user-readable Error in browser dev mode or when the
 * desktop environment could not be updated.
 */
export async function setWallpaper(tasks: Task[]): Promise<WallpaperResult> {
  if (!isTauri()) {
    throw new Error('Desktop wallpaper needs the YoloDay desktop app.');
  }
  const png = await renderWallpaperPng(tasks);
  try {
    return await invoke<WallpaperResult>('set_wallpaper', {
      image: Array.from(png),
    });
  } catch (err) {
    throw new Error(
      typeof err === 'string' && err
        ? err
        : 'Could not set the wallpaper on this desktop.',
    );
  }
}

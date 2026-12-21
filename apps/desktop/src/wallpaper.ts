// Desktop wallpaper: render today's tasks (done included, ticked and
// dimmed) to a PNG on a canvas, then
// hand the bytes to the Rust `set_wallpaper` command, which writes the file
// and asks the OS / Linux desktop environment to use it (see
// src-tauri/src/wallpaper.rs and the README for supported desktops).
//
// Colours match packages/shared/src/theme.ts and src/styles.css.

import { invoke } from '@tauri-apps/api/core';
import {
  TAG_COLORS,
  compareTasksByTime,
  countdownLabel,
  formatTaskTime,
  defaultTagColor,
  nearestCountdown,
  normalizeTagName,
  pinnedNote,
  storage,
  todayKey,
  type Countdown,
  type Note,
  type TagDef,
  type Task,
} from './api';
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

/** Hex for a tag name: registry colour, else the deterministic default. */
function tagHex(name: string, byName: Map<string, TagDef>): string {
  return TAG_COLORS[byName.get(name)?.color ?? defaultTagColor(name)];
}

const MAX_TAG_CHIPS = 2;

async function renderWallpaperPng(
  tasks: Task[],
  notes: Note[] = [],
  countdowns: Countdown[] = [],
  tagDefs: TagDef[] = storage.getTags(),
): Promise<Uint8Array> {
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
  // Only today's tasks ever reach the list or the "+N more" count below:
  // other days are excluded (done tasks stay, ticked and dimmed), and a
  // task with a missing or
  // invalid date never equals today's key, so it is excluded too (the
  // normalizeTask migration that defaults undated tasks to today happens
  // upstream, before tasks reach here). One key per render so a midnight
  // rollover mid-draw cannot split the filter.
  const today = todayKey();
  const todays = tasks.filter((t) => t.date === today);
  const open = todays.filter((t) => !t.done);
  const doneCount = todays.length - open.length;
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
      ? todays.length === 0
        ? 'Nothing planned. Add a task in YoloDay.'
        : 'All done. Nice day.'
      : `${open.length} open${doneCount > 0 ? ` · ${doneCount} done` : ''}`,
    padX,
    y,
  );

  // Nearest countdown + pinned note, one line each, when present. The
  // task card below starts after them (gridTop follows `y`).
  const countdown = nearestCountdown(countdowns);
  if (countdown) {
    y += Math.round(30 * u);
    ctx.fillStyle = YELLOW;
    ctx.font = `600 ${Math.round(18 * u)}px ${FONT}`;
    ctx.fillText(
      truncate(
        ctx,
        `${countdown.title} · ${countdownLabel(countdown.targetDate)}`,
        width - padX * 2 - 160 * u,
      ),
      padX,
      y,
    );
  }
  const pinned = pinnedNote(notes);
  if (pinned) {
    y += Math.round(30 * u);
    ctx.fillStyle = WHITE;
    ctx.font = `500 ${Math.round(18 * u)}px ${FONT}`;
    const pinnedText = [pinned.title, pinned.body.replace(/\s+/g, ' ').trim()]
      .filter(Boolean)
      .join(' — ');
    ctx.fillText(truncate(ctx, pinnedText, width - padX * 2 - 160 * u), padX, y);
  }

  const duck = await loadDuck();
  if (duck) {
    const duckWidth = Math.round(120 * u);
    const duckHeight = Math.round((duckWidth * duck.naturalHeight) / duck.naturalWidth);
    ctx.drawImage(duck, width - padX - duckWidth, padTop - Math.round(10 * u), duckWidth, duckHeight);
  }

  // Today's tasks in one card, two columns: timed tasks first by time
  // (shown before the title), then all-day; creation order within each
  // group so ticking a task doesn't move it (done stay ticked/dimmed).
  // Tags show as small coloured chips inline after each title.
  const gridTop = y + Math.round(36 * u);
  const cardX = padX;
  const cardY = gridTop;
  const cardWidth = width - padX * 2;
  const cardHeight = height - gridTop - padBottom;
  const cardPad = Math.round(28 * u);
  const lineHeight = Math.round(38 * u);

  ctx.fillStyle = SURFACE;
  roundedRect(ctx, cardX, cardY, cardWidth, cardHeight, Math.round(18 * u));
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = Math.max(1, u);
  ctx.stroke();

  const colGap = Math.round(48 * u);
  const colWidth = (cardWidth - cardPad * 2 - colGap) / 2;
  const maxLines = Math.max(1, Math.floor((cardHeight - cardPad * 2) / lineHeight));
  const capacity = maxLines * 2;
  const listed = [...todays].sort(
    (a, b) => compareTasksByTime(a, b)
      || a.createdAt - b.createdAt || a.title.localeCompare(b.title),
  );
  const overflow = listed.length > capacity;
  const shown = overflow ? listed.slice(0, capacity - 1) : listed;
  ctx.font = `500 ${Math.round(20 * u)}px ${FONT}`;
  if (listed.length === 0) {
    ctx.fillStyle = MUTED;
    ctx.fillText('Nothing here yet.', cardX + cardPad, cardY + cardPad + Math.round(20 * u));
  }
  const tagByName = new Map(tagDefs.map((def) => [def.name, def]));
  shown.forEach((task, i) => {
    const col = Math.floor(i / maxLines);
    const row = i % maxLines;
    const textX = cardX + cardPad + col * (colWidth + colGap);
    const baseline = cardY + cardPad + (row + 1) * lineHeight - Math.round(10 * u);
    // Checkbox: yellow outline when open, filled with a tick when done.
    const boxSize = Math.round(17 * u);
    const boxY = baseline - boxSize + Math.round(3 * u);
    if (task.done) {
      ctx.fillStyle = YELLOW;
      roundedRect(ctx, textX, boxY, boxSize, boxSize, Math.round(4 * u));
      ctx.fill();
      ctx.fillStyle = BLACK;
      ctx.font = `800 ${Math.round(12 * u)}px ${FONT}`;
      const tickWidth = ctx.measureText('✓').width;
      ctx.fillText('✓', textX + (boxSize - tickWidth) / 2, baseline - Math.round(1 * u));
    } else {
      ctx.strokeStyle = YELLOW;
      ctx.lineWidth = Math.max(1.5, 2 * u);
      roundedRect(ctx, textX, boxY, boxSize, boxSize, Math.round(4 * u));
      ctx.stroke();
    }

    // Measure the chips first so the title truncates around them instead
    // of running underneath. At most MAX_TAG_CHIPS, then a muted "+k".
    const tags = (Array.isArray(task.tags) ? task.tags : [])
      .map(normalizeTagName)
      .filter(Boolean);
    const chipGap = Math.round(6 * u);
    const chipPadX = Math.round(9 * u);
    const chipHeight = Math.round(22 * u);
    ctx.font = `600 ${Math.round(13 * u)}px ${FONT}`;
    const chips = tags.slice(0, MAX_TAG_CHIPS).map((name) => {
      const label = truncate(ctx, name, Math.round(96 * u));
      return { label, hex: tagHex(name, tagByName), width: Math.ceil(ctx.measureText(label).width) + chipPadX * 2 + Math.round(11 * u) };
    });
    if (tags.length > MAX_TAG_CHIPS) {
      const label = `+${tags.length - MAX_TAG_CHIPS}`;
      chips.push({ label, hex: '', width: Math.ceil(ctx.measureText(label).width) + chipPadX * 2 });
    }
    const chipsWidth = chips.length
      ? chips.reduce((sum, chip) => sum + chip.width, 0) + chipGap * chips.length
      : 0;

    // Time before the title for timed tasks (yellow, dimmed when done);
    // its width is reserved so the title truncates around it.
    const timeLabel = formatTaskTime(task.time);
    ctx.font = `600 ${Math.round(15 * u)}px ${FONT}`;
    const timeWidth = timeLabel
      ? Math.ceil(ctx.measureText(timeLabel).width) + Math.round(10 * u)
      : 0;
    if (timeLabel) {
      ctx.fillStyle = task.done ? 'rgba(255, 255, 255, 0.45)' : YELLOW;
      ctx.fillText(timeLabel, textX + Math.round(28 * u), baseline);
    }

    ctx.fillStyle = task.done ? 'rgba(255, 255, 255, 0.45)' : WHITE;
    ctx.font = `500 ${Math.round(20 * u)}px ${FONT}`;
    const titleX = textX + Math.round(28 * u) + timeWidth;
    const title = truncate(
      ctx, task.title, colWidth - Math.round(28 * u) - timeWidth - chipsWidth);
    ctx.fillText(title, titleX, baseline);
    if (task.done) {
      // Strikethrough, matching the app's done style.
      const titleWidth = ctx.measureText(title).width;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = Math.max(1, 1.5 * u);
      ctx.beginPath();
      ctx.moveTo(titleX, baseline - Math.round(6 * u));
      ctx.lineTo(titleX + titleWidth, baseline - Math.round(6 * u));
      ctx.stroke();
    }

    let chipX = titleX + Math.ceil(ctx.measureText(title).width) + chipGap;
    const chipY = baseline - Math.round(16 * u);
    ctx.font = `600 ${Math.round(13 * u)}px ${FONT}`;
    for (const chip of chips) {
      if (chip.hex) {
        ctx.globalAlpha = task.done ? 0.55 : 1;
        ctx.fillStyle = `${chip.hex}1F`;
        roundedRect(ctx, chipX, chipY, chip.width, chipHeight, chipHeight / 2);
        ctx.fill();
        ctx.strokeStyle = `${chip.hex}59`;
        ctx.lineWidth = Math.max(1, u);
        ctx.stroke();
        ctx.fillStyle = chip.hex;
        ctx.beginPath();
        ctx.arc(chipX + chipPadX, chipY + chipHeight / 2, Math.max(2, 3 * u), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(chip.label, chipX + chipPadX + Math.round(11 * u), baseline - Math.round(1 * u));
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = MUTED;
        ctx.fillText(chip.label, chipX + chipPadX, baseline - Math.round(1 * u));
      }
      chipX += chip.width + chipGap;
    }
  });
  if (overflow) {
    const i = shown.length;
    const col = Math.floor(i / maxLines);
    const row = i % maxLines;
    const textX = cardX + cardPad + col * (colWidth + colGap);
    ctx.fillStyle = MUTED;
    ctx.font = `500 ${Math.round(16 * u)}px ${FONT}`;
    ctx.fillText(
      `+${listed.length - shown.length} more in YoloDay`,
      textX + Math.round(28 * u),
      cardY + cardPad + (row + 1) * lineHeight - Math.round(10 * u),
    );
  }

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
export async function setWallpaper(
  tasks: Task[],
  notes: Note[] = [],
  countdowns: Countdown[] = [],
  tagDefs: TagDef[] = storage.getTags(),
): Promise<WallpaperResult> {
  if (!isTauri()) {
    throw new Error('Desktop wallpaper needs the YoloDay desktop app.');
  }
  const png = await renderWallpaperPng(tasks, notes, countdowns, tagDefs);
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

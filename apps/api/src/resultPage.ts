import { Response } from 'express';

/**
 * Browser result page shown after an OAuth callback (sign-in and
 * integration connect), success or error. Fixed YoloDay theme:
 * black background, light-black card, white text, light-yellow
 * accent. Minimal, no emoji, no gradients — a small duck mark +
 * "YoloDay" wordmark, one heading, one line of text.
 */

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
}

/** Simple duck silhouette in a light-yellow rounded square. */
const DUCK_MARK =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path fill="#111111" d="M3.5 12.5 7 9.8v4.4z"/>' +
  '<ellipse cx="11" cy="15.5" rx="7" ry="4.3" fill="#111111"/>' +
  '<circle cx="16.6" cy="8.2" r="3.6" fill="#111111"/>' +
  '<path fill="#111111" d="M19.6 7.4 23 9l-3.4 1.6z"/>' +
  '<circle cx="17.6" cy="7.4" r="0.95" fill="#F7D774"/>' +
  '</svg>';

const CHECK_MARK =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M5 12.5l4.5 4.5L19 7.5" stroke="#111111" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';

const CROSS_MARK =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M6 6l12 12M18 6L6 18" stroke="#111111" stroke-width="2.6" stroke-linecap="round"/>' +
  '</svg>';

export type ResultPageKind = 'success' | 'error';

/** Pure HTML builder (exported for smoke tests). */
export function resultPageHtml(title: string, message: string, kind: ResultPageKind = 'success'): string {
  const badge = kind === 'success' ? CHECK_MARK : CROSS_MARK;
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<title>${escapeHtml(title)} — YoloDay</title>` +
    '<style>' +
    '*{box-sizing:border-box}' +
    'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
    'background:#050505;color:#FFFFFF;padding:24px;' +
    'font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    'main{width:100%;max-width:380px;background:#171717;border:1px solid #2A2A2A;' +
    'border-radius:20px;padding:36px 32px 32px;text-align:left}' +
    '.logo{display:flex;align-items:center;gap:10px;margin-bottom:32px}' +
    '.logo-mark{width:36px;height:36px;border-radius:10px;background:#F7D774;' +
    'display:flex;align-items:center;justify-content:center;flex:none}' +
    '.logo-text{font-size:19px;font-weight:700;letter-spacing:-.02em;color:#FFFFFF}' +
    '.logo-text span{color:#F7D774}' +
    '.badge{width:40px;height:40px;border-radius:50%;background:#F7D774;' +
    'display:flex;align-items:center;justify-content:center;margin-bottom:18px}' +
    'h1{margin:0 0 8px;font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-.02em}' +
    'p{margin:0;font-size:15px;line-height:1.55;color:#C9C9C9}' +
    '</style></head><body><main>' +
    `<div class="logo"><div class="logo-mark">${DUCK_MARK}</div>` +
    '<div class="logo-text">Yolo<span>Day</span></div></div>' +
    `<div class="badge">${badge}</div>` +
    `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>` +
    '</main></body></html>'
  );
}

export function sendResultPage(
  res: Response,
  status: number,
  title: string,
  message: string,
  kind: ResultPageKind = status < 400 ? 'success' : 'error',
) {
  return res
    .status(status)
    .setHeader('Cache-Control', 'no-store')
    .type('html')
    .send(resultPageHtml(title, message, kind));
}

import { Response } from 'express';

/**
 * Browser result page shown after an OAuth callback (sign-in and
 * integration connect), success or error. Fixed YoloDay theme:
 * black background (#0A0A0A), light-black card (#1C1C1C), white
 * text, light-yellow accent (#F7D774). Success gets a big green
 * tick in a circle with a subtle draw-in animation; errors get a
 * matching red mark. Minimal, no emoji, no gradients.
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

/** Big green tick in a circle; ring + check draw in via CSS. */
const SUCCESS_MARK =
  '<svg class="mark-svg" viewBox="0 0 96 96" fill="none" aria-hidden="true">' +
  '<circle class="mark-ring" cx="48" cy="48" r="44" stroke="#22C55E" stroke-width="3"/>' +
  '<path class="mark-check" d="M30 49.5 43 62 67 36" stroke="#4ADE80" stroke-width="7" ' +
  'stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';

/** Matching red cross in a circle for the error variant. */
const ERROR_MARK =
  '<svg class="mark-svg" viewBox="0 0 96 96" fill="none" aria-hidden="true">' +
  '<circle class="mark-ring" cx="48" cy="48" r="44" stroke="#F87171" stroke-width="3"/>' +
  '<path class="mark-cross" d="M35 35 61 61M61 35 35 61" stroke="#F87171" stroke-width="7" ' +
  'stroke-linecap="round"/>' +
  '</svg>';

export type ResultPageKind = 'success' | 'error';

/**
 * Friendlier display copy for the known success callers, without
 * changing their titles/messages: integration connect passes
 * "Connected" / "<Provider> connected — you can close this tab.",
 * sign-in passes "Signed in" / "Signed in — you can close this tab."
 */
function displayCopy(title: string, message: string, kind: ResultPageKind): { heading: string; body: string } {
  if (kind === 'success' && title === 'Connected') {
    return { heading: "You're connected", body: message };
  }
  if (kind === 'success' && title === 'Signed in') {
    return { heading: "You're signed in", body: 'Signed in — you can close this tab and return to YoloDay.' };
  }
  return { heading: title, body: message };
}

/** Pure HTML builder (exported for smoke tests). */
export function resultPageHtml(title: string, message: string, kind: ResultPageKind = 'success'): string {
  const success = kind === 'success';
  const { heading, body } = displayCopy(title, message, kind);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(heading)} — YoloDay</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    min-height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #0A0A0A;
    color: #FFFFFF;
    padding: 24px 16px;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  main {
    width: 100%;
    max-width: 420px;
    background: #1C1C1C;
    border: 1px solid #2B2B2B;
    border-radius: 24px;
    padding: 40px 36px 44px;
    text-align: center;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
    animation: rise 0.45s ease-out both;
  }
  .logo {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    margin-bottom: 36px;
  }
  .logo-mark {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    background: #F7D774;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: none;
  }
  .logo-text { font-size: 19px; font-weight: 700; letter-spacing: -0.02em; color: #FFFFFF; }
  .logo-text span { color: #F7D774; }
  .mark {
    width: 96px;
    height: 96px;
    margin: 0 auto 26px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    animation: pop 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
  }
  .mark.success { background: rgba(34, 197, 94, 0.12); box-shadow: 0 0 0 10px rgba(34, 197, 94, 0.06); }
  .mark.error { background: rgba(248, 113, 113, 0.10); box-shadow: 0 0 0 10px rgba(248, 113, 113, 0.05); }
  .mark-svg { width: 96px; height: 96px; display: block; }
  .mark-ring {
    stroke-dasharray: 277;
    stroke-dashoffset: 277;
    transform: rotate(-90deg);
    transform-origin: center;
    animation: draw 0.7s ease-out 0.1s forwards;
  }
  .mark-check {
    stroke-dasharray: 60;
    stroke-dashoffset: 60;
    animation: draw 0.45s ease-out 0.55s forwards;
  }
  .mark-cross {
    stroke-dasharray: 74;
    stroke-dashoffset: 74;
    animation: draw 0.45s ease-out 0.55s forwards;
  }
  h1 {
    margin: 0 0 10px;
    font-size: 28px;
    line-height: 1.2;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #FFFFFF;
    text-wrap: balance;
  }
  p {
    margin: 0 auto;
    max-width: 320px;
    font-size: 15.5px;
    line-height: 1.6;
    color: #C9C9C9;
    text-wrap: balance;
  }
  .accent {
    width: 36px;
    height: 3px;
    border-radius: 999px;
    background: #F7D774;
    margin: 28px auto 0;
  }
  @keyframes rise {
    from { opacity: 0; transform: translateY(10px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes pop {
    from { opacity: 0; transform: scale(0.82); }
    to { opacity: 1; transform: scale(1); }
  }
  @keyframes draw {
    to { stroke-dashoffset: 0; }
  }
  @media (max-width: 480px) {
    main { padding: 32px 24px 36px; border-radius: 20px; }
    .logo { margin-bottom: 28px; }
    .mark, .mark-svg { width: 80px; height: 80px; }
    .mark { margin-bottom: 22px; }
    h1 { font-size: 24px; }
    p { font-size: 15px; }
  }
  @media (prefers-reduced-motion: reduce) {
    main, .mark, .mark-ring, .mark-check, .mark-cross { animation: none; }
    .mark-ring, .mark-check, .mark-cross { stroke-dashoffset: 0; }
  }
</style>
</head>
<body>
<main role="${success ? 'status' : 'alert'}">
  <div class="logo"><div class="logo-mark">${DUCK_MARK}</div><div class="logo-text">Yolo<span>Day</span></div></div>
  <div class="mark ${success ? 'success' : 'error'}">${success ? SUCCESS_MARK : ERROR_MARK}</div>
  <h1>${escapeHtml(heading)}</h1>
  <p>${escapeHtml(body)}</p>
  <div class="accent" aria-hidden="true"></div>
</main>
</body>
</html>`;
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

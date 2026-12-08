// Real mouse and keyboard input for a page, for apps that ignore script events (Google Sheets, canvas editors, rich text editors).
// Used by the click_at, press_key and type_keys tools and by the test runner.


import { parseKey } from './key-names.js';
import { parseCsv, parseRange, describeGrid, sheetFromUrl } from './grid.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Real keys and pointer moves reach a page only when its window is the active one: bring it forward, then focus the page.
 * noFocus (the page is a tab Sqiril Copilot works in behind the one you look at): events reach a hidden tab without focus, and
 * focusing it would take the keyboard away from you.
 */
export function focusPage() { /* the tab is driven through the debugger: no window focus needed */ }

export async function clickAt(wc, x, y, { double = false, right = false, noFocus = false } = {}) {
  const px = Math.round(Number(x)), py = Math.round(Number(y));
  if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error('x and y must be numbers.');
  const size = await wc.executeJavaScript('({ w: innerWidth, h: innerHeight })');
  if (px < 0 || py < 0 || px > size.w || py > size.h) throw new Error(`(${px}, ${py}) is outside the page (${size.w} x ${size.h}).`);
  if (!noFocus) focusPage(wc);
  const button = right ? 'right' : 'left';
  wc.sendInputEvent({ type: 'mouseMove', x: px, y: py });
  for (let n = 1; n <= (double ? 2 : 1); n++) {
    wc.sendInputEvent({ type: 'mouseDown', x: px, y: py, button, clickCount: n });
    wc.sendInputEvent({ type: 'mouseUp', x: px, y: py, button, clickCount: n });
  }
  await sleep(80);
  return `Clicked at (${px}, ${py})${double ? ' twice' : ''}${right ? ' with the right button' : ''}`;
}

export async function pressKeys(wc, spec, { noFocus = false } = {}) {
  if (!noFocus) focusPage(wc);
  const out = [];
  for (const one of String(spec).split(/\s+/).filter(Boolean)) { // "Down Down Enter" presses three keys in a row
    const { keyCode, modifiers } = parseKey(one);
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (keyCode.length === 1 && !modifiers.includes('control') && !modifiers.includes('meta')) wc.sendInputEvent({ type: 'char', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    out.push(one);
    await sleep(40);
  }
  await sleep(60);
  return `Pressed ${out.join(', ')}`;
}

/** Types text into whatever has focus, one real key press per character ("\n" is Enter, "\t" is Tab). */
export async function typeKeys(wc, text, { noFocus = false } = {}) {
  if (!noFocus) focusPage(wc);
  for (const ch of String(text)) {
    const keyCode = ch === '\n' ? 'Enter' : ch === '\t' ? 'Tab' : ch === ' ' ? 'Space' : ch;
    const modifiers = ch.length === 1 && ch !== ch.toLowerCase() ? ['shift'] : []; // a capital is Shift plus the key, as on a keyboard
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'char', keyCode: ch === '\n' ? '\r' : ch, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await sleep(20);
  }
  return `Typed ${String(text).length} characters`;
}

/** Reads a Google Sheet's cells (they are drawn on a canvas, so the page text has none) through the signed-in session's CSV export. */
export async function readSheet(wc, range) {
  const sheet = sheetFromUrl(wc.getURL());
  if (!sheet) throw new Error('read_sheet works on a Google Sheets page (docs.google.com/spreadsheets/d/...). For other canvas apps, select the cells and use copy_selection.');
  const r = parseRange(range);
  const res = await wc.session.fetch(`https://docs.google.com/spreadsheets/d/${sheet.id}/export?format=csv&gid=${sheet.gid}`, { credentials: 'include' });
  const text = await res.text();
  if (!res.ok || /^\s*<(!doctype|html)/i.test(text)) throw new Error(`Could not read the sheet (HTTP ${res.status}). Sign in to Google in this browser with an account that can open it, and check the tab (gid ${sheet.gid}) is the one you mean.`);
  return `Sheet tab gid=${sheet.gid}. ` + describeGrid(parseCsv(text), r);
}

/** Reading the selection needs the clipboard of the machine; in Chrome use the page selection instead. */
export async function copySelection(wc) {
  return (await wc.executeJavaScript("String(getSelection())")) || "Nothing is selected.";
}
